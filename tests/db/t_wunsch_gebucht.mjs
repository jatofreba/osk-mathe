// Wunsch -> Termin auch an einen schon GEBUCHTEN Fachbuero-Termin (Nutzerwunsch 2026-12-04:
// "die betreffenden Personen auch einem schon bestehenden und gebuchten Termin zuordnen").
// Server und Seite ZUSAMMEN (server_im_test + seite_im_test, pglite):
//  - Server: die Buchung bleibt (buchende Person, Thema); wer schon drin ist, wird nicht doppelt
//    eingetragen (schonDabei), wer den Termin abgesagt hat, bleibt draussen (abgesagt); "eingeladen"
//    zaehlt nur neu Eingetragene; gebucht ohne Thema -> die Buchung bekommt den Wunsch-Titel;
//    ein Talk wird abgelehnt (ein Wunsch ist ein Fachbuero), fremde Termine wie bisher.
//  - Seite: im Fenster "Termin daraus machen" unter "Schon gebucht oder mit Thema" die eigenen,
//    kommenden, gebuchten Fachbueros (und freie mit Thema) mit Thema, buchender Person, Zahl und
//    "schon dabei"; nicht: fremde, Talks, vergangene, ausgefallene, Gruppenarbeiten.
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
for (const r of await alle(`SELECT id, key FROM subjects`)) F[r.key] = r.id;
const neu = async (name, rolle = 'student') =>
  (await eins(`INSERT INTO users (username, password_hash, klasse, role) VALUES ($1,'x','M3M4',$2) RETURNING id`, [name, rolle])).id;
const LB = await neu('lb', 'admin');
const LB2 = await neu('lb_andere', 'admin');
const P = {};
for (const n of ['ana', 'ben', 'cem', 'dia', 'eli', 'fay']) P[n] = await neu(n);
const S = id => ({ userId: id, role: 'student', klasse: 'M3M4' });
const A = { userId: LB, role: 'admin', klasse: 'M3M4' };
const tagIso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const tag = n => { const h = new Date(); return tagIso(new Date(h.getFullYear(), h.getMonth(), h.getDate() + n)); };
let stunde = 8;
const slot = async ({ tagNr = 2, typ = 'input', admin = LB, thema = '', fach = F.mathe, ausfall = null, ga = false, uhrzeit = null } = {}) => (await eins(
  `INSERT INTO talking_slots (klasse, datum, uhrzeit, ort, halbjahr, admin_id, typ, dauer, subject_id, thema, ausfall, gruppenarbeit)
   VALUES ('M3M4',$1,$2,'R1','',$3,$4,45,$5,$6,$7,$8) RETURNING id`,
  [tag(tagNr), uhrzeit || String(stunde++).padStart(2, '0') + ':00', admin, typ, fach, thema, ausfall, ga])).id;
const buche = async (slotId, presenter, thema, einl = []) => {
  const sid = (await eins(`INSERT INTO talking_sessions (slot_id, presenter_id, thema) VALUES ($1,$2,$3) RETURNING id`, [slotId, presenter, thema])).id;
  for (const [n, st] of einl) await db.query(`INSERT INTO talking_invitations (session_id, listener_id, status) VALUES ($1,$2,$3)`, [sid, P[n], st]);
  return sid;
};
const wunsch = async (von, titel, mit = []) => {
  const id = (await srv.rufe('post', '/api/wuensche', { session: S(P[von]), body: { titel, subjectId: F.mathe } })).body.id;
  for (const n of mit) await srv.rufe('post', '/api/wuensche/:id/interesse', { session: S(P[n]), params: { id } });
  return id;
};
const imTermin = async slotId => (await alle(
  `SELECT u.username, ti.status FROM talking_invitations ti JOIN talking_sessions ts ON ts.id = ti.session_id
   JOIN users u ON u.id = ti.listener_id WHERE ts.slot_id=$1 ORDER BY u.username`, [slotId])).map(r => r.username + ':' + r.status).join(',');
const anSlot = (wid, slotId, wer = A) => srv.rufe('post', '/api/admin/wuensche/:id/termin', { session: wer, params: { id: wid }, body: { slotId } });

// Termine
const sFrei = await slot({ tagNr: 3 });                                         // frei, ohne Thema
const sGeb = await slot({ tagNr: 2 });                                          // gebucht: ben bucht, cem dabei, dia hat abgesagt
await buche(sGeb, P.ben, 'Brüche wiederholen', [['cem', 'angenommen'], ['dia', 'abgelehnt']]);
// dia hat stattdessen zur selben Zeit etwas anderes - abgesagt heisst draussen, kein "Zeitkonflikt" obendrauf.
await buche(await slot({ tagNr: 2, admin: LB2, uhrzeit: '09:00' }), P.dia, 'anderes');
const sThema = await slot({ tagNr: 4, thema: 'Prozente' });                     // frei, aber mit Thema
const sOhne = await slot({ tagNr: 5 });                                         // gebucht, ohne Thema
await buche(sOhne, P.fay, '');
const sFremd = await slot({ tagNr: 2, admin: LB2 }); await buche(sFremd, P.fay, 'fremd');
const sTalk = await slot({ tagNr: 2, typ: 'talk' }); await buche(sTalk, P.fay, 'Talk');
const sVorbei = await slot({ tagNr: -2 }); await buche(sVorbei, P.fay, 'vorbei');
const sAusfall = await slot({ tagNr: 6, ausfall: 'krank' }); await buche(sAusfall, P.fay, 'fällt aus');
const sGA = await slot({ tagNr: 6, ga: true }); await buche(sGA, P.fay, 'Gruppe');

// ── S) Server ────────────────────────────────────────────────────────────────
const w1 = await wunsch('ana', 'Bruchrechnen', ['ben', 'cem', 'dia', 'eli']);
let r = await anSlot(w1, sGeb);
pruefe('S1 an den gebuchten Termin: ana + eli neu, ben (bucht) und cem schon dabei, dia hat abgesagt (nicht auch noch als Konflikt)',
  r.code === 200 && r.body.eingeladen === 2 && JSON.stringify(r.body.schonDabei) === '["ben","cem"]'
  && JSON.stringify(r.body.abgesagt) === '["dia"]' && r.body.conflicts.length === 0, r.body);
pruefe('S2 eingetragen: ana, eli angenommen; cem bleibt, dia bleibt abgesagt; ben nicht als Eingeladene:r',
  await imTermin(sGeb) === 'ana:angenommen,cem:angenommen,dia:abgelehnt,eli:angenommen', await imTermin(sGeb));
const sess = await eins(`SELECT ts.presenter_id, ts.thema, sl.thema AS slot_thema, (SELECT COUNT(*)::int FROM talking_sessions WHERE slot_id=$1) AS n
  FROM talking_sessions ts JOIN talking_slots sl ON sl.id = ts.slot_id WHERE ts.slot_id=$1`, [sGeb]);
pruefe('S3 die Buchung bleibt: eine Buchung, ben bucht, Thema "Brüche wiederholen", Termin-Thema unveraendert leer',
  sess.n === 1 && sess.presenter_id === P.ben && sess.thema === 'Brüche wiederholen' && sess.slot_thema === '', sess);
pruefe('S4 der Wunsch steht auf geplant, an diesem Termin',
  JSON.stringify(await eins(`SELECT status, slot_id FROM wunsch WHERE id=$1`, [w1])) === JSON.stringify({ status: 'geplant', slot_id: sGeb }));
r = await anSlot(w1, sGeb);
pruefe('S5 nochmal: niemand neu (0), alle vier schon dabei, dia weiter abgesagt',
  r.body.eingeladen === 0 && JSON.stringify(r.body.schonDabei) === '["ana","ben","cem","eli"]' && JSON.stringify(r.body.abgesagt) === '["dia"]', r.body);

const w2 = await wunsch('eli', 'Terme', ['fay']);
r = await anSlot(w2, sOhne);
const ohne = await eins(`SELECT ts.thema, sl.thema AS slot_thema FROM talking_sessions ts JOIN talking_slots sl ON sl.id = ts.slot_id WHERE ts.slot_id=$1`, [sOhne]);
pruefe('S6 gebucht ohne Thema: die Buchung bekommt den Wunsch-Titel, fay (bucht) schon dabei, eli neu',
  r.code === 200 && ohne.thema === 'Terme' && ohne.slot_thema === '' && r.body.eingeladen === 1
  && JSON.stringify(r.body.schonDabei) === '["fay"]', [r.body, ohne]);

const w3 = await wunsch('cem', 'Talk?', ['dia']);
const vorTalk = await imTermin(sTalk);
r = await anSlot(w3, sTalk);
pruefe('S7 ein Talk: 409 (ein Wunsch ist ein Fachbuero), nichts eingetragen, Wunsch bleibt offen',
  r.code === 409 && r.body.error.includes('Fachbüro') && await imTermin(sTalk) === vorTalk
  && (await eins(`SELECT status FROM wunsch WHERE id=$1`, [w3])).status === 'offen', r.body);
r = await anSlot(w3, sFremd);
pruefe('S8 ein fremder gebuchter Termin: 403 wie bisher, nichts eingetragen', r.code === 403 && await imTermin(sFremd) === '', r.body);
r = await anSlot(w3, sGA);
pruefe('S9 eine Gruppenarbeit: 409 wie bisher', r.code === 409 && r.body.error.includes('Gruppenarbeit'), r.body);

// ── P) Seite: das Fenster "Termin daraus machen" ─────────────────────────────
const seite = ladeSeite();
let wer = { userId: LB, username: 'lb', role: 'admin', klasse: 'M3M4', superAdmin: false, defaultSubjectId: F.mathe };
let offen = 0;
const serverFetch = srv.fetchFuer(() => ({ userId: wer.userId, role: wer.role, klasse: wer.klasse }));
seite.kontext.fetch = async (...a) => { offen++; try { return await serverFetch(...a); } finally { offen--; } };
const meldungen = [];
seite.kontext.alert = m => meldungen.push(String(m));
const ruhe = async () => { do { await new Promise(r => setTimeout(r, 5)); } while (offen > 0); await new Promise(r => setTimeout(r, 5)); };
const lauf = (code, werte) => seite.lauf(code, werte);
const html = id => seite.element(id).innerHTML;
await lauf(`me = __werte.me; _wuFach = null; loadSubjectsMeta(); loadCalendar(); loadWuensche()`, { me: wer }); await ruhe();

const w4 = await wunsch('dia', 'Brüche üben', ['ana', 'fay']);
await lauf('loadWuensche()'); await ruhe();
lauf(`wunschTermin(${w4})`);
let liste = html('wt-liste');
const gruppe = (h, kopf) => { const a = h.indexOf(kopf); if (a < 0) return null; const b = h.indexOf('class="mw-sub"', a + kopf.length); return h.slice(a, b > -1 ? b : undefined); };
const termineIn = g => [...(g || '').matchAll(/wunschTerminAnSlot\((\d+)\)">([^<]*)</g)].map(m => +m[1]);
const knoepfe = g => [...(g || '').matchAll(/wunschTerminAnSlot\(\d+\)">([^<]*)</g)].map(m => m[1]);
const frei = gruppe(liste, 'Freie Termine ohne Thema'), geplant = gruppe(liste, 'Schon gebucht oder mit Thema');
pruefe('P1 zwei Gruppen: frei = nur der freie ohne Thema ("Diesen nehmen")',
  JSON.stringify(termineIn(frei)) === JSON.stringify([sFrei]) && knoepfe(frei).join() === 'Diesen nehmen', liste);
pruefe('P2 "Schon gebucht oder mit Thema": die eigenen kommenden Fachbueros nach Datum ("Dazunehmen") - keine fremden, Talks, vergangenen, ausgefallenen, Gruppenarbeiten',
  JSON.stringify(termineIn(geplant)) === JSON.stringify([sGeb, sThema, sOhne]) && knoepfe(geplant).every(k => k === 'Dazunehmen'), [termineIn(geplant), geplant]);
const zeileVon = (g, id) => { const a = g.lastIndexOf('<div class="wu-zeile">', g.indexOf(`wunschTerminAnSlot(${id})`)); return g.slice(a, g.indexOf(`wunschTerminAnSlot(${id})`)); };
const text = z => z.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
pruefe('P3 Zeile des gebuchten: Thema, wer gebucht hat, wie viele dabei (ohne Abgesagte), wer von den Interessierten schon dabei ist',
  text(zeileVon(geplant, sGeb)).includes('„Brüche wiederholen“ · gebucht von ben · 👥 4 dabei · schon dabei: ana'), text(zeileVon(geplant, sGeb)));
pruefe('P4 der freie mit Thema: "noch nicht gebucht", 0 dabei; der vorher themenlose traegt jetzt "Terme"',
  text(zeileVon(geplant, sThema)).includes('„Prozente“ · noch nicht gebucht · 👥 0 dabei')
  && text(zeileVon(geplant, sOhne)).includes('„Terme“ · gebucht von fay · 👥 2 dabei · schon dabei: fay'),
  [text(zeileVon(geplant, sThema)), text(zeileVon(geplant, sOhne))]);
pruefe('P5 Hinweis nennt beide Wege', html('wt-info').includes('Nimm einen freien Termin ohne Thema, nimm sie zu einem schon geplanten dazu – oder leg einen neuen an.'), html('wt-info'));

// Klick auf "Dazunehmen" beim gebuchten: ueber den echten onclick
const klick = async id => { const m = liste.match(new RegExp(`onclick="(wunschTerminAnSlot\\(${id}\\))"`)); await lauf(m[1]); await ruhe(); };
await klick(sGeb);
pruefe('P6 dazugenommen: dia ist im Termin abgesagt und bleibt draussen, fay neu, ana schon dabei - die Meldung sagt es',
  meldungen.at(-1) === '1 eingeladen.\n\nSchon dabei: ana\n\nNicht eingetragen (hat diesen Termin abgesagt): dia'
  && await imTermin(sGeb) === 'ana:angenommen,cem:angenommen,dia:abgelehnt,eli:angenommen,fay:angenommen', [meldungen, await imTermin(sGeb)]);
pruefe('P7 der Wunsch ist geplant', (await eins(`SELECT status FROM wunsch WHERE id=$1`, [w4])).status === 'geplant');

// Ohne Besonderheiten keine Meldung (wie bisher beim freien Termin).
const w5 = await wunsch('ben', 'Dezimalzahlen', []);
await lauf('loadWuensche()'); await ruhe();
lauf(`wunschTermin(${w5})`); liste = html('wt-liste');
const vorher = meldungen.length;
await klick(sFrei);
pruefe('P8 freier Termin wie bisher: ohne Meldung, ben eingetragen', meldungen.length === vorher && await imTermin(sFrei) === 'ben:angenommen', meldungen);

// Kein freier Termin mehr: nur die zweite Gruppe, Hinweis beginnt gross.
const w6 = await wunsch('cem', 'Zinsen', []);
await lauf('loadCalendar(); loadWuensche()'); await ruhe();
lauf(`wunschTermin(${w6})`); liste = html('wt-liste');
pruefe('P9 nur noch geplante Termine: keine "frei"-Gruppe, Hinweis "Nimm sie zu einem schon geplanten dazu"',
  !liste.includes('Freie Termine ohne Thema') && liste.includes('Schon gebucht oder mit Thema') && termineIn(liste).includes(sFrei)
  && html('wt-info').includes('Nimm sie zu einem schon geplanten dazu – oder leg einen neuen an.'), [html('wt-info'), liste.slice(0, 300)]);

console.log(`\n${ok} Pruefungen ok`);
process.exit(0);
