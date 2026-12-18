const crypto = require('node:crypto');
const pool = require('../api/db');
const secure = process.env.VERCEL === '1' || process.env.NODE_ENV === 'production';
const options = { httpOnly: true, secure, sameSite: 'lax', path: '/' };
const name = purpose => (secure ? '__Host-' : '') + 'login_' + purpose;
const digest = value => crypto.createHash('sha256').update(value).digest('hex');
const proof = (secret, code) => crypto.createHmac('sha256', secret).update(code).digest('hex');

function secretFor(req, purpose) {
  const prefix = name(purpose) + '=';
  return req.get('cookie')?.split(/;\s*/).find(c => c.startsWith(prefix))?.slice(prefix.length);
}

let ready;
async function setup() {
  if (!ready) ready = (async () => {
    await pool.schemaReady;
    // Upgrade legacy installations once. In-flight codes from the previous release are invalid.
    await pool.query(`DO $migration$
      BEGIN
        IF NOT EXISTS (SELECT FROM pg_attribute WHERE attrelid='users'::regclass
                       AND attname='auth_version' AND NOT attisdropped) THEN
          ALTER TABLE users ADD COLUMN IF NOT EXISTS auth_version integer NOT NULL DEFAULT 0;
          IF EXISTS (SELECT FROM pg_attribute WHERE attrelid='users'::regclass
                     AND attname='otp' AND NOT attisdropped) THEN
            UPDATE users SET otp=NULL, signin_otp=NULL, reset_otp=NULL
              WHERE otp IS NOT NULL OR signin_otp IS NOT NULL OR reset_otp IS NOT NULL;
          END IF;
        END IF;
      END $migration$`);
    await pool.query(`CREATE TABLE IF NOT EXISTS auth_grants (
      token_hash text PRIMARY KEY, user_id integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      version integer NOT NULL, purpose text NOT NULL, code_hash text, expires_at timestamptz NOT NULL
    )`);
    await pool.query('CREATE INDEX IF NOT EXISTS auth_grants_expiry ON auth_grants(expires_at)');
    await pool.query('CREATE UNIQUE INDEX IF NOT EXISTS users_google_subject ON users(google_id) WHERE google_id IS NOT NULL');
  })().catch(err => { ready = undefined; throw err; });
  return ready;
}

async function issue(res, purpose, user, code) {
  const secret = crypto.randomBytes(32).toString('hex');
  const seconds = purpose === 'session' ? 43200 : 600;
  await pool.query('DELETE FROM auth_grants WHERE expires_at <= now()');
  await pool.query(`INSERT INTO auth_grants VALUES ($1,$2,$3,$4,$5,now()+$6::int*interval '1 second')`,
    [digest(secret), user.id, user.auth_version, purpose, code ? proof(secret, code) : null, seconds]);
  res.cookie(name(purpose), secret, { ...options, maxAge: seconds * 1000 });
}

// Only the browser holds the HMAC key. A database dump cannot be used to enumerate six-digit codes.
async function read(req, purpose, { consume = false, code, email } = {}) {
  const secret = secretFor(req, purpose);
  if (!secret || !/^[a-f0-9]{64}$/.test(secret)) return;
  const fields = 'u.id, u.email, u.username, u.auth_version';
  const sql = consume ? 'DELETE FROM auth_grants g USING users u' :
    'SELECT ' + fields + ' FROM auth_grants g, users u';
  const result = await pool.query(`${sql}
    WHERE g.token_hash=$1 AND g.purpose=$2 AND g.expires_at>now()
      AND u.id=g.user_id AND u.auth_version=g.version
      AND ($3::text IS NULL OR u.email=$3) AND g.code_hash IS NOT DISTINCT FROM $4::text
      AND (g.purpose IN ('signup','complete') OR u.is_verified)
    ${consume ? 'RETURNING ' + fields : ''}`,
    [digest(secret), purpose, email || null, code ? proof(secret, code) : null]);
  return result.rows[0];
}

async function revoke(req, res, purpose) {
  const secret = secretFor(req, purpose);
  if (secret) await pool.query('DELETE FROM auth_grants WHERE token_hash=$1 AND purpose=$2', [digest(secret), purpose]);
  res.clearCookie(name(purpose), options);
}

module.exports = { setup, issue, read, revoke };
