// Anderes Format statt "Talk" (Nutzerwunsch 2026-12-03, z.B. "Checkout") - Server und Seite
// ZUSAMMEN (pglite):
//  - die Lernbegleitung gibt beim Anlegen (und Bearbeiten) eine Bezeichnung, waehlt, ob es fuer die
//    Talk-Uebersicht des Fachs zaehlt (Vorgabe nein), und setzt die Zahl der Vortragenden und
//    Zuhoerenden frei (auch 0 Zuhoerende) - Pruefung auf dem Server wie auf der Seite,
//  - Bewertung und Rollen wie beim Talk (Flammen stehen am Termin),
//  - zaehlt es nicht: weder Flammen/Pflicht (/mine, Rangliste) noch die Talk-Zahlen der Halbjahr-
//    Uebersicht/Mein Halbjahr (also auch nicht im Tool; getrennt unter "formate", siehe
//    t_hj_formate.mjs) noch "Bitte neu buchen" - im Talks-Reiter steht es getrennt,
//  - zaehlt es: wie ein Talk, nur mit eigener Bezeichnung,
//  - die Bezeichnung steht ueberall, wo sonst "Talk" steht (Kachel, Kalender, Buchen, Listen),
//  - Vorschlaege: die im Fach schon benutzten Bezeichnungen samt ihrer letzten Einstellungen,
//  - bestehende Termine bleiben, wie sie sind (NULL/true/NULL; Bestands-Nachweis separat).
//  (Hoechstzahl Flammen je Format seit 2026-12-04: t_format_flammen.mjs)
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
  `INSERT INTO users (username, password_hash, klasse, role, created_at, default_subject_id) VALUES ($1,'x',$4,$2, NOW() - INTERVAL '2 years', $3) RETURNING id`,
  [name, rolle, rolle === 'admin' ? F.mathe : null, klasse])).id;
const LB = await neu('lb', 'admin'), LBX = await neu('lb_x', 'admin', 'M1M2');
const P = {};
for (const n of ['ada', 'bo', 'cleo', 'dan', 'eva', 'fin']) P[n] = await neu(n);
const A = (uid = LB, klasse = 'M3M4') => ({ userId: uid, role: 'admin', klasse });
const S = n => ({ userId: P[n], role: 'student', klasse: 'M3M4' });

const seite = ladeSeite();
const woche = n => seite.lauf(`(() => { const m = lwMonday(); m.setDate(m.getDate() + 7 * ${n});
  return [0, 1, 2, 3, 4].map(i => { const d = new Date(m); d.setDate(m.getDate() + i); return lwDateStr(d); }); })()`);
const T = woche(1), U = woche(2);
const tagVor = n => seite.lauf(`(() => { const d = new Date(); d.setDate(d.getDate() - ${n}); return lwDateStr(d); })()`);
const GESTERN = tagVor(1), VORGESTERN = tagVor(2);
const HJ = seite.lauf('halbjahrForDateClient(__werte.d)', { d: GESTERN });

const FORMAT = { bezeichnung: 'Checkout', zaehlt: false, minVortragende: 1, maxVortragende: 3, minZuhoerende: 0, maxZuhoerende: 0 };
const anlegen = (body, wer = A()) => srv.rufe('post', '/api/admin/talking-slots', { session: wer, body: { subjectId: F.mathe, ort: 'R1', halbjahr: HJ, dauer: 15, ...body } });
const formatVon = id => eins(`SELECT bezeichnung, zaehlt, min_vortragende AS "minV", max_vortragende AS "maxV",
  min_zuhoerende AS "minZ", max_zuhoerende AS "maxZ", typ FROM talking_slots WHERE id=$1`, [id]);
const slot = async (datum, uhr, { typ = 'talk', fmt = null, hj = HJ, fach = F.mathe } = {}) => (await eins(
  `INSERT INTO talking_slots (klasse, datum, uhrzeit, ort, halbjahr, admin_id, typ, dauer, subject_id,
     bezeichnung, zaehlt, min_vortragende, max_vortragende, min_zuhoerende, max_zuhoerende)
   VALUES ('M3M4',$1,$2,'R1',$3,$4,$5,15,$6,$7,$8,$9,$10,$11,$12) RETURNING id`,
  [datum, uhr, typ === 'talk' ? hj : '', LB, typ, fach, fmt ? fmt.bezeichnung : null, fmt ? fmt.zaehlt : true,
   fmt ? fmt.minVortragende : null, fmt ? fmt.maxVortragende : null, fmt ? fmt.minZuhoerende : null, fmt ? fmt.maxZuhoerende : null])).id;
const buche = async (s, p, thema = 'X') => (await eins(`INSERT INTO talking_sessions (slot_id, presenter_id, thema) VALUES ($1,$2,$3) RETURNING id`, [s, p, thema])).id;
const einl = async (sess, uid, rolle = 'zuhoeren', status = 'angenommen') => (await eins(
  `INSERT INTO talking_invitations (session_id, listener_id, status, rolle) VALUES ($1,$2,$3,$4) RETURNING id`, [sess, uid, status, rolle])).id;
const pres = (id, body) => srv.rufe('post', '/api/admin/talking-sessions/:id/confirm-presented', { session: A(), params: { id }, body });
const att = (id, body) => srv.rufe('post', '/api/admin/talking-invitations/:id/confirm-attended', { session: A(), params: { id }, body });
const bucheS = (n, body) => srv.rufe('post', '/api/talking-sessions', { session: S(n), body });

// ── A) Anlegen ───────────────────────────────────────────────────────────────
const spalten = (await alle(`SELECT column_name AS c, data_type AS t, is_nullable AS n, column_default AS d FROM information_schema.columns
  WHERE table_name='talking_slots' AND column_name IN ('bezeichnung','zaehlt','min_vortragende','max_vortragende','min_zuhoerende','max_zuhoerende')
  ORDER BY column_name`));
pruefe('A1 Migration: sechs Spalten, zaehlt NOT NULL DEFAULT true, der Rest NULL erlaubt',
  spalten.length === 6 && spalten.find(x => x.c === 'zaehlt').n === 'NO' && spalten.find(x => x.c === 'zaehlt').d === 'true'
  && spalten.filter(x => x.c !== 'zaehlt').every(x => x.n === 'YES' && x.d === null), spalten);
let r = await anlegen({ datum: T[0], uhrzeit: '08:45' });
const normal = r.body.ids[0];
pruefe('A2 ohne Format: ein normaler Talk (NULL, zaehlt, keine eigenen Grenzen)', r.code === 200
  && JSON.stringify(await formatVon(normal)) === JSON.stringify({ bezeichnung: null, zaehlt: true, minV: null, maxV: null, minZ: null, maxZ: null, typ: 'talk' }),
  await formatVon(normal));
r = await anlegen({ datum: T[0], uhrzeit: '09:00', format: { ...FORMAT, bezeichnung: '  Check   out ' } });
const chk = r.body.ids[0];
pruefe('A3 mit Format: Bezeichnung (Leerraum bereinigt), zaehlt nicht, Grenzen 1-3 / 0-0', r.code === 200
  && JSON.stringify(await formatVon(chk)) === JSON.stringify({ bezeichnung: 'Check out', zaehlt: false, minV: 1, maxV: 3, minZ: 0, maxZ: 0, typ: 'talk' }),
  [r.body, await formatVon(chk)]);
r = await anlegen({ datum: T[0], uhrzeit: '09:15', format: { ...FORMAT, zaehlt: 'ja' } });
pruefe('A4 "zaehlt" nur mit true (alles andere = zaehlt nicht, die Vorgabe)', r.code === 200 && (await formatVon(r.body.ids[0])).zaehlt === false);
r = await anlegen({ halbjahr: HJ, uhrzeit: '10:45', recurring: { weekday: 3, von: T[0], bis: U[4] },
  format: { ...FORMAT, bezeichnung: 'Präsentation', zaehlt: true, minZuhoerende: 2, maxZuhoerende: 6 } });
const reihe = await alle(`SELECT bezeichnung, zaehlt, max_zuhoerende AS z FROM talking_slots WHERE id = ANY($1::int[])`, [r.body.ids]);
pruefe('A5 Reihe: jeder Termin bekommt das Format', r.code === 200 && reihe.length === 2
  && reihe.every(x => x.bezeichnung === 'Präsentation' && x.zaehlt === true && x.z === 6), reihe);
const fehlerFall = async (format, extra = {}) => {
  const vorher = (await eins(`SELECT count(*)::int AS n FROM talking_slots`)).n;
  const x = await anlegen({ datum: T[1], uhrzeit: '08:45', format, ...extra });
  return { code: x.code, error: x.body.error, neu: (await eins(`SELECT count(*)::int AS n FROM talking_slots`)).n - vorher };
};
const fehler = [
  await fehlerFall({ ...FORMAT, bezeichnung: '   ' }),
  await fehlerFall({ ...FORMAT, bezeichnung: 'x'.repeat(31) }),
  await fehlerFall({ ...FORMAT, minVortragende: 0 }),
  await fehlerFall({ ...FORMAT, maxVortragende: 11 }),
  await fehlerFall({ ...FORMAT, minVortragende: 3, maxVortragende: 2 }),
  await fehlerFall({ ...FORMAT, minZuhoerende: -1 }),
  await fehlerFall({ ...FORMAT, maxZuhoerende: 51 }),
  await fehlerFall({ ...FORMAT, minZuhoerende: 3, maxZuhoerende: 2 }),
  await fehlerFall({ ...FORMAT, maxZuhoerende: '' }),
  await fehlerFall({ ...FORMAT, minVortragende: 1.5 }),
  await fehlerFall('Checkout'),
  await fehlerFall(FORMAT, { typ: 'input' }),
];
pruefe('A6 Fehler: leer, zu lang, Grenzen ausserhalb/verdreht/fehlend/keine ganze Zahl, kein Objekt, am Fachbuero - 400, nichts angelegt',
  fehler.every(x => x.code === 400 && x.neu === 0) && JSON.stringify(fehler.map(x => x.error)) === JSON.stringify([
    'Bitte eine Bezeichnung für das Format angeben (z.B. Checkout).', 'Die Bezeichnung ist zu lang (höchstens 30 Zeichen).',
    'Vortragende: mindestens 1, höchstens 10, und „von“ nicht über „bis“.', 'Vortragende: mindestens 1, höchstens 10, und „von“ nicht über „bis“.',
    'Vortragende: mindestens 1, höchstens 10, und „von“ nicht über „bis“.', 'Zuhörende: 0 bis 50, und „von“ nicht über „bis“.',
    'Zuhörende: 0 bis 50, und „von“ nicht über „bis“.', 'Zuhörende: 0 bis 50, und „von“ nicht über „bis“.',
    'Bitte für Vortragende und Zuhörende je „von“ und „bis“ als Zahl angeben.', 'Bitte für Vortragende und Zuhörende je „von“ und „bis“ als Zahl angeben.',
    'Ungültiges Format.', 'Ein anderes Format gibt es nur bei Talks.']), fehler);
r = await anlegen({ datum: T[1], uhrzeit: '09:00', typ: 'input', format: null });
pruefe('A7 Fachbuero mit "format: null": angelegt, ohne Format', r.code === 200
  && JSON.stringify(await formatVon(r.body.ids[0])) === JSON.stringify({ bezeichnung: null, zaehlt: true, minV: null, maxV: null, minZ: null, maxZ: null, typ: 'input' }));

// ── B) Buchen in den Grenzen des Termins ─────────────────────────────────────
r = await bucheS('ada', { slotId: chk, thema: 'Mein Checkout', inviteeIds: [], coPresenterIds: [P.bo, P.cleo] });
const chkS = r.body && r.body.sessionId;
pruefe('B1 Checkout (0 Zuhoerende, bis 3 Vortragende): allein mit zwei Mit-Vortragenden, ohne Zuhoerende - geht', r.code === 200, r.body);
const b2 = await bucheS('dan', { slotId: normal, thema: 'Talk', inviteeIds: [], coPresenterIds: [] });
const b3 = await bucheS('dan', { slotId: normal, thema: 'Talk', inviteeIds: [P.eva, P.fin], coPresenterIds: [P.ada, P.bo] });
pruefe('B2 der normale Talk behaelt die Fach-Grenzen (ohne Zuhoerende nein, 3 Vortragende nein)',
  b2.code === 400 && b2.body.error === 'Für einen Talk mindestens 2 Personen zum Zuhören einladen.'
  && b3.code === 400 && b3.body.error === 'Höchstens 2 Personen tragen gemeinsam vor.', [b2.body, b3.body]);
const vier = await slot(T[1], '12:30', { fmt: FORMAT });
const b4 = await bucheS('dan', { slotId: vier, thema: 'Zu viele', inviteeIds: [], coPresenterIds: [P.eva, P.fin, P.ada] });
const b5 = await bucheS('dan', { slotId: vier, thema: 'Mit Publikum', inviteeIds: [P.eva], coPresenterIds: [] });
pruefe('B3 Checkout: 4 Vortragende zu viel, Zuhoerende gibt es dort nicht', b4.code === 400 && b4.body.error === 'Höchstens 3 Personen tragen gemeinsam vor.'
  && b5.code === 400 && b5.body.error === 'Zu diesem Termin lädt man niemanden zum Zuhören ein.', [b4.body, b5.body]);
const zwei = await slot(T[1], '13:00', { fmt: { ...FORMAT, minVortragende: 2, maxVortragende: 2, minZuhoerende: 1, maxZuhoerende: 1 } });
const b6 = await bucheS('dan', { slotId: zwei, thema: 'Allein', inviteeIds: [P.eva], coPresenterIds: [] });
const b7 = await bucheS('dan', { slotId: zwei, thema: 'Zu zweit', inviteeIds: [P.eva], coPresenterIds: [P.fin] });
pruefe('B4 eigene Mindestzahlen gelten (2 Vortragende, 1 Zuhoerende:r)', b6.code === 400
  && b6.body.error === 'In diesem Fach tragen mindestens 2 Personen gemeinsam vor – wähle, mit wem du vorträgst.' && b7.code === 200, [b6.body, b7.body]);
const nach1 = await srv.rufe('post', '/api/talking-sessions/:id/invite', { session: S('dan'), params: { id: b7.body.sessionId }, body: { inviteeIds: [P.cleo] } });
pruefe('B5 nachladen: das Maximum des Termins gilt (1 Zuhoerende:r ist schon da)', nach1.code === 409
  && nach1.body.error === 'Höchstens 1 Personen zum Zuhören – 1 sind schon eingeladen.', nach1.body);

// ── C) Zaehlen: ein Format, das nicht zaehlt, steht in keiner Talk-Uebersicht ────
// Gestern: ein normaler Talk (ada haelt, cleo hoert zu) und ein Checkout (ada haelt, bo traegt mit
// vor, cleo hoert zu) - beide bewertet. Vorgestern: eine "Präsentation", die zaehlt (bo haelt).
const tN = await slot(GESTERN, '08:45'); const tNs = await buche(tN, P.ada, 'Brüche'); const cleoN = await einl(tNs, P.cleo);
const tC = await slot(GESTERN, '10:45', { fmt: FORMAT }); const tCs = await buche(tC, P.ada, 'Rückblick');
const boC = await einl(tCs, P.bo, 'vortrag'); const cleoC = await einl(tCs, P.cleo);
const tP = await slot(VORGESTERN, '10:45', { fmt: { ...FORMAT, bezeichnung: 'Präsentation', zaehlt: true } }); const tPs = await buche(tP, P.bo, 'Plakat');
for (const [f, id, n] of [[pres, tNs, 3], [att, cleoN, 2], [pres, tCs, 4], [att, boC, 3], [att, cleoC, 2], [pres, tPs, 2]]) {
  const x = await f(id, { status: 'erledigt', pokale: n });
  if (x.code !== 200) pruefe('C0 bewerten', false, x);
}
const flammen = await alle(`SELECT (SELECT pokale FROM talking_sessions WHERE id=$1) AS a, (SELECT pokale FROM talking_invitations WHERE id=$2) AS b,
  (SELECT pokale FROM talking_invitations WHERE id=$3) AS c`, [tCs, boC, cleoC]);
pruefe('C1 Bewertung wie beim Talk: Flammen stehen am Checkout (Vortrag 4, Mit-Vortrag 3, Zuhoeren 2)',
  JSON.stringify(flammen[0]) === JSON.stringify({ a: 4, b: 3, c: 2 }), flammen);
const mine = async n => (await srv.rufe('get', '/api/talking-sessions/mine', { session: S(n), query: { subject: 'mathe' } })).body;
const mA = await mine('ada'), mB = await mine('bo'), mC = await mine('cleo');
// (ada hat aus B1 noch einen zweiten Checkout - naechste Woche, steht als erster da)
const mAc = mA.formate.presenting.find(x => x.id === tCs) || {};
pruefe('C2 /mine ada: die Checkouts stehen nicht unter presenting, sondern unter formate (mit Bezeichnung)',
  mA.presenting.map(x => x.id).join() === String(tNs) && mA.formate.presenting.map(x => x.id).join() === [chkS, tCs].join()
  && mAc.bezeichnung === 'Checkout' && mAc.zaehlt === false
  && mAc.coPresenters.map(c => c.username).join() === 'bo', [mA.presenting, mA.formate]);
// Max = Pflicht 1 Vortrag (4) + 2x Zuhoeren (je 2) = 8; zaehlten die beiden Checkouts mit, kaemen
// sie als freiwillige Vortraege dazu (16) und brachten 4 Flammen.
pruefe('C3 /mine ada: Flammen nur vom Talk (3 von 8)',
  mA.trophies.earned === 3 && mA.trophies.max === 8, mA.trophies);
pruefe('C4 /mine bo: Mit-Vortrag im Checkout unter formate, die zaehlende "Präsentation" unter presenting (mit Bezeichnung)',
  mB.presenting.map(x => x.id + ':' + (x.bezeichnung || '')).join() === `${tPs}:Präsentation`
  && mB.formate.presenting.map(x => x.id + ':' + !!x.alsMitVortrag).join() === `${tCs}:true` && mB.trophies.earned === 2, [mB.presenting, mB.formate, mB.trophies]);
pruefe('C5 /mine cleo: Zuhoeren im Checkout unter formate.invitations, Flammen nur vom Talk',
  mC.invitations.map(x => x.session_id).join() === String(tNs) && mC.formate.invitations.map(x => x.session_id).join() === String(tCs)
  && mC.trophies.earned === 2, [mC.invitations, mC.formate, mC.trophies]);
const altHj = await slot('2025-03-10', '10:45', { fmt: FORMAT, hj: '2425_2' }); await buche(altHj, P.eva, 'Alt');
const mE = await mine('eva');
pruefe('C6 ein Halbjahr mit nur einem Checkout bringt keine Pflicht (kein unerreichbares Maximum)',
  !('2425_2' in mE.trophies.byHalbjahr) && mE.formate.presenting.length === 1, mE.trophies);
const rang = async n => (await srv.rufe('get', '/api/leaderboard', { session: S(n) })).body.ich.teile.talks.mathe;
const rA = await rang('ada'), rB = await rang('bo'), rC = await rang('cleo');
pruefe('C7 Rangliste: Checkout-Flammen zaehlen nicht, die "Präsentation" schon', rA.earned === 3 && rB.earned === 2 && rC.earned === 2, [rA, rB, rC]);
const hjVon = async name => {
  const u = (await srv.rufe('get', '/api/admin/halbjahr-uebersicht', { session: A() })).body.students.find(s => s.username === name);
  return ((u.byHalbjahr[HJ] || {}).bySubject || {}).mathe || {};
};
const hA = await hjVon('ada'), hB = await hjVon('bo'), hC = await hjVon('cleo');
pruefe('C8 Halbjahr-Uebersicht (auch fuers Tool): der Checkout steht nicht in byHalbjahr (Zahlen, talkDetails), die "Präsentation" zaehlt',
  hA.talksPresented === 1 && hA.talkDetails.length === 1 && hA.talkDetails[0].thema === 'Brüche'
  && hB.talksPresented === 1 && hB.talkDetails.map(x => x.thema).join() === 'Plakat'
  && hC.talksListened === 1 && hC.talkDetails.length === 1, [hA, hB, hC]);
const meinC = (await srv.rufe('get', '/api/my-halbjahr', { session: S('cleo') })).body.byHalbjahr[HJ].bySubject.mathe;
pruefe('C9 Mein Halbjahr ebenso', meinC.talksListened === 1 && meinC.talkDetails.length === 1, meinC);
const liste = (await srv.rufe('get', '/api/admin/talking-slots', { session: A(), query: { typ: 'talk', subject: 'mathe' } })).body;
pruefe('C10 Talks-Reiter: der Checkout steht drin (zum Bewerten), mit Format und Grenzen',
  liste.find(s => s.id === tC).bezeichnung === 'Checkout' && liste.find(s => s.id === tC).zaehlt === false
  && liste.find(s => s.id === tC).maxVortragende === 3 && liste.find(s => s.id === tN).bezeichnung === null
  && liste.find(s => s.id === tN).zaehlt === true && liste.find(s => s.id === tN).minZuhoerende === null);
// Offene Einladung zum Mit-Vortrag in einem Checkout: braucht eine Antwort, auch wenn er nicht zaehlt.
const offenC = await slot(T[2], '10:45', { fmt: FORMAT }); const offenS = await buche(offenC, P.dan, 'Gemeinsam');
await einl(offenS, P.fin, 'vortrag', 'eingeladen');
const mF = await mine('fin');
// (fin ist aus B4 auch dort noch zum Mit-Vortrag eingeladen)
pruefe('C11 offene Einladung zum Mit-Vortrag im Checkout: steht unter mitVortragOffen (mit Bezeichnung)',
  mF.mitVortragOffen.map(x => x.id).sort().join() === [offenS, b7.body.sessionId].sort().join()
  && mF.mitVortragOffen.find(x => x.id === offenS).bezeichnung === 'Checkout' && mF.presenting.length === 0, mF.mitVortragOffen);

// ── D) "Bitte neu buchen" ────────────────────────────────────────────────────
const nbZahl = async () => (await eins(`SELECT count(*)::int AS n FROM talk_nachbuchen`)).n;
const stC = await slot(T[3], '10:45', { fmt: FORMAT }); const stCs = await buche(stC, P.eva, 'Weg');
r = await srv.rufe('delete', '/api/admin/talking-sessions/:id', { session: A(), params: { id: stCs }, body: { nachbuchen: [P.eva] } });
pruefe('D1 Checkout stornieren mit Haken: keine Aufforderung (zaehlt nicht)', r.code === 200 && await nbZahl() === 0, r.body);
const stE = await slot(T[3], '11:00', { fmt: FORMAT }); const stEs = await buche(stE, P.eva, 'Krank'); await einl(stEs, P.fin, 'vortrag');
r = await srv.rufe('post', '/api/admin/talking-sessions/:id/entschuldigt', { session: A(), params: { id: stEs }, body: { nachbuchen: true } });
pruefe('D2 🤒 im Checkout mit Haken: keine Aufforderung', r.code === 200 && await nbZahl() === 0, r.body);
const stN = await slot(T[3], '12:30'); const stNs = await buche(stN, P.eva, 'Talk weg');
r = await srv.rufe('delete', '/api/admin/talking-sessions/:id', { session: A(), params: { id: stNs }, body: { nachbuchen: [P.eva] } });
const offenNb = async () => (await srv.rufe('get', '/api/admin/nachbuchen', { session: A(), query: { subject: 'mathe' } })).body.map(x => x.username);
const nbVor = await offenNb();
const neuC = await slot(T[4], '10:45', { fmt: FORMAT }); await buche(neuC, P.eva, 'Ersatz?');
const nbC = await offenNb();
const neuP = await slot(T[4], '11:00', { fmt: { ...FORMAT, bezeichnung: 'Präsentation', zaehlt: true } }); await buche(neuP, P.eva, 'Ersatz');
const nbP = await offenNb();
pruefe('D3 ein normaler Talk: Aufforderung; ein Checkout erledigt sie nicht, ein Format, das zaehlt, schon',
  JSON.stringify([nbVor, nbC, nbP]) === JSON.stringify([['eva'], ['eva'], []]), [nbVor, nbC, nbP]);

// ── E) Bearbeiten ────────────────────────────────────────────────────────────
const resch = (id, body) => srv.rufe('post', '/api/admin/talking-slots/:id/reschedule',
  { session: A(), params: { id }, body: { ort: 'R1', halbjahr: HJ, dauer: 15, ...body } });
const datumVon = async id => (await eins(`SELECT to_char(datum,'YYYY-MM-DD') AS d, uhrzeit FROM talking_slots WHERE id=$1`, [id]));
const tNd = await datumVon(tN);
r = await resch(tN, { datum: tNd.d, uhrzeit: tNd.uhrzeit, format: { ...FORMAT, bezeichnung: 'Checkout' } });
const nachUm = [(await rang('ada')).earned, (await mine('cleo')).trophies.earned, (await hjVon('ada')).talksPresented || 0];
const flammenTN = (await eins(`SELECT pokale, presented_status AS s FROM talking_sessions WHERE id=$1`, [tNs]));
pruefe('E1 bewerteter Talk -> Checkout (zaehlt nicht): faellt aus allen Uebersichten, die Bewertung bleibt gespeichert',
  r.code === 200 && JSON.stringify(nachUm) === '[0,0,0]' && flammenTN.pokale === 3 && flammenTN.s === 'erledigt', [r.body, nachUm, flammenTN]);
r = await resch(tN, { datum: tNd.d, uhrzeit: tNd.uhrzeit, format: null });
const zurueck = [(await rang('ada')).earned, (await mine('cleo')).trophies.earned, (await hjVon('ada')).talksPresented];
pruefe('E2 ... und zurueck (format null): wieder ein normaler Talk, alles zaehlt wie vorher',
  r.code === 200 && JSON.stringify(zurueck) === '[3,2,1]'
  && JSON.stringify(await formatVon(tN)) === JSON.stringify({ bezeichnung: null, zaehlt: true, minV: null, maxV: null, minZ: null, maxZ: null, typ: 'talk' }), zurueck);
await resch(tC, { datum: GESTERN, uhrzeit: '10:45' });
pruefe('E3 ohne "format": bleibt, wie es ist', JSON.stringify(await formatVon(tC)) === JSON.stringify({ bezeichnung: 'Checkout', zaehlt: false, minV: 1, maxV: 3, minZ: 0, maxZ: 0, typ: 'talk' }));
const fb = await slot(T[2], '08:45', { typ: 'input' });
const e4 = await resch(fb, { datum: T[2], uhrzeit: '08:45', format: FORMAT });
const e5 = await resch(fb, { datum: T[2], uhrzeit: '08:45', format: null });
const e6 = await resch(tC, { datum: GESTERN, uhrzeit: '10:45', format: { ...FORMAT, maxZuhoerende: 99 } });
pruefe('E4 Fachbuero bekommt kein Format (400), "null" laesst es unberuehrt; ungueltige Grenzen: 400, nichts geaendert',
  e4.code === 400 && e4.body.error === 'Ein anderes Format gibt es nur bei Talks.' && e5.code === 200 && (await formatVon(fb)).bezeichnung === null
  && e6.code === 400 && (await formatVon(tC)).maxZ === 0, [e4.body, e5.body, e6.body]);

// ── F) Vorschlaege, oeffentliche Woche ───────────────────────────────────────
await slot(T[0], '13:00', { fmt: { ...FORMAT, bezeichnung: 'Lesung' }, fach: F.englisch });
const xKl = await eins(`INSERT INTO talking_slots (klasse, datum, uhrzeit, halbjahr, typ, subject_id, bezeichnung, zaehlt) VALUES ('M1M2',$1,'08:45','2627_1','talk',$2,'Fremd',false) RETURNING id`, [T[0], F.mathe]);
const vor = (await srv.rufe('get', '/api/admin/talk-formate', { session: A(), query: { subjectId: F.mathe } })).body;
pruefe('F1 Vorschlaege: die Bezeichnungen des Fachs (eigene Lerngruppe), zuletzt benutzte zuerst, mit den Einstellungen vom letzten Mal',
  JSON.stringify(vor.map(v => v.bezeichnung)) === JSON.stringify(['Präsentation', 'Checkout', 'Check out'])
  && vor[0].zaehlt === true && vor[0].maxZuhoerende === 6 && vor[1].zaehlt === false && vor[1].maxVortragende === 3, vor);
const vorX = (await srv.rufe('get', '/api/admin/talk-formate', { session: A(LBX, 'M1M2'), query: { subjectId: F.mathe } })).body;
const vorFehlt = await srv.rufe('get', '/api/admin/talk-formate', { session: A(), query: {} });
pruefe('F2 ... andere Lerngruppe sieht nur ihre; ohne Fach 400', JSON.stringify(vorX.map(v => v.bezeichnung)) === '["Fremd"]' && vorFehlt.code === 400, [vorX, vorFehlt.body]);
const montag = seite.lauf(`(() => { const d = new Date(); d.setHours(0,0,0,0); const t = d.getDay(); d.setDate(d.getDate() - ((t + 6) % 7));
  if (t === 6 || t === 0) d.setDate(d.getDate() + 7); return lwDateStr(d); })()`);
const pw = await slot(montag, '14:00', { fmt: FORMAT });
const pub = (await srv.rufe('get', '/api/public/week', {})).body.slots;
const pubDb = [];
for (const s of pub) pubDb.push((await formatVon(s.id)).bezeichnung);
pruefe('F3 oeffentliche Woche: Bezeichnung dabei (fuer die Tagesseiten), sonst null - je Termin wie gespeichert',
  pub.find(s => s.id === pw).bezeichnung === 'Checkout' && pub.every((s, i) => s.bezeichnung === pubDb[i]), [pub, pubDb]);

// ── P) Seite: Lernbegleitung ─────────────────────────────────────────────────
let wer = { userId: LB, username: 'lb', role: 'admin', klasse: 'M3M4', superAdmin: false, defaultSubjectId: F.mathe };
let offen = 0;
const netz = [];
const serverFetch = srv.fetchFuer(() => ({ userId: wer.userId, role: wer.role, klasse: wer.klasse }));
seite.kontext.fetch = async (url, opt = {}) => {
  netz.push({ url, method: opt.method || 'GET', body: opt.body ? JSON.parse(opt.body) : null });
  offen++; try { return await serverFetch(url, opt); } finally { offen--; }
};
const meldungen = [];
seite.kontext.alert = t2 => meldungen.push(String(t2));
seite.kontext.confirm = () => true;
const ruhe = async () => { do { await new Promise(r2 => setTimeout(r2, 5)); } while (offen > 0); await new Promise(r2 => setTimeout(r2, 5)); };
const lauf = (code, werte) => seite.lauf(code, werte);
const el = id => seite.element(id);
const wert = id => String(el(id).value);
await lauf(`me = __werte.me; activeSubject = 'mathe'; subjectsMeta = []; loadSubjectsMeta()`, { me: wer }); await ruhe();
const gesendet = pfad => netz.filter(n => n.url === pfad && n.body).pop().body;

await lauf('openTalkingSlotModal()'); await ruhe();
const box = el('tslot-format-box').innerHTML;
// Ein neues Format startet mit nur der buchenden Person (Wunsch 2026-12-03, Checkouts) - nicht
// mehr mit den Grenzen des Fachs (hier 1-2 / 2-5).
pruefe('P1 Anlegen: Haken "Anderes Format" aus, Felder versteckt, vorbelegt nur die buchende Person (1-1 / 0-0), Vorschlaege geladen',
  !el('tslot-format').checked && el('tslot-format-felder').style.display === 'none'
  && box.includes('✨ Anderes Format statt „Talk“ (z.B. Checkout)') && box.includes('Zählt für die Talk-Übersicht des Fachs')
  && ['minv', 'maxv', 'minz', 'maxz'].map(k => wert('tslot-format-' + k)).join() === '1,1,0,0' && !el('tslot-format-zaehlt').checked
  && el('tslot-format-liste').innerHTML === '<option value="Präsentation"></option><option value="Checkout"></option><option value="Check out"></option>',
  [box, el('tslot-format-liste').innerHTML]);
el('tslot-datum').value = U[0]; el('tslot-uhrzeit').value = '08:45';
await lauf('submitTalkingSlot()'); await ruhe();
pruefe('P2 ohne Haken: gesendet wie bisher (kein "format"), ein normaler Talk', !('format' in gesendet('/api/admin/talking-slots'))
  && (await eins(`SELECT bezeichnung FROM talking_slots WHERE datum=$1 AND uhrzeit='08:45'`, [U[0]])).bezeichnung === null, gesendet('/api/admin/talking-slots'));
await lauf('openTalkingSlotModal()'); await ruhe();
el('tslot-format').checked = true; lauf(`talkFormatUmschalten('tslot')`);
const sichtbar = el('tslot-format-felder').style.display;
el('tslot-datum').value = U[0]; el('tslot-uhrzeit').value = '09:00';
await lauf('submitTalkingSlot()'); await ruhe();
const leerMeldung = meldungen.pop();
el('tslot-format-name').value = 'checkout'; lauf(`talkFormatVorschlag('tslot')`);
pruefe('P3 Haken an: Felder da; leere Bezeichnung -> Meldung, nichts gesendet; ein Vorschlag setzt seine Einstellungen ein',
  sichtbar === 'block' && leerMeldung === 'Bitte eine Bezeichnung für das Format angeben (z.B. Checkout).'
  && ['minv', 'maxv', 'minz', 'maxz'].map(k => wert('tslot-format-' + k)).join() === '1,3,0,0' && !el('tslot-format-zaehlt').checked,
  [sichtbar, leerMeldung, ['minv', 'maxv', 'minz', 'maxz'].map(k => wert('tslot-format-' + k))]);
el('tslot-format-name').value = 'Checkout'; el('tslot-format-maxv').value = '4'; el('tslot-format-zaehlt').checked = true;
el('tslot-format-minz').value = '3';
await lauf('submitTalkingSlot()'); await ruhe();
const verdreht = meldungen.pop();
el('tslot-format-minz').value = '0';
await lauf('submitTalkingSlot()'); await ruhe();
const p4 = await eins(`SELECT id, bezeichnung, zaehlt, max_vortragende AS v FROM talking_slots WHERE datum=$1 AND uhrzeit='09:00'`, [U[0]]);
pruefe('P4 Zuhoerende "von" ueber "bis" -> Meldung; dann gesendet und gespeichert (Checkout, zaehlt, bis 4 Vortragende)',
  verdreht === 'Zuhörende: 0 bis 50, und „von“ nicht über „bis“.'
  && JSON.stringify(gesendet('/api/admin/talking-slots').format) === JSON.stringify({ bezeichnung: 'Checkout', zaehlt: true, minVortragende: 1, maxVortragende: 4, minZuhoerende: 0, maxZuhoerende: 0, flammenVortrag: null, flammenZuhoeren: null })
  && p4.bezeichnung === 'Checkout' && p4.zaehlt === true && p4.v === 4, [verdreht, gesendet('/api/admin/talking-slots'), p4]);

// Woche (Lernbegleitung): Kacheln, Bündel, Bearbeiten
const zeigeWoche = async n => { await lauf(`_awWoche = ${n}; loadCalendar()`); await ruhe(); return el('cal-adminweek').innerHTML; };
const kreuz = await slot(U[1], '08:45', { fmt: { ...FORMAT, bezeichnung: '<b>X</b>' } });
const aw = await zeigeWoche(2);
pruefe('P5 Admin-Woche: an der Kachel "Checkout" statt "Talk", der normale Talk unveraendert, Bezeichnung escaped',
  aw.includes('<span class="lw-typ">Checkout</span>') && aw.includes('<span class="lw-typ">Talk</span>')
  && aw.includes('<span class="lw-typ">&lt;b&gt;X&lt;/b&gt;</span>') && !aw.includes('<b>X</b>'), aw);
const serien = JSON.parse(lauf(`JSON.stringify(lwSerien(__werte.l, () => true).map(g => g.length || (g.termine || []).length || 1))`, {
  l: [{ id: 1, subjectId: 1, typ: 'talk', uhrzeit: '08:45', dauer: 15, slotThema: '' },
      { id: 2, subjectId: 1, typ: 'talk', uhrzeit: '09:00', dauer: 15, slotThema: '', bezeichnung: 'Checkout' },
      { id: 3, subjectId: 1, typ: 'talk', uhrzeit: '09:15', dauer: 15, slotThema: '', bezeichnung: 'Checkout' }] }));
pruefe('P6 Wochenraster buendelt Checkout und Talk nicht zusammen', serien.length === 2, serien);
lauf(`openTalkingSlotEditModal(${p4.id}, 'calendar')`); await ruhe();
pruefe('P7 Bearbeiten eines Checkouts: Haken an, Werte des Termins', el('tsedit-format').checked && wert('tsedit-format-name') === 'Checkout'
  && el('tsedit-format-zaehlt').checked && ['minv', 'maxv', 'minz', 'maxz'].map(k => wert('tsedit-format-' + k)).join() === '1,4,0,0'
  && el('tsedit-format-liste').innerHTML.includes('<option value="Checkout"></option>'));
el('tsedit-format-zaehlt').checked = false; el('tsedit-format-maxz').value = '3';
await lauf('submitTalkingSlotEdit()'); await ruhe();
const reschBody = () => netz.filter(n => n.url.endsWith('/reschedule')).pop().body;
// Zaehlt es nicht mehr, kommen die Flammen-Felder dazu - vorbelegt mit 2 und 0 (Wunsch 2026-12-04).
pruefe('P8 ... aendern: zaehlt nicht mehr, bis 3 Zuhoerende (Flammen 2/0)', JSON.stringify(reschBody().format) === JSON.stringify({ bezeichnung: 'Checkout', zaehlt: false, minVortragende: 1, maxVortragende: 4, minZuhoerende: 0, maxZuhoerende: 3, flammenVortrag: 2, flammenZuhoeren: 0 })
  && JSON.stringify(await formatVon(p4.id)) === JSON.stringify({ bezeichnung: 'Checkout', zaehlt: false, minV: 1, maxV: 4, minZ: 0, maxZ: 3, typ: 'talk' }), reschBody());
await zeigeWoche(2);
lauf(`openTalkingSlotEditModal(${p4.id}, 'calendar')`); await ruhe();
el('tsedit-format').checked = false; lauf(`talkFormatUmschalten('tsedit')`);
await lauf('submitTalkingSlotEdit()'); await ruhe();
pruefe('P9 Haken weg: wieder ein normaler Talk (format null)', reschBody().format === null && (await formatVon(p4.id)).bezeichnung === null
  && (await formatVon(p4.id)).zaehlt === true && (await formatVon(p4.id)).maxZ === null, reschBody());
const fbW = await slot(U[1], '12:30', { typ: 'input' });
await zeigeWoche(2);
lauf(`openTalkingSlotEditModal(${fbW}, 'calendar')`);
const fbBox = el('tsedit-format-box').innerHTML;
await lauf('submitTalkingSlotEdit()'); await ruhe();
pruefe('P10 Fachbuero bearbeiten: kein Format-Block, nichts davon gesendet', fbBox === '' && !('format' in reschBody()), [fbBox, reschBody()]);

// Talks-Reiter: Pille, Noch zu bewerten, Stornieren ohne "Bitte neu buchen"
await lauf(`loadTalkingAdmin()`); await ruhe();
const reiter = el('talking-admin').innerHTML;
pruefe('P11 Talks-Reiter: Pille "Checkout · zählt nicht" an der Terminkarte, "Präsentation" ohne Zusatz; Noch zu bewerten nennt das Format',
  reiter.includes('<span class="pill pill-purple" title="Anderes Format – zählt nicht für die Talk-Übersicht">Checkout · zählt nicht</span>')
  && reiter.includes('<span class="pill pill-purple" title="Anderes Format – zählt für die Talk-Übersicht">Präsentation</span>')
  && reiter.includes('<span class="tzb-was"><b>Checkout</b> · „Rückblick“ · 🎤 '), reiter.slice(0, 3000));
const ohneNb = JSON.parse(lauf(`JSON.stringify(nbPersonen(talkingAdminSlots.find(s => s.id === ${tC})))`));
const mitNb = JSON.parse(lauf(`JSON.stringify(nbPersonen(talkingAdminSlots.find(s => s.id === ${tN})))`));
lauf(`stornoTalk(talkingAdminSlots.find(s => s.id === ${tC}), () => {})`);
pruefe('P12 Stornieren eines Checkouts: kein "Bitte neu buchen" (keine Personen), beim Talk wie bisher',
  ohneNb.length === 0 && mitNb.map(p => p.name).join() === 'ada,cleo' && el('storno-nb').style.display === 'none', [ohneNb, mitNb]);
lauf(`closeModal('modal-storno')`);

// ── S) Seite: Schueler:innen ─────────────────────────────────────────────────
wer = { userId: P.eva, username: 'eva', role: 'student', klasse: 'M3M4' };
await lauf(`me = __werte.me; loadCalendar()`, { me: wer }); await ruhe();
const freiC = await slot(U[2], '10:45', { fmt: FORMAT });
await lauf(`loadCalendar()`); await ruhe();
lauf(`openCalBookModal(${freiC})`);
const auswahl = el('calbook-talk-auswahl').innerHTML;
pruefe('S1 Kalender-Buchen am Checkout: Titel mit Bezeichnung, nichts zum Zuhoeren (auch kein "schon 0 eingeladen"), Mit-Vortrag bis 2 weitere',
  el('calbook-title').textContent === '🎤 Mathe-Checkout anmelden' && !auswahl.includes('👂')
  && auswahl.includes('🎤 Ich möchte nicht alleine vortragen') && auswahl.includes('höchstens 2'), [el('calbook-title').textContent, auswahl]);
el('calbook-thema').value = 'Mein Rückblick';
await lauf('submitCalBook()'); await ruhe();
pruefe('S2 ... ohne Zuhoerende gebucht', gesendet('/api/talking-sessions').inviteeIds.length === 0
  && (await eins(`SELECT thema FROM talking_sessions WHERE slot_id=$1`, [freiC])).thema === 'Mein Rückblick', gesendet('/api/talking-sessions'));
lauf(`openCalBookModal(${normal})`);
pruefe('S3 ... am normalen Talk wie bisher', el('calbook-title').textContent === '🎤 Mathe-Talk anmelden'
  && el('calbook-talk-auswahl').innerHTML.includes('👂 Wen lädst du zum Zuhören ein? <span style="font-weight:500;">(2–5)</span>'));
lauf(`closeModal('modal-cal-book')`);
wer = { userId: P.ada, username: 'ada', role: 'student', klasse: 'M3M4' };
await lauf(`me = __werte.me; activeSubject = 'mathe'; loadTalkingStudent()`, { me: wer }); await ruhe();
const tr = el('talking-student').innerHTML;
const vorFormate = tr.split('Weitere Formate')[0];
pruefe('S4 Talks-Reiter: der Checkout steht unter "Weitere Formate" (zaehlt nicht), oben nur der Talk (1/1 gehalten)',
  tr.includes('Weitere Formate <span style="font-weight:500;font-size:13px;">· zählen nicht für die Mathe-Talks</span>')
  && tr.includes('<div class="tsum-field-value">Checkout <span class="tsum-empty">· zählt nicht</span></div>')
  && !vorFormate.includes('Rückblick') && tr.split('Weitere Formate')[1].includes('Rückblick')
  && vorFormate.includes('🎤 1/1 gehalten') && vorFormate.includes('Brüche'), tr);
wer = { userId: P.dan, username: 'dan', role: 'student', klasse: 'M3M4' };
await lauf(`me = __werte.me; loadTalkingStudent()`, { me: wer }); await ruhe();
lauf(`openInviteMoreModal(${offenS})`);
const nachlad = el('tinvite-classmates').innerHTML;
pruefe('S5 Nachladen am eigenen Checkout (aus "Weitere Formate"): Grenzen des Termins - kein Zuhoeren, noch 1 weitere:r Vortragende:r',
  !nachlad.includes('👂') && nachlad.includes('noch höchstens 1'), nachlad);
lauf(`closeModal('modal-talking-invite')`);
wer = { userId: P.fin, username: 'fin', role: 'student', klasse: 'M3M4' };
await lauf(`me = __werte.me; loadTalkingStudent()`, { me: wer }); await ruhe();
pruefe('S6 offene Einladung zum Mit-Vortrag im Checkout: Banner nennt das Format',
  el('talking-student').innerHTML.includes('<strong>dan</strong> möchte mit dir vortragen (Checkout): „Gemeinsam“'));
// Talks-Reiter-Buchen: die Auswahl folgt dem gewaehlten Termin
wer = { userId: P.eva, username: 'eva', role: 'student', klasse: 'M3M4' };
await lauf(`me = __werte.me; loadTalkingStudent()`, { me: wer }); await ruhe();
lauf('openBookSessionModal()');
const optionen = el('tbook-slot').innerHTML;
const vorher = el('tbook-classmates').innerHTML;
el('tbook-slot').value = String(vier);
lauf('tbookAuswahlNeu()');
const nachher = el('tbook-classmates').innerHTML;
el('tbook-slot').value = String(normal);
lauf('tbookAuswahlNeu()');
pruefe('S7 Talks-Reiter-Buchen: Checkout mit Bezeichnung in der Liste; Termin gewechselt -> Auswahl nach seinen Grenzen',
  optionen.includes('>Checkout · ') && vorher.includes('(2–5)') && !nachher.includes('👂')
  && el('tbook-classmates').innerHTML.includes('(2–5)'), [optionen, nachher]);
lauf(`closeModal('modal-talking-book')`);
pruefe('S8 keine Fehlermeldung unterwegs', meldungen.length === 0, meldungen);

// ── Q) Oeffentliche Tagesseite ───────────────────────────────────────────────
const tag = lies('public/tag.html');
pruefe('Q1 Tagesseite: Bezeichnung (escaped) statt "Talk"', tag.includes("var typ = s.typ === 'input' ? 'Fachbüro' : esc(s.bezeichnung || 'Talk');"));

console.log(`\n${ok} Pruefungen ok`);
process.exit(0);
