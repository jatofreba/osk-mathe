// "Meine Woche" uebersichtlicher (Nutzerwunsch 2026-12-03) - Seite mit echtem Server (pglite):
//  H) Heute: Marke im Tageskopf + Rahmen der Spalte; vergangene Tage der laufenden Woche blasser,
//     in anderen Wochen nicht,
//  L) Legende eingeklappt ("ⓘ Zeichen erklärt"), offen/zu je Geraet gemerkt,
//  U) Umschalter "Meine Termine | Alle" (Schueler:innen und Lernbegleitung), gemerkt, Vorgabe "alle",
//  N) nicht moegliche Angebote einer Zelle als EINE aufklappbare Zeile (mit gemeinsamem Grund),
//  G) Gruppenarbeit: nicht fachgebunden - gewaehlt wird das Fachbuero (Raum), dessen Farbe sie traegt.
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
const F = {}, FARBE = {};
for (const r of (await db.query(`SELECT id, key, color FROM subjects`)).rows) { F[r.key] = r.id; FARBE[r.key] = r.color; }
const neu = async (name, rolle = 'student', fach = null) => (await eins(
  `INSERT INTO users (username, password_hash, klasse, role, created_at, default_subject_id) VALUES ($1,'x','M3M4',$2, NOW() - INTERVAL '2 years', $3) RETURNING id`,
  [name, rolle, fach])).id;
const LB = await neu('lb', 'admin', F.mathe), LB2 = await neu('lb_zwei', 'admin', F.englisch);
const P = {};
for (const n of ['ada', 'bo', 'cleo']) P[n] = await neu(n);

// "Jetzt" = Mittwoch der naechsten Woche, 07:30 (Mo/Di vorbei, Do/Fr kommen noch).
const probe = ladeSeite();
const MI = probe.lauf(`(() => { const m = lwMonday(); m.setDate(m.getDate() + 9); return lwDateStr(m); })()`);
const seite = ladeSeite({ heute: MI + 'T07:30:00' });
const speicher = new Map();
let speicherKaputt = false;
seite.kontext.localStorage = {
  getItem: k => { if (speicherKaputt) throw new Error('gesperrt'); return speicher.has(k) ? speicher.get(k) : null; },
  setItem: (k, v) => { if (speicherKaputt) throw new Error('gesperrt'); speicher.set(k, String(v)); },
};
const woche = n => seite.lauf(`(() => { const m = lwMonday(); m.setDate(m.getDate() + 7 * ${n});
  return [0, 1, 2, 3, 4].map(i => { const d = new Date(m); d.setDate(m.getDate() + i); return lwDateStr(d); }); })()`);
const D = woche(0), N = woche(1);
pruefe('V0 Vorbereitung: "heute" ist der Mittwoch der angezeigten Woche', D[2] === MI, D);

const slot = async (datum, uhr, { fach = F.mathe, admin = LB, typ = 'input', dauer = 45, ga = false, thema = '' } = {}) => (await eins(
  `INSERT INTO talking_slots (klasse, datum, uhrzeit, ort, halbjahr, admin_id, typ, dauer, subject_id, thema, gruppenarbeit)
   VALUES ('M3M4',$1,$2,'R1','2627_1',$3,$4,$5,$6,$7,$8) RETURNING id`, [datum, uhr, admin, typ, dauer, fach, thema, ga])).id;
const buche = async (s, p, thema = 'X') => (await eins(`INSERT INTO talking_sessions (slot_id, presenter_id, thema) VALUES ($1,$2,$3) RETURNING id`, [s, p, thema])).id;
const einl = async (sess, uid, status = 'angenommen') => (await eins(
  `INSERT INTO talking_invitations (session_id, listener_id, status) VALUES ($1,$2,$3) RETURNING id`, [sess, uid, status])).id;

// Woche D (Do = D[3], Fr = D[4] liegen noch vor "jetzt")
const eigen = await slot(D[3], '08:45'); await buche(eigen, P.ada, 'Brüche');               // ada bucht
const ueber = await slot(D[3], '09:00', { fach: F.englisch, admin: LB2 });                  // ueberschneidet sich damit
const frei1 = await slot(D[4], '08:45');                                                   // frei
const eingeladen = await slot(D[4], '12:30', { typ: 'talk', dauer: 15 });
await einl(await buche(eingeladen, P.bo, 'Kreise'), P.ada, 'eingeladen');                  // ada eingeladen
const abgesagt = await slot(D[4], '12:45', { typ: 'talk', dauer: 15 });
await einl(await buche(abgesagt, P.cleo, 'Dreiecke'), P.ada, 'abgelehnt');                   // ada hat abgesagt
const vstSlots = [];
for (const z of ['10:45', '11:00', '11:15']) vstSlots.push(await slot(D[3], z, { dauer: 15 }));
await srv.rufe('post', '/api/admin/veranstaltungen', { session: { userId: LB, role: 'admin', klasse: 'M3M4' },
  body: { titel: 'Forumstheater', datumVon: D[3], datumBis: D[3], von: '10:45', bis: '11:30', alle: true } });
const fremdTalk = await slot(D[4], '10:45', { typ: 'talk', dauer: 15, fach: F.englisch, admin: LB2 });
await buche(fremdTalk, P.bo, 'Weather');
const ga = await slot(D[4], '09:30', { fach: F.englisch, admin: LB2, ga: true, dauer: 15 });
await buche(ga, P.cleo, 'Plakat');
// Woche N: nur fremde Angebote, nichts von ada, nichts von lb
await slot(N[1], '08:45', { fach: F.englisch, admin: LB2 });

let wer;
let offen = 0;
const serverFetch = srv.fetchFuer(() => ({ userId: wer.userId, role: wer.role, klasse: 'M3M4' }));
seite.kontext.fetch = async (...a) => { offen++; try { return await serverFetch(...a); } finally { offen--; } };
const meldungen = [];
seite.kontext.alert = t => meldungen.push(String(t));
const ruhe = async () => { do { await new Promise(r => setTimeout(r, 5)); } while (offen > 0); await new Promise(r => setTimeout(r, 5)); };
const lauf = (code, werte) => seite.lauf(code, werte);
const el = id => seite.element(id);
const koepfe = h => [...h.matchAll(/<div class="lw-dayhead([^"]*)">/g)].map(m => m[1].trim());
const zellen = h => [...h.matchAll(/<div class="lw-cell([^"]*)"/g)].map(m => m[1]);
const ids = (h, attr) => [...h.matchAll(new RegExp(attr + '="(\\d+)"', 'g'))].map(m => Number(m[1])).sort((a, b) => a - b);

// ── Schueler:in ──────────────────────────────────────────────────────────────
wer = { userId: P.ada, username: 'ada', role: 'student', klasse: 'M3M4' };
const zeigeS = async n => { await lauf(`me = __werte.me; activeSubject = 'mathe'; _mwWoche = ${n}; loadMyWeek()`, { me: wer }); await ruhe(); return el('home-myweek').innerHTML; };
let h = await zeigeS(0);

// H) Heute
pruefe('H1 Tageskopf: Mo/Di vorbei, Mi heute (mit Marke), Do/Fr normal', JSON.stringify(koepfe(h)) === JSON.stringify(['lw-tag-vorbei', 'lw-tag-vorbei', 'lw-tag-heute', '', ''])
  && (h.match(/<span class="lw-heute-marke">Heute<\/span>/g) || []).length === 1, koepfe(h));
let z = zellen(h);
pruefe('H2 Zellen: jede Zeile traegt die Spalten-Klassen (5 Bloecke)', z.length === 25
  && z.every((k, i) => (i % 5 === 2) === k.includes(' lw-tag-heute') && (i % 5 < 2) === k.includes(' lw-tag-vorbei')), z);
h = await zeigeS(1);
pruefe('H3 naechste Woche: weder Heute noch blass', koepfe(h).every(k => k === '') && !h.includes('lw-heute-marke') && !h.includes('lw-tag-'), koepfe(h));
h = await zeigeS(0);

// L) Legende
pruefe('L1 Legende eingeklappt unter "ⓘ Zeichen erklärt"', h.includes('<details class="mw-legende-box" ontoggle="lwLegendeMerken(this.open)"><summary>ⓘ Zeichen erklärt</summary><div class="mw-legend">')
  && h.includes('Buchstabe/Farbe = Fach – bei 👥 Gruppenarbeit das Fachbüro, in dem sie ist'), h.slice(h.indexOf('<details'), h.indexOf('<details') + 300));
lauf('lwLegendeMerken(true)');
h = await zeigeS(0);
pruefe('L2 aufgeklappt gemerkt (je Geraet)', speicher.get('osk_legende_offen') === '1' && h.includes('<details class="mw-legende-box" open ontoggle='));
lauf('lwLegendeMerken(false)');

// U) Umschalter
h = await zeigeS(0);
const knoepfe = h.match(/<span class="mw-ansicht"[\s\S]*?<\/span>/)[0];
// Seit 2026-12-03 ist "Meine Termine" die Vorgabe fuer Schueler:innen (zeigt auch alles Buchbare).
pruefe('U1 Vorgabe "Meine Termine" (gedrueckt), Umschalter im Kopf - noch nichts gespeichert', knoepfe.includes(`aria-pressed="true" onclick="wocheAnsichtSetzen('schueler','meine')">Meine Termine</button>`)
  && knoepfe.includes(`aria-pressed="false" onclick="wocheAnsichtSetzen('schueler','alle')">Alle Angebote</button>`) && !speicher.has('osk_woche_schueler'), knoepfe);
lauf(`wocheAnsichtSetzen('schueler', 'alle')`); await ruhe();
h = el('home-myweek').innerHTML;
pruefe('U1b "Alle Angebote" gewaehlt: gemerkt', speicher.get('osk_woche_schueler') === 'alle'
  && h.includes(`aria-pressed="true" onclick="wocheAnsichtSetzen('schueler','alle')">Alle Angebote</button>`));
const kopfAlle = h.match(/<div class="mw-sub">[\s\S]*?<\/div>/)[0].replace(/\s+/g, ' ');
pruefe('U2 bei "Alle" stehen auch freie und fremde Angebote da', ids(h, 'data-mw').includes(frei1) && ids(h, 'data-mw').includes(fremdTalk), ids(h, 'data-mw'));
lauf(`wocheAnsichtSetzen('schueler', 'meine')`); await ruhe();
h = el('home-myweek').innerHTML;
// Seit 2026-12-03 auch alles, was ada noch buchen kann (Einzelheiten: t_woche_naechstes.mjs), und
// eingeklappt, was nur wegen einer Ueberschneidung nicht geht (Einzelheiten: t_woche_ruhiger.mjs).
pruefe('U3 "Meine Termine": wo ada dabei ist (gebucht, eingeladen), was frei ist und eingeklappt das Nicht-Moegliche - nicht abgesagt, nicht vergeben; gemerkt',
  JSON.stringify(ids(h, 'data-mw')) === JSON.stringify([eigen, eingeladen, frei1, ueber, ...vstSlots].sort((a, b) => a - b))
  && (h.match(/class="mw-nm-kopf"/g) || []).length === 2 && speicher.get('osk_woche_schueler') === 'meine', ids(h, 'data-mw'));
pruefe('U4 ... Veranstaltung bleibt, Zahlen oben unveraendert', h.includes('Forumstheater')
  && h.match(/<div class="mw-sub">[\s\S]*?<\/div>/)[0].replace(/\s+/g, ' ') === kopfAlle, [kopfAlle]);
h = await zeigeS(1);
pruefe('U5 Woche ohne eigene Termine: das freie Angebot steht da, kein Hinweis (der leere Fall: t_woche_naechstes M5)',
  h.includes('lw-grid') && ids(h, 'data-mw').length === 1 && !h.includes('Diese Woche hast du keine Termine') && !h.includes('In dieser Woche sind noch keine Termine angelegt.'));
speicherKaputt = true;
h = await zeigeS(0);
speicherKaputt = false;
pruefe('U6 ohne Speicher (privates Fenster): Vorgabe "Meine Termine", Legende zu, kein Absturz', ids(h, 'data-mw').includes(frei1)
  && !ids(h, 'data-mw').includes(fremdTalk) && !h.includes('mw-legende-box" open'), ids(h, 'data-mw'));
lauf(`wocheAnsichtSetzen('schueler', 'alle')`); await ruhe();

// N) Nicht moeglich
h = el('home-myweek').innerHTML;
// Eine Zeile "nicht möglich" reicht bis "</div></div>\n  </div>" (letzte Kachel, Kinder, Zeile) - ein Regex
// bis zum ersten "</div></div></div>" endete seit der Kopf-Huelle der kompakten Kacheln (2026-12-03) zu frueh.
const NM_ENDE = '</div></div>\n  </div>';
const nmTeile = h.split('<div class="mw-nm">').slice(1).map(x => x.slice(0, x.indexOf(NM_ENDE) + NM_ENDE.length));
const nm = nmTeile.map(x => [x, x.slice(x.indexOf('<div class="mw-nm-kinder" hidden>'))]);
const nmKopf = [...h.matchAll(/<div class="mw-nm-kopf"[^>]*>([^<]*)<span class="mw-serie-pfeil">▸<\/span>/g)].map(m => m[1]);
pruefe('N1 zwei Zeilen "nicht möglich" mit Grund (Veranstaltung / eigener Termin)', JSON.stringify(nmKopf) === JSON.stringify(
  ['✕ 1 Angebot nicht möglich · überschneidet sich mit deinem Termin', '✕ 3 Angebote nicht möglich · 📌 Forumstheater']), nmKopf);
const kinderIds = nm.map(m => ids(m[1], 'data-mw'));
pruefe('N2 ... aufklappbar mit den Angeboten darin, eingeklappt', JSON.stringify(kinderIds) === JSON.stringify([[ueber], vstSlots]), kinderIds);
let ausserhalb = h;
nmTeile.forEach(x => { ausserhalb = ausserhalb.replace('<div class="mw-nm">' + x, ''); });
pruefe('N3 ... und stehen nicht noch einmal als graue Kacheln da', !ausserhalb.includes('mw-conflict') && [ueber, ...vstSlots].every(id => !ausserhalb.includes(`data-mw="${id}"`)));
const gemischt = lauf(`(() => { const a = _mwSlots.find(s => s.id === ${frei1}), b = _mwSlots.find(s => s.id === ${ueber});
  return mwNichtMoeglich([Object.assign({}, a, { _conflict: { veranstaltung: { titel: 'ILePs' } } }), Object.assign({}, b, { _conflict: { datum: 'x' } })]); })()`);
pruefe('N4 verschiedene Gruende: ohne Grund in der Zeile', gemischt.includes('>✕ 2 Angebote nicht möglich<span class="mw-serie-pfeil">'), gemischt.slice(0, 400));
pruefe('N5 Legende erklaert es', h.includes('✕ nicht möglich = überschneidet sich mit einem deiner Termine oder einer Veranstaltung – antippen zeigt die Angebote'));
pruefe('N6 die Serien-Schalter zaehlen die Zeilen nicht mit (eigene Klasse)', !h.includes('mw-nm-kinder mw-serie-kinder') && h.includes('<div class="mw-nm-kinder" hidden>'));

// G) Gruppenarbeit: Fachbuero
lauf(`calData = { slots: _mwSlots }; openCalBookModal(${ga})`);
pruefe('G1 Buchungsfenster: "Gruppenarbeit buchen · Englisch-Fachbüro"', el('calbook-title').textContent === '👥 Gruppenarbeit buchen · Englisch-Fachbüro', el('calbook-title').textContent);
pruefe('G2 Namen: Gruppenarbeit traegt das Fachbuero, alles andere wie bisher',
  lauf(`lwTerminName({ typ: 'input', gruppenarbeit: true }, { name: 'Deutsch' })`) === 'Gruppenarbeit · Deutsch-Fachbüro'
  && lauf(`lwTerminName({ typ: 'input' }, { name: 'Deutsch' })`) === 'Deutsch-FaBü' && lauf(`lwTerminName({ typ: 'talk' }, { name: 'Deutsch' })`) === 'Deutsch-Talk');
lauf(`_mwPicked = ${ga}; mwApplyPick();`);
pruefe('G3 Leiste der Schueler:in nennt das Fachbuero', el('mw-actionbar').innerHTML.includes('Gruppenarbeit · Englisch-Fachbüro'), el('mw-actionbar').innerHTML.slice(0, 300));

// ── Lernbegleitung ───────────────────────────────────────────────────────────
wer = { userId: LB, username: 'lb', role: 'admin', klasse: 'M3M4', superAdmin: false, defaultSubjectId: F.mathe };
await lauf(`me = __werte.me; subjectsMeta = []; loadSubjectsMeta()`, { me: wer }); await ruhe();
const zeigeA = async n => { await lauf(`_awWoche = ${n}; loadCalendar()`); await ruhe(); return el('cal-adminweek').innerHTML; };
h = await zeigeA(0);
pruefe('H4 Lernbegleitung: Heute und blasse Vortage ebenso, Felder bleiben antippbar',
  JSON.stringify(koepfe(h)) === JSON.stringify(['lw-tag-vorbei', 'lw-tag-vorbei', 'lw-tag-heute', '', ''])
  && zellen(h).filter((k, i) => i % 5 === 3).every(k => !k.includes('lw-tag-')) && zellen(h)[2].startsWith(' lw-tag-heute aw-feld'), zellen(h).slice(0, 5));
h = await zeigeA(-1);
pruefe('H5 eine fruehere Woche ist nicht blass (dort wird nachgetragen)', !h.includes('lw-tag-') && !h.includes('lw-heute-marke'));
h = await zeigeA(0);
pruefe('L3 Legende eingeklappt, auch hier', h.includes('<details class="mw-legende-box" ontoggle="lwLegendeMerken(this.open)"><summary>ⓘ Zeichen erklärt</summary>')
  && h.includes('＋ freie Stelle in einem Feld antippen'));
pruefe('U7 Vorgabe "Alle Termine": auch die der Kollegin', ids(h, 'data-aw').includes(ueber) && ids(h, 'data-aw').includes(eigen)
  && h.includes(`aria-pressed="true" onclick="wocheAnsichtSetzen('admin','alle')">Alle Termine</button>`));
const gaChip = h.slice(h.lastIndexOf('<div class="lw-chip', h.indexOf(`data-aw="${ga}"`)), h.indexOf(`data-aw="${ga}"`));
const talkChip = h.slice(h.lastIndexOf('<div class="lw-chip', h.indexOf(`data-aw="${fremdTalk}"`)), h.indexOf(`data-aw="${fremdTalk}"`));
pruefe('G4 eine gebuchte Gruppenarbeit behaelt die Farbe ihres Fachbueros (ein fremd gebuchter Talk ist grau)',
  gaChip.includes(`border-left-color:${FARBE.englisch}`) && !talkChip.includes('border-left-color:'), [gaChip, talkChip]);
const kopfA = h.match(/<div class="mw-sub">[\s\S]*?<\/div>/)[0];
lauf(`wocheAnsichtSetzen('admin', 'meine')`);
h = el('cal-adminweek').innerHTML;
const lbIds = (await alle(`SELECT id FROM talking_slots WHERE admin_id=$1 AND datum = ANY($2::date[]) ORDER BY id`, [LB, D])).map(x => x.id);
pruefe('U8 "Meine Termine": nur die eigenen, Zahlen oben unveraendert, gemerkt', JSON.stringify(ids(h, 'data-aw')) === JSON.stringify(lbIds)
  && !ids(h, 'data-aw').includes(ueber) && h.match(/<div class="mw-sub">[\s\S]*?<\/div>/)[0] === kopfA && speicher.get('osk_woche_admin') === 'meine', [ids(h, 'data-aw'), lbIds]);
const feldDo = lauf(`awFeldZustand(__werte.d, 0).art`, { d: D[4] });
pruefe('U9 ob ein Feld frei ist, rechnet weiter mit allen Terminen (auch ausgeblendeten)', feldDo === 'voll', feldDo);
h = await zeigeA(1);
pruefe('U10 Woche ohne eigene Termine: Hinweis, das Raster bleibt (zum Anlegen)', h.includes('Diese Woche hast du keine eigenen Termine – „Alle Termine“ zeigt die der anderen.')
  && h.includes('lw-grid'));
lauf(`wocheAnsichtSetzen('admin', 'alle')`);

// G) Anlegen: Fachbuero waehlen
await lauf(`openInputSlotModal(__werte.d)`, { d: D[4] }); await ruhe();
const lblVorher = el('islot-subject-lbl').textContent;
el('islot-gruppe').checked = true; lauf('islotGruppeUmschalten()');
const lblAn = el('islot-subject-lbl').textContent;
el('islot-subject').value = String(F.deutsch); lauf('applyInputSlotSubjectDefaults()');
el('islot-uhrzeit').value = '12:30'; el('islot-ende').value = '13:00';
await lauf('submitInputSlot()'); await ruhe();
const neuG = await alle(`SELECT subject_id AS f, gruppenarbeit AS g FROM talking_slots WHERE datum=$1 AND uhrzeit >= '12:30' AND uhrzeit < '13:00' AND gruppenarbeit`, [D[4]]);
pruefe('G5 Anlegen: mit Haken heisst das Feld "Fachbüro (Raum)"; gewaehlt Deutsch -> zwei Gruppenarbeiten im Deutsch-Fachbuero',
  lblVorher === 'Fach' && lblAn === 'Fachbüro (Raum)' && neuG.length === 2 && neuG.every(x => x.f === F.deutsch), [lblVorher, lblAn, neuG]);
el('islot-gruppe').checked = false; lauf('islotGruppeUmschalten()');
pruefe('G6 Haken weg: wieder "Fach"', el('islot-subject-lbl').textContent === 'Fach');
await zeigeA(0);
lauf(`document.getElementById('cal-adminweek').innerHTML = '<div id="aw-actionbar"></div>'; _awPicked = ${ga}; awRenderBar();`);
pruefe('G7 Leiste der Lernbegleitung nennt das Fachbuero', el('aw-actionbar').innerHTML.includes('Gruppenarbeit · Englisch-Fachbüro'));
await lauf(`calSelected = __werte.d; renderCalDetail()`, { d: D[4] });
// (Im Kalender stehen nur eigene Termine - also die eben angelegten im Deutsch-Fachbuero.)
pruefe('G8 Kalender-Tag nennt das Fachbuero', el('cal-detail').innerHTML.includes('Gruppenarbeit · Deutsch-Fachbüro'), el('cal-detail').innerHTML.slice(0, 500));
pruefe('G9 keine Fehlermeldung unterwegs', meldungen.length === 0, meldungen);

console.log(`\n${ok} Pruefungen ok`);
process.exit(0);
