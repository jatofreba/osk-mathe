// OSKlar - Einstieg: .env laden, Datenbank anlegen/migrieren, dann die App starten.
// Der Server selbst liegt in server/: app.js (Middleware, Routen in Reihenfolge), db.js, schema.js,
// auth.js, lib/ (fachliche Regeln: Talks, Halbjahr, LZK, Konflikte ...) und routes/ (je Thema ein Router).
require('dotenv').config({ path: require('path').join(__dirname, '.env'), quiet: true });
const { app } = require('./server/app');
const { initDB } = require('./server/schema');

const PORT = process.env.PORT || 3000;

// ── Start ─────────────────────────────────────────────────────────────────────
initDB().then(() => {
  // Express 5 meldet Startfehler (z.B. Port belegt) hier statt abzustürzen - dann beenden,
  // damit pm2 neu startet, statt dass ein Prozess ohne Port weiterläuft.
  app.listen(PORT, err => {
    if (err) { console.error('Start fehlgeschlagen:', err.message); process.exit(1); }
    console.log(`✓ Lerntheke auf Port ${PORT}`);
  });
}).catch(err => {
  console.error('DB Init fehlgeschlagen:', err);
  process.exit(1);
});
