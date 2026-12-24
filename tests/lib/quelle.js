// Gemeinsames fuer die Tests: Dateien des Projekts lesen und ein Pool fuer pglite.
const fs = require('fs');
const path = require('path');

const WURZEL = path.resolve(__dirname, '..', '..');

// Liest eine Datei des Projekts (Pfad relativ zur Wurzel) - immer mit LF-Zeilenenden.
// Unter Windows checkt Git mit core.autocrlf=true CRLF aus; die Suiten schneiden
// Funktionen an '\n}\n' heraus und faenden damit nichts mehr.
function lies(rel) {
  return fs.readFileSync(path.join(WURZEL, rel), 'utf8').replace(/\r\n/g, '\n');
}

// Die Startseite so, wie der Browser sie zusammensetzt: public/index.html bindet ihre Stylesheets
// (public/css) und Skripte (public/js) nur ein - hier stehen sie wieder an ihrer Stelle, als
// <style> und als je ein <script> pro Datei, in derselben Reihenfolge. So pruefen die Tests EINE
// Seite und muessen nicht wissen, in welcher Datei eine Funktion steht.
function liesSeite(rel = 'public/index.html') {
  let css = 0, js = 0;
  const seite = lies(rel)
    .replace(/<link rel="stylesheet" href="\/(css\/[\w.-]+\.css)(?:\?[^"]*)?">/g,
      (_, d) => (css++, '<style>\n' + lies('public/' + d) + '</style>'))
    .replace(/<script src="\/(js\/[\w.-]+\.js)(?:\?[^"]*)?"><\/script>/g,
      (_, d) => (js++, '<script>\n' + lies('public/' + d) + '</script>'));
  if (rel === 'public/index.html' && (!css || !js)) throw new Error('liesSeite: keine Stylesheets/Skripte eingebunden?');
  return seite;
}

// Der Server: server.js (Einstieg) und server/**/*.js. Fuer Textpruefungen ("steht X im Server?")
// alle Dateien hintereinander - ein Ausschnitt zwischen zwei Marken muss in EINER Datei liegen.
// Den ganzen Server im Test laedt ladeServer(lies('server.js'), db) aus server_im_test.js.
function serverDateien(dir = 'server') {
  const voll = path.join(WURZEL, dir);
  const eintraege = fs.readdirSync(voll, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
  return [
    ...eintraege.filter(e => e.isFile() && e.name.endsWith('.js')).map(e => dir + '/' + e.name),
    ...eintraege.filter(e => e.isDirectory()).flatMap(e => serverDateien(dir + '/' + e.name)),
  ];
}
function liesServer() {
  return ['server.js', ...serverDateien()].map(lies).join('\n');
}

// Pool-Attrappe fuer ein pglite-Postgres: query() wie pg, connect() fuer Transaktionen
// (pglite hat nur eine Sitzung - BEGIN/COMMIT laufen darin wie in einem echten Client).
function poolAus(db) {
  const query = async (sql, p) => {
    let r;
    try {
      r = await db.query(sql, p || []);
    } catch (e) {
      // Mehrere Befehle ohne Parameter (der initDB-Stapel) gehen nur im einfachen Protokoll -
      // node-postgres sendet ohne Parameter genauso. pglite.query nimmt immer das erweiterte.
      if (!(e && e.code === '42601' && (!p || !p.length))) throw e;
      const alle = await db.exec(sql);
      r = alle[alle.length - 1] || { rows: [] };
    }
    // pg heisst es rowCount, pglite affectedRows.
    if (r && r.rowCount === undefined) r.rowCount = r.affectedRows ?? (r.rows ? r.rows.length : 0);
    return r;
  };
  return { query, connect: async () => ({ query, release() {} }) };
}

// Der Schema-Stapel steht als EIN Template-String in initDB() von server/schema.js.
function initDbStapel(src) {
  const a = src.indexOf('async function initDB() {');
  const start = src.indexOf('`', src.indexOf('await pool.query(', a)) + 1;
  const ende = src.indexOf('\n  `);', start);
  if (a < 0 || start <= 0 || ende < 0) throw new Error('initDB-Stapel in server/schema.js nicht gefunden');
  return src.slice(start, ende);
}

// Die Helfer fuer lesbare Fachfarben (kern.js) - fuer Tests, die einzelne Funktionen ausschneiden.
function fachFarben() {
  const src = lies('public/js/kern.js');
  const a = src.indexOf('function farbeMischen('), b = src.indexOf('\n}\n', src.indexOf('function fachKnopfStil('));
  if (a < 0 || b < a) throw new Error('Farb-Helfer in kern.js nicht gefunden');
  return src.slice(a, b + 3);
}

module.exports = { WURZEL, fachFarben, lies, liesSeite, liesServer, serverDateien, poolAus, initDbStapel };
