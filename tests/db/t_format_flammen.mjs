// Hoechstzahl Flammen bei einem anderen Format (Nutzerwunsch 2026-12-04: "bei den Checkouts
// einstellen, dass die maximal erreichbaren Flammen fuer Zuhoerende und Sprechende veraendert
// werden koennen - Vorgabe 2 fuer Vortrag, 0 fuer Zuhoeren, sobald 'anderes Format' angeklickt wird").
// Server und Seite ZUSAMMEN (server_im_test + seite_im_test, pglite):
//  - Server: talking_slots.flammen_vortrag/-zuhoeren nur bei einem Format, das NICHT zaehlt (sonst
//    NULL = Talk-Regeln 4/2); 0 bis 4, sonst 400; fehlen sie (aeltere Seite) -> NULL; Bearbeiten nur,
//    wenn das Format mitkommt; beim Bewerten gedeckelt (Vortrag, Mit-Vortrag, Zuhoeren), Talk und
//    Fachbuero wie bisher; alle Listen liefern die Werte mit.
//  - Seite: im Formular "🔥 Flammen höchstens" mit Vortrag 2 / Zuhören 0, nur ohne "zählt"-Haken;
//    Pruefung wie auf dem Server; ein Vorschlag bringt seine Werte mit; Bearbeiten zeigt die
//    gespeicherten (alter Checkout ohne Werte: 4/2); Bewerten bietet nur so viele Flammen an;
//    Anzeige "✓" ohne erreichbare Flammen.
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
  `INSERT INTO users (username, password_hash, klasse, role, created_at, default_subject_id) VALUES ($1,'x','M3M4',$2, NOW() - INTERVAL '2 years', $3) RETURNING id`,
  [name, rolle, rolle === 'admin' ? F.mathe : null])).id;
const LB = await neu('lb', 'admin');
const P = {};
for (const n of ['ada', 'bo', 'cleo', 'dan']) P[n] = await neu(n);
const A = { userId: LB, role: 'admin', klasse: 'M3M4' };

const seite = ladeSeite();
const tagIn = n => seite.lauf(`(() => { const d = new Date(); d.setDate(d.getDate() + ${n}); return lwDateStr(d); })()`);
const HJ = seite.lauf('halbjahrForDateClient(__werte.d)', { d: tagIn(0) });
const CHK = { bezeichnung: 'Checkout', zaehlt: false, minVortragende: 1, maxVortragende: 2, minZuhoerende: 0, maxZuhoerende: 3 };
let uhr = 7;
const anlegen = (format, extra = {}) => srv.rufe('post', '/api/admin/talking-slots', { session: A,
  body: { subjectId: F.mathe, ort: 'R1', halbjahr: HJ, dauer: 15, datum: tagIn(3), uhrzeit: String(uhr++).padStart(2, '0') + ':00', format, ...extra } });
const spalten = async id => { const r = await eins(`SELECT flammen_vortrag AS v, flammen_zuhoeren AS z FROM talking_slots WHERE id=$1`, [id]); return r ? `${r.v},${r.z}` : 'fehlt'; };
const anzahl = async () => (await eins(`SELECT COUNT(*)::int AS n FROM talking_slots`)).n;

// ── S) Server: Anlegen, Bearbeiten ───────────────────────────────────────────
let r = await anlegen({ ...CHK, flammenVortrag: 2, flammenZuhoeren: 0 });
const sChk = r.body.ids[0];
pruefe('S1 Checkout mit 2/0 angelegt', r.code === 200 && await spalten(sChk) === '2,0', r.body);
r = await anlegen({ ...CHK });
const sAlt = r.body.ids[0];
pruefe('S2 ohne Werte (aeltere Seite): NULL - es bleibt bei den Talk-Flammen', r.code === 200 && await spalten(sAlt) === 'null,null');
r = await anlegen({ ...CHK, bezeichnung: 'Präsentation', zaehlt: true, flammenVortrag: 1, flammenZuhoeren: 0 });
const sZaehlt = r.body.ids[0];
pruefe('S3 zaehlt es als Talk: Werte werden nicht gespeichert (Talk-Regeln)', r.code === 200 && await spalten(sZaehlt) === 'null,null');
const vorher = await anzahl();
const falsch = [];
for (const [v, z] of [[5, 0], [2, -1], [2.5, 0], ['x', 0], [2, undefined]]) {
  r = await anlegen({ ...CHK, flammenVortrag: v, flammenZuhoeren: z });
  falsch.push(r.code === 400 && r.body.error === 'Flammen höchstens: für Vortrag und Zuhören je 0 bis 4.');
}
pruefe('S4 ungueltig (5, -1, 2.5, "x", nur eine Angabe): 400 mit Meldung, nichts angelegt', falsch.every(Boolean) && await anzahl() === vorher, falsch);
// Bearbeiten an Ort und Stelle (Tag und Uhrzeit des Termins bleiben - sonst Terminkonflikt).
const resch = async (id, extra) => { const t = await eins(`SELECT to_char(datum,'YYYY-MM-DD') AS d, uhrzeit FROM talking_slots WHERE id=$1`, [id]);
  return srv.rufe('post', '/api/admin/talking-slots/:id/reschedule', { session: A, params: { id },
    body: { datum: t.d, uhrzeit: t.uhrzeit, ort: 'R1', halbjahr: HJ, dauer: 15, ...extra } }); };
r = await resch(sChk, { format: { ...CHK, flammenVortrag: 3, flammenZuhoeren: 1 } });
pruefe('S5 Bearbeiten: 3/1', r.code === 200 && await spalten(sChk) === '3,1', r.body);
r = await resch(sChk, {});
pruefe('S5b ohne Format im Body: bleibt 3/1', r.code === 200 && await spalten(sChk) === '3,1');
r = await resch(sChk, { format: { ...CHK, zaehlt: true, flammenVortrag: 3, flammenZuhoeren: 1 } });
pruefe('S5c auf "zaehlt" umgestellt: NULL', r.code === 200 && await spalten(sChk) === 'null,null');
r = await resch(sChk, { format: { ...CHK, flammenVortrag: 2, flammenZuhoeren: 0 } });
pruefe('S5d zurueck: 2/0', r.code === 200 && await spalten(sChk) === '2,0');
r = await resch(sChk, { format: { ...CHK, flammenVortrag: 7, flammenZuhoeren: 0 } });
pruefe('S5e ungueltig beim Bearbeiten: 400, bleibt 2/0', r.code === 400 && await spalten(sChk) === '2,0', r.body);

// ── B) Bewerten: gedeckelt ───────────────────────────────────────────────────
const buche = async (s, p) => (await eins(`INSERT INTO talking_sessions (slot_id, presenter_id, thema) VALUES ($1,$2,'X') RETURNING id`, [s, p])).id;
const einl = async (sess, uid, rolle = 'zuhoeren') => (await eins(
  `INSERT INTO talking_invitations (session_id, listener_id, status, rolle) VALUES ($1,$2,'angenommen',$3) RETURNING id`, [sess, uid, rolle])).id;
const pres = (id, pokale) => srv.rufe('post', '/api/admin/talking-sessions/:id/confirm-presented', { session: A, params: { id }, body: { status: 'erledigt', pokale } });
const att = (id, pokale) => srv.rufe('post', '/api/admin/talking-invitations/:id/confirm-attended', { session: A, params: { id }, body: { status: 'erledigt', pokale } });
const gesp = async (tab, id) => (await eins(`SELECT pokale, ${tab === 's' ? 'presented_status' : 'attended_status'} AS st FROM ${tab === 's' ? 'talking_sessions' : 'talking_invitations'} WHERE id=$1`, [id]));
const runde = async slotId => {
  const s = await buche(slotId, P.ada), m = await einl(s, P.bo, 'vortrag'), z = await einl(s, P.cleo);
  await pres(s, 4); await att(m, 4); await att(z, 2);
  const [a, b, c] = [await gesp('s', s), await gesp('i', m), await gesp('i', z)];
  return `${a.pokale}/${b.pokale}/${c.pokale} ${a.st},${b.st},${c.st}`;
};
pruefe('B1 Checkout 2/0: Vortrag 4 -> 2, Mit-Vortrag 4 -> 2, Zuhoeren 2 -> 0 (hat stattgefunden)',
  await runde(sChk) === '2/2/0 erledigt,erledigt,erledigt');
pruefe('B2 Checkout ohne Werte (alt): wie beim Talk 4/4/2', await runde(sAlt) === '4/4/2 erledigt,erledigt,erledigt');
pruefe('B3 zaehlendes Format: wie beim Talk 4/4/2', await runde(sZaehlt) === '4/4/2 erledigt,erledigt,erledigt');
// Schutzregel: zaehlt das Format, gelten die Talk-Grenzen, auch wenn (anders als ueber die API
// moeglich) Werte in den Spalten stehen - Rangliste und "erreichbar" rechnen mit 4/2.
await db.query(`UPDATE talking_slots SET flammen_vortrag=1, flammen_zuhoeren=0 WHERE id=$1`, [sZaehlt]);
{
  const sid = (await eins(`SELECT id FROM talking_sessions WHERE slot_id=$1`, [sZaehlt])).id;
  const inv = (await db.query(`SELECT id, rolle FROM talking_invitations WHERE session_id=$1 ORDER BY id`, [sid])).rows;
  await pres(sid, 4);
  for (const i of inv) await att(i.id, i.rolle === 'vortrag' ? 4 : 2);
  const zuh = (await db.query(`SELECT pokale FROM talking_invitations WHERE session_id=$1 AND rolle <> 'vortrag'`, [sid])).rows.map(x => x.pokale);
  pruefe('B3b zaehlendes Format mit Werten in der Tabelle: trotzdem Talk-Grenzen (Vortrag 4, Zuhoeren 2)',
    (await gesp('s', sid)).pokale === 4 && zuh.length === 1 && zuh[0] === 2, zuh);
}
await db.query(`UPDATE talking_slots SET flammen_vortrag=NULL, flammen_zuhoeren=NULL WHERE id=$1`, [sZaehlt]);
const sTalk = (await anlegen(undefined)).body.ids[0];
pruefe('B4 normaler Talk: 4/4/2', await runde(sTalk) === '4/4/2 erledigt,erledigt,erledigt');
const sFb = (await anlegen(undefined, { typ: 'input' })).body.ids[0];
const fb = await buche(sFb, P.dan); await pres(fb, 4);
pruefe('B5 Fachbuero weiter hoechstens 1', (await gesp('s', fb)).pokale === 1);
r = await resch(sAlt, { format: { ...CHK, flammenVortrag: 1, flammenZuhoeren: 1 } });
pruefe('B6 Grenze spaeter gesenkt (1/1): schon vergebene Flammen bleiben gespeichert (4)',
  r.code === 200 && await spalten(sAlt) === '1,1'
  && (await eins(`SELECT ts.pokale FROM talking_sessions ts WHERE ts.slot_id=$1`, [sAlt])).pokale === 4, r.body);

// ── L) Listen liefern die Werte ──────────────────────────────────────────────
const kal = (await srv.rufe('get', '/api/calendar', { session: A })).body.slots.find(s => s.id === sChk);
const adm = (await srv.rufe('get', '/api/admin/talking-slots', { session: A, query: { subject: 'mathe' } })).body.find(s => s.id === sChk);
const vor = (await srv.rufe('get', '/api/admin/talk-formate', { session: A, query: { subjectId: String(F.mathe) } })).body.find(v => v.bezeichnung === 'Checkout');
pruefe('L1 Kalender, Talks-Reiter und Vorschlaege liefern flammenVortrag/-Zuhoeren',
  kal.flammenVortrag === 2 && kal.flammenZuhoeren === 0 && adm.flammenVortrag === 2 && adm.flammenZuhoeren === 0
  && vor && vor.flammenVortrag === 1 && vor.flammenZuhoeren === 1, [kal, adm && adm.flammenVortrag, vor]);
const mine = (await srv.rufe('get', '/api/talking-sessions/mine', { session: { userId: P.ada, role: 'student', klasse: 'M3M4' }, query: { subject: 'mathe' } })).body;
// Ein Format, das nicht zaehlt, steht bei den Schueler:innen unter "Weitere Formate" (formate.presenting).
const fmt = (mine.formate || {}).presenting || [];
const meinChk = fmt.find(s => s.bezeichnung === 'Checkout');
pruefe('L2 "Weitere Formate" liefert die Hoechstzahl mit (fuer die Anzeige "von hoechstens")',
  !!meinChk && meinChk.flammenVortrag === 2 && meinChk.flammenZuhoeren === 0
  && !(mine.presenting || []).some(s => s.bezeichnung === 'Checkout'), fmt.map(s => [s.bezeichnung, s.flammenVortrag, s.flammenZuhoeren]));

// ── P) Seite ─────────────────────────────────────────────────────────────────
let wer = { userId: LB, username: 'lb', role: 'admin', klasse: 'M3M4', superAdmin: false, defaultSubjectId: F.mathe };
let offen = 0;
const netz = [];
const serverFetch = srv.fetchFuer(() => ({ userId: wer.userId, role: wer.role, klasse: wer.klasse }));
seite.kontext.fetch = async (url, opt = {}) => {
  netz.push({ url, method: opt.method || 'GET', body: opt.body ? JSON.parse(opt.body) : null });
  offen++; try { return await serverFetch(url, opt); } finally { offen--; }
};
const meldungen = [];
seite.kontext.alert = t => meldungen.push(String(t));
seite.kontext.confirm = () => true;
const ruhe = async () => { do { await new Promise(r2 => setTimeout(r2, 5)); } while (offen > 0); await new Promise(r2 => setTimeout(r2, 5)); };
const lauf = (code, werte) => seite.lauf(code, werte);
const el = id => seite.element(id);
const wert = id => String(el(id).value);
const zeigt = id => el(id).style.display !== 'none';
await lauf(`me = __werte.me; activeSubject = 'mathe'; subjectsMeta = []; loadSubjectsMeta()`, { me: wer }); await ruhe();
const gesendet = pfad => netz.filter(n => n.url === pfad && n.body).pop().body;

await lauf('openTalkingSlotModal()'); await ruhe();
el('tslot-format').checked = true; lauf(`talkFormatUmschalten('tslot')`);
pruefe('P1 "Anderes Format" angeklickt: "🔥 Flammen" (höchstens je Person) sichtbar mit Vortrag 2, Zuhören 0',
  zeigt('tslot-format-flammen') && wert('tslot-format-fv') === '2' && wert('tslot-format-fz') === '0'
  && el('tslot-format-box').innerHTML.includes('🔥 Flammen') && el('tslot-format-box').innerHTML.includes('Höchstens so viele Flammen je Person (0 bis 4)')
  && !el('tslot-format-zaehlt').checked);
el('tslot-format-zaehlt').checked = true; lauf(`talkFormatZaehltUmschalten('tslot')`);
const beiZaehlt = zeigt('tslot-format-flammen');
el('tslot-format-zaehlt').checked = false; lauf(`talkFormatZaehltUmschalten('tslot')`);
pruefe('P2 mit "zählt"-Haken versteckt (Talk-Flammen), ohne wieder da', !beiZaehlt && zeigt('tslot-format-flammen'));
el('tslot-datum').value = tagIn(4); el('tslot-uhrzeit').value = '09:00'; el('tslot-format-name').value = 'Abschluss';
el('tslot-format-fv').value = '5';
const n0 = netz.length;
await lauf('submitTalkingSlot()'); await ruhe();
pruefe('P3 5 Flammen: Meldung wie vom Server, nichts gesendet',
  meldungen.pop() === 'Flammen höchstens: für Vortrag und Zuhören je 0 bis 4.' && !netz.slice(n0).some(n => n.method === 'POST'));
el('tslot-format-fv').value = '2';
await lauf('submitTalkingSlot()'); await ruhe();
const sNeu = (await eins(`SELECT id FROM talking_slots WHERE bezeichnung='Abschluss'`)).id;
pruefe('P4 gesendet mit flammenVortrag 2, flammenZuhoeren 0 - gespeichert',
  gesendet('/api/admin/talking-slots').format.flammenVortrag === 2 && gesendet('/api/admin/talking-slots').format.flammenZuhoeren === 0
  && await spalten(sNeu) === '2,0', gesendet('/api/admin/talking-slots'));
// Vorschlag: der zuletzt angelegte "Checkout" (sAlt, seit B6 1/1) bringt seine Werte mit.
await lauf('openTalkingSlotModal()'); await ruhe();
el('tslot-format').checked = true; lauf(`talkFormatUmschalten('tslot')`);
el('tslot-format-name').value = 'checkout'; lauf(`talkFormatVorschlag('tslot')`);
const vorschlag = (await srv.rufe('get', '/api/admin/talk-formate', { session: A, query: { subjectId: String(F.mathe) } })).body.find(v => v.bezeichnung === 'Checkout');
pruefe('P5 ein Vorschlag setzt seine Flammen ein (1/1 statt der Vorgabe 2/0)', vorschlag.flammenVortrag === 1 && wert('tslot-format-fv') === '1'
  && wert('tslot-format-fz') === '1' && zeigt('tslot-format-flammen'), [vorschlag, wert('tslot-format-fv')]);

// Bearbeiten
await db.query(`UPDATE talking_slots SET flammen_vortrag=NULL, flammen_zuhoeren=NULL WHERE id=$1`, [sAlt]);
// Das Fenster nimmt den Termin zuerst aus der Talks-Reiter-Liste - beide neu laden.
await lauf('loadCalendar()'); await lauf('loadTalkingAdmin()'); await ruhe();
lauf(`openTalkingSlotEditModal(${sAlt}, 'calendar')`); await ruhe();
pruefe('P6 alter Checkout ohne Werte: zeigt, was gilt (4/2)', wert('tsedit-format-fv') === '4' && wert('tsedit-format-fz') === '2' && zeigt('tsedit-format-flammen'),
  [wert('tsedit-format-fv'), wert('tsedit-format-fz')]);
lauf(`openTalkingSlotEditModal(${sChk}, 'calendar')`); await ruhe();
pruefe('P7 Checkout 2/0: zeigt 2/0', wert('tsedit-format-fv') === '2' && wert('tsedit-format-fz') === '0');
lauf(`openTalkingSlotEditModal(${sZaehlt}, 'calendar')`); await ruhe();
pruefe('P8 zaehlendes Format: Feld versteckt, vorbelegt 2/0 fuers Abwaehlen', !zeigt('tsedit-format-flammen')
  && wert('tsedit-format-fv') === '2' && wert('tsedit-format-fz') === '0');

// Bewerten im Talks-Reiter
await lauf('loadTalkingAdmin()'); await ruhe();
const personen = id => lauf(`JSON.stringify(talkPersonen(talkingAdminSlots.find(s => s.id === ${id})).map(p => p.name + ':' + p.max))`);
pruefe('P9b zaehlendes Format mit Werten: die Seite nimmt trotzdem die Talk-Grenzen',
  lauf(`talkMaxFlammen({ zaehlt: true, flammenVortrag: 1, flammenZuhoeren: 0 }, true)`) === 4
  && lauf(`talkMaxFlammen({ zaehlt: true, flammenVortrag: 1, flammenZuhoeren: 0 }, false)`) === 2
  && lauf(`talkMaxFlammen({ flammenVortrag: 1 }, true)`) === 4);
pruefe('P9 je Person die Hoechstzahl: Checkout ada 2, bo (Mit-Vortrag) 2, cleo 0; Talk 4/4/2',
  personen(sChk) === JSON.stringify(['ada:2', 'bo:2', 'cleo:0']) && personen(sTalk) === JSON.stringify(['ada:4', 'bo:4', 'cleo:2']),
  [personen(sChk), personen(sTalk)]);
const zbKnoepfe = (id, name) => lauf(`(() => { const p = talkPersonen(talkingAdminSlots.find(s => s.id === ${id})).find(x => x.name === '${name}');
  return [...talkZbPersonHtml(p).matchAll(/class="lzk-pokal-btn[^"]*"[^>]*>([^<]*)</g)].map(m => m[1]).join('|'); })()`);
pruefe('P10 Knoepfe unter "Noch zu bewerten": cleo im Checkout nur ✗ und ○, ada bis 🔥🔥',
  !zbKnoepfe(sChk, 'cleo').includes('🔥') && zbKnoepfe(sChk, 'ada').includes('🔥🔥') && !zbKnoepfe(sChk, 'ada').includes('🔥🔥🔥')
  && zbKnoepfe(sTalk, 'ada').includes('🔥🔥🔥🔥'), [zbKnoepfe(sChk, 'cleo'), zbKnoepfe(sChk, 'ada')]);
lauf(`(() => { const p = talkPersonen(talkingAdminSlots.find(s => s.id === ${sChk})).find(x => x.name === 'cleo'); eval(talkRateAufruf(p).replace(/&quot;/g, '"')); })()`);
const modalKnoepfe = [...el('trate-modal-pokale').innerHTML.matchAll(/data-v="(\d+)"/g)].map(m => m[1]).join();
pruefe('P11 Bewertungsfenster fuer cleo (Zuhoeren 0): nur "0 🔥"', modalKnoepfe === '0', modalKnoepfe);
pruefe('P12 Anzeige: ohne erreichbare Flammen "✓", mehr als erlaubt (alt) werden alle gezeigt',
  lauf(`talkingPokalStr(0, 0)`).includes('✓') && (lauf(`talkingPokalStr(4, 2)`).match(/🔥/g) || []).length === 4
  && (lauf(`talkingPokalStr(1, 2)`).match(/🔥/g) || []).length === 2);

// Schueler:innen sehen es unter "Weitere Formate": die Zelle des Checkouts (07:00) zeigt so viele
// Flammen, wie es dort hoechstens gibt - ada 2 von 2, bo (Mit-Vortrag) 2 von 2, cleo (Zuhoeren 0) "✓".
const formatZelle = async (name, uhrzeit) => {
  wer = { userId: P[name], username: name, role: 'student', klasse: 'M3M4' };
  await lauf(`me = __werte.me; activeSubject = 'mathe'; loadTalkingStudent()`, { me: wer }); await ruhe();
  const html = el('talking-student').innerHTML;
  const block = html.slice(html.indexOf('Weitere Formate'));
  return block.split('tsum-cell tsum-cell-wide').find(z => z.includes(uhrzeit)) || '';
};
const flammen = z => (z.match(/🔥/g) || []).length;
const adaZ = await formatZelle('ada', '07:00');
pruefe('P13 Schueler-Ansicht Vortrag: Checkout 2/0 zeigt ada 2 + bo 2 Flammen, cleo "✓" (ohne Flammen)',
  flammen(adaZ) === 4 && adaZ.includes('ohne Flammen') && !adaZ.includes('opacity:.18'), [flammen(adaZ), adaZ.slice(0, 200)]);
const cleoZ = await formatZelle('cleo', '07:00');
const cleoAlt = await formatZelle('cleo', '08:00');
pruefe('P14 Schueler-Ansicht Zuhoeren: Checkout 2/0 nur "✓"; alter Checkout ohne Werte 2 von 2 wie beim Talk',
  flammen(cleoZ) === 0 && cleoZ.includes('ohne Flammen') && flammen(cleoAlt) === 2, [flammen(cleoZ), flammen(cleoAlt)]);

console.log(`\n${ok} Pruefungen ok`);
process.exit(0);
