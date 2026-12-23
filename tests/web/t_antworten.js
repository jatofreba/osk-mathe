// Antworten pruefen in den Lerntheken (public/lerntheken/lerntheke.js, 2026-12-23): ganze Zahlen genau,
// 3 % nur fuer gerundete Ergebnisse, Tausenderpunkte, Terme und Texte - und die Ansicht der
// Lernbegleitung speichert nichts. Echtes Skript der Lerntheke mit nachgebauten Feldern, dazu alle
// Stations-JSONs: jede hinterlegte Loesung muss als richtig durchgehen.
const fs = require('fs'), path = require('path'), vm = require('vm');
const { lies } = require('../lib/quelle.js');
let ok = 0;
const pruefe = (n, b, e) => {
  if (!b) { console.error('FAIL: ' + n + (e !== undefined ? '\n      ' + JSON.stringify(e).slice(0, 1500) : '')); process.exit(1); }
  ok++; console.log('OK  ' + n);
};

// Seite einer Lerntheke im iframe: ihr eigenes Skript (KEY, GROUPS, META ...) + lerntheke.js.
function ladeLerntheke(name) {
  const html = lies('public/lerntheken/' + name + '.html');
  const eigen = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)].map(m => m[1])[0];
  const lt = { felder: [], ergebnis: null, gemeldet: [], hoerer: {}, lager: {}, elemente: {} };
  const el = () => { const klassen = new Set(); return { klassen, value: '', style: {}, dataset: {}, textContent: '', innerHTML: '', className: '',
    classList: { add: (...k) => k.forEach(x => klassen.add(x)), remove: (...k) => k.forEach(x => klassen.delete(x)),
      toggle: () => false, contains: k => klassen.has(k) },
    setAttribute() {}, getAttribute: () => null, addEventListener() {}, appendChild() {}, focus() {}, querySelector: () => null, querySelectorAll: () => [] }; };
  const leerlauf = () => {};
  const document = {
    getElementById: id => id.startsWith('check-result') ? (lt.ergebnis = lt.ergebnis || el()) : id.startsWith('sol-lock') ? null : (lt.elemente[id] = lt.elemente[id] || el()),
    querySelector: s => /check-result/.test(s) ? (lt.ergebnis = lt.ergebnis || el()) : null,
    querySelectorAll: s => /cell-input|data-ans/.test(s) ? lt.felder : [],
    addEventListener: leerlauf, createElement: el, body: el(), documentElement: el(), activeElement: null,
  };
  const parent = { postMessage: d => lt.gemeldet.push(d) };
  const k = { console, document, JSON, Math, Set, Map, Object, Array, String, Number, Promise, Date, RegExp, Function, parseFloat, parseInt, isNaN, isFinite,
    encodeURIComponent, location: { pathname: '/lerntheken/' + name + '.html' }, setTimeout: leerlauf, alert: leerlauf,
    fetch: async url => ({ ok: true, json: async () => (/korrektur/.test(url) ? { Basis: { status: 'nicht_bestanden' } } : []) }),
    localStorage: { getItem: x => (x in lt.lager ? lt.lager[x] : null), setItem: (x, v) => { lt.lager[x] = String(v); }, removeItem: x => { delete lt.lager[x]; } } };
  k.window = { parent, top: parent, scrollTo: leerlauf, addEventListener: (t, f) => { (lt.hoerer[t] = lt.hoerer[t] || []).push(f); } };
  k.window.self = k.window;
  vm.createContext(k);
  vm.runInContext(eigen + '\n' + lies('public/lerntheken/lerntheke.js'), k, { filename: name });
  lt.lauf = c => vm.runInContext(c, k);
  lt.nachricht = d => (lt.hoerer.message || []).forEach(f => f({ data: d }));
  lt.feld = (ans, wert, mehr = {}) => Object.assign(el(), { value: wert, dataset: { ans, ...mehr } });
  // Eine Station mit diesen Feldern pruefen: je Feld 'ok' | 'falsch' | 'leer', dazu ob sie als geschafft gilt
  lt.pruefen = (felder, knopf = 'checkStation(1)') => {
    lt.felder = felder; lt.lauf('cur = 1; done = new Set();'); lt.lauf(knopf);
    return { felder: felder.map(f => f.klassen.has('input-ok') || f.klassen.has('input-open') ? 'ok' : f.klassen.has('input-empty') ? 'leer' : 'falsch'),
      geschafft: lt.lauf('done.has(1)') };
  };
  return lt;
}
const lt = ladeLerntheke('lineare-gleichungssysteme');
lt.nachricht({ type: 'RELOAD_PROGRESS' });
const stimmt = (ans, wert, mehr) => lt.pruefen([lt.feld(ans, wert, mehr)], mehr && mehr.check ? 'checkRep()' : 'checkStation(1)').felder[0] === 'ok';
const tabelle = (n, faelle) => { const falsch = faelle.filter(([ans, wert, soll, mehr]) => stimmt(ans, wert, mehr) !== soll);
  pruefe(n, !falsch.length, falsch); };

tabelle('Z1 ganze Zahlen genau', [['60', '60', true], ['60', '58', false], ['60', '61', false], ['60', '59,9', false], ['0', '0', true], ['0', '1', false],
  ['1', '1', true], ['-3', '-3', true], ['-3', '−3', true], ['-3', '3', false], ['1200', '1199', false]]);
tabelle('Z2 Tausenderpunkte und Leerzeichen', [['5000', '5.000', true], ['5000', '5000', true], ['5000', '5 000', true], ['5000', '5.000 €', true],
  ['1000000', '1.000.000', true], ['1234.5', '1.234,5', true], ['5000', '5,000', false], ['395925', '395.925 m³', true]]);
tabelle('Z3 gerundete Ergebnisse: 3 % Spiel', [['78.54', '78,5', true], ['78.54', '79', true], ['78.54', '70', false], ['3.1', '3,1', true], ['0.3333', '0,33', true],
  ['0.3333', '1/3', true], ['3.141', '3.141', true], ['12.5', '12.500', true]]);
tabelle('Z4 ganze Zahl als gerundetes Ergebnis (data-tol)', [['417', '416,67', true, { tol: '0.03' }], ['417', '500', false, { tol: '0.03' }], ['120', '119,99', true, { tol: '0.03' }],
  ['936194611.0', '936.000.000 km', true, { tol: '0.03' }]]);
tabelle('Z5 kleine Rechnungen, Einheiten, "x ="', [['25', '100:4', true], ['25', '5·5', true], ['20', '20 %', true], ['5', 'x = 5', true], ['10', '2·5 = 10', true],
  ['7', '7 cm', true], ['50', '50 km/h', true], ['4', 'vier', false], ['5', 'y', false]]);
tabelle('T1 Terme: vergleichen statt nur die erste Zahl lesen', [['2x+4y', '2x+4y', true], ['2x+4y', '4y + 2x', true], ['2x+4y', '2·x + 4·y', true], ['2x+4y', '2X+4Y', true],
  ['2x+4y', 'x*2+y*4', true], ['2x+4y', 'Beine = 2x + 4y', true], ['2x+4y', '2', false], ['2x+4y', '2x', false], ['2x+4y', '2x+2y', false], ['4a+2m', '4a+2b', false], ['x+y', '1x+1y', true]]);

// ── Alle Stationen ──────────────────────────────────────────────────────────
const wurzel = path.join(__dirname, '..', '..', 'public', 'lerntheken', 'stations');
const attr = (tag, n) => { const m = tag.match(new RegExp(n + '=(["\'])(.*?)\\1')); return m ? m[2] : undefined; };
const felderVon = html => [...html.matchAll(/<(?:input|textarea|select)[^>]*data-ans=[^>]*>/g)].map(m => ({ ans: attr(m[0], 'data-ans'), check: attr(m[0], 'data-check'), tol: attr(m[0], 'data-tol') }));
const nichtRichtig = [], zuMilde = [], ohneRundung = []; let n = 0;
for (const dir of fs.readdirSync(wurzel)) for (const f of fs.readdirSync(path.join(wurzel, dir))) {
  if (!f.endsWith('.json') || f.startsWith('_')) continue;
  const s = JSON.parse(fs.readFileSync(path.join(wurzel, dir, f), 'utf8'));
  for (const x of felderVon(s.task_html || '')) {
    n++;
    const mehr = { ...(x.check ? { check: x.check } : {}), ...(x.tol ? { tol: x.tol } : {}) }, wo = dir + '/' + f + ': ' + x.ans;
    const loesung = x.ans === 'rep-text' ? x.check.split(';')[0] : x.ans === 'rep-open' ? 'irgendwas' : x.ans;
    const pr = w => lt.pruefen([lt.feld(x.ans, w, mehr)], 'checkRep()').felder[0] === 'ok';
    if (!pr(loesung) || !pr(loesung.replace('.', ','))) nichtRichtig.push(wo);
    if (/^-?\d+(\.0+)?$/.test(x.ans)) {
      if (!x.tol && pr(String(parseFloat(x.ans) + 1))) zuMilde.push(wo);
      if (!pr(parseFloat(x.ans).toLocaleString('de-DE'))) nichtRichtig.push(wo + ' mit Tausenderpunkt');
    }
  }
}
pruefe(`S1 jede hinterlegte Loesung (${n} Felder) geht als richtig durch, auch mit Komma und Tausenderpunkt`, n > 400 && !nichtRichtig.length, nichtRichtig);
pruefe('S2 ganze Zahlen: eins daneben ist falsch', !zuMilde.length, [zuMilde.length, zuMilde.slice(0, 8)]);

// Repetitorium: Textantworten
const rep = felderVon(JSON.parse(lies('public/lerntheken/stations/kreise-und-zylinder/14-repetitorium.json')).task_html);
const repStimmt = (i, w) => lt.pruefen([lt.feld(rep[i].ans, w, rep[i].check ? { check: rep[i].check } : {})], 'checkRep()').felder[0] === 'ok';
const repTabelle = (name, i, faelle) => { const falsch = faelle.filter(([w, soll]) => repStimmt(i, w) !== soll); pruefe(name, !falsch.length, falsch); };
repTabelle('R1 Betrag 3: beide Zahlen', 0, [['3 und -3', true], ['-3; 3', true], ['−3, 3', true], ['±3', true], ['+3 / -3', true], ['3', false], ['-3', false], ['3 und -3 und 6', false], ['-', false]]);
repTabelle('R2 Ausklammern', 4, [['8x(3y-2z+1)', true], ['8x · (3y − 2z + 1)', true], ['8', false], ['x', false], ['8x(3y-2z)', false]]);
repTabelle('R3 Trapez', 6, [['(a+c)/2·h', true], ['A = (a+c)·h:2', true], ['½·(a+c)·h', true], ['0,5·(a + c)·h', true], ['h', false], ['a', false], ['a·h', false]]);
repTabelle('R4 lineare Funktion', 7, [['y = mx + b', true], ['f(x) = m·x + b', true], ['y=mx+n', true], ['x', false], ['y=', false]]);
repTabelle('R5 Bruch', 8, [['5/6', true], ['0,83', true], ['0,8333', true], ['5', false], ['0', false], ['2/5', false]]);

// ── Bestanden ab 75 %, leere Felder, zuruecksetzen ──
const F = (...paare) => paare.map(([a, w]) => lt.feld(a, w));
let r = lt.pruefen(F(['1', '1'], ['2', '2'], ['3', '3'], ['4', '9']));
pruefe('B1 3 von 4 richtig: geschafft und gemeldet', r.geschafft && lt.gemeldet.some(d => d.type === 'SAVE_PROGRESS' && d.key === 'lerntheke_lgs_v1' && d.value === '[1]'), [r, lt.gemeldet.slice(-3)]);
r = lt.pruefen(F(['1', '1'], ['2', '2'], ['3', '9'], ['4', '9']));
pruefe('B2 2 von 4: nicht geschafft', !r.geschafft && /50 %/.test(lt.ergebnis.innerHTML), [r, lt.ergebnis.innerHTML]);
r = lt.pruefen(F(['1', '1'], ['2', '2'], ['3', '3'], ['4', '']));
pruefe('B3 ein Feld leer: Hinweis, nicht geschafft', !r.geschafft && r.felder[3] === 'leer' && /1<\/strong> Feld leer/.test(lt.ergebnis.innerHTML), [r, lt.ergebnis.innerHTML]);

// ── Speichern erst, wenn der Stand geladen ist; in der Ansicht der Lernbegleitung nie ──
let neu = ladeLerntheke('lineare-gleichungssysteme');
neu.pruefen([neu.feld('5', '5')]);
pruefe('G1 Stand noch nicht geladen: nichts wird gespeichert (sonst ueberschriebe ein leerer Stand alles)',
  !neu.gemeldet.some(d => d.type === 'SAVE_PROGRESS'), neu.gemeldet);
(async () => {
  const ansicht = ladeLerntheke('lineare-gleichungssysteme');
  ansicht.lager = Object.assign(ansicht.lager, { lerntheke_lgs_v1: '[1,2,3]', lerntheke_lgs_abgabe_v1: '{"Basis":true}', _kurs: 'G' });
  ansicht.nachricht({ type: 'RELOAD_PROGRESS', ansicht: { korrektur: { Basis: { status: 'bestanden' } }, lzk: [{ typ: 'Basis', lerntheke: 'lerntheke_lgs_v1', status: 'bestanden', pokale: 2 }] } });
  await new Promise(x => setTimeout(x, 20));
  pruefe('G2 Ansicht von …: Stand, Kursung, Korrektur und LZK der Person', ansicht.lauf('done.size') === 3 && ansicht.lauf('KURS') === 'G'
    && ansicht.lauf('korrekturState.Basis.status') === 'bestanden' && ansicht.lauf('lzkState.length') === 1,
    [ansicht.lauf('JSON.stringify([done.size, KURS, korrekturState, lzkState])')]);
  ansicht.lauf('cur = 5'); ansicht.felder = [ansicht.feld('7', '7')];
  ansicht.lauf('checkStation(5); toggleDone(); toggleAbgabe("Basis", false); saveInputs(); save();');
  pruefe('G3 ... und nichts davon wird veraendert oder gespeichert', !ansicht.gemeldet.some(d => /SAVE|RESET/.test(d.type))
    && ansicht.lauf('done.size') === 3 && ansicht.lauf('abgabeState.Basis') === true, [ansicht.gemeldet, ansicht.lauf('done.size')]);
  console.log(`\n${ok} Pruefungen ok`);
})();
