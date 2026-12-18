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
process.env.GOOGLE_CLIENT_ID = 'test-client';
const cookies = new Map();
const cookieHeader = () => Array.from(cookies, ([k,v]) => k+'='+v).join('; ');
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
    reset_otp text, reset_otp_expires_at timestamp, google_id text
  )`);
  await db.exec("INSERT INTO users(username,email,otp,signin_otp,reset_otp) VALUES ('old','old@example.org','123456','123456','123456')");
  server = app.listen(0, '127.0.0.1');
  await require('node:events').once(server, 'listening');
});
after(async () => {
  global.fetch = nativeFetch;
  server?.close();
  await db.close();
});
beforeEach(async () => {
  cookies.clear();
  if ((await db.query("SELECT to_regclass('auth_rate_limits') AS name")).rows[0].name) {
    await db.exec('TRUNCATE auth_rate_limits');
  }
});

async function post(route, body, expected, ip = '192.0.2.1') {
  const res = await fetch('http://127.0.0.1:' + server.address().port + '/api/' + route, {
    method: 'POST', headers: { cookie: cookieHeader(), 'content-type': 'application/json', 'x-vercel-forwarded-for': ip },
    body: JSON.stringify(body)
  });
  for (const c of res.headers.getSetCookie()) {
    const [key,value] = c.split(';')[0].split('=');
    assert.match(c, /HttpOnly/);
    assert.match(c, /Secure/);
    assert.match(c, /SameSite=Lax/);
    if (value) cookies.set(key,value); else cookies.delete(key);
  }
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
  const oldSession = cookieHeader();
  assert.equal((await session()).status, 200);
  await post('signin/forgot-password/lookup', { identifier }, 200);
  await post('signin/forgot-password/send-otp', { email, channel }, 200);
  await post('signin/forgot-password/verify-and-reset', { email, channel, otp: mail[2], newPassword }, 200);
  assert.equal((await session(oldSession)).status, 401);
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
const api = path => 'http://127.0.0.1:' + server.address().port + '/api/' + path;
const session = (cookie = cookieHeader()) => fetch(api('session'), { headers: { cookie } });

test('legacy account retained but old plaintext codes cleared', async () => {
  await session();
  const { rows } = await db.query("SELECT otp, signin_otp, reset_otp FROM users WHERE username='old'");
  assert.deepEqual(rows, [{ otp: null, signin_otp: null, reset_otp: null }]);
});

test('resending revokes the previous browser proof and expired codes cannot sign in', async () => {
  const email = 'tester@example.org';
  const channel = 'email';
  const hash = await require('bcryptjs').hash('resend-test', 10);
  await db.query(`INSERT INTO users(username,email,password_hash,is_verified)
    VALUES ('tester',$1,$2,true) ON CONFLICT(email) DO UPDATE SET password_hash=$2,is_verified=true`, [email,hash]);
  await post('signin', {identifier:email,password:'resend-test'}, 200);
  await post('signin/send-otp', {email,channel}, 200);
  const old = cookies.get('__Host-login_signin');
  await post('signin/send-otp', {email,channel}, 200);
  const fresh = cookies.get('__Host-login_signin');
  cookies.set('__Host-login_signin',old);
  await post('signin/verify-otp', {email,channel,otp:mail.at(-2)}, 400);
  cookies.set('__Host-login_signin',fresh);
  await db.exec("UPDATE auth_grants SET expires_at=now() WHERE purpose='signin'");
  await post('signin/verify-otp', {email,channel,otp:mail.at(-1)}, 400);
  assert.equal((await session()).status,401);
});

test('password proof, code and session are browser-bound, single-use and revocable', async () => {
  const email = 'tester@example.org';
  const channel = 'email';
  const hash = await require('bcryptjs').hash('local-password', 10);
  await db.query(`INSERT INTO users(username,email,password_hash,is_verified)
    VALUES ('tester',$1,$2,true) ON CONFLICT(email) DO UPDATE SET password_hash=$2,is_verified=true`, [email,hash]);
  await post('signin/send-otp', {email,channel}, 400);
  await post('signup/complete', {email}, 400);
  await post('signin', {identifier:email,password:'local-password'}, 200);
  await post('signin/send-otp', {email:'someone@example.org',channel}, 400);
  await post('signin/send-otp', {email,channel}, 200);
  const otp = mail.at(-1);
  const grant = (await db.query("SELECT code_hash FROM auth_grants WHERE purpose='signin'")).rows.at(-1);
  assert.match(grant.code_hash,/^[a-f0-9]{64}$/);
  const browser = new Map(cookies);
  cookies.clear();
  await post('signin/verify-otp', {email,channel,otp}, 400);
  for (const [k,v] of browser) cookies.set(k,v);
  const verify = () => fetch(api('signin/verify-otp'), {
    method:'POST', headers:{cookie:cookieHeader(),'content-type':'application/json'},
    body:JSON.stringify({email,otp,channel})
  });
  const responses = await Promise.all([verify(),verify()]);
  assert.deepEqual(responses.map(r=>r.status).sort(),[200,400]);
  const issued = responses.find(r=>r.ok).headers.getSetCookie().find(c=>c.startsWith('__Host-login_session=') && !c.startsWith('__Host-login_session=;'));
  const token = issued.split(';')[0];
  const [key,value] = token.split('=');
  cookies.set(key,value);
  assert.equal((await session(token)).status,200);
  assert.equal((await session(token+'0')).status,401);
  await post('logout',{},200);
  assert.equal((await session(token)).status,401);
});

test('reject foreign origins and prevent cached session responses', async () => {
  const response = await fetch(api('session'),{headers:{origin:'https://other.example'}});
  assert.equal(response.status,403);
  assert.equal(response.headers.has('access-control-allow-origin'),false);
  const local = await fetch(api('session'),{headers:{origin:'https://login.vishant.me'}});
  assert.equal(local.status,401);
  assert.equal(local.headers.get('cache-control'),'no-store');
});

test('Google requires a verified, matching subject and never links by email', async t => {
  let payload = {email:'google@example.org', sub:'subject-a', email_verified:false};
  t.mock.method(require('google-auth-library').OAuth2Client.prototype,'verifyIdToken',async options => {
    assert.equal(options.audience,'test-client');
    return {getPayload:()=>payload};
  });
  const sign = status => post('auth/google',{credential:'mock'},status);
  await sign(400);
  payload.email_verified = true;
  await sign(200);
  await sign(200);
  assert.equal((await session()).status,200);
  payload.sub = 'subject-b';
  await sign(409);
  await db.query("INSERT INTO users(email,username,is_verified) VALUES ('existing@example.org','existing',true)");
  payload.email = 'existing@example.org';
  await sign(409);
  await db.exec("UPDATE auth_grants SET expires_at=now()-interval '1 minute'");
  assert.equal((await session()).status,401);
});
