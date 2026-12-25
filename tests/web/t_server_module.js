// Aufbau des Servers (seit 2026-12-12): server.js ist nur der Einstieg, der Rest liegt in server/ -
// app.js (Middleware, Router in Reihenfolge), db/schema/auth, lib/ (Regeln fuer mehrere Routen),
// routes/ (je Thema ein Router). Die Regeln, an denen das haengt:
//   - jede Datei in server/ wird geladen (keine vergessene Datei)
//   - Route-Module bindet nur app.js ein, jedes genau einmal, und sie exportieren nur ihren Router
//     (braucht eine zweite Route etwas daraus, gehoert es nach lib/)
//   - kein Kreis in den requires (sonst bekaeme ein Modul halb geladene, leere Exporte)
//   - der Catch-all kommt nach allen Routern
const path = require('path');
const { lies, serverDateien } = require('../lib/quelle');

let ok = 0;
const pruefe = (n, b, e) => { if (!b) { console.error('FAIL: ' + n + (e ? '\n      ' + e : '')); process.exit(1); } ok++; console.log('OK  ' + n); };

const dateien = ['server.js', ...serverDateien()];
const text = Object.fromEntries(dateien.map(d => [d, lies(d)]));
// requires je Datei (relativ aufgeloest)
const braucht = {};
for (const d of dateien) {
  braucht[d] = [...text[d].matchAll(/require\('(\.\.?\/[^']+)'\)/g)]
    .map(m => path.posix.normalize(path.posix.join(path.posix.dirname(d), m[1])) + '.js');
}
pruefe('A0 die Suche sieht die Module', dateien.length > 20 && braucht['server/app.js'].length > 10, dateien.length);

// ── A) alles erreichbar ──────────────────────────────────────────────────────
const erreicht = new Set();
const besuche = d => { if (erreicht.has(d)) return; erreicht.add(d); (braucht[d] || []).forEach(besuche); };
besuche('server.js');
const unbekannt = dateien.flatMap(d => braucht[d].filter(z => !text[z]).map(z => d + ' -> ' + z));
pruefe('A1 jeder require zeigt auf eine vorhandene Datei', !unbekannt.length, unbekannt.join(', '));
const vergessen = dateien.filter(d => !erreicht.has(d));
pruefe('A2 jede Datei in server/ wird vom Einstieg aus geladen', !vergessen.length, vergessen.join(', '));

// ── B) Route-Module ──────────────────────────────────────────────────────────
const routen = dateien.filter(d => d.startsWith('server/routes/'));
const fremdeNutzer = dateien.filter(d => d !== 'server/app.js').flatMap(d => braucht[d].filter(z => z.startsWith('server/routes/')).map(z => d + ' -> ' + z));
pruefe('B1 Route-Module bindet nur server/app.js ein', !fremdeNutzer.length, fremdeNutzer.join(', '));
const eingebunden = [...text['server/app.js'].matchAll(/^app\.use\(require\('\.\/(routes\/[\w-]+)'\)\);$/gm)].map(m => 'server/' + m[1] + '.js');
pruefe('B2 jedes Route-Modul genau einmal mit app.use eingebunden',
  JSON.stringify([...eingebunden].sort()) === JSON.stringify([...routen].sort()) && new Set(eingebunden).size === eingebunden.length,
  'eingebunden: ' + eingebunden.join(', '));
const falscherExport = routen.filter(d => !/\nmodule\.exports = router;\n$/.test(text[d]) || /module\.exports\s*\./.test(text[d]));
pruefe('B3 Route-Module exportieren nur ihren Router', !falscherExport.length, falscherExport.join(', '));
const appRouten = routen.filter(d => /^app\.(get|post|put|patch|delete|use)\(/m.test(text[d]));
pruefe('B4 in Route-Modulen gibt es kein app.* (nur router.*)', !appRouten.length, appRouten.join(', '));

// ── C) keine Kreise ──────────────────────────────────────────────────────────
const farbe = {};
let kreis = null;
const tief = (d, weg) => {
  if (kreis || farbe[d] === 2) return;
  if (farbe[d] === 1) { kreis = [...weg, d].join(' -> '); return; }
  farbe[d] = 1;
  for (const z of braucht[d] || []) tief(z, [...weg, d]);
  farbe[d] = 2;
};
dateien.forEach(d => tief(d, []));
pruefe('C1 kein Kreis in den requires', !kreis, kreis);
// Gegenprobe der Kreissuche an einem ausgedachten Kreis
{
  const b = { a: ['b'], b: ['c'], c: ['a'] }, f = {};
  let k = null;
  const t = (d, w) => { if (k || f[d] === 2) return; if (f[d] === 1) { k = [...w, d]; return; } f[d] = 1; b[d].forEach(z => t(z, [...w, d])); f[d] = 2; };
  t('a', []);
  pruefe('C2 Gegenprobe: ein Kreis a -> b -> c -> a faellt auf', k && k.join() === 'a,b,c,a', k);
}

// ── D) Reihenfolge in app.js ─────────────────────────────────────────────────
const app = text['server/app.js'];
pruefe('D1 der Catch-all kommt nach allen Routern',
  app.indexOf("app.get('/{*pfad}', sendeIndexHtml);") > app.lastIndexOf("app.use(require('./routes/"));
pruefe('D2 Sitzungen vor den Routern, statische Dateien davor',
  app.indexOf('app.use(express.static(') < app.indexOf('app.use(session(') && app.indexOf('app.use(session(') < app.indexOf("app.use(require('./routes/"));
pruefe('D3 der Einstieg startet erst nach initDB', /initDB\(\)\.then\(\(\) => \{(\s*\/\/[^\n]*)*\s*app\.listen\(/.test(text['server.js']));

console.log('\n' + ok + ' Pruefungen bestanden.');
