const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const ejs = require('ejs');

const Event = require('../models/Event');
const User = require('../models/User');
const { removeLegacyFeaturedIndex } = require('../config/db');
const {
  cleanDescription,
  eventInput,
  slugBase,
  updateFeaturedEvent,
} = require('../services/eventService');
const {
  csrfProtection,
  verifyCsrf,
  requireAuth,
  requireRole,
} = require('../middleware/auth');
const {
  getEditEvent,
  loginLimiter,
} = require('../controllers/adminController');
const { saveImage, removeImage } = require('../middleware/eventUpload');
const fallback = require('../data/fallback');

test('sanitizes event HTML and keeps supported editorial formatting', () => {
  const html = cleanDescription(
    '<h2>News</h2><p><strong>Important</strong> <script>alert(1)</script></p>'
      + '<a href="javascript:alert(1)" onclick="alert(1)">bad link</a>'
  );
  assert.match(html, /<h2>News<\/h2>/);
  assert.match(html, /<strong>Important<\/strong>/);
  assert.doesNotMatch(html, /script|onclick|javascript:/i);
});

test('normalizes ampersands and stores event excerpts as plain text', () => {
  const event = eventInput({
    title: 'Research &amp; Innovation',
    description: '<p>Learning &amp; development.</p>',
    status: 'published',
  });

  assert.equal(event.title, 'Research & Innovation');
  assert.equal(event.description, '<p>Learning &amp; development.</p>');
  assert.equal(event.excerpt, 'Learning & development.');
  assert.equal(cleanDescription('<p>Research &amp;amp; innovation.</p>'),
    '<p>Research &amp; innovation.</p>');
});

test('validates required event content and derives the event-card excerpt', () => {
  assert.throws(() => eventInput({ title: 'Update', description: '<p> </p>' }), {
    message: 'Event description is required.',
  });
  assert.throws(() => eventInput({
    description: '<p>Details</p>',
  }), {
    message: 'Event title is required.',
  });

  const event = eventInput({
    title: 'Update',
    description: '<p>Details</p><p>More information.</p>',
    status: 'published',
    eventDate: 'not-a-date',
    category: 'Workshop',
    venue: 'Peshawar',
    registrationUrl: 'javascript:alert(1)',
    socialPostUrl: 'not-a-url',
  });
  assert.equal(event.status, 'published');
  assert.equal(event.category, 'Workshop');
  assert.equal(event.excerpt, 'Details More information.');
  assert.equal(Object.hasOwn(event, 'eventDate'), false);
  assert.equal(Object.hasOwn(event, 'venue'), false);
  assert.equal(Object.hasOwn(event, 'registrationUrl'), false);
  assert.equal(Object.hasOwn(event, 'socialPostUrl'), false);
});

test('creates URL-safe slugs from event titles', () => {
  assert.equal(slugBase('CoE: Digital Skills Workshop!'), 'coe-digital-skills-workshop');
  assert.equal(slugBase('  '), 'event');
});

test('CSRF middleware validates form tokens and rejects missing tokens', () => {
  const session = {};
  const getRequest = {
    method: 'GET',
    session,
    body: {},
    is: () => false,
  };
  const getResponse = { locals: {} };
  let continued = false;
  csrfProtection(getRequest, getResponse, () => { continued = true; });
  assert.equal(continued, true);

  const postRequest = {
    method: 'POST',
    session,
    body: { _csrf: getResponse.locals.csrfToken },
    is: () => false,
  };
  verifyCsrf(postRequest, { status() { return this; }, send() {} }, () => {
    continued = true;
  });
  assert.equal(continued, true);

  let statusCode;
  verifyCsrf({ ...postRequest, body: {} }, {
    status(code) { statusCode = code; return this; },
    send() {},
  }, () => assert.fail('Invalid CSRF token passed'));
  assert.equal(statusCode, 403);
});

test('role middleware rejects content managers from restricted endpoints', () => {
  let statusCode;
  let template;
  requireRole('superadmin')(
    { user: { role: 'content_manager' } },
    {
      status(code) { statusCode = code; return this; },
      render(view) { template = view; },
    },
    () => assert.fail('Restricted request passed authorization')
  );
  assert.equal(statusCode, 403);
  assert.equal(template, 'admin/error');
});

test('authentication middleware redirects anonymous requests to login', () => {
  const req = { session: {} };
  let destination;
  requireAuth(req, {
    redirect(url) { destination = url; },
  }, () => assert.fail('Anonymous request passed authentication'));
  assert.equal(destination, '/admin/login');
  assert.equal(req.session.flash.type, 'error');
});

test('login limiter rejects attempts after the configured threshold', async () => {
  const express = require('express');
  const serverApp = express();
  serverApp.set('view engine', 'ejs');
  serverApp.set('views', path.join(__dirname, '..', 'views'));
  serverApp.locals.csrfToken = 'test-token';
  serverApp.locals.flash = null;
  serverApp.use(express.urlencoded({ extended: false }));
  serverApp.post('/login', loginLimiter, (req, res) => res.sendStatus(204));
  const server = serverApp.listen(0);
  try {
    await new Promise((resolve) => server.once('listening', resolve));
    const url = `http://127.0.0.1:${server.address().port}/login`;
    const statuses = [];
    for (let attempt = 0; attempt < 11; attempt += 1) {
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: 'email=admin%40example.com',
      });
      statuses.push(response.status);
    }
    assert.deepEqual(statuses.slice(0, 10), Array(10).fill(204));
    assert.equal(statuses[10], 429);
  } finally {
    await new Promise((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
    });
  }
});

test('checks image bytes rather than trusting client-provided MIME types', async () => {
  const fakeImage = { buffer: Buffer.from('not an image'), mimetype: 'image/png' };
  await assert.rejects(saveImage(fakeImage), /valid JPG, PNG, or WebP/);

  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l3sAAAAASUVORK5CYII=',
    'base64'
  );
  const image = await saveImage({ buffer: png, mimetype: 'text/plain' });
  try {
    assert.match(image.path, /^\/uploads\/events\/[a-f0-9-]+\.png$/i);
    assert.equal(fs.existsSync(image.diskPath), true);
  } finally {
    await removeImage(image.path);
  }
});

test('event and user schemas include uniqueness and security indexes', () => {
  const eventIndexes = Event.schema.indexes();
  assert.ok(eventIndexes.some(([keys]) => keys.slug === 1));
  assert.ok(eventIndexes.some(([keys]) =>
    keys.status === 1 && keys.isFeatured === 1));
  assert.equal(eventIndexes.some(([, options]) =>
    options.unique && options.partialFilterExpression
      && options.partialFilterExpression.isFeatured === true), false);
  assert.equal(User.schema.path('passwordHash').options.select, false);
  assert.ok(User.schema.indexes().some(([keys, options]) => keys.email === 1 && options.unique));
});

test('drops only the legacy single-feature event index', async () => {
  const dropped = [];
  const collection = {
    async indexes() {
      return [
        { name: '_id_', key: { _id: 1 } },
        {
          name: 'isFeatured_1',
          key: { isFeatured: 1 },
          unique: true,
          partialFilterExpression: { isFeatured: true },
        },
        { name: 'status_1', key: { status: 1 }, unique: true },
      ];
    },
    async dropIndex(name) { dropped.push(name); },
  };
  await removeLegacyFeaturedIndex(collection);
  assert.deepEqual(dropped, ['isFeatured_1']);
});

test('featuring an event leaves other featured events unchanged', async () => {
  const originalUpdateOne = Event.updateOne;
  const updates = [];
  Event.updateOne = async (...args) => { updates.push(args); };
  try {
    await updateFeaturedEvent('0123456789abcdef01234567');
  } finally {
    Event.updateOne = originalUpdateOne;
  }
  assert.deepEqual(updates, [[
    { _id: '0123456789abcdef01234567', status: 'published' },
    { $set: { isFeatured: true } },
  ]]);
});

test('all EJS templates compile', () => {
  const viewsDirectory = path.join(__dirname, '..', 'views');
  function collect(directory) {
    return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
      const target = path.join(directory, entry.name);
      if (entry.isDirectory()) return collect(target);
      return entry.name.endsWith('.ejs') ? [target] : [];
    });
  }
  for (const filename of collect(viewsDirectory)) {
    assert.doesNotThrow(() => ejs.compile(fs.readFileSync(filename, 'utf8')), filename);
  }
});

test('public event cards and all admin templates render with their relative partials', async () => {
  const viewsDirectory = path.join(__dirname, '..', 'views');
  const event = {
    _id: '0123456789abcdef01234567',
    title: 'Digital Skills Workshop',
    slug: 'digital-skills-workshop',
    image: '/uploads/events/example.png',
    excerpt: 'A practical workshop for learners.',
    description: '<p>Workshop details.</p>',
    eventDate: new Date('2026-07-01T00:00:00.000Z'),
    category: 'Workshop',
    venue: 'Peshawar',
    registrationUrl: '',
    socialPostUrl: '',
    status: 'published',
    isFeatured: true,
    createdAt: new Date('2026-06-01T00:00:00.000Z'),
    author: { _id: '0123456789abcdef01234568', name: 'Content Manager' },
  };
  const common = {
    pageTitle: 'Events | CoE',
    pageDescription: 'Latest events.',
    activeNav: 'events',
    admissionNotices: [],
    footerSpokes: fallback.footerSpokes,
  };
  const publicPage = await ejs.renderFile(path.join(viewsDirectory, 'events.ejs'), {
    ...common,
    featuredEvents: [event, {
      ...event,
      _id: '1123456789abcdef01234567',
      slug: 'another-featured-event',
      title: 'Another Featured Event',
    }],
    events: [{
      ...event,
      _id: '2123456789abcdef01234567',
      slug: 'unfeatured-event',
      title: 'Unfeatured Event',
      excerpt: 'Research & innovation for everyone.',
      isFeatured: false,
    }],
    page: 1,
    pages: 1,
  });
  assert.match(publicPage, /Digital Skills Workshop/);
  assert.match(publicPage, /Another Featured Event/);
  assert.equal((publicPage.match(/class="event-featured"/g) || []).length, 2);
  assert.match(publicPage, /data-slide-count="2"/);
  assert.match(publicPage, /Unfeatured Event/);
  assert.match(publicPage, /Research &amp; innovation for everyone\./);
  assert.doesNotMatch(publicPage, /Research &amp;amp; innovation/);
  assert.match(publicPage, /Read More/);
  assert.match(publicPage, /High-Tech&nbsp;Skills/);
  assert.match(publicPage, /More from CoE/);
  assert.doesNotMatch(publicPage, /Previous Events &amp; Latest Updates/);
  assert.doesNotMatch(publicPage, /Date to be announced|<time\b/);
  const eventDetail = await ejs.renderFile(
    path.join(viewsDirectory, 'event-detail.ejs'),
    { ...common, pageDescription: 'Workshop details.', event, preview: false }
  );
  assert.match(eventDetail, /class="event-article-body"/);
  assert.match(eventDetail, /class="event-article-cover"/);
  assert.match(eventDetail, /class="event-article-content"/);
  assert.doesNotMatch(eventDetail, /A practical workshop for learners\.|<time\b/);
  assert.match(eventDetail, /Workshop details\./);

  assert.deepEqual(
    fallback.imsCourses.map((course) => course.title),
    ['Artificial Intelligence', 'E-Commerce']
  );

  const adminCommon = {
    pageTitle: 'Admin test | CoE',
    currentUser: {
      _id: '0123456789abcdef01234569',
      name: 'Super Admin',
      role: 'superadmin',
      canPublish: true,
      canUnpublish: true,
    },
    csrfToken: 'test-token',
    flash: null,
  };
  const adminTemplates = [
    ['dashboard.ejs', { stats: { total: 1, published: 1, drafts: 0 }, events: [event] }],
    ['events.ejs', { events: [event], page: 1, pages: 1, status: '' }],
    ['event-form.ejs', { event, error: '' }],
    ['users.ejs', { users: [] }],
    ['user-form.ejs', { account: { name: '', email: '', role: 'content_manager' }, error: '' }],
    ['change-password.ejs', { error: '' }],
    ['error.ejs', { pageTitle: 'Access denied | CoE Admin', message: 'Access denied.' }],
    ['reset-password.ejs', { account: { _id: event._id, name: 'Content Manager' }, error: '' }],
  ];

  let dashboard;
  for (const [template, locals] of adminTemplates) {
    const rendered = await ejs.renderFile(
      path.join(viewsDirectory, 'admin', template),
      { ...adminCommon, ...locals }
    );
    assert.match(rendered, /class="admin-sidebar"/, `${template} renders the top partial`);
    assert.match(rendered, /\/js\/admin\.js/, `${template} renders the bottom partial`);
    if (template === 'dashboard.ejs') dashboard = rendered;
  }

  assert.match(dashboard, /Total Events/);
  assert.match(dashboard, /Digital Skills Workshop/);
});

test('event editor keeps required content and status controls without removed metadata fields', async () => {
  const form = await ejs.renderFile(
    path.join(__dirname, '..', 'views', 'admin', 'event-form.ejs'),
    {
      pageTitle: 'Event editor | CoE Admin',
      currentUser: {
        _id: '0123456789abcdef01234569',
        name: 'Super Admin',
        role: 'superadmin',
        canPublish: true,
        canUnpublish: true,
      },
      csrfToken: 'test-token',
      flash: null,
      event: { title: '', description: '', image: '', status: 'draft' },
      error: '',
    }
  );

  assert.match(form, /Event title <span>\*<\/span>/);
  assert.match(form, /Cover image <span>\*<\/span>/);
  assert.match(form, /Event description <span>\*<\/span>/);
  assert.match(form, /name="category"/);
  assert.match(form, /name="status"/);
  assert.match(form, /name="isFeatured"/);
  for (const removedField of [
    'eventDate',
    'excerpt',
    'registrationUrl',
    'socialPostUrl',
    'venue',
  ]) {
    assert.doesNotMatch(form, new RegExp(`name="${removedField}"`));
  }
});

test('editing an event populates its existing values in the form', async () => {
  const event = new Event({
    _id: '0123456789abcdef01234567',
    title: 'Digital Skills Workshop',
    slug: 'digital-skills-workshop',
    category: 'Workshop',
    description: '<p>Workshop details.</p>',
    image: '/uploads/events/workshop.png',
    status: 'published',
    author: '0123456789abcdef01234568',
  });
  const originalFindById = Event.findById;
  let rendered;
  Event.findById = async () => event;

  try {
    await getEditEvent(
      { params: { id: String(event._id) }, user: { role: 'superadmin' } },
      {
        status() { return this; },
        render(view, locals) { rendered = { view, locals }; return this; },
      },
      (error) => { throw error; }
    );

    const form = await ejs.renderFile(
      path.join(__dirname, '..', 'views', 'admin', 'event-form.ejs'),
      {
        ...rendered.locals,
        currentUser: {
          _id: '0123456789abcdef01234568',
          role: 'superadmin',
        },
        csrfToken: 'test-token',
        flash: null,
      }
    );
    assert.match(form, /value="Digital Skills Workshop"/);
    assert.match(form, /value="Workshop"/);
    assert.match(form, /src="\/uploads\/events\/workshop\.png"/);
    assert.match(form, /Workshop details\./);
  } finally {
    Event.findById = originalFindById;
  }
});
