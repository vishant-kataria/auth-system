// Match the UTC runtime for timestamp columns in the embedded database.
process.env.TZ = 'UTC';
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { PGlite } = require('@electric-sql/pglite');
const db = new PGlite();
require.cache[require.resolve('../api/db')] = { exports: db };
process.env.RESEND_API_KEY = 're_test';
process.env.RESEND_FROM = 'auth@example.org';
process.env.VERCEL = '1';
const mail = [];
const nativeFetch = global.fetch;
global.fetch = async (url, options) => {
  if (String(url).startsWith('http://127.0.0.1:')) return nativeFetch(url, options);
  assert.equal(url, 'https://api.resend.com/emails');
  assert.equal(options.headers.Authorization, 'Bearer re_test');
  const msg = JSON.parse(options.body);
  assert.equal(msg.from, 'auth@example.org');
  assert.deepEqual(msg.to, ['tester@example.org']);
  mail.push(msg.text.match(/\d{6}/)[0]);
  return Response.json({ id: 'mock-id' });
};
const app = require('../api/index');
let server;

before(async () => {
  await db.exec(`CREATE TABLE users (
    id serial PRIMARY KEY, username text UNIQUE, full_name text, email text UNIQUE,
    password_hash text, otp text, otp_expires_at timestamp, is_email_verified boolean,
    is_verified boolean, signin_otp text, signin_otp_expires_at timestamp,
    reset_otp text, reset_otp_expires_at timestamp
  )`);
  server = app.listen(0, '127.0.0.1');
  await require('node:events').once(server, 'listening');
});
after(async () => {
  global.fetch = nativeFetch;
  server?.close();
  await db.close();
});
beforeEach(async () => {
  if ((await db.query("SELECT to_regclass('auth_rate_limits') AS name")).rows[0].name) {
    await db.exec('TRUNCATE auth_rate_limits');
  }
});

async function post(route, body, expected, ip = '192.0.2.1') {
  const res = await fetch('http://127.0.0.1:' + server.address().port + '/api/' + route, {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-vercel-forwarded-for': ip },
    body: JSON.stringify(body)
  });
  const data = await res.json();
  assert.equal(res.status, expected, route + ' ' + data.message);
  if (expected === 429) assert.ok(Number(res.headers.get('retry-after')) > 0);
  return data;
}

test('signup, login, one-time email verification and password recovery', async () => {
  const email = 'tester@example.org';
  const password = 'local-test-only';
  const channel = 'email';
  const identifier = email;
  const newPassword = 'replacement-test-only';
  await post('signup', { email, username: 'tester', fullName: 'Test User', password }, 200);
  await post('signup/verify-email', { email, otp: mail[0] }, 200);
  await post('signup/complete', { email }, 200);
  await post('signin', { identifier, password }, 200);
  await post('signin/send-otp', { email, channel }, 200);
  await post('signin/verify-otp', { email, channel, otp: mail[1] }, 200);
  await post('signin/verify-otp', { email, channel, otp: mail[1] }, 400);
  await post('signin/forgot-password/lookup', { identifier }, 200);
  await post('signin/forgot-password/send-otp', { email, channel }, 200);
  await post('signin/forgot-password/verify-and-reset', { email, channel, otp: mail[2], newPassword }, 200);
  await post('signin', { identifier, password }, 400);
  await post('signin', { identifier, password: newPassword }, 200);
  assert.equal(mail.length, 3);
});

test('recipient budget spans IPs and delivery routes, then expires', async () => {
  for (let i = 1; i <= 5; i++) {
    await post('signin/send-otp', { email: 'a@example.org', channel: 'email' }, 400, '192.0.2.' + i);
  }
  await post('signin/forgot-password/send-otp', { email: 'A@example.org' }, 429);
  await db.exec("UPDATE auth_rate_limits SET expires_at = now() - interval '1 second'");
  await post('signin/send-otp', { email: 'a@example.org' }, 400);
});

test('IP budget covers all routes, including malformed requests', async () => {
  for (let i = 0; i < 60; i++) await post('signin', { identifier: [] }, 400);
  for (const path of ['signup','signup/verify-email','signup/complete','signin','signin/send-otp',
    'signin/verify-otp','signin/forgot-password/lookup','signin/forgot-password/send-otp',
    'signin/forgot-password/verify-and-reset','auth/google']) await post(path, {}, 429);
  await post('auth/google', {}, 400, '192.0.2.2');
});
