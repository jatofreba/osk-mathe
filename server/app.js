// Die Express-App: Middleware, Seiten (Startseite mit Stand, Lerntheken-HTML), statische Dateien,
// Sitzungen - dann die Routen der Themen in fester Reihenfolge (die erste passende gewinnt) und
// zuletzt der Catch-all.
const express = require('express');
const session = require('express-session');
const pgSession = require('connect-pg-simple')(session);
const path = require('path');
const fs = require('fs');

const { pool } = require('./db');
const { passwortwechselErzwingen } = require('./auth');

// Wurzel des Projekts (eine Ebene ueber server/) - dort liegen public/ und .env.
const WURZEL = path.join(__dirname, '..');

const app = express();

// ── Middleware ────────────────────────────────────────────────────────────────
app.use(express.json({ limit: '2mb' }));
app.use(express.urlencoded({ extended: true }));
// Express 5 lässt req.body ohne Inhalt leer (undefined); die Routen lesen req.body.x wie unter
// Express 4, wo es dann {} war - so bleibt es.
app.use((req, res, next) => { if (req.body === undefined) req.body = {}; next(); });
const { execSync } = require('child_process');
const GIT_HASH = (() => { try { return execSync('git rev-parse --short HEAD').toString().trim(); } catch { return Date.now(); } })();

app.get('/api/version', (req, res) => res.json({ hash: GIT_HASH, ts: new Date().toISOString() }));

// Inject git hash as cache-buster into lerntheke HTML files (must be before static middleware)
// Nur schlichte Namen (kreise-und-zylinder): sonst führte /lerntheken/..%2F…html aus dem Ordner heraus.
app.get('/lerntheken/:file.html', (req, res) => {
  if (!/^[\w-]+$/.test(req.params.file)) return res.status(404).send('Not found');
  const filePath = path.join(WURZEL, 'public', 'lerntheken', req.params.file + '.html');
  if (!fs.existsSync(filePath)) return res.status(404).send('Not found');
  let html = fs.readFileSync(filePath, 'utf8');
  html = html.replace(/lerntheke\.js\?v=[^"']*/g, `lerntheke.js?v=${GIT_HASH}`);
  html = html.replace(/lerntheke\.css\?v=[^"']*/g, `lerntheke.css?v=${GIT_HASH}`);
  res.setHeader('Cache-Control', 'no-cache');
  res.send(html);
});

// Die Startseite bindet ihre Stylesheets (public/css) und Skripte (public/js) mit ?v=dev ein. Die
// liegen eine Stunde im Browser-Cache (express.static) - mit dem Stand (Git-Hash) an jeder Adresse
// bekommt nach einem Update niemand alte Skripte zur neuen Seite. Die Seite selbst nie cachen.
let indexHtmlCache = null;
function sendeIndexHtml(req, res) {
  if (!indexHtmlCache) indexHtmlCache = fs.readFileSync(path.join(WURZEL, 'public', 'index.html'), 'utf8')
    .replace(/(\/(?:css|js)\/[\w.-]+\.(?:css|js))\?v=[^"']*/g, `$1?v=${GIT_HASH}`);
  res.setHeader('Cache-Control', 'no-store, must-revalidate');
  res.send(indexHtmlCache);
}
app.get('/', sendeIndexHtml);
app.get('/index.html', sendeIndexHtml);

app.use(express.static(path.join(WURZEL, 'public'), {
  maxAge: '1h',
  setHeaders: (res, filePath) => {
    if (filePath.endsWith('.html')) res.setHeader('Cache-Control', 'no-store, must-revalidate');
  }
}));
app.use(session({
  store: new pgSession({ pool, tableName: 'session' }),
  secret: process.env.SESSION_SECRET || 'bitte-aendern-' + Math.random(),
  resave: false,
  saveUninitialized: false,
  cookie: { maxAge: 7 * 24 * 60 * 60 * 1000, sameSite: 'strict' }
}));
// Steht ein Passwortwechsel aus, ist an der Schnittstelle nur Anmelden/Abmelden/Passwort ändern
// erlaubt (server/auth.js) - vor allen Routen, damit keine durchrutscht.
app.use(passwortwechselErzwingen);

// ── Routen nach Themen (server/routes) - Reihenfolge wie früher in server.js ──────────────────
app.use(require('./routes/anmeldung'));
app.use(require('./routes/fortschritt'));
app.use(require('./routes/lerntheken'));
app.use(require('./routes/schueler'));
app.use(require('./routes/korrektur'));
app.use(require('./routes/lzk'));
app.use(require('./routes/zugang'));
app.use(require('./routes/talks'));
app.use(require('./routes/termine'));
app.use(require('./routes/veranstaltungen'));
app.use(require('./routes/wunschliste'));
app.use(require('./routes/infos'));
app.use(require('./routes/kalender'));
app.use(require('./routes/halbjahr'));
app.use(require('./routes/oeffentlich'));

// ── Catch-all ─────────────────────────────────────────────────────────────────
// Express 5: '*' allein gibt es nicht mehr - '/{*pfad}' passt auf jede Adresse (auch '/').
app.get('/{*pfad}', sendeIndexHtml);

module.exports = { app };
