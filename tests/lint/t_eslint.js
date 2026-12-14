// Statische Pruefung mit ESLint (seit 2026-12-12). Bewusst nur Regeln, die echte Fehler finden -
// keine Stilfragen. Vor allem no-undef: einen Namen benutzen, den es dort nicht gibt (Import
// vergessen, Funktion umbenannt, Server-Variable im Browser) - genau das, was eine Aufteilung in
// Dateien leicht einschleppt und was erst auffaellt, wenn jemand den Knopf drueckt.
//   A) Server: server.js + server/**/*.js als CommonJS-Module (Node); dazu (A2, seit 2026-12-14)
//      ALLE empfohlenen Regeln von ESLint (leere catch-Blöcke ohne Begründung, unbenutzte
//      Variablen, unsichtbare Sonderzeichen ...) - der Server ist sauber, das soll so bleiben
//   B) Startseite: public/js/*.js in der Reihenfolge von index.html als EIN Skript - klassische
//      Skripte teilen sich die globalen Namen -, mit den Namen des Browsers
//   C) onclick & Co. im Markup von index.html rufen nur Funktionen, die es gibt
const fs = require('fs');
const path = require('path');
const { ESLint } = require('eslint');
const js = require('@eslint/js');
const globals = require('globals');
const { WURZEL, lies, serverDateien } = require('../lib/quelle');

let ok = 0;
const pruefe = (n, b, e) => { if (!b) { console.error('FAIL: ' + n + (e ? '\n      ' + e : '')); process.exit(1); } ok++; console.log('OK  ' + n); };

const REGELN = {
  'no-undef': 'error',          // Name gibt es nicht
  'no-redeclare': 'error',      // derselbe Name zweimal (auf der Seite: in zwei Dateien)
  'no-dupe-keys': 'error',      // { a: 1, a: 2 }
  'no-const-assign': 'error',
  'no-func-assign': 'error',
  'no-unreachable': 'error',
  'use-isnan': 'error',
  'valid-typeof': 'error',
};
const eslint = sourceType => new ESLint({
  cwd: WURZEL, overrideConfigFile: true, overrideConfig: [{
    files: ['**/*.js'],
    languageOptions: { ecmaVersion: 'latest', sourceType, globals: sourceType === 'commonjs' ? { ...globals.node } : { ...globals.browser } },
    rules: REGELN,
  }],
});
const text = (m, wo) => `${wo} ${m.ruleId || 'Syntax'}: ${m.message}`;

(async () => {
  // ── A) Server ──────────────────────────────────────────────────────────────
  const dateien = ['server.js', ...serverDateien()];
  const erg = await eslint('commonjs').lintFiles(dateien.map(d => path.join(WURZEL, d)));
  const server = erg.flatMap(r => r.messages.map(m => text(m, path.relative(WURZEL, r.filePath).replace(/\\/g, '/') + ':' + m.line)));
  pruefe(`A1 Server (${dateien.length} Dateien): keine Fehler`, !server.length, server.join('\n      '));
  const empfohlen = new ESLint({
    cwd: WURZEL, overrideConfigFile: true, overrideConfig: [{
      files: ['**/*.js'],
      languageOptions: { ecmaVersion: 'latest', sourceType: 'commonjs', globals: { ...globals.node } },
      rules: { ...js.configs.recommended.rules, 'no-unused-vars': ['error', { caughtErrors: 'none', args: 'none' }] },
    }],
  });
  const erg2 = await empfohlen.lintFiles(dateien.map(d => path.join(WURZEL, d)));
  const server2 = erg2.flatMap(r => r.messages.map(m => text(m, path.relative(WURZEL, r.filePath).replace(/\\/g, '/') + ':' + m.line)));
  pruefe(`A2 Server: auch alle empfohlenen Regeln von ESLint ohne Befund`, !server2.length, server2.join('\n      '));
  const [probe] = await empfohlen.lintText('try { JSON.parse("x"); } catch {}\nconst nieBenutzt = 1;\n', { filePath: path.join(WURZEL, 'server', '_probe.js') });
  pruefe('A3 Gegenprobe: leerer catch-Block und unbenutzte Variable fallen auf',
    probe.messages.some(m => m.ruleId === 'no-empty') && probe.messages.some(m => m.ruleId === 'no-unused-vars'), probe.messages.map(m => m.ruleId).join(','));

  // ── B) Startseite ──────────────────────────────────────────────────────────
  const index = lies('public/index.html');
  const skripte = [...index.matchAll(/<script src="\/js\/([\w.-]+\.js)/g)].map(m => m[1]);
  let alle = '';
  const karte = [];
  for (const d of skripte) { karte.push([alle.split('\n').length, d]); alle += lies('public/js/' + d) + '\n'; }
  const wo = z => { let d = karte[0]; for (const k of karte) if (k[0] <= z) d = k; return d[1] + ':' + (z - d[0] + 1); };
  const [seite] = await eslint('script').lintText(alle, { filePath: path.join(WURZEL, 'public', 'js', '_seite.js') });
  const seiteFehler = seite.messages.map(m => text(m, wo(m.line)));
  pruefe(`B1 Startseite (${skripte.length} Skripte als ein Skript): keine Fehler`, !seiteFehler.length, seiteFehler.join('\n      '));

  // Gegenprobe: dieselbe Pruefung findet einen Namen, den es nicht gibt
  const [gegen] = await eslint('script').lintText(alle + '\nfunction __probe() { return gibtEsNicht(); }\n',
    { filePath: path.join(WURZEL, 'public', 'js', '_seite.js') });
  pruefe('B2 Gegenprobe: ein unbekannter Name faellt auf', gegen.messages.some(m => m.ruleId === 'no-undef' && /gibtEsNicht/.test(m.message)));

  // ── C) Markup → Funktionen ──────────────────────────────────────────────────
  const funktionen = new Set([...alle.matchAll(/^(?:async )?function (\w+)/gm)].map(m => m[1]));
  const markup = index.replace(/<script[\s\S]*?<\/script>/g, '');
  const aufrufe = new Set();
  for (const m of markup.matchAll(/\son\w+="([^"]*)"/g))
    for (const f of m[1].matchAll(/(?:^|[^.\w$])([A-Za-z_$][\w$]*)\s*\(/g)) aufrufe.add(f[1]);
  const SPRACHE = new Set(['if', 'return', 'function', 'typeof', 'Number', 'String', 'Boolean', 'parseInt', 'parseFloat']);
  const fehlt = [...aufrufe].filter(n => !funktionen.has(n) && !SPRACHE.has(n) && !(n in globals.browser));
  pruefe(`C1 die ${aufrufe.size} Funktionen aus onclick & Co. gibt es alle`, !fehlt.length, fehlt.join(', '));
  pruefe('C2 Gegenprobe: die Suche findet die Aufrufe', aufrufe.has('doLogin') && aufrufe.has('showView') && aufrufe.size > 50, aufrufe.size);

  console.log('\n' + ok + ' Pruefungen bestanden.');
})().catch(e => { console.error('FAIL: ' + (e.stack || e)); process.exit(1); });
