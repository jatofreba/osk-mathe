// Durchsicht 2026-12-23, Server gegen pglite:
//  A) Doppelbelegung: Mitbringen/Einladen ins Fachbuero und Verschieben eines gebuchten Termins
//     pruefen, ob die Beteiligten in der Zeit schon etwas anderes haben,
//  B) wer abgesagt hat, laesst sich wieder einladen; vergangene Einladungen beantwortet man nicht mehr,
//  C) das Halbjahr eines Talks folgt aus seinem Datum (Reihe ueber den 1. Februar, Verschieben, Start),
//  D) keine zweite Datenbank-Verbindung neben einer offenen Transaktion (sonst steht der Server).
import { PGlite } from '@electric-sql/pglite';
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const { ladeServer } = require('../lib/server_im_test.js');
const { lies, serverDateien } = require('../lib/quelle.js');

let ok = 0;
const pruefe = (n, b, e) => {
  if (!b) { process.stderr.write('FAIL: ' + n + (e !== undefined ? '\n      ' + String(typeof e === 'string' ? e : JSON.stringify(e)).slice(0, 2000) : '') + '\n'); process.exit(1); }
  ok++; console.log('OK  ' + n);
};
const db = new PGlite();
const srv = await ladeServer(lies('server.js'), db);
const eins = async (sql, p) => (await db.query(sql, p || [])).rows[0];
const F = {};
for (const r of (await db.query('SELECT id, key FROM subjects')).rows) F[r.key] = r.id;
const neu = async (name, rolle = 'student', klasse = 'M3M4', superAdmin = false) => (await eins(
  `INSERT INTO users (username, password_hash, klasse, role, super_admin) VALUES ($1,'x',$2,$3,$4) RETURNING id`, [name, klasse, rolle, superAdmin])).id;

const LB = await neu('lb', 'admin'), P = {};
for (const n of ['ada', 'ben', 'cleo', 'dan', 'eva']) P[n] = await neu(n);
const A = { userId: LB, role: 'admin', klasse: 'M3M4' }, S = n => ({ userId: P[n], role: 'student', klasse: 'M3M4' });
const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const tag = n => { const d = new Date(); d.setDate(d.getDate() + n); return iso(d); };
const { halbjahrForDate } = require('../../server/lib/halbjahr.js');
const slot = async (typ, datum, uhr, extra = {}) => (await eins(
  `INSERT INTO talking_slots (klasse, datum, uhrzeit, halbjahr, admin_id, typ, dauer, subject_id, thema) VALUES ('M3M4',$1,$2,$3,$4,$5,45,$6,'') RETURNING id`,
  [datum, uhr, extra.hj ?? (typ === 'talk' ? halbjahrForDate(datum) : ''), LB, typ, F.mathe])).id;
const buche = (wer, slotId, inviteeIds, thema = 'T') => srv.rufe('post', '/api/talking-sessions', { session: S(wer), body: { slotId, thema, inviteeIds } });
const dabei = async slotId => (await db.query(`SELECT u.username || ':' || ti.status AS w FROM talking_invitations ti JOIN talking_sessions ts ON ts.id=ti.session_id
  JOIN users u ON u.id=ti.listener_id WHERE ts.slot_id=$1 ORDER BY 1`, [slotId])).rows.map(x => x.w).join();

// ── A) Doppelbelegung ─────────────────────────────────────────────────────────
const t1 = await slot('talk', tag(3), '10:00');
let r = await buche('ada', t1, [P.ben, P.cleo]);
pruefe('A0 Talk gebucht (ben und cleo eingeladen)', r.code === 200, r);
const f1 = await slot('input', tag(3), '10:15');
r = await buche('dan', f1, [P.ben, P.eva]);
pruefe('A1 ins Fachbuero mitbringen: wer schon belegt ist, wird genannt (409), nichts gebucht',
  r.code === 409 && r.body.error.includes('ben') && !r.body.error.includes('eva') && !(await eins('SELECT 1 FROM talking_sessions WHERE slot_id=$1', [f1])), r);
r = await buche('dan', f1, [P.eva]);
pruefe('A2 ohne die belegte Person geht es', r.code === 200 && await dabei(f1) === 'eva:angenommen', r);
const s1 = r.body.sessionId;
const lade = (wer, sessionId, body) => srv.rufe('post', '/api/talking-sessions/:id/invite', { session: S(wer), params: { id: String(sessionId) }, body });
r = await lade('dan', s1, { inviteeIds: [P.cleo] });
pruefe('A3 nachtraeglich einladen: dieselbe Pruefung', r.code === 409 && r.body.error.includes('cleo') && await dabei(f1) === 'eva:angenommen', r);
r = await lade('dan', s1, { inviteeIds: [P.eva] });
pruefe('A4 wer schon dabei ist, stoert nicht', r.code === 200 && await dabei(f1) === 'eva:angenommen', r);
await db.query(`INSERT INTO veranstaltungen (klasse, titel, datum_von, datum_bis, alle) VALUES ('M3M4','Beratung',$1,$1,false)`, [tag(6)]);
await db.query('INSERT INTO veranstaltung_personen SELECT id, $1 FROM veranstaltungen', [P.ben]);
const f2 = await slot('input', tag(6), '09:00');
r = await buche('dan', f2, [P.ben]);
pruefe('A5 auch bei einer Veranstaltung - ohne sie Mitschueler:innen zu verraten', r.code === 409 && r.body.error.includes('ben') && !r.body.error.includes('Beratung'), r);
const schiebe = (id, body) => srv.rufe('post', '/api/admin/talking-slots/:id/reschedule', { session: A, params: { id: String(id) }, body: { dauer: 45, ort: '', ...body } });
const wann = async id => { const x = await eins(`SELECT to_char(datum,'YYYY-MM-DD') AS d, uhrzeit AS u, halbjahr AS h FROM talking_slots WHERE id=$1`, [id]); return `${x.d} ${x.u}`; };
const t2 = await slot('talk', tag(5), '12:00');
await buche('eva', t2, [P.ben, P.ada]);
r = await schiebe(t2, { datum: tag(3), uhrzeit: '10:30' });
pruefe('A6 verschieben auf eine belegte Zeit: 409 mit allen Betroffenen und Grund, Termin bleibt',
  r.code === 409 && r.body.konflikte.map(k => k.username).join() === 'ada,ben,eva' && await wann(t2) === tag(5) + ' 12:00', r);
r = await schiebe(t2, { datum: tag(6), uhrzeit: '09:10' });
pruefe('A7 auch in eine Veranstaltung einer Person (hier mit Namen - nur Lernbegleitungen)', r.code === 409 && r.body.error.includes('Beratung'), r);
r = await schiebe(t2, { datum: tag(3), uhrzeit: '10:30', trotzdem: true });
pruefe('A8 mit trotzdem: verschoben', r.code === 200 && await wann(t2) === tag(3) + ' 10:30', r);
r = await schiebe(t2, { datum: tag(3), uhrzeit: '10:30', ort: 'R2' });
pruefe('A9 nur den Ort aendern fragt nicht nach', r.code === 200 && (await eins('SELECT ort FROM talking_slots WHERE id=$1', [t2])).ort === 'R2', r);
r = await schiebe(t2, { datum: tag(7), uhrzeit: '10:30' });
pruefe('A10 freie Zeit: ohne Rueckfrage', r.code === 200 && await wann(t2) === tag(7) + ' 10:30', r);
const t3 = await slot('talk', tag(9), '10:00');
r = await srv.rufe('post', '/api/admin/talking-slots/:id/einteilen', { session: A, params: { id: String(t3) }, body: { userId: P.dan, thema: 'X' } });
const s3 = r.body.sessionId;
await db.query(`INSERT INTO talking_invitations (session_id, listener_id) VALUES ($1,$2)`, [s3, P.eva]);
const t4 = await slot('talk', tag(9), '10:20');
await db.query(`INSERT INTO talking_sessions (slot_id, presenter_id, thema) VALUES ($1,$2,'Y')`, [t4, P.eva]);
r = await srv.rufe('post', '/api/admin/talking-sessions/:id/presenter', { session: A, params: { id: String(s3) }, body: { userId: P.eva } });
pruefe('A11 buchende Person tauschen: eine nur Eingeladene, die selbst belegt ist, faellt auf', r.code === 409, r);

// ── B) Absage und neue Einladung ──────────────────────────────────────────────
const einl = async (sess, wer) => eins('SELECT id, status, rolle, attended_status AS a FROM talking_invitations WHERE session_id=$1 AND listener_id=$2', [sess, P[wer]]);
const st1 = (await eins('SELECT id FROM talking_sessions WHERE slot_id=$1', [t1])).id;
const antworte = async (wer, sess, accept) => srv.rufe('post', '/api/talking-invitations/:id/respond', { session: S(wer), params: { id: String((await einl(sess, wer)).id) }, body: { accept } });
r = await antworte('cleo', st1, false);
pruefe('B1 cleo sagt ab', r.code === 200 && (await einl(st1, 'cleo')).status === 'abgelehnt', r);
r = await lade('ada', st1, { inviteeIds: [P.cleo] });
pruefe('B2 neu eingeladen: wieder "eingeladen" (vorher blieb es still bei der Absage)', r.code === 200 && (await einl(st1, 'cleo')).status === 'eingeladen', await einl(st1, 'cleo'));
r = await antworte('cleo', st1, true);
r = await lade('ada', st1, { inviteeIds: [P.cleo] });
pruefe('B3 eine Zusage bleibt eine Zusage', r.code === 200 && (await einl(st1, 'cleo')).status === 'angenommen', r);
await db.query(`UPDATE talking_invitations SET status='abgelehnt', attended_status='nicht_erledigt' WHERE id=$1`, [(await einl(st1, 'cleo')).id]);
await lade('ada', st1, { inviteeIds: [P.cleo] });
pruefe('B4 haengt schon eine Bewertung daran, bleibt die Zeile', (await einl(st1, 'cleo')).status === 'abgelehnt');
const alt = await slot('talk', tag(-2), '10:00');
const sAlt = (await eins(`INSERT INTO talking_sessions (slot_id, presenter_id, thema) VALUES ($1,$2,'T') RETURNING id`, [alt, P.ada])).id;
await db.query('INSERT INTO talking_invitations (session_id, listener_id) VALUES ($1,$2)', [sAlt, P.dan]);
r = await antworte('dan', sAlt, true);
pruefe('B5 nach dem Termin sagt man nicht mehr zu oder ab', r.code === 409 && (await einl(sAlt, 'dan')).status === 'eingeladen', r);

// ── C) Halbjahr ───────────────────────────────────────────────────────────────
// Planen geht 8 Wochen voraus; gepruft wird je Termin gegen sein Datum - und ein Wechsel im Halbjahr
// mit der Frist weit in der Zukunft (Uhr im Server gestellt: 5. Januar 2027).
const EchtesDate = Date;
const stelle = isoZeit => { const fix = new EchtesDate(isoZeit).getTime(); globalThis.Date = class extends EchtesDate { constructor(...a) { if (a.length) super(...a); else super(fix); } static now() { return fix; } }; };
stelle('2027-01-05T09:00:00');
r = await srv.rufe('post', '/api/admin/talking-slots', { session: A, body: { typ: 'talk', uhrzeit: '08:00', dauer: 15, halbjahr: '2627_1', subjectId: F.mathe,
  recurring: { weekday: 1, von: '2027-01-18', bis: '2027-02-15' } } });
globalThis.Date = EchtesDate;
const reihe = (await db.query(`SELECT to_char(datum,'YYYY-MM-DD') || ' ' || halbjahr AS x FROM talking_slots WHERE id = ANY($1::int[]) ORDER BY datum`, [r.body.ids || []])).rows.map(x => x.x);
pruefe('C1 Reihe ueber den 1. Februar: jeder Talk im Halbjahr seines Datums',
  reihe.join() === '2027-01-18 2627_1,2027-01-25 2627_1,2027-02-01 2627_2,2027-02-08 2627_2,2027-02-15 2627_2', { r, reihe });
r = await srv.rufe('post', '/api/admin/talking-slots', { session: A, body: { typ: 'talk', datum: tag(8), uhrzeit: '07:00', dauer: 15, subjectId: F.mathe } });
pruefe('C2 ohne Angabe eines Halbjahrs geht es auch', r.code === 200 && (await eins('SELECT halbjahr AS h FROM talking_slots WHERE id=$1', [r.body.ids[0]])).h === halbjahrForDate(tag(8)), r);
r = await srv.rufe('post', '/api/admin/talking-slots', { session: A, body: { typ: 'input', datum: tag(8), uhrzeit: '07:30', dauer: 15, subjectId: F.mathe } });
pruefe('C3 Fachbuero speichert keins (gelesen wird das Datum)', r.code === 200 && (await eins('SELECT halbjahr AS h FROM talking_slots WHERE id=$1', [r.body.ids[0]])).h === '', r);
const hjVon = async id => (await eins('SELECT halbjahr AS h FROM talking_slots WHERE id=$1', [id])).h;
const t5 = await slot('talk', tag(4), '15:00', { hj: '2021_2' });
await schiebe(t5, { datum: tag(4), uhrzeit: '15:00', ort: 'R9', halbjahr: '9999_9' });
pruefe('C4 nur der Ort: das gespeicherte Halbjahr bleibt', await hjVon(t5) === '2021_2', await hjVon(t5));
await schiebe(t5, { datum: tag(10), uhrzeit: '15:00', halbjahr: '9999_9' });
pruefe('C5 anderes Datum: Halbjahr aus dem Datum, nicht aus der Anfrage', await hjVon(t5) === halbjahrForDate(tag(10)), await hjVon(t5));
const falsch = await slot('talk', tag(20), '08:00', { hj: '2021_1' }), spaeter = await slot('talk', tag(20), '08:15', { hj: '9899_1' });
const vorbei = await slot('talk', tag(-20), '08:00', { hj: '2021_1' });
const srv2 = await ladeServer(lies('server.js'), db);
pruefe('C6 Neustart: kommender Talk mit dem Halbjahr von frueher wird berichtigt', await hjVon(falsch) === halbjahrForDate(tag(20)), await hjVon(falsch));
pruefe('C7 ... vergangene und bewusst spaeter gezaehlte bleiben', await hjVon(vorbei) === '2021_1' && await hjVon(spaeter) === '9899_1');

// ── D) eine Verbindung je Transaktion ─────────────────────────────────────────
// Solange ein Client ausgeliehen ist, darf nichts ueber pool.query laufen: mit 10 Verbindungen und
// 10 gleichzeitigen Buchungen warten sonst alle auf die elfte.
const pool = srv2.pool, roh = pool.query;
let offen = 0; const verstoesse = [];
pool.query = (sql, w) => { if (offen) verstoesse.push(String(sql).trim().replace(/\s+/g, ' ').slice(0, 90)); return roh(sql, w); };
pool.connect = async () => { offen++; return { query: roh, release() { offen--; } }; };
const wege = [];
const ruf = async (name, m, pfad, o) => { const n = verstoesse.length; const x = await srv2.rufe(m, pfad, o); wege.push(`${name} ${x.code}`); if (verstoesse.length > n) verstoesse[n] = name + ': ' + verstoesse[n]; return x; };
const d1 = await slot('talk', tag(12), '08:00'), d2 = await slot('input', tag(12), '09:00'), d3 = await slot('talk', tag(12), '10:00'), d4 = await slot('talk', tag(12), '11:00');
r = await ruf('buchen', 'post', '/api/talking-sessions', { session: S('ada'), body: { slotId: d1, thema: 'T', inviteeIds: [P.ben, P.cleo] } });
const sd1 = r.body.sessionId;
await ruf('buchen FaBü', 'post', '/api/talking-sessions', { session: S('ada'), body: { slotId: d2, thema: 'T', inviteeIds: [P.ben] } });
await ruf('einteilen', 'post', '/api/admin/talking-slots/:id/einteilen', { session: A, params: { id: String(d3) }, body: { userId: P.dan, thema: 'T' } });
await ruf('tauschen', 'post', '/api/admin/talking-sessions/:id/presenter', { session: A, params: { id: String(sd1) }, body: { userId: P.eva } });
await ruf('herausnehmen', 'delete', '/api/admin/talking-invitations/:id', { session: A, params: { id: String((await einl(sd1, 'ben')).id) }, body: {} });
await ruf('stornieren', 'delete', '/api/admin/talking-sessions/:id', { session: A, params: { id: String(sd1) }, body: {} });
await ruf('Termin löschen', 'delete', '/api/admin/talking-slots/:id', { session: A, params: { id: String(d4) }, body: {}, query: {} });
pruefe('D1 die Wege laufen alle durch (200)', wege.every(w => w.endsWith(' 200')) && wege.length === 7, wege);
pruefe('D2 keiner holt neben der offenen Transaktion eine zweite Verbindung', !verstoesse.length, verstoesse);
pool.connect = async () => { throw new Error('timeout exceeded when trying to connect'); };
const altFehler = console.error; const log = []; console.error = (...a) => log.push(a.join(' '));
r = await srv2.rufe('post', '/api/talking-sessions', { session: S('ada'), body: { slotId: d4, thema: 'T' } });
console.error = altFehler;
pruefe('D3 keine Verbindung frei: Antwort mit Fehler statt endlos warten oder Absturz, steht im Log', r.code === 500 && /überlastet/.test(r.body.error) && log.length === 1, { r, log });
pruefe('D4 db.js wartet hoechstens begrenzt auf eine Verbindung', /connectionTimeoutMillis: \d{4,5}\b/.test(lies('server/db.js')));

console.log('\n' + ok + ' Pruefungen bestanden.');
process.exit(0);
