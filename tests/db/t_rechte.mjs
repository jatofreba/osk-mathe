// Rechte und Konten (Durchsicht 2026-12-23), Server gegen pglite:
//  - das Passwort eines Super-Admins setzt nur ein Super-Admin zurueck,
//  - Korrektur und Lerntheken-Freigabe nur fuer Schueler:innen des eigenen Tandems,
//  - geloeschte Konten sind sofort abgemeldet (Schnittstelle und /api/me),
//  - Mit-Admin loeschen geht auch mit Terminen/Bewertungen (vorher "Serverfehler"), mit Rueckfrage bei
//    kommenden Terminen; nichts geht verloren,
//  - unerwartete Fehler stehen im Server-Log, ohne Inhalte der Anfrage.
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

const CHEF = await neu('chef', 'admin', 'M3M4', true), LB = await neu('lb', 'admin'), LB2 = await neu('lb_zwei', 'admin');
const ADA = await neu('ada'), FREMD = await neu('fremd', 'student', 'M1M2');
const S = (id, role = 'admin', klasse = 'M3M4') => ({ userId: id, role, klasse });
const hash = async id => (await eins('SELECT password_hash AS h FROM users WHERE id=$1', [id])).h;

// ── A) Passwort einer Lernbegleitung zuruecksetzen ────────────────────────────
await db.query(`UPDATE users SET password_hash='alt'`);
const reset = (von, userId) => srv.rufe('post', '/api/admin/reset-admin-password', { session: S(von), body: { userId, newPassword: 'neu-1234' } });
let r = await reset(LB, CHEF);
pruefe('A1 normale Lernbegleitung: Passwort eines Super-Admins bleibt (403)', r.code === 403 && await hash(CHEF) === 'alt', r);
r = await reset(LB, LB2);
pruefe('A2 ... einer anderen Lernbegleitung geht weiter', r.code === 200 && await hash(LB2) !== 'alt', r);
const CHEF2 = await neu('chef_zwei', 'admin', 'M3M4', true); await db.query(`UPDATE users SET password_hash='alt' WHERE id=$1`, [CHEF2]);
r = await reset(CHEF, CHEF2);
pruefe('A3 Super-Admin darf es bei einem anderen Super-Admin', r.code === 200 && await hash(CHEF2) !== 'alt', r);
r = await reset(CHEF, CHEF);
pruefe('A4 das eigene nicht (dafuer gibt es Passwort aendern)', r.code === 404 && await hash(CHEF) === 'alt', r);

// ── B) fremdes Tandem ─────────────────────────────────────────────────────────
const korr = userId => srv.rufe('post', '/api/admin/korrektur', { session: S(LB), body: { userId, gruppe: 'Basis', status: 'bestanden', lerntheke: 'kreise-und-zylinder' } });
r = await korr(FREMD);
pruefe('B1 Korrektur in einem fremden Tandem: 404, nichts gespeichert',
  r.code === 404 && !(await eins('SELECT 1 FROM korrektur WHERE user_id=$1', [FREMD])), r);
r = await korr(ADA);
pruefe('B2 im eigenen Tandem gespeichert', r.code === 200 && (await eins('SELECT status FROM korrektur WHERE user_id=$1', [ADA])).status === 'bestanden', r);
await db.query(`INSERT INTO korrektur (user_id, gruppe, lerntheke, status, notiz) VALUES ($1,'Basis','x','bestanden','vertraulich')`, [FREMD]);
r = await srv.rufe('get', '/api/admin/korrektur/:userId', { session: S(LB), params: { userId: String(FREMD) } });
pruefe('B3 Korrektur eines fremden Tandems lesen: 404, keine Notiz', r.code === 404 && !JSON.stringify(r.body).includes('vertraulich'), r);
r = await srv.rufe('get', '/api/admin/korrektur/:userId', { session: S(LB), params: { userId: String(ADA) } });
pruefe('B4 eigene lesen geht', r.code === 200 && r.body.Basis.status === 'bestanden', r);
const frei = userId => srv.rufe('post', '/api/admin/access', { session: S(LB), body: { userId, lerntheke: 'kreise-und-zylinder', gesperrt: false } });
r = await frei(FREMD);
pruefe('B5 Freigabe im fremden Tandem: 404, nichts gespeichert', r.code === 404 && !(await eins('SELECT 1 FROM lerntheke_access WHERE user_id=$1', [FREMD])), r);
r = await frei(ADA);
pruefe('B6 im eigenen gespeichert', r.code === 200 && (await eins('SELECT gesperrt FROM lerntheke_access WHERE user_id=$1', [ADA])).gesperrt === false, r);
// Mehrere auf einmal (Fenster "Freischalten", 2026-12-24)
const BEN = await neu('lf_ben'), CEM = await neu('lf_cem');
await db.query(`INSERT INTO lerntheke_access (user_id, lerntheke, gesperrt, kurs) VALUES ($1,'lf',true,'G')`, [BEN]);
const mehrere = (body, wer = S(LB)) => srv.rufe('post', '/api/admin/access/mehrere', { session: wer, body: { lerntheke: 'lf', ...body } });
const lfStand = async () => (await db.query(`SELECT u.username || ':' || a.gesperrt || ':' || COALESCE(a.kurs,'-') AS z FROM lerntheke_access a JOIN users u ON u.id=a.user_id WHERE lerntheke='lf' ORDER BY 1`)).rows.map(x => x.z).join(' ');
r = await mehrere({ freischalten: [BEN, FREMD, CEM] });
pruefe('B7 mehrere: eine Person aus einem fremden Tandem dabei - gar nichts geändert', r.code === 404 && await lfStand() === 'lf_ben:true:G', [r, await lfStand()]);
r = await mehrere({ freischalten: [BEN, LB2] });
pruefe('B7b eine Lernbegleitung dabei: ebenso', r.code === 404 && await lfStand() === 'lf_ben:true:G', r);
r = await mehrere({ freischalten: [BEN, CEM], sperren: [ADA] });
pruefe('B8 mehrere freischalten und sperren in einem, der Kurs bleibt', r.code === 200 && await lfStand() === 'ada:true:- lf_ben:false:G lf_cem:false:-', [r, await lfStand()]);
pruefe('B8b andere Lerntheken bleiben, wie sie sind', (await eins(`SELECT gesperrt FROM lerntheke_access WHERE user_id=$1 AND lerntheke='kreise-und-zylinder'`, [ADA])).gesperrt === false);
for (const [was, body] of [['niemand', {}], ['dieselbe Person beides', { freischalten: [BEN], sperren: [BEN] }], ['Text statt Nummern', { sperren: ['1; DROP'] }], ['keine Lerntheke', { lerntheke: '', sperren: [BEN] }]]) {
  r = await mehrere(body); pruefe('B9 ' + was + ': 400', r.code === 400, r);
}
{ // rufe() startet nur den letzten Schritt der Route - die Rechteprüfung davor hier selbst laufen lassen
  const wache = srv.routen.find(x => x.pfad === '/api/admin/access/mehrere').handler[0];
  const durch = async wer => { let weiter = false, code = 0; const res = { status(c) { code = c; return res; }, json() { return res; } };
    await wache({ session: wer, method: 'POST', path: '/api/admin/access/mehrere', headers: {} }, res, () => { weiter = true; }); return [weiter, code]; };
  const kind = await durch(S(ADA, 'student')), lb = await durch(S(LB));
  pruefe('B10 nur für Lernbegleitungen', kind[0] === false && kind[1] === 403 && lb[0] === true, [kind, lb]);
}
r = await frei(LB2);
pruefe('B7 nur Schueler:innen, keine Lernbegleitung', r.code === 404, r);

// ── C) geloeschtes Konto ──────────────────────────────────────────────────────
const mw = srv.mittelschicht.find(f => typeof f === 'function' && f.name === 'passwortwechselErzwingen');
const lauf = async (pfad, id) => {
  let weiter = false, zerstoert = false; const ant = { code: 200, body: null };
  const res = { status(c) { ant.code = c; return res; }, json(b) { ant.body = b; return res; } };
  await mw({ path: pfad, session: { userId: id, role: 'admin', klasse: 'M3M4', destroy(cb) { zerstoert = true; cb(); } } }, res, () => { weiter = true; });
  return { ...ant, weiter, zerstoert };
};
const WEG = await neu('weg', 'admin'); await db.query('DELETE FROM users WHERE id=$1', [WEG]);
r = await lauf('/api/admin/students', WEG);
pruefe('C1 Konto geloescht: naechste Anfrage 401, Sitzung beendet', !r.weiter && r.code === 401 && r.zerstoert, r);
await db.query('UPDATE users SET must_change_password=FALSE');
r = await lauf('/api/admin/students', LB);
pruefe('C2 vorhandenes Konto: geht durch, Sitzung bleibt', r.weiter && !r.zerstoert, r);
let zerst = false;
r = await srv.rufe('get', '/api/me', { session: { ...S(WEG), destroy(cb) { zerst = true; cb(); } } });
pruefe('C3 /api/me: geloeschtes Konto ist nicht angemeldet', r.body.loggedIn === false && zerst, r);
const altQuery = srv.pool.query;
const altFehler = console.error; let log = [];
console.error = (...a) => log.push(a.join(' '));
srv.pool.query = async () => { throw new Error('Datenbank weg'); };
zerst = false;
r = await srv.rufe('get', '/api/me', { session: { ...S(LB), destroy(cb) { zerst = true; cb(); } } });
pruefe('C4 Datenbank kurz weg: niemand wird deshalb abgemeldet', r.body.loggedIn === true && !zerst, r);

// ── D) Fehler stehen im Log ───────────────────────────────────────────────────
log = [];
r = await srv.rufe('post', '/api/admin/korrektur', { session: S(LB), body: { userId: ADA, gruppe: 'Basis', status: 'bestanden', notiz: 'streng-geheim' } });
srv.pool.query = altQuery; console.error = altFehler;
pruefe('D1 Antwort bleibt "Serverfehler" (500)', r.code === 500 && r.body.error === 'Serverfehler', r);
pruefe('D2 ... und der Grund steht im Log, mit der Nummer des Kontos', log.length === 1 && log[0].includes('Datenbank weg') && log[0].includes('Konto ' + LB), log);
pruefe('D3 ... ohne Inhalte der Anfrage', !log[0].includes('streng-geheim'), log);
const stumm = serverDateien().flatMap(d => lies(d).split('\n')
  .map((z, i) => [d + ':' + (i + 1), z]).filter(([, z]) => /status\(500\)\.json/.test(z) && !d.endsWith('lib/hilfen.js')).map(([wo]) => wo));
pruefe('D4 keine Route antwortet mit 500, ohne es zu protokollieren (serverfehler)', !stumm.length, stumm);

// ── E) Mit-Admin loeschen ─────────────────────────────────────────────────────
const verweise = (await db.query(`
  SELECT c.conrelid::regclass::text AS tabelle, a.attname AS spalte FROM pg_constraint c
  JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
  WHERE c.contype='f' AND c.confrelid='users'::regclass AND c.confdeltype='a'`)).rows;
const liste = lies('server/routes/schueler.js').match(/const ADMIN_VERWEISE = \[([^\]]*)\]/);
pruefe('E1 ADMIN_VERWEISE nennt jede Tabelle, deren Verweis das Loeschen sonst blockiert', !!liste
  && verweise.every(v => v.spalte === 'admin_id') && JSON.stringify(verweise.map(v => v.tabelle).sort()) === JSON.stringify(liste[1].match(/\w+/g).sort()), verweise);
const tag = n => { const d = new Date(); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const slot = async (tage) => (await eins(`INSERT INTO talking_slots (klasse, datum, uhrzeit, halbjahr, admin_id, typ, dauer, subject_id)
  VALUES ('M3M4',$1,'08:00','2627_1',$2,'talk',15,$3) RETURNING id`, [tag(tage), LB2, F.mathe])).id;
const alt = await slot(-10), kommt = await slot(5);
const sess = (await eins(`INSERT INTO talking_sessions (slot_id, presenter_id, thema, presented_status, pokale, admin_id) VALUES ($1,$2,'T','erledigt',4,$3) RETURNING id`, [alt, ADA, LB2])).id;
await db.query(`INSERT INTO talking_invitations (session_id, listener_id, status, admin_id) VALUES ($1,$2,'angenommen',$3)`, [sess, await neu('ben'), LB2]);
await db.query(`INSERT INTO lzk (user_id, typ, lerntheke, datum, status, admin_id) VALUES ($1,'Basis','kreise-und-zylinder',$2,'bestanden',$3)`, [ADA, tag(-3), LB2]);
await db.query('UPDATE korrektur SET admin_id=$1 WHERE user_id=$2', [LB2, ADA]);
await db.query(`INSERT INTO math_deadlines (klasse, datum, titel, admin_id) VALUES ('M3M4',$1,'D',$2)`, [tag(4), LB2]);
await db.query(`INSERT INTO wunsch (klasse, subject_id, titel, admin_id) VALUES ('M3M4',$1,'W',$2)`, [F.mathe, LB2]);
const loesche = (von, id, query = {}) => srv.rufe('delete', '/api/admin/peer/:id', { session: S(von), params: { id: String(id) }, query });
r = await loesche(CHEF, LB2);
pruefe('E2 mit kommendem Termin: erst nachfragen (409, Anzahl), Konto bleibt', r.code === 409 && r.body.termine === 1 && !!(await eins('SELECT 1 FROM users WHERE id=$1', [LB2])), r);
r = await loesche(CHEF, LB2, { trotzdem: '1' });
pruefe('E3 bestaetigt: geloescht', r.code === 200 && !(await eins('SELECT 1 FROM users WHERE id=$1', [LB2])), r);
const rest = await eins(`SELECT (SELECT count(*) FROM talking_slots WHERE id IN ($1,$2) AND admin_id IS NULL)::int AS slots,
  (SELECT pokale FROM talking_sessions WHERE id=$3) AS flammen, (SELECT count(*) FROM talking_invitations WHERE session_id=$3)::int AS einl,
  (SELECT count(*) FROM lzk)::int AS lzk, (SELECT count(*) FROM math_deadlines)::int AS dl, (SELECT count(*) FROM wunsch)::int AS w,
  (SELECT count(*) FROM korrektur WHERE user_id=$4)::int AS korr`, [alt, kommt, sess, ADA]);
pruefe('E4 Termine, Flammen, LZK, Deadlines, Wuensche und Korrekturen bleiben', JSON.stringify(rest) === JSON.stringify({ slots: 2, flammen: 4, einl: 1, lzk: 1, dl: 1, w: 1, korr: 1 }), rest);
r = await loesche(CHEF, CHEF);
pruefe('E5 sich selbst nicht', r.code === 400, r);
r = await loesche(CHEF, ADA);
pruefe('E6 Schueler:innen nicht ueber diesen Weg', r.code === 404 && !!(await eins('SELECT 1 FROM users WHERE id=$1', [ADA])), r);
r = await loesche(CHEF, LB);
pruefe('E7 ohne Termine ohne Rueckfrage', r.code === 200, r);

// ── F) Lernstand nur ins Konto der Person, die ihn geschickt hat (2026-12-23) ──
const speichere = (von, body) => srv.rufe('post', '/api/progress', { session: { userId: von, role: 'student', klasse: 'M3M4' }, body });
r = await speichere(ADA, { key: 'lerntheke_lf_v1', value: '[1]', userId: ADA });
pruefe('F1 eigener Stand: gespeichert', r.code === 200 && (await eins(`SELECT value FROM progress WHERE user_id=$1 AND key='lerntheke_lf_v1'`, [ADA])).value === '[1]', r);
r = await speichere(ADA, { key: 'lerntheke_lf_v1', value: '[1,2]', userId: ADA + 1 });
pruefe('F2 Stand einer anderen Person (anderer Tab): 409, nichts geaendert', r.code === 409 && (await eins(`SELECT value FROM progress WHERE user_id=$1 AND key='lerntheke_lf_v1'`, [ADA])).value === '[1]', r);
r = await speichere(ADA, { key: 'lerntheke_lf_v1', value: '[1,3]' });
pruefe('F3 noch offene alte Seite (ohne Angabe): geht weiter', r.code === 200, r);

console.log('\n' + ok + ' Pruefungen bestanden.');
process.exit(0);
