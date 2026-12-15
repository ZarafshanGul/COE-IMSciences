const bcrypt = require('bcryptjs');
const rateLimit = require('express-rate-limit');
const mongoose = require('mongoose');
const Event = require('../models/Event');
const User = require('../models/User');
const { setFlash, verifyCsrf } = require('../middleware/auth');
const { parseUpload, saveImage, removeImage } = require('../middleware/eventUpload');
const {
  eventInput,
  uniqueSlug,
  updateFeaturedEvent,
  cleanDescription,
  cleanText,
} = require('../services/eventService');
const fallback = require('../data/fallback');

function validObjectId(id) {
  return mongoose.isObjectIdOrHexString(id);
}

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: 'Too many login attempts. Please wait 15 minutes and try again.',
  handler: (req, res) => {
    res.status(429).render('admin/login', {
      pageTitle: 'Admin Login | CoE',
      error: 'Too many login attempts. Please wait 15 minutes and try again.',
    });
  },
});

function validPassword(password) {
  return typeof password === 'string'
    && password.length >= 12
    && password.length <= 72
    && Buffer.byteLength(password, 'utf8') <= 72;
}

async function loadEventForUser(id, user) {
  if (!validObjectId(id)) return null;
  const event = await Event.findById(id);
  if (!event) return null;
  if (user.role !== 'superadmin' && String(event.author) !== String(user._id)) return null;
  return event;
}

function renderEventForm(res, event, error, status = 200) {
  const eventData = event && typeof event.toObject === 'function'
    ? event.toObject()
    : event || {};
  if (eventData.title) eventData.title = cleanText(eventData.title, 160);
  if (eventData.category) eventData.category = cleanText(eventData.category, 80);
  return res.status(status).render('admin/event-form', {
    pageTitle: `${eventData._id ? 'Edit' : 'Create'} Event | CoE Admin`,
    event: { ...eventData, descriptionHtml: cleanDescription(eventData.description) },
    error: error || '',
  });
}

async function cleanupImage(imagePath) {
  try {
    await removeImage(imagePath);
  } catch {
    console.error('[events] An event image could not be removed.');
  }
}

async function cleanupImageIfUnused(imagePath) {
  if (!imagePath || await Event.exists({ image: imagePath })) return;
  await cleanupImage(imagePath);
}

async function saveEventWithUniqueSlug(event, title, excludeId) {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    event.slug = await uniqueSlug(title, excludeId);
    try {
      return await event.save();
    } catch (error) {
      if (error.code !== 11000 || !error.keyPattern || !error.keyPattern.slug) throw error;
    }
  }
  throw new Error('Could not generate a unique event URL. Please try again.');
}

exports.loginLimiter = loginLimiter;

exports.getLogin = (req, res) => {
  if (req.session.userId) return res.redirect('/admin/dashboard');
  res.render('admin/login', {
    pageTitle: 'Admin Login | CoE IMSciences',
    error: req.query.expired ? 'Your session expired. Please sign in again.' : '',
  });
};

exports.postLogin = async (req, res, next) => {
  try {
    const email = typeof req.body.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const password = typeof req.body.password === 'string' ? req.body.password : '';
    const user = await User.findOne({ email }).select('+passwordHash');
    if (!user || !user.isActive || !(await bcrypt.compare(password, user.passwordHash))) {
      return res.status(401).render('admin/login', {
        pageTitle: 'Admin Login | CoE IMSciences',
        error: 'Email or password is incorrect.',
      });
    }

    user.lastLogin = new Date();
    await user.save();
    req.session.regenerate((error) => {
      if (error) return next(error);
      req.session.userId = String(user._id);
      req.session.authVersion = user.authVersion;
      res.redirect('/admin/dashboard');
    });
  } catch (error) {
    next(error);
  }
};

exports.postLogout = (req, res, next) => {
  req.session.destroy((error) => {
    if (error) return next(error);
    res.clearCookie('coe.sid', {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
    });
    res.redirect('/admin/login');
  });
};

exports.getDashboard = async (req, res, next) => {
  try {
    const [total, published, drafts, recentEvents] = await Promise.all([
      Event.countDocuments(),
      Event.countDocuments({ status: 'published' }),
      Event.countDocuments({ status: 'draft' }),
      Event.find().sort({ createdAt: -1 }).limit(10).populate('author', 'name').lean(),
    ]);
    const events = recentEvents.map((event) => ({
      ...event,
      title: cleanText(event.title, 160),
    }));
    res.render('admin/dashboard', {
      pageTitle: 'Dashboard | CoE Admin',
      stats: { total, published, drafts },
      events,
    });
  } catch (error) {
    next(error);
  }
};

exports.getEvents = async (req, res, next) => {
  try {
    const requestedPage = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
    const pageSize = 15;
    const filter = {};
    if (['draft', 'published'].includes(req.query.status)) filter.status = req.query.status;
    const total = await Event.countDocuments(filter);
    const pages = Math.max(1, Math.ceil(total / pageSize));
    const page = Math.min(requestedPage, pages);
    const eventList = await Event.find(filter)
      .sort({ createdAt: -1 })
      .skip((page - 1) * pageSize)
      .limit(pageSize)
      .populate('author', 'name')
      .lean();
    const events = eventList.map((event) => ({
      ...event,
      title: cleanText(event.title, 160),
    }));
    res.render('admin/events', {
      pageTitle: 'Events | CoE Admin',
      events,
      page,
      pages,
      status: req.query.status || '',
    });
  } catch (error) {
    next(error);
  }
};

exports.getCreateEvent = (req, res) => renderEventForm(res, null, '');

exports.postCreateEvent = [
  parseUpload,
  verifyCsrf,
  async (req, res, next) => {
    let uploadedImage;
    let eventSaved = false;
    try {
      const input = eventInput(req.body);
      if (!req.file) return renderEventForm(res, req.body, 'A cover image is required.', 400);
      if (input.status === 'published'
          && req.user.role === 'content_manager'
          && !req.user.canPublish) {
        return renderEventForm(res, req.body, 'Your account cannot publish events.', 403);
      }
      uploadedImage = await saveImage(req.file);
      const event = new Event({
        ...input,
        image: uploadedImage.path,
        author: req.user._id,
        isFeatured: false,
      });
      await saveEventWithUniqueSlug(event, input.title);
      eventSaved = true;
      if (input.isFeatured && req.user.role === 'superadmin') {
        await updateFeaturedEvent(event._id);
      }
      setFlash(req, 'success', input.status === 'published'
        ? 'Event published successfully.'
        : 'Draft saved successfully.');
      res.redirect('/admin/events');
    } catch (error) {
      if (uploadedImage && !eventSaved) await cleanupImage(uploadedImage.path);
      if (error.status === 400 || error.message.startsWith('Event ')
          || error.message.startsWith('Full event')
          || error.message.includes('image.')) {
        return renderEventForm(res, req.body, error.message, 400);
      }
      next(error);
    }
  },
];

exports.getEditEvent = async (req, res, next) => {
  try {
    const event = await loadEventForUser(req.params.id, req.user);
    if (!event) return res.status(404).render('admin/error', {
      pageTitle: 'Event not found | CoE Admin',
      message: 'This event does not exist or you do not have permission to edit it.',
    });
    renderEventForm(res, event, '');
  } catch (error) {
    next(error);
  }
};

exports.postEditEvent = [
  parseUpload,
  verifyCsrf,
  async (req, res, next) => {
    let uploadedImage;
    let eventSaved = false;
    let event;
    try {
      event = await loadEventForUser(req.params.id, req.user);
      if (!event) return res.status(404).render('admin/error', {
        pageTitle: 'Event not found | CoE Admin',
        message: 'This event does not exist or you do not have permission to edit it.',
      });
      const input = eventInput(req.body);
      if (event.status === 'draft' && input.status === 'published'
          && req.user.role === 'content_manager' && !req.user.canPublish) {
        return renderEventForm(res, { ...event.toObject(), ...req.body },
          'Your account cannot publish events.', 403);
      }
      if (event.status === 'published' && input.status === 'draft'
          && req.user.role === 'content_manager' && !req.user.canUnpublish) {
        return renderEventForm(res, { ...event.toObject(), ...req.body },
          'Your account cannot unpublish events.', 403);
      }

      const oldImage = event.image;
      if (req.file) uploadedImage = await saveImage(req.file);
      Object.assign(event, input, {
        image: uploadedImage ? uploadedImage.path : oldImage,
      });
      if (req.user.role !== 'superadmin') {
        event.isFeatured = event.isFeatured && input.status === 'published';
      } else {
        event.isFeatured = false;
      }
      await saveEventWithUniqueSlug(event, input.title, event._id);
      eventSaved = true;
      if (req.user.role === 'superadmin' && input.isFeatured) {
        await updateFeaturedEvent(event._id);
      } else if (event.status !== 'published' || !event.isFeatured) {
        await Event.updateOne({ _id: event._id }, { $set: { isFeatured: false } });
      }
      if (uploadedImage) await cleanupImageIfUnused(oldImage);
      setFlash(req, 'success', input.status === 'published'
        ? 'Event changes saved and published.'
        : 'Event changes saved as a draft.');
      res.redirect('/admin/events');
    } catch (error) {
      if (uploadedImage && !eventSaved) await cleanupImage(uploadedImage.path);
      if (event && (error.status === 400 || error.message.startsWith('Event ')
          || error.message.startsWith('Full event'))) {
        return renderEventForm(res, { ...event.toObject(), ...req.body },
          error.message, 400);
      }
      next(error);
    }
  },
];

exports.postEventStatus = async (req, res, next) => {
  try {
    const event = await loadEventForUser(req.params.id, req.user);
    if (!event) return res.status(404).send('Event not found.');
    const publish = req.body.status === 'published';
    if (!publish && req.body.status !== 'draft') {
      return res.status(400).send('Invalid event status.');
    }
    if (publish && req.user.role === 'content_manager' && !req.user.canPublish) {
      return res.status(403).send('You do not have permission to publish events.');
    }
    if (!publish && req.user.role === 'content_manager' && !req.user.canUnpublish) {
      return res.status(403).send('You do not have permission to unpublish events.');
    }
    event.status = req.body.status;
    if (!publish) event.isFeatured = false;
    await event.save();
    setFlash(req, 'success', publish ? 'Event published.' : 'Event moved to drafts.');
    res.redirect('/admin/events');
  } catch (error) {
    next(error);
  }
};

exports.postDeleteEvent = async (req, res, next) => {
  try {
    if (!validObjectId(req.params.id)) return res.status(404).send('Event not found.');
    const event = await Event.findById(req.params.id);
    if (!event) return res.status(404).send('Event not found.');
    await Event.deleteOne({ _id: event._id });
    await cleanupImageIfUnused(event.image);
    setFlash(req, 'success', 'Event deleted.');
    res.redirect('/admin/events');
  } catch (error) {
    next(error);
  }
};

exports.getPreviewEvent = async (req, res, next) => {
  try {
    if (!validObjectId(req.params.id)) return res.status(404).render('admin/error', {
      pageTitle: 'Event not found | CoE Admin',
      message: 'This event does not exist or you do not have permission to preview it.',
    });
    const event = await Event.findById(req.params.id);
    const canPreview = event && (
      req.user.role === 'superadmin'
      || event.status === 'published'
      || String(event.author) === String(req.user._id)
    );
    if (!canPreview) return res.status(404).render('admin/error', {
      pageTitle: 'Event not found | CoE Admin',
      message: 'This event does not exist or you do not have permission to preview it.',
    });
    res.render('event-detail', {
      pageTitle: `${cleanText(event.title, 160)} | Preview | CoE IMSciences`,
      pageDescription: event.excerpt || '',
      activeNav: 'events',
      event: {
        ...event.toObject(),
        title: cleanText(event.title, 160),
        category: cleanText(event.category, 80) || 'Event',
        description: cleanDescription(event.description),
      },
      preview: true,
      footerSpokes: fallback.footerSpokes,
    });
  } catch (error) {
    next(error);
  }
};

exports.getUsers = async (req, res, next) => {
  try {
    const users = await User.find().sort({ role: 1, name: 1 }).lean();
    res.render('admin/users', { pageTitle: 'Users | CoE Admin', users });
  } catch (error) {
    next(error);
  }
};

exports.getCreateUser = (req, res) => res.render('admin/user-form', {
  pageTitle: 'Add User | CoE Admin',
  account: {},
  error: '',
});

exports.postCreateUser = async (req, res, next) => {
  try {
    const name = typeof req.body.name === 'string' ? req.body.name.trim().slice(0, 100) : '';
    const email = typeof req.body.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const password = req.body.password;
    const role = req.body.role === 'superadmin' ? 'superadmin' : 'content_manager';
    const error = !name ? 'Name is required.'
      : !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? 'Enter a valid email address.'
        : !validPassword(password) ? 'Password must be 12 to 128 characters.'
          : '';
    if (error) return res.status(400).render('admin/user-form', {
      pageTitle: 'Add User | CoE Admin', account: req.body, error,
    });
    const account = new User({
      name,
      email,
      passwordHash: await bcrypt.hash(password, 12),
      role,
      canPublish: role === 'content_manager' && req.body.canPublish === 'on',
      canUnpublish: role === 'content_manager' && req.body.canUnpublish === 'on',
    });
    await account.save();
    setFlash(req, 'success', `Account created for ${account.email}.`);
    res.redirect('/admin/users');
  } catch (error) {
    if (error.code === 11000) {
      return res.status(409).render('admin/user-form', {
        pageTitle: 'Add User | CoE Admin', account: req.body,
        error: 'An account already uses that email address.',
      });
    }
    next(error);
  }
};

exports.getEditUser = async (req, res, next) => {
  try {
    if (!validObjectId(req.params.id)) return res.status(404).render('admin/error', {
      pageTitle: 'User not found | CoE Admin', message: 'The requested account was not found.',
    });
    const account = await User.findById(req.params.id).lean();
    if (!account) return res.status(404).render('admin/error', {
      pageTitle: 'User not found | CoE Admin', message: 'The requested account was not found.',
    });
    res.render('admin/user-form', {
      pageTitle: 'Edit User | CoE Admin',
      account,
      error: '',
    });
  } catch (error) {
    next(error);
  }
};

exports.postEditUser = async (req, res, next) => {
  try {
    if (!validObjectId(req.params.id)) return res.status(404).send('User not found.');
    const account = await User.findById(req.params.id);
    if (!account) return res.status(404).send('User not found.');
    const name = typeof req.body.name === 'string' ? req.body.name.trim().slice(0, 100) : '';
    const email = typeof req.body.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    if (!name || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return res.status(400).render('admin/user-form', {
        pageTitle: 'Edit User | CoE Admin',
        account: { ...account.toObject(), ...req.body, _id: account._id },
        error: 'Enter a name and a valid email address.',
      });
    }
    if (account.role === 'superadmin'
        && (req.body.role !== 'superadmin' || req.body.isActive !== 'on')) {
      return res.status(400).render('admin/user-form', {
        pageTitle: 'Edit User | CoE Admin',
        account: account.toObject(),
        error: 'Super Admin accounts cannot be demoted or deactivated.',
      });
    }
    account.name = name;
    account.email = email;
    account.role = req.body.role === 'superadmin' ? 'superadmin' : 'content_manager';
    account.isActive = account.role === 'superadmin' || req.body.isActive === 'on';
    account.canPublish = account.role === 'content_manager' && req.body.canPublish === 'on';
    account.canUnpublish = account.role === 'content_manager' && req.body.canUnpublish === 'on';
    await account.save();
    setFlash(req, 'success', 'Account updated.');
    res.redirect('/admin/users');
  } catch (error) {
    if (error.code === 11000) {
      return res.status(409).render('admin/user-form', {
        pageTitle: 'Edit User | CoE Admin',
        account: { ...account.toObject(), ...req.body, _id: account._id },
        error: 'An account already uses that email address.',
      });
    }
    next(error);
  }
};

exports.postDeleteUser = async (req, res, next) => {
  try {
    if (!validObjectId(req.params.id)) return res.status(404).send('User not found.');
    const account = await User.findById(req.params.id);
    if (!account) return res.status(404).send('User not found.');
    if (account.role === 'superadmin' || String(account._id) === String(req.user._id)) {
      return res.status(403).send('Super Admin accounts cannot be deleted.');
    }
    await User.deleteOne({ _id: account._id });
    setFlash(req, 'success', 'Content Manager account deleted.');
    res.redirect('/admin/users');
  } catch (error) {
    next(error);
  }
};

exports.getResetPassword = async (req, res, next) => {
  try {
    if (!validObjectId(req.params.id)) return res.status(404).send('User not found.');
    const account = await User.findById(req.params.id).select('name email role');
    if (!account) return res.status(404).send('User not found.');
    res.render('admin/reset-password', {
      pageTitle: 'Reset Password | CoE Admin', account, error: '',
    });
  } catch (error) {
    next(error);
  }
};

exports.postResetPassword = async (req, res, next) => {
  try {
    if (!validObjectId(req.params.id)) return res.status(404).send('User not found.');
    const account = await User.findById(req.params.id);
    if (!account) return res.status(404).send('User not found.');
    if (!validPassword(req.body.password)) {
      return res.status(400).render('admin/reset-password', {
        pageTitle: 'Reset Password | CoE Admin',
        account,
        error: 'Password must be 12 to 128 characters.',
      });
    }
    account.passwordHash = await bcrypt.hash(req.body.password, 12);
    account.authVersion += 1;
    await account.save();
    setFlash(req, 'success', 'Password reset. The user must sign in again.');
    res.redirect('/admin/users');
  } catch (error) {
    next(error);
  }
};

exports.getChangePassword = (req, res) => res.render('admin/change-password', {
  pageTitle: 'Change Password | CoE Admin',
  error: '',
});

exports.postChangePassword = async (req, res, next) => {
  try {
    const account = await User.findById(req.user._id).select('+passwordHash');
    if (!(await bcrypt.compare(req.body.currentPassword || '', account.passwordHash))) {
      return res.status(400).render('admin/change-password', {
        pageTitle: 'Change Password | CoE Admin',
        error: 'Current password is incorrect.',
      });
    }
    if (!validPassword(req.body.password)
        || req.body.password !== req.body.confirmPassword) {
      return res.status(400).render('admin/change-password', {
        pageTitle: 'Change Password | CoE Admin',
        error: 'New passwords must match and be at least 12 characters.',
      });
    }
    account.passwordHash = await bcrypt.hash(req.body.password, 12);
    account.authVersion += 1;
    await account.save();
    req.session.authVersion = account.authVersion;
    setFlash(req, 'success', 'Your password has been changed.');
    res.redirect('/admin/dashboard');
  } catch (error) {
    next(error);
  }
};
