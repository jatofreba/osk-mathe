// "Zuletzt aktiv" (Halbjahr-Uebersicht) stand in der Zukunft (gefunden 2026-12-04 beim
// Personen-Fenster): das Datum unter der FaBue-Zahl (lastInput) zaehlte auch kommende und
// unentschuldigt verpasste Fachbueros, lastLzk auch kommende LZK - und lastActivity ist das
// Maximum davon. Jetzt: nur, was stattgefunden hat (wie lastTalk). Zaehler, Detaillisten und
// "📅 steht noch an" bleiben unveraendert. Das Arbeitsstaende-Tool liest keines dieser Felder.
// Server und Seite ZUSAMMEN (server_im_test + seite_im_test, pglite).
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
for (const n of ['ada', 'bo', 'cleo', 'dan', 'eva']) P[n] = await neu(n);   // eva bucht nur fuer andere

// Wie der Server: "heute" als UTC-Datum (heuteIso in halbjahrOverview).
const tag = n => { const d = new Date(); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const HJ = (() => { const h = new Date(), m = h.getMonth() + 1, y = h.getFullYear();
  const s = m >= 8 ? y : y - 1; return String(s).slice(-2) + String(s + 1).slice(-2) + '_' + (m >= 8 || m === 1 ? 1 : 2); })();
let stunde = 7;
const termin = async ({ tagNr, typ = 'input', presenter, status = 'ausstehend', pokale = 0, einl = [] }) => {
  const s = (await eins(`INSERT INTO talking_slots (klasse, datum, uhrzeit, ort, halbjahr, admin_id, typ, dauer, subject_id, thema)
    VALUES ('M3M4',$1,$2,'R1',$3,$4,$5,45,$6,'') RETURNING id`, [tag(tagNr), String(stunde++).padStart(2, '0') + ':00', HJ, LB, typ, F.mathe])).id;
  const sess = (await eins(`INSERT INTO talking_sessions (slot_id, presenter_id, thema, presented_status, pokale)
    VALUES ($1,$2,'Thema',$3,$4) RETURNING id`, [s, P[presenter], status, pokale])).id;
  for (const [n, st, att] of einl)
    await db.query(`INSERT INTO talking_invitations (session_id, listener_id, status, attended_status) VALUES ($1,$2,$3,$4)`, [sess, P[n], st, att || 'ausstehend']);
};
const lzk = (uid, d, status = 'ausstehend', anfrage = null) => db.query(`INSERT INTO lzk (user_id, lerntheke, typ, datum, status, subject_id, thema, anfrage, herkunft)
  VALUES ($1,NULL,'LZK',$2,$3,$4,'Thema',$5,'selbst')`, [uid, d, status, F.mathe, anfrage]);

// ada: Talk vor 6 Tagen (erledigt), FaBue vor 4 Tagen (teilgenommen), FaBue gestern unentschuldigt
// verpasst, FaBue uebermorgen; LZK vor 2 Tagen (noch ohne Ergebnis), LZK in 5 Tagen, Anfrage in 9.
await termin({ tagNr: -6, typ: 'talk', presenter: 'ada', status: 'erledigt', pokale: 2 });
await termin({ tagNr: -4, presenter: 'ada' });
await termin({ tagNr: -1, presenter: 'eva', einl: [['ada', 'angenommen', 'nicht_erledigt']] });
await termin({ tagNr: 2, presenter: 'eva', einl: [['ada', 'angenommen']] });
await lzk(P.ada, tag(-2));
await lzk(P.ada, tag(5));
await lzk(P.ada, tag(9), 'ausstehend', 'offen');
// bo: nur Kommendes (FaBue morgen, LZK in 3 Tagen). cleo: nur ein verpasstes FaBue. dan: FaBue heute.
await termin({ tagNr: 1, presenter: 'bo' });
await lzk(P.bo, tag(3));
await termin({ tagNr: -3, presenter: 'cleo', status: 'nicht_erledigt' });
await termin({ tagNr: 4, presenter: 'cleo', status: 'erledigt' });   // Altbestand: kommend, aber schon "erledigt"
await termin({ tagNr: 0, presenter: 'dan' });
await lzk(P.dan, tag(0));

const A = { userId: LB, role: 'admin', klasse: 'M3M4' };
const ue = (await srv.rufe('get', '/api/admin/halbjahr-uebersicht', { session: A })).body;
const b = n => ue.students.find(s => s.username === n).byHalbjahr[HJ] || {};
const m = n => (b(n).bySubject || {}).mathe || {};

pruefe('Z1 ada: FaBue-Datum = letzte Teilnahme (nicht das verpasste, nicht das kommende)', m('ada').lastInput === tag(-4), m('ada'));
pruefe('Z2 ada: LZK-Datum = die geschriebene (noch ohne Ergebnis), nicht die kommende', b('ada').lastLzk === tag(-2), b('ada').lastLzk);
pruefe('Z3 ada: zuletzt aktiv = vor 2 Tagen (LZK), nichts in der Zukunft', b('ada').lastActivity === tag(-2), b('ada').lastActivity);
pruefe('Z4 ada: Zaehler und Listen unveraendert (1 teilgenommen, 1 verpasst, 1 kommt; 2 LZK in der Liste)',
  m('ada').inputParticipated === 1 && m('ada').inputMissed === 1 && m('ada').inputUpcoming === 1 && m('ada').inputDetails.length === 3
  && m('ada').lastTalk === tag(-6) && b('ada').lzk.length === 2 && b('ada').lzk[0].datum === tag(5), [m('ada'), b('ada').lzk]);
pruefe('Z5 bo (nur Kommendes): kein Datum, nicht "zuletzt aktiv" - aber "steht noch an" bleibt',
  m('bo').lastInput === null && b('bo').lastLzk === null && b('bo').lastActivity === null
  && m('bo').inputUpcoming === 1 && b('bo').lzk.length === 1, b('bo'));
pruefe('Z6 cleo (verpasst + ein kommendes, schon als erledigt gespeichertes): kein Datum, der Fehltermin zaehlt weiter',
  m('cleo').lastInput === null && b('cleo').lastActivity === null && m('cleo').inputMissed === 1 && m('cleo').inputUpcoming === 1, b('cleo'));
pruefe('Z7 dan: FaBue und LZK von heute zaehlen schon (ab dem Termintag)',
  m('dan').lastInput === tag(0) && b('dan').lastLzk === tag(0) && b('dan').lastActivity === tag(0) && m('dan').inputParticipated === 1, b('dan'));
const mein = (await srv.rufe('get', '/api/my-halbjahr', { session: { userId: P.bo, role: 'student', klasse: 'M3M4' } })).body;
pruefe('Z8 Mein Halbjahr rechnet genauso', mein.byHalbjahr[HJ].lastActivity === null, mein.byHalbjahr[HJ]);

// ── Seite: Tabelle und Detail ────────────────────────────────────────────────
const seite = ladeSeite();
const speicher = new Map();
seite.kontext.localStorage = { getItem: k => speicher.has(k) ? speicher.get(k) : null, setItem: (k, v) => speicher.set(k, String(v)), removeItem: k => speicher.delete(k) };
const wer = { userId: LB, username: 'lb', role: 'admin', klasse: 'M3M4', superAdmin: false, defaultSubjectId: null };
let offen = 0;
const serverFetch = srv.fetchFuer(() => ({ userId: wer.userId, role: wer.role, klasse: wer.klasse }));
seite.kontext.fetch = async (...a) => { offen++; try { return await serverFetch(...a); } finally { offen--; } };
const ruhe = async () => { do { await new Promise(r => setTimeout(r, 5)); } while (offen > 0); await new Promise(r => setTimeout(r, 5)); };
await seite.lauf(`me = __werte.me; loadHalbjahr()`, { me: wer }); await ruhe();
const h = seite.element('hj-content').innerHTML;
const zeile = n => (h.match(new RegExp(`<tr[^>]*openHjDetail\\(${P[n]},'mathe'\\)[^>]*>([\\s\\S]*?)</tr>`)) || ['', ''])[1];
const datum = iso => seite.lauf(`hjFmtDate(__werte.d)`, { d: iso });
pruefe('T1 Tabelle: ada "zuletzt aktiv" vor 2 Tagen, unter FaBue die letzte Teilnahme',
  zeile('ada').includes(`zuletzt aktiv ${datum(tag(-2))}`) && zeile('ada').includes(`>${datum(tag(-4))}</div>`)
  && !zeile('ada').includes(datum(tag(2))) && !zeile('ada').includes(datum(tag(5))), zeile('ada'));
pruefe('T2 Tabelle: bo ohne "zuletzt aktiv", FaBue zeigt 📅1 ohne Datum', !zeile('bo').includes('zuletzt aktiv')
  && zeile('bo').includes('📅1') && !zeile('bo').includes(datum(tag(1))), zeile('bo'));
seite.lauf(`openModal = () => {}; openHjDetail(${P.ada}, 'mathe')`);
pruefe('T3 Detail: "Zuletzt aktiv" vor 2 Tagen; das kommende FaBue steht weiter als "📅 steht noch an"',
  seite.element('hjd-content').innerHTML.includes(`Zuletzt aktiv: ${datum(tag(-2))}`)
  && seite.element('hjd-content').innerHTML.includes('📅 steht noch an'), seite.element('hjd-content').innerHTML.slice(0, 1500));

console.log(`\n${ok} Pruefungen bestanden.`);
process.exit(0);
