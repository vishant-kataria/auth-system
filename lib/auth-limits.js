const { createHash, randomInt } = require('node:crypto');
const { isIP } = require('node:net');
const { ipKeyGenerator } = require('express-rate-limit');
const pool = require('../api/db');

function clientKey(req) {
  const forwarded = process.env.VERCEL === '1' && req.get('x-vercel-forwarded-for');
  return ipKeyGenerator(forwarded && isIP(forwarded) ? forwarded : req.ip);
}

let ready;
async function ensureTable() {
  if (!ready) {
    ready = pool.query(`
      CREATE TABLE IF NOT EXISTS auth_rate_limits (
        bucket text PRIMARY KEY, hits integer NOT NULL, expires_at timestamptz NOT NULL
      )`).catch(error => {
        ready = undefined;
        throw error;
      });
  }
  await ready;
}

// Shared fixed windows across serverless instances. Never store raw IPs or addresses.
class PostgresStore {
  constructor(prefix) { this.prefix = prefix; }
  init(options) { this.windowMs = options.windowMs; }
  bucket(key) { return createHash('sha256').update(this.prefix + ':' + key).digest('hex'); }

  async increment(key) {
    await ensureTable();
    const { rows } = await pool.query(`
      INSERT INTO auth_rate_limits AS t (bucket, hits, expires_at)
      VALUES ($1, 1, now() + $2::integer * interval '1 millisecond')
      ON CONFLICT (bucket) DO UPDATE SET
        hits = CASE WHEN t.expires_at <= now() THEN 1 ELSE t.hits + 1 END,
        expires_at = CASE WHEN t.expires_at <= now() THEN excluded.expires_at ELSE t.expires_at END
      RETURNING hits, expires_at`, [this.bucket(key), this.windowMs]);
    if (randomInt(100) === 0) {
      await pool.query(`DELETE FROM auth_rate_limits WHERE expires_at <= now() AND bucket IN
        (SELECT bucket FROM auth_rate_limits WHERE expires_at <= now() LIMIT 500)`)
        .catch(() => console.warn('Rate limit cleanup deferred'));
    }
    return { totalHits: rows[0].hits, resetTime: rows[0].expires_at };
  }

  async decrement(key) {
    await pool.query('UPDATE auth_rate_limits SET hits = greatest(hits - 1, 0) WHERE bucket = $1', [this.bucket(key)]);
  }

  async resetKey(key) {
    await pool.query('DELETE FROM auth_rate_limits WHERE bucket = $1', [this.bucket(key)]);
  }
}

module.exports = { PostgresStore, clientKey };
