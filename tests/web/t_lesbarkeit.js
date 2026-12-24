// Lesbarkeit auf dem Tablet (Wunsch aus der Durchsicht, 2026-12-24). Vorher: Englisch-Gelb als Schrift
// auf Weiss (Kontrast 1,9 statt 4,5), Schrift ab 8,5 px, E/G-Knoepfe 17 px hoch. Die Regeln:
//   - Fachfarbe als Schrift nur ueber fachSchrift(), Text AUF der Fachfarbe ueber fachAuf()
//   - keine Schrift unter 11 px
//   - Knoepfe sind mindestens 36 px tippbar
const fs = require('fs');
const path = require('path');
const { WURZEL, lies } = require('../lib/quelle');
const { ladeSeite } = require('../lib/seite_im_test');

let ok = 0;
const pruefe = (n, b, e) => { if (!b) { console.error('FAIL: ' + n + (e !== undefined ? '\n      ' + (typeof e === 'string' ? e : JSON.stringify(e)).slice(0, 1500) : '')); process.exit(1); } ok++; console.log('OK  ' + n); };
const { lauf } = ladeSeite();

// ── A) Farben rechnen ────────────────────────────────────────────────────────
const F = { mathe: '#2563eb', englisch: '#eab308', deutsch: '#dc2626', lernberatung: '#7c3aed', grau: '#94a3b8' };
const kontrast = (a, b) => lauf('farbKontrast(__werte.a, __werte.b)', { a, b });
const schrift = (f, g) => lauf(g ? 'fachSchrift(__werte.f, __werte.g)' : 'fachSchrift(__werte.f)', { f, g });
const auf = f => lauf('fachAuf(__werte.f)', { f });
pruefe('A1 Kontrast rechnet richtig (Schwarz/Weiss 21, Gelb/Weiss unter 2)', Math.abs(kontrast('#000000', '#ffffff') - 21) < 0.01
  && kontrast('#ffffff', '#000000') === kontrast('#000000', '#ffffff') && kontrast(F.englisch, '#ffffff') < 2);
for (const [name, f] of Object.entries(F)) {
  pruefe(`A2 ${name}: Schrift lesbar auf Weiss, Gruen (frei) und Grau (vergeben)`,
    ['#ffffff', '#f0fdf4', '#f0f0f0'].every(g => kontrast(schrift(f), g) >= 4.5), schrift(f));
  pruefe(`A3 ${name}: Text auf der gefuellten Flaeche lesbar`, kontrast(auf(f), f) >= 4.5, auf(f));
}
pruefe('A4 Mathe-Blau bleibt, wie es ist; das Gelb wird dunkler, bleibt aber gelblich', schrift(F.mathe) === F.mathe
  && /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/.exec(schrift(F.englisch)).slice(1).map(x => parseInt(x, 16)).every((v, i, a) => i === 0 || v < a[i - 1]), schrift(F.englisch));
pruefe('A5 auf Weiss bleibt weisse Schrift, wo sie reicht - dunkel nur auf Gelb und Grau',
  auf(F.mathe) === '#ffffff' && auf(F.deutsch) === '#ffffff' && auf(F.englisch) === '#1c1b1f' && auf(F.grau) === '#1c1b1f');
pruefe('A6 ein dunklerer Untergrund (Kopf der Talk-Tabelle) dunkelt weiter ab',
  kontrast(schrift(F.deutsch, '#f4baba'), '#f4baba') >= 4.5 && schrift(F.deutsch, '#f4baba') !== schrift(F.deutsch));
pruefe('A7 keine Hex-Farbe (var(...), leer): unveraendert, kein Absturz', schrift('var(--x)') === 'var(--x)' && schrift(undefined) === undefined
  && auf('var(--x)') === '#ffffff');
pruefe('A8 Fach-Knopf: gewaehlt gefuellt mit lesbarem Text, sonst umrandet in der Fachfarbe',
  lauf('fachKnopfStil("#eab308", true)') === 'background:#eab308;border-color:#eab308;color:#1c1b1f;'
  && lauf('fachKnopfStil("#eab308", false)') === `color:${schrift(F.englisch)};border-color:#eab30866;`);
pruefe('A9 das Fach-Badge bringt seine Schriftfarbe mit', lauf('lwBadge("talk", "E", "#eab308")').includes('style="background:#eab308;color:#1c1b1f;"'));

// ── B) nirgends mehr die blanke Fachfarbe als Schrift ────────────────────────
const ordner = d => fs.readdirSync(path.join(WURZEL, 'public', d)).map(f => `public/${d}/${f}`);
const js = ordner('js').filter(f => f.endsWith('.js')), css = ordner('css').filter(f => f.endsWith('.css'));
const treffer = (dateien, re) => dateien.flatMap(d => lies(d).split('\n').flatMap((z, i) => re.test(z) ? [`${d}:${i + 1} ${z.trim().slice(0, 120)}`] : []));
let t = treffer(js, /[;"'`\s]color:\$\{(?:[^}]*[?:]\s*)?(?:\w+\.)?(?:color|farbe)\}/);
pruefe('B1 keine Schrift direkt in der Fachfarbe - immer fachSchrift()', !t.length, t.join('\n      '));
t = treffer(js, /class="lw-chip-subj[^>]*background:\$\{[^}]+\};"/).concat(treffer(js, /background:\$\{[^}]*(?:color|farbe)\};color:#fff/));
pruefe('B2 kein Fach-Badge und keine Fach-Flaeche mit fester weisser Schrift', !t.length, t.join('\n      '));

// ── C) Schriftgroesse ────────────────────────────────────────────────────────
const klein = [...css, ...js, 'public/index.html'].flatMap(d => lies(d).split('\n').flatMap((z, i) =>
  [...z.matchAll(/font-size:\s*([\d.]+)px/g)].filter(m => Number(m[1]) < 11).map(m => `${d}:${i + 1} ${m[0]}`)));
pruefe('C1 keine Schrift unter 11 px', !klein.length, klein.join('\n      '));

// ── D) Tippflaechen ──────────────────────────────────────────────────────────
const allesCss = css.map(lies).join('\n').replace(/\/\*[\s\S]*?\*\//g, '');
const hoehe = sel => { let h = 0; for (const m of allesCss.matchAll(/([^{}]+)\{([^{}]*)\}/g))
  if (m[1].split(',').some(x => x.trim() === sel)) for (const w of m[2].matchAll(/(?:^|[;\s])(?:min-)?height:(\d+)px/g)) h = Number(w[1]); return h; };
const zuKlein = ['.btn-sm', '.btn-icon', '.subject-btn', '.lzk-pokal-btn', '.pl-btn', '.wu-btn', '.mw-bar-btn', '.mw-serie-knopf', '.mw-ansicht-knopf',
  '.mw-nav-btn', '.mw-naechstes-termin', '.mw-naechstes-einl', '.aw-todo-knopf', '.hj-anwahl-opt', '.info-link'].filter(x => hoehe(x) < 36);
pruefe('D1 Knoepfe sind mindestens 36 px hoch', !zuKlein.length, zuKlein.map(x => x + ' ' + hoehe(x)).join(', '));
pruefe('D2 E/G und Aktiv: sichtbar klein, tippbar 40 px', hoehe('.kurs-btn') === 28 && hoehe('.aktiv-btn') === 28
  && /\.kurs-btn::after,\.aktiv-btn::after\{content:'';position:absolute;inset:-6px;\}/.test(allesCss) && /\.kurs-btn,\.aktiv-btn\{position:relative;/.test(allesCss));

// Groessere Knoepfe brauchen Platz: auf der schmalen Info-Karte brach sonst die Ueberschrift im Wort um ("Fachbuer/o").
const regel = sel => [...allesCss.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(m => m[1].split(',').some(x => x.trim() === sel)).map(m => m[2]).join(';');
pruefe('D3 Info-Karte: Knoepfe rutschen unter die Ueberschrift, statt sie zu quetschen',
  /flex-wrap:\s*wrap/.test(regel('.info-kopf')) && /flex:\s*1 1 1[45]\dpx/.test(regel('.info-titel')));
pruefe('D4 die Reiterleiste rollt nur waagerecht', /overflow-x:\s*auto/.test(regel('.tabs')) && /overflow-y:\s*hidden/.test(regel('.tabs')));

console.log(`\n${ok} Pruefungen ok`);
