// Verbindung zur Datenbank (PostgreSQL). Zugangsdaten aus .env.
const { Pool } = require('pg');

// ── PostgreSQL Pool ───────────────────────────────────────────────────────────
const pool = new Pool({
  user: process.env.DB_USER || 'postgres',
  password: process.env.DB_PASSWORD || 'test123',
  host: process.env.DB_HOST || 'localhost',
  port: process.env.DB_PORT || 5432,
  database: process.env.DB_NAME || 'lerntheke'
});

module.exports = { pool };
