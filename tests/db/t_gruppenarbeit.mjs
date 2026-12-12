// Gruppenarbeit im Fachbuero (Nutzerwunsch 2026-12-02) - Server und Seite ZUSAMMEN (pglite):
//  - Lernbegleitung legt Fachbueros mit Haken "👥 Gruppenarbeit" an; ein Zeitraum Von-Bis wird in
//    Termine der Dauer geteilt (Vorgabe 15 Min), auch als Reihe; Veranstaltungen sperren einzelne;
//    das Thema bringt die Gruppe mit; nicht bei Talks und Lernberatung,
//  - eine Schueler:in bucht mit Thema und Gruppe; danach kommt niemand mehr per "Mitmachen" dazu,
//    kein Wunsch laesst sich daranhaengen,
//  - Seite: Formular (Von/Bis, Hinweis, Fehler), Kachel "👥 Gruppe", eigene Buendel, kein Mitmachen,
//    Buchungsfenster "Deine Gruppe", Wunschliste ohne.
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
const LB = await neu('lb', 'admin');
const P = {};
for (const n of ['ada', 'bo', 'cleo', 'dan', 'eva']) P[n] = await neu(n);
const A = { userId: LB, role: 'admin', klasse: 'M3M4' };
const S = n => ({ userId: P[n], role: 'student', klasse: 'M3M4' });

const seite = ladeSeite();
const T = seite.lauf(`(() => { const m = lwMonday(); m.setDate(m.getDate() + 7);
  return [0, 1, 2, 3, 4].map(i => { const d = new Date(m); d.setDate(m.getDate() + i); return lwDateStr(d); }); })()`);
const [MO, DI, MI, DO] = T;
const anlegen = body => srv.rufe('post', '/api/admin/talking-slots', { session: A, body: { typ: 'input', subjectId: F.mathe, ort: 'R1', ...body } });
const termine = async datum => alle(`SELECT id, uhrzeit, dauer, gruppenarbeit AS g, thema FROM talking_slots WHERE datum=$1 ORDER BY uhrzeit`, [datum]);

// ── A) Anlegen ───────────────────────────────────────────────────────────────
let r = await anlegen({ datum: MO, uhrzeit: '10:45', bis: '12:15', dauer: 15, gruppenarbeit: true, thema: 'soll weg' });
let t = await termine(MO);
pruefe('A1 10:45–12:15 à 15 Min: sechs Gruppenarbeiten, ohne Thema', r.code === 200 && r.body.count === 6 && r.body.ids.length === 6
  && t.map(x => x.uhrzeit).join() === '10:45,11:00,11:15,11:30,11:45,12:00' && t.every(x => x.g && x.dauer === 15 && x.thema === ''), [r.body, t]);
r = await anlegen({ datum: DI, uhrzeit: '08:45', bis: '09:20', dauer: 15, gruppenarbeit: true });
pruefe('A2 was nicht mehr ganz passt, entfaellt (08:45–09:20 -> 2 Termine)', (await termine(DI)).map(x => x.uhrzeit).join() === '08:45,09:00');
const fehler = [];
for (const b of [{ uhrzeit: '10:00', bis: '09:00' }, { uhrzeit: '10:00', bis: '10:10' }, { uhrzeit: '08:00', bis: '15:00', dauer: 15 }, { uhrzeit: '', bis: '10:00' }]) {
  const x = await anlegen({ datum: MI, dauer: 15, gruppenarbeit: true, ...b });
  fehler.push(x.code + ':' + x.body.error);
}
pruefe('A3 Bis vor Von, zu kurz, mehr als 24, ohne Von: 400 mit Grund - nichts angelegt', fehler[0].startsWith('400:Bitte „Von“ und „Bis“')
  && fehler[1] === '400:Der Zeitraum ist kürzer als ein Termin (15 Min).' && fehler[2].startsWith('400:Höchstens 24 Termine')
  && fehler[3].startsWith('400:Bitte „Von“') && (await termine(MI)).length === 0, fehler);
r = await anlegen({ datum: MI, uhrzeit: '12:30', dauer: 15, gruppenarbeit: true });
pruefe('A4 ohne Bis: ein Termin', r.body.count === 1 && (await termine(MI)).map(x => x.uhrzeit + ':' + x.g).join() === '12:30:true');
r = await anlegen({ datum: MI, uhrzeit: '13:15', bis: '14:00', dauer: 15, gruppenarbeit: 'ja' });
pruefe('A5 nur gruppenarbeit === true zaehlt; ohne den Haken wird auch nichts geteilt', r.body.count === 1
  && (await termine(MI)).filter(x => x.uhrzeit === '13:15' && !x.g).length === 1);
r = await srv.rufe('post', '/api/admin/talking-slots', { session: A, body: { typ: 'talk', halbjahr: '2627_1', subjectId: F.mathe, datum: DO, uhrzeit: '08:45', bis: '09:30', dauer: 15, gruppenarbeit: true } });
const lb = await anlegen({ datum: DO, uhrzeit: '10:45', bis: '11:30', dauer: 15, gruppenarbeit: true, subjectId: F.lernberatung });
pruefe('A6 nicht bei Talks und nicht bei Lernberatung (je ein normaler Termin)', r.body.count === 1 && lb.body.count === 1
  && (await termine(DO)).every(x => !x.g), await termine(DO));
// Reihe + Veranstaltung fuer alle mitten im Zeitraum
const fr1 = T[4];
const fr2 = (() => { const d = new Date(fr1 + 'T00:00:00'); d.setDate(d.getDate() + 7); return seite.lauf('lwDateStr(__werte.d)', { d }); })();
await srv.rufe('post', '/api/admin/veranstaltungen', { session: A, body: { titel: 'Forumstheater', datumVon: fr1, datumBis: fr1, von: '11:00', bis: '11:30', alle: true } });
r = await anlegen({ recurring: { weekday: 5, von: fr1, bis: fr2 }, uhrzeit: '10:45', bis: '11:45', dauer: 15, gruppenarbeit: true });
pruefe('A7 Reihe (2 Freitage) à 4: am ersten Freitag fallen 11:00 und 11:15 weg (Veranstaltung) - einmal gemeldet',
  r.code === 200 && r.body.count === 6 && (await termine(fr1)).map(x => x.uhrzeit).join() === '10:45,11:30'
  && (await termine(fr2)).length === 4 && JSON.stringify(r.body.gesperrt) === JSON.stringify([{ datum: fr1, titel: 'Forumstheater' }]), [r.body, await termine(fr1)]);

// ── B) Buchen und dazukommen ─────────────────────────────────────────────────
const [g1, g2] = (await termine(MO)).map(x => x.id);
r = await srv.rufe('post', '/api/talking-sessions', { session: S('ada'), body: { slotId: g1, thema: 'Plakat', inviteeIds: [P.bo, P.cleo] } });
const sess = (await eins(`SELECT id FROM talking_sessions WHERE slot_id=$1`, [g1])).id;
pruefe('B1 ada bucht mit Thema und ihrer Gruppe (bo, cleo sind direkt dabei)', r.code === 200
  && (await alle(`SELECT listener_id AS u, status FROM talking_invitations WHERE session_id=$1 ORDER BY listener_id`, [sess])).map(x => x.status).join() === 'angenommen,angenommen', r);
const mitmachen = (n, id) => srv.rufe('post', '/api/talking-slots/:id/request', { session: S(n), params: { id } });
r = await mitmachen('dan', g1);
pruefe('B2 dan will mitmachen: 409 - die Gruppenarbeit gehoert einer Gruppe', r.code === 409 && r.body.error === '👥 Diese Gruppenarbeit hat schon eine Gruppe gebucht.'
  && !(await eins(`SELECT 1 FROM talking_invitations WHERE session_id=$1 AND listener_id=$2`, [sess, P.dan])), r);
r = await srv.rufe('post', '/api/talking-sessions', { session: S('dan'), body: { slotId: g1, thema: 'Auch', inviteeIds: [] } });
pruefe('B3 ... und buchen geht auch nicht mehr', r.code >= 400 && (await eins(`SELECT presenter_id AS p FROM talking_sessions WHERE slot_id=$1`, [g1])).p === P.ada, r);
r = await mitmachen('dan', g2);
pruefe('B4 eine freie Gruppenarbeit bucht man (mit Thema), Mitmachen gibt es da nicht', r.code === 400, r);
await db.query(`INSERT INTO talking_invitations (session_id, listener_id, status) VALUES ($1,$2,'abgelehnt')`, [sess, P.eva]);
r = await mitmachen('eva', g1);
pruefe('B5 wer schon auf der Liste steht (alte Absage), kommt wieder dazu', r.code === 200
  && (await eins(`SELECT status FROM talking_invitations WHERE session_id=$1 AND listener_id=$2`, [sess, P.eva])).status === 'angenommen', r);
const normal = (await anlegen({ datum: DI, uhrzeit: '12:30', dauer: 45 })).body.ids[0];
await srv.rufe('post', '/api/talking-sessions', { session: S('ada'), body: { slotId: normal, thema: 'Normal', inviteeIds: [] } });
r = await mitmachen('dan', normal);
pruefe('B6 zum Vergleich: beim normalen Fachbuero macht dan weiter mit', r.code === 200, r);
const wunsch = (await eins(`INSERT INTO wunsch (klasse, user_id, subject_id, titel) VALUES ('M3M4',$1,$2,'Brüche') RETURNING id`, [P.dan, F.mathe])).id;
r = await srv.rufe('post', '/api/admin/wuensche/:id/termin', { session: A, params: { id: wunsch }, body: { slotId: g2 } });
pruefe('B7 kein Wunsch an einer Gruppenarbeit', r.code === 409 && !(await eins(`SELECT 1 FROM talking_sessions WHERE slot_id=$1`, [g2])), r);
const kal = (await srv.rufe('get', '/api/calendar', { session: S('dan') })).body.slots;
// Eine Gruppenarbeit in der Woche, die die Login-Seite zeigt (dieselbe Montagsregel wie lwMonday).
const pubGa = (await anlegen({ datum: seite.lauf('lwDateStr(lwMonday())'), uhrzeit: '15:00', dauer: 15, gruppenarbeit: true })).body.ids[0];
const pub = (await srv.rufe('get', '/api/public/week', {})).body;
pruefe('B8 Kalender liefert gruppenarbeit', kal.find(s => s.id === g1).gruppenarbeit === true && kal.find(s => s.id === normal).gruppenarbeit === false);
pruefe('B9 die oeffentliche Woche auch', (pub.slots || []).some(s => s.id === pubGa && s.gruppenarbeit === true), pub.slots);
const alt = (await eins(`INSERT INTO talking_slots (klasse, datum, uhrzeit, ort, halbjahr, admin_id, typ, dauer, subject_id)
  VALUES ('M3M4',$1,'14:00','R1','',$2,'input',45,$3) RETURNING gruppenarbeit AS g`, [DI, LB, F.mathe])).g;
pruefe('B10 Bestand: ein Termin von vorher (ohne die Angabe) ist ein normales Fachbuero', alt === false);

// ── P) Seite: Lernbegleitung legt an ─────────────────────────────────────────
let wer = { userId: LB, username: 'lb', role: 'admin', klasse: 'M3M4', superAdmin: false, defaultSubjectId: F.mathe };
let offen = 0;
const serverFetch = srv.fetchFuer(() => ({ userId: wer.userId, role: wer.role, klasse: wer.klasse }));
seite.kontext.fetch = async (...a) => { offen++; try { return await serverFetch(...a); } finally { offen--; } };
const meldungen = [];
seite.kontext.alert = t2 => meldungen.push(String(t2));
const ruhe = async () => { do { await new Promise(r2 => setTimeout(r2, 5)); } while (offen > 0); await new Promise(r2 => setTimeout(r2, 5)); };
const lauf = (code, werte) => seite.lauf(code, werte);
const el = id => seite.element(id);
const wert = id => String(el(id).value);
await lauf(`me = __werte.me; activeSubject = 'mathe'; subjectsMeta = []; loadSubjectsMeta()`, { me: wer }); await ruhe();
await lauf(`openInputSlotModal(__werte.d)`, { d: MI }); await ruhe();
pruefe('P1 Fenster: Haken aus, kein "Bis", Thema da, Dauer aus dem Fach', !el('islot-gruppe').checked && el('islot-ende-feld').style.display === 'none'
  && el('islot-thema-gruppe').style.display === '' && wert('islot-dauer') === '45' && el('islot-gruppe-zeile').style.display === ''
  && lies('public/index.html').includes('<input type="checkbox" id="islot-gruppe" onchange="islotGruppeUmschalten()"> 👥 Gruppenarbeit – nur der Raum, je Termin eine Gruppe'));
el('islot-gruppe').checked = true;
lauf('islotGruppeUmschalten()');
pruefe('P2 Haken an: Von/Bis, 15 Min je Gruppe, kein Themenfeld', el('islot-ende-feld').style.display === '' && el('islot-thema-gruppe').style.display === 'none'
  && el('islot-uhrzeit-lbl').textContent === 'Von' && el('islot-dauer-lbl').textContent === 'Dauer je Gruppe (Minuten)' && wert('islot-dauer') === '15'
  && el('islot-gruppe-hinweis').textContent === '„Von“ und „Bis“ angeben – der Zeitraum wird in Termine je Gruppe geteilt.');
el('islot-uhrzeit').value = '08:45'; el('islot-ende').value = '10:15';
lauf('islotGruppeHinweis()');
pruefe('P3 Hinweis rechnet mit: 6 Termine', el('islot-gruppe-hinweis').textContent === '→ 6 Termine à 15 Min (08:45–10:15), je Termin eine Gruppe', el('islot-gruppe-hinweis').textContent);
el('islot-ende').value = '08:30';
lauf('islotGruppeHinweis()');
const vorP4 = (await termine(MI)).length;
await lauf('submitInputSlot()'); await ruhe();
pruefe('P4 "Bis" vor "Von": Hinweis und Fehler, nichts angelegt', el('islot-gruppe-hinweis').textContent.startsWith('Bitte „Von“ und „Bis“')
  && el('islot-error').style.display === 'block' && (await termine(MI)).length === vorP4, el('islot-error').textContent);
el('islot-ende').value = '10:15';
el('islot-thema').value = 'bleibt leer';
await lauf('submitInputSlot()'); await ruhe();
const neu6 = (await termine(MI)).filter(x => x.g && x.uhrzeit < '10:15');
pruefe('P5 gespeichert: 6 Gruppenarbeiten à 15 Min, ohne Thema', neu6.map(x => x.uhrzeit).join() === '08:45,09:00,09:15,09:30,09:45,10:00'
  && neu6.every(x => x.dauer === 15 && x.thema === ''), neu6);
await lauf(`openInputSlotModal(__werte.d)`, { d: MI }); await ruhe();
pruefe('P6 neu geoeffnet: Haken wieder aus, Bis leer', !el('islot-gruppe').checked && wert('islot-ende') === '' && el('islot-ende-feld').style.display === 'none');
el('islot-gruppe').checked = true; lauf('islotGruppeUmschalten()');
el('islot-gruppe').checked = false; lauf('islotGruppeUmschalten()');
pruefe('P7 Haken wieder weg: Fach-Dauer, Thema zurueck', wert('islot-dauer') === '45' && el('islot-thema-gruppe').style.display === '' && el('islot-ende-feld').style.display === 'none');
el('islot-gruppe').checked = true; lauf('islotGruppeUmschalten()');
el('islot-subject').value = String(F.lernberatung);
lauf('applyInputSlotSubjectDefaults()');
pruefe('P8 Lernberatung: keine Gruppenarbeit (Zeile weg, Haken aus)', el('islot-gruppe-zeile').style.display === 'none' && !el('islot-gruppe').checked
  && el('islot-thema-gruppe').style.display === '');

// Admin-Woche: Kachel und Leiste
await lauf(`_awWoche = 1; loadCalendar()`); await ruhe();
const aw = el('cal-adminweek').innerHTML;
pruefe('P9 Admin-Woche: die Kacheln tragen "👥 Gruppe"', aw.includes('<span class="lw-typ">👥 Gruppe</span>'), aw.slice(0, 600));
lauf(`document.getElementById('cal-adminweek').innerHTML = '<div id="aw-actionbar"></div>'; _awPicked = ${g1}; awRenderBar();`);
pruefe('P10 Leiste: "Gruppenarbeit · Mathe-Fachbüro" im Kopf (nicht fachgebunden, nur der Raum)', el('aw-actionbar').innerHTML.includes('Gruppenarbeit · Mathe-Fachbüro'), el('aw-actionbar').innerHTML.slice(0, 300));
pruefe('P11 Wunschliste bietet keine Gruppenarbeit an', !lauf(`wunschFreieTermine({ subjectId: ${F.mathe} }).some(s => s.gruppenarbeit)`)
  && lauf(`wunschFreieTermine({ subjectId: ${F.mathe} }).length`) > 0);

// ── S) Seite: Schueler:innen ─────────────────────────────────────────────────
wer = { userId: P.dan, username: 'dan', role: 'student', klasse: 'M3M4' };
await lauf(`me = __werte.me; _mwWoche = 1; _mwPicked = null; loadMyWeek()`, { me: wer }); await ruhe();
const woche = el('home-myweek').innerHTML;
const serien = [...woche.matchAll(/<div class="mw-serie">[\s\S]*?<div class="mw-serie-kinder"/g)].map(m => m[0]);
// Gebuendelt wird je Block des Rasters (wie bei allen Serien): Mo 11:00-11:30 und 11:30-12:15.
const moA = serien.find(x => x.includes('11:00–11:30')), moB = serien.find(x => x.includes('11:30–12:15'));
// Seit 2026-12-03 ist der Serienkopf fuer Schueler:innen kompakt: "2 frei" sichtbar, "2 × 15 Min" im Tooltip.
pruefe('S1 Woche: freie Gruppenarbeiten gebuendelt ("2 × 15 Min", "3 × 15 Min", "👥 Gruppe") - die vergebene (10:45) nicht',
  !!moA && !!moB && moA.includes('<span class="mw-chip-status lw-frei">2 frei</span>') && moA.includes('· 2 × 15 Min ·')
  && moB.includes('<span class="mw-chip-status lw-frei">3 frei</span>') && moB.includes('· 3 × 15 Min ·')
  && [moA, moB].every(x => x.includes('<span class="lw-typ">👥 Gruppe</span>')) && !serien.some(x => x.includes('10:45–')), serien.map(x => x.slice(0, 200)));
pruefe('S1b Gruppenarbeit und normales Fachbuero direkt hintereinander: zwei Buendel, nie eins',
  lauf(`lwSerien([{ subjectId: 1, typ: 'input', uhrzeit: '10:00', dauer: 15, gruppenarbeit: true },
    { subjectId: 1, typ: 'input', uhrzeit: '10:15', dauer: 15, gruppenarbeit: false }], () => true).length`) === 2
  && lauf(`lwSerien([{ subjectId: 1, typ: 'input', uhrzeit: '10:00', dauer: 15, gruppenarbeit: true },
    { subjectId: 1, typ: 'input', uhrzeit: '10:15', dauer: 15, gruppenarbeit: true }], () => true).length`) === 1);
const slot = id => lauf(`_mwSlots.find(s => s.id === ${id})`);
pruefe('S2 vergebene Gruppenarbeit: grau, "vergeben", Hinweis statt Mitmachen', lauf(`lwFreiKlasse(_mwSlots.find(s => s.id === ${g1}))`) === 'ist-vergeben'
  && lauf(`lwStandText(_mwSlots.find(s => s.id === ${g1}), '')`) === 'vergeben'
  && JSON.stringify(lauf(`mwAktion(_mwSlots.find(s => s.id === ${g1}))`)) === JSON.stringify({ hinweis: '👥 Gruppenarbeit – schon an eine Gruppe vergeben.' }), slot(g1));
pruefe('S3 freie Gruppenarbeit: "👥 Gruppenarbeit buchen"', lauf(`mwAktion(_mwSlots.find(s => s.id === ${g2})).text`) === '👥 Gruppenarbeit buchen');
pruefe('S4 normales Fachbuero zum Vergleich: Mitmachen (dan ist schon dabei - also eins ohne ihn)',
  lauf(`lwPlaetzeFrei(Object.assign({}, _mwSlots.find(s => s.id === ${g1}), { gruppenarbeit: false }))`) === true);
await lauf(`calData = { slots: _mwSlots }; openCalBookModal(${g2})`);
pruefe('S5 Buchungsfenster: Titel, Hinweis, "Deine Gruppe"', el('calbook-title').textContent === '👥 Gruppenarbeit buchen · Mathe-Fachbüro'
  && el('calbook-info').textContent.endsWith(' · Nur der Raum für eure Gruppe, ohne Lernbegleitung – danach kommt niemand mehr dazu.')
  && el('calbook-cm-label').textContent === 'Deine Gruppe (Mitschüler:innen auswählen)' && el('calbook-cm-gruppe').style.display === '', el('calbook-info').textContent);
lauf(`openCalBookModal(${normal})`);
pruefe('S6 ... beim normalen Fachbuero wie bisher', el('calbook-title').textContent === '📘 Mathe-FaBü buchen'
  && el('calbook-cm-label').textContent === 'Mitschüler:innen mitbringen (optional)' && !el('calbook-info').textContent.includes('eure Gruppe'));
// Kalender-Tag: kein "Mitmachen" an der vergebenen Gruppenarbeit. Schueler:innen sehen dort seit
// "Kalender nur eigene Termine" fremde gar nicht - geprueft wird die Absicherung, als stuenden sie da.
await lauf(`loadCalendar()`); await ruhe();
lauf(`var __zeigenEcht = calImKalenderZeigen; calImKalenderZeigen = () => true; calSelected = __werte.d; renderCalDetail(); calImKalenderZeigen = __zeigenEcht;`, { d: MO });
const tag = el('cal-detail').innerHTML;
pruefe('S7 Kalender-Tag: an der vergebenen Gruppenarbeit kein "Mitmachen", an freien "👥 Gruppenarbeit buchen"',
  !tag.includes(`calRequestJoin(${g1})`) && tag.includes(`onclick="openCalBookModal(${g2})">👥 Gruppenarbeit buchen</button>`), tag.slice(0, 800));
pruefe('S8 keine Fehlermeldung unterwegs', meldungen.length === 0, meldungen);

console.log(`\n${ok} Pruefungen ok`);
process.exit(0);
