const { Pool } = require('pg');

let pool = null;

function shouldUseSsl(connectionString) {
  if (process.env.PG_SSL === 'true') return true;
  if (process.env.PG_SSL === 'false') return false;
  if (!connectionString) return false;
  return /supabase|neon\.tech|render\.com|sslmode=require/i.test(connectionString);
}

function getPool() {
  if (pool) return pool;
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    const err = new Error('DATABASE_URL belum dikonfigurasi pada environment (.env).');
    err.code = 'NO_DATABASE_URL';
    throw err;
  }
  const useSsl = shouldUseSsl(connectionString);
  pool = new Pool({
    connectionString,
    ssl: useSsl ? { rejectUnauthorized: false } : false,
    max: 10,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 8000,
  });
  return pool;
}

module.exports = { getPool };
