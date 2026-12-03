// Halbjahr-Uebersicht: andere Formate getrennt + Anwahl, was angezeigt wird (Wunsch einer Kollegin,
// 2026-12-03: "Checkout-Bewertung in der HJ-Uebersicht, aber getrennt von den Talks"; dazu der User:
// "mit Anwahl, welche Sachen auftauchen sollen, per Default nur Talks, LZK und FaBue-Teilnahmen").
// Server und Seite ZUSAMMEN (server_im_test + seite_im_test, pglite):
//  - Server: ein Format, das nicht zaehlt, steht unter students[].formate[hj][fach] (wie talkDetails,
//    mit Bezeichnung) - NICHT in byHalbjahr: Zaehler, talkDetails und lastActivity bleiben, und das
//    Tool bekommt fuer ein Halbjahr nur mit Checkouts keine Nullzeile. Ein Fachbuero mit zaehlt=false
//    (gibt es nicht) bleibt draussen. Ein Format, das zaehlt, bleibt ein Talk.
//  - Seite: "Anzeigen:" mit Haken (Talks, FaBue, LZK an; Stationen und jedes Format aus), je Geraet
//    und Rolle gemerkt; eine Spalte je eingeblendetem Format nur in dem Fach, in dem es vorkommt,
//    Marken wie bei den Talks; rot = in den angezeigten Spalten nichts; Detailfenster und "Mein
//    Halbjahr" folgen derselben Wahl; Bezeichnungen sind escaped (auch im onchange).
import { PGlite } from '@electric-sql/pglite';
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const { ladeServer } = require('../lib/server_im_test.js');
const { ladeSeite } = require('../lib/seite_im_test.js');
const { lies } = require('../lib/quelle.js');

let ok = 0;
const pruefe = (n, b, e) => {
  if (!b) { console.error('FAIL: ' + n + (e !== undefined ? '\n      ' + String(typeof e === 'string' ? e : JSON.stringify(e)).slice(0, 2500) : '')); process.exit(1); }
  ok++; console.log('OK  ' + n);
};

const db = new PGlite();
const srv = await ladeServer(lies('server.js'), db);
const eins = async (sql, p) => (await db.query(sql, p || [])).rows[0];
const F = {};
for (const r of (await db.query(`SELECT id, key FROM subjects`)).rows) F[r.key] = r.id;
const neu = async (name, rolle = 'student') => (await eins(
  `INSERT INTO users (username, password_hash, klasse, role) VALUES ($1,'x','M3M4',$2) RETURNING id`, [name, rolle])).id;
const LB = await neu('lb', 'admin');
const P = {};
for (const n of ['ada', 'bo', 'cleo', 'dan', 'eva', 'fin']) P[n] = await neu(n);

const tagIso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const tag = n => { const h = new Date(); return tagIso(new Date(h.getFullYear(), h.getMonth(), h.getDate() + n)); };
const HJ = (() => { const h = new Date(), m = h.getMonth() + 1, y = h.getFullYear();
  const s = m >= 8 ? y : y - 1; return String(s).slice(-2) + String(s + 1).slice(-2) + '_' + (m >= 8 || m === 1 ? 1 : 2); })();
const QUIZ = 'Quiz <i>"A"</i>';
let stunde = 7;
// Ein Termin: buchende Person mit Status/Flammen, Einladungen [name, status, attended, pokale, rolle].
const termin = async ({ tagNr = -1, thema, presenter, p = ['erledigt', 0], einl = [], fach = F.mathe, typ = 'talk', fmt = null, zaehlt = true }) => {
  const s = (await eins(`INSERT INTO talking_slots (klasse, datum, uhrzeit, ort, halbjahr, admin_id, typ, dauer, subject_id, thema, bezeichnung, zaehlt)
    VALUES ('M3M4',$1,$2,'R1',$3,$4,$5,15,$6,'',$7,$8) RETURNING id`,
    [tag(tagNr), String(stunde++).padStart(2, '0') + ':00', HJ, LB, typ, fach, fmt, zaehlt])).id;
  const sess = (await eins(`INSERT INTO talking_sessions (slot_id, presenter_id, thema, presented_status, pokale)
    VALUES ($1,$2,$3,$4,$5) RETURNING id`, [s, P[presenter], thema, p[0], p[1]])).id;
  for (const [n, st, att, pk, rolle] of einl)
    await db.query(`INSERT INTO talking_invitations (session_id, listener_id, status, attended_status, pokale, rolle)
      VALUES ($1,$2,$3,$4,$5,$6)`, [sess, P[n], st, att, pk, rolle || 'zuhoeren']);
};
const CHK = { fmt: 'Checkout', zaehlt: false };
// Englisch-Checkout gestern: ada haelt (3), bo traegt mit vor (2), cleo hoert zu (1), eva nur eingeladen.
await termin({ ...CHK, fach: F.englisch, thema: 'Rückblick', presenter: 'ada', p: ['erledigt', 3], einl: [
  ['bo', 'angenommen', 'erledigt', 2, 'vortrag'], ['cleo', 'angenommen', 'erledigt', 1], ['eva', 'eingeladen', 'ausstehend', 0]] });
await termin({ ...CHK, fach: F.englisch, tagNr: 3, thema: 'Writing', presenter: 'dan', p: ['ausstehend', 0] });   // kommt noch
await termin({ ...CHK, tagNr: -3, thema: 'Terme', presenter: 'eva', p: ['erledigt', 2] });                         // aelter, zuerst angelegt
await termin({ ...CHK, thema: 'Mathe-Rückblick', presenter: 'eva', p: ['nicht_erledigt', 1] });                  // Mathe, ✗ (Flamme gespeichert)
await termin({ fmt: QUIZ, zaehlt: false, thema: 'Kopfrechnen', presenter: 'fin', p: ['erledigt', 0] });            // nur ein Quiz
await termin({ fmt: 'Präsentation', zaehlt: true, thema: 'Plakat', presenter: 'bo', p: ['erledigt', 2] });         // zaehlt = Talk
await termin({ thema: 'Brüche', presenter: 'ada', p: ['erledigt', 1] });                                           // normaler Talk
await termin({ typ: 'input', zaehlt: false, thema: 'FaBü?', presenter: 'eva' });                                   // gibt es nicht
// fin: in einem frueheren Halbjahr nur ein Quiz - das Halbjahr muss trotzdem waehlbar sein.
await eins(`INSERT INTO talking_slots (klasse, datum, uhrzeit, ort, halbjahr, admin_id, typ, dauer, subject_id, thema, bezeichnung, zaehlt)
  VALUES ('M3M4','2025-03-10','09:00','R1','2425_2',$1,'talk',15,$2,'',$3,false) RETURNING id`, [LB, F.mathe, QUIZ])
  .then(r => eins(`INSERT INTO talking_sessions (slot_id, presenter_id, thema, presented_status, pokale) VALUES ($1,$2,'Alt','erledigt',1)`, [r.id, P.fin]));
await db.query(`INSERT INTO station_events (user_id, progress_key, station_id, completed_at) VALUES ($1,'kreise-und-zylinder',1,NOW())`, [P.cleo]);

// ── S) Server ────────────────────────────────────────────────────────────────
const A = { userId: LB, role: 'admin', klasse: 'M3M4' };
const ue = (await srv.rufe('get', '/api/admin/halbjahr-uebersicht', { session: A })).body;
const stud = n => ue.students.find(s => s.username === n);
const fmtVon = (n, k) => ((stud(n).formate[HJ] || {})[k] || []);
const kurz = l => l.map(t => `${t.bezeichnung}:${t.role === 'gehalten' ? 'G' : 'Z'}:${t.thema}:${t.status}:${t.pokale}`).join(' | ');
pruefe('S1 ada: der Englisch-Checkout steht unter formate (mit Bezeichnung, mit bo), nicht in byHalbjahr',
  kurz(fmtVon('ada', 'englisch')) === 'Checkout:G:Rückblick:erledigt:3' && fmtVon('ada', 'englisch')[0].mit === 'bo'
  && !stud('ada').byHalbjahr[HJ].bySubject.englisch, [stud('ada').formate, stud('ada').byHalbjahr[HJ].bySubject]);
pruefe('S2 ada: Zaehler und lastActivity nur vom Talk', stud('ada').byHalbjahr[HJ].bySubject.mathe.talksPresented === 1
  && stud('ada').byHalbjahr[HJ].bySubject.mathe.talkDetails.length === 1 && stud('ada').byHalbjahr[HJ].lastActivity === tag(-1));
pruefe('S3 bo: Mit-Vortrag im Checkout (mit ada) unter formate; die zaehlende "Präsentation" bleibt ein Talk',
  kurz(fmtVon('bo', 'englisch')) === 'Checkout:G:Rückblick:erledigt:2' && fmtVon('bo', 'englisch')[0].mit === 'ada'
  && stud('bo').byHalbjahr[HJ].bySubject.mathe.talksPresented === 1 && !fmtVon('bo', 'mathe').length, stud('bo'));
pruefe('S4 cleo: zugehoert (bei ada); dan: kommt noch; eva: ✗ (gespeicherte Flamme zaehlt nicht) vor dem aelteren, offene Einladung zaehlt nicht',
  kurz(fmtVon('cleo', 'englisch')) === 'Checkout:Z:Rückblick:erledigt:1' && fmtVon('cleo', 'englisch')[0].presenter === 'ada'
  && kurz(fmtVon('dan', 'englisch')) === 'Checkout:G:Writing:ausstehend:0'
  && kurz(fmtVon('eva', 'mathe')) === 'Checkout:G:Mathe-Rückblick:nicht_erledigt:0 | Checkout:G:Terme:erledigt:2' && !fmtVon('eva', 'englisch').length,
  [stud('cleo').formate, stud('dan').formate, stud('eva').formate]);
pruefe('S5 ein Fachbuero mit zaehlt=false steht nirgends (wie vorher)',
  !stud('eva').byHalbjahr[HJ] && JSON.stringify(stud('eva').formate).indexOf('FaBü?') < 0, stud('eva'));
pruefe('S6 fin (nur Quiz): kein byHalbjahr - das Tool bekommt keine Nullzeile -, das Halbjahr nur mit dem alten Quiz steht aber in der Liste',
  JSON.stringify(stud('fin').byHalbjahr) === '{}' && kurz(fmtVon('fin', 'mathe')) === QUIZ + ':G:Kopfrechnen:erledigt:0'
  && ue.halbjahre.includes('2425_2') && stud('fin').formate['2425_2'].mathe.length === 1, ue.halbjahre);
const mein = (await srv.rufe('get', '/api/my-halbjahr', { session: { userId: P.ada, role: 'student', klasse: 'M3M4' } })).body;
pruefe('S7 Mein Halbjahr liefert die eigenen Formate mit', kurz((mein.formate[HJ] || {}).englisch || []) === 'Checkout:G:Rückblick:erledigt:3', mein);

// ── T) Tabelle der Lernbegleitung ────────────────────────────────────────────
const seite = ladeSeite();
const speicher = new Map();
seite.kontext.localStorage = { getItem: k => speicher.has(k) ? speicher.get(k) : null, setItem: (k, v) => speicher.set(k, String(v)), removeItem: k => speicher.delete(k) };
let wer = { userId: LB, username: 'lb', role: 'admin', klasse: 'M3M4', superAdmin: false, defaultSubjectId: null };
let offen = 0;
const serverFetch = srv.fetchFuer(() => ({ userId: wer.userId, role: wer.role, klasse: wer.klasse }));
seite.kontext.fetch = async (...a) => { offen++; try { return await serverFetch(...a); } finally { offen--; } };
const ruhe = async () => { do { await new Promise(r => setTimeout(r, 5)); } while (offen > 0); await new Promise(r => setTimeout(r, 5)); };
await seite.lauf(`me = __werte.me; loadHalbjahr()`, { me: wer }); await ruhe();
const inhalt = () => seite.element('hj-content').innerHTML;
const teile = () => { const h = inhalt(); const e = h.indexOf('>Englisch<'), d = h.indexOf('>Deutsch<');
  return { anwahl: h.slice(0, h.indexOf('hj-anwahl') > -1 ? h.indexOf('</div>', h.indexOf('hj-anwahl')) + 6 : 0), mathe: h.slice(0, e), englisch: h.slice(e, d > e ? d : undefined) }; };
const kopf = teil => [...(teil.match(/<thead><tr>([\s\S]*?)<\/tr><\/thead>/) || ['', ''])[1].matchAll(/<th[^>]*>([\s\S]*?)<\/th>/g)].map(m => m[1].replace(/ [▴▾]$/, ''));
const zellen = (teil, n) => {
  const tr = teil.match(new RegExp(`<tr[^>]*openHjDetail\\(${P[n]},'[a-z]+'\\)[^>]*>([\\s\\S]*?)</tr>`));
  if (!tr) return null;
  return [...tr[1].matchAll(/<td>([\s\S]*?)<\/td>/g)].map(m => m[1].replace(/<div[\s\S]*?<\/div>/g, '').replace(/<br>/g, ' / ').replace(/<[^>]+>/g, '').trim());
};
const rot = (teil, n) => ((teil.match(new RegExp(`<tr[^>]*openHjDetail\\(${P[n]},'[a-z]+'\\)[^>]*>`)) || [''])[0]).includes('#fef2f2');
const haken = (teil, text) => { const m = teil.match(new RegExp(`<label class="hj-anwahl-opt"[^>]*><input type="checkbox"( checked)? onchange="([^"]*)"> ${text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}</label>`)); return m ? { an: !!m[1], onchange: m[2] } : null; };
const entities = s => s.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
const QUIZ_ESC = 'Quiz &lt;i&gt;&quot;A&quot;&lt;/i&gt;';

let t = teile();
pruefe('A1 Vorgabe: Talks, FaBü, LZK an; Stationen und beide Formate aus (Bezeichnung escaped)',
  haken(t.anwahl, '🎤👂 Talks').an && haken(t.anwahl, '📘 FaBü-Teilnahmen').an && haken(t.anwahl, '🔥 LZK').an
  && !haken(t.anwahl, '📚 Stationen').an && !haken(t.anwahl, '✨ Checkout').an && !haken(t.anwahl, '✨ ' + QUIZ_ESC).an
  && !inhalt().includes('<i>"A"</i>'), t.anwahl);
pruefe('A2 Vorgabe-Spalten: Mathe ohne Stationen, nirgends eine Format-Spalte (Zellen passen zum Kopf)',
  kopf(t.mathe).join() === 'Name,🎤 Gehalten,👂 Zugehört,📘 FaBü,🔥 LZK' && kopf(t.englisch).join() === 'Name,🎤 Gehalten,👂 Zugehört,📘 FaBü,🔥 LZK'
  && zellen(t.mathe, 'cleo').length === 5, [kopf(t.mathe), kopf(t.englisch), zellen(t.mathe, 'cleo')]);
pruefe('A3 rot = in den angezeigten Spalten nichts: cleo (nur Station) und fin (nur Quiz) rot, ada nicht',
  rot(t.mathe, 'cleo') && rot(t.mathe, 'fin') && !rot(t.mathe, 'ada') && rot(t.englisch, 'ada'), t.mathe.slice(0, 400));

const klick = async (teil, text, an) => { const h = haken(teil, text); await seite.lauf(`(function () { ${entities(h.onchange)} }).call({ checked: ${an} })`); };
await klick(t.anwahl, '✨ Checkout', true);
t = teile();
pruefe('A4 Checkout eingeblendet: gemerkt (nur das Format, nur fuer die Lernbegleitung)',
  JSON.parse(speicher.get('osk_hj_anzeige_lb')).formate.checkout === true && !speicher.has('osk_hj_anzeige_schueler')
  && haken(t.anwahl, '✨ Checkout').an, [...speicher]);
pruefe('A5 Spalte "✨ Checkout" in Englisch UND Mathe (dort hat eva einen), kein Quiz',
  kopf(t.englisch).join() === 'Name,🎤 Gehalten,👂 Zugehört,📘 FaBü,🔥 LZK,✨ Checkout' && kopf(t.mathe).at(-1) === '✨ Checkout', [kopf(t.mathe), kopf(t.englisch)]);
pruefe('A6 Marken wie bei den Talks: ada 🔥🔥🔥, bo 🔥🔥, cleo 👂 🔥, dan 📅1, eva (Mathe) ✗ · 🔥🔥, fin –',
  zellen(t.englisch, 'ada').at(-1) === '🔥🔥🔥' && zellen(t.englisch, 'bo').at(-1) === '🔥🔥' && zellen(t.englisch, 'cleo').at(-1) === '👂 🔥'
  && zellen(t.englisch, 'dan').at(-1) === '📅1' && zellen(t.mathe, 'eva').at(-1) === '✗ · 🔥🔥' && zellen(t.englisch, 'fin').at(-1) === '–',
  ['ada', 'bo', 'cleo', 'dan', 'fin'].map(n => zellen(t.englisch, n)).concat([zellen(t.mathe, 'eva')]));
pruefe('A7 ein eingeblendetes Format zaehlt als Aktivitaet: ada/bo/cleo in Englisch nicht mehr rot, dan (nur 📅) schon',
  !rot(t.englisch, 'ada') && !rot(t.englisch, 'bo') && !rot(t.englisch, 'cleo') && rot(t.englisch, 'dan'));

await klick(t.anwahl, '✨ ' + QUIZ_ESC, true);
await klick(teile().anwahl, '📚 Stationen', true);
t = teile();
pruefe('A8 Quiz (Name mit Anfuehrungszeichen/HTML) ueber den echten onchange eingeblendet: Spalte nur in Mathe, escaped',
  JSON.parse(speicher.get('osk_hj_anzeige_lb')).formate['quiz <i>"a"</i>'] === true
  && kopf(t.mathe).includes('✨ ' + QUIZ_ESC) && !kopf(t.englisch).includes('✨ ' + QUIZ_ESC), [kopf(t.mathe), kopf(t.englisch)]);
pruefe('A9 Stationen eingeblendet: Spalte in Mathe, cleo und fin nicht mehr rot (fin: ○ im Quiz)',
  kopf(t.mathe).includes('📚 Stationen') && !kopf(t.englisch).includes('📚 Stationen') && zellen(t.mathe, 'cleo').length === kopf(t.mathe).length
  && !rot(t.mathe, 'cleo') && !rot(t.mathe, 'fin') && zellen(t.mathe, 'fin').at(-1) === '○', zellen(t.mathe, 'fin'));

const reiheEn = () => [...teile().englisch.matchAll(/openHjDetail\((\d+),'englisch'\)/g)].map(m => Object.keys(P).find(k => P[k] === +m[1]));
await seite.lauf(`hjSortieren('f:checkout')`);
let reihe = reiheEn();
pruefe('A10 nach einer Format-Spalte sortieren: aufsteigend erst, wer keinen stattgefundenen hat (Pfeil am Kopf)',
  reihe.join() === 'dan,eva,fin,ada,bo,cleo' && /✨ Checkout ▴<\/th>/.test(teile().englisch), reihe);
await seite.lauf(`hjSortieren('f:checkout')`);
reihe = reiheEn();
pruefe('A10b ... absteigend umgekehrt', reihe.join() === 'ada,bo,cleo,dan,eva,fin' && /✨ Checkout ▾<\/th>/.test(teile().englisch), reihe);
await klick(teile().anwahl, '✨ Checkout', false);
pruefe('A11 die sortierte Spalte ausgeblendet: Standardreihenfolge', seite.lauf('hjSort') === null && !teile().englisch.includes('✨ Checkout'));
await seite.lauf(`hjSortieren('gehalten')`);
await klick(teile().anwahl, '🎤👂 Talks', false);
pruefe('A12 Talks aus: keine Talk-Spalten, Sortierung nach "gehalten" zurueckgesetzt',
  seite.lauf('hjSort') === null && !kopf(teile().mathe).includes('🎤 Gehalten') && !kopf(teile().mathe).includes('👂 Zugehört'));
seite.lauf(`openHjDetail(${P.ada}, 'mathe')`);
pruefe('A12b ... auch im Detailfenster keine Talk-Rubrik', !seite.element('hjd-content').innerHTML.includes('🎤👂 Talks')
  && seite.element('hjd-content').innerHTML.includes('📘 FaBü-Teilnahmen'));
for (const x of ['📘 FaBü-Teilnahmen', '🔥 LZK', '📚 Stationen', '✨ ' + QUIZ_ESC]) await klick(teile().anwahl, x, false);
t = teile();
pruefe('A13 alles abgewaehlt: nur noch der Name, niemand rot, kein "ohne Aktivität"',
  kopf(t.mathe).join() === 'Name' && !inhalt().includes('#fef2f2') && !inhalt().includes('ohne Aktivität'), kopf(t.mathe));
speicher.set('osk_hj_anzeige_lb', '{kaputt');
pruefe('A14 kaputter Speicher: wieder die Vorgabe', JSON.stringify(seite.lauf('hjAnzeige()'))
  === JSON.stringify({ talks: true, fabue: true, lzk: true, stationen: false, formate: {} }));

// ── D) Detailfenster + Mein Halbjahr ─────────────────────────────────────────
speicher.delete('osk_hj_anzeige_lb');
await seite.lauf(`renderHalbjahr()`);
seite.lauf(`openHjDetail(${P.ada}, 'englisch')`);
let d = seite.element('hjd-content').innerHTML;
pruefe('D1 Detail in der Vorgabe: Talks, FaBü, LZK - kein Checkout', d.includes('🎤👂 Talks (0)') && d.includes('📘 FaBü-Teilnahmen')
  && d.includes('🔥 LZK') && !d.includes('Checkout') && !d.includes('Rückblick'), d);
seite.lauf(`openHjDetail(${P.cleo}, 'mathe')`);
pruefe('D2 ... und ohne Stationen', !seite.element('hjd-content').innerHTML.includes('📚 Stationen'));
await klick(teile().anwahl, '✨ Checkout', true);
seite.lauf(`openHjDetail(${P.ada}, 'englisch')`);
d = seite.element('hjd-content').innerHTML;
pruefe('D3 Checkout eingeblendet: eigene Rubrik "✨ Checkout (1)" mit Thema und Flammen',
  d.includes('✨ Checkout (1)') && d.includes('Rückblick</strong> 🔥🔥🔥') && d.includes('mit bo'), d);
seite.lauf(`openHjDetail(${P.cleo}, 'englisch')`);
pruefe('D4 cleo: zugehoert bei ada', /👂 <strong>Rückblick<\/strong> 🔥 <span[^>]*>· zugehört bei ada/.test(seite.element('hjd-content').innerHTML), seite.element('hjd-content').innerHTML);

wer = { userId: P.ada, username: 'ada', role: 'student', klasse: 'M3M4' };
await seite.lauf(`me = __werte.me; hjData = { halbjahre: [], students: [] }; loadHalbjahr()`, { me: wer }); await ruhe();
let m = inhalt();
pruefe('M1 Mein Halbjahr: eigene Anwahl (Vorgabe, die der Lernbegleitung gilt hier nicht), Checkout als Haken, aus',
  haken(m, '🎤👂 Talks').an && !haken(m, '✨ Checkout').an && !m.includes('✨ Checkout (') && !m.includes('openHjDetail'), m.slice(0, 1500));
await klick(m, '✨ Checkout', true);
m = inhalt();
pruefe('M2 eingeblendet: "✨ Checkout (1)" in der eigenen Uebersicht, gemerkt unter dem Schlüssel fuer Schueler:innen',
  m.includes('✨ Checkout (1)') && JSON.parse(speicher.get('osk_hj_anzeige_schueler')).formate.checkout === true, m.slice(0, 1500));

console.log(`\n${ok} Pruefungen ok`);
process.exit(0);
