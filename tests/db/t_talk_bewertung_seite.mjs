// Talks bewerten im Talks-Reiter der Lernbegleitung (Nutzerwunsch 2026-10-14) - Seite und Server
// ZUSAMMEN (seite_im_test + server_im_test, pglite): "✍️ Noch zu bewerten" ganz oben, erst den
// Talk waehlen, dann je Person ein Klick; Terminkarten mit einer Zeile je Person; im Fenster
// springt der Status mit der Flamme auf "hat stattgefunden"; die Halbjahr-Uebersicht zaehlt den Talk.
// Alle Termine liegen relativ zu heute.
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
  `INSERT INTO users (username, password_hash, klasse, role, created_at) VALUES ($1,'x','M3M4',$2, NOW() - INTERVAL '2 years') RETURNING id`,
  [name, rolle])).id;
const LB = await neu('lb_bewertet', 'admin');
const P = {};
for (const n of ['rita', 'sven', 'ulla', 'vera', 'wim', 'xaver']) P[n] = await neu(n);

const tagIso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const tag = n => { const d = new Date(); d.setDate(d.getDate() + n); return tagIso(d); };
const hjVon = iso => {
  const [y, m] = iso.split('-').map(Number), start = m >= 8 ? y : y - 1;
  return String(start).slice(-2) + String(start + 1).slice(-2) + '_' + ((m >= 8 || m === 1) ? 1 : 2);
};
const slot = async (datum, uhr) => (await eins(`INSERT INTO talking_slots (klasse, datum, uhrzeit, ort, halbjahr, admin_id, typ, dauer, subject_id, thema)
  VALUES ('M3M4',$1,$2,'R1',$3,$4,'talk',45,$5,'') RETURNING id`, [datum, uhr, hjVon(datum), LB, F.mathe])).id;
const buchung = async (datum, uhr, presenter, thema) => (await eins(
  `INSERT INTO talking_sessions (slot_id, presenter_id, thema) VALUES ($1,$2,$3) RETURNING id`, [await slot(datum, uhr), presenter, thema])).id;
const einl = async (sid, uid, rolle = 'zuhoeren', status = 'angenommen') => (await eins(
  `INSERT INTO talking_invitations (session_id, listener_id, status, rolle) VALUES ($1,$2,$3,$4) RETURNING id`, [sid, uid, status, rolle])).id;

// T1 gestern: rita bucht, sven traegt mit vor (hat schon ein Emoji), ulla hoert zu, vera hat nie
// geantwortet, wim hat abgesagt - alle unbewertet.
const T1 = await buchung(tag(-1), '09:00', P.rita, 'Pythagoras');
const svenE = await einl(T1, P.sven, 'vortrag');
await db.query(`UPDATE talking_invitations SET quality_emoji='🤩' WHERE id=$1`, [svenE]);
const ullaE = await einl(T1, P.ulla);
const veraE = await einl(T1, P.vera, 'zuhoeren', 'eingeladen');
const wimE = await einl(T1, P.wim, 'zuhoeren', 'abgelehnt');
// T2 vor drei Tagen: xaver schon bewertet, ulla noch nicht -> 1 offen
const T2 = await buchung(tag(-3), '11:30', P.xaver, 'Brüche');
await db.query(`UPDATE talking_sessions SET presented_status='erledigt', pokale=3 WHERE id=$1`, [T2]);
const ullaE2 = await einl(T2, P.ulla);
// T3 morgen (noch nicht dran), T4 vorgestern (fertig bewertet)
const T3 = await buchung(tag(1), '10:00', P.ulla, 'Zukunft');
await einl(T3, P.rita);
const T4 = await buchung(tag(-2), '08:00', P.sven, 'Fertig');
await db.query(`UPDATE talking_sessions SET presented_status='erledigt', pokale=2 WHERE id=$1`, [T4]);
const ritaE4 = await einl(T4, P.rita);
await db.query(`UPDATE talking_invitations SET attended_status='erledigt', pokale=1 WHERE id=$1`, [ritaE4]);
// T5 vor 200 Tagen (anderes Halbjahr), fertig bewertet - gehoert nicht unter "Bewertet in diesem Halbjahr"
const T5 = await buchung(tag(-200), '08:00', P.xaver, 'Altjahr');
await db.query(`UPDATE talking_sessions SET presented_status='erledigt', pokale=1 WHERE id=$1`, [T5]);

// ── Seite, verbunden mit dem Server ──────────────────────────────────────────
const seite = ladeSeite();
const wer = { userId: LB, username: 'lb_bewertet', role: 'admin', klasse: 'M3M4' };
let offen = 0;
const serverFetch = srv.fetchFuer(() => ({ userId: wer.userId, role: wer.role, klasse: wer.klasse }));
seite.kontext.fetch = async (...a) => { offen++; try { return await serverFetch(...a); } finally { offen--; } };
const meldungen = [];
seite.kontext.alert = t => meldungen.push(String(t));
const ruhe = async () => { do { await new Promise(r => setTimeout(r, 5)); } while (offen > 0); await new Promise(r => setTimeout(r, 5)); };
const lauf = (code, werte) => seite.lauf(code, werte);
const html = id => seite.element(id).innerHTML;
await lauf(`me = __werte.me; activeSubject = 'mathe'; subjectsMeta = []; loadSubjectsMeta()`, { me: wer });
await ruhe();
await lauf('loadTalkingAdmin()'); await ruhe();

// Nur "Noch zu bewerten" - darunter steht (zugeklappt) "✅ Bewertet in diesem Halbjahr".
const sektion = () => {
  const h = html('talking-admin');
  const ende = h.indexOf('✅ Bewertet in diesem Halbjahr') !== -1 ? h.indexOf('✅ Bewertet in diesem Halbjahr') : h.indexOf('📅 Termine verwalten');
  return h.slice(h.indexOf('✍️ Noch zu bewerten'), ende);
};
const bewertetTeil = () => {
  const h = html('talking-admin');
  const a = h.indexOf('<details class="lzk-ue-bewertet"');
  return a === -1 ? '' : h.slice(a, h.indexOf('📅 Termine verwalten'));
};
const zaehler = () => (sektion().match(/Noch zu bewerten <span class="pill">(\d+)<\/span>/) || [])[1];
const knoepfe = (typ, id) => (sektion().match(new RegExp(`talkZbBewerten\\('${typ}', ${id}, `, 'g')) || []).length;
const zeile = async (tabelle, id) => eins(`SELECT ${tabelle === 's' ? 'presented_status' : 'attended_status'} AS st, pokale, quality_emoji AS e
  FROM ${tabelle === 's' ? 'talking_sessions' : 'talking_invitations'} WHERE id=$1`, [id]);
const klick = async (typ, id, n) => { await lauf(`talkZbBewerten('${typ}', ${id}, ${n})`); await ruhe(); };

// ── O) oben: "Noch zu bewerten" ──────────────────────────────────────────────
let h = html('talking-admin');
pruefe('O1 "✍️ Noch zu bewerten" steht ganz oben, gleich vor den Terminen',
  h.indexOf('✍️ Noch zu bewerten') !== -1 && h.indexOf('✍️ Noch zu bewerten') < h.indexOf('📅 Termine verwalten')
  && h.trimStart().startsWith('<h3 class="lzk-ue-kopf">✍️ Noch zu bewerten'), h.slice(0, 600));
pruefe('O1b die Soll-Uebersicht ist raus (steht in der Halbjahr-Uebersicht)',
  !h.includes('Wer hat sein Soll erledigt') && !h.includes('Übersicht vergangener Halbjahre') && !h.includes('tov-'), h.slice(0, 600));
let s = sektion();
// Seit 2026-11-05 neueste zuerst (Wunsch des Users; vorher aelteste zuerst wie bei den LZK).
pruefe('O2 zwei Talks offen, neueste zuerst - der kuenftige und der fertig bewertete fehlen',
  zaehler() === '2' && (s.match(/class="tzb-talk/g) || []).length === 2 && s.indexOf('Pythagoras') < s.indexOf('Brüche')
  && !s.includes('Zukunft') && !s.includes('Fertig'), s);
pruefe('O3 an jedem Talk steht, wie viele noch offen sind', s.includes('3 offen') && s.includes('1 offen'), s);
pruefe('O4 erst nach der Auswahl erscheinen die Personen', !s.includes('tzb-personen'), s);

// ── W) Talk waehlen, dann je Person ein Klick ────────────────────────────────
lauf(`talkZbWaehlen(${T1})`);
s = sektion();
pruefe('W1 der gewaehlte Talk ist aufgeklappt', s.includes('aria-expanded="true"') && s.includes('tzb-personen'), s);
pruefe('W2 je Person eigene Knoepfe: rita und sven je ✗ + ○ + 4 Flammen, ulla ✗ + ○ + 2',
  knoepfe('presented', T1) === 6 && knoepfe('mitvortrag', svenE) === 6 && knoepfe('attended', ullaE) === 4
  && s.includes('aria-label="rita: hat stattgefunden – 4 Flammen"') && !s.includes('aria-label="ulla: hat stattgefunden – 3 Flammen"'), s);
// Seit 2026-10-14 (Wunsch des Users): wer nie geantwortet hat, laesst sich hier direkt bewerten -
// vorher stand nur "unten an der Terminkarte bewerten".
pruefe('W3 vera (nie geantwortet) hat eigene Knoepfe, mit "keine Antwort" - wim (abgesagt) gar nicht',
  knoepfe('attended', veraE) === 4 && s.includes('👂 vera') && s.includes('· keine Antwort') && !s.includes('wim')
  && !s.includes('Ohne Antwort eingeladen'), s);
await klick('attended', veraE, 1);
let z = await zeile('i', veraE);
const veraEinladung = await eins(`SELECT status FROM talking_invitations WHERE id=$1`, [veraE]);
pruefe('W3b vera direkt bewertet: hat stattgefunden, 1 Flamme - ihre Einladung bleibt, wie sie war',
  z.st === 'erledigt' && z.pokale === 1 && veraEinladung.status === 'eingeladen', { z, veraEinladung });
s = sektion();
pruefe('W3c danach ohne "keine Antwort" - und "offen" zaehlt sie nicht (weiter 3 offen)',
  !s.includes('· keine Antwort') && s.includes('3 offen'), s);
await klick('attended', veraE, 1);
z = await zeile('i', veraE);
pruefe('W3d nochmal tippen: wieder unbewertet, wieder "keine Antwort"',
  z.st === 'ausstehend' && z.pokale === 0 && sektion().includes('· keine Antwort'), z);
// ○ = hat stattgefunden, ohne Flamme (Nutzerwunsch 2026-11-05) - vorher nur ueber ✎.
const ohneFlammeKnopf = `aria-label="vera: hat stattgefunden – ohne Flamme"`;
pruefe('W3e ○ steht zwischen ✗ und der ersten Flamme, noch nicht gedrueckt',
  sektion().includes(`${ohneFlammeKnopf} aria-pressed="false" onclick="talkZbBewerten('attended', ${veraE}, 0)">○</button>`)
  && sektion().indexOf(`talkZbBewerten('attended', ${veraE}, -1)`) < sektion().indexOf(`talkZbBewerten('attended', ${veraE}, 0)`)
  && sektion().indexOf(`talkZbBewerten('attended', ${veraE}, 0)`) < sektion().indexOf(`talkZbBewerten('attended', ${veraE}, 1)`), sektion());
await klick('attended', veraE, 0);
z = await zeile('i', veraE);
s = sektion();
pruefe('W3f ○ getippt: hat stattgefunden, keine Flamme - der Knopf ist gedrueckt (statt der alten Pille "✓ ohne Flamme")',
  z.st === 'erledigt' && z.pokale === 0 && s.includes(`${ohneFlammeKnopf} aria-pressed="true"`) && !s.includes('✓ ohne Flamme')
  && !s.includes('aria-label="vera: hat stattgefunden – 1 Flamme" aria-pressed="true"'), { z, s });
await klick('attended', veraE, 0);
z = await zeile('i', veraE);
pruefe('W3g nochmal ○: wieder unbewertet', z.st === 'ausstehend' && z.pokale === 0
  && sektion().includes(`${ohneFlammeKnopf} aria-pressed="false"`), z);
await klick('attended', veraE, 2);
await klick('attended', veraE, 0);
z = await zeile('i', veraE);
pruefe('W3h von 🔥🔥 direkt auf ○: die Flammen sind weg, stattgefunden bleibt', z.st === 'erledigt' && z.pokale === 0, z);
await klick('attended', veraE, 0);
await klick('attended', ullaE, 2);
z = await zeile('i', ullaE);
pruefe('W4 ein Klick auf 🔥🔥 bei ulla: hat stattgefunden, 2 Flammen', z.st === 'erledigt' && z.pokale === 2, z);
s = sektion();
pruefe('W5 der Knopf ist danach gedrueckt, der Talk zaehlt "2 offen", die Auswahl bleibt',
  s.includes('aria-label="ulla: hat stattgefunden – 2 Flammen" aria-pressed="true"') && s.includes('2 offen') && s.includes('tzb-personen'), s);
await klick('attended', ullaE, 2);
z = await zeile('i', ullaE);
pruefe('W6 derselbe Klick nochmal setzt zurueck', z.st === 'ausstehend' && z.pokale === 0, z);
await klick('presented', T1, -1);
z = await zeile('s', T1);
pruefe('W7 ✗ bei rita: nicht gehalten', z.st === 'nicht_erledigt' && z.pokale === 0, z);
await klick('mitvortrag', svenE, 3);
z = await zeile('i', svenE);
pruefe('W8 sven einzeln: 3 Flammen - sein Emoji bleibt stehen', z.st === 'erledigt' && z.pokale === 3 && z.e === '🤩', z);
await klick('attended', ullaE, 1);
await klick('presented', T1, 4);
z = await zeile('s', T1);
pruefe('W9 rita von ✗ auf 4 Flammen umgestellt', z.st === 'erledigt' && z.pokale === 4, z);
s = sektion();
pruefe('W10 alle bewertet: der Talk bleibt stehen, solange er gewaehlt ist (an seinem Platz, oben) - der Zaehler sinkt',
  zaehler() === '1' && s.includes('✓ alle bewertet') && s.includes('Pythagoras') && s.indexOf('Pythagoras') < s.indexOf('Brüche'), s);
lauf(`talkZbWaehlen(${T1})`);
s = sektion();
pruefe('W11 abgewaehlt: der fertige Talk ist weg', !s.includes('Pythagoras') && s.includes('Brüche') && !s.includes('tzb-personen'), s);
pruefe('W12 keine Fehlermeldung unterwegs', meldungen.length === 0, meldungen);

// ── B) "✅ Bewertet in diesem Halbjahr" (wie bei den LZK) ─────────────────────
// Wunsch des Users: ein gerade fertig bewerteter Talk "rutschte weg". Am 1.2./1.8. liegen gestern
// und vorgestern im alten Halbjahr - dann gibt es nichts zu pruefen.
if (hjVon(tag(-2)) === hjVon(tag(0))) {
  let b = bewertetTeil();
  pruefe('B1 fertig bewertet stehen darunter, neueste zuerst - unbewertete und alte Halbjahre nicht',
    b.includes('Pythagoras') && b.includes('Fertig') && b.indexOf('Pythagoras') < b.indexOf('Fertig')
    && !b.includes('Brüche') && !b.includes('Altjahr') && b.includes('Bewertet in diesem Halbjahr <span class="pill">2</span>'), b);
  pruefe('B2 zugeklappt wie bei den LZK, ohne aufgeklappten Talk - die Zeilen merken sich, woher sie kommen',
    !b.startsWith('<details class="lzk-ue-bewertet" open') && !b.includes('tzb-personen')
    && b.includes(`talkZbWaehlen(${T4}, 'bewertet')`) && sektion().includes(`talkZbWaehlen(${T2}, 'offen')`), b.slice(0, 600));
  lauf(`talkZbWaehlen(${T1}, 'bewertet')`);
  b = bewertetTeil();
  pruefe('B3 antippen: die Liste ist offen, der Talk aufgeklappt - mit denselben Knoepfen',
    b.startsWith('<details class="lzk-ue-bewertet" open') && b.includes('tzb-personen')
    && b.includes(`talkZbBewerten('presented', ${T1}, 3)`) && !sektion().includes('Pythagoras'), b);
  await klick('attended', ullaE, 1);        // ullas Flamme zuruecknehmen -> T1 wieder offen
  b = bewertetTeil();
  pruefe('B4 eine Bewertung zurueckgenommen: der Talk bleibt, wo er gewaehlt wurde ("1 offen"), oben zaehlt er mit',
    b.includes('Pythagoras') && b.includes('1 offen') && b.includes('tzb-personen') && !sektion().includes('Pythagoras')
    && zaehler() === '2', b);
  await klick('attended', ullaE, 1);        // und wieder vergeben
  z = await zeile('i', ullaE);
  pruefe('B5 wieder vergeben: 1 Flamme, "✓ alle bewertet", oben wieder 1 offener Talk',
    z.st === 'erledigt' && z.pokale === 1 && bewertetTeil().includes('✓ alle bewertet') && zaehler() === '1', z);
  lauf('talkBewertetUmschalten(false)');
  pruefe('B6 zuklappen waehlt den Talk ab', lauf('_talkZbAuswahl') === null);
  lauf('renderTalkingAdmin()');
  b = bewertetTeil();
  pruefe('B7 neu gezeichnet: zu und ohne aufgeklappten Talk', !b.startsWith('<details class="lzk-ue-bewertet" open') && !b.includes('tzb-personen'), b.slice(0, 200));
  lauf('talkBewertetUmschalten(true); renderTalkingAdmin()');
  pruefe('B8 aufgeklappt bleibt aufgeklappt, auch nach dem Neuzeichnen', bewertetTeil().startsWith('<details class="lzk-ue-bewertet" open'));
  lauf('talkBewertetUmschalten(false); renderTalkingAdmin()');
} else {
  console.log('--  B uebersprungen: gestern lag noch im alten Halbjahr');
}

// ── K) Termine nach Tagen (seit 2026-12-24): aufgeklappt je Person eine Zeile ──
const karte = thema => {
  lauf(`_talkTageWahl = null; talkTageWaehlen(talkingAdminSlots.find(s => s.thema === __werte.thema).id)`, { thema });
  h = html('talking-admin');
  const termine = h.slice(h.indexOf('📅 Termine verwalten'));
  const a = termine.indexOf('aria-expanded="true"');
  return termine.slice(a, termine.indexOf('class="tzb-aktionen"', a));
};
let k = karte('Pythagoras');
const zeileVon = (kk, name) => { const m = `>${name}</button></span>`, a0 = kk.indexOf(m), a = a0 === -1 ? -1 : a0 + m.length; return a === -1 ? '' : kk.slice(a, kk.indexOf('</button>', a)); };
pruefe('K1 jede Person hat ihre eigene Zeile mit ihrer Bewertung',
  zeileVon(k, 'rita').includes('✓ ') && zeileVon(k, 'sven').includes('✓ ') && zeileVon(k, 'ulla').includes('✓ ')
  && zeileVon(k, 'vera').includes('⏳ noch keine Antwort') && zeileVon(k, 'wim').includes('✗ abgesagt'), k);
// Seit 2026-12-04 ist der Name ein Knopf (Personen-Fenster).
const mitZeichen = (kk, z, name) => new RegExp(`${z} <button[^>]*>${name}</button></span>`).test(kk);
pruefe('K2 Vortragende mit 🎤, Zuhoerende mit 👂', mitZeichen(k, '🎤', 'rita') && mitZeichen(k, '🎤', 'sven')
  && mitZeichen(k, '👂', 'ulla') && mitZeichen(k, '👂', 'vera'), k);
pruefe('K3 jede Zeile oeffnet das Fenster fuer genau diese Person (Name im Aufruf)',
  k.includes(`openTalkingRateModal('attended', ${veraE}, 2, 0, null, 'ausstehend', &quot;vera&quot;)`)
  && k.includes(`openTalkingRateModal('mitvortrag', ${svenE}, 4, 3, '🤩', 'erledigt', &quot;sven&quot;)`), k);
pruefe('K4 der erste Knopf steht nicht mehr neben "rita & sven" (bewertete nur rita)',
  !h.includes('<strong>rita & sven</strong>') && !h.includes('Vortrag bewerten</span>'), k);
k = karte('Zukunft');
pruefe('K5 ein Talk von morgen: noch nichts zu bewerten, nur wer dabei ist',
  zeileVon(k, 'ulla').includes('hält den Talk') && zeileVon(k, 'rita').includes('✓ zugesagt') && !k.includes('⏳ bewerten'), k);
k = karte('Brüche');
pruefe('K6 ab dem Termintag: "⏳ bewerten" an der offenen Person', zeileVon(k, 'ulla').includes('⏳ bewerten'), k);
lauf('_talkTageWahl = null; _talkTageAuf = {}; renderTalkingAdmin()');

// ── F) das Fenster: Status springt mit der Flamme ────────────────────────────
lauf(`openTalkingRateModal('attended', ${veraE}, 2, 0, null, 'ausstehend', "vera")`);
pruefe('F1 der Titel nennt die Person', seite.element('trate-modal-title').textContent === '👂 Teilnahme bewerten – vera',
  seite.element('trate-modal-title').textContent);
lauf('selectTalkingRatePokal(2)');
pruefe('F2 eine Flamme setzt "hat stattgefunden"', seite.element('trate-modal-status').value === 'erledigt', seite.element('trate-modal-status').value);
seite.element('trate-modal-status').value = 'nicht_erledigt';
lauf('talkRateStatusGeaendert()');
pruefe('F3 "nicht teilgenommen" nimmt die Flammen weg', lauf('_talkingRateModal.pokale') === 0);
lauf('selectTalkingRatePokal(1)');
await lauf('saveTalkingRateModal()'); await ruhe();
z = await zeile('i', veraE);
pruefe('F4 gespeichert: vera hat teilgenommen, 1 Flamme', z.st === 'erledigt' && z.pokale === 1, z);

// ── U) Halbjahr-Uebersicht: auch eine Flamme mit liegengebliebenem Status zaehlt ──
lauf(`openTalkingRateModal('attended', ${ullaE2}, 2, 0, null, 'ausstehend', "ulla")`);
lauf('selectTalkingRatePokal(2)');
seite.element('trate-modal-status').value = 'ausstehend';   // wie frueher: Status nicht umgestellt
await lauf('saveTalkingRateModal()'); await ruhe();
z = await zeile('i', ullaE2);
pruefe('U1 der Server macht daraus "hat stattgefunden"', z.st === 'erledigt' && z.pokale === 2, z);
const hjT2 = hjVon(tag(-3));
const hjUe = await (await serverFetch('/api/admin/halbjahr-uebersicht')).json();
const ullaHj = ((hjUe.students.find(x => x.username === 'ulla') || {}).byHalbjahr || {})[hjT2];
const ullaMathe = ullaHj && ullaHj.bySubject && ullaHj.bySubject.mathe;
pruefe('U2 Halbjahr-Uebersicht: ullas Zuhoeren bei T2 zaehlt mit seinen 2 Flammen',
  ullaMathe && ullaMathe.talkDetails.some(d => d.role === 'zugehört' && d.thema === 'Brüche' && d.pokale === 2), ullaHj);
pruefe('U3 nichts mehr zu bewerten', zaehler() === '0' && sektion().includes('Nichts zu bewerten.'), sektion());

// ── D) 👥 Beteiligte bearbeiten direkt unter "Noch zu bewerten" (Nutzerwunsch 2026-11-05) ──
// T6 gestern: wim hat gebucht, sonst niemand - beim Bewerten faellt auf, dass xaver auch da war.
const T6 = await buchung(tag(-1), '13:00', P.wim, 'Nachtrag');
await lauf('loadTalkingAdmin()'); await ruhe();
const beteiligteKnopf = `openTalkBeteiligte(${T6}, 'talks')`;
s = sektion();
pruefe('D1 zugeklappt: noch kein Beteiligte-Knopf unter "Noch zu bewerten"',
  zaehler() === '1' && s.includes('Nachtrag') && !s.includes('openTalkBeteiligte('), s);
lauf(`talkZbWaehlen(${T6})`);
s = sektion();
pruefe('D2 aufgeklappt: genau ein Knopf "👥 Beteiligte bearbeiten", unter den Personen dieses Talks',
  s.split(beteiligteKnopf).length === 2 && s.includes('>👥 Beteiligte bearbeiten</button>')
  && s.indexOf(beteiligteKnopf) > s.indexOf('class="tzb-personen"')
  && s.indexOf(beteiligteKnopf) > s.indexOf(`talkZbBewerten('presented', ${T6}, 4)`), s);
lauf(beteiligteKnopf);
pruefe('D3 das Fenster zeigt diesen Talk', seite.element('tbet-info').textContent.includes('„Nachtrag“')
  && html('tbet-liste').includes('wim') && html('tbet-liste').includes('hat gebucht'),
  [seite.element('tbet-info').textContent, html('tbet-liste')]);
// Was der Talks-Reiter unterwegs zeigt: ein "Lade…" dazwischen liesse die Ansicht springen.
const reiter = seite.element('talking-admin');
const zugriff = Object.getOwnPropertyDescriptor(reiter, 'innerHTML');
const gezeigt = [];
Object.defineProperty(reiter, 'innerHTML', { configurable: true, get: zugriff.get,
  set(v) { gezeigt.push(String(v)); zugriff.set.call(reiter, v); } });
seite.element('tbet-person').value = String(P.xaver);
await lauf(`talkBeteiligteSetzen('zuhoeren')`); await ruhe();
const xaverE = await eins(`SELECT id, status, rolle FROM talking_invitations WHERE session_id=$1 AND listener_id=$2`, [T6, P.xaver]);
pruefe('D4 xaver ist eingetragen: hoert zu, gilt als dabei', xaverE && xaverE.status === 'angenommen' && xaverE.rolle === 'zuhoeren', xaverE);
s = sektion();
pruefe('D5 der Talk bleibt aufgeklappt - mit xavers eigenen Knoepfen, jetzt "2 offen"',
  s.includes('aria-expanded="true"') && knoepfe('attended', xaverE.id) === 4 && s.includes('2 offen') && s.includes(beteiligteKnopf), s);
pruefe('D6 ohne "Lade…" dazwischen neu gezeichnet', gezeigt.length >= 1 && !gezeigt.some(g => g.includes('Lade…')),
  gezeigt.map(g => g.slice(0, 80)));
pruefe('D7 das Fenster zeigt xaver bei den Zuhoerenden', html('tbet-liste').includes('xaver'), html('tbet-liste'));
await lauf(`talkBeteiligteEntfernen(${xaverE.id})`); await ruhe();
s = sektion();
pruefe('D8 wieder herausgenommen: xaver ist weg, der Talk bleibt offen ("1 offen")',
  !s.includes('xaver') && s.includes('aria-expanded="true"') && s.includes('1 offen')
  && !(await eins(`SELECT id FROM talking_invitations WHERE id=$1`, [xaverE.id])), s);
pruefe('D9 keine Fehlermeldung unterwegs', meldungen.length === 0 && seite.element('tbet-error').style.display === 'none', meldungen);

// ── L) 🗑 Termin löschen unter "Noch zu bewerten" (Nutzerwunsch 2026-11-05) ────────
// T6 ist weiter aufgeklappt und unbewertet. Hat ein Talk entschuldigt nicht stattgefunden,
// verschwindet er ganz.
const slotT6 = (await eins(`SELECT slot_id FROM talking_sessions WHERE id=$1`, [T6])).slot_id;
const loeschKnopf = `talkZbLoeschen(${slotT6})`;
s = sektion();
pruefe('L1 im aufgeklappten Talk: "🗑 Termin löschen" neben "Beteiligte bearbeiten"',
  s.split(loeschKnopf).length === 2 && s.includes(`onclick="${loeschKnopf}">🗑 Termin löschen</button>`)
  && s.indexOf(loeschKnopf) > s.indexOf(beteiligteKnopf), s);
const fragen = [];
let antwort = false;
seite.kontext.confirm = t => { fragen.push(String(t)); return antwort; };
await klick('presented', T6, -1);
await lauf(loeschKnopf); await ruhe();
pruefe('L2 wim schon mit ✗ bewertet: Hinweis statt Rueckfrage, der Talk bleibt',
  fragen.length === 0 && lauf('_storno') === null && meldungen.length === 1 && meldungen[0].includes('erst die Bewertungen zurücksetzen')
  && !!(await eins(`SELECT 1 FROM talking_slots WHERE id=$1`, [slotT6])), [fragen, meldungen]);
await klick('presented', T6, -1);           // zurueck auf unbewertet
meldungen.length = 0;
await lauf(loeschKnopf); await ruhe();
// Seit 2026-11-25 fragt ein Fenster (#modal-storno) statt confirm() - mit Haken "Bitte neu buchen".
const infoL = seite.element('storno-info').textContent, leuteL = seite.element('storno-personen').innerHTML;
pruefe('L3 Rueckfrage nennt Tag, Uhrzeit, Thema und wer dabei ist - "Abbrechen" laesst alles stehen',
  fragen.length === 0 && infoL.includes(lauf(`fmtTalkingDatum('${tag(-1)}')`)) && infoL.includes('um 13:00')
  && infoL.includes('„Nachtrag“') && leuteL.includes('wim') && infoL.includes('nicht rückgängig')
  && !!(await eins(`SELECT 1 FROM talking_sessions WHERE id=$1`, [T6])), [infoL, leuteL]);
lauf(`closeModal('modal-storno')`);
gezeigt.length = 0;
await lauf(loeschKnopf); await ruhe();
await lauf('stornoAusfuehren()'); await ruhe();
s = sektion();
pruefe('L4 bestaetigt: Termin und Buchung sind weg', !(await eins(`SELECT 1 FROM talking_slots WHERE id=$1`, [slotT6]))
  && !(await eins(`SELECT 1 FROM talking_sessions WHERE id=$1`, [T6])));
pruefe('L5 die Liste ist ohne ihn neu gezeichnet - ohne "Lade…", nichts mehr aufgeklappt',
  !s.includes('Nachtrag') && zaehler() === '0' && lauf('_talkZbAuswahl') === null
  && gezeigt.length >= 1 && !gezeigt.some(g => g.includes('Lade…')), s);
pruefe('L6 keine Fehlermeldung', meldungen.length === 0, meldungen);
// Unter "Bewertet" ist immer schon jemand bewertet - dort gibt es den Knopf nicht.
if (hjVon(tag(-2)) === hjVon(tag(0))) {
  lauf(`talkZbWaehlen(${T4}, 'bewertet')`);
  const b = bewertetTeil();
  pruefe('L7 unter "Bewertet" aufgeklappt: Beteiligte ja, Loeschen nein',
    b.includes(`openTalkBeteiligte(${T4}, 'talks')`) && !b.includes('talkZbLoeschen('), b);
}

console.log('\n' + ok + ' Pruefungen bestanden.');
