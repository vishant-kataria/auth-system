const { Pool } = require('pg');
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: { rejectUnauthorized: false }
});

async function resetTable() {
  try {
    await pool.query('DROP TABLE IF EXISTS auth_grants');
    await pool.query('DROP TABLE IF EXISTS users');
    await pool.query(`
      CREATE TABLE users (
        id SERIAL PRIMARY KEY,
        username VARCHAR(255) UNIQUE NOT NULL,
        full_name VARCHAR(255) NOT NULL,
        email VARCHAR(255) UNIQUE NOT NULL,
        password_hash VARCHAR(255) NOT NULL,

        is_email_verified BOOLEAN DEFAULT FALSE,

        -- Fully verified account flag
        is_verified BOOLEAN DEFAULT FALSE,

        -- Google OAuth
        google_id VARCHAR(255) NULL,

        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `);
    console.log('SUCCESS: Table recreated.');
    process.exit(0);
  } catch (err) {
    console.error('Error:', err);
    process.exit(1);
  }
}
resetTable();
