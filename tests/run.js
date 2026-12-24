#!/usr/bin/env node
// Fuehrt alle Tests aus:  npm test   (oder: node tests/run.js [Filter])
//
//   tests/lint/*.js   ESLint (nur Fehler-Regeln, z.B. no-undef) ueber server/ und public/js
//   tests/web/*.js    Oberflaeche und Server-Code: die Startseite (index.html + css/ + js/),
//                     lerntheke.js/.css und Teile des Servers mit Attrappen ausgefuehrt
//                     (kein Browser, kein Server noetig)
//   tests/db/*.mjs    der Server (server.js + server/) gegen ein echtes Postgres im Prozess (pglite)
//   tests/tool/*.py   das Python-Tool tools/arbeitsstaende (dazu dessen eigener Test)
//   tests/echt/*.js   der Server mit den ECHTEN Paketen aus node_modules (Express, Sitzungen,
//                     bcrypt ...) über HTTP - nur die Datenbank ist pglite. Braucht "npm ci" im Projekt.
//
// Jede Suite laeuft in einem eigenen Prozess; Ergebnis ist ihr Exit-Code. Fehlt eine
// Voraussetzung (pglite nicht installiert, kein Python mit openpyxl/tkinter), wird der
// Teil uebersprungen und gemeldet - mit CI=true zaehlt das als Fehler.
// Ein Filter (Teil des Dateinamens) fuehrt nur passende Suiten aus.
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const HIER = __dirname;
const WURZEL = path.resolve(HIER, '..');
const filter = process.argv[2] || '';
const imCi = !!process.env.CI;
// Seit 2026-12-24 laufen in GitHub Actions auch die Fenster-Tests des Tools (unter xvfb). Dort
// setzt der Workflow FENSTER_PFLICHT=1: meldet ein Tool-Test "(kein Bildschirm)", ist das ein
// Fehler - sonst fiele ein kaputtes xvfb nie auf, und die Fenster blieben ungeprueft.
const fensterPflicht = process.env.FENSTER_PFLICHT === '1';
// Ein Test, der haengt (etwa eine echte Meldung, die auf einen Klick wartet), bricht nach
// dieser Zeit ab und zaehlt als rot - statt den Lauf stundenlang aufzuhalten.
const ZEITLIMIT_MS = 10 * 60 * 1000;

function suiten(ordner, muster) {
  const dir = path.join(HIER, ordner);
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter(f => muster.test(f)).sort().map(f => path.join(dir, f));
}

function pythonFinden() {
  for (const kandidat of [['python3'], ['python'], ['py', '-3']]) {
    const r = spawnSync(kandidat[0], [...kandidat.slice(1), '-c', 'import openpyxl, tkinter'], { encoding: 'utf8' });
    if (r.status === 0) return kandidat;
  }
  return null;
}

function pgliteDa() {
  try { require.resolve('@electric-sql/pglite', { paths: [HIER] }); return true; } catch { return false; }
}

// Die Pakete des Projekts selbst (npm ci im Projekt) - für tests/echt.
function paketeDa() {
  try {
    for (const p of ['express', 'express-session', 'connect-pg-simple', 'bcrypt', 'dotenv']) require.resolve(p, { paths: [WURZEL] });
    return true;
  } catch { return false; }
}

function eslintDa() {
  try { require.resolve('eslint', { paths: [HIER] }); return true; } catch { return false; }
}

const teile = [];
teile.push({ name: 'lint', dateien: suiten('lint', /^t_.*\.js$/), befehl: eslintDa() ? ['node'] : null,
  fehlt: 'eslint fehlt - einmal "npm install --prefix tests" ausfuehren' });
teile.push({ name: 'web', dateien: suiten('web', /^t_.*\.js$/), befehl: ['node'] });
teile.push({ name: 'db', dateien: suiten('db', /^t_.*\.mjs$/), befehl: pgliteDa() ? ['node'] : null,
  fehlt: 'pglite fehlt - einmal "npm install --prefix tests" ausfuehren' });
teile.push({ name: 'echt', dateien: suiten('echt', /^t_.*\.js$/), befehl: pgliteDa() && paketeDa() ? ['node'] : null,
  fehlt: 'Pakete des Projekts fehlen - einmal "npm ci" im Projekt (und "npm install --prefix tests") ausfuehren' });
const py = pythonFinden();
teile.push({ name: 'tool', dateien: [...suiten('tool', /^test_.*\.py$/),
  path.join(WURZEL, 'tools', 'arbeitsstaende', 'app', 'test_arbeitsstaende_data.py')],
  befehl: py, fehlt: 'kein Python 3 mit openpyxl und tkinter gefunden' });

let gruen = 0, rot = 0, uebersprungen = 0;
const fehlerListe = [];
for (const teil of teile) {
  const dateien = teil.dateien.filter(d => !filter || path.basename(d).includes(filter));
  if (!dateien.length) continue;
  console.log(`\n── ${teil.name} (${dateien.length}) ${'─'.repeat(40)}`);
  if (!teil.befehl) {
    console.log(`   übersprungen: ${teil.fehlt}`);
    uebersprungen += dateien.length;
    continue;
  }
  for (const datei of dateien) {
    const r = spawnSync(teil.befehl[0], [...teil.befehl.slice(1), datei], {
      cwd: path.dirname(datei), encoding: 'utf8', timeout: ZEITLIMIT_MS,
      env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONDONTWRITEBYTECODE: '1' },
    });
    let aus = (r.stdout || '') + (r.stderr || '');
    if (r.error && r.error.code === 'ETIMEDOUT') {
      aus += `\nFEHLER: nach ${ZEITLIMIT_MS / 60000} Minuten abgebrochen - wartet ein Fenster auf einen Klick?`;
    }
    const n = (aus.match(/^(OK|  ok)\b/gm) || []).length;
    const name = path.relative(WURZEL, datei).replace(/\\/g, '/');
    const ohneFenster = teil.name === 'tool' && /\(kein Bildschirm\)/.test(aus);
    if (r.status === 0 && ohneFenster && fensterPflicht) {
      rot++;
      console.log(`   ✗ ${name}\n       FEHLER: Fenster-Prüfungen übersprungen (kein Bildschirm) - läuft xvfb?`);
      fehlerListe.push({ name, aus });
    } else if (r.status === 0) {
      gruen++;
      console.log(`   ✓ ${name}${n ? `  (${n} Prüfungen)` : ''}`);
    } else {
      rot++;
      const zeile = aus.split('\n').find(z => /FAIL|Error|Traceback|AssertionError|FEHLER/.test(z)) || aus.trim().split('\n').pop();
      console.log(`   ✗ ${name}\n       ${zeile}`);
      fehlerListe.push({ name, aus });
    }
  }
}

for (const f of fehlerListe) {
  console.log(`\n══ Ausgabe von ${f.name} (Ende) ══\n` + f.aus.trim().split('\n').slice(-25).join('\n'));
  // Auf GitHub zusätzlich als Anmerkung: steht dann am Lauf (auch ohne das Protokoll zu öffnen).
  if (process.env.GITHUB_ACTIONS) {
    const text = f.aus.trim().split('\n').slice(-25).join('\n').replace(/%/g, '%25').replace(/\r/g, '').replace(/\n/g, '%0A');
    console.log(`::error title=${f.name.replace(/[,:]/g, ' ')}::${text}`);
  }
}
console.log(`\n${gruen} Suiten grün, ${rot} rot${uebersprungen ? `, ${uebersprungen} übersprungen` : ''}.`);
process.exit(rot || (imCi && uebersprungen) ? 1 : 0);
