// Laedt den GANZEN Server (server.js und alles, was es aus server/ laedt) gegen ein pglite-Postgres -
// mit Attrappen fuer Express, pg, Sessions, bcrypt und git. So laufen die echten Routen samt aller
// Helfer, und initDB() baut bzw. migriert die Datenbank genau wie beim Serverstart.
// Eigene Module (require('./...')) liest der Test wie Node von der Platte, jedes einmal; Pakete
// (express, pg ...) sind Attrappen. express.Router() zeichnet in dieselbe Routenliste auf - in der
// Reihenfolge, in der server/app.js die Router einbindet.
//
//   const srv = await ladeServer(quelltext, db);          // db = new PGlite()
//   const r = await srv.rufe('get', '/api/calendar', { session: { userId: 3, role: 'student', klasse: 'M3M4' } });
//   r.code, r.body
//
// Optional: ladeServer(quelltext, db, { attrappen: { bcrypt: {...} } }) ersetzt einzelne Attrappen
// (z.B. ein bcrypt, das Passwoerter wirklich vergleicht). srv.mittelschicht = alles, was server/app.js
// mit app.use einhaengt, in Reihenfolge (Funktionen und Router) - laufen lassen muss der Test es selbst.
//
// Schreibzugriffe auf Dateien werden NICHT ausgefuehrt (syncAllStations wuerde sonst beim Start
// Lerntheken-HTML neu schreiben) - sie werden nur gezaehlt: srv.dateiSchreibversuche.
const realFs = require('fs');
const path = require('path');
const vm = require('vm');
const { poolAus, WURZEL } = require('./quelle');

const SCHREIBEND = ['writeFileSync', 'writeFile', 'appendFileSync', 'appendFile', 'renameSync', 'rename',
  'unlinkSync', 'unlink', 'mkdirSync', 'mkdir', 'rmSync', 'rm', 'copyFileSync', 'copyFile'];

async function ladeServer(quelltext, db, { attrappen: eigene = {} } = {}) {
  const routen = [];
  const mittelschicht = [];
  let gestartet;
  const bereit = new Promise(res => { gestartet = res; });
  const app = {
    use(...dinge) { mittelschicht.push(...dinge); }, set() {},
    listen(port, cb) { if (cb) cb(); gestartet(); return { close() {} }; },
  };
  const METHODEN = ['get', 'post', 'patch', 'put', 'delete'];
  const zeichneAuf = ziel => {
    for (const m of METHODEN) ziel[m] = (pfad, ...handler) => { if (typeof pfad === 'string') routen.push({ m, pfad, handler }); };
    return ziel;
  };
  zeichneAuf(app);
  const express = () => app;
  express.Router = () => zeichneAuf({ use() {} });
  express.json = () => (q, r, n) => n && n();
  express.urlencoded = () => (q, r, n) => n && n();
  express.static = () => (q, r, n) => n && n();
  const session = () => (q, r, n) => n && n();

  const pool = poolAus(db);
  let dateiSchreibversuche = 0;
  const fs = new Proxy(realFs, {
    get(ziel, name) {
      if (SCHREIBEND.includes(name)) return () => { dateiSchreibversuche++; };
      return ziel[name];
    },
  });
  const module = { exports: {} };
  const attrappen = {
    dotenv: { config() {} },
    express,
    bcrypt: { hash: async () => 'x', compare: async () => true, hashSync: () => 'x', compareSync: () => true },
    'express-session': session,
    'connect-pg-simple': () => function PgStore() {},
    pg: { Pool: function Pool() { return pool; } },
    fs,
    path,
    child_process: { execSync: () => 'test' },
    crypto: require('crypto'),
    ...eigene,
  };
  const PARAMETER = ['require', 'module', 'exports', '__filename', '__dirname'];
  const geladen = new Map();
  const requireAus = dir => name => {
    if (name.startsWith('./') || name.startsWith('../')) {
      let datei = path.resolve(dir, name);
      if (!datei.endsWith('.js')) datei += '.js';
      if (geladen.has(datei)) return geladen.get(datei).exports;
      const mod = { exports: {} };
      geladen.set(datei, mod);
      vm.compileFunction(realFs.readFileSync(datei, 'utf8'), PARAMETER, { filename: datei })(
        requireAus(path.dirname(datei)), mod, mod.exports, datei, path.dirname(datei));
      return mod.exports;
    }
    if (name in attrappen) return attrappen[name];
    throw new Error('server_im_test: unbekanntes Modul ' + name);
  };
  const fehler = [];
  const alterExit = process.exit;
  process.exit = code => { fehler.push('process.exit(' + code + ')'); };
  const alterLog = console.log, alterWarn = console.warn;
  console.log = () => {}; console.warn = () => {};
  try {
    vm.compileFunction(quelltext, PARAMETER, { filename: path.join(WURZEL, 'server.js') })(
      requireAus(WURZEL), module, module.exports, path.join(WURZEL, 'server.js'), WURZEL);
    // Die Sicherheits-Uhr wird danach abgeraeumt: sonst hielt sie jeden Test, der nicht selbst
    // process.exit ruft, noch eine Minute am Leben (die Suite brauchte dadurch ueber 10 Minuten).
    let uhr;
    try {
      await Promise.race([bereit, new Promise((_, nein) => {
        uhr = setTimeout(() => nein(new Error('initDB kam nicht an: ' + fehler.join(','))), 60000);
      })]);
    } finally { clearTimeout(uhr); }
  } finally {
    process.exit = alterExit; console.log = alterLog; console.warn = alterWarn;
  }

  async function rufe(methode, pfad, { session: sess = {}, body = {}, params = {}, query = {} } = {}) {
    const route = routen.find(r => r.m === methode && r.pfad === pfad);
    if (!route) throw new Error('Route fehlt: ' + methode + ' ' + pfad);
    const antwort = { code: 200, body: undefined };
    const res = {
      status(c) { antwort.code = c; return res; },
      json(b) { antwort.body = b; return res; },
      send(b) { antwort.body = b; return res; },
      type() { return res; }, setHeader() {}, set() { return res; }, end() {}, sendFile() {}, redirect() {},
    };
    // Nur der eigentliche Handler (der letzte) - die Rechtepruefung davor ersetzt die Session.
    await route.handler[route.handler.length - 1]({ session: sess, body, params, query, headers: {} }, res);
    return antwort;
  }
  // Wie der Browser: eine URL ('/api/talking-sessions/5/invite?x=1') statt Muster + params.
  async function rufeUrl(methode, url, { session: sess = {}, body = {} } = {}) {
    const [pfad, suche = ''] = url.split('?');
    const teile = pfad.split('/');
    for (const r of routen) {
      if (r.m !== methode) continue;
      const muster = r.pfad.split('/');
      if (muster.length !== teile.length) continue;
      const params = {};
      if (!muster.every((m, i) => m.startsWith(':') ? (params[m.slice(1)] = decodeURIComponent(teile[i]), true) : m === teile[i])) continue;
      const query = Object.fromEntries(new URLSearchParams(suche));
      return rufe(methode, r.pfad, { session: sess, body, params, query });
    }
    throw new Error('Route fehlt: ' + methode + ' ' + url);
  }
  // fetch() fuer eine Seite aus seite_im_test.js: jede Anfrage geht an die echten Routen, mit der
  // Session, die wer() gerade liefert.
  const fetchFuer = wer => async (url, opt = {}) => {
    const r = await rufeUrl((opt.method || 'GET').toLowerCase(), url,
      { session: wer(), body: opt.body ? JSON.parse(opt.body) : {} });
    return { ok: r.code >= 200 && r.code < 300, status: r.code, json: async () => JSON.parse(JSON.stringify(r.body ?? null)) };
  };
  return { rufe, rufeUrl, fetchFuer, routen, mittelschicht, pool, get dateiSchreibversuche() { return dateiSchreibversuche; } };
}

module.exports = { ladeServer };
