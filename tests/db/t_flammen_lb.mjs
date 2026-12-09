// Flammen-Rangliste fuer Lernbegleitungen (Wunsch des Users 2026-12-09):
//  - "📊 Übersichten" hat einen dritten Teil "🔥 Flammen": die Ranglisten der Schueler:innen-
//    Startseite mit Namen, ganzer Liste und Aufschluesselung; Reihenfolge nach Flammen oder Quote,
//    Halbjahr waehlbar, Zeile antippen = Personen-Fenster im selben Halbjahr.
//  - Im Personen-Fenster steht die Zeile kurz (Flammen, Quote, Platz), aufklappbar mit den Teilen;
//    je Halbjahr einmal geladen, spaete Antworten verfallen.
//  - Datenschutz: Schueler:innen bekommen die Liste ohne Namen (geprueft in t_rangliste_halbjahr I3).
// Server und Seite ZUSAMMEN (server_im_test + seite_im_test, pglite).
import { PGlite } from '@electric-sql/pglite';
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const { ladeServer } = require('../lib/server_im_test.js');
const { ladeSeite } = require('../lib/seite_im_test.js');
const { lies } = require('../lib/quelle.js');

let ok = 0;
const pruefe = (n, b, e) => {
  if (!b) { console.error('FAIL: ' + n + (e !== undefined ? '\n      ' + String(typeof e === 'string' ? e : JSON.stringify(e)).slice(0, 3000) : '')); process.exit(1); }
  ok++; console.log('OK  ' + n);
};

const db = new PGlite();
const srv = await ladeServer(lies('server.js'), db);
const eins = async (sql, p) => (await db.query(sql, p || [])).rows[0];
const F = {};
for (const r of (await db.query(`SELECT id, key FROM subjects`)).rows) F[r.key] = r.id;
// Alle Accounts gibt es seit dem Schuljahr 25/26 - so zaehlt auch das letzte Halbjahr.
const neu = async (name, rolle = 'student', klasse = 'M3M4') => (await eins(
  `INSERT INTO users (username, password_hash, klasse, role, created_at) VALUES ($1,'x',$2,$3,'2025-09-01') RETURNING id`, [name, klasse, rolle])).id;
const LB = await neu('lb', 'admin');
const P = {};
for (const n of ['ada', 'bo', 'cleo', 'dan', 'eva', '<i>zo</i>']) P[n] = await neu(n);
P.fremd = await neu('fremd', 'student', 'M1M2');

const tagIso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const tag = n => { const h = new Date(); return tagIso(new Date(h.getFullYear(), h.getMonth(), h.getDate() + n)); };
const HJ = (() => { const h = new Date(), m = h.getMonth() + 1, y = h.getFullYear();
  const s = m >= 8 ? y : y - 1; return String(s).slice(-2) + String(s + 1).slice(-2) + '_' + (m >= 8 || m === 1 ? 1 : 2); })();
const ALT = '2526_2';
let stunde = 7;
const termin = async ({ datum, hj = HJ, typ = 'talk', fach = F.mathe, presenter, status = 'erledigt', pokale = 0, klasse = 'M3M4' }) => {
  const s = (await eins(`INSERT INTO talking_slots (klasse, datum, uhrzeit, ort, halbjahr, admin_id, typ, dauer, subject_id, thema)
    VALUES ($1,$2,$3,'R1',$4,$5,$6,15,$7,'') RETURNING id`,
    [klasse, datum, String(stunde++ % 24).padStart(2, '0') + ':00', hj, LB, typ, fach])).id;
  await db.query(`INSERT INTO talking_sessions (slot_id, presenter_id, thema, presented_status, pokale) VALUES ($1,$2,'Thema',$3,$4)`,
    [s, P[presenter], status, pokale]);
};
// Laufendes Halbjahr: dan 2 Talk-Flammen + 2 Fachbuero-Flammen (Bonus) = 4; ada, bo, cleo je ein
// Talk mit 3 - ada hat dazu eine freigeschaltete Lerntheke (mehr erreichbar, also kleinere Quote);
// eva und zo nichts. Ein kommender Englisch-Talk (evas) macht Englisch zum Fach mit Talks.
await termin({ datum: tag(-3), presenter: 'dan', pokale: 2 });
await termin({ datum: tag(-2), presenter: 'ada', pokale: 3 });
await termin({ datum: tag(-2), presenter: 'bo', pokale: 3 });
await termin({ datum: tag(-1), presenter: 'cleo', pokale: 3 });
await termin({ datum: tag(-4), typ: 'input', presenter: 'dan', pokale: 1 });
await termin({ datum: tag(-5), typ: 'input', presenter: 'dan', pokale: 1 });
await termin({ datum: tag(6), fach: F.englisch, presenter: 'eva', status: 'ausstehend' });
// Letztes Halbjahr: cleo allein vorn. Fremdes Tandem: steht nirgends.
await termin({ datum: '2026-03-10', hj: ALT, presenter: 'cleo', pokale: 4 });
await termin({ datum: tag(-2), presenter: 'fremd', pokale: 4, klasse: 'M1M2' });
const LT = (await srv.rufe('get', '/api/lerntheken-meta', { session: { userId: LB, role: 'admin', klasse: 'M3M4' } })).body[0];
await db.query(`INSERT INTO lerntheke_access (user_id, lerntheke, gesperrt) VALUES ($1,$2,false)`, [P.ada, LT.key]);

const A = { userId: LB, role: 'admin', klasse: 'M3M4' };
const api = (await srv.rufe('get', '/api/leaderboard', { session: A })).body;
const Z = n => api.rows.find(z => z.username === n);
const T = Z('bo').ownMax;   // erreichbar ohne Lerntheke - fuer alle gleich
pruefe('V0 Ausgangslage (Server): dan 4, ada/bo/cleo 3, eva/zo 0; ada mit Lerntheke mehr erreichbar; Englisch hat Talks, Deutsch nicht',
  api.halbjahr === HJ && api.rows.length === 6 && Z('dan').pokale === 4 && Z('dan').teile.fabue.earned === 2
  && ['ada', 'bo', 'cleo'].every(n => Z(n).pokale === 3) && Z('eva').pokale === 0 && Z('<i>zo</i>').pokale === 0
  && T > 0 && Z('cleo').ownMax === T && Z('dan').ownMax === T && Z('ada').ownMax > T && Z('ada').teile.lerntheken.max === Z('ada').ownMax - T
  && Z('bo').teile.talks.englisch && !Z('bo').teile.talks.deutsch && api.halbjahre.join() === [HJ, ALT].join(), api);

// ── Seite ────────────────────────────────────────────────────────────────────
const seite = ladeSeite();
const speicher = new Map();
seite.kontext.localStorage = { getItem: k => speicher.has(k) ? speicher.get(k) : null, setItem: (k, v) => speicher.set(k, String(v)), removeItem: k => speicher.delete(k) };
const wer = { userId: LB, username: 'lb', role: 'admin', klasse: 'M3M4', superAdmin: false, defaultSubjectId: null };
let offen = 0, kaputt = null;
const langsam = {};
const tor = {};       // url -> Promise: die NAECHSTE Antwort darauf wartet, bis das Tor aufgeht
const abrufe = [];
const serverFetch = srv.fetchFuer(() => ({ userId: wer.userId, role: wer.role, klasse: wer.klasse }));
seite.kontext.fetch = async (url, ...rest) => {
  abrufe.push(String(url)); offen++;
  try {
    if (kaputt && String(url).startsWith(kaputt)) return { ok: false, status: 500, json: async () => ({ error: 'kaputt' }) };
    if (langsam[url] > 0) { langsam[url]--; await new Promise(r => setTimeout(r, 60)); }
    if (tor[url]) { const t = tor[url]; delete tor[url]; await t; }
    return await serverFetch(url, ...rest);
  } finally { offen--; }
};
const ruhe = async (bis = 0) => { do { await new Promise(r => setTimeout(r, 5)); } while (offen > bis); await new Promise(r => setTimeout(r, 5)); };
seite.lauf(`openModal = () => {}; me = __werte.me;`, { me: wer });
const html = id => (seite.element(id) || {}).innerHTML || '';
const inhalt = () => html('fl-content');
const tbody = () => inhalt().slice(inhalt().indexOf('<tbody>'));
const kopfzeile = () => inhalt().slice(inhalt().indexOf('<thead>'), inhalt().indexOf('</thead>'));
const zeilen = () => [...tbody().matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)].map(m => m[1]);
const namen = () => zeilen().map(z => (z.match(/<strong>([^<]*)<\/strong>/) || [])[1]);
const plaetze = () => zeilen().map(z => (z.match(/<td class="fl-platz">([^<]*)<\/td>/) || [])[1]);
const zellen = z => [...z.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map(m => m[1].replace(/<[^>]+>/g, '').trim());
const zeileVon = n => zellen(zeilen()[namen().indexOf(n)] || '');

await seite.lauf(`showView('flammen')`); await ruhe();
const unter = html('reiter-unter');
pruefe('F1 "Übersichten" hat drei Teile - Halbjahr | Lerntheken | Flammen, Flammen aktiv',
  seite.element('app').className === 'view-flammen'
  && unter.indexOf('🎓 Halbjahr') < unter.indexOf('📚 Lerntheken') && unter.indexOf('📚 Lerntheken') < unter.indexOf('🔥 Flammen')
  && unter.includes(`aria-current="page" onclick="showView('flammen')">🔥 Flammen</button>`), unter);
pruefe('F1b ohne Halbjahr gefragt: das laufende', abrufe.includes('/api/leaderboard'), abrufe);
const sel = html('fl-select');
pruefe('F2 Halbjahr-Auswahl: das laufende zuerst (gewaehlt), das letzte waehlbar - lesbar geschrieben',
  sel.indexOf(`value="${HJ}"`) >= 0 && sel.indexOf(`value="${HJ}"`) < sel.indexOf(`value="${ALT}"`)
  && sel.includes('>2. Halbjahr 2025/26</option>') && seite.element('fl-select').value === HJ, sel);
pruefe('F3 nach Flammen: dan vorn, ada/bo/cleo gemeinsam Zweite (alphabetisch), dann eva und zo gemeinsam Fünfte',
  namen().slice(0, 4).join() === 'dan,ada,bo,cleo' && namen().slice(4).sort().join() === '&lt;i&gt;zo&lt;/i&gt;,eva'
  && plaetze().join() === '🥇,🥈,🥈,🥈,5.,5.' && kopfzeile().includes('🔥 Flammen ▾') && !kopfzeile().includes('Quote ▾'), [namen(), plaetze()]);
pruefe('F3b der Name wird nicht als HTML gelesen', !inhalt().includes('<i>zo</i>'));
const q = n => Math.min(100, Math.round(Z(n).pokale / Z(n).ownMax * 100));
pruefe('F4 Zeile dan: Flammen "4 von T", Quote, Lerntheken –, Mathe- und Englisch-Talks, Bonus +2',
  zeileVon('dan').join('|') === ['🥇', 'dan', `4 von ${T}`, q('dan') + ' %', '–', '–',
    `2/${Z('dan').teile.talks.mathe.max}`, `0/${Z('dan').teile.talks.englisch.max}`, '+2'].join('|'), zeileVon('dan'));
pruefe('F5 Zeile ada: Lerntheke 0/erreichbar, kein Bonus', zeileVon('ada')[4] === `0/${Z('ada').teile.lerntheken.max}` && zeileVon('ada')[8] === '–', zeileVon('ada'));
pruefe('F6 Spalten: Mathe- und Englisch-Talks, kein Deutsch (dort gibt es keine), FaBü-Bonus; das fremde Tandem fehlt',
  kopfzeile().includes('🗣️ Mathe-Talks') && kopfzeile().includes('🗣️ Englisch-Talks') && !kopfzeile().includes('Deutsch')
  && kopfzeile().includes('📘 FaBü-Bonus') && !inhalt().includes('fremd'), kopfzeile());
pruefe('F7 der Hinweis sagt, was zaehlt und dass die Schueler:innen dieselben Zahlen ohne Namen sehen',
  inhalt().includes('Dieselben Zahlen wie in den Ranglisten auf der Startseite der Schüler:innen – dort ohne Namen')
  && inhalt().includes('im 1. Halbjahr ') && inhalt().includes('Fachbüro-🔥 sind Bonus'), inhalt().slice(0, 900));

seite.lauf(`flammenNach('quote')`);
pruefe('F8 nach Quote: dan, dann bo und cleo gemeinsam, dann ada (mehr erreichbar), dann eva/zo (0 %)',
  namen().slice(0, 4).join() === 'dan,bo,cleo,ada' && plaetze().join() === '🥇,🥈,🥈,4.,5.,5.'
  && kopfzeile().includes('Quote ▾') && !kopfzeile().includes('Flammen ▾')
  && /class="subject-btn active" aria-pressed="true" onclick="flammenNach\('quote'\)"/.test(inhalt()), [namen(), plaetze()]);
pruefe('F8b Quote: 0 % bei eva (erreichbar > 0)', zeileVon('eva')[3] === '0 %', zeileVon('eva'));
seite.lauf(`flammenNach('flammen')`);
pruefe('F9 zurueck nach Flammen', namen().slice(0, 4).join() === 'dan,ada,bo,cleo');

abrufe.length = 0;
await seite.lauf(`loadFlammen(__werte.h)`, { h: ALT }); await ruhe();
pruefe('F10 letztes Halbjahr: neu geladen, cleo allein vorn, der Hinweis nennt das Halbjahr',
  abrufe.includes('/api/leaderboard?halbjahr=' + ALT) && namen()[0] === 'cleo' && plaetze()[0] === '🥇' && plaetze()[1] !== '🥇'
  && inhalt().includes('im 2. Halbjahr 2025/26') && seite.element('fl-select').value === ALT, [abrufe, namen(), plaetze()]);
const cleoZeile = (tbody().match(/<tr[^>]*>/g) || [])[0] || '';
pruefe('F11 die Zeile oeffnet das Personen-Fenster im Halbjahr der Liste',
  cleoZeile.includes(`onclick="personOeffnen(${P.cleo}, null, &quot;${ALT}&quot;)"`), cleoZeile);
abrufe.length = 0;
await seite.lauf(`loadFlammen()`); await ruhe();
pruefe('F12 "↺ Laden" bleibt im gewaehlten Halbjahr', abrufe.includes('/api/leaderboard?halbjahr=' + ALT) && namen()[0] === 'cleo', abrufe);
let auf; tor['/api/leaderboard?halbjahr=' + ALT] = new Promise(r => { auf = r; });   // die erste Wahl antwortet erst nach der zweiten
seite.lauf(`loadFlammen(__werte.a); loadFlammen(__werte.h)`, { a: ALT, h: HJ });
await ruhe(1); auf(); await ruhe();
pruefe('F13 schnell umgewaehlt: es gilt die letzte Wahl (die spaete Antwort verfaellt)',
  namen()[0] === 'dan' && inhalt().includes('im 1. Halbjahr ') && seite.element('fl-select').value === HJ, namen());
await seite.lauf(`loadFlammen(__werte.h)`, { h: ALT }); await ruhe();

// ── P) Personen-Fenster ──────────────────────────────────────────────────────
const fenster = () => html('hjd-content');
const leiste = () => fenster().slice(0, fenster().indexOf('id="hjd-offen"'));
// Nachgeladenes steht im Element selbst; nach neuem Zeichnen im HTML des Fensters (die Test-Seite
// zerlegt verschachteltes HTML nicht) - dann muss genau das an seinem Platz stehen.
const flPlatz = () => {
  const e = seite.element('hjd-flammen');
  const soll = seite.lauf('hjdFlammenHtml()');
  if (fenster().includes(`<div id="hjd-flammen">${soll}</div>`)) return soll;
  return e && e.innerHTML ? e.innerHTML : '«nicht im Fenster»';
};
const titel = h => ((h.match(/<summary[^>]*>([^<]*)<\/summary>/) || [])[1] || '').trim();
const teilZeilen = h => [...h.matchAll(/<div class="hjd-zeile">([\s\S]*?)<\/div>/g)].map(m => m[1].replace(/<[^>]+>/g, '').trim());

abrufe.length = 0;
await seite.lauf(`personOeffnen(${P.cleo}, null, __werte.h)`, { h: ALT }); await ruhe();
pruefe('P1 aus der Rangliste: Fenster im Halbjahr der Liste, Flammen-Zeile dieses Halbjahres (cleo vorn)',
  leiste().includes(`Halbjahr ${ALT}</span>`) && titel(flPlatz()).startsWith('🔥 4 Flammen · ') && titel(flPlatz()).includes('Platz 1 von 6')
  && abrufe.includes('/api/leaderboard?halbjahr=' + ALT), [leiste(), flPlatz(), abrufe]);

abrufe.length = 0;
await seite.lauf(`loadHalbjahr()`); await ruhe();
seite.lauf(`openHjDetail(${P.ada}, 'mathe')`);
pruefe('P2 beim Oeffnen: "Lade Flammen…", dann die Zeile', fenster().includes('<div id="hjd-flammen"><div class="hjd-klein" style="margin:4px 0;">Lade Flammen…</div></div>'), fenster().slice(0, 1500));
await ruhe();
let fl = flPlatz();
pruefe('P3 ada: Flammen, Quote, Platz nach Flammen und nach Quote - zugeklappt',
  fl.startsWith('<details class="hj-rubrik">')
  && titel(fl) === `🔥 3 Flammen · ${q('ada')} % · Platz 2 von 6 (nach Quote: 4.)`, fl);
pruefe('P4 aufgeklappt: die Teile wie auf ihrer Startseite - Lerntheken, LZK, Mathe- und Englisch-Talks, kein Deutsch',
  teilZeilen(fl).join(' | ') === [`📚 Mathe-Lerntheken (gesamt): 0/${Z('ada').teile.lerntheken.max}`, '🎓 LZK: 0/0',
    `🗣️ Mathe-Talks: 3/${Z('ada').teile.talks.mathe.max}`, `🗣️ Englisch-Talks: 0/${Z('ada').teile.talks.englisch.max}`].join(' | ')
  && fl.includes('alle Fächer'), teilZeilen(fl));
pruefe('P5 geladen wird die Rangliste des Halbjahres der Tabelle', abrufe.includes('/api/leaderboard?halbjahr=' + HJ), abrufe);
seite.lauf(`openHjDetail(${P.dan}, null)`); await ruhe();
fl = flPlatz();
pruefe('P6 dan: Platz 1, mit Fachbuero-Bonus', titel(fl).includes('Platz 1 von 6') && teilZeilen(fl).includes('📘 Fachbüro-Bonus: +2 🔥'), fl);

abrufe.length = 0;
seite.lauf(`hjdHalbjahr(1)`);
await ruhe();
fl = flPlatz();
pruefe('P7 ◀ ins letzte Halbjahr: die Rangliste von damals wird nachgeladen (dan dort ohne Flammen)',
  leiste().includes(`Halbjahr ${ALT}</span>`) && abrufe.includes('/api/leaderboard?halbjahr=' + ALT)
  && titel(fl).startsWith('🔥 0 Flammen') && !teilZeilen(fl).some(z => z.includes('Fachbüro')), [abrufe, fl]);
abrufe.length = 0;
seite.lauf(`hjdHalbjahr(-1)`); await ruhe();
pruefe('P8 ▶ zurueck: aus dem Gedaechtnis des Fensters, kein neues Laden', titel(flPlatz()).includes('Platz 1 von 6')
  && !abrufe.some(u => u.startsWith('/api/leaderboard')), abrufe);
seite.lauf(`hjdFach('englisch')`);
pruefe('P9 auch bei einem Fach: die Flammen zaehlen ueber alle Faecher (gleiche Zeile)', titel(flPlatz()).includes('Platz 1 von 6'), flPlatz());

langsam['/api/leaderboard?halbjahr=' + HJ] = 1;   // adas Antwort kommt nach bos
seite.lauf(`openHjDetail(${P.ada}, 'mathe'); openHjDetail(${P.bo}, 'mathe')`);
await ruhe();
pruefe('P10 zwei Fenster kurz nacheinander: die Flammen-Zeile ist bos (adas spaete Antwort verfaellt)',
  seite.element('hjd-name').textContent === '🎓 bo' && titel(flPlatz()) === `🔥 3 Flammen · ${q('bo')} % · Platz 2 von 6 (nach Quote: 2.)`, flPlatz());
kaputt = '/api/leaderboard';
seite.lauf(`openHjDetail(${P.ada}, 'mathe')`); await ruhe();
pruefe('P11 Rangliste nicht erreichbar: ein ruhiger Hinweis im Fenster', flPlatz().includes('Die Flammen ließen sich nicht laden.'), flPlatz());
await seite.lauf(`loadFlammen()`); await ruhe();
kaputt = null;
pruefe('P12 ... und in der Flammen-Ansicht', inhalt().includes('Die Rangliste ließ sich nicht laden.'), inhalt());

// ── S) Schueler:innen ────────────────────────────────────────────────────────
const s2 = ladeSeite();
s2.kontext.localStorage = seite.kontext.localStorage;
const fuerAda = srv.fetchFuer(() => ({ userId: P.ada, role: 'student', klasse: 'M3M4' }));
const abrufe2 = [];
s2.kontext.fetch = (url, ...a) => { abrufe2.push(String(url)); return fuerAda(url, ...a); };
s2.lauf(`me = __werte.me;`, { me: { userId: P.ada, username: 'ada', role: 'student', klasse: 'M3M4' } });
s2.lauf(`showView('flammen')`);
await new Promise(r => setTimeout(r, 30));
pruefe('S1 Schueler:innen: kein Umschalter zur Flammen-Rangliste, sie laedt auch nichts', s2.element('reiter-unter').hidden === true
  && !abrufe2.some(u => u.startsWith('/api/leaderboard')), abrufe2);
const roh = (await srv.rufe('get', '/api/leaderboard', { session: { userId: P.ada, role: 'student', klasse: 'M3M4' } })).body;
pruefe('S2 und vom Server nur die anonyme Liste - die eigene Zeile markiert',
  roh.rows.length === 6 && roh.rows.every(z => Object.keys(z).every(k => ['pokale', 'ownMax', 'ich'].includes(k)))
  && roh.rows.filter(z => z.ich).length === 1 && !JSON.stringify(roh).includes('cleo') && !('halbjahre' in roh), roh);

console.log(`\n${ok} Pruefungen bestanden.`);
process.exit(0);
