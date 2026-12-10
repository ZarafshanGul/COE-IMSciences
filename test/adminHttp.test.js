const assert = require('node:assert/strict');
const { test } = require('node:test');

const originalEnvironment = {
  mongodbUri: process.env.MONGODB_URI,
  nodeEnv: process.env.NODE_ENV,
  sessionSecret: process.env.SESSION_SECRET,
};

process.env.MONGODB_URI = '';
process.env.NODE_ENV = 'test';
process.env.SESSION_SECRET = 'test-session-secret-that-is-never-used-outside-tests';
const startupWarnings = [];
const originalConsoleWarn = console.warn;
let app;
try {
  console.warn = (...args) => startupWarnings.push(args.join(' '));
  app = require('../server');
} finally {
  console.warn = originalConsoleWarn;
}

for (const [key, value] of Object.entries({
  MONGODB_URI: originalEnvironment.mongodbUri,
  NODE_ENV: originalEnvironment.nodeEnv,
  SESSION_SECRET: originalEnvironment.sessionSecret,
})) {
  if (value === undefined) delete process.env[key];
  else process.env[key] = value;
}

test('test-mode server startup does not initialize MongoDB or emit a missing-URI warning', () => {
  assert.deepEqual(startupWarnings, []);
});

test('public home and login pages render, and admin routes require a session', async () => {
  const server = app.listen(0);
  try {
    await new Promise((resolve) => server.once('listening', resolve));
    const origin = `http://127.0.0.1:${server.address().port}`;
    const home = await fetch(origin);
    assert.equal(home.status, 200);

    const login = await fetch(`${origin}/admin/login`);
    assert.equal(login.status, 200);
    const setCookie = login.headers.get('set-cookie');
    assert.match(setCookie, /HttpOnly/i);
    assert.match(setCookie, /SameSite=Lax/i);
    const cookie = setCookie.split(';')[0];
    const markup = await login.text();
    const csrf = markup.match(/name="_csrf" value="([^"]+)"/);
    assert.ok(csrf);

    const dashboard = await fetch(`${origin}/admin/dashboard`, {
      headers: { Cookie: cookie },
      redirect: 'manual',
    });
    assert.equal(dashboard.status, 302);
    assert.equal(dashboard.headers.get('location'), '/admin/login');

    const badLogin = await fetch(`${origin}/admin/login`, {
      method: 'POST',
      headers: {
        Cookie: cookie,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: '_csrf=invalid&email=admin%40example.com&password=incorrect',
    });
    assert.equal(badLogin.status, 403);
  } finally {
    await new Promise((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
    });
  }
});

test('development error logging includes diagnostics but redacts sensitive values', () => {
  const errorHandler = app._router.stack
    .map((layer) => layer.handle)
    .filter((handler) => handler.length === 4)
    .pop();
  assert.equal(typeof errorHandler, 'function');

  const originalNodeEnv = process.env.NODE_ENV;
  const originalSessionSecret = process.env.SESSION_SECRET;
  const originalMongoUri = process.env.MONGODB_URI;
  const originalConsoleError = console.error;
  const logs = [];
  const message = [
    'diagnostic failure',
    'password-value',
    'csrf-value',
    'cookie-value',
    'session-value',
    'mongodb+srv://db-user:db-password@cluster.example/db',
    'Bearer auth-token',
  ].join(' ');
  const error = new Error(message);
  const request = {
    originalUrl: '/admin/dashboard',
    headers: { cookie: 'cookie-value', authorization: 'Bearer auth-token' },
    sessionID: 'session-value',
    session: { csrfSecret: 'csrf-value' },
    body: { password: 'password-value' },
    query: {},
  };
  const response = {
    statusCode: 200,
    body: '',
    status(code) { this.statusCode = code; return this; },
    send(body) { this.body = body; return this; },
  };

  try {
    process.env.NODE_ENV = 'development';
    process.env.SESSION_SECRET = 'test-session-secret';
    process.env.MONGODB_URI = 'mongodb://db-user:db-password@cluster.example/db';
    console.error = (...parts) => logs.push(parts.join(' '));
    errorHandler(error, request, response, () => assert.fail('Unexpected next call'));

    const log = logs.join('\n');
    assert.match(log, /"name": "Error"/);
    assert.match(log, /diagnostic failure/);
    assert.match(log, /"stack":/);
    for (const secret of [
      'password-value',
      'csrf-value',
      'cookie-value',
      'session-value',
      'db-password',
      'auth-token',
      'test-session-secret',
    ]) {
      assert.equal(log.includes(secret), false);
    }
    assert.equal(response.statusCode, 500);
    assert.equal(response.body, 'Something went wrong. Please try again later.');

    process.env.NODE_ENV = 'production';
    logs.length = 0;
    errorHandler(error, request, response, () => assert.fail('Unexpected next call'));
    assert.deepEqual(logs, ['[server] Request failed: Error']);
    assert.equal(response.body, 'Something went wrong. Please try again later.');
  } finally {
    process.env.NODE_ENV = originalNodeEnv;
    if (originalSessionSecret === undefined) delete process.env.SESSION_SECRET;
    else process.env.SESSION_SECRET = originalSessionSecret;
    if (originalMongoUri === undefined) delete process.env.MONGODB_URI;
    else process.env.MONGODB_URI = originalMongoUri;
    console.error = originalConsoleError;
  }
});
