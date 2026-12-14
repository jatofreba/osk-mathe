// Aufbau der Startseite (seit 2026-12-12): public/index.html ist nur noch Markup und bindet
// public/css/*.css und public/js/*.js ein - klassische Skripte ohne Build, alles global wie
// vorher in EINEM Skript. Die Regeln, an denen das haengt:
//   - jede Datei ist genau einmal eingebunden, start.js als letztes Skript
//   - die Themen-Dateien DEFINIEREN nur: beim Laden fassen sie weder document/window noch fetch
//     an - sonst liefe es, bevor die spaeteren Dateien da sind (alles Sofortige steht in start.js)
//   - kein Funktionsname in zwei Dateien (die spaetere ueberschriebe die fruehere still)
//   - der Server haengt den Stand an jede Adresse (?v=<Git-Hash>), damit kein Browser alte
//     Skripte zur neuen Seite nimmt
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { WURZEL, lies, liesSeite } = require('../lib/quelle');

let ok = 0;
const pruefe = (n, b, e) => { if (!b) { console.error('FAIL: ' + n + (e ? '\n      ' + e : '')); process.exit(1); } ok++; console.log('OK  ' + n); };

const index = lies('public/index.html');
const skripte = [...index.matchAll(/<script src="\/js\/([\w.-]+\.js)\?v=dev"><\/script>/g)].map(m => m[1]);
const sheets = [...index.matchAll(/<link rel="stylesheet" href="\/css\/([\w.-]+\.css)\?v=dev">/g)].map(m => m[1]);
const jsDa = fs.readdirSync(path.join(WURZEL, 'public', 'js')).filter(f => f.endsWith('.js')).sort();
const cssDa = fs.readdirSync(path.join(WURZEL, 'public', 'css')).filter(f => f.endsWith('.css')).sort();

// ── A) Einbinden ─────────────────────────────────────────────────────────────
pruefe('A1 index.html enthaelt kein Skript und kein Stylesheet mehr selbst',
  !/<script(?![^>]*\bsrc=)[^>]*>/.test(index) && !/<style[\s>]/.test(index));
pruefe('A2 jede Datei in public/js genau einmal eingebunden',
  JSON.stringify([...skripte].sort()) === JSON.stringify(jsDa) && new Set(skripte).size === skripte.length,
  'eingebunden: ' + skripte.join(', ') + '\n      vorhanden: ' + jsDa.join(', '));
pruefe('A3 jede Datei in public/css genau einmal eingebunden',
  JSON.stringify([...sheets].sort()) === JSON.stringify(cssDa) && new Set(sheets).size === sheets.length,
  'eingebunden: ' + sheets.join(', ') + '\n      vorhanden: ' + cssDa.join(', '));
pruefe('A4 kern.js zuerst, start.js zuletzt', skripte[0] === 'kern.js' && skripte[skripte.length - 1] === 'start.js', skripte.join(', '));
pruefe('A5 Stylesheets im Kopf, Skripte am Ende des body',
  index.indexOf('/css/') < index.indexOf('</head>') && index.indexOf('/js/') > index.lastIndexOf('<div class="hinweise"')
  && index.lastIndexOf('/js/') < index.indexOf('</body>'));
const seite = liesSeite();
pruefe('A6 liesSeite setzt alles wieder ein (fuer die anderen Tests)',
  (seite.match(/<script>\n/g) || []).length === skripte.length && (seite.match(/<style>\n/g) || []).length === sheets.length
  && seite.includes('async function showApp()') && seite.includes('.mw-panel'));

// ── B) Themen-Dateien definieren nur ─────────────────────────────────────────
// Leerer Kontext: nur JavaScript selbst, kein document/window/fetch/localStorage. Wer beim
// Laden etwas davon anfasst, wirft hier "... is not defined".
function laedtOhneBrowser(dateien, dazu = '') {
  const ctx = vm.createContext({});
  for (const d of dateien) vm.runInContext(lies('public/js/' + d), ctx, { filename: d });
  if (dazu) vm.runInContext(dazu, ctx);
  return ctx;
}
const themen = skripte.filter(d => d !== 'start.js');
let fehler = '';
try { laedtOhneBrowser(themen); } catch (e) { fehler = e.message; }
pruefe('B1 keine Themen-Datei fasst beim Laden den Browser an', !fehler, fehler);
// Gegenprobe mit dem, was start.js tut (start.js selbst nicht: dessen Sitzungs-Pruefung ist async
// und wuerde hier als unbehandelter Fehler den Prozess beenden).
let gegen = '';
try { laedtOhneBrowser(themen, "document.addEventListener('keydown', () => {});"); } catch (e) { gegen = e.message; }
pruefe('B2 Gegenprobe: eine Zeile wie in start.js faellt auf (sonst prueft B1 nichts)', gegen === 'document is not defined', gegen);
// Und in jeder Reihenfolge: keine Datei liest beim Laden etwas aus einer anderen.
let rueckwaerts = '';
try { laedtOhneBrowser([...themen].reverse()); } catch (e) { rueckwaerts = e.message; }
pruefe('B3 die Themen-Dateien haengen beim Laden nicht voneinander ab', !rueckwaerts, rueckwaerts);

// ── C) Namen ─────────────────────────────────────────────────────────────────
const wo = new Map(), doppelt = [];
for (const d of skripte) {
  for (const m of lies('public/js/' + d).matchAll(/^(?:async )?function (\w+)|^(?:let|const|var) (\w+)/gm)) {
    const n = m[1] || m[2];
    if (wo.has(n)) doppelt.push(n + ' (' + wo.get(n) + ', ' + d + ')'); else wo.set(n, d);
  }
}
pruefe('C1 kein Name in zwei Dateien', !doppelt.length, doppelt.join('; '));
pruefe('C2 die Suche sieht die Funktionen (Gegenprobe)', wo.get('showApp') === 'rahmen.js' && wo.get('meldung') === 'kern.js' && wo.size > 600, wo.size);

// ── D) Stand an den Adressen (Server) ────────────────────────────────────────
const server = lies('server/app.js');
const a = server.indexOf('function sendeIndexHtml(');
const sende = new Function('fs', 'path', 'WURZEL', 'GIT_HASH',
  'let indexHtmlCache = null;\n' + server.slice(a, server.indexOf('\n}\n', a) + 2) + '\nreturn sendeIndexHtml;')(fs, path, WURZEL, 'abc1234');
let gesendet = '';
const kopf = {};
sende({}, { setHeader: (k, v) => { kopf[k] = v; }, send: h => { gesendet = h; } });
pruefe('D1 alle Skripte und Stylesheets tragen den Stand',
  (gesendet.match(/\?v=abc1234"/g) || []).length === skripte.length + sheets.length && !gesendet.includes('?v=dev'), gesendet.match(/\/js\/[^"]+"/g));
pruefe('D2 die Seite selbst wird nie gecacht', /no-store/.test(kopf['Cache-Control'] || ''));
pruefe('D3 "/", "/index.html" und alles Unbekannte bekommen diese Seite, und zwar VOR express.static',
  server.includes("app.get('/', sendeIndexHtml);") && server.includes("app.get('/{*pfad}', sendeIndexHtml);")
  && server.indexOf("app.get('/', sendeIndexHtml);") < server.indexOf('app.use(express.static('));

console.log('\n' + ok + ' Pruefungen bestanden.');
