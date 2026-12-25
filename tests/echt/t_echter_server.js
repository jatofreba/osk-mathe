// Der Server mit den ECHTEN Paketen aus node_modules (express, express-session, connect-pg-simple,
// bcrypt, dotenv) - nur 'pg' zeigt auf pglite (echtes Postgres im Prozess). Er startet wie in
// Produktion (node server.js), lauscht auf einem freien Port und wird über HTTP abgefragt.
//
// Wofür: Die anderen Tests ersetzen die Pakete durch Attrappen. Was sich beim Update eines Pakets
// ändert (Express 5: Pfad-Syntax, req.body, app.listen ...), sehen nur Anfragen an den echten
// Server. Darum: Seiten und Cache-Köpfe, Anmelden mit echter Sitzung (Cookie + Tabelle session),
// jede GET-Route als Schüler:in und als Lernbegleitung, jede schreibende Route ohne Inhalt -
// nirgends ein 5xx - und ein Start auf belegtem Port endet mit Fehler statt still weiterzulaufen.
//
// Braucht die Pakete des Projekts (einmal "npm ci" im Projekt) und pglite (tests/node_modules).
// Dateien im Projekt schreibt der Server hier NICHT (Lerntheken-HTML beim Start) - nur gezählt.
const Module = require('module');
const path = require('path');
const fs = require('fs');
const http = require('http');
const { spawn } = require('child_process');
const { pathToFileURL } = require('url');

const WURZEL = path.resolve(__dirname, '..', '..');
const { poolAus } = require('../lib/quelle.js');

let ok = 0;
const pruefe = (n, b, e) => {
  if (!b) {
    // direkt auf stderr: console.error ist während der Abfragen umgeleitet (Fehler-Log des Servers)
    process.stderr.write('FAIL: ' + n + (e !== undefined ? '\n      ' + String(typeof e === 'string' ? e : JSON.stringify(e)).slice(0, 1500) : '') + '\n');
    process.exit(1);
  }
  ok++; console.log('OK  ' + n);
};

// ── Server im Prozess starten: 'pg' → pglite, Dateischreiben ins Projekt → nur zählen ───────────
let dateiSchreibversuche = 0;
function serverVorbereiten() {
  const pgliteDatei = require.resolve('@electric-sql/pglite', { paths: [path.join(WURZEL, 'tests')] });
  const dbBereit = import(pathToFileURL(pgliteDatei).href).then(m => new m.PGlite());
  const poolBereit = dbBereit.then(db => poolAus(db));
  class Pool {
    async query(sql, p) { return (await poolBereit).query(sql, p); }
    async connect() { return (await poolBereit).connect(); }
    on() {}
    end() {}
  }
  const altLaden = Module._load;
  Module._load = function (anfrage) {
    if (anfrage === 'pg') return { Pool, types: { setTypeParser() {} } };
    return altLaden.apply(this, arguments);
  };
  const altSchreiben = fs.writeFileSync;
  fs.writeFileSync = function (datei, ...rest) {
    if (path.resolve(String(datei)).startsWith(WURZEL)) { dateiSchreibversuche++; return; }
    return altSchreiben.call(this, datei, ...rest);
  };
  process.env.SESSION_SECRET = 'test-geheim';
}

// Den von app.listen erzeugten Server abgreifen (für den Port).
function serverAbgreifen() {
  return new Promise((fertig, fehler) => {
    const altErzeugen = http.createServer;
    http.createServer = function (...a) {
      const srv = altErzeugen.apply(this, a);
      srv.once('listening', () => fertig(srv));
      srv.once('error', fehler);
      return srv;
    };
  });
}

// ── Modus "belegt": nur starten (Port kommt von außen) - für E1 ──────────────────────────────────
// Lauscht der Server trotzdem: LAEUFT-NOCH. Kein Ergebnis nach 90 s (initDB mit pglite dauert
// auf langsamen Rechnern): ZEIT.
if (process.argv[2] === '--belegt') {
  serverVorbereiten();
  process.env.PORT = process.argv[3];
  const altErzeugen = http.createServer;
  http.createServer = function (...a) {
    const srv = altErzeugen.apply(this, a);
    srv.once('listening', () => { console.log('LAEUFT-NOCH'); process.exit(0); });
    return srv;
  };
  setTimeout(() => { console.log('ZEIT'); process.exit(3); }, 90000).unref();
  require(path.join(WURZEL, 'server.js'));
  return;
}

(async () => {
  serverVorbereiten();
  process.env.PORT = '0';
  const fehlerLog = [];
  const altFehler = console.error;
  console.error = (...a) => { fehlerLog.push(a.map(String).join(' ')); };
  const gestartet = serverAbgreifen();
  require(path.join(WURZEL, 'server.js'));
  const srv = await Promise.race([gestartet, new Promise((_, n) => setTimeout(() => n(new Error('kein Start nach 60 s')), 60000))]);
  const port = srv.address().port;
  const { pool } = require(path.join(WURZEL, 'server', 'db.js'));
  const bcrypt = require(require.resolve('bcrypt', { paths: [WURZEL] }));
  const version = n => require(require.resolve(n + '/package.json', { paths: [WURZEL] })).version;
  console.log(`   (express ${version('express')}, express-session ${version('express-session')}, connect-pg-simple ${version('connect-pg-simple')}, bcrypt ${version('bcrypt')}, dotenv ${version('dotenv')}, Node ${process.version})`);

  // Eine Anfrage; cookie = Sitzung, body = Objekt (JSON) oder String (dann mit typ).
  const anfrage = (methode, pfad, { cookie, body, typ } = {}) => new Promise((fertig, fehler) => {
    const kopf = {};
    let daten;
    if (cookie) kopf.Cookie = cookie;
    if (body !== undefined) {
      daten = typeof body === 'string' ? body : JSON.stringify(body);
      kopf['Content-Type'] = typ || 'application/json';
      kopf['Content-Length'] = Buffer.byteLength(daten);
    }
    const q = http.request({ port, path: pfad, method: methode.toUpperCase(), headers: kopf }, r => {
      let b = '';
      r.setEncoding('utf8');
      r.on('data', c => { b += c; });
      r.on('end', () => {
        let json = null;
        try { json = JSON.parse(b); } catch {}
        fertig({ code: r.statusCode, kopf: r.headers, text: b, json });
      });
    });
    q.on('error', fehler);
    if (daten !== undefined) q.write(daten);
    q.end();
  });

  // ── A) Seiten, statische Dateien, Catch-all ───────────────────────────────────────────────────
  const start = await anfrage('get', '/');
  const stand = (start.text.match(/\/js\/kern\.js\?v=([^"']+)/) || [])[1];
  pruefe('A1 GET / liefert die Startseite, nie gecacht, Skripte mit Stand statt ?v=dev',
    start.code === 200 && /no-store/.test(start.kopf['cache-control'] || '') && !!stand && stand !== 'dev' && !start.text.includes('?v=dev'),
    { code: start.code, cc: start.kopf['cache-control'], stand });
  const idx = await anfrage('get', '/index.html');
  pruefe('A2 GET /index.html = dieselbe Seite', idx.code === 200 && idx.text === start.text);
  const css = await anfrage('get', `/css/basis.css?v=${stand}`);
  pruefe('A3 Stylesheet: 200, text/css, eine Stunde im Cache',
    css.code === 200 && /text\/css/.test(css.kopf['content-type']) && /max-age=3600/.test(css.kopf['cache-control'] || ''),
    { code: css.code, ct: css.kopf['content-type'], cc: css.kopf['cache-control'] });
  const js = await anfrage('get', `/js/start.js?v=${stand}`);
  pruefe('A4 Skript: 200, JavaScript', js.code === 200 && /javascript/.test(js.kopf['content-type']), js.kopf['content-type']);
  const lt = await anfrage('get', '/lerntheken/kreise-und-zylinder.html');
  pruefe('A5 Lerntheken-Seite: 200, no-cache, lerntheke.js mit Stand',
    lt.code === 200 && lt.kopf['cache-control'] === 'no-cache' && lt.text.includes(`lerntheke.js?v=${stand}`),
    { code: lt.code, cc: lt.kopf['cache-control'] });
  const ltFehlt = await anfrage('get', '/lerntheken/gibt-es-nicht.html');
  pruefe('A6 unbekannte Lerntheke: 404', ltFehlt.code === 404, ltFehlt.code);
  const ltRaus = await anfrage('get', '/lerntheken/..%2Findex.html');
  pruefe('A7 Lerntheken-Adresse führt nicht aus dem Ordner (..%2F): 404',
    ltRaus.code === 404 && !ltRaus.text.includes('<html'), { code: ltRaus.code, anfang: ltRaus.text.slice(0, 80) });
  const tag = await anfrage('get', '/montag');
  pruefe('A8 Tagesseite /montag: 200, HTML', tag.code === 200 && /<title>/.test(tag.text), tag.code);
  const irgendwo = await anfrage('get', '/gibt/es/nicht');
  pruefe('A9 Catch-all: unbekannte Adresse zeigt die Startseite', irgendwo.code === 200 && irgendwo.text === start.text, irgendwo.code);
  const env = await anfrage('get', '/.env');
  pruefe('A10 /.env und /server.js liefern keine Projektdateien',
    !/DB_PASSWORD|SESSION_SECRET/.test(env.text) && !(await anfrage('get', '/server.js')).text.includes('initDB'));
  const ver = await anfrage('get', '/api/version');
  pruefe('A11 /api/version: JSON mit Stand', ver.code === 200 && ver.json && ver.json.hash !== undefined, ver.text.slice(0, 80));
  console.log(`   (Schreibversuche ins Projekt, nicht ausgeführt: ${dateiSchreibversuche})`);

  // ── B) Anmelden mit echter Sitzung ────────────────────────────────────────────────────────────
  const hash = await bcrypt.hash('geheim-123', 4);
  const neu = async (name, rolle, extra = '') => (await pool.query(
    `INSERT INTO users (username, password_hash, klasse, role, must_change_password${extra ? ', super_admin' : ''})
     VALUES ($1, $2, 'M3M4', $3, FALSE${extra ? ', TRUE' : ''}) RETURNING id`, [name, hash, rolle])).rows[0].id;
  await neu('sus_echt', 'student');
  await neu('lb_echt', 'admin', 'super');
  pruefe('B1 ohne Anmeldung: /api/me = nicht angemeldet', (await anfrage('get', '/api/me')).json?.loggedIn === false);
  pruefe('B2 ohne Anmeldung: /api/calendar = 401', (await anfrage('get', '/api/calendar')).code === 401);
  pruefe('B3 falsches Passwort: 401', (await anfrage('post', '/api/login', { body: { username: 'sus_echt', password: 'falsch' } })).code === 401);
  const anmelden = async (name, art = 'json') => {
    const r = art === 'json'
      ? await anfrage('post', '/api/login', { body: { username: name, password: 'geheim-123' } })
      : await anfrage('post', '/api/login', { body: `username=${name}&password=geheim-123`, typ: 'application/x-www-form-urlencoded' });
    const satz = (r.kopf['set-cookie'] || []).find(c => c.startsWith('connect.sid='));
    return { r, satz, cookie: satz && satz.split(';')[0] };
  };
  const sus = await anmelden('sus_echt');
  pruefe('B4 Anmelden: 200 und Sitzungs-Cookie (HttpOnly, SameSite=Strict)',
    sus.r.code === 200 && !!sus.satz && /HttpOnly/i.test(sus.satz) && /SameSite=Strict/i.test(sus.satz), { code: sus.r.code, satz: sus.satz });
  const meSus = await anfrage('get', '/api/me', { cookie: sus.cookie });
  pruefe('B5 mit dem Cookie: /api/me kennt die Person', meSus.json?.loggedIn === true && meSus.json.role === 'student', meSus.text.slice(0, 200));
  const sitzungen = (await pool.query('SELECT count(*)::int AS n FROM session')).rows[0].n;
  pruefe('B6 Sitzung liegt in der Tabelle session (connect-pg-simple)', sitzungen >= 1, sitzungen);
  const lb = await anmelden('lb_echt', 'formular');
  pruefe('B7 Anmelden auch als Formular (urlencoded)', lb.r.code === 200 && !!lb.cookie, lb.r.text.slice(0, 120));

  // ── C) Jede GET-Route: kein 5xx, /api liefert JSON ────────────────────────────────────────────
  // Die Routen stehen im Quelltext von server/ (router.get('/api/...') bzw. app.get) - :Platzhalter
  // bekommen einen Beispielwert.
  const quelle = ['server/app.js', ...fs.readdirSync(path.join(WURZEL, 'server', 'routes')).map(f => 'server/routes/' + f)]
    .map(f => fs.readFileSync(path.join(WURZEL, f), 'utf8')).join('\n');
  const routen = [...quelle.matchAll(/(?:router|app)\.(get|post|put|patch|delete)\(\s*'(\/api\/[^']*)'/g)].map(m => ({ m: m[1], pfad: m[2] }));
  const beispiel = p => p.replace(/:lerntheke\b/g, 'kreise-und-zylinder').replace(/:[A-Za-z]+/g, '1');
  const gets = routen.filter(r => r.m === 'get');
  pruefe('C0 Routen im Quelltext gefunden (mind. 30 GET, 60 schreibende)', gets.length >= 30 && routen.length - gets.length >= 60,
    { get: gets.length, rest: routen.length - gets.length });
  for (const [wer, cookie] of [['Schüler:in', sus.cookie], ['Lernbegleitung', lb.cookie]]) {
    const schlecht = [];
    for (const r of gets) {
      const a = await anfrage('get', beispiel(r.pfad), { cookie });
      if (a.code >= 500 || a.json === null) schlecht.push(`${r.pfad} → ${a.code} ${a.text.slice(0, 60)}`);
    }
    pruefe(`C1 alle ${gets.length} GET-Routen als ${wer}: kein 5xx, Antwort ist JSON`, !schlecht.length, schlecht);
  }

  // ── D) Schreibende Routen OHNE Inhalt (kein Content-Type): sauber abgewiesen, kein 5xx ────────
  // (Express 5 lässt req.body dann leer statt {} - Handler lesen req.body.x.) Abmelden zuletzt.
  const schreibend = routen.filter(r => r.m !== 'get' && r.pfad !== '/api/logout');
  const schlecht = [];
  for (const r of schreibend) {
    const a = await anfrage(r.m, beispiel(r.pfad), { cookie: lb.cookie });
    if (a.code >= 500 || a.json === null) schlecht.push(`${r.m.toUpperCase()} ${r.pfad} → ${a.code} ${a.text.slice(0, 60)}`);
  }
  pruefe(`D1 alle ${schreibend.length} schreibenden Routen ohne Inhalt: kein 5xx, Antwort ist JSON`, !schlecht.length, schlecht);
  const ohne = await anfrage('post', '/api/login');
  pruefe('D2 Anmelden ganz ohne Inhalt: 401 (nicht 500)', ohne.code === 401, { code: ohne.code, text: ohne.text.slice(0, 80) });
  const leer = await anfrage('post', '/api/login', { body: '', typ: 'application/json' });
  pruefe('D2b ... mit Content-Type JSON, aber leerem Inhalt: ebenso 401', leer.code === 401, { code: leer.code, text: leer.text.slice(0, 80) });
  const ab = await anfrage('post', '/api/logout', { cookie: sus.cookie });
  pruefe('D3 Abmelden ohne Inhalt: ok, danach nicht mehr angemeldet',
    ab.json?.ok === true && (await anfrage('get', '/api/me', { cookie: sus.cookie })).json?.loggedIn === false, ab.text.slice(0, 80));
  console.error = altFehler;
  console.log(`   (Fehler-Log des Servers während der Abfragen: ${fehlerLog.length} Zeilen)`);
  for (const z of fehlerLog.slice(0, 5)) console.log('     ' + z.split('\n')[0].slice(0, 160));

  // ── E) Start auf belegtem Port: Prozess endet mit Fehler (pm2 startet neu) ───────────────────
  const kind = spawn(process.execPath, [__filename, '--belegt', String(port)], { cwd: __dirname });
  let ausgabe = '';
  kind.stdout.on('data', d => { ausgabe += d; });
  kind.stderr.on('data', d => { ausgabe += d; });
  const code = await new Promise(f => kind.on('exit', f));
  pruefe('E1 Port belegt: Start endet mit Fehler-Code, ohne "✓ Lerntheke auf Port" zu melden',
    code !== 0 && code !== 3 && !ausgabe.includes('LAEUFT-NOCH') && !ausgabe.includes('Lerntheke auf Port'),
    { code, ausgabe: ausgabe.slice(-400) });

  srv.close();
  console.log(`\n${ok} Prüfungen bestanden.`);
  process.exit(0);
})().catch(e => { process.stderr.write('FAIL: ' + (e && e.stack || e) + '\n'); process.exit(1); });
