// Konto einer Schueler:in loeschen (2026-12-24): was an ihren Talks und Fachbueros den ANDEREN gehoert -
// Zusagen, Teilnahmen, Flammen -, bleibt. Bis dahin loeschte die Datenbank mit dem Konto jede Buchung
// samt aller Einladungen (ON DELETE CASCADE), und Zuhoerende verloren still ihre Flammen.
// Echter Server (server_im_test, pglite) und echte Seite (seite_im_test):
//  V vergangene Talks · K kommende · F Fachbuero · R Rechte und Fehlerweg · S Seite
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
const neu = async (name, rolle = 'student', klasse = 'M3M4') => (await eins(
  `INSERT INTO users (username, password_hash, klasse, role, created_at) VALUES ($1,'x',$2,$3, NOW() - INTERVAL '2 years') RETURNING id`,
  [name, klasse, rolle])).id;
const LB = await neu('lb', 'admin'), LB2 = await neu('lb2', 'admin');
const P = {};
for (const n of ['ada', 'bo', 'cleo', 'dan', 'eva', 'fin']) P[n] = await neu(n);
const A = { userId: LB, role: 'admin', klasse: 'M3M4' };
const S = n => ({ userId: P[n], role: 'student', klasse: 'M3M4' });

const tagIso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const tag = n => { const d = new Date(); d.setDate(d.getDate() + n); return tagIso(d); };
const hj = (() => { const h = new Date(), m = h.getMonth() + 1, y = h.getFullYear(), s = m >= 8 ? y : y - 1;
  return String(s).slice(-2) + String(s + 1).slice(-2) + '_' + (m >= 8 || m === 1 ? 1 : 2); })();
let stunde = 0;
const buchung = async (presenter, thema, tage, { typ = 'talk', st = 'ausstehend', pk = 0 } = {}) => {
  const n = stunde++;
  const slot = (await eins(`INSERT INTO talking_slots (klasse, datum, uhrzeit, ort, halbjahr, admin_id, typ, dauer, subject_id, thema)
    VALUES ('M3M4',$1,$2,'R1',$3,$4,$5,5,$6,'') RETURNING id`,
    [tag(tage), `${String(7 + n % 12).padStart(2, '0')}:${String(5 * Math.floor(n / 12)).padStart(2, '0')}`, hj, LB, typ, F.mathe])).id;
  return { slot, sess: (await eins(`INSERT INTO talking_sessions (slot_id, presenter_id, thema, presented_status, pokale, quality_emoji)
    VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`, [slot, presenter, thema, st, pk, pk ? '🤩' : null])).id };
};
const einl = async (b, name, { rolle = 'zuhoeren', status = 'angenommen', st = 'ausstehend', pk = 0, e = null } = {}) => (await eins(
  `INSERT INTO talking_invitations (session_id, listener_id, status, rolle, attended_status, pokale, quality_emoji)
   VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`, [b.sess, P[name], status, rolle, st, pk, e])).id;
const buch = b => eins(`SELECT presenter_id AS p, presented_status AS st, pokale, quality_emoji AS e, thema FROM talking_sessions WHERE id=$1`, [b.sess]);
const zeile = id => eins(`SELECT * FROM talking_invitations WHERE id=$1`, [id]);
const loesche = (id, session = A) => srv.rufe('delete', '/api/admin/student/:id', { session, params: { id } });
const rang = async () => Object.fromEntries((await srv.rufe('get', '/api/leaderboard', { session: A })).body.rows.map(z => [z.username, [z.pokale, z.ownMax, z.teile]]));
const meine = async n => (await srv.rufe('get', '/api/talking-sessions/mine', { session: S(n), query: {} })).body;
const halbjahr = async n => (await srv.rufe('get', '/api/my-halbjahr', { session: S(n), query: {} })).body;
const gleich = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// ── Bestand ──────────────────────────────────────────────────────────────────
// ada bucht: V1 gehalten, mit bo, gehoert von cleo (🔥🔥) und dan (noch nicht bewertet), eva hat abgesagt
const v1 = await buchung(P.ada, 'Bruchrechnen', -1, { st: 'erledigt', pk: 3 });
const v1bo = await einl(v1, 'bo', { rolle: 'vortrag', st: 'erledigt', pk: 4, e: '🌟' });
const v1cleo = await einl(v1, 'cleo', { st: 'erledigt', pk: 2, e: '👍' });
const v1dan = await einl(v1, 'dan');
const v1eva = await einl(v1, 'eva', { status: 'abgelehnt' });
const v2 = await buchung(P.ada, 'Allein gehalten', -2, { st: 'erledigt', pk: 2 });          // niemand sonst
const v3 = await buchung(P.ada, 'Nur Absagen', -2);
await einl(v3, 'eva', { status: 'abgelehnt' });
const v4 = await buchung(P.ada, 'Ohne Mitvortrag', -3, { st: 'erledigt', pk: 1 });          // nur Zuhoerende
const v4cleo = await einl(v4, 'cleo', { st: 'erledigt', pk: 1 });
const h1 = await buchung(P.ada, 'Heute schon gewesen', 0);                                   // heute, noch nicht bewertet
const h1dan = await einl(h1, 'dan');
// kommende
const k1 = await buchung(P.ada, 'Zu zweit', 3);
const k1bo = await einl(k1, 'bo', { rolle: 'vortrag' }), k1cleo = await einl(k1, 'cleo');
const k2 = await buchung(P.ada, 'Prismen', 4);
await einl(k2, 'cleo'); await einl(k2, 'dan', { status: 'eingeladen' }); await einl(k2, 'eva', { status: 'abgelehnt' });
const k3 = await buchung(P.ada, 'Bo hat nicht geantwortet', 5);
await einl(k3, 'bo', { rolle: 'vortrag', status: 'eingeladen' });
const k4 = await buchung(P.ada, 'Niemand eingeladen', 6);
const k5 = await buchung(P.ada, 'Lernbegleitung krank', 7);
await einl(k5, 'fin'); await db.query(`UPDATE talking_slots SET ausfall=NOW() WHERE id=$1`, [k5.slot]);
// Fachbuero
const f1 = await buchung(P.ada, 'FaBü zu zweit', 3, { typ: 'input' });
const f1cleo = await einl(f1, 'cleo');
const f2 = await buchung(P.ada, 'FaBü allein', 4, { typ: 'input' });
const f3 = await buchung(null, 'FaBü eingetragen', 5, { typ: 'input' });
await einl(f3, 'ada');
const f4 = await buchung(P.ada, 'FaBü gewesen', -1, { typ: 'input', st: 'erledigt', pk: 1 });
const f4cleo = await einl(f4, 'cleo', { st: 'erledigt', pk: 1 });
// ada hoert bei bo zu; ein Talk ganz ohne ada
const z1 = await buchung(P.bo, 'Bei Bo', -1, { st: 'erledigt', pk: 4 });
const z1ada = await einl(z1, 'ada', { st: 'erledigt', pk: 2 }), z1dan = await einl(z1, 'dan', { st: 'erledigt', pk: 1 });
const x1 = await buchung(P.eva, 'Ohne ada', 3);
const x1fin = await einl(x1, 'fin');

const ruhe = ['bo', 'cleo', 'dan', 'eva', 'fin'];
const vorherRang = await rang(), vorherBo = await halbjahr('bo'), vorherCleo = await halbjahr('cleo'), vorherDan = await halbjahr('dan');
const vorherCleoMine = await meine('cleo');
const vorherZeilen = await Promise.all([v1bo, v1cleo, v1dan, v4cleo, h1dan, f1cleo, f4cleo, z1dan, x1fin, k1cleo].map(zeile));

// ── R) Rechte und Fehlerweg ──────────────────────────────────────────────────
const alles = async () => (await db.query(`SELECT (SELECT json_agg(s ORDER BY s.id) FROM talking_sessions s) AS s,
  (SELECT json_agg(i ORDER BY i.id) FROM talking_invitations i) AS i, (SELECT count(*)::int FROM users) AS u`)).rows[0];
const stand = await alles();
let r = await loesche(P.ada, { ...A, klasse: 'KLEIN' });
pruefe('R1 ein anderes Tandem kann nicht loeschen, nichts veraendert', r.code === 404 && gleich(await alles(), stand), r.body);
r = await loesche(LB2);
pruefe('R2 eine Lernbegleitung laesst sich hier nicht loeschen', r.code === 404 && gleich(await alles(), stand), r.body);
await db.exec(`CREATE FUNCTION nein() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'geht nicht'; END $$;
  CREATE TRIGGER nein BEFORE DELETE ON users FOR EACH ROW EXECUTE FUNCTION nein();`);
const altError = console.error; console.error = () => {};
r = await loesche(P.ada);
console.error = altError;
pruefe('R3 scheitert das Loeschen, bleibt ALLES wie vorher (eine Transaktion)', r.code === 500 && gleich(await alles(), stand), r.body);
await db.exec(`DROP TRIGGER nein ON users`);

// ── Loeschen ─────────────────────────────────────────────────────────────────
r = await loesche(P.ada);
pruefe('L1 das Konto ist weg', r.code === 200 && r.body.ok === true && !(await eins(`SELECT 1 FROM users WHERE id=$1`, [P.ada])), r.body);
const antwort = r.body;
r = await loesche(P.ada);
pruefe('L2 ein zweites Mal: 404', r.code === 404, r.body);

// ── V) Vergangene Talks ──────────────────────────────────────────────────────
const nachher = await Promise.all([v1bo, v1cleo, v1dan, v4cleo, h1dan, f1cleo, f4cleo, z1dan, x1fin, k1cleo].map(zeile));
pruefe('V1 alle Zusagen und Bewertungen der anderen sind unveraendert da', gleich(nachher, vorherZeilen), nachher);
let b = await buch(v1);
pruefe('V2 der gehaltene Talk steht noch - ohne Person und ohne ihre Bewertung', b && b.p === null && b.st === 'ausstehend' && b.pokale === 0 && b.e === null && b.thema === 'Bruchrechnen', b);
const nachherRang = await rang();
// Das Erreichbare sinkt nur bei cleo - um den kommenden Talk, der ausfaellt (Zuhoeren: 2).
pruefe('V3 Rangliste: alle anderen haben genau dieselben Flammen', !('ada' in nachherRang) && vorherRang.cleo[0] === 4 && vorherRang.bo[0] === 8
  && ruhe.every(n => nachherRang[n][0] === vorherRang[n][0] && nachherRang[n][1] === vorherRang[n][1] - (n === 'cleo' ? 2 : 0)), [vorherRang, nachherRang]);
pruefe('V4 ein Talk ohne sonst jemanden geht mit, der Termin steht frei', !(await buch(v2)) && !(await buch(v3)) && !!(await eins(`SELECT 1 FROM talking_slots WHERE id=$1`, [v2.slot])));
pruefe('V5 ein Talk von heute, noch nicht bewertet: bleibt fuer die Zuhoerende', !!(await buch(h1)));
const cleoMine = await meine('cleo');
pruefe('V6 cleo sieht beide gehoerten Talks weiter in der eigenen Liste', cleoMine.invitations.filter(i => i.attendedStatus === 'erledigt').length === 2
  && cleoMine.trophies.earned === vorherCleoMine.trophies.earned && cleoMine.invitations.find(i => i.session_id === v1.sess).presenter_username === null, cleoMine.invitations);
// "Mein Halbjahr": was war, steht unveraendert da - nur der Name von ada fehlt.
const gewesen = h => h.byHalbjahr[hj].bySubject.mathe;
const eintraege = h => ['talkDetails', 'inputDetails'].flatMap(k => (gewesen(h)[k] || []).filter(t => t.datum <= tag(0))
  .map(({ presenter, mit, ...rest }) => JSON.stringify(rest))).sort();
for (const [n, vor] of [['bo', vorherBo], ['dan', vorherDan], ['cleo', vorherCleo]]) {
  const nach = await halbjahr(n);
  pruefe(`V7 Mein Halbjahr von ${n}: dieselben gewesenen Eintraege, nirgends mehr „ada“`,
    eintraege(vor).length >= 2 && gleich(eintraege(nach), eintraege(vor)) && !/\bada\b/.test(JSON.stringify(nach)), [eintraege(vor), nach]);
}
r = await srv.rufe('post', '/api/admin/talking-invitations/:id/confirm-attended', { session: A, params: { id: v1dan }, body: { status: 'erledigt', pokale: 2 } });
pruefe('V8 dan laesst sich danach noch bewerten', r.code === 200 && (await zeile(v1dan)).pokale === 2, r.body);

// ── K) Kommende Talks ────────────────────────────────────────────────────────
b = await buch(k1);
pruefe('K1 wer mit vortraegt, uebernimmt die Buchung; cleo bleibt dabei', b && b.p === P.bo && !(await zeile(k1bo)) && !!(await zeile(k1cleo)), b);
pruefe('K2 traegt sonst niemand vor, faellt der Talk aus und der Termin ist frei', !(await buch(k2)) && !(await buch(k3)) && !(await buch(k4)) && !(await buch(k5))
  && (await eins(`SELECT count(*)::int AS n FROM talking_slots WHERE id = ANY($1)`, [[k2.slot, k3.slot, k4.slot, k5.slot]])).n === 4);
pruefe('K3 die Antwort nennt die ausgefallenen Talks mit den Eingeladenen (ohne Absagen, ohne schon Ausgefallenes)',
  antwort.ausgefallen.length === 2 && antwort.ausgefallen[0].thema === 'Prismen' && antwort.ausgefallen[0].datum === tag(4)
  && gleich(antwort.ausgefallen[0].leute, ['cleo', 'dan']) && gleich(antwort.ausgefallen[1].leute, ['bo']), antwort);

// ── F) Fachbuero ─────────────────────────────────────────────────────────────
b = await buch(f1);
pruefe('F1 kommendes Fachbuero findet mit den anderen statt', b && b.p === null && !!(await zeile(f1cleo)), b);
pruefe('F2 niemand sonst eingetragen: der Termin ist wieder frei - auch ohne eigene Buchung', !(await buch(f2)) && !(await buch(f3)));
b = await buch(f4);
pruefe('F3 vergangenes Fachbuero: cleos Teilnahme und Flamme bleiben', b && b.p === null && (await zeile(f4cleo)).pokale === 1, b);
pruefe('F4 adas Zuhoeren bei bo ist weg, bos Talk unveraendert', !(await zeile(z1ada)) && (await buch(z1)).pokale === 4 && (await buch(z1)).p === P.bo);
pruefe('F5 ein Talk ohne ada bleibt unberuehrt', (await buch(x1)).p === P.eva);

// Terminkarte bearbeiten: das Thema eines stehen gebliebenen Talks gehoert weiter ihm.
const slotDaten = await eins(`SELECT to_char(datum,'YYYY-MM-DD') AS datum, uhrzeit FROM talking_slots WHERE id=$1`, [v4.slot]);
r = await srv.rufe('post', '/api/admin/talking-slots/:id/reschedule', { session: A, params: { id: v4.slot }, body: { ...slotDaten, ort: 'R2', dauer: 5, thema: 'Anderes' } });
pruefe('F6 Termin bearbeiten ueberschreibt das Thema eines stehen gebliebenen Talks nicht', r.code === 200 && (await buch(v4)).thema === 'Ohne Mitvortrag', [r.body, await buch(v4)]);

// ── S) Seite ─────────────────────────────────────────────────────────────────
const slots = (await srv.rufe('get', '/api/admin/talking-slots', { session: A, query: {} })).body;
const seite = ladeSeite();
const zuBewerten = seite.lauf(`talksZuBewerten(__werte.slots).map(s => s.thema)`, { slots });
pruefe('S1 „Noch zu bewerten“: der Talk von heute steht da (dan fehlt noch), der fertig bewertete nicht',
  zuBewerten.includes('Heute schon gewesen') && !zuBewerten.includes('Bruchrechnen'), zuBewerten);
const karte = seite.lauf(`talkPersonen(__werte.s).map(p => p.name)`, { s: slots.find(s => s.session_id === v1.sess) });
pruefe('S2 Terminkarte: nur die, die noch da sind', gleich([...karte].sort(), ['bo', 'cleo', 'dan', 'eva']), karte);

const uebersicht = seite.lauf(`subjects = __werte.f; buildTalkingPickerSummaryHtml(__werte.d, __werte.f[0])`,
  { d: cleoMine, f: (await srv.rufe('get', '/api/subjects', { session: S('cleo') })).body.filter(f => f.key === 'mathe') });
pruefe('S2b Startseite der Zuhoerenden: „Von: gelöschtes Konto“ bzw. nur, wer noch da ist', (uebersicht.match(/>gelöschtes Konto</g) || []).length === 1
  && uebersicht.includes('>bo</div>') && !uebersicht.includes('null'), uebersicht);
const fragen = [], meldungen = [], gesendet = [];
let antwortJetzt = [200, { ok: true, ausgefallen: antwort.ausgefallen }];
seite.kontext.fetch = async (url, o) => { gesendet.push((o && o.method || 'GET') + ' ' + url); return { ok: antwortJetzt[0] === 200, status: antwortJetzt[0], json: async () => antwortJetzt[1] }; };
seite.kontext.__frage = t => { fragen.push(t); return true; };
seite.kontext.__meldung = (t, a) => meldungen.push([t, a]);
seite.lauf(`rueckfrage = async t => __frage(t); meldung = (t, a) => __meldung(t, a); filterTable = () => {}; renderKlasseTable = () => {};
  allStudents = [{ id: 1, username: 'ada' }, { id: 2, username: 'bo' }];`);
await seite.lauf(`deleteStudent(1, 'ada')`);
pruefe('S3 die Frage sagt, was verloren geht und was den anderen bleibt', fragen.length === 1 && /Talks und Flammen von ada gehen verloren/.test(fragen[0]) && /behält die eigenen Flammen/.test(fragen[0]), fragen);
pruefe('S4 danach steht da, welche Talks ausfallen und wem man es sagen muss', gleich(gesendet, ['DELETE /api/admin/student/1']) && meldungen.length === 1
  && meldungen[0][1] !== 'fehler' && meldungen[0][0].includes('„Prismen“: cleo, dan') && meldungen[0][0].split('\n').length === 3
  && seite.lauf(`allStudents.length`) === 1, meldungen);
antwortJetzt = [200, { ok: true, ausgefallen: [] }]; meldungen.length = 0;
await seite.lauf(`deleteStudent(2, 'bo')`);
pruefe('S5 faellt nichts aus, kommt keine Meldung', meldungen.length === 0 && seite.lauf(`allStudents.length`) === 0, meldungen);
antwortJetzt = [500, { error: 'Serverfehler' }]; seite.lauf(`allStudents = [{ id: 3, username: 'cleo' }];`);
await seite.lauf(`deleteStudent(3, 'cleo')`);
pruefe('S6 scheitert es, bleibt die Zeile stehen und der Grund steht da', meldungen.length === 1 && meldungen[0][1] === 'fehler' && seite.lauf(`allStudents.length`) === 1, meldungen);

console.log(`\n${ok} Pruefungen bestanden.`);
process.exit(0);
