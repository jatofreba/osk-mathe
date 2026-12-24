// Wochenraster - gemeinsame Bausteine für die öffentliche Woche (Login-Seite), "Meine Woche"
// und die Woche der Lernbegleitung: Zeiten, Kacheln (Chips), Zustände, Terminserien.

// ══ Wochenübersicht auf der Login-Seite ══════════════════════════════════════
// Quelle: /api/public/week (ohne Auth). Zeigt bewusst KEINE Namen - nur wann welcher
// Termin stattfindet und ob er noch frei ist. Das Tandem ist serverseitig vorerst
// fest gesetzt; ein Selector kann hier später den Fetch parametrisieren.
//
// Taskcards: sobald die Einbettungs-URL des Boards hier eingetragen ist, erscheint
// das Material-Panel unter der Wochenübersicht. Leer lassen = Panel bleibt aus.
// Voraussetzung: das Board muss in Taskcards öffentlich/einbettbar freigegeben sein.
const TASKCARDS_EMBED_URL = 'https://www.taskcards.de/#/board/57547543-9233-4421-92a7-0a9f24b4017d/view?token=950bb93e-1c1d-4f6e-af96-5380e124c358';

const LW_DAYS = ['So','Mo','Di','Mi','Do','Fr','Sa'];
const LW_DAY_NAMES = ['Montag','Dienstag','Mittwoch','Donnerstag','Freitag'];
// Stundenraster der Schule. Ein Termin landet in dem Block, in dessen Zeitfenster
// seine Startzeit fällt; alles andere (Randzeiten, Wochenende, Termine ohne Uhrzeit)
// wandert in die "Weitere Termine"-Liste unter dem Raster, statt still zu verschwinden.
// `gruppe` haelt die beiden Haelften eines Blocks zusammen: gleicher Farbton, und die
// kraeftige Trennlinie laeuft nur zwischen den Bloecken, nicht mitten durch einen.
const LW_BLOCKS = [
  { label: '1. Block (1/2)', von: '08:45', bis: '09:30', gruppe: 1 },
  { label: '1. Block (2/2)', von: '09:30', bis: '10:15', gruppe: 1 },
  { label: '2. Block (1/2)', von: '10:45', bis: '11:30', gruppe: 2 },
  { label: '2. Block (2/2)', von: '11:30', bis: '12:15', gruppe: 2 },
  { label: 'Mittagsband',    von: '12:30', bis: '13:15', gruppe: 3 },
];

// ── "Meine Woche" uebersichtlicher (Nutzerwunsch 2026-12-03) ──────────────────
// Heute traegt im Tageskopf eine Marke und die Spalte einen leisen Rahmen; vergangene Tage der
// laufenden Woche stehen blasser da (in einer frueheren Woche nicht - dort ist alles vorbei und
// soll lesbar bleiben, z.B. zum Nachtragen).
function lwTagKlasse(iso, laufendeWoche) {
  const heute = calDateStr(new Date());
  return iso === heute ? ' lw-tag-heute' : (laufendeWoche && iso < heute) ? ' lw-tag-vorbei' : '';
}
function lwTagKopf(name, d, iso, laufendeWoche) {
  const heute = iso === calDateStr(new Date());
  return `<div class="lw-dayhead${lwTagKlasse(iso, laufendeWoche)}">${name}
      <span>${String(d.getDate()).padStart(2,'0')}.${String(d.getMonth()+1).padStart(2,'0')}.</span>${heute ? '<span class="lw-heute-marke">Heute</span>' : ''}
    </div>`;
}
// Die Legende steht eingeklappt unter dem Raster; offen/zu merkt sich das Geraet. Andere Legenden
// (Halbjahr-Übersicht, 2026-12-04) geben einen eigenen Schlüssel mit - sonst klappte die eine mit
// der anderen auf.
function lwLegende(inhalt, schluessel) {
  let offen = false;
  try { offen = localStorage.getItem(schluessel || 'osk_legende_offen') === '1'; } catch {}
  const merken = schluessel ? `lwLegendeMerken(this.open, '${schluessel}')` : 'lwLegendeMerken(this.open)';
  return `<details class="mw-legende-box"${offen ? ' open' : ''} ontoggle="${merken}">`
    + `<summary>ⓘ Zeichen erklärt</summary><div class="mw-legend">${inhalt}</div></details>`;
}
function lwLegendeMerken(offen, schluessel) {
  try { localStorage.setItem(schluessel || 'osk_legende_offen', offen ? '1' : '0'); } catch {}
}
// Umschalter "Meine Termine | Alle" - je Rolle und Geraet gemerkt (nur ein Klick speichert). Vorgabe:
// Schueler:innen "meine" (seit 2026-12-03 - die Ansicht zeigt auch alles Buchbare), Lernbegleitungen "alle".
function wocheAnsicht(rolle) {
  const vorgabe = rolle === 'schueler' ? 'meine' : 'alle';
  try {
    const w = localStorage.getItem('osk_woche_' + rolle);
    return w === 'meine' || w === 'alle' ? w : vorgabe;
  } catch { return vorgabe; }
}
function wocheAnsichtSetzen(rolle, wert) {
  try { localStorage.setItem('osk_woche_' + rolle, wert); } catch {}
  if (rolle === 'admin') renderAdminWeek(); else loadMyWeek();
}
function wocheUmschalter(rolle, meineText, alleText) {
  const a = wocheAnsicht(rolle);
  const knopf = (wert, text) => `<button type="button" class="mw-ansicht-knopf" aria-pressed="${a === wert}"`
    + ` onclick="wocheAnsichtSetzen('${rolle}','${wert}')">${text}</button>`;
  return `<span class="mw-ansicht" role="group" aria-label="Ansicht">${knopf('meine', meineText)}${knopf('alle', alleText)}</span>`;
}

// Trenner und Farbton einer Rasterzeile - fuer alle drei Wochenraster dieselbe Regel.
function lwZeilenStil(bi) {
  const b = LW_BLOCKS[bi];
  const vorher = bi ? LW_BLOCKS[bi - 1] : null;
  const trenner = !vorher ? ''
    : vorher.gruppe === b.gruppe
      ? '<div class="lw-trenner lw-trenner-fein"></div>'
      : '<div class="lw-trenner"></div>';
  return { trenner, zebra: b.gruppe % 2 ? '' : ' lw-zeile-b' };
}

function lwMin(hhmm) {
  const m = String(hhmm || '').match(/^(\d{1,2}):(\d{2})/);
  return m ? parseInt(m[1], 10) * 60 + parseInt(m[2], 10) : null;
}
// Anzeige "08:45–10:15": Ende aus Startzeit + Dauer (Default 45 Min, wie in der DB).
// Bei unparsebarer Alt-Uhrzeit bleibt es beim Rohwert.
function lwTimeRange(uhrzeit, dauer) {
  const start = lwMin(uhrzeit);
  if (start === null) return escHtml(uhrzeit || '');
  const end = start + (parseInt(dauer, 10) || 45);
  const hh = String(Math.floor(end / 60) % 24).padStart(2, '0');
  const mm = String(end % 60).padStart(2, '0');
  return `${escHtml(uhrzeit)}–${hh}:${mm}`;
}
function lwDateStr(d) {
  return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
}
function lwFmtDay(datum) {
  const d = new Date(datum + 'T00:00:00');
  if (isNaN(d)) return datum || '';
  return `${LW_DAYS[d.getDay()]} ${String(d.getDate()).padStart(2,'0')}.${String(d.getMonth()+1).padStart(2,'0')}.`;
}
// Montag der angezeigten Woche. Ab Samstag wird schon die KOMMENDE Woche gezeigt (Nutzer-
// Vorgabe) - am Wochenende ist die laufende Woche vorbei, interessant ist dann, was ansteht.
// Muss mit publicWeekMonday() im Server und monday() in tag.html übereinstimmen, sonst zeigt
// das Raster eine andere Woche als die geladenen Daten.
function lwMonday() {
  const d = new Date(); d.setHours(0,0,0,0);
  const day = d.getDay();                       // 0 = So, 1 = Mo, ... 6 = Sa
  d.setDate(d.getDate() - ((day + 6) % 7));     // Montag dieser Woche
  if (day === 6 || day === 0) d.setDate(d.getDate() + 7);
  return d;
}

// Mikrofon = Talk, Buch = Fachbüro. Bewusst als SVG statt Emoji, damit die Symbole
// die Fach-Farbe annehmen können (Emoji haben feste Eigenfarben).
function lwIcon(typ) {
  const inner = typ === 'input'
    // Buch: volle Fläche, der Rücken wird in der Kachelfarbe ausgespart.
    ? '<rect x="3" y="2.5" width="10" height="11" rx="1.5"/>'
      + '<line x1="6" y1="3.5" x2="6" y2="12.5" stroke="var(--md-surface)" stroke-width="1.6"/>'
    // Mikrofon: gefüllte Kapsel, Bügel und Fuß als kräftige Striche.
    : '<rect x="6" y="2" width="4" height="7.5" rx="2"/>'
      + '<path d="M4.5 8.6a3.5 3.5 0 0 0 7 0" fill="none" stroke-width="1.9"/>'
      + '<line x1="8" y1="11.7" x2="8" y2="14" stroke-width="1.9"/>';
  return `<svg class="lw-ico" viewBox="0 0 16 16" aria-hidden="true">${inner}</svg>`;
}

// Drittes Erkennungsmerkmal neben dem runden Badge und dem Mikrofon: das Wort
// "Talk" auf der Kachel (seit 2026-09-21 fest so gewollt). NUR bei Talks - das
// Fachbuero ist der Normalfall und braucht keine Beschriftung; der Kontrast
// entsteht dadurch, DASS dort etwas steht, nicht durch zwei konkurrierende
// Begriffe nebeneinander. Der Schalter bleibt, weil sich die Entscheidung damit
// in einer Zeile zurueckdrehen laesst.
const LW_TALK_TEXT = true;

// Kurzform der Terminart fuer die Zeitzeile - steht HINTER der Uhrzeit, damit die
// Zeiten ueber alle Kacheln hinweg untereinander bleiben.
function lwTypText(typ, gruppe, bezeichnung) {
  // Gruppenarbeit (2026-12-02): ein Fachbuero fuer genau eine Gruppe - steht an der Kachel.
  if (typ === 'input' && gruppe) return '<span class="lw-typ">👥 Gruppe</span>';
  // Anderes Format statt "Talk" (2026-12-03): seine Bezeichnung steht an der Kachel.
  return (LW_TALK_TEXT && typ === 'talk') ? `<span class="lw-typ">${escHtml(bezeichnung || 'Talk')}</span>` : '';
}
// Name eines Termins mit Fach fuer Kopfzeilen ("Mathe-FaBü", "Mathe-Talk"). Eine Gruppenarbeit
// ist nicht fachgebunden - nur der Raum ist ein Fachbuero (2026-12-03), dessen Farbe sie traegt.
function lwTerminName(s, subj) {
  if (s.typ === 'input' && s.gruppenarbeit) return `Gruppenarbeit · ${subj.name}-Fachbüro`;
  return subj.name + '-' + lwArtKurz(s);
}
// Art eines Termins in Worten - kurz fuer Kopfzeilen, lang fuer Tooltips.
function lwArtKurz(s) {
  return s.typ === 'input' ? (s.gruppenarbeit ? 'Gruppenarbeit' : 'FaBü') : talkName(s);
}
function lwArtLang(s) {
  return s.typ === 'input' ? (s.gruppenarbeit ? 'Gruppenarbeit' : 'Fachbüro') : talkName(s);
}
// Name eines Talk-Termins: die Bezeichnung eines anderen Formats (z.B. "Checkout"), sonst "Talk".
function talkName(s) {
  return (s && s.typ !== 'input' && s.bezeichnung) || 'Talk';
}

// Fach-Buchstabe mit Formkennzeichen. `typ` weglassen, wo es gar nicht um einen
// Termin geht (z.B. die Kursanzeige in der Topbar) - dann bleibt der Badge eckig.
function lwBadge(typ, buchstabe, farbe) {
  return `<span class="lw-chip-subj${typ === 'talk' ? ' is-talk' : ''}" `
    + `style="background:${farbe};color:${fachAuf(farbe)};">${escHtml(buchstabe)}</span>`;
}

// Buchbar = noch frei: niemand hat gebucht, der Termin nimmt Anmeldungen an und
// ist nicht vorbei.
function lwBuchbar(s) {
  // Ein ausgefallener Termin (Lernbegleitung krank, 2026-11-19) ist nie buchbar.
  return !s.ausfall && !s.booked && !s.geschlossen && !slotVorbei(s);
}
// Gebuchtes Fachbuero, zu dem man noch dazukommen kann ("Mitmachen", 2026-10-04): nicht
// geschlossen, nicht vorbei und kein Termin, den die Lernbegleitung vergibt - dieselben
// Bedingungen wie beim Mitmachen auf dem Server.
function lwPlaetzeFrei(s) {
  // Eine Gruppenarbeit (2026-12-02) gehoert gebucht einer Gruppe - kein "Mitmachen".
  if (s.ausfall || s.typ !== 'input' || !s.booked || s.geschlossen || s.gruppenarbeit || slotVorbei(s)) return false;
  return !(subjectById(s.subjectId) || {}).nurZugewiesen;
}
// Eigener Termin: man haelt ihn oder ist eingeladen/angemeldet (nicht abgesagt).
function mwEigen(s) {
  return !!(s.mineAsPresenter || (s.mineAsListener && s.myInvitationStatus !== 'abgelehnt'));
}
// "Meine Termine" (2026-12-03, Nutzerwunsch): die eigenen und alles, was man noch buchen kann oder
// wo man mitmachen kann. Termine, die die Lernbegleitung vergibt (Lernberatung & Co.), bucht man
// nicht selbst. Was nur wegen einer Ueberschneidung nicht geht (_conflict aus loadMyWeek()), bleibt
// dabei - es steht eingeklappt als "✕ n Angebote nicht möglich" da (mwZelleHtml).
function mwFuerMich(s) {
  if (mwEigen(s)) return true;
  if (!['free', 'taken', 'conflict'].includes(mwState(s))) return false;
  return s.booked ? lwPlaetzeFrei(s) : lwBuchbar(s) && !(subjectById(s.subjectId) || {}).nurZugewiesen;
}
// Eigene Fachbuero-Teilnahme, die man selbst zuruecknehmen kann (2026-10-04: Mitmachen braucht
// keine Zusage mehr): mitgemacht oder mitgebracht - nicht selbst gebucht, nicht von der
// Lernbegleitung eingeteilt -, und der Termin ist noch nicht vorbei.
function mwSelbstAustragbar(s) {
  return s.typ === 'input' && !(subjectById(s.subjectId) || {}).nurZugewiesen && !s.mineAsPresenter
    && !!s.mineAsListener && s.myInvitationStatus === 'angenommen' && s.myInvitationHerkunft !== 'zugewiesen'
    && !slotVorbei(s);
}
// Klasse fuer die Kachel: gruen, wenn man noch dazu kann (buchen oder mitmachen) -
// das ist die EINE Frage, die das Gruen beantwortet. Sonst grau.
function lwFreiKlasse(s) {
  return lwBuchbar(s) || lwPlaetzeFrei(s) ? 'ist-frei' : 'ist-vergeben';
}
// Der Stand in Worten, fuer alle Kacheln gleich: frei / noch Plaetze frei / voll (Fachbuero,
// keine weiteren Anmeldungen) / vergeben. sonst = Text fuer "nicht gebucht und nicht buchbar".
function lwStandText(s, sonst) {
  if (lwBuchbar(s)) return 'frei';
  if (lwPlaetzeFrei(s)) return 'noch Plätze frei';
  if (!s.booked) return sonst;
  return s.typ === 'input' && s.geschlossen && !slotVorbei(s) ? 'voll' : 'vergeben';
}

function lwChip(s) {
  const color = s.subjectColor || '#94a3b8';
  const typLabel = lwArtLang(s);
  const subjLetter = (s.subjectName || '?').trim().charAt(0).toUpperCase();
  // Gebucht: Thema statt "gebucht" zeigen (kein Personenbezug, nur der Inhalt) - fällt auf
  // "gebucht" zurück, falls (theoretisch) kein Thema gesetzt ist.
  const freiThema = lwThemaOhneFrei(s.slotThema);
  const stand = lwStandText(s, 'nicht mehr buchbar');
  const metaText = s.booked ? (s.thema ? escHtml(s.thema) + ' · ' : '') + `<span class="lw-frei">${stand}</span>`
                           : (freiThema ? escHtml(freiThema) + ' · ' : '') + `<span class="lw-frei">${stand}</span>`;
  const titleParts = [s.subjectName, typLabel, s.uhrzeit, s.ort, s.booked ? (s.thema ? s.thema + ' · ' : '') + stand : (lwBuchbar(s) ? 'frei buchbar' : 'nicht mehr buchbar')];
  return `<div class="lw-chip ${lwFreiKlasse(s)}" style="border-left-color:${color};"
    title="${escHtml(titleParts.filter(Boolean).join(' · '))}">
    <div class="lw-chip-time">${lwBadge(s.typ, subjLetter, color)}<span style="color:${fachSchrift(color)};">${lwIcon(s.typ)}</span>${lwTimeRange(s.uhrzeit, s.dauer)}${lwTypText(s.typ, s.gruppenarbeit, s.bezeichnung)}</div>
    <div class="lw-chip-meta">${metaText}</div>
  </div>`;
}

async function loadLoginWeek() {
  const body = document.getElementById('login-week-body');
  if (!body) return;

  const tcUrl = (TASKCARDS_EMBED_URL || '').trim();
  if (tcUrl) {
    const panel = document.getElementById('login-taskcards');
    const frame = document.getElementById('login-taskcards-frame');
    const link  = document.getElementById('login-taskcards-link');
    if (frame) frame.src = tcUrl;
    // Direktlink als Ausweg, falls Taskcards das Einbetten per X-Frame-Options/CSP
    // blockiert - dann bleibt der Rahmen leer, der Link funktioniert aber weiterhin.
    if (link) link.href = tcUrl;
    if (panel) panel.style.display = '';
  }

  let data;
  try {
    const r = await fetch('/api/public/week');
    if (!r.ok) throw new Error('http ' + r.status);
    data = await r.json();
  } catch {
    body.innerHTML = '<div class="lw-empty">Wochenübersicht gerade nicht verfügbar.</div>';
    return;
  }

  const monday = lwMonday();
  const dayDates = LW_DAY_NAMES.map((_, i) => {
    const d = new Date(monday); d.setDate(monday.getDate() + i); return d;
  });
  const rangeEl = document.getElementById('login-week-range');
  if (rangeEl) {
    const fmt = d => `${String(d.getDate()).padStart(2,'0')}.${String(d.getMonth()+1).padStart(2,'0')}.`;
    rangeEl.textContent = `${data.klasse ? 'Tandem ' + data.klasse + ' · ' : ''}${fmt(dayDates[0])}–${fmt(dayDates[4])}`;
  }

  const slots = data.slots || [];
  const deadlines = data.deadlines || [];

  // Termine in [Block][Wochentag] einsortieren; Reste sammeln.
  const cells = LW_BLOCKS.map(() => LW_DAY_NAMES.map(() => []));
  const extras = [];
  slots.forEach(s => {
    const dayIdx = dayDates.findIndex(d => lwDateStr(d) === s.datum);
    const start = lwMin(s.uhrzeit);
    const blockIdx = start === null ? -1 : LW_BLOCKS.findIndex(b => start >= lwMin(b.von) && start < lwMin(b.bis));
    if (dayIdx === -1 || blockIdx === -1) extras.push(s);
    else cells[blockIdx][dayIdx].push(s);
  });
  cells.forEach(row => row.forEach(list => list.sort((a, b) => (lwMin(a.uhrzeit) ?? 0) - (lwMin(b.uhrzeit) ?? 0))));

  const headRow = '<div></div>' + LW_DAY_NAMES.map((name, i) =>
    `<div class="lw-dayhead">${name}
      <span>${String(dayDates[i].getDate()).padStart(2,'0')}.${String(dayDates[i].getMonth()+1).padStart(2,'0')}.</span>
    </div>`
  ).join('');

  const blockRows = LW_BLOCKS.map((b, bi) => {
    const { trenner, zebra } = lwZeilenStil(bi);
    const head = `${trenner}<div class="lw-blockhead${zebra}">${b.label}<span>${b.von}–${b.bis}</span></div>`;
    const cellsHtml = LW_DAY_NAMES.map((_, di) =>
      `<div class="lw-cell${zebra}">${lwZelleHtml(cells[bi][di])}</div>`
    ).join('');
    return head + cellsHtml;
  }).join('');

  const extrasHtml = (extras.length || deadlines.length) ? `<div class="lw-extra">
    <div class="lw-extra-title">Weitere Termine</div>
    ${extras.map(s => {
      const color = s.subjectColor || '#94a3b8';
      const subjLetter = (s.subjectName || '?').trim().charAt(0).toUpperCase();
      return `<div class="lw-chip" style="margin-bottom:3px;border-left-color:${color};">
        <div class="lw-chip-time">${lwBadge(s.typ, subjLetter, color)}<span style="color:${fachSchrift(color)};">${lwIcon(s.typ)}</span>${lwFmtDay(s.datum)}${s.uhrzeit ? ' · ' + lwTimeRange(s.uhrzeit, s.dauer) : ''}${lwTypText(s.typ, s.gruppenarbeit, s.bezeichnung)}</div>
        <div class="lw-chip-meta">${s.booked ? (s.thema ? escHtml(s.thema) : 'gebucht')
          : (s.slotThema ? escHtml(s.slotThema) + ' · frei' : 'frei')}</div>
      </div>`;
    }).join('')}
    ${deadlines.map(d => `<div class="lw-chip" style="margin-bottom:3px;">
      <div class="lw-chip-time">${lwFmtDay(d.datum)} <span class="lw-chip-type">Termin</span></div>
      <div class="lw-chip-meta">${escHtml(d.titel || '')}</div>
    </div>`).join('')}
  </div>` : '';

  const emptyHint = (!slots.length && !deadlines.length)
    ? '<div class="lw-empty" style="margin-top:10px;">Diese Woche sind keine Termine eingetragen.</div>' : '';

  body.innerHTML = `<div class="lw-grid-wrap"><div class="lw-grid">${headRow}${blockRows}</div></div>
    <div class="lw-legend">Buchstabe/Farbe = Fach · Kacheln wie „3 × 15 Min“ fassen aufeinanderfolgende Termine zusammen</div>
    ${extrasHtml}${emptyHint}`;
  // Erst jetzt steht im Dokument, wie viele Serien es gibt - danach kennt der Schalter
  // "alle aufklappen" seine Anzahl.
  lwSerienKnoepfe();
}

// ── "Meine Woche" (Startseite) ───────────────────────────────────────────────
// Eigene Termine + noch freie Angebote der laufenden Woche im selben Blockraster
// wie die Login-Übersicht. Quelle ist /api/calendar (klassenweit, mit Markierung
// der eigenen Rolle) - kein eigener Endpunkt nötig.
// "frei (Vorrang: Bausteinvergabe)" neben dem Status "frei" liest sich wie ein
// Stotterer. Das fuehrende "frei" faellt deshalb weg, der Rest bleibt stehen -- er
// ist der eigentliche Hinweis. Bleibt nichts uebrig, sagt der Status allein genug.
function lwThemaOhneFrei(text) {
  let t = String(text || '').trim();
  const ohne = t.replace(/^frei\b[\s:.,·-]*/i, '').trim();
  if (ohne === t) return t;
  const geklammert = ohne.match(/^\((.*)\)$/);
  return (geklammert ? geklammert[1] : ohne).trim();
}

// Der Ort steht nur da, wenn er vom Standardort des Fachs abweicht: "Deutsch-Fachbuero"
// an einem Deutsch-Termin sagt nichts, was das farbige D nicht schon sagt -- "Turin (EF)"
// dagegen schon.
function lwOrtAbweichend(s) {
  const ort = String(s.ort || '').trim();
  if (!ort) return '';
  const standard = String((subjectById(s.subjectId) || {}).defaultOrt || '').trim();
  return ort.toLowerCase() === standard.toLowerCase() ? '' : ort;
}

function mwState(s) {
  // Faellt aus (Lernbegleitung krank, 2026-11-19) - zuerst: auch der eigene Termin findet nicht statt.
  if (s.ausfall) return 'ausfall';
  if (s.mineAsPresenter || (s.mineAsListener && s.myInvitationStatus === 'angenommen')) return 'mine';
  if (s.mineAsListener && s.myInvitationStatus === 'eingeladen') return 'invited';
  // Eigene offene Anfrage: der Termin ist weder "frei" noch fremd "belegt".
  if (s.mineAsListener && s.myInvitationStatus === 'angefragt') return 'requested';
  // Fuer weitere Anmeldungen geschlossen: der Termin bleibt sichtbar (er findet ja
  // statt), aber es gibt nichts mehr zu buchen. Steht vor dem Terminkonflikt, weil
  // "hier kommt niemand mehr rein" die genauere Auskunft ist.
  if (s.geschlossen) return 'zu';
  // _conflict wird in loadMyWeek() gesetzt: der Termin ueberschneidet sich mit einer
  // eigenen Buchung und ist deshalb fuer mich nicht belegbar (Server: 409).
  if (s._conflict) return 'conflict';
  if (!s.booked) return 'free';
  return 'taken';
}

function mwChip(s) {
  const state = mwState(s);
  const subj = subjectById(s.subjectId);
  const color = subj.color || '#94a3b8';
  const typLabel = lwArtLang(s);
  const subjLetter = (subj.name || '?').trim().charAt(0).toUpperCase();
  const label = {
    mine:     '✓ von dir gebucht',
    invited:  '✉ Einladung offen',
    requested:'⏳ Anfrage läuft',
    free:     slotVorbei(s) ? 'vorbei' : 'frei',
    taken:    lwStandText(s, 'vergeben'),
    zu:       '🔒 keine Anmeldung mehr',
    conflict: '✕ Terminkonflikt',
    ausfall:  '🤒 fällt aus',
  }[state];
  // Komplett ausgegraut wird NUR der Terminkonflikt - dort ist wirklich nichts zu
  // holen. Fremd belegte Termine behalten Fach-Badge und -Symbol in Fachfarbe:
  // man kann sich ueber die Lernbegleitung noch dazubuchen.
  const neutral = state === 'conflict' || state === 'ausfall';
  // Fach nur als Buchstaben-Badge, Talk/Fachbüro nur als Piktogramm - kein Fliesstext.
  // Damit dadurch nichts verloren geht, tragen die Kacheln die volle Information
  // in title (Maus) UND aria-label (Screenreader).
  // Das Thema steht auch an einem noch FREIEN Fachbüro: die Lernbegleitung schreibt es
  // beim Anlegen aus, und ohne Titel kann niemand einschaetzen, ob sich das Angebot fuer
  // ihn lohnt. Ist gebucht, gilt das Thema der Buchung, sonst das ausgeschriebene.
  // Am freien Termin steht das ausgeschriebene Thema, am gebuchten das der Buchung.
  // Beim freien faellt ein fuehrendes "frei" weg (der Status sagt es schon).
  const themaRoh = (s.booked ? s.thema : s.slotThema) || '';
  const themaText = s.booked ? themaRoh : lwThemaOhneFrei(themaRoh);
  // Am gebuchten Talk: wer ihn haelt (2026-11-18) - wie in der Leiste nach dem Antippen.
  const vortragende = s.typ === 'talk' && s.booked
    ? [s.mineAsPresenter ? 'Du' : s.presenterUsername,
       ...(s.coPresenters || []).map(c => (me && c.userId === me.userId) ? 'Du' : c.username)]
      .filter(Boolean).join(' & ') : '';
  const full = [subj.name, typLabel, s.uhrzeit, s.ort,
    s.teacherUsername ? 'Lernbegleitung: ' + formatTeacherShort(s.teacherUsername) : '',
    themaText ? 'Thema: ' + themaText : '', vortragende ? 'Vortrag: ' + vortragende : '', label]
    .filter(Boolean).join(' · ');
  const desc = `title="${escHtml(full)}" aria-label="${escHtml(full)}"`;
  const badge = lwBadge(s.typ, subjLetter, neutral ? 'var(--md-outline-variant)' : color);
  const icon = `<span style="color:${neutral ? 'var(--md-on-surface-variant)' : fachSchrift(color)};">${lwIcon(s.typ)}</span>`;

  // Thema steht hinter dem Status in derselben Zeile - zusammen mit der Lernbegleitung
  // ist das alles, was man braucht, um sich fuer ein Angebot zu entscheiden.
  const thema = themaText ? ` · „${escHtml(themaText)}“` : '';
  const meta = [
    escHtml(lwOrtAbweichend(s)),
    s.teacherUsername ? escHtml(formatTeacherShort(s.teacherUsername)) : '',
  ].filter(Boolean).join(' · ');

  const chipStyle = (neutral || (state === 'taken' && !lwPlaetzeFrei(s)) || state === 'zu') ? '' : ` style="border-left-color:${color};color:${fachSchrift(color)};--fach:${color};"`;
  // Gruen/grau nur fuer "frei" und "fremd vergeben" - eigene, eingeladene und
  // angefragte Termine haben ihre eigene Kennzeichnung, der Konflikt ist ohnehin grau.
  // Ein fremd gebuchtes Fachbuero, bei dem man mitmachen kann, ist gruen.
  const freiKlasse = (state === 'free' || state === 'taken') ? ' ' + lwFreiKlasse(s)
    : ['zu', 'conflict', 'ausfall'].includes(state) ? ' ist-vergeben' + (state === 'ausfall' ? ' ist-ausfall' : '') : '';
  const attr = `${desc}
    data-mw="${s.id}" role="button" tabindex="0" onclick="mwSelect(${s.id})"
    onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();mwSelect(${s.id});}"`;
  const status = `<span class="mw-chip-status${state === 'free' || state === 'taken' ? ' lw-frei' : ''}" style="color:${state === 'mine' ? color : ''};">${label}</span>`;
  // Angebote, die nicht die eigenen sind, stehen seit 2026-12-03 kompakt da (Nutzerwunsch): Zeit und
  // Stand in einer Zeile, ein Thema darunter - Ort und Lernbegleitung nach dem Antippen (und im
  // Tooltip). So fallen die eigenen Termine auf.
  const leise = !mwEigen(s);
  const zeitStil = `color:${neutral ? 'var(--md-on-surface-variant)' : 'var(--md-on-surface)'};`;
  const zeitInhalt = `${badge}${icon}${lwTimeRange(s.uhrzeit, s.dauer)}${lwTypText(s.typ, s.gruppenarbeit, s.bezeichnung)}`;
  // Kompakt: der Stand steht neben der Zeit, wenn er passt, sonst darunter (ohne Trennpunkt, s. CSS).
  const zeit = leise
    ? `<div class="mw-leise-kopf"><div class="lw-chip-time" style="${zeitStil}"><span class="mw-leise-zeit">${zeitInhalt}</span><span class="mw-leise-stand">${status}</span></div></div>`
    : `<div class="lw-chip-time" style="${zeitStil}">${zeitInhalt}</div>`;
  if (leise) return `<div class="lw-chip mw-leise mw-${state}${freiKlasse}"${chipStyle} ${attr}>
    ${zeit}
    ${themaText ? `<div class="lw-chip-meta mw-leise-thema">„${escHtml(themaText)}“</div>` : ''}
  </div>`;
  return `<div class="lw-chip mw-${state}${freiKlasse}"${chipStyle} ${attr}>
    ${zeit}
    <div class="lw-chip-meta">${status}${thema}</div>
    ${meta ? `<div class="lw-chip-meta lw-chip-sub">${meta}</div>` : ''}
  </div>`;
}

// ── Terminserien zusammenfassen ───────────────────────────────────────────────
// Eine Lernbegleitung schreibt ihr Fachbuero oft als Kette von Viertelstunden aus.
// Untereinander sind das acht fast gleiche Kacheln, die den Blick auf alles andere
// verstellen. Aufeinanderfolgende Termine mit gleichem Fach, gleicher Art, gleicher
// Lernbegleitung und gleichem Thema werden deshalb zu EINER Kachel.
//
// Nie gebuendelt werden eigene, eingeladene, angefragte und kollidierende Termine:
// nach denen sucht man, die muessen ohne Klick sichtbar bleiben.
// Zwischen zwei Terminen derselben Reihe liegt oft eine kurze Pause (08:45-09:05,
// dann 09:10-09:30). Bis zu dieser Luecke gehoeren sie noch zusammen; die Kopfkachel
// nennt Zeitraum UND Anzahl, verspricht also keinen durchgehenden Betrieb.
// Groesser darf die Toleranz nicht werden: die Pause zwischen den Bloecken betraegt
// 30 Minuten, die soll keine Serie ueberspannen.
const LW_SERIE_LUECKE = 20;

// art (optional, 2026-12-03): Termine verschiedener Art bilden getrennte Reihen - die Admin-Woche
// trennt so freie von gebuchten. Wechselt die Art, beginnt eine neue Reihe (nichts wird uebersprungen).
function lwSerien(liste, buendelbar, art) {
  const schluessel = (s) => [
    s.subjectId ?? s.subjectName ?? '', s.typ, s.gruppenarbeit ? 'gruppe' : '', s.bezeichnung || '', s.teacherUsername || '', s.ort || '',
    ((s.booked ? s.thema : s.slotThema) || '').trim().toLowerCase(),
  ].join('|');
  const gruppen = [];
  // Je Schluessel die zuletzt offene Kette merken - NICHT nur den direkten Vorgaenger
  // in der Liste: die ist nach Uhrzeit sortiert, ein Termin eines anderen Fachs steht
  // also oft mitten zwischen zwei Viertelstunden derselben Reihe.
  const ketten = new Map();
  (liste || []).forEach(s => {
    const darfBuendeln = buendelbar(s);
    const start = lwMin(s.uhrzeit);
    const ende = start === null ? null : start + (parseInt(s.dauer, 10) || 45);
    const k = schluessel(s);
    const a = art ? art(s) : '';
    if (!darfBuendeln || start === null) {
      gruppen.push({ slots: [s], start });
      ketten.delete(k);          // eigener Termin mittendrin bricht die Reihe auf
      return;
    }
    const offen = ketten.get(k);
    // Anschliessend oder mit kurzer Pause. Ein Termin derselben Reihe, der NICHT
    // gebuendelt werden darf (fremde Buchung in der Admin-Sicht, eigener Termin in
    // der Schueler:innen-Sicht), hat die Kette vorher schon aufgebrochen - die Luecke
    // kann also nicht ueber etwas hinweggehen, das daneben einzeln steht.
    if (offen && offen.art === a && start >= offen.ende && start - offen.ende <= LW_SERIE_LUECKE) {
      offen.slots.push(s);
      offen.ende = ende;
      return;
    }
    const neu = { key: k, art: a, slots: [s], start, ende };
    gruppen.push(neu);
    ketten.set(k, neu);
  });
  gruppen.sort((a, b) => (a.start ?? 0) - (b.start ?? 0));
  return gruppen;
}

function lwFmtMin(min) {
  if (min === null || min === undefined) return '';
  return `${String(Math.floor(min / 60) % 24).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
}

function lwSerieChip(g, opt) {
  const kindChip = opt.kind;
  const s = g.slots[0];
  const subj = opt.subj ? opt.subj(s) : subjectById(s.subjectId);
  const color = subj.color || '#94a3b8';
  const subjLetter = (subj.name || '?').trim().charAt(0).toUpperCase();
  const typLabel = lwArtLang(s);
  // "frei" heisst hier schlicht: noch nicht gebucht. Termine, die fuer die
  // anschauende Person aus anderen Gruenden nicht in Frage kommen (Konflikt,
  // eigene Anfrage laeuft), werden gar nicht erst gebuendelt.
  const frei = g.slots.filter(lwBuchbar).length;
  const plaetze = g.slots.filter(lwPlaetzeFrei).length;
  const dauer = parseInt(s.dauer, 10) || 45;
  const zeit = `${lwFmtMin(g.start)}–${lwFmtMin(g.ende)}`;
  const themaText = lwThemaOhneFrei((s.booked ? s.thema : s.slotThema) || '');
  const thema = themaText ? ` · „${escHtml(themaText)}“` : '';
  const gleichLang = g.slots.every(x => (parseInt(x.dauer, 10) || 45) === dauer);
  const anzahl = gleichLang ? `${g.slots.length} × ${dauer} Min` : `${g.slots.length} Termine`;
  // Schueler:innen-Woche: eine geschlossene Reihe (z.B. Check-Out-Termine, 2026-12-03) sagt es wie ihre Kacheln.
  const stand = frei ? `${frei} frei` : plaetze ? 'noch Plätze frei'
    : opt.leise && g.slots.every(x => x.geschlossen) ? '🔒 keine Anmeldung mehr'
    : (g.slots.some(x => x.booked) ? 'alle vergeben' : 'nicht mehr buchbar');
  const meta = [escHtml(opt.ort ? opt.ort(s) : lwOrtAbweichend(s)),
    escHtml(opt.lehrkraft ? opt.lehrkraft(s) : s.teacherUsername ? formatTeacherShort(s.teacherUsername) : '')].filter(Boolean).join(' · ');
  const full = [subj.name, typLabel, zeit, anzahl, stand, s.ort,
    s.teacherUsername ? 'Lernbegleitung: ' + formatTeacherShort(s.teacherUsername) : '',
    themaText ? 'Thema: ' + themaText : '', 'antippen zeigt die einzelnen Termine']
    .filter(Boolean).join(' · ');
  const desc = `title="${escHtml(full)}" aria-label="${escHtml(full)}"`;
  const kopfZeit = `${lwBadge(s.typ, subjLetter, color)}<span style="color:${fachSchrift(color)};">${lwIcon(s.typ)}</span>${zeit}${lwTypText(s.typ, s.gruppenarbeit, s.bezeichnung)}`;
  // Kompakt (Schueler:innen-Woche, 2026-12-03): der Stand neben der Zeit, wenn er passt (sonst darunter,
  // ohne Trennpunkt - s. .mw-leise-kopf), ein Thema darunter.
  const inhalt = opt.leise
    ? `<div class="mw-leise-kopf"><div class="lw-chip-time" style="color:var(--md-on-surface);"><span class="mw-leise-zeit">${kopfZeit}</span><span class="mw-leise-stand"><span class="mw-chip-status lw-frei">${stand}</span><span class="mw-serie-pfeil">▸</span></span></div></div>
      ${themaText ? `<div class="lw-chip-meta mw-leise-thema">„${escHtml(themaText)}“</div>` : ''}`
    : `<div class="lw-chip-time" style="color:var(--md-on-surface);">${kopfZeit}</div>
      <div class="lw-chip-meta"><span class="mw-chip-status">${anzahl} · <span class="lw-frei">${stand}</span></span>${thema}<span class="mw-serie-pfeil">▸</span></div>
      ${meta ? `<div class="lw-chip-meta lw-chip-sub">${meta}</div>` : ''}`;
  return `<div class="mw-serie">
    <div class="lw-chip mw-serie-kopf${opt.leise ? ' mw-leise' : ''} ${frei || plaetze ? 'ist-frei' : 'ist-vergeben'}" style="border-left-color:${color};color:${fachSchrift(color)};--fach:${color};" ${desc}
      role="button" tabindex="0" aria-expanded="false" onclick="mwSerieToggle(this)"
      onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();mwSerieToggle(this);}">
      ${inhalt}
    </div>
    <div class="mw-serie-kinder" hidden>${g.slots.map(kindChip).join('')}</div>
  </div>`;
}

// Schueler:innen-Woche: alles buendelbar ausser dem, wonach man sucht - seit 2026-12-03 auch
// Geschlossenes (z.B. vier Check-Out-Termine hintereinander). Angebote, die nicht gehen
// (Ueberschneidung mit einem eigenen Termin oder einer Veranstaltung), stehen seit 2026-12-03 als
// EINE Zeile am Ende der Zelle - antippen klappt sie auf, sehen kann man sie also weiter.
function mwZelleHtml(liste) {
  const buendelbar = (s) => ['free', 'taken', 'zu'].includes(mwState(s));
  const nicht = (liste || []).filter(s => mwState(s) === 'conflict');
  return lwSerien((liste || []).filter(s => mwState(s) !== 'conflict'), buendelbar)
    .map(g => g.slots.length > 1 ? lwSerieChip(g, { kind: mwChip, leise: true }) : mwChip(g.slots[0])).join('')
    + (nicht.length ? mwNichtMoeglich(nicht) : '');
}
function mwNichtMoeglich(liste) {
  // Ein gemeinsamer Grund steht dabei (Veranstaltung oder eigener Termin), sonst keiner.
  const gruende = [...new Set(liste.map(s => (s._conflict && s._conflict.veranstaltung)
    ? '📌 ' + s._conflict.veranstaltung.titel : 'überschneidet sich mit deinem Termin'))];
  const n = liste.length;
  const text = `✕ ${n} ${n === 1 ? 'Angebot' : 'Angebote'} nicht möglich${gruende.length === 1 ? ' · ' + gruende[0] : ''}`;
  return `<div class="mw-nm">
    <div class="mw-nm-kopf" role="button" tabindex="0" aria-expanded="false" onclick="mwSerieToggle(this)"
      onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();mwSerieToggle(this);}">${escHtml(text)}<span class="mw-serie-pfeil">▸</span></div>
    <div class="mw-nm-kinder" hidden>${liste.map(mwChip).join('')}</div>
  </div>`;
}

// Admin-Woche: freie Termine stapeln (Kopfkachel, antippen klappt auf). Gebuchte Reihen - gleiche
// Lernbegleitung, gleiches Thema, gleicher Raum, direkt hintereinander, z.B. Check-Out-Termine mit je
// einer Person - stehen seit 2026-12-03 als EINE Karte mit einer Zeile je Termin (awReiheHtml): wer
// dabei ist, bleibt ohne Klick sichtbar, das ist das Tagesgeschaeft. Frei und gebucht bilden
// getrennte Reihen. Der Ort steht nur, wenn er vom Raum des Fachs abweicht (wie bei awChip).
function awZelleHtml(liste) {
  return lwSerien(liste, (s) => !s.ausfall, (s) => s.booked ? 'gebucht' : 'frei')
    .map(g => g.slots.length < 2 ? awChip(g.slots[0])
      : g.slots[0].booked ? awReiheHtml(g)
      : lwSerieChip(g, { kind: awChip, lehrkraft: awLehrkraft })).join('');
}
// Wer einen Termin anbietet, aus Sicht der Lernbegleitung: "von dir" oder das Kuerzel.
function awLehrkraft(s) {
  if (!s.teacherUsername) return '';
  return me && s.teacherUsername === me.username ? 'von dir' : formatTeacherShort(s.teacherUsername);
}
// Gebuchte Reihe (2026-12-03, Nutzerwunsch): Kopf wie eine Kachel (Zeitraum, Stand, Thema, Ort/Kuerzel),
// darunter je Termin eine Zeile "09:30  pina" - antippbar wie eine Kachel (data-aw, awSelect).
function awReiheHtml(g) {
  const s = g.slots[0];
  const subj = subjectById(s.subjectId);
  const color = subj.color || '#94a3b8';
  const isMine = !!(s.teacherUsername && me && s.teacherUsername === me.username);
  const plaetze = g.slots.some(lwPlaetzeFrei);
  // Farbe wie bei awChip: fremd und voll = grau; eigene, mit Platz oder Gruppenarbeit in Fachfarbe.
  const neutral = !isMine && !plaetze && !s.gruppenarbeit;
  const chipStyle = neutral ? '' : ` style="border-left-color:${color};color:${fachSchrift(color)};--fach:${color};"`;
  const subjLetter = (subj.name || '?').trim().charAt(0).toUpperCase();
  const badge = lwBadge(s.typ, subjLetter, neutral ? 'var(--md-outline-variant)' : color);
  const icon = `<span style="color:${neutral ? 'var(--md-on-surface-variant)' : fachSchrift(color)};">${lwIcon(s.typ)}</span>`;
  const zeit = `${lwFmtMin(g.start)}–${lwFmtMin(g.ende)}`;
  const themaText = s.thema || '';
  const status = [
    isMine ? `<span class="mw-chip-status" style="color:${fachSchrift(color)};">von dir</span>` : '',
    plaetze ? '<span class="mw-chip-status lw-frei">noch Plätze frei</span>' : '',
    themaText ? `„${escHtml(themaText)}“` : '',
  ].filter(Boolean).join(' · ');
  const meta = [escHtml(lwOrtAbweichend(s)),
    s.teacherUsername && !isMine ? escHtml(formatTeacherShort(s.teacherUsername)) : ''].filter(Boolean).join(' · ');
  const tip = escHtml([subj.name, lwArtLang(s), zeit, `${g.slots.length} Termine`, s.ort,
    s.teacherUsername ? 'Lernbegleitung: ' + formatTeacherShort(s.teacherUsername) : '',
    themaText ? 'Thema: ' + themaText : ''].filter(Boolean).join(' · '));
  const zeilen = g.slots.map(x => {
    const leute = awLeute(x);
    const zTip = escHtml([lwTimeRange(x.uhrzeit, x.dauer), ...leute.map(p => `${p.name}: ${p.titel}`),
      lwPlaetzeFrei(x) ? 'noch Plätze frei' : ''].filter(Boolean).join(' · '));
    return `<div class="aw-reihe-zeile" data-aw="${x.id}" role="button" tabindex="0" title="${zTip}" aria-label="${zTip}"
      onclick="awSelect(${x.id})" onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();awSelect(${x.id});}"><span class="aw-reihe-zeit">${escHtml(x.uhrzeit || '')}</span><span class="aw-reihe-leute">${awPersonenHtml(leute) || '–'}</span></div>`;
  }).join('');
  return `<div class="lw-chip aw-reihe mw-${isMine ? 'mine' : 'taken'} ${plaetze ? 'ist-frei' : 'ist-vergeben'}"${chipStyle} role="group" title="${tip}" aria-label="${tip}">
    <div class="lw-chip-time" style="color:var(--md-on-surface);">${badge}${icon}${zeit}${lwTypText(s.typ, s.gruppenarbeit, s.bezeichnung)}</div>
    ${status ? `<div class="lw-chip-meta">${status}</div>` : ''}
    ${meta ? `<div class="lw-chip-meta lw-chip-sub">${meta}</div>` : ''}
    <div class="aw-reihe-zeilen">${zeilen}</div>
  </div>`;
}

// Loginseite: dort gibt es keine persoenliche Sicht, also darf alles gestapelt werden.
function lwZelleHtml(liste) {
  return lwSerien(liste, () => true)
    .map(g => g.slots.length > 1
      ? lwSerieChip(g, { kind: lwChip, ort: (s) => s.ort || '',
                         subj: (s) => ({ name: s.subjectName || '', color: s.subjectColor || '#94a3b8' }) })
      : lwChip(g.slots[0])).join('');
}

// Je Raster ein Schalter: [Wurzel-Element, Knopf]. Nach jedem Auf-/Zuklappen
// werden alle vorhandenen Schalter nachgezogen, egal aus welchem Raster der Klick kam.
const LW_SERIEN_RASTER = [
  ['home-myweek', 'mw-serien-knopf'],
  ['cal-adminweek', 'aw-serien-knopf'],
  ['login-week-body', 'lw-serien-knopf'],
];

function mwSerieToggle(kopf) {
  const kinder = kopf.nextElementSibling;
  if (!kinder) return;
  const warOffen = !kinder.hidden;
  kinder.hidden = warOffen;
  kopf.setAttribute('aria-expanded', String(!warOffen));
  const pfeil = kopf.querySelector('.mw-serie-pfeil');
  if (pfeil) pfeil.textContent = warOffen ? '▸' : '▾';
  lwSerienKnoepfe();
}

// Ein Schalter fuer alles: wer lieber jeden Termin einzeln sieht, klappt einmal auf
// und hat die Ansicht von frueher.
function mwSerienAlle(wurzelId, aufklappen) {
  document.querySelectorAll(`#${wurzelId} .mw-serie`).forEach(serie => {
    const kopf = serie.querySelector('.mw-serie-kopf');
    const kinder = serie.querySelector('.mw-serie-kinder');
    if (!kopf || !kinder) return;
    kinder.hidden = !aufklappen;
    kopf.setAttribute('aria-expanded', String(!!aufklappen));
    const pfeil = kopf.querySelector('.mw-serie-pfeil');
    if (pfeil) pfeil.textContent = aufklappen ? '▾' : '▸';
  });
  lwSerienKnoepfe();
}

function lwSerienKnoepfe() {
  LW_SERIEN_RASTER.forEach(([wurzelId, knopfId]) => {
    const knopf = document.getElementById(knopfId);
    if (!knopf) return;
    const kinder = [...document.querySelectorAll(`#${wurzelId} .mw-serie-kinder`)];
    if (!kinder.length) { knopf.style.display = 'none'; return; }
    knopf.style.display = '';
    const nochZu = kinder.some(k => k.hidden);
    knopf.textContent = nochZu ? `▾ Alle ${kinder.length} Serien aufklappen` : '▸ Serien zuklappen';
    knopf.onclick = () => mwSerienAlle(wurzelId, nochZu);
  });
}
