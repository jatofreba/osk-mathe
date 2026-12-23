// Verbindung zur Datenbank (PostgreSQL). Zugangsdaten aus .env.
const { Pool } = require('pg');
const { serverfehler } = require('./lib/hilfen');

// ── PostgreSQL Pool ───────────────────────────────────────────────────────────
const pool = new Pool({
  user: process.env.DB_USER || 'postgres',
  password: process.env.DB_PASSWORD || 'test123',
  host: process.env.DB_HOST || 'localhost',
  port: process.env.DB_PORT || 5432,
  database: process.env.DB_NAME || 'lerntheke',
  // Ist nach 10 s keine Verbindung frei, kommt ein Fehler (steht dann im Log) - ohne die Angabe wartet
  // eine Anfrage für immer, und alle weiteren hinter ihr.
  connectionTimeoutMillis: 10000,
});
// Bricht eine ruhende Verbindung ab (Datenbank neu gestartet), meldet pg das hier - ohne Zuhörer
// beendet Node dann den ganzen Server.
if (pool.on) pool.on('error', e => console.error(`✗ ${new Date().toISOString()} Datenbank-Verbindung: ${(e && e.message) || e}`));

// Eine Verbindung für eine Transaktion - klappt es nicht, ist die Antwort schon gegeben (null).
// WICHTIG: solange sie offen ist, jede Abfrage über DIESEN client (auch in den Helfern: hasScheduleConflict,
// mayManageSlot ... nehmen ihn als letztes Argument). Holt sich eine Anfrage eine zweite Verbindung aus
// dem Pool, warten bei genug gleichzeitigen Buchungen alle aufeinander - der Server steht (2026-12-23).
async function verbindung(req, res) {
  try {
    return await pool.connect();
  } catch (e) {
    serverfehler(req, res, e, 'Der Server ist gerade überlastet – bitte gleich noch einmal versuchen.');
    return null;
  }
}

module.exports = { pool, verbindung };
