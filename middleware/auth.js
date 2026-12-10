const Tokens = require('csrf');
const User = require('../models/User');

const tokens = new Tokens();
const safeMethods = new Set(['GET', 'HEAD', 'OPTIONS']);

function csrfProtection(req, res, next) {
  if (!req.session.csrfSecret) {
    req.session.csrfSecret = tokens.secretSync();
  }
  res.locals.csrfToken = tokens.create(req.session.csrfSecret);

  if (req.is('multipart/form-data')) return next();
  return verifyCsrf(req, res, next);
}

function verifyCsrf(req, res, next) {
  if (!safeMethods.has(req.method)
      && !tokens.verify(req.session.csrfSecret, req.body && req.body._csrf)) {
    return res.status(403).send('This form has expired. Please reload and try again.');
  }
  next();
}

function requireAuth(req, res, next) {
  if (!req.session.userId) {
    req.session.flash = { type: 'error', message: 'Please log in to continue.' };
    return res.redirect('/admin/login');
  }
  next();
}

async function loadCurrentUser(req, res, next) {
  if (!req.session.userId) return next();
  try {
    const user = await User.findById(req.session.userId)
      .select('name email role isActive canPublish canUnpublish authVersion');
    if (!user || !user.isActive || user.authVersion !== req.session.authVersion) {
      return req.session.destroy((error) => {
        if (error) return next(error);
        res.redirect('/admin/login?expired=1');
      });
    }
    req.user = user;
    res.locals.currentUser = user;
    next();
  } catch (error) {
    next(error);
  }
}

function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user || !roles.includes(req.user.role)) {
      return res.status(403).render('admin/error', {
        pageTitle: 'Access denied | CoE Admin',
        message: 'You do not have permission to access this page.',
      });
    }
    next();
  };
}

function flashLocals(req, res, next) {
  res.locals.flash = req.session.flash || null;
  delete req.session.flash;
  next();
}

function setFlash(req, type, message) {
  req.session.flash = { type, message };
}

module.exports = {
  csrfProtection,
  verifyCsrf,
  requireAuth,
  loadCurrentUser,
  requireRole,
  flashLocals,
  setFlash,
};
