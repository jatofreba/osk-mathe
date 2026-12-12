// "Meine Woche" ruhiger (Nutzerwunsch 2026-12-03, Vorschlaege 1-5) - Seite mit echtem Server (pglite):
//  R) Reihen buendeln, auch belegte: Schueler:innen - geschlossene Reihe als EINE Kachel ("🔒 keine
//     Anmeldung mehr"); Lernbegleitung - gebuchte Reihe als Karte mit einer Zeile je Termin,
//  V) vergangene Tage aufraeumen: Schueler:innen nur Eigenes, Lernbegleitung ohne fremde ungebuchte,
//  P) der Stand der kompakten Kacheln traegt keinen Text-Punkt mehr (CSS-Punkt, der beim Umbruch verschwindet),
//  S) "Meine Termine" ist Vorgabe fuer Schueler:innen, Nicht-Moegliches steht dort eingeklappt,
//  E) Lernbegleitung: Ort nur, wenn er vom Raum des Fachs abweicht; das Kuerzel nur an fremden Terminen.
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
const F = {}, ORT = {};
for (const r of (await db.query(`SELECT id, key, default_ort FROM subjects`)).rows) { F[r.key] = r.id; ORT[r.key] = r.default_ort; }
pruefe('V0 Vorbereitung: die Faecher haben einen Standard-Raum', ORT.mathe === 'Mathe-Fachbüro' && ORT.englisch === 'Englisch-Fachbüro', ORT);
const neu = async (name, rolle = 'student', fach = null) => (await eins(
  `INSERT INTO users (username, password_hash, klasse, role, created_at, default_subject_id) VALUES ($1,'x','M3M4',$2, NOW() - INTERVAL '2 years', $3) RETURNING id`,
  [name, rolle, fach])).id;
const LB = await neu('lb', 'admin', F.mathe), LB2 = await neu('lb_zwei', 'admin', F.englisch);
const P = {};
for (const n of ['ada', 'bo', 'cleo', 'dan', 'eva']) P[n] = await neu(n);

// "Jetzt" = Mittwoch der naechsten Woche, 07:30 (Mo/Di vorbei).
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
const D = woche(0), VOR = woche(-1);
pruefe('V0b Vorbereitung: "heute" ist der Mittwoch der angezeigten Woche', D[2] === MI, D);

const slot = async (datum, uhr, { fach = F.mathe, admin = LB, typ = 'input', dauer = 45, ort = 'Mathe-Fachbüro', zu = false, ausfall = null, thema = '' } = {}) => (await eins(
  `INSERT INTO talking_slots (klasse, datum, uhrzeit, ort, halbjahr, admin_id, typ, dauer, subject_id, thema, geschlossen, ausfall)
   VALUES ('M3M4',$1,$2,$3,'2627_1',$4,$5,$6,$7,$8,$9,$10) RETURNING id`, [datum, uhr, ort, admin, typ, dauer, fach, thema, zu, ausfall])).id;
const buche = async (s, p, thema = 'X') => (await eins(
  `INSERT INTO talking_sessions (slot_id, presenter_id, thema) VALUES ($1,$2,$3) RETURNING id`, [s, p, thema])).id;
const einl = async (sess, uid, status = 'angenommen', bewertet = 'ausstehend') => (await eins(
  `INSERT INTO talking_invitations (session_id, listener_id, status, attended_status) VALUES ($1,$2,$3,$4) RETURNING id`, [sess, uid, status, bewertet])).id;
const EN = { fach: F.englisch, admin: LB2, ort: 'Englisch-Fachbüro' };

// Fr 1. Block (2/2): Englisch-Check-Out, 4 x 10 Min, geschlossen, je eine Person (LB2)
const co = [];
for (const [z, p] of [['09:30', 'bo'], ['09:40', 'cleo'], ['09:50', 'dan'], ['10:00', 'eva']]) {
  const id = await slot(D[4], z, { ...EN, dauer: 10, zu: true }); await buche(id, P[p], 'Check-Out'); co.push(id);
}
// ... daneben eine eigene freie Reihe von lb (2 x 15 Min)
const freiEigen = [await slot(D[4], '09:30', { dauer: 15 }), await slot(D[4], '09:45', { dauer: 15 })];
// Fr Mittagsband: geschlossene Reihe, ada mittendrin -> nichts buendeln
const zuA = await slot(D[4], '12:30', { dauer: 10, zu: true }); await buche(zuA, P.bo, 'Kurz');
const zuEigen = await slot(D[4], '12:40', { dauer: 10, zu: true }); await buche(zuEigen, P.ada, 'Kurz');
const zuB = await slot(D[4], '12:50', { dauer: 10, zu: true }); await buche(zuB, P.cleo, 'Kurz');
// Fr 2. Block (2/2): Ausfall mitten in einer gebuchten Reihe
const af = [await slot(D[4], '11:30', { dauer: 15 }), await slot(D[4], '11:45', { dauer: 15, ausfall: 'krank' }), await slot(D[4], '12:00', { dauer: 15 })];
for (const id of af) await buche(id, P.eva, 'Nachschreiben');
// Fr 1. Block (1/2) / 2. Block (1/2): Ort abweichend / Standard-Raum
const turin = await slot(D[4], '08:45', { ort: 'Turin (EF)' });
const standard = await slot(D[4], '10:45');
// Do: eigener Termin von ada + zwei Ueberschneidungen (eine frei, eine vergeben)
const doEigen = await slot(D[3], '08:45'); await buche(doEigen, P.ada, 'Brüche');
const doUeberFrei = await slot(D[3], '09:00', EN);
const doUeberVoll = await slot(D[3], '08:50', { ...EN, typ: 'talk', dauer: 15 }); await buche(doUeberVoll, P.bo, 'Talk');
// Do 2. Block (1/2): frei - gebucht - frei, gleicher Schluessel
const fgf = [await slot(D[3], '10:45', { dauer: 15 }), await slot(D[3], '11:00', { dauer: 15 }), await slot(D[3], '11:15', { dauer: 15 })];
await buche(fgf[1], P.eva, '');
// Do 2. Block (2/2): fremde freie Reihe (LB2)
const freiFremd = [await slot(D[3], '11:30', { ...EN, dauer: 15 }), await slot(D[3], '11:45', { ...EN, dauer: 15 })];
// Do Mittagsband: eigene gebuchte Reihe "Sprechstunde" (offen -> noch Plaetze frei) + fremder freier Termin
const sp = [];
for (const [z, p] of [['12:30', 'bo'], ['12:45', 'cleo'], ['13:00', 'dan']]) { const id = await slot(D[3], z, { dauer: 15 }); await buche(id, P[p], 'Sprechstunde'); sp.push(id); }
const fremdStd = await slot(D[3], '12:30', EN);
// Mo (vorbei)
const moFremdFrei = await slot(D[0], '08:45', EN);
const moFremdVergeben = await slot(D[0], '09:30', EN); await buche(moFremdVergeben, P.bo, 'Weather');
const moEigen = await slot(D[0], '10:45'); await buche(moEigen, P.ada, 'Terme');
const moLbFrei = await slot(D[0], '12:30');
const kon = [];
for (const [z, p] of [['11:30', 'bo'], ['11:45', 'cleo']]) { const id = await slot(D[0], z, { dauer: 15 }); kon.push([id, await buche(id, P[p], 'Kontrolle')]); }
await einl(kon[1][1], P.dan, 'angenommen', 'nicht_erledigt');
// heute, schon vorbei (06:30-07:15), fremd frei
const heuteVorbei = await slot(D[2], '06:30', EN);
// Vorwoche: fremd frei / eigen frei
const vorFremd = await slot(VOR[2], '08:45', EN);
const vorEigen = await slot(VOR[2], '10:45');

let wer;
let offen = 0;
const serverFetch = srv.fetchFuer(() => ({ userId: wer.userId, role: wer.role, klasse: 'M3M4' }));
seite.kontext.fetch = async (url, opt) => { offen++; try { return await serverFetch(url, opt); } finally { offen--; } };
seite.kontext.alert = () => {};
const ruhe = async () => { do { await new Promise(r => setTimeout(r, 5)); } while (offen > 0); await new Promise(r => setTimeout(r, 5)); };
const lauf = (code, werte) => seite.lauf(code, werte);
const el = id => seite.element(id);
const ids = (h, attr) => [...h.matchAll(new RegExp(attr + '="(\\d+)"', 'g'))].map(m => Number(m[1])).sort((a, b) => a - b);
const sortiert = a => [...a].sort((x, y) => x - y);

// ═════ S) Vorgabe der Ansicht ═════
pruefe('S1 ohne gespeicherte Wahl: Schueler:innen "meine", Lernbegleitungen "alle"',
  lauf(`wocheAnsicht('schueler')`) === 'meine' && lauf(`wocheAnsicht('admin')`) === 'alle');
speicher.set('osk_woche_schueler', 'alle'); speicher.set('osk_woche_admin', 'meine');
pruefe('S2 eine gespeicherte Wahl gilt', lauf(`wocheAnsicht('schueler')`) === 'alle' && lauf(`wocheAnsicht('admin')`) === 'meine');
speicher.set('osk_woche_schueler', 'quatsch');
pruefe('S3 Unsinn im Speicher: die Vorgabe', lauf(`wocheAnsicht('schueler')`) === 'meine');
speicherKaputt = true;
pruefe('S4 Speicher gesperrt: die Vorgabe, kein Absturz', lauf(`wocheAnsicht('schueler')`) === 'meine' && lauf(`wocheAnsicht('admin')`) === 'alle');
speicherKaputt = false;
speicher.clear();

// ═════ Schueler:in ada ═════
wer = { userId: P.ada, username: 'ada', role: 'student', klasse: 'M3M4' };
const zeigeS = async () => { await lauf(`me = __werte.me; activeSubject = 'mathe'; _mwWoche = 0; loadMyWeek()`, { me: wer }); await ruhe(); return el('home-myweek').innerHTML; };
let h = await zeigeS();
pruefe('S5 ohne Wahl startet die Woche in "Meine Termine" - und speichert nichts', h.includes(`aria-pressed="true" onclick="wocheAnsichtSetzen('schueler','meine')">Meine Termine</button>`)
  && !speicher.has('osk_woche_schueler'));
const meineIds = ids(h, 'data-mw');
// Heute zaehlt den ganzen Tag als "nicht vorbei" (slotVorbei rechnet in Tagen) - heuteVorbei ist also noch buchbar.
const meineSoll = sortiert([...freiEigen, zuEigen, af[0], af[2], turin, standard, doEigen, doUeberFrei, ...fgf, ...freiFremd, ...sp, fremdStd, moEigen, heuteVorbei]);
pruefe('S6 "Meine Termine": eigene (auch vergangene), Buchbares/Mitmachen und die buchbare Ueberschneidung - nicht: Geschlossenes, Ausfall, die vergebene Ueberschneidung, Vergangenes von anderen',
  JSON.stringify(meineIds) === JSON.stringify(meineSoll), [meineIds, meineSoll]);
const nm = h.slice(h.indexOf('<div class="mw-nm">'), h.indexOf('<div class="mw-nm-kinder" hidden>'));
pruefe('S7 ... die Ueberschneidung steht eingeklappt: "✕ 1 Angebot nicht möglich"', nm.includes('✕ 1 Angebot nicht möglich · überschneidet sich mit deinem Termin'), nm);
pruefe('S8 ... und die Legende erklaert beides', h.includes('✕ nicht möglich = überschneidet sich')
  && h.includes('„Meine Termine“ zeigt, wo du dabei bist und was du noch buchen kannst (was nicht geht, eingeklappt) – „Alle Angebote“ auch Vergebenes. An vergangenen Tagen stehen nur deine Termine.'));
pruefe('S9 mwFuerMich: Ueberschneidung mit einem vollen Termin zaehlt nicht, mit einem freien schon',
  lauf(`[mwFuerMich(_mwSlots.find(s => s.id === ${doUeberFrei})), mwFuerMich(_mwSlots.find(s => s.id === ${doUeberVoll}))].join()`) === 'true,false');

// ── "Alle Angebote" ──
lauf(`wocheAnsichtSetzen('schueler', 'alle')`); await ruhe();
h = el('home-myweek').innerHTML;
const alleIds = ids(h, 'data-mw');

// R) geschlossene Reihe
const coHtml = lauf(`mwZelleHtml(_mwSlots.filter(s => __werte.ids.includes(s.id)))`, { ids: co });
const coKopf = coHtml.slice(0, coHtml.indexOf('<div class="mw-serie-kinder" hidden>'));
pruefe('R1 vier geschlossene Check-Out-Termine: EINE Kachel "09:30–10:10 · 🔒 keine Anmeldung mehr ▸" mit Thema',
  coHtml.startsWith('<div class="mw-serie">') && (coHtml.match(/mw-serie-kopf/g) || []).length === 1
  && coKopf.includes('09:30–10:10</span><span class="mw-leise-stand"><span class="mw-chip-status lw-frei">🔒 keine Anmeldung mehr</span><span class="mw-serie-pfeil">▸</span></span>')
  && coKopf.includes('mw-leise-thema">„Check-Out“') && coKopf.includes('ist-vergeben'), coKopf);
pruefe('R2 ... aufgeklappt stehen alle vier einzeln', JSON.stringify(ids(coHtml.slice(coHtml.indexOf('mw-serie-kinder')), 'data-mw')) === JSON.stringify(co));
pruefe('R3 ... und so steht es auch in der Woche (ein Kopf, Kinder eingeklappt)', h.includes(coKopf.slice(0, 200)) && co.every(id => alleIds.includes(id)));
const zuHtml = lauf(`mwZelleHtml(_mwSlots.filter(s => __werte.ids.includes(s.id)))`, { ids: [zuA, zuEigen, zuB] });
pruefe('R4 der eigene Termin mitten in einer geschlossenen Reihe bricht sie auf: drei Einzelkacheln',
  !zuHtml.includes('mw-serie') && JSON.stringify(ids(zuHtml, 'data-mw')) === JSON.stringify(sortiert([zuA, zuEigen, zuB])) && zuHtml.includes('✓ von dir gebucht'), zuHtml.slice(0, 300));
const gemischt = lauf(`lwSerieChip({ slots: _mwSlots.filter(s => __werte.ids.includes(s.id)), start: 570, ende: 610 }, { kind: mwChip, leise: true })`, { ids: [co[0], co[1]] });
// Gedacht: der erste Termin ist ein vergebener Talk, nicht geschlossen - dort kann auch niemand mehr dazu.
pruefe('R5 nicht alle geschlossen: kein Schloss, sondern "alle vergeben"', lauf(`lwSerieChip({ slots: [Object.assign({}, _mwSlots.find(s => s.id === ${co[0]}), { geschlossen: false, typ: 'talk' }), _mwSlots.find(s => s.id === ${co[1]})], start: 570, ende: 590 }, { kind: mwChip, leise: true })`).includes('>alle vergeben<')
  && gemischt.includes('🔒 keine Anmeldung mehr'));
const ohneLeise = lauf(`lwSerieChip({ slots: _mwSlots.filter(s => __werte.ids.includes(s.id)), start: 570, ende: 610 }, { kind: mwChip })`, { ids: co });
pruefe('R6 ohne "leise" (Admin, Loginseite) bleibt der Kopf beim alten Wort', ohneLeise.slice(0, ohneLeise.indexOf('mw-serie-kinder')).includes('>alle vergeben<')
  && !ohneLeise.slice(0, ohneLeise.indexOf('mw-serie-kinder')).includes('🔒'), ohneLeise.slice(0, 800));

// V) vergangene Tage
pruefe('V1 "Alle Angebote": an vergangenen Tagen nur Eigenes (Mo: ada bucht) - fremd frei und fremd vergeben fallen weg',
  alleIds.includes(moEigen) && !alleIds.includes(moFremdFrei) && !alleIds.includes(moFremdVergeben) && !alleIds.includes(moLbFrei) && !kon.some(([id]) => alleIds.includes(id)), alleIds);
pruefe('V2 ... heute bleibt alles stehen, auch was schon vorbei ist', alleIds.includes(heuteVorbei));
pruefe('V3 ... kuenftig: auch Vergebenes und Geschlossenes', alleIds.includes(doUeberVoll) && alleIds.includes(sp[0]) && alleIds.includes(zuA));
const kopfZahlen = h.match(/<div class="mw-sub">[\s\S]*?<\/div>/)[0];
pruefe('V4 die Zahlen oben zaehlen weiter die ganze Woche', /1 freier Platz|\d+ freie Plätze/.test(kopfZahlen), kopfZahlen);

// P) Punkt
pruefe('P1 kompakte Kachel: Zeit in .mw-leise-zeit, Stand daneben OHNE Text-Punkt, beides in .mw-leise-kopf',
  /<div class="mw-leise-kopf"><div class="lw-chip-time"[^>]*><span class="mw-leise-zeit">/.test(h) && !h.includes('<span class="mw-leise-stand">·'), '');
const html = lies('public/index.html');
const zahl = re => { const m = html.match(re); return m ? Number(m[1]) : NaN; };
const zurueck = zahl(/\.mw-leise-kopf > \.lw-chip-time\{margin-left:-(\d+)px;\}/);
const zeitRein = zahl(/\.mw-leise-zeit\{[^}]*margin-left:(\d+)px;\}/);
const standRein = zahl(/\.mw-leise-stand\{[^}]*margin-left:(\d+)px;\}/);
const punkt = zahl(/\.mw-leise-stand::before\{content:'·';position:absolute;left:-(\d+)px;\}/);
pruefe('P2 CSS: Zeile um N px zurueck, Zeit und Stand je N px hinein, der Punkt liegt in diesem Rand - umgebrochen wird er abgeschnitten',
  html.includes('.mw-leise-kopf{overflow:hidden;}') && zurueck > 0 && zeitRein === zurueck && standRein === zurueck && punkt > 0 && punkt < standRein,
  [zurueck, zeitRein, standRein, punkt]);
pruefe('P3 eigene Kacheln bleiben wie sie sind (Stand in der zweiten Zeile, keine Kopf-Huelle)',
  (() => { const i = h.indexOf(`data-mw="${doEigen}"`); const k = h.slice(i, h.indexOf('\n  </div>', i)); return !k.includes('mw-leise-kopf') && k.includes('✓ von dir gebucht'); })());
pruefe('P4 Legende: "Kacheln mit ▸"', h.includes('Kacheln mit ▸ fassen aufeinanderfolgende Termine zusammen – antippen zeigt sie einzeln.') && !h.includes('Kacheln wie „6 × 15 Min"'));

// ═════ Lernbegleitung lb (Mathe) ═════
const alsAdmin = async (uid, name, fach, n = 0) => {
  wer = { userId: uid, username: name, role: 'admin', klasse: 'M3M4', superAdmin: false, defaultSubjectId: fach };
  await lauf(`me = __werte.me; subjectsMeta = []; loadSubjectsMeta()`, { me: wer }); await ruhe();
  await lauf(`_awWoche = ${n}; loadCalendar()`); await ruhe();
  return el('cal-adminweek').innerHTML;
};
// Die Karte einer gebuchten Reihe endet mit "</div>\n  </div>" (Zeilen, Karte).
const karte = (h, id) => {
  const i = h.indexOf(`data-aw="${id}"`); const a = h.lastIndexOf('<div class="lw-chip aw-reihe', i);
  const k = a < 0 ? '' : h.slice(a, h.indexOf('</div>\n  </div>', a) + 15);
  return k.includes(`data-aw="${id}"`) ? k : '';
};
const zelle = ids => lauf(`awZelleHtml(calData.slots.filter(s => __werte.ids.includes(s.id)).sort((a, b) => a.uhrzeit.localeCompare(b.uhrzeit)))`, { ids });
h = await alsAdmin(LB, 'lb', F.mathe);
const kurz2 = lauf(`formatTeacherShort('lb_zwei')`), kurz1 = lauf(`formatTeacherShort('lb')`);
pruefe('A0 Vorbereitung: Kuerzel unterscheidbar', kurz1 && kurz2 && kurz1 !== kurz2 && !h.includes('>' + kurz1 + '<'), [kurz1, kurz2]);

// A) gebuchte Reihen
const kCo = karte(h, co[0]);
pruefe('A1 Check-Out (fremd, geschlossen, je eine Person): EINE Karte, grau, "09:30–10:10", Thema, nur das Kuerzel (Standard-Raum entfaellt)',
  kCo.startsWith('<div class="lw-chip aw-reihe mw-taken ist-vergeben" role="group"') && kCo.includes('09:30–10:10</div>')
  && kCo.includes('<div class="lw-chip-meta">„Check-Out“</div>') && kCo.includes(`<div class="lw-chip-meta lw-chip-sub">${kurz2}</div>`)
  && !kCo.includes('Englisch-Fachbüro<') && !kCo.includes('von dir'), kCo);
pruefe('A2 ... je Termin eine Zeile "09:30  bo" - antippbar, in der Reihenfolge der Zeit',
  JSON.stringify(ids(kCo, 'data-aw')) === JSON.stringify(co)
  && kCo.includes(`<span class="aw-reihe-zeit">09:40</span><span class="aw-reihe-leute"><span class="aw-person aw-person-main" title="hat gebucht">cleo</span></span></div>`)
  && co.every(id => kCo.includes(`onclick="awSelect(${id})"`)) && co.every(id => (h.match(new RegExp(`data-aw="${id}"`, 'g')) || []).length === 1), kCo);
pruefe('A2b ... die Zeile nennt im Tooltip Zeit und Person', kCo.includes('title="09:40–09:50 · cleo: hat gebucht"'), kCo);
lauf(`awSelect(${co[1]})`);
pruefe('A3 Zeile antippen: unten steht dieser Termin (cleo)', lauf('_awPicked') === co[1] && el('aw-actionbar').innerHTML.includes('cleo'), el('aw-actionbar').innerHTML.slice(0, 300));
lauf(`awSelect(${co[1]})`);
pruefe('A3b die angetippte Zeile wird umrandet (die Kachel-Regel greift dort nicht)', lies('public/index.html').includes('.aw-reihe-zeile.mw-picked{outline:2px solid var(--md-primary)'));
const kSp = karte(h, sp[0]);
pruefe('A4 eigene gebuchte Reihe: Karte in Fachfarbe, "von dir · noch Plätze frei · „Sprechstunde“", keine Ortszeile, drei Zeilen',
  /^<div class="lw-chip aw-reihe mw-mine ist-frei" style="border-left-color:[^;]+;color:[^;]+;" role="group"/.test(kSp)
  && kSp.includes('von dir</span> · <span class="mw-chip-status lw-frei">noch Plätze frei</span> · „Sprechstunde“')
  && !kSp.includes('lw-chip-meta lw-chip-sub') && JSON.stringify(ids(kSp, 'data-aw')) === JSON.stringify(sp), kSp);
const kKon = karte(h, kon[0][0]);
pruefe('A5 vergangene eigene Reihe bleibt; "✗ hat unentschuldigt gefehlt" steht in der Zeile',
  kKon.includes('<span class="aw-reihe-zeit">11:45</span>') && kKon.includes('aw-person-fehlt" title="hat unentschuldigt gefehlt">dan ✗</span>'), kKon);
pruefe('A5b ... voll (vorbei), aber eigen: grau hinterlegt, Rand und Badge bleiben in Fachfarbe wie bei der Einzelkachel',
  /^<div class="lw-chip aw-reihe mw-mine ist-vergeben" style="border-left-color:/.test(kKon) && !kKon.includes('noch Plätze frei'), kKon.slice(0, 200));
const zFgf = zelle(fgf);
pruefe('A6 frei - gebucht - frei (gleiches Thema): drei Einzelkacheln - die freien werden nicht ueber die gebuchte hinweg gebuendelt',
  !zFgf.includes('mw-serie') && !zFgf.includes('aw-reihe') && (zFgf.match(/ data-aw="/g) || []).length === 3, zFgf.slice(0, 400));
const zAf = zelle(af);
pruefe('A7 ein Ausfall bricht die Reihe auf', !zAf.includes('aw-reihe') && (zAf.match(/ data-aw="/g) || []).length === 3 && zAf.includes('🤒 fällt aus'), zAf.slice(0, 400));
pruefe('A8 zwei gebuchte direkt hintereinander bilden schon eine Karte (fgf mit gebuchtem Nachbarn)',
  lauf(`awZelleHtml([calData.slots.find(s => s.id === ${sp[0]}), calData.slots.find(s => s.id === ${sp[1]})])`).startsWith('<div class="lw-chip aw-reihe'));

// E) entschlackt
const chip = id => lauf(`awChip(calData.slots.find(s => s.id === ${id}))`);
pruefe('E1 eigener Termin im Standard-Raum: keine Zeile mit Ort/Kuerzel', !chip(standard).includes('lw-chip-meta lw-chip-sub'), chip(standard));
pruefe('E2 eigener Termin woanders: nur der Ort ("Turin (EF)")', chip(turin).includes('<div class="lw-chip-meta lw-chip-sub">Turin (EF)</div>'), chip(turin));
pruefe('E3 fremder Termin im Standard-Raum: nur das Kuerzel', chip(fremdStd).includes(`<div class="lw-chip-meta lw-chip-sub">${kurz2}</div>`), chip(fremdStd));
pruefe('E4 eigener gebuchter Termin: "von dir", kein Kuerzel', chip(moEigen).includes('>von dir</span>') && !chip(moEigen).includes('lw-chip-meta lw-chip-sub'), chip(moEigen));
const zFrE = zelle(freiEigen), zFrF = zelle(freiFremd);
pruefe('E5 freie Reihe: eigene "von dir", fremde das Kuerzel - der Standard-Raum entfaellt',
  zFrE.includes('mw-serie-kopf') && zFrE.includes('<div class="lw-chip-meta lw-chip-sub">von dir</div>')
  && zFrF.includes(`<div class="lw-chip-meta lw-chip-sub">${kurz2}</div>`) && !zFrE.includes('Mathe-Fachbüro<') && !zFrF.includes('Englisch-Fachbüro<'), [zFrE.slice(0, 600), zFrF.slice(0, 600)]);
pruefe('E6 Tooltips nennen Ort und Lernbegleitung weiter', chip(standard).includes('title="Mathe · Fachbüro · 10:45 · Mathe-Fachbüro · Lernbegleitung: ' + kurz1)
  && kCo.includes(' · Englisch-Fachbüro · Lernbegleitung: ' + kurz2), chip(standard).slice(0, 300));

// V) vergangene Tage (Lernbegleitung)
const awIds = ids(h, 'data-aw');
pruefe('V8 vergangene Tage: fremde ungebuchte fallen weg; eigene ungebuchte, fremde gebuchte und alles ab heute bleiben',
  !awIds.includes(moFremdFrei) && awIds.includes(moLbFrei) && awIds.includes(moFremdVergeben) && awIds.includes(heuteVorbei) && awIds.includes(fremdStd), awIds);
pruefe('V9 die Zahlen oben zaehlen weiter alles', /\d+ gebucht · \d+ frei/.test(h.match(/<div class="mw-sub">[\s\S]*?<\/div>/)[0]));
h = await alsAdmin(LB, 'lb', F.mathe, -1);
pruefe('V10 auch in einer frueheren Woche', ids(h, 'data-aw').includes(vorEigen) && !ids(h, 'data-aw').includes(vorFremd), ids(h, 'data-aw'));
h = await alsAdmin(LB, 'lb', F.mathe);
pruefe('A9 Legende: gebuchte Reihen, Ort, vergangene Tage', h.includes('gebuchte Reihen (gleiches Thema, direkt hintereinander) stehen als Liste, eine Zeile je Termin.')
  && h.includes('Der Ort steht nur da, wenn es nicht der übliche Raum des Fachs ist. An vergangenen Tagen fehlen fremde Termine, die niemand gebucht hat.')
  && !h.includes('gebuchte stehen immer einzeln'));

// ═════ Schueler:in: leere Woche (zuletzt - aendert die Daten) ═════
await db.query(`UPDATE talking_slots SET datum = $1 WHERE datum > $1`, [D[1]]);
await db.query(`DELETE FROM talking_sessions WHERE presenter_id = $1`, [P.ada]);
wer = { userId: P.ada, username: 'ada', role: 'student', klasse: 'M3M4' };
lauf(`wocheAnsichtSetzen('schueler', 'alle')`);
h = await zeigeS();
pruefe('V5 "Alle Angebote", nur noch Vergangenes von anderen: "In dieser Woche steht für dich nichts mehr an."',
  h.includes('In dieser Woche steht für dich nichts mehr an.') && !h.includes('lw-grid') && !h.includes('„Alle Angebote“ zeigt alles'), h.slice(0, 300));
lauf(`wocheAnsichtSetzen('schueler', 'meine')`); await ruhe();
h = el('home-myweek').innerHTML;
pruefe('V6 "Meine Termine" ebenso - der Verweis auf "Alle Angebote" hilft da nicht', h.includes('In dieser Woche steht für dich nichts mehr an.') && !h.includes('„Alle Angebote“ zeigt alles'));

console.log(`\n${ok} Pruefungen ok`);
process.exit(0);
