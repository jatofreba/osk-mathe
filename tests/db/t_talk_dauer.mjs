// Eigene Standarddauer fuer Talks je Fach (Nutzerwunsch 2026-12-02), Vorgabe 15 Min - Server und
// Seite (pglite): Spalte subjects.default_dauer_talk (Bestand bleibt), /api/subjects, Fach-
// Einstellungen (zwei Dauern), Talk-Fenster nimmt die Talk-Dauer, Fachbuero weiter die eigene.
import { PGlite } from '@electric-sql/pglite';
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const { ladeServer } = require('../lib/server_im_test.js');
const { ladeSeite } = require('../lib/seite_im_test.js');
const { lies } = require('../lib/quelle.js');

let ok = 0;
const pruefe = (n, b, e) => {
  if (!b) { console.error('FAIL: ' + n + (e !== undefined ? '\n      ' + String(typeof e === 'string' ? e : JSON.stringify(e)).slice(0, 2000) : '')); process.exit(1); }
  ok++; console.log('OK  ' + n);
};

// ── B) Bestand: die Spalte kommt dazu, sonst aendert sich nichts ──────────────
const db = new PGlite();
let srv = await ladeServer(lies('server.js'), db);
const eins = async (sql, p) => (await db.query(sql, p || [])).rows[0];
await db.query(`UPDATE subjects SET default_dauer=30, default_ort='Raum 7' WHERE key='mathe'`);
await db.query(`ALTER TABLE subjects DROP COLUMN default_dauer_talk`);   // wie vor dem Update
const vorher = (await db.query(`SELECT * FROM subjects ORDER BY id`)).rows;
srv = await ladeServer(lies('server.js'), db);                            // Serverstart mit neuem Code
const nachher = (await db.query(`SELECT * FROM subjects ORDER BY id`)).rows;
pruefe('B1 nach dem Start: jedes Fach hat 15 Min Talk-Dauer, alles andere wie vorher',
  nachher.length === vorher.length && nachher.every(n => n.default_dauer_talk === 15)
  && JSON.stringify(nachher.map(({ default_dauer_talk, ...r }) => r)) === JSON.stringify(vorher), nachher.map(n => [n.key, n.default_dauer, n.default_dauer_talk]));
await ladeServer(lies('server.js'), db);
pruefe('B2 ein zweiter Start aendert nichts', JSON.stringify((await db.query(`SELECT * FROM subjects ORDER BY id`)).rows) === JSON.stringify(nachher));

// ── S) Server ────────────────────────────────────────────────────────────────
const F = {};
for (const r of (await db.query(`SELECT id, key FROM subjects`)).rows) F[r.key] = r.id;
const LB = (await eins(`INSERT INTO users (username, password_hash, klasse, role, default_subject_id) VALUES ('lb','x','M3M4','admin',$1) RETURNING id`, [F.mathe])).id;
const A = { userId: LB, role: 'admin', klasse: 'M3M4' };
const mathe = async () => (await srv.rufe('get', '/api/subjects', { session: A })).body.find(s => s.key === 'mathe');
let m = await mathe();
pruefe('S1 /api/subjects liefert beide Dauern', m.defaultDauer === 30 && m.defaultDauerTalk === 15, m);
const speichern = body => srv.rufe('post', '/api/admin/subjects/:id', { session: A, params: { id: F.mathe }, body });
let r = await speichern({ defaultOrt: 'Raum 7', defaultDauer: 30, defaultDauerTalk: 20 });
pruefe('S2 Talk-Dauer speichern', r.code === 200 && (await mathe()).defaultDauerTalk === 20 && (await mathe()).defaultDauer === 30, r);
r = await speichern({ defaultOrt: 'Raum 7', defaultDauer: 30, halbjahr: '2627_1', reset: true });
pruefe('S3 ohne Talk-Dauer (z.B. "Halbjahr zuruecksetzen"): bleibt stehen', r.code === 200 && (await mathe()).defaultDauerTalk === 20, r);
await speichern({ defaultOrt: 'Raum 7', defaultDauer: 30, defaultDauerTalk: 2 });
const klein = (await mathe()).defaultDauerTalk;
await speichern({ defaultOrt: 'Raum 7', defaultDauer: 30, defaultDauerTalk: 9999 });
pruefe('S4 Grenzen 5 bis 600 Minuten', klein === 5 && (await mathe()).defaultDauerTalk === 600, [klein, (await mathe()).defaultDauerTalk]);
await speichern({ defaultOrt: 'Raum 7', defaultDauer: 30, defaultDauerTalk: 15 });

// ── P) Seite ─────────────────────────────────────────────────────────────────
const seite = ladeSeite();
const wer = { userId: LB, username: 'lb', role: 'admin', klasse: 'M3M4', superAdmin: true, defaultSubjectId: F.mathe };
let offen = 0;
const serverFetch = srv.fetchFuer(() => ({ userId: wer.userId, role: wer.role, klasse: wer.klasse }));
seite.kontext.fetch = async (...a) => { offen++; try { return await serverFetch(...a); } finally { offen--; } };
const ruhe = async () => { do { await new Promise(r2 => setTimeout(r2, 5)); } while (offen > 0); await new Promise(r2 => setTimeout(r2, 5)); };
const lauf = (code, werte) => seite.lauf(code, werte);
const wert = id => String(seite.element(id).value);
await lauf(`me = __werte.me; activeSubject = 'mathe'; subjectsMeta = []; loadSubjectsMeta()`, { me: wer }); await ruhe();
lauf('openSubjectSettingsModal()');
pruefe('P1 Fach-Einstellungen: "Dauer Fachbüro" 30 und "Dauer Talk" 15 nebeneinander',
  wert('ssettings-dauer') === '30' && wert('ssettings-dauer-talk') === '15'
  && lies('public/index.html').includes('<label class="form-label" for="ssettings-dauer-talk">Dauer Talk (Min)</label>'),
  [wert('ssettings-dauer'), wert('ssettings-dauer-talk')]);
seite.element('ssettings-dauer-talk').value = '25';
await lauf('submitSubjectSettings()'); await ruhe();
pruefe('P2 gespeichert: Talk 25, Fachbüro unverändert 30 - auch auf der Seite', (await mathe()).defaultDauerTalk === 25 && (await mathe()).defaultDauer === 30
  && lauf(`subjectByKey('mathe').defaultDauerTalk`) === 25, await mathe());
lauf('openTalkingSlotModal()');
pruefe('P3 Talk anlegen (Talks-Reiter): Dauer 25', wert('tslot-dauer') === '25', wert('tslot-dauer'));
await lauf(`openInputSlotModal('2026-12-10', { subjectId: ${F.mathe} })`); await ruhe();
pruefe('P4 Fachbüro anlegen: weiter die Fachbüro-Dauer 30', wert('islot-dauer') === '30', wert('islot-dauer'));
lauf(`subjectsMeta = []`);
lauf('openTalkingSlotModal()');
pruefe('P5 ohne Fachdaten (Rueckfall): Talk 15 Min', wert('tslot-dauer') === '15', wert('tslot-dauer'));
pruefe('P6 das Talk-Formular steht von Haus aus auf 15', lies('public/index.html').includes('id="tslot-dauer" type="number" min="5" max="600" value="15"'));

console.log(`\n${ok} Pruefungen ok`);
process.exit(0);
