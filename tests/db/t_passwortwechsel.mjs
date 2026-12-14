// Öffentlich bekannte Passwörter (2026-12-14): admin123/test standen im Klartext im (öffentlichen)
// Repo, admin_m3m4 war live ein Super-Admin mit admin123. Seitdem:
//  - Erst-Konten bekommen ein Zufallspasswort + Passwortwechsel, kein Klartext mehr im Code,
//  - beim Start bekommt jede Lernbegleitung mit öffentlichem Passwort den Passwortwechsel verordnet,
//  - der SERVER sperrt bis dahin alles außer Anmelden/Abmelden/me/Passwort ändern (nicht nur die Seite),
//  - /api/me meldet den Wechsel (sonst war er nach dem Neuladen weg),
//  - öffentliche und unveränderte Passwörter lassen sich nicht neu wählen.
// Läuft gegen die ECHTE server.js (ganz geladen, pglite), mit einem bcrypt, das wirklich vergleicht,
// und startet den Server zweimal auf derselben Datenbank (wie ein Neustart nach dem Deploy).
import { PGlite } from '@electric-sql/pglite';
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const { ladeServer } = require('../lib/server_im_test.js');
const { lies } = require('../lib/quelle.js');

let ok = 0;
const pruefe = (n, b, e) => {
  if (!b) { console.error('FAIL: ' + n + (e !== undefined ? '\n      ' + String(typeof e === 'string' ? e : JSON.stringify(e)).slice(0, 1500) : '')); process.exit(1); }
  ok++; console.log('OK  ' + n);
};

const bcrypt = {
  hash: async pw => 'h:' + pw, compare: async (pw, h) => h === 'h:' + pw,
  hashSync: pw => 'h:' + pw, compareSync: (pw, h) => h === 'h:' + pw,
};
const db = new PGlite();
const starte = () => ladeServer(lies('server.js'), db, { attrappen: { bcrypt } });
const eins = async (sql, p) => (await db.query(sql, p || [])).rows[0];
const ERST = ['admin_m1m2', 'admin_m3m4', 'admin_m5m6', 'admin_m7m8', 'koek', 'herf'];

// ── A) Erst-Konten ohne Klartext-Passwort ───────────────────────────────────────
const schema = lies('server/schema.js');
pruefe('A1 kein Klartext-Passwort mehr in server/schema.js',
  !/admin123/.test(schema) && !/password:\s*'/.test(schema), schema.match(/.*(admin123|password:\s*').*/)?.[0]);
await starte();
const erst1 = (await db.query(`SELECT username, password_hash, must_change_password FROM users WHERE username = ANY($1::text[]) ORDER BY username`, [ERST])).rows;
pruefe('A2 frische Datenbank: alle 6 Erst-Konten angelegt, mit Passwortwechsel',
  erst1.length === 6 && erst1.every(u => u.must_change_password), erst1);
pruefe('A3 ... mit Zufallspasswort (nicht admin123/test, alle verschieden)',
  erst1.every(u => !['h:admin123', 'h:test'].includes(u.password_hash)) && new Set(erst1.map(u => u.password_hash)).size === 6
  && erst1.every(u => u.password_hash.length >= 2 + 12), erst1.map(u => u.password_hash));

// ── B) Startprüfung beim zweiten Start ──────────────────────────────────────────
const konto = async (name, pw, rolle = 'admin', muss = false) => (await eins(
  `INSERT INTO users (username, password_hash, klasse, role, must_change_password) VALUES ($1,$2,'M3M4',$3,$4) RETURNING id`,
  [name, 'h:' + pw, rolle, muss])).id;
const ALT1 = await konto('lb_alt1', 'admin123');
const ALT2 = await konto('lb_alt2', 'test');
const GUT = await konto('lb_gut', 'geheim99');
const SUS = await konto('sus_test', 'test', 'student');
await db.query(`UPDATE users SET password_hash = 'h:admin123', must_change_password = FALSE WHERE username = 'admin_m3m4'`);
const srv = await starte();
const muss = async id => (await eins('SELECT must_change_password AS m FROM users WHERE id=$1', [id])).m;
const M34 = (await eins(`SELECT id FROM users WHERE username='admin_m3m4'`)).id;
pruefe('B1 Neustart: Lernbegleitungen mit admin123 bzw. test müssen das Passwort ändern',
  await muss(ALT1) && await muss(ALT2) && await muss(M34));
pruefe('B2 ... mit eigenem Passwort nicht', !(await muss(GUT)));
pruefe('B3 ... Schüler:innen werden nicht angefasst (nur Lernbegleitungen)', !(await muss(SUS)));
const erst2 = (await db.query(`SELECT username, password_hash FROM users WHERE username = ANY($1::text[]) AND username <> 'admin_m3m4' ORDER BY username`, [ERST])).rows;
pruefe('B4 ... vorhandene Erst-Konten behalten ihr Passwort (kein neues Zufallspasswort)',
  JSON.stringify(erst2) === JSON.stringify(erst1.filter(u => u.username !== 'admin_m3m4').map(({ username, password_hash }) => ({ username, password_hash }))));

// ── C) Server sperrt bis zum Wechsel ────────────────────────────────────────────
const mw = srv.mittelschicht.find(f => typeof f === 'function' && f.name === 'passwortwechselErzwingen');
pruefe('C1 server/app.js hängt passwortwechselErzwingen ein', !!mw);
const app = lies('server/app.js');
const iMw = app.indexOf('app.use(passwortwechselErzwingen)');
pruefe('C2 ... nach den Sitzungen und vor allen Routen',
  iMw > app.indexOf('app.use(session(') && iMw < app.indexOf("app.use(require('./routes/")
  && srv.mittelschicht.indexOf(mw) < srv.mittelschicht.findIndex(x => x && typeof x === 'object' && typeof x.get === 'function'));
const laufe = async (pfad, session) => {
  let weiter = false; const ant = { code: 200, body: null };
  const res = { status(c) { ant.code = c; return res; }, json(b) { ant.body = b; return res; } };
  await mw({ path: pfad, session }, res, () => { weiter = true; });
  return { ...ant, weiter };
};
const S = id => ({ userId: id, role: 'admin', klasse: 'M3M4' });
let r = await laufe('/api/calendar', S(ALT1));
pruefe('C3 Passwortwechsel offen: /api/calendar wird abgewiesen (403, mustChangePassword)',
  !r.weiter && r.code === 403 && r.body.mustChangePassword === true, r);
r = await laufe('/api/admin/halbjahr-uebersicht', S(M34));
pruefe('C4 ... auch für den Super-Admin-Erstkonto admin_m3m4', !r.weiter && r.code === 403, r);
const frei = [];
for (const p of ['/api/me', '/api/login', '/api/logout', '/api/change-password', '/', '/index.html', '/css/basis.css', '/lerntheken/x.html'])
  if ((await laufe(p, S(ALT1))).weiter) frei.push(p);
pruefe('C5 ... durch dürfen nur me/login/logout/change-password und Nicht-API (Seite, Dateien)', frei.length === 8, frei);
pruefe('C6 eigenes Passwort: nichts gesperrt', (await laufe('/api/calendar', S(GUT))).weiter);
pruefe('C7 nicht angemeldet: Sperre greift nicht (die Route antwortet selbst mit 401)',
  (await laufe('/api/calendar', {})).weiter && (await laufe('/api/calendar', undefined)).weiter);
await db.query('UPDATE users SET must_change_password = TRUE WHERE id=$1', [GUT]);
pruefe('C8 frisch aus der DB: wird ein Konto markiert, ist auch die schon offene Sitzung sofort gesperrt',
  !(await laufe('/api/calendar', S(GUT))).weiter);

// ── D) /api/me meldet den Wechsel ───────────────────────────────────────────────
const me = async id => (await srv.rufe('get', '/api/me', { session: { userId: id, username: 'x', klasse: 'M3M4', role: 'admin' } })).body;
pruefe('D1 /api/me: mustChangePassword true, solange der Wechsel aussteht (bleibt nach dem Neuladen)',
  (await me(ALT1)).mustChangePassword === true);
await db.query('UPDATE users SET must_change_password = FALSE WHERE id=$1', [GUT]);
pruefe('D2 ... und false ohne', (await me(GUT)).mustChangePassword === false);

// ── E) Passwort ändern ──────────────────────────────────────────────────────────
const aendern = (id, oldPassword, newPassword) =>
  srv.rufe('post', '/api/change-password', { session: { userId: id }, body: { oldPassword, newPassword } });
r = await aendern(ALT1, 'admin123', 'admin123');
pruefe('E1 öffentliches Passwort lässt sich nicht neu wählen', r.code === 400 && /öffentlich/.test(r.body.error), r);
r = await aendern(GUT, 'geheim99', 'test');
pruefe('E2 ... auch "test" nicht', r.code === 400, r);
r = await aendern(GUT, 'geheim99', 'geheim99');
pruefe('E3 das bisherige Passwort zählt nicht als neues', r.code === 400 && /bisherige/.test(r.body.error), r);
r = await aendern(ALT1, 'falsch-alt', 'sicher-neu-1');
pruefe('E4 falsches altes Passwort: abgewiesen, Wechsel steht weiter aus', r.code === 401 && await muss(ALT1), r);
r = await aendern(ALT1, 'admin123', 'sicher-neu-1');
const nachher = await eins('SELECT password_hash, must_change_password FROM users WHERE id=$1', [ALT1]);
pruefe('E5 richtig geändert: neues Passwort gespeichert, Wechsel erledigt',
  r.code === 200 && nachher.password_hash === 'h:sicher-neu-1' && !nachher.must_change_password, { r, nachher });
pruefe('E6 ... danach ist nichts mehr gesperrt, /api/me meldet keinen Wechsel',
  (await laufe('/api/calendar', S(ALT1))).weiter && (await me(ALT1)).mustChangePassword === false);
await starte();
pruefe('E7 ... und der nächste Start verlangt ihn nicht wieder', !(await muss(ALT1)));

// ── F) Seite: erst das Passwort, dann alles andere ──────────────────────────────
const rahmen = lies('public/js/rahmen.js');
const show = rahmen.slice(rahmen.indexOf('async function showApp()'));
const iWechsel = show.indexOf('if (me.mustChangePassword)');
pruefe('F1 showApp(): Passwortwechsel vor dem ersten Laden (loadSubjectsMeta) - sonst Anfragen, die der Server abweist',
  iWechsel > 0 && iWechsel < show.indexOf('await loadSubjectsMeta()') && show.indexOf('if (me.mustChangePassword)', iWechsel + 1) < 0);

console.log(`\n${ok} Prüfungen grün.`);
process.exit(0);
