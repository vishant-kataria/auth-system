const express = require('express');
const grants = require('../lib/grants');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const path = require('path');
const { OAuth2Client } = require('google-auth-library');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

const pool = require('./db');
const googleClient = new OAuth2Client(process.env.GOOGLE_CLIENT_ID);

const { rateLimit } = require('express-rate-limit');
const { PostgresStore, clientKey } = require('../lib/auth-limits');

const common = {
  windowMs: 10 * 60 * 1000,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { message: 'Too many attempts. Please try again later.' }
};
const authLimit = rateLimit({
  ...common, limit: 60, store: new PostgresStore('ip'), keyGenerator: clientKey
});

function byField(scope, field, limit) {
  return rateLimit({
    ...common, limit, store: new PostgresStore(scope),
    skip: req => !req.body?.[field],
    keyGenerator: req => req.body[field].trim().toLowerCase()
  });
}

const sendLimit = byField('send', 'email', 5);
const verifyLimit = byField('verify', 'email', 10);
const passwordLimit = byField('password', 'identifier', 10);
const lookupLimit = byField('lookup', 'identifier', 10);

function validateBody(req, res, next) {
  if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body) ||
      Object.values(req.body).some(value => typeof value !== 'string')) {
    return res.status(400).json({ message: 'Invalid request.' });
  }
  next();
}

const app = express();
app.disable('x-powered-by');
app.use('/api', async (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  const origin = req.get('origin');
  const local = !process.env.VERCEL && process.env.NODE_ENV !== 'production' &&
    /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin) && origin === 'http://' + req.get('host');
  if ((origin && origin !== 'https://login.vishant.me' && !local) ||
      req.get('sec-fetch-site') === 'cross-site') {
    return res.status(403).json({ message: 'Origin not allowed.' });
  }
  if (req.method === 'POST' && !req.is('application/json')) {
    return res.status(415).json({ message: 'JSON required.' });
  }
  await grants.setup();
  next();
});
app.use(express.json({ limit: '16kb' }));
app.use(express.static(path.join(__dirname, '..', 'public')));

// ============================================
// HELPERS
// ============================================

function generateOtp() {
  return crypto.randomInt(100000, 1000000).toString();
}


async function sendEmailOtp(toEmail, otp, subject, headingText) {
  if (!/^[^\s@,;<>]+@[^\s@,;<>]+$/.test(toEmail)) {
    throw new Error('Invalid verification recipient');
  }
  const message = {
    to: [toEmail],
    from: process.env.RESEND_FROM || 'Vishant Authentication <auth@vishant.me>',
    subject,
    text: `Your verification code is: ${otp}\nThis code will expire in 10 minutes.`,
    html: `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#fefae9">
      <tr><td align="center" style="padding:26px 22px">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:460px;text-align:left;color:#30553e;font:16px/1.55 Arial,sans-serif">
          <tr><td style="padding-bottom:20px">
            <table role="presentation" cellpadding="0" cellspacing="0"><tr>
              <td width="43"><img src="https://vishant.me/desktop/crane-09c.png" width="32" height="32" alt="" style="display:block;border:0"></td>
              <td style="font:italic 22px Georgia,serif;color:#30553e">Vishant Kataria</td>
            </tr></table>
          </td></tr>
          <tr><td style="border-top:1px solid #cdd4bd;padding:28px 0 20px"><h1 style="font:italic 34px/1.2 Georgia,serif;margin:0 0 14px">${headingText}</h1><p style="margin:0 0 22px">Enter this code to continue. It expires in <strong>10 minutes</strong>.</p><div dir="ltr" style="background:#e9eedc;border:1px solid #cdd4bd;border-radius:12px;padding:19px 0;text-align:center;font:bold 32px/1.3 monospace;letter-spacing:5px;color:#213f30">${otp}</div></td></tr>
          <tr><td style="border-top:1px solid #cdd4bd;padding-top:18px;font:14px/1.5 Arial,sans-serif;color:#47604e">Never share this code. If you didn’t request it, you can ignore this email.
            <p style="margin:15px 0 0"><a href="https://vishant.me/" style="color:#30553e">vishant.me</a></p>
          </td></tr>
        </table>
      </td></tr>
    </table>`,
  };
  if (!process.env.RESEND_API_KEY) throw new Error('RESEND_API_KEY is missing');
  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
      'Content-Type': 'application/json',
      'User-Agent': 'vishant-login/1.0'
    },
    body: JSON.stringify(message),
    signal: AbortSignal.timeout(8000)
  });
  if (!response.ok || !(await response.json()).id) {
    throw new Error('Resend did not accept verification email');
  }
}

function maskEmail(email) {
  const [local, domain] = email.split('@');
  if (local.length <= 2) return local[0] + '***@' + domain;
  return local[0] + '***' + local[local.length - 1] + '@' + domain;
}

// ============================================
const invalid = (res, message = 'Invalid or expired verification. Please start again.') =>
  res.status(400).json({ message });
const validPassword = value => value?.length >= 6 && Buffer.byteLength(value) <= 72;
const fields = 'id, username, email, auth_version';
const route = (path, ...handlers) => app.post('/api/' + path, authLimit, validateBody, ...handlers);

async function login(req, res, user) {
  await grants.revoke(req, res, 'session');
  await grants.issue(res, 'session', user);
  res.json({ message: 'Signed in.', user: { id: user.id, username: user.username, email: user.email } });
}

app.get('/api/session', async (req, res) => {
  const user = await grants.read(req, 'session');
  if (!user) return res.status(401).json({ message: 'Please sign in.' });
  res.json({ username: user.username, email: user.email });
});

route('logout', async (req, res) => {
  for (const purpose of ['session', 'password', 'signin', 'reset', 'signup', 'complete']) {
    await grants.revoke(req, res, purpose);
  }
  res.json({ message: 'Signed out.' });
});

async function send(req, res, user, purpose, title) {
  const code = generateOtp();
  await grants.revoke(req, res, purpose);
  await sendEmailOtp(user.email, code, title, title);
  await grants.issue(res, purpose, user, code);
  res.json({ message: 'Check your email for your verification code.' });
}

async function consumeCode(req, purpose) {
  const { email, otp, channel } = req.body;
  if (!email || !/^\d{6}$/.test(otp) || (purpose !== 'signup' && channel !== 'email')) return;
  return grants.read(req, purpose, { consume: true, email, code: otp });
}

route('signup', sendLimit, async (req, res) => {
  const { username, fullName, email, password } = req.body;
  if (!username?.trim() || !fullName?.trim() || !email || !/^[^\s@,;<>]+@[^\s@,;<>]+$/.test(email) ||
      !validPassword(password)) return invalid(res, 'Check your details and password length.');
  const hash = await bcrypt.hash(password, 10);
  const { rows } = await pool.query(`
    INSERT INTO users (username,full_name,email,password_hash,is_email_verified,is_verified)
    VALUES ($1,$2,$3,$4,false,false)
    ON CONFLICT (email) DO UPDATE SET username=$1, full_name=$2, password_hash=$4,
      is_email_verified=false, auth_version=users.auth_version+1
    WHERE users.is_verified IS NOT TRUE AND users.google_id IS NULL
    RETURNING ${fields}`, [username, fullName, email, hash]);
  if (!rows.length) return invalid(res, 'Email or username already registered.');
  await send(req, res, rows[0], 'signup', 'Verify your email');
});

route('signup/verify-email', verifyLimit, async (req, res) => {
  const user = await consumeCode(req, 'signup');
  if (!user) return invalid(res);
  await grants.issue(res, 'complete', user);
  res.json({ message: 'Email verified.' });
});

route('signup/complete', async (req, res) => {
  const { email } = req.body;
  if (!email) return invalid(res);
  const user = await grants.read(req, 'complete', { consume: true, email });
  if (!user) return invalid(res);
  const result = await pool.query(`UPDATE users SET is_verified=true, is_email_verified=true
    WHERE id=$1 AND auth_version=$2 AND NOT is_verified`, [user.id, user.auth_version]);
  if (!result.rowCount) return invalid(res);
  await login(req, res, user);
});

async function lookup(identifier) {
  if (!identifier) return;
  const column = identifier.includes('@') ? 'email' : 'username';
  const { rows } = await pool.query(`SELECT ${fields},password_hash FROM users
    WHERE ${column}=$1 AND is_verified`, [identifier]);
  return rows[0];
}

route('signin', passwordLimit, async (req, res) => {
  const { identifier, password } = req.body;
  if (!identifier || !password) return invalid(res, 'Enter your credentials.');
  const user = await lookup(identifier);
  if (!user?.password_hash || !await bcrypt.compare(password, user.password_hash)) {
    return invalid(res, 'Invalid credentials.');
  }
  await grants.revoke(req, res, 'signin');
  await grants.revoke(req, res, 'password');
  await grants.issue(res, 'password', user);
  res.json({ email: user.email });
});

route('signin/send-otp', sendLimit, async (req, res) => {
  const { email, channel } = req.body;
  if (!email || channel !== 'email') return invalid(res);
  const user = await grants.read(req, 'password', { email });
  if (!user) return invalid(res);
  await send(req, res, user, 'signin', 'Verify your sign-in');
});

route('signin/verify-otp', verifyLimit, async (req, res) => {
  const user = await consumeCode(req, 'signin');
  if (!user) return invalid(res);
  const password = await grants.read(req, 'password', { consume: true, email: user.email });
  if (!password || password.id !== user.id) return invalid(res);
  await login(req, res, user);
});

route('signin/forgot-password/lookup', lookupLimit, async (req, res) => {
  const user = await lookup(req.body.identifier);
  if (!user) return invalid(res, 'No verified account found.');
  res.json({ email: user.email, maskedEmail: maskEmail(user.email) });
});

route('signin/forgot-password/send-otp', sendLimit, async (req, res) => {
  const { email, channel } = req.body;
  if (!email || channel !== 'email') return invalid(res);
  const user = await lookup(email);
  if (!user || user.email !== email) return invalid(res);
  await send(req, res, user, 'reset', 'Reset your password');
});

route('signin/forgot-password/verify-and-reset', verifyLimit, async (req, res) => {
  if (!validPassword(req.body.newPassword)) return invalid(res, 'Check your password length.');
  const user = await consumeCode(req, 'reset');
  if (!user) return invalid(res);
  const hash = await bcrypt.hash(req.body.newPassword, 10);
  const result = await pool.query(`UPDATE users SET password_hash=$1, auth_version=auth_version+1
    WHERE id=$2 AND auth_version=$3`, [hash, user.id, user.auth_version]);
  if (!result.rowCount) return invalid(res);
  await grants.revoke(req, res, 'session');
  res.json({ message: 'Password reset successfully.' });
});

route('auth/google', async (req, res) => {
  if (!req.body.credential) return invalid(res);
  if (!process.env.GOOGLE_CLIENT_ID) return res.sendStatus(503);
  let payload;
  try {
    const ticket = await googleClient.verifyIdToken({
      idToken: req.body.credential, audience: process.env.GOOGLE_CLIENT_ID
    });
    payload = ticket.getPayload();
  } catch {
    return invalid(res, 'Google authentication failed.');
  }
  const { sub, email, email_verified, name } = payload || {};
  if (!sub || !email || email_verified !== true) return invalid(res, 'Verified Google account required.');
  const { rows } = await pool.query(`SELECT ${fields},google_id,is_verified FROM users
    WHERE google_id=$1 OR lower(email)=lower($2)`, [sub, email]);
  if (rows.length) {
    const user = rows[0];
    if (rows.length !== 1 || !user.is_verified || user.google_id !== sub ||
        user.email.toLowerCase() !== email.toLowerCase()) {
      return res.status(409).json({ message: 'Please use the original sign-in method for this account.' });
    }
    return login(req, res, user);
  }
  const username = email.split('@')[0] + '_' + crypto.randomBytes(5).toString('hex');
  const created = await pool.query(`INSERT INTO users
    (username,full_name,email,google_id,password_hash,is_verified,is_email_verified)
    VALUES ($1,$2,$3,$4,'',true,true) RETURNING ${fields}`, [username, name || username, email, sub]);
  await login(req, res, created.rows[0]);
});

app.use((error, req, res, next) => {
  if (res.headersSent) return next(error);
  if (error.code === '23505') return invalid(res, 'Email or username already registered.');
  if ([400, 413].includes(error.status)) return res.status(error.status).json({ message: 'Invalid request.' });
  console.error('Authentication service unavailable');
  res.status(503).json({ message: 'Temporarily unavailable. Please try again later.' });
});

module.exports = app;
