// "Bitte neu buchen" (Wunsch einer Kollegin, 2026-11-25) - Server und Seite ZUSAMMEN (pglite):
//  - Stornieren eines Talks, "Termin loeschen" mit Buchung und 🤒 (buchende Person mit Nachfolge,
//    einzelne Beteiligte) legen fuer die angehakten Beteiligten eine Aufforderung an - nur Talks,
//    nur wer in der Buchung steht (ohne Absagen), alles in einer Transaktion,
//  - erledigt ist sie (beim Lesen berechnet), sobald die Person im Fach wieder in einem Talk dabei
//    ist, in dem sie vorher nicht war: buchen, zusagen; offene Einladungen, Zuhoeren bei Rolle
//    Vortrag, andere Faecher und ausgefallene Talks zaehlen nicht; wird die neue Buchung wieder
//    geloest, ist die Aufforderung wieder offen; mit dem Halbjahr laeuft sie ab,
//  - Seite: Fenster mit je einem Haken (Vortragende, die dabei sind, vorgehakt), Fachbueros wie
//    bisher, Liste "📅 Sollen neu buchen" im Talks-Reiter, bei Schueler:innen Hinweis oben in
//    Meine Woche und einmal ein Fenster.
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
const alle = async (sql, p) => (await db.query(sql, p || [])).rows;
const F = {};
for (const r of (await db.query(`SELECT id, key FROM subjects`)).rows) F[r.key] = r.id;
const neu = async (name, rolle = 'student', klasse = 'M3M4') => (await eins(
  `INSERT INTO users (username, password_hash, klasse, role, created_at, default_subject_id) VALUES ($1,'x',$2,$3, NOW() - INTERVAL '2 years', $4) RETURNING id`,
  [name, klasse, rolle, rolle === 'admin' ? F.mathe : null])).id;
const LB = await neu('lb', 'admin'), LB2 = await neu('lb_zwei', 'admin');
const LBF = await neu('lb_fremd', 'admin', 'M7M8');
const P = {};
for (const n of ['ada', 'bo', 'cleo', 'dan', 'eva', 'fin', 'gus', 'hal']) P[n] = await neu(n);
const FREMD = await neu('fremd', 'student', 'M7M8');
const A = (uid = LB) => ({ userId: uid, role: 'admin', klasse: uid === LBF ? 'M7M8' : 'M3M4' });
const S = n => ({ userId: P[n], role: 'student', klasse: 'M3M4' });

const seite = ladeSeite();
const T = seite.lauf(`(() => { const m = lwMonday(); m.setDate(m.getDate() + 7);
  return [0, 1, 2, 3, 4].map(i => { const d = new Date(m); d.setDate(m.getDate() + i); return lwDateStr(d); }); })()`);
const [MO, DI, MI, DO, FR] = T;
const gestern = (() => { const d = new Date(); d.setDate(d.getDate() - 1); return seite.lauf(`lwDateStr(__werte.d)`, { d }); })();
const hj = (() => { const h = new Date(), m = h.getMonth() + 1, y = h.getFullYear(), s = m >= 8 ? y : y - 1;
  return String(s).slice(-2) + String(s + 1).slice(-2) + '_' + (m >= 8 || m === 1 ? 1 : 2); })();
const slot = async (datum, uhr, { typ = 'talk', admin = LB, fach = F.mathe } = {}) => (await eins(
  `INSERT INTO talking_slots (klasse, datum, uhrzeit, ort, halbjahr, admin_id, typ, dauer, subject_id, thema)
   VALUES ('M3M4',$1,$2,'R1',$3,$4,$5,45,$6,'') RETURNING id`, [datum, uhr, typ === 'talk' ? hj : '', admin, typ, fach])).id;
const buche = async (slotId, presenter, thema = 'X') => (await eins(
  `INSERT INTO talking_sessions (slot_id, presenter_id, thema) VALUES ($1,$2,$3) RETURNING id`, [slotId, presenter, thema])).id;
const einl = async (sess, uid, { rolle = 'zuhoeren', status = 'angenommen' } = {}) => (await eins(
  `INSERT INTO talking_invitations (session_id, listener_id, status, rolle) VALUES ($1,$2,$3,$4) RETURNING id`, [sess, uid, status, rolle])).id;
const talk = async (datum, uhr, presenter, thema, opt) => { const s = await slot(datum, uhr, opt); return { slot: s, sess: await buche(s, presenter, thema) }; };

const storno = (sess, nachbuchen, wer = A()) => srv.rufe('delete', '/api/admin/talking-sessions/:id', { session: wer, params: { id: sess }, body: { nachbuchen } });
const zeilen = async () => alle(`SELECT n.user_id AS uid, u.username AS name, n.rolle, n.anlass, n.thema, to_char(n.datum,'YYYY-MM-DD') AS datum,
  n.uhrzeit, n.halbjahr, n.admin_id AS admin, n.schon_dabei AS dabei, n.subject_id AS fach, n.id
  FROM talk_nachbuchen n JOIN users u ON u.id = n.user_id ORDER BY n.id`);
const offenAdmin = async (fach = 'mathe', wer = A()) => (await srv.rufe('get', '/api/admin/nachbuchen', { session: wer, query: { subject: fach } })).body;
const namen = l => l.map(a => a.username).join(',');
const offenFuer = async n => (await srv.rufe('get', '/api/calendar', { session: S(n) })).body.nachbuchen;
const bucht = (n, slotId, thema, inviteeIds) => srv.rufe('post', '/api/talking-sessions', { session: S(n), body: { slotId, thema, inviteeIds } });

// ── N) Stornieren mit Aufforderung ───────────────────────────────────────────
const X = await talk(DI, '08:45', P.bo, 'Schon vorher');         // bo traegt hier schon vor
const TA = await talk(MO, '08:45', P.ada, 'Kreise');
await einl(TA.sess, P.bo, { rolle: 'vortrag' });                  // traegt zugesagt mit vor
await einl(TA.sess, P.gus, { rolle: 'vortrag', status: 'eingeladen' });
await einl(TA.sess, P.cleo);                                      // hoert zugesagt zu
await einl(TA.sess, P.dan, { status: 'abgelehnt' });
let r = await storno(TA.sess, [P.ada, P.bo, P.gus, P.cleo, P.dan, P.eva, FREMD, 'x']);
let z = await zeilen();
pruefe('N1 storniert: Aufforderung fuer ada, bo, gus (vortrag) und cleo (zuhoeren) - nicht fuer Absage, Fremde, Unbeteiligte',
  r.code === 200 && r.body.nachbuchen === 4 && !(await eins(`SELECT 1 FROM talking_sessions WHERE id=$1`, [TA.sess]))
  && z.map(x => x.name + ':' + x.rolle).join(',') === 'ada:vortrag,bo:vortrag,gus:vortrag,cleo:zuhoeren', [r, z]);
const ada1 = z[0];
pruefe('N2 die Zeile beschreibt den weggefallenen Talk', ada1.anlass === 'storniert' && ada1.thema === 'Kreise' && ada1.datum === MO
  && ada1.uhrzeit === '08:45' && ada1.halbjahr === hj && ada1.admin === LB && ada1.fach === F.mathe && ada1.dabei.length === 0, ada1);
pruefe('N3 bo war schon in einem anderen Talk dabei - das zaehlt nicht als neu gebucht (schon_dabei)',
  JSON.stringify(z[1].dabei) === JSON.stringify([X.sess]), z[1]);
pruefe('N4 Talks-Reiter: alle vier offen (Mathe), Deutsch leer', namen(await offenAdmin()) === 'ada,bo,gus,cleo'
  && (await offenAdmin('deutsch')).length === 0, await offenAdmin());
let o = await offenFuer('ada');
pruefe('N5 ada sieht im Kalender nur ihre eigene, noch ungesehen', o.length === 1 && o[0].userId === P.ada && o[0].gesehen === false
  && o[0].rolle === 'vortrag' && o[0].anlass === 'storniert', o);
pruefe('N6 eine andere Lerngruppe sieht nichts', (await srv.rufe('get', '/api/calendar', { session: { userId: FREMD, role: 'student', klasse: 'M7M8' } })).body.nachbuchen.length === 0
  && (await offenAdmin('mathe', A(LBF))).length === 0);

// Erledigt durch neue Buchung - im selben Fach.
const deutschSlot = await slot(MI, '08:45', { fach: F.deutsch });
r = await bucht('ada', deutschSlot, 'Gedicht', [P.eva, P.fin]);
pruefe('N7 ada bucht einen Deutsch-Talk: Mathe bleibt offen', r.code === 200 && (await offenFuer('ada')).length === 1, r);
const B = await slot(MI, '10:45');
r = await bucht('ada', B, 'Neu', [P.eva, P.fin]);
pruefe('N8 ada bucht einen Mathe-Talk: erledigt (Kalender und Talks-Reiter)', r.code === 200 && (await offenFuer('ada')).length === 0
  && namen(await offenAdmin()) === 'bo,gus,cleo', [r, await offenAdmin()]);
const Bsess = (await eins(`SELECT id FROM talking_sessions WHERE slot_id=$1`, [B])).id;
pruefe('N9 eva und fin sind nur eingeladen - fuer sie entsteht nichts', (await offenFuer('eva')).length === 0);

// bo (Rolle Vortrag): Zuhoeren zaehlt nicht, offene Einladung nicht, Zusagen schon.
await einl(Bsess, P.bo);
pruefe('N10 bo hoert bei ada zugesagt zu - bei Rolle Vortrag nicht erledigt', namen(await offenAdmin()).includes('bo'));
const D = await talk(DO, '08:45', P.dan, 'Mit bo');
const boD = await einl(D.sess, P.bo, { rolle: 'vortrag', status: 'eingeladen' });
pruefe('N11 bo ist zum Mitvortragen eingeladen (offen) - noch nicht erledigt', namen(await offenAdmin()).includes('bo'));
r = await srv.rufe('post', '/api/talking-invitations/:id/respond', { session: S('bo'), params: { id: boD }, body: { accept: true } });
pruefe('N12 bo sagt zu: erledigt', r.code === 200 && !namen(await offenAdmin()).includes('bo'), [r, await offenAdmin()]);
// cleo (Rolle Zuhoeren): eine Zusage zum Zuhoeren reicht.
const cleoD = await einl(D.sess, P.cleo, { status: 'eingeladen' });
pruefe('N13 cleo ist eingeladen - offen', namen(await offenAdmin()).includes('cleo'));
r = await srv.rufe('post', '/api/talking-invitations/:id/respond', { session: S('cleo'), params: { id: cleoD }, body: { accept: true } });
pruefe('N14 cleo sagt zu: erledigt', r.code === 200 && namen(await offenAdmin()) === 'gus', await offenAdmin());

// Wieder offen: die neue Buchung wird storniert (ohne Aufforderung) oder faellt aus.
r = await storno(Bsess, []);
pruefe('N15 adas neuer Talk wird storniert (ohne Haken): ihre Aufforderung ist wieder offen, sonst entsteht nichts',
  r.code === 200 && r.body.nachbuchen === 0 && namen(await offenAdmin()) === 'ada,gus' && (await zeilen()).length === 4, await offenAdmin());
const E = await slot(FR, '08:45');
r = await bucht('ada', E, 'Nochmal', [P.eva, P.fin]);
const Esess = (await eins(`SELECT id FROM talking_sessions WHERE slot_id=$1`, [E])).id;
pruefe('N16 ada bucht wieder: erledigt', r.code === 200 && namen(await offenAdmin()) === 'gus');
await srv.rufe('post', '/api/admin/talking-slots/:id/ausfall', { session: A(), params: { id: E }, body: { ausfall: true } });
pruefe('N17 der neue Talk faellt aus (Lernbegleitung krank): wieder offen', namen(await offenAdmin()) === 'ada,gus');
await srv.rufe('post', '/api/admin/talking-slots/:id/ausfall', { session: A(), params: { id: E }, body: { ausfall: false } });
pruefe('N18 ... findet doch statt: erledigt', namen(await offenAdmin()) === 'gus');
r = await storno(Esess, [P.ada]);
z = (await zeilen()).filter(x => x.uid === P.ada);
pruefe('N19 neue Aufforderung ersetzt die alte (eine Zeile je Person, Fach und Rolle)', r.body.nachbuchen === 1 && z.length === 1
  && z[0].thema === 'Nochmal' && z[0].datum === FR, z);
await db.query(`UPDATE talk_nachbuchen SET halbjahr='2021_1' WHERE user_id=$1`, [P.ada]);
pruefe('N20 aus einem vergangenen Halbjahr: abgelaufen', namen(await offenAdmin()) === 'gus' && (await offenFuer('ada')).length === 0);
await db.query(`UPDATE talk_nachbuchen SET halbjahr=$2 WHERE user_id=$1`, [P.ada, hj]);
await db.query(`UPDATE users SET aktiv=false WHERE id=$1`, [P.gus]);
pruefe('N21 passiv gesetzte Schueler:innen stehen nicht in der Liste', namen(await offenAdmin()) === 'ada');
await db.query(`UPDATE users SET aktiv=true WHERE id=$1`, [P.gus]);

// Nur Talks, nur mit Recht am Termin.
const FB = await talk(MO, '10:45', P.hal, 'FaBü', { typ: 'input' });
const vorher = (await zeilen()).length;
r = await storno(FB.sess, [P.hal]);
pruefe('N22 Fachbuero stornieren: keine Aufforderung', r.code === 200 && r.body.nachbuchen === 0 && (await zeilen()).length === vorher, r);
const G = await talk(MO, '11:30', P.hal, 'Fremd');
r = await storno(G.sess, [P.hal], A(LB2));
pruefe('N23 fremder Termin (lb_zwei ist kein Super-Admin): 403 - nichts storniert, nichts angelegt',
  r.code === 403 && !!(await eins(`SELECT 1 FROM talking_sessions WHERE id=$1`, [G.sess])) && (await zeilen()).length === vorher, r);
r = await storno(G.sess, [P.hal], A(LBF));
pruefe('N24 andere Lerngruppe: nicht gefunden', r.code === 404 && (await zeilen()).length === vorher, r);

// Termin loeschen (mit Buchung).
const H = await talk(gestern, '12:30', P.hal, 'Weg');
r =await srv.rufe('delete', '/api/admin/talking-slots/:id', { session: A(), params: { id: H.slot }, query: { mitBuchung: '1' }, body: { nachbuchen: [P.hal] } });
z = (await zeilen()).filter(x => x.uid === P.hal);
pruefe('N25 "Termin loeschen" mit Buchung: Aufforderung fuer hal (storniert)', r.code === 200 && r.body.nachbuchen === 1
  && z.length === 1 && z[0].anlass === 'storniert' && z[0].thema === 'Weg' && !(await eins(`SELECT 1 FROM talking_slots WHERE id=$1`, [H.slot])), [r, z]);
const Hb = await talk(gestern, '13:15', P.fin, 'Bewertet');
await db.query(`UPDATE talking_sessions SET presented_status='erledigt', pokale=2 WHERE id=$1`, [Hb.sess]);
r = await srv.rufe('delete', '/api/admin/talking-slots/:id', { session: A(), params: { id: Hb.slot }, query: { mitBuchung: '1' }, body: { nachbuchen: [P.fin] } });
pruefe('N26 ... schon bewertet: 409, keine Aufforderung', r.code === 409 && !(await zeilen()).some(x => x.uid === P.fin), r);

// 🤒 buchende Person (mit Nachfolge) und einzelne Beteiligte.
const I = await talk(gestern, '08:45', P.dan, 'Krank');
await einl(I.sess, P.eva, { rolle: 'vortrag' });
const kCleo = await einl(I.sess, P.cleo), kBo = await einl(I.sess, P.bo, { rolle: 'vortrag' });
r = await srv.rufe('post', '/api/admin/talking-sessions/:id/entschuldigt', { session: A(LB2), params: { id: I.sess }, body: { nachbuchen: true } });
z = (await zeilen()).filter(x => x.uid === P.dan);
pruefe('N27 🤒 dan (bucht) mit Haken: eva uebernimmt, dan soll neu buchen (entschuldigt, vortrag)', r.code === 200 && r.body.neuId === P.eva
  && z.length === 1 && z[0].anlass === 'entschuldigt' && z[0].rolle === 'vortrag' && z[0].thema === 'Krank' && z[0].admin === LB2, [r, z]);
const J = await talk(gestern, '09:30', P.fin, 'Ohne');
await einl(J.sess, P.gus, { rolle: 'vortrag' });
r = await srv.rufe('post', '/api/admin/talking-sessions/:id/entschuldigt', { session: A(), params: { id: J.sess }, body: {} });
pruefe('N28 🤒 ohne Haken: keine Aufforderung', r.code === 200 && !(await zeilen()).some(x => x.uid === P.fin), r);
const austragen = (id, body) => srv.rufe('delete', '/api/admin/talking-invitations/:id', { session: A(), params: { id }, body });
const zahlCleo = (await zeilen()).filter(x => x.uid === P.cleo).length;
r = await austragen(kCleo, { nachbuchen: true });
z = (await zeilen()).filter(x => x.uid === P.cleo);
pruefe('N29 🤒 cleo (hoert zu) mit Haken: ausgetragen, soll zum Zuhoeren neu buchen (ersetzt ihre alte)',
  r.code === 200 && zahlCleo === 1 && z.length === 1 && z[0].rolle === 'zuhoeren' && z[0].anlass === 'entschuldigt' && z[0].thema === 'Krank'
  && !(await eins(`SELECT 1 FROM talking_invitations WHERE id=$1`, [kCleo])), [r, z]);
pruefe('N30 der Talk, aus dem cleo kam, zaehlt nie als "schon dabei"', z[0].dabei.includes(D.sess) && !z[0].dabei.includes(I.sess), z[0]);
// Spur = welche Aufforderungen jemand hat (id + Thema): eine ersetzte haette dieselbe Anzahl.
const spur = async uid => (await zeilen()).filter(x => x.uid === uid).map(x => x.id + ':' + x.thema).join();
const boVor = await spur(P.bo);
r = await austragen(kBo, {});
pruefe('N31 🤒 bo ohne Haken: ausgetragen, keine Aufforderung', r.code === 200 && boVor !== '' && (await spur(P.bo)) === boVor, [r, boVor, await spur(P.bo)]);
const fbI = await talk(MI, '12:30', P.hal, 'FaBü2', { typ: 'input' });
const fbE = await einl(fbI.sess, P.gus);
const gusVor = await spur(P.gus);
r = await austragen(fbE, { nachbuchen: true });
pruefe('N32 beim Fachbuero gibt es keine Aufforderung', r.code === 200 && gusVor !== '' && (await spur(P.gus)) === gusVor, r);
pruefe('N33 cleo ist offen', namen(await offenAdmin()).includes('cleo'));
await einl(I.sess, P.cleo);
pruefe('N34 ... und wieder eingetragen (im selben Talk): erledigt', !namen(await offenAdmin()).includes('cleo'), await offenAdmin());

// Gesehen und zuruecknehmen.
const adaZ = (await zeilen()).find(x => x.uid === P.ada);
await srv.rufe('post', '/api/nachbuchen/:id/gesehen', { session: S('bo'), params: { id: adaZ.id } });
pruefe('N35 fremde Aufforderung als gesehen markieren: wirkt nicht', (await offenFuer('ada'))[0].gesehen === false);
await srv.rufe('post', '/api/nachbuchen/:id/gesehen', { session: S('ada'), params: { id: adaZ.id } });
const gesehenAm = (await eins(`SELECT gesehen_am FROM talk_nachbuchen WHERE id=$1`, [adaZ.id])).gesehen_am;
await db.query(`UPDATE talk_nachbuchen SET gesehen_am = '2020-01-01 10:00:00+00' WHERE id=$1`, [adaZ.id]);
await srv.rufe('post', '/api/nachbuchen/:id/gesehen', { session: S('ada'), params: { id: adaZ.id } });
pruefe('N36 eigene: gesehen (und bleibt beim ersten Mal)', (await offenFuer('ada'))[0].gesehen === true && gesehenAm
  && (await eins(`SELECT to_char(gesehen_am AT TIME ZONE 'UTC','YYYY-MM-DD HH24:MI') AS t FROM talk_nachbuchen WHERE id=$1`, [adaZ.id])).t === '2020-01-01 10:00');
r = await srv.rufe('delete', '/api/admin/nachbuchen/:id', { session: A(LBF), params: { id: adaZ.id } });
pruefe('N37 zuruecknehmen aus einer anderen Lerngruppe: nicht gefunden', r.code === 404 && namen(await offenAdmin()).includes('ada'), r);
r = await srv.rufe('delete', '/api/admin/nachbuchen/:id', { session: A(LB2), params: { id: adaZ.id } });
pruefe('N38 jede Lernbegleitung des Tandems nimmt zurueck', r.code === 200 && !namen(await offenAdmin()).includes('ada'), r);

// ── R) Transaktion: scheitert die Aufforderung, bleibt die Buchung ───────────
{
  const L = await talk(DI, '12:30', P.hal, 'Bleibt');
  await db.query(`ALTER TABLE talk_nachbuchen RENAME TO talk_nachbuchen_weg`);
  const a = await storno(L.sess, [P.hal]);
  const b = await storno(L.sess, []);                                  // ohne Haken geht es weiter
  await db.query(`ALTER TABLE talk_nachbuchen_weg RENAME TO talk_nachbuchen`);
  pruefe('R1 Aufforderung scheitert: 500 und die Buchung ist noch da (ohne Haken laesst sie sich stornieren)',
    a.code === 500 && b.code === 200 && !(await eins(`SELECT 1 FROM talking_sessions WHERE id=$1`, [L.sess])), [a, b]);
  const M = await talk(DI, '13:15', P.hal, 'Bleibt2');
  const kHal = await einl(M.sess, P.gus);
  await db.query(`ALTER TABLE talk_nachbuchen RENAME TO talk_nachbuchen_weg`);
  const c = await austragen(kHal, { nachbuchen: true });
  const d = await srv.rufe('post', '/api/admin/talking-sessions/:id/entschuldigt', { session: A(), params: { id: M.sess }, body: { nachbuchen: true } });
  await db.query(`ALTER TABLE talk_nachbuchen_weg RENAME TO talk_nachbuchen`);
  pruefe('R2 ... beim 🤒 ebenso: gus bleibt eingetragen', c.code === 500 && !!(await eins(`SELECT 1 FROM talking_invitations WHERE id=$1`, [kHal])), c);
  pruefe('R3 ... und hal bucht weiter', d.code >= 400 && (await eins(`SELECT presenter_id AS p FROM talking_sessions WHERE id=$1`, [M.sess])).p === P.hal, d);
}

// ── S) Seite: Lernbegleitung ─────────────────────────────────────────────────
await db.query(`DELETE FROM talk_nachbuchen`);
await db.query(`DELETE FROM talking_slots`);
const W = await talk(DO, '10:45', P.ada, 'Brüche');
await einl(W.sess, P.bo, { rolle: 'vortrag' });
await einl(W.sess, P.gus, { rolle: 'vortrag', status: 'eingeladen' });
await einl(W.sess, P.cleo);
await einl(W.sess, P.dan, { status: 'abgelehnt' });
await einl(W.sess, P.eva, { status: 'eingeladen' });
const WF = await talk(DO, '12:30', P.hal, 'FaBü', { typ: 'input' });
const W2 = await talk(FR, '10:45', P.fin, 'Zwei');
await einl(W2.sess, P.hal);

let wer = { userId: LB, username: 'lb', role: 'admin', klasse: 'M3M4', superAdmin: false, defaultSubjectId: F.mathe };
let offen = 0;
const serverFetch = srv.fetchFuer(() => ({ userId: wer.userId, role: wer.role, klasse: wer.klasse }));
seite.kontext.fetch = async (...a) => { offen++; try { return await serverFetch(...a); } finally { offen--; } };
const meldungen = [], fragen = [];
let antwort = true;
seite.kontext.alert = t2 => meldungen.push(String(t2));
seite.kontext.confirm = t2 => { fragen.push(String(t2)); return antwort; };
const ruhe = async () => { do { await new Promise(r2 => setTimeout(r2, 5)); } while (offen > 0); await new Promise(r2 => setTimeout(r2, 5)); };
const lauf = (code, werte) => seite.lauf(code, werte);
const html = id => seite.element(id).innerHTML;
seite.kontext.__geoeffnet = [];
lauf(`var __openModalEcht = openModal; openModal = function (id) { __geoeffnet.push(id); return __openModalEcht(id); };`);
const geoeffnet = () => seite.kontext.__geoeffnet;
await lauf(`me = __werte.me; activeSubject = 'mathe'; loadSubjectsMeta()`, { me: wer }); await ruhe();
await lauf(`_awWoche = 1; loadCalendar()`); await ruhe();
const tagDO = lauf(`lwFmtDay(__werte.d)`, { d: DO });

await lauf(`calCancelSession(${W.sess})`); await ruhe();
const haken = n => seite.element('storno-p-' + P[n]);
let leute = html('storno-personen');
pruefe('S1 Stornieren eines Talks oeffnet das Fenster: Talk, Folgen', geoeffnet().at(-1) === 'modal-storno' && fragen.length === 0
  && seite.element('storno-kopf').textContent === 'Buchung stornieren' && seite.element('storno-nb').style.display === ''
  && seite.element('storno-info').textContent === `Mathe-Talk „Brüche“ am ${tagDO} 10:45 – Buchung und Einladungen sind danach weg, der Termin wird wieder frei.`
  && seite.element('storno-ok').textContent === 'Stornieren', seite.element('storno-info').textContent);
pruefe('S2 je Person ein Haken: Vortragende, die dabei sind, vorgehakt - Absage fehlt',
  haken('ada').checked && haken('bo').checked && !haken('gus').checked && !haken('cleo').checked && !haken('eva').checked
  && !haken('dan') && /ada <span class="nb-klein">· trägt vor<\/span>/.test(leute) && /gus <span class="nb-klein">· trägt vor, noch nicht zugesagt/.test(leute)
  && /cleo <span class="nb-klein">· hört zu<\/span>/.test(leute) && /eva <span class="nb-klein">· hört zu, noch nicht zugesagt/.test(leute), leute);
haken('bo').checked = false;
haken('cleo').checked = true;
await lauf('stornoAusfuehren()'); await ruhe();
z = await zeilen();
pruefe('S3 gespeichert: genau die Angehakten (ada, cleo), Buchung weg, Kalender neu geladen',
  z.map(x => x.name + ':' + x.rolle).join(',') === 'ada:vortrag,cleo:zuhoeren' && z[0].thema === 'Brüche'
  && !(await eins(`SELECT 1 FROM talking_sessions WHERE id=$1`, [W.sess])) && lauf('_storno') === null
  && !lauf(`calData.slots.find(s => s.id === ${W.slot}).booked`), z);

await lauf(`calCancelSession(${WF.sess})`); await ruhe();
pruefe('S4 Fachbuero: wie bisher die kurze Rueckfrage, kein Fenster', fragen.at(-1) === 'Buchung wirklich stornieren? Der Termin wird wieder frei.'
  && lauf('_storno') === null && !(await eins(`SELECT 1 FROM talking_sessions WHERE id=$1`, [WF.sess])) && (await zeilen()).length === 2, fragen);

wer = { ...wer, userId: LB2, username: 'lb_zwei' };
await lauf(`me = __werte.me; loadCalendar()`, { me: wer }); await ruhe();
await lauf(`calCancelSession(${W2.sess})`); await ruhe();
await lauf('stornoAusfuehren()'); await ruhe();
pruefe('S5 darf nicht (fremder Termin): Meldung im Fenster, es bleibt offen, nichts passiert',
  seite.element('storno-error').style.display === 'block' && seite.element('storno-error').textContent.includes('nur Super-Admins')
  && lauf('_storno') !== null && !!(await eins(`SELECT 1 FROM talking_sessions WHERE id=$1`, [W2.sess])) && (await zeilen()).length === 2,
  seite.element('storno-error').textContent);
lauf(`closeModal('modal-storno')`);

// Talks-Reiter: "📅 Sollen neu buchen"
wer = { ...wer, userId: LB, username: 'lb' };
await lauf(`me = __werte.me; loadTalkingAdmin()`, { me: wer }); await ruhe();
let reiter = html('talking-admin');
const zeile = n => (reiter.match(new RegExp(`<div class="nb-zeile"><span><button[^>]*>${n}</button>[\\s\\S]*?</button></div>`)) || [''])[0];
const cleoZ = (await zeilen()).find(x => x.uid === P.cleo);
pruefe('S6 Talks-Reiter: "📅 Sollen neu buchen (2)" nach "Noch zu bewerten", je Zeile Talk, Anlass, gesehen?',
  reiter.includes('📅 Sollen neu buchen (2)') && reiter.indexOf('Sollen neu buchen') > reiter.indexOf('Noch zu bewerten')
  && reiter.indexOf('Sollen neu buchen') < reiter.indexOf('📅 Termine verwalten')
  && zeile('ada').includes(`· Mathe-Talk „Brüche“ am ${tagDO} 10:45 storniert`) && zeile('ada').includes('noch nicht gesehen')
  && zeile('cleo').includes('>cleo</button> (zum Zuhören)') && zeile('cleo').includes(`onclick="nachbuchenZuruecknehmen(${cleoZ.id})"`), reiter);
antwort = false;
await lauf(`nachbuchenZuruecknehmen(${cleoZ.id})`); await ruhe();
pruefe('S7 zuruecknehmen fragt nach - Abbrechen laesst sie stehen', fragen.at(-1) === 'Aufforderung an cleo zurücknehmen?\n\nDer Hinweis bei cleo verschwindet.'
  && (await zeilen()).length === 2, fragen.at(-1));
antwort = true;
await lauf(`nachbuchenZuruecknehmen(${cleoZ.id})`); await ruhe();
reiter = html('talking-admin');
pruefe('S8 ... bestaetigt: weg, die Liste ist neu gezeichnet', (await zeilen()).length === 1 && reiter.includes('📅 Sollen neu buchen (1)')
  && !zeile('cleo'), reiter.slice(0, 400));

await lauf(`cancelTalkingSession(${W2.sess})`); await ruhe();
pruefe('S9 Stornieren im Talks-Reiter: dasselbe Fenster, fin vorgehakt, hal nicht', geoeffnet().at(-1) === 'modal-storno'
  && haken('fin').checked && !haken('hal').checked && seite.element('storno-info').textContent.startsWith('Mathe-Talk „Zwei“ am '));
await lauf('stornoAusfuehren()'); await ruhe();
reiter = html('talking-admin');
pruefe('S10 ... gespeichert: fin steht in der Liste', reiter.includes('📅 Sollen neu buchen (2)') && zeile('fin').includes('„Zwei“'), reiter.slice(0, 600));

// 🤒 unter "Noch zu bewerten". Zuhoerende kommen seit 2026-12-20 sofort heraus - ohne Fenster und
// damit ohne "Bitte neu buchen", dafuer mit ↩ Rueckgaengig; Vortragende weiter mit Fenster + Haken.
const K = await talk(gestern, '08:45', P.eva, 'Gestern');
await einl(K.sess, P.bo, { rolle: 'vortrag' });
const kGus = await einl(K.sess, P.gus);
await lauf('talkingAdminAktualisieren()'); await ruhe();
const hinweise = [];
seite.kontext.hinweisMitKnopf = (text, knopf, aktion) => { hinweise.push({ text, knopf, aktion }); };
const fensterVorher = geoeffnet().length;
await lauf(`talkZbEntschuldigt('attended', ${kGus})`); await ruhe();
pruefe('S11 🤒 gus (hoert zu): sofort heraus, ohne Fenster und ohne Aufforderung - mit ↩ Rückgängig',
  geoeffnet().length === fensterVorher && !(await eins(`SELECT 1 FROM talking_invitations WHERE id=$1`, [kGus]))
  && !(await zeilen()).some(x => x.uid === P.gus) && hinweise.length === 1 && hinweise[0].knopf === '↩ Rückgängig',
  [geoeffnet().slice(fensterVorher), hinweise]);
await hinweise[0].aktion(); await ruhe();
const gusZurueck = !!(await eins(`SELECT 1 FROM talking_invitations WHERE id=$1`, [kGus]));
// "Bitte neu buchen" zum Zuhoeren gibt es weiter ueber die Route (die Schueler-Seite unten, P5/P6).
r = await srv.rufe('delete', '/api/admin/talking-invitations/:id', { session: A(), params: { id: kGus }, body: { nachbuchen: true } });
await lauf('talkingAdminAktualisieren()'); await ruhe();
z = (await zeilen()).filter(x => x.uid === P.gus);
reiter = html('talking-admin');
pruefe('S12 ↩ holt gus zurueck; ueber die Route mit nachbuchen: raus und soll zum Zuhoeren neu buchen',
  gusZurueck && r.code === 200 && r.body.rueckgaengig === null && z.length === 1 && z[0].anlass === 'entschuldigt' && z[0].rolle === 'zuhoeren'
  && !(await eins(`SELECT 1 FROM talking_invitations WHERE id=$1`, [kGus])) && zeile('gus').includes('krank/entschuldigt'), [gusZurueck, r.body, z, zeile('gus')]);
await lauf(`talkZbEntschuldigt('presented', ${K.sess})`); await ruhe();
pruefe('S13 🤒 eva (bucht, bo uebernimmt): vorgehakt', haken('eva').checked && seite.element('storno-info').textContent.startsWith('bo übernimmt die Buchung'));
haken('eva').checked = false;
await lauf('stornoAusfuehren()'); await ruhe();
pruefe('S14 ... Haken weg: bo bucht, keine Aufforderung fuer eva', (await eins(`SELECT presenter_id AS p FROM talking_sessions WHERE id=$1`, [K.sess])).p === P.bo
  && !(await zeilen()).some(x => x.uid === P.eva));
const K2 = await talk(gestern, '09:30', P.hal, 'Allein');
await lauf('talkingAdminAktualisieren()'); await ruhe();
await lauf(`talkZbEntschuldigt('presented', ${K2.sess})`); await ruhe();
pruefe('S15 🤒 hal traegt allein vor: "Termin loeschen" mit Grund, hal vorgehakt', seite.element('storno-kopf').textContent === '🗑 Termin löschen'
  && seite.element('storno-info').textContent.startsWith('hal kommt heraus, und sonst trägt niemand vor – der Talk fällt aus. Talk am ')
  && haken('hal').checked);
await lauf('stornoAusfuehren()'); await ruhe();
pruefe('S16 ... geloescht, hal soll neu buchen', !(await eins(`SELECT 1 FROM talking_slots WHERE id=$1`, [K2.slot]))
  && (await zeilen()).some(x => x.uid === P.hal && x.thema === 'Allein'));
pruefe('S17 keine Fehlermeldung unterwegs', meldungen.length === 0, meldungen);

// ── P) Seite: Schueler:innen ─────────────────────────────────────────────────
const alsSchueler = async n => {
  wer = { userId: P[n], username: n, role: 'student', klasse: 'M3M4' };
  await lauf(`me = __werte.me; _mwWoche = 0; _mwPicked = null; loadMyWeek()`, { me: wer }); await ruhe();
  return html('home-myweek');
};
const satzAda = `Der Mathe-Talk „Brüche“ am ${tagDO} 10:45 wurde storniert. Bitte buche dir den nächstmöglichen Alternativtermin.`;
let woche = await alsSchueler('ada');
const zahlFenster = () => geoeffnet().filter(x => x === 'modal-nachbuchen').length;
pruefe('P1 ada: Hinweis oben in Meine Woche', woche.includes(`<div class="nb-hinweis" role="status">📅 ${satzAda}</div>`)
  && woche.indexOf('nb-hinweis') < woche.indexOf('mw-legend'), woche.slice(0, 1500));
pruefe('P2 ... und einmal das Fenster', zahlFenster() === 1 && html('nb-fenster-text') === `<p style="margin:0 0 8px;">${satzAda}</p>`, html('nb-fenster-text'));
woche = await alsSchueler('ada');
pruefe('P3 Woche neu geladen: kein zweites Fenster', zahlFenster() === 1 && woche.includes(satzAda));
let gescrollt = 0;
seite.element('home-myweek').scrollIntoView = () => { gescrollt++; };
await lauf('nachbuchenGesehen(true)'); await ruhe();
pruefe('P4 "Termin suchen": gesehen gespeichert, zur Woche gescrollt', gescrollt === 1
  && (await eins(`SELECT gesehen_am FROM talk_nachbuchen WHERE user_id=$1`, [P.ada])).gesehen_am);
// Ohne neuen Seitenaufruf meldet sich gus an (gleicher Rechner): sein Fenster kommt trotzdem.
woche = await alsSchueler('gus');
const satzGus = `Beim Mathe-Talk „Gestern“ am ${lauf(`lwFmtDay(__werte.d)`, { d: gestern })} 08:45 warst du krank/entschuldigt – er zählt für dich nicht. Bitte such dir den nächstmöglichen Alternativtermin zum Zuhören.`;
pruefe('P5 gus (🤒, zuhoeren): eigener Satz - und sein Fenster kommt, obwohl adas schon da war', woche.includes(satzGus) && zahlFenster() === 2
  && html('nb-fenster-text').includes(satzGus), [zahlFenster(), html('nb-fenster-text'), lauf('JSON.stringify(_nbFenster)')]);
await lauf('nachbuchenGesehen(false)'); await ruhe();
pruefe('P6 "Okay": gesehen, ohne zu scrollen', gescrollt === 1 && (await eins(`SELECT gesehen_am FROM talk_nachbuchen WHERE user_id=$1`, [P.gus])).gesehen_am);
lauf('_nbFenster = null');                                            // wie ein neuer Seitenaufruf
woche = await alsSchueler('ada');
pruefe('P7 naechstes Oeffnen: kein Fenster mehr, der Hinweis bleibt', zahlFenster() === 2 && woche.includes(satzAda));
woche = await alsSchueler('dan');
pruefe('P8 dan hat keine: kein Hinweis, kein Fenster', !woche.includes('nb-hinweis') && zahlFenster() === 2);
const neuSlot = await slot(MI, '08:45');
wer = { userId: P.ada, username: 'ada', role: 'student', klasse: 'M3M4' };
r = await bucht('ada', neuSlot, 'Ersatz', [P.eva, P.dan]);
woche = await alsSchueler('ada');
pruefe('P9 ada hat neu gebucht: Hinweis weg', r.code === 200 && !woche.includes('nb-hinweis'), r);

console.log(`\n${ok} Pruefungen ok`);
process.exit(0);
