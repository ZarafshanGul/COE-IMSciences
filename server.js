require('dotenv').config();

const path = require('path');
const crypto = require('crypto');
const express = require('express');
const morgan = require('morgan');
const cors = require('cors');
const session = require('express-session');
const MongoStore = require('connect-mongo').default;
const mongoose = require('mongoose');

const { connectDB } = require('./config/db');

const pageRoutes = require('./routes/pages');
const apiRoutes = require('./routes/api');
const pageController = require('./controllers/pageController');
const fallback = require('./data/fallback');
const adminRoutes = require('./routes/admin');

const app = express();

app.set('trust proxy', 1);

if (process.env.NODE_ENV === 'production' && !process.env.MONGODB_URI) {
  throw new Error('MONGODB_URI must be configured in production.');
}

// ==========================================
// Global Google Form Link
// ==========================================
app.locals.applyFormLink = 'https://forms.gle/zwhmB7dya9mW47xp7';
app.locals.applyNowSpokes = fallback.centers.filter((center) =>
  center.type === 'spoke' && center.registrationsOpen
);
app.locals.closedAdmissionCenters = fallback.centers.filter((center) =>
  !center.registrationsOpen
);
app.locals.admissionNotices = fallback.centers
  .filter((center) => center.type === 'spoke' && center.registrationsOpen)
  .map((center) => ({ center, admissions: fallback.spokePages[center.slug] }))
  .filter(({ admissions }) => admissions && admissions.applyLink);

// Static-backed legacy pages remain available while the existing DB connection
// initializes; the event CMS requires MongoDB for its dynamic content.
if (process.env.NODE_ENV !== 'test') {
  connectDB();
}

// ---------- View engine ----------
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));

// ---------- Core middleware ----------
app.use(morgan(process.env.NODE_ENV === 'production' ? 'tiny' : 'dev'));
app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

const sessionSecret = process.env.SESSION_SECRET
  || (process.env.NODE_ENV === 'production'
    ? null
    : crypto.randomBytes(48).toString('hex'));

if (!sessionSecret || sessionSecret.length < 32) {
  throw new Error('SESSION_SECRET must contain at least 32 characters.');
}

const sessionStore = process.env.MONGODB_URI
  ? MongoStore.create({
    clientPromise: mongoose.connection
      .asPromise()
      .then((connection) => connection.getClient()),
    collectionName: 'sessions',
    touchAfter: 24 * 60 * 60,
  })
  : new session.MemoryStore();

app.use(session({
  name: 'coe.sid',
  secret: sessionSecret,
  resave: false,
  saveUninitialized: false,
  store: sessionStore,
  cookie: {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    maxAge: 8 * 60 * 60 * 1000,
  },
}));

// ---------- Static assets ----------
app.use('/uploads/events', express.static(path.resolve(
  __dirname,
  process.env.EVENT_UPLOAD_DIR || 'public/uploads/events'
), { dotfiles: 'deny', index: false, fallthrough: false }));
app.use(express.static(path.join(__dirname, 'public')));

// ---------- Routes ----------
app.use('/api', apiRoutes);
app.use('/admin', adminRoutes);
app.use('/', pageRoutes);

// ---------- 404 ----------
app.use(pageController.render404);

// ---------- Error handler ----------
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  if (err.status && err.status < 500) {
    return res.status(err.status).send(err.message);
  }
  if (process.env.NODE_ENV === 'development') {
    const details = {
      name: err.name || 'Error',
      message: err.message || '',
      stack: err.stack || '',
    };
    const sensitiveValues = [
      process.env.MONGODB_URI,
      process.env.SESSION_SECRET,
      req.sessionID,
    ];
    const sensitiveKey = /cookie|session|password|secret|token|authorization|api[-_]?key|csrf/i;

    for (const source of [req.headers, req.body, req.query, req.session]) {
      if (!source) continue;
      for (const [key, value] of Object.entries(source)) {
        if (!sensitiveKey.test(key)) continue;
        if (typeof value === 'string') sensitiveValues.push(value);
        else if (Array.isArray(value)) sensitiveValues.push(...value.filter((item) => typeof item === 'string'));
      }
    }

    const safeDetails = JSON.stringify(details, (key, value) => {
      if (typeof value !== 'string') return value;
      let sanitized = value;
      for (const sensitiveValue of sensitiveValues) {
        if (sensitiveValue) sanitized = sanitized.split(sensitiveValue).join('[REDACTED]');
      }
      return sanitized
        .replace(/mongodb(?:\+srv)?:\/\/[^\s'"]+/gi, '[REDACTED MongoDB URI]')
        .replace(/\bBearer\s+\S+/gi, 'Bearer [REDACTED]');
    }, 2);
    console.error('[server] Request failed in development:', safeDetails);
  } else {
    console.error('[server] Request failed:', err.name || 'Error');
  }
  res.status(500);
  if (req.originalUrl.startsWith('/api')) {
    return res.json({ message: 'Server error' });
  }
  res.send('Something went wrong. Please try again later.');
});

const PORT = process.env.PORT || 3000;

// Vercel imports this file as a serverless function (see vercel.json), so we
// only call app.listen() when running locally / on a traditional Node host.
if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`COE IMSciences server running at http://localhost:${PORT}`);
  });
}

module.exports = app;
