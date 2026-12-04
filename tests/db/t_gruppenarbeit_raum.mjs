// Gruppenarbeit = nur der Raum, ohne Lernbegleitung (Nutzerwunsch 2026-12-03) - Server und Seite
// ZUSAMMEN (pglite):
//  - eine Gruppenarbeit gehoert der anlegenden Person, eine Lernbegleitung steht nirgends daran,
//  - sie zaehlt NICHT als Fachbuero-Teilnahme (Halbjahr-Uebersicht -> auch Tool, Mein Halbjahr,
//    Meine Fachbueros, Flammen/Rangliste) - belegt aber weiter die Zeit der Schueler:innen,
//  - sie faellt nicht aus, wenn die Lernbegleitung krank ist (auch nicht mit dem ganzen Tag),
//  - sie belegt nicht die Zeit der Lernbegleitung (Verschieben, Schnellanlegen),
//  - Schnellanlegen bietet den Raum auch an, wenn fuer das Fach keine Zeit mehr frei ist,
//  - Bearbeiten stellt zwischen Gruppenarbeit und normalem Fachbuero um (beide Richtungen),
//  - Wochenleiste ohne ✗/🔥/🤒, Kopfzeile zaehlt sie nicht als Teilnahme, Buchungsfenster sagt es.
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
const neu = async (name, rolle = 'student') => (await eins(
  `INSERT INTO users (username, password_hash, klasse, role, created_at, default_subject_id) VALUES ($1,'x','M3M4',$2, NOW() - INTERVAL '2 years', $3) RETURNING id`,
  [name, rolle, rolle === 'admin' ? F.mathe : null])).id;
const LB = await neu('lb', 'admin'), LB2 = await neu('lb_zwei', 'admin');
const P = {};
for (const n of ['ada', 'bo', 'cleo', 'dan', 'eva']) P[n] = await neu(n);
const A = (uid = LB) => ({ userId: uid, role: 'admin', klasse: 'M3M4' });
const S = n => ({ userId: P[n], role: 'student', klasse: 'M3M4' });

const seite = ladeSeite();
const woche = n => seite.lauf(`(() => { const m = lwMonday(); m.setDate(m.getDate() + 7 * ${n});
  return [0, 1, 2, 3, 4].map(i => { const d = new Date(m); d.setDate(m.getDate() + i); return lwDateStr(d); }); })()`);
const T = woche(1), U = woche(2), V = woche(3);
const GESTERN = seite.lauf(`(() => { const d = new Date(); d.setDate(d.getDate() - 1); return lwDateStr(d); })()`);
const hjG = seite.lauf('halbjahrForDateClient(__werte.d)', { d: GESTERN });

const anlegen = body => srv.rufe('post', '/api/admin/talking-slots', { session: A(), body: { typ: 'input', subjectId: F.mathe, ort: 'R1', ...body } });
const slot = async (datum, uhr, { ga = false, admin = LB, fach = F.mathe, typ = 'input', dauer = 45, thema = '' } = {}) => (await eins(
  `INSERT INTO talking_slots (klasse, datum, uhrzeit, ort, halbjahr, admin_id, typ, dauer, subject_id, thema, gruppenarbeit)
   VALUES ('M3M4',$1,$2,'R1',$3,$4,$5,$6,$7,$8,$9) RETURNING id`, [datum, uhr, typ === 'talk' ? '2627_1' : '', admin, typ, dauer, fach, thema, ga])).id;
const buche = async (s, p, thema = 'X') => (await eins(`INSERT INTO talking_sessions (slot_id, presenter_id, thema) VALUES ($1,$2,$3) RETURNING id`, [s, p, thema])).id;
const einl = async (sess, uid) => (await eins(
  `INSERT INTO talking_invitations (session_id, listener_id, status) VALUES ($1,$2,'angenommen') RETURNING id`, [sess, uid])).id;
const zustand = async id => eins(`SELECT gruppenarbeit AS g, thema, uhrzeit, admin_id AS a, ausfall FROM talking_slots WHERE id=$1`, [id]);

// ── A) Anlegen und anzeigen: ohne Lernbegleitung ─────────────────────────────
let r = await anlegen({ datum: T[0], uhrzeit: '10:45', bis: '11:15', dauer: 15, gruppenarbeit: true, teacherId: LB2 });
const [ga1, ga2] = r.body.ids;
const fbN = (await anlegen({ datum: T[0], uhrzeit: '08:45', dauer: 45, teacherId: LB2 })).body.ids[0];
pruefe('A1 die Gruppenarbeit gehoert der anlegenden Person, auch mit mitgeschickter Lernbegleitung (ein FaBü nimmt sie)',
  r.code === 200 && (await zustand(ga1)).a === LB && (await zustand(ga2)).a === LB && (await zustand(fbN)).a === LB2, r.body);
const kalS = (await srv.rufe('get', '/api/calendar', { session: S('eva') })).body.slots;
const kalA = (await srv.rufe('get', '/api/calendar', { session: A(LB2) })).body.slots;
pruefe('A2 Kalender (Schueler:in und Lernbegleitung): an der Gruppenarbeit kein Name, die Zustaendigkeit bleibt',
  [kalS, kalA].every(k => k.find(s => s.id === ga1).teacherUsername === null && k.find(s => s.id === ga1).teacherId === LB
    && k.find(s => s.id === fbN).teacherUsername === 'lb_zwei'), [kalS.find(s => s.id === ga1), kalA.find(s => s.id === fbN)]);
const liste = (await srv.rufe('get', '/api/admin/talking-slots', { session: A(), query: { typ: 'input', subject: 'mathe' } })).body;
pruefe('A3 Talks-Reiter-Liste liefert gruppenarbeit (fuers Bearbeiten-Fenster)',
  liste.find(s => s.id === ga1).gruppenarbeit === true && liste.find(s => s.id === fbN).gruppenarbeit === false);

// ── B) Zaehlen: keine Fachbuero-Teilnahme ────────────────────────────────────
const GA = await slot(GESTERN, '10:45', { ga: true, dauer: 15 }); const GAs = await buche(GA, P.ada, 'Plakat'); const boGA = await einl(GAs, P.bo);
const FB = await slot(GESTERN, '12:30'); const FBs = await buche(FB, P.ada, 'Brüche'); const boFB = await einl(FBs, P.bo);
const pres = (id, body) => srv.rufe('post', '/api/admin/talking-sessions/:id/confirm-presented', { session: A(), params: { id }, body });
const att = (id, body) => srv.rufe('post', '/api/admin/talking-invitations/:id/confirm-attended', { session: A(), params: { id }, body });
await pres(GAs, { status: 'erledigt', pokale: 1 }); await att(boGA, { status: 'erledigt', pokale: 1 });
await pres(FBs, { status: 'erledigt', pokale: 1 }); await att(boFB, { status: 'erledigt', pokale: 1 });
const pk = async () => [(await eins(`SELECT pokale FROM talking_sessions WHERE id=$1`, [GAs])).pokale, (await eins(`SELECT pokale FROM talking_invitations WHERE id=$1`, [boGA])).pokale,
  (await eins(`SELECT pokale FROM talking_sessions WHERE id=$1`, [FBs])).pokale, (await eins(`SELECT pokale FROM talking_invitations WHERE id=$1`, [boFB])).pokale];
pruefe('B1 an der Gruppenarbeit gibt es keine Flamme (buchend und dabei) - am Fachbuero weiter eine', JSON.stringify(await pk()) === '[0,0,1,1]', await pk());
// Flammen aus der Zeit, als es noch ein normales Fachbuero war, bleiben gespeichert, zaehlen aber nicht.
await db.query(`UPDATE talking_sessions SET pokale=1 WHERE id=$1`, [GAs]);
await db.query(`UPDATE talking_invitations SET pokale=1 WHERE id=$1`, [boGA]);
const hjVon = async name => {
  const u = (await srv.rufe('get', '/api/admin/halbjahr-uebersicht', { session: A() })).body.students.find(s => s.username === name);
  return ((u.byHalbjahr[hjG] || {}).bySubject || {}).mathe || {};
};
const adaH = await hjVon('ada'), boH = await hjVon('bo');
pruefe('B2 Halbjahr-Uebersicht (auch fuers Tool): nur das Fachbuero zaehlt, die Gruppenarbeit steht nicht drin',
  [adaH, boH].every(x => x.inputParticipated === 1 && x.pokaleInput === 1 && x.inputDetails.length === 1 && x.inputDetails[0].thema === 'Brüche'),
  [adaH, boH]);
const mein = (await srv.rufe('get', '/api/my-halbjahr', { session: S('bo') })).body.byHalbjahr[hjG].bySubject.mathe;
pruefe('B3 Mein Halbjahr ebenso', mein.inputParticipated === 1 && mein.inputDetails.length === 1, mein);
const mineA = (await srv.rufe('get', '/api/talking-sessions/mine', { session: S('ada'), query: { subject: 'mathe' } })).body.fabue;
const mineB = (await srv.rufe('get', '/api/talking-sessions/mine', { session: S('bo'), query: { subject: 'mathe' } })).body.fabue;
pruefe('B4 Meine Fachbueros: ohne Gruppenarbeit (buchend und dabei)', [mineA, mineB].every(l => l.length === 1 && l[0].thema === 'Brüche'), [mineA, mineB]);
const rang = (await srv.rufe('get', '/api/leaderboard', { session: S('bo') })).body;
const rangA = (await srv.rufe('get', '/api/leaderboard', { session: S('ada') })).body;
pruefe('B5 Rangliste: nur die Flamme vom Fachbuero (dabei und buchend)', rang.ich.teile.fabue.earned === 1 && rangA.ich.teile.fabue.earned === 1,
  [rang.ich.teile, rangA.ich.teile]);
const zeitGA = await slot(T[1], '12:30', { ga: true, dauer: 15 }), zeitFB = await slot(T[1], '12:30', { admin: LB2 });
await srv.rufe('post', '/api/talking-sessions', { session: S('cleo'), body: { slotId: zeitGA, thema: 'Gruppe', inviteeIds: [] } });
r = await srv.rufe('post', '/api/talking-sessions', { session: S('cleo'), body: { slotId: zeitFB, thema: 'Doppelt', inviteeIds: [] } });
pruefe('B6 ... die Zeit der Schueler:innen belegt sie aber weiter (kein zweiter Termin gleichzeitig)', r.code === 409, r);

// ── C) Lernbegleitung krank ──────────────────────────────────────────────────
const ausfall = (id, body) => srv.rufe('post', '/api/admin/talking-slots/:id/ausfall', { session: A(), params: { id }, body });
r = await ausfall(ga1, {});
pruefe('C1 eine Gruppenarbeit faellt nicht aus (400 mit Grund)', r.code === 400
  && r.body.error === '👥 Eine Gruppenarbeit hat keine Lernbegleitung – sie fällt nicht aus. Absagen: stornieren oder löschen.'
  && (await zustand(ga1)).ausfall === null, r);
const k1 = await slot(T[2], '08:45'), kGa = await slot(T[2], '10:45', { ga: true, dauer: 15 }), k2 = await slot(T[2], '12:30');
r = await ausfall(k1, { ganzerTag: true });
pruefe('C2 "ganzer Tag": die Termine der Person fallen aus, ihre Gruppenarbeit nicht', r.code === 200 && r.body.anzahl === 2
  && (await zustand(k1)).ausfall === 'krank' && (await zustand(k2)).ausfall === 'krank' && (await zustand(kGa)).ausfall === null, r.body);
r = await ausfall(k1, { ausfall: false, ganzerTag: true });
await db.query(`UPDATE talking_slots SET ausfall='krank' WHERE id=$1`, [kGa]);
const zurueck = await ausfall(kGa, { ausfall: false });
pruefe('C3 zuruecknehmen geht (auch an einer Gruppenarbeit aus der Zeit davor)', r.code === 200 && zurueck.code === 200
  && (await zustand(k1)).ausfall === null && (await zustand(kGa)).ausfall === null, zurueck);

// ── D) Bearbeiten: umstellen, Kollision ──────────────────────────────────────
const resch = (id, body, wer = A()) => srv.rufe('post', '/api/admin/talking-slots/:id/reschedule',
  { session: wer, params: { id }, body: { ort: 'R1', halbjahr: '', dauer: 45, ...body } });
const fbD = (await anlegen({ datum: T[3], uhrzeit: '08:45', dauer: 45, thema: 'Brüche' })).body.ids[0];
r = await resch(fbD, { datum: T[3], uhrzeit: '08:45', gruppenarbeit: true, thema: 'Brüche' });
pruefe('D1 Fachbuero -> Gruppenarbeit: das ausgeschriebene Thema geht weg', r.code === 200 && (await zustand(fbD)).g === true && (await zustand(fbD)).thema === '', await zustand(fbD));
r = await resch(fbD, { datum: T[3], uhrzeit: '08:45', gruppenarbeit: false, thema: 'Neu' });
pruefe('D2 ... und zurueck, mit neuem Thema', r.code === 200 && (await zustand(fbD)).g === false && (await zustand(fbD)).thema === 'Neu');
await resch(fbD, { datum: T[3], uhrzeit: '09:00' });
await resch(ga1, { datum: T[0], uhrzeit: '10:45', dauer: 15 });
pruefe('D3 ohne die Angabe bleibt es, wie es ist', (await zustand(fbD)).g === false && (await zustand(fbD)).thema === 'Neu' && (await zustand(ga1)).g === true);
const talk = await slot(T[3], '12:30', { typ: 'talk' }), lern = await slot(T[3], '13:00', { fach: F.lernberatung });
const rt = await resch(talk, { datum: T[3], uhrzeit: '12:30', gruppenarbeit: true });
const rl = await resch(lern, { datum: T[3], uhrzeit: '13:00', gruppenarbeit: true });
pruefe('D4 Talk und Lernberatung werden keine Gruppenarbeit (400, unveraendert)', [rt, rl].every(x => x.code === 400 && x.body.error === 'Gruppenarbeit gibt es nur beim Fachbüro.')
  && (await zustand(talk)).g === false && (await zustand(lern)).g === false, [rt.body, rl.body]);
const zug = await slot(T[3], '10:45', { thema: 'Vorgabe' });
const zugS = (await eins(`INSERT INTO talking_sessions (slot_id, presenter_id, thema) VALUES ($1, NULL, 'Vorgabe') RETURNING id`, [zug])).id;
await einl(zugS, P.dan);
await resch(zug, { datum: T[3], uhrzeit: '10:45', gruppenarbeit: true, thema: 'Fremd' });
const zugT = async () => (await eins(`SELECT thema FROM talking_sessions WHERE id=$1`, [zugS])).thema;
const nachUm = await zugT();
await resch(zug, { datum: T[3], uhrzeit: '10:45', gruppenarbeit: false, thema: 'Neu' });
pruefe('D5 eingeteilt (ohne buchende Person): zur Gruppenarbeit bleibt das Thema der Buchung; als Fachbuero kommt ein neues an',
  nachUm === 'Vorgabe' && (await zugT()) === 'Neu' && (await zustand(zug)).g === false, [nachUm, await zugT()]);
const n1 = await slot(T[4], '08:45'), g1 = await slot(T[4], '10:45', { ga: true }), n2 = await slot(T[4], '12:30');
const x1 = await resch(n2, { datum: T[4], uhrzeit: '10:45' });
const x2 = await resch(g1, { datum: T[4], uhrzeit: '08:45' });
const x3 = await resch(n2, { datum: T[4], uhrzeit: '08:45' });
const x4 = await resch(g1, { datum: T[4], uhrzeit: '08:45', gruppenarbeit: false });
pruefe('D6 eine Gruppenarbeit belegt die Zeit der Lernbegleitung nicht - in keine Richtung (zwei eigene Fachbueros schon)',
  x1.code === 200 && x2.code === 200 && x3.code === 409 && x4.code === 409 && (await zustand(g1)).g === true, [x1.code, x2.code, x3.code, x4.code]);
const umA = await slot(T[3], '15:00', { ga: true }); const umAs = await buche(umA, P.ada, 'G');
const umB = await slot(T[3], '15:00', { admin: LB2 }); const umBs = await buche(umB, P.bo, 'F');
const mitmachen = (n, id) => srv.rufe('post', '/api/talking-slots/:id/request', { session: S(n), params: { id } });
const vorher = [(await mitmachen('cleo', umA)).code, (await mitmachen('dan', umB)).code];
await db.query(`DELETE FROM talking_invitations WHERE session_id IN ($1, $2)`, [umAs, umBs]);
await resch(umA, { datum: T[3], uhrzeit: '15:00', gruppenarbeit: false });
await resch(umB, { datum: T[3], uhrzeit: '15:00', gruppenarbeit: true }, A(LB2));
const nachher = [(await mitmachen('cleo', umA)).code, (await mitmachen('dan', umB)).code];
pruefe('D7 gebucht umgestellt: aus der Gruppenarbeit kann man mitmachen, aus dem Fachbuero nicht mehr', JSON.stringify(vorher) === '[409,200]'
  && JSON.stringify(nachher) === '[200,409]', [vorher, nachher]);

// ── P) Seite: Lernbegleitung ─────────────────────────────────────────────────
let wer = { userId: LB, username: 'lb', role: 'admin', klasse: 'M3M4', superAdmin: false, defaultSubjectId: F.mathe };
let offen = 0;
const netz = [];
const serverFetch = srv.fetchFuer(() => ({ userId: wer.userId, role: wer.role, klasse: wer.klasse }));
seite.kontext.fetch = async (url, opt = {}) => {
  netz.push({ url, body: opt.body ? JSON.parse(opt.body) : null });
  offen++; try { return await serverFetch(url, opt); } finally { offen--; }
};
const meldungen = [];
seite.kontext.alert = t2 => meldungen.push(String(t2));
const ruhe = async () => { do { await new Promise(r2 => setTimeout(r2, 5)); } while (offen > 0); await new Promise(r2 => setTimeout(r2, 5)); };
const lauf = (code, werte) => seite.lauf(code, werte);
const el = id => seite.element(id);
const wert = id => String(el(id).value);
const zeigeWoche = async n => { await lauf(`_awWoche = ${n}; loadCalendar()`); await ruhe(); return el('cal-adminweek').innerHTML; };
await lauf(`me = __werte.me; activeSubject = 'mathe'; subjectsMeta = []; loadSubjectsMeta()`, { me: wer }); await ruhe();

await lauf(`openInputSlotModal(__werte.d)`, { d: T[1] }); await ruhe();
const lbZeileVorher = el('islot-teacher-zeile').style.display;
el('islot-gruppe').checked = true; lauf('islotGruppeUmschalten()');
const lbZeileAn = el('islot-teacher-zeile').style.display;
el('islot-teacher').value = String(LB2);
el('islot-uhrzeit').value = '08:45'; el('islot-ende').value = '09:15';
await lauf('submitInputSlot()'); await ruhe();
const gesendet = netz.filter(n => n.url === '/api/admin/talking-slots' && n.body).pop().body;
const neuP1 = await alle(`SELECT uhrzeit, admin_id AS a FROM talking_slots WHERE datum=$1 AND gruppenarbeit AND uhrzeit < '09:30' ORDER BY uhrzeit`, [T[1]]);
pruefe('P1 Anlegen: mit Haken keine Auswahl "Lernbegleitung", gesendet ohne; die zwei Termine gehoeren lb',
  lbZeileVorher === '' && lbZeileAn === 'none' && gesendet.teacherId === null && gesendet.gruppenarbeit === true
  && neuP1.map(x => x.uhrzeit + ':' + x.a).join() === `08:45:${LB},09:00:${LB}`, [lbZeileVorher, lbZeileAn, gesendet, neuP1]);
await lauf(`openInputSlotModal(__werte.d)`, { d: T[1] }); await ruhe();
el('islot-gruppe').checked = true; lauf('islotGruppeUmschalten()');
el('islot-gruppe').checked = false; lauf('islotGruppeUmschalten()');
pruefe('P2 Haken wieder weg: die Auswahl ist wieder da', el('islot-teacher-zeile').style.display === '');
pruefe('P3 Haken-Text sagt: nur der Raum, ohne Lernbegleitung, an kein Fach gebunden, zaehlt nicht',
  lies('public/index.html').includes('<input type="checkbox" id="islot-gruppe" onchange="islotGruppeUmschalten()"> 👥 Gruppenarbeit – nur der Raum, je Termin eine Gruppe\n      </label>\n      <div style="font-size:12px;color:var(--md-on-surface-variant);margin-top:4px;">Ohne Lernbegleitung, an kein Fach gebunden – oben wählst du das Fachbüro, in dem sie ist. Zählt nicht als Fachbüro-Teilnahme.</div>'));

// Schnellanlegen (Woche U): Feld 0 am Mo fuer Mathe voll (Kollegin), Feld 2 mit zwei Gruppenarbeiten,
// Feld 3 ganz mit Gruppenarbeiten; Di Feld 0 Veranstaltung fuer alle, Di Feld 1 eine kurze
// Veranstaltung und danach fuer Mathe voll (der Raum waere frei - angeboten wird dort trotzdem nichts).
await slot(U[0], '08:45', { admin: LB2 });
await slot(U[0], '10:45', { ga: true, dauer: 15 }); await slot(U[0], '11:00', { ga: true, dauer: 15, admin: LB2 });
for (const z of ['11:30', '11:45', '12:00']) await slot(U[0], z, { ga: true, dauer: 15 });
await slot(U[0], '08:45', { ga: true, dauer: 45, fach: F.englisch });   // anderes Fach: belegt den Mathe-Raum nicht
await srv.rufe('post', '/api/admin/veranstaltungen', { session: A(), body: { titel: 'ILePs', datumVon: U[1], datumBis: U[1], von: '08:45', bis: '09:30', alle: true } });
await srv.rufe('post', '/api/admin/veranstaltungen', { session: A(), body: { titel: 'Forum', datumVon: U[1], datumBis: U[1], von: '09:30', bis: '09:45', alle: true } });
await slot(U[1], '09:45', { admin: LB2, dauer: 30 });
await zeigeWoche(2);
const feld = (d, b) => JSON.parse(lauf(`JSON.stringify((({ art, frei, raum }) => ({ art, frei, raum }))(awFeldZustand(__werte.d, __werte.b)))`, { d, b }));
pruefe('P4 Feld voll fuer Mathe: der Raum ist trotzdem frei (eine Englisch-Gruppenarbeit belegt ihn nicht)', JSON.stringify(feld(U[0], 0)) === JSON.stringify({ art: 'voll', frei: [], raum: [[525, 570]] }), feld(U[0], 0));
pruefe('P5 Gruppenarbeiten belegen das Fach nicht, nur den Raum (auch die der Kollegin)',
  JSON.stringify(feld(U[0], 2)) === JSON.stringify({ art: 'frei', frei: [[645, 690]], raum: [[675, 690]] }), feld(U[0], 2));
pruefe('P6 Raum ganz vergeben: frei fuers Fach, kein Raum', JSON.stringify(feld(U[0], 3)) === JSON.stringify({ art: 'frei', frei: [[690, 735]], raum: [] }), feld(U[0], 3));
const ev = () => ({ type: 'click', clientX: 300, clientY: 200, target: { closest: () => null }, preventDefault() {} });
const menue = (d, b) => { lauf(`awFeldKlick(__werte.e, __werte.d, __werte.b)`, { e: ev(), d, b }); return el('aw-schnell').innerHTML; };
let m = menue(U[0], 0);
pruefe('P7 Menue im vollen Feld: Hinweis + "Gruppenarbeit im Mathe-Fachbüro" ueber das ganze Feld, kein FaBü/Talk',
  m.includes('In diesem Feld ist für Mathe keine Zeit mehr frei.') && m.includes('onclick="awSchnellGruppe()">＋ 👥 Gruppenarbeit im Mathe-Fachbüro · 08:45–09:30</button>')
  && !m.includes('awSchnellAnlegen('), m);
lauf('awSchnellGruppe()'); await ruhe();
pruefe('P8 ... oeffnet das Fenster: Haken an, Von/Bis des Felds, 15 Min, ohne Lernbegleitung, Hinweis 3 Termine',
  el('islot-gruppe').checked && wert('islot-datum') === U[0] && wert('islot-uhrzeit') === '08:45' && wert('islot-ende') === '09:30'
  && wert('islot-dauer') === '15' && wert('islot-subject') === String(F.mathe) && el('islot-teacher-zeile').style.display === 'none'
  && el('islot-gruppe-hinweis').textContent === '→ 3 Termine à 15 Min (08:45–09:30), je Termin eine Gruppe' && el('aw-schnell').hidden === true,
  [wert('islot-uhrzeit'), wert('islot-ende'), wert('islot-dauer'), el('islot-gruppe-hinweis').textContent]);
await lauf('submitInputSlot()'); await ruhe();
pruefe('P9 ... und legt drei Gruppenarbeiten an (das volle Feld bleibt fuer Mathe voll)',
  (await alle(`SELECT uhrzeit FROM talking_slots WHERE datum=$1 AND gruppenarbeit AND subject_id=$2 AND uhrzeit < '09:30' ORDER BY uhrzeit`, [U[0], F.mathe])).map(x => x.uhrzeit).join() === '08:45,09:00,09:15'
  && feld(U[0], 0).art === 'voll' && JSON.stringify(feld(U[0], 0).raum) === '[]', feld(U[0], 0));
m = menue(U[0], 2);
pruefe('P10 Menue mit freier Zeit: FaBü/Talk wie bisher und der freie Raum dahinter',
  m.includes(`onclick="awSchnellAnlegen('input')">＋ Mathe-FaBü · 10:45–`) && m.includes('＋ 👥 Gruppenarbeit im Mathe-Fachbüro · 11:15–11:30</button>'), m);
m = menue(U[0], 3);
const mVst = menue(U[1], 0);
const teil = feld(U[1], 1), mTeil = menue(U[1], 1);
pruefe('P11 kein Raum-Knopf, wenn der Raum vergeben ist oder eine Veranstaltung fuer alle laeuft (auch nur in einem Teil des Felds)',
  !m.includes('awSchnellGruppe') && m.includes('awSchnellAnlegen(') && !mVst.includes('awSchnellGruppe') && mVst.includes('ILePs')
  && teil.art === 'veranstaltung' && JSON.stringify(teil.raum) === '[[585,615]]' && !mTeil.includes('awSchnellGruppe') && mTeil.includes('Forum'), [m, mVst, teil, mTeil]);
lauf(`me.defaultSubjectId = ${F.lernberatung}`);
const lernFeld = feld(U[0], 0);
m = menue(U[0], 0);
lauf(`me.defaultSubjectId = ${F.mathe}`);
pruefe('P12 Lernberatung: keine Gruppenarbeit im Menue', JSON.stringify(lernFeld.raum) === '[]' && !m.includes('awSchnellGruppe'), [lernFeld, m]);
lauf('awSchnellZu()');

// Wochenleiste: gestrige Gruppenarbeit (ada bucht, bo dabei) gegen gestriges Fachbuero
lauf(`document.getElementById('cal-adminweek').innerHTML = '<div id="aw-actionbar"></div>'; _awPicked = ${GA}; awRenderBar();`);
const barGA = el('aw-actionbar').innerHTML;
lauf(`_awPicked = ${FB}; awRenderBar();`);
const barFB = el('aw-actionbar').innerHTML;
pruefe('P13 Leiste an der Gruppenarbeit: kein 🔥 (weder Knopf noch alte Flamme am Namen), kein ✗, kein 🤒 - Austragen bleibt, Hinweis sagt warum',
  !barGA.includes('🔥') && !barGA.includes('Hat unentschuldigt gefehlt') && !barGA.includes('openAusfall(')
  && barGA.includes(`calRemoveInvitee(${boGA})`) && barGA.includes('👥 Nur der Raum, ohne Lernbegleitung – zählt nicht als Fachbüro-Teilnahme. × trägt jemanden aus.')
  && barGA.includes('>ada</button> · hat gebucht') && barGA.includes('>bo</button> · ✓ dabei') && !barGA.includes('teilgenommen') && !barGA.includes('pill-green'), barGA);
pruefe('P14 ... am Fachbuero wie bisher', barFB.includes('aw-btn-flamme') && barFB.includes('Hat unentschuldigt gefehlt') && barFB.includes('openAusfall(')
  && barFB.includes('>bo</button> · ✓ teilgenommen'), barFB);

// Kopfzeile der Woche V: ein Fachbuero (ada + bo) und eine Gruppenarbeit (cleo + dan)
const vFb = await slot(V[0], '08:45'); await einl(await buche(vFb, P.ada, 'F'), P.bo);
const vGa = await slot(V[0], '10:45', { ga: true, dauer: 15 }); await einl(await buche(vGa, P.cleo, 'G'), P.dan);
const kopf = (await zeigeWoche(3)).match(/<div class="mw-sub">[^<]*<\/div>/)[0];
pruefe('P15 Kopfzeile: die Gruppenarbeit zaehlt nicht als Teilnahme (2, nicht 4)', kopf.includes(' · 2 gebucht · 2 Teilnahmen'), kopf);

// Bearbeiten-Fenster (aus der Woche)
await zeigeWoche(1);
const reschBody = () => netz.filter(n => n.url.endsWith('/reschedule')).pop().body;
lauf(`openTalkingSlotEditModal(${ga2}, 'calendar')`);
pruefe('P16 Bearbeiten einer freien Gruppenarbeit: Haken an, kein Themenfeld', el('tsedit-gruppe-zeile').style.display === '' && el('tsedit-gruppe').checked
  && el('tsedit-thema-group').style.display === 'none');
el('tsedit-gruppe').checked = false; lauf('tseditGruppeUmschalten()');
const themaDa = el('tsedit-thema-group').style.display;
el('tsedit-thema').value = 'Brüche';
await lauf('submitTalkingSlotEdit()'); await ruhe();
pruefe('P17 Haken weg + Thema: wird ein normales Fachbuero mit Thema', themaDa === '' && reschBody().gruppenarbeit === false
  && JSON.stringify(await zustand(ga2)) === JSON.stringify({ g: false, thema: 'Brüche', uhrzeit: '11:00', a: LB, ausfall: null }), [reschBody(), await zustand(ga2)]);
lauf(`openTalkingSlotEditModal(${ga2}, 'calendar')`);
const vorP18 = el('tsedit-gruppe').checked;
el('tsedit-gruppe').checked = true; lauf('tseditGruppeUmschalten()');
await lauf('submitTalkingSlotEdit()'); await ruhe();
pruefe('P18 ... und wieder zurueck: Gruppenarbeit, das Thema faellt weg (nicht mitgeschickt)', vorP18 === false && reschBody().gruppenarbeit === true
  && !('thema' in reschBody()) && (await zustand(ga2)).g === true && (await zustand(ga2)).thema === '', reschBody());
lauf(`openTalkingSlotEditModal(${zeitGA}, 'calendar')`);
pruefe('P19 gebuchte Gruppenarbeit: Haken an, das Thema der Buchung bleibt bearbeitbar', el('tsedit-gruppe').checked && el('tsedit-thema-group').style.display === ''
  && wert('tsedit-thema') === 'Gruppe');
const tTalk = await slot(T[1], '08:45', { typ: 'talk', admin: LB }), tLern = await slot(T[1], '09:30', { fach: F.lernberatung });
await zeigeWoche(1);
lauf(`openTalkingSlotEditModal(${tTalk}, 'calendar')`);
const talkZeile = el('tsedit-gruppe-zeile').style.display;
await lauf('submitTalkingSlotEdit()'); await ruhe();
const talkBody = reschBody();
lauf(`openTalkingSlotEditModal(${tLern}, 'calendar')`);
pruefe('P20 Talk und Lernberatung: kein Haken, und nichts davon wird mitgeschickt', talkZeile === 'none' && el('tsedit-gruppe-zeile').style.display === 'none'
  && !('gruppenarbeit' in talkBody) && talkBody.datum === T[1], [talkZeile, talkBody]);
lauf(`closeModal('modal-talking-slot-edit')`);

// Krank-Fenster: Gruppenarbeiten gehen nicht mit
const kr1 = await slot(U[2], '08:45'), krGa = await slot(U[2], '10:45', { ga: true, dauer: 15 });
await zeigeWoche(2);
lauf(`openAusfall(${kr1})`);
const ohne = el('ausfall-tag-zeile').style.display;
await slot(U[2], '12:30');
await zeigeWoche(2);
lauf(`openAusfall(${kr1})`);
pruefe('P21 "Auch die weiteren Termine": ohne Gruppenarbeit (erst keine, dann eine)', ohne === 'none' && el('ausfall-tag-zeile').style.display === 'flex'
  && el('ausfall-tag-text').textContent === 'Auch die 1 weiteren Termine von LB an diesem Tag', [ohne, el('ausfall-tag-text').textContent]);
lauf(`closeModal('modal-ausfall')`);

// ── S) Seite: Schueler:innen ─────────────────────────────────────────────────
wer = { userId: P.eva, username: 'eva', role: 'student', klasse: 'M3M4' };
await lauf(`me = __werte.me; loadCalendar()`, { me: wer }); await ruhe();
lauf(`openCalBookModal(${ga1})`);
const infoGa = el('calbook-info').textContent;
lauf(`openCalBookModal(${fbN})`);
const infoFb = el('calbook-info').textContent;
pruefe('S1 Buchungsfenster: "nur der Raum, ohne Lernbegleitung" statt eines Namens (am Fachbuero steht er)',
  infoGa.endsWith(' · Nur der Raum für eure Gruppe, ohne Lernbegleitung – danach kommt niemand mehr dazu.') && !infoGa.includes('Lernbegleitung:')
  && infoFb.includes('Lernbegleitung: '), [infoGa, infoFb]);
pruefe('S2 keine Fehlermeldung unterwegs', meldungen.length === 0, meldungen);

console.log(`\n${ok} Pruefungen ok`);
process.exit(0);
