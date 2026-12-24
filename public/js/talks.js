// Talks und Fachbüro - Grundlagen: Flammen/Emojis, Halbjahr-Gruppierung, Fachbüro-Teilnahmen,
// Auswahl der Vortragenden/Zuhörenden, Grenzen je Talk, andere Formate (z.B. Checkout).

// ── Mathe-Talks ───────────────────────────────────────────────────────────
// Muss mit TALKING_QUALITY_EMOJIS in server.js übereinstimmen.
const TALKING_QUALITY_EMOJIS = ['🤩','🌟','👍','🙂','🤔','💡','🎯','🔥'];

// Kurzform für die Anzeige der Lernbegleitung (z.B. gegenüber Schüler:innen bei Fachbüro-Terminen): erster+letzter
// Buchstabe groß, Rest klein - z.B. "herf" -> "HerF".
function formatTeacherShort(username) {
  const s = String(username || '').toLowerCase();
  if (s.length <= 1) return s.toUpperCase();
  return s[0].toUpperCase() + s.slice(1, -1) + s[s.length - 1].toUpperCase();
}
function fmtTalkingDatum(d) {
  return d ? new Date(d).toLocaleDateString('de-DE', { day:'2-digit', month:'2-digit', year:'numeric' }) : '–';
}
// Hoechstzahl Flammen je Person und Talk: Vortrag 4 (seit 2026-10-14, vorher 3), Zuhoeren 2 -
// dieselben Werte wie TALK_MAX_VORTRAG/TALK_MAX_ZUHOEREN in server.js.
const TALK_MAX_VORTRAG = 4;
const TALK_MAX_ZUHOEREN = 2;
// Hoechstzahl Flammen an einem Termin (2026-12-04): bei einem anderen Format, das nicht zaehlt, die
// dort eingestellte (flammenVortrag/-Zuhoeren, z.B. Checkout 2 und 0), sonst die des Talks -
// dieselbe Regel wie SLOT_MAX_FLAMMEN_SQL in server.js. s = Termin oder Eintrag mit seinen Feldern.
function talkMaxFlammen(s, vortrag) {
  const m = s && s.zaehlt === false ? (vortrag ? s.flammenVortrag : s.flammenZuhoeren) : null;
  return Number.isInteger(m) ? m : (vortrag ? TALK_MAX_VORTRAG : TALK_MAX_ZUHOEREN);
}
// Flammen als Reihe (blasse = nicht erreicht). Ohne erreichbare Flammen (Hoechstzahl 0) steht nur
// "✓"; mehr als erlaubt (vor einer gesenkten Grenze vergeben) werden alle gezeigt.
function talkingPokalStr(pokale, max) {
  const n = Math.max(max || 0, pokale || 0);
  if (!n) return '<span title="hat stattgefunden – ohne Flammen">✓</span>';
  return Array.from({ length: n }, (_, i) => `<span style="opacity:${i < pokale ? 1 : .18}">🔥</span>`).join('');
}
// Gruppiert präsentierte/angenommene Sessions je Halbjahr, sortiert nach Datum
// (1. präsentierte Session bzw. erste 2 angenommene Zuhör-Termine gelten als Pflicht).
function talkingGroupByHalbjahr(presenting, invitations) {
  // Zugesagt oder als "hat stattgefunden" bewertet (auch ohne Antwort) - wie talkZuhoerenZaehlt
  // auf dem Server, sonst fehlten hier Flammen, die "Meine Flammen" schon zaehlt.
  const accepted = (invitations || []).filter(i => i.status === 'angenommen' || i.attendedStatus === 'erledigt');
  const halbjahre = [...new Set([...(presenting || []).map(s => s.halbjahr), ...accepted.map(i => i.halbjahr)])].sort();
  return halbjahre.map(hj => ({
    halbjahr: hj,
    presenting: (presenting || []).filter(s => s.halbjahr === hj).sort((a, b) => new Date(a.datum) - new Date(b.datum)),
    listening: accepted.filter(i => i.halbjahr === hj).sort((a, b) => new Date(a.datum) - new Date(b.datum)),
  }));
}

// Tier-System wie bei den Lerntheken-Karten (grau/grün/blau/lila = t1-t4): grau = in Arbeit,
// Pflicht erfüllt = grün, +1 Bonus-Talk = Rare (blau), +2 Bonus-Talks = Epic (lila).
// Die Pflicht-Schwellen kommen seit 2026-09-04 aus den Fach-Einstellungen (subj), vorher fest 1/2.
// Kein sichtbares Badge/Banner mehr (fand der Nutzer hässlich) - nur noch farbiger Kartenrand
// (.tt-tier-N) + Tooltip (title-Attribut) als dezenter Hinweis.
// ── Fachbüro-Teilnahmen in den Halbjahr-Übersichten der Schüler:innen ─────────
// Kommen als eigenes Feld `fabue` aus /api/talking-sessions/mine (NICHT in presenting/
// invitations, die filtern hart typ='talk', weil Fachbüros keine Flammen und keine
// Pflicht-Vorgaben haben). Der Server liefert nur zurückliegende Termine.
// Ein Fachbüro-Slot trägt nicht immer ein Halbjahr - dann gilt wie serverseitig das Datum.
function fabueHalbjahr(f) {
  return (f.halbjahr && String(f.halbjahr).trim()) || halbjahrForDateClient(f.datum) || '';
}
function fabueStatusPill(status) {
  const [klasse, text] = status === 'erledigt' ? ['pill-green', '✓ teilgenommen']
    : status === 'nicht_erledigt' ? ['pill-red', '✗ unentschuldigt gefehlt']
    : ['pill-yellow', '⏳ noch offen'];
  return { klasse, text };
}
// Die Termine eines Halbjahres als Reihe kleiner Marken - keine Pflicht-/Zusatz-Felder
// wie bei den Talks, weil es fuer Fachbueros keine Vorgabe gibt, wie oft man hin muss.
function fabueBlockHtml(fabue, halbjahr, subject) {
  const dran = (fabue || []).filter(f => fabueHalbjahr(f) === halbjahr);
  if (!dran.length) return '';
  return `<div class="tsum-block-title">📘 Meine ${escHtml(subject.name)}-Fachbüros:</div>
    <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:4px;">${dran.map(f => {
      const p = fabueStatusPill(f.status);
      return `<span class="pill ${p.klasse}" style="font-size:11px;">${escHtml(fmtTalkingDatum(f.datum))}${f.thema ? ' · ' + escHtml(f.thema) : ''} · ${p.text}${f.pokale > 0 && f.status !== 'nicht_erledigt' ? ' 🔥' : ''}</span>`;
    }).join('')}</div>`;
}

function talkTier(presentDone, listenDone, subj, hj) {
  const pflichtP = subjPflichtP(subj, hj), pflichtZ = subjPflichtZ(subj, hj);
  if (!(presentDone >= pflichtP && listenDone >= pflichtZ)) return 1;
  const bonus = Math.max(0, presentDone - pflichtP) + Math.max(0, listenDone - pflichtZ);
  if (bonus >= 2) return 4;
  if (bonus >= 1) return 3;
  return 2;
}
const TALK_TIER_TEXT = { 1: '⏳ In Arbeit', 2: '✓ Pflicht erfüllt', 3: '⭐ Rare', 4: '💎 Epic' };

// Übersicht im Lerntheken-Picker – bewusst am Papier-Arbeitsblatt "Let's Talk Sessions"
// aus dem Englischunterricht orientiert (zwei Tabellen mit Schritte-Liste + Feldern
// pro Session, graues Feld = Pflicht, weißes Feld = Zusatz/Bonus) für Wiedererkennungswert.
function buildTalkingPickerSummaryHtml(data, subject) {
  subject = subject || subjectByKey('mathe');
  // Picker-Karte ist eine kompakte Übersicht - zeigt bewusst nur das aktuelle Halbjahr.
  // Alle Halbjahre stehen in "Mein Halbjahr" (den Talks-Reiter gibt es seit 2026-12-09 nicht mehr).
  const currentHj = currentHalbjahrGuess();
  const allGroups = talkingGroupByHalbjahr(data.presenting, data.invitations);
  const groups = [allGroups.find(g => g.halbjahr === currentHj) || { halbjahr: currentHj, presenting: [], listening: [] }];
  // Vorbei = vor heute: dann ist nichts mehr zu beantworten, und was noch nicht bewertet ist, wartet auf
  // die Lernbegleitung (bis 2026-12-23 stand dort „Verpasst?“).
  const vorbei = t => new Date(t.datum) < new Date(new Date().toDateString());
  const pendingCount = [...(data.invitations || []).filter(i => i.status === 'eingeladen'),
    ...(data.mitVortragOffen || [])].filter(t => !vorbei(t)).length;

  const presentCell = (s, grey) => {
    if (!s) return `<div class="tsum-cell ${grey ? 'grey' : 'white'}"><span class="tsum-empty">– frei –</span></div>`;
    const quality = s.presentedStatus === 'erledigt'
      ? `${talkingPokalStr(s.pokale || 0, talkMaxFlammen(s, true))}${s.qualityEmoji ? ' ' + s.qualityEmoji : ''}`
      : s.presentedStatus === 'nicht_erledigt' ? '✗ nicht gehalten' : vorbei(s) ? '⏳ wird noch bewertet' : '⏳ ausstehend';
    return `<div class="tsum-cell ${grey ? 'grey' : 'white'}">
      <div class="tsum-field-label">Topic:</div>
      <div class="tsum-field-value">${escHtml(s.thema)}</div>
      <div class="tsum-field-label">Quality:</div>
      <div class="tsum-field-value">${quality}</div>
    </div>`;
  };
  const listenCell = (i, grey) => {
    if (!i) return `<div class="tsum-cell ${grey ? 'grey' : 'white'}"><span class="tsum-empty">– frei –</span></div>`;
    const quality = i.attendedStatus === 'erledigt'
      ? `${talkingPokalStr(i.pokale || 0, talkMaxFlammen(i, false))}${i.qualityEmoji ? ' ' + i.qualityEmoji : ''}`
      : i.attendedStatus === 'nicht_erledigt' ? '✗ nicht teilgenommen' : !vorbei(i) ? '⏳ ausstehend'
      : i.status === 'eingeladen' ? 'nicht beantwortet' : '⏳ wird noch bewertet';
    return `<div class="tsum-cell ${grey ? 'grey' : 'white'}">
      <div class="tsum-field-label">Von:</div>
      <div class="tsum-field-value">${[i.presenter_username, ...(i.coPresenterNames || [])].filter(Boolean).map(escHtml).join(' & ') || 'gelöschtes Konto'}</div>
      <div class="tsum-field-label">Topic:</div>
      <div class="tsum-field-value">${escHtml(i.thema)}</div>
      <div class="tsum-field-label">Quality:</div>
      <div class="tsum-field-value">${quality}</div>
    </div>`;
  };

  // Spaltenzahl = Vorgaben des Fachs FÜR DIESES HALBJAHR (Pflicht grau + freiwillig weiß);
  // wer mehr gemacht hat als vorgesehen, bekommt trotzdem alle eigenen Termine angezeigt.
  const blocks = groups.map(g => {
    const pflichtP = subjPflichtP(subject, g.halbjahr), pflichtZ = subjPflichtZ(subject, g.halbjahr);
    const presentCols = Math.max(pflichtP + subjOptionalP(subject, g.halbjahr), g.presenting.length);
    const listenCols = Math.max(pflichtZ + subjOptionalZ(subject, g.halbjahr), g.listening.length);
    const presentRow = Array.from({ length: presentCols }, (_, idx) => presentCell(g.presenting[idx], idx < pflichtP)).join('');
    const listenRow = Array.from({ length: listenCols }, (_, idx) => listenCell(g.listening[idx], idx < pflichtZ)).join('');
    const pDone = g.presenting.filter(s => s.presentedStatus === 'erledigt').length;
    const aDone = g.listening.filter(i => i.attendedStatus === 'erledigt').length;
    const tier = talkTier(pDone, aDone, subject, g.halbjahr);
    return `
      <div class="tsum-hj-title" title="${TALK_TIER_TEXT[tier]}">Halbjahr ${escHtml(g.halbjahr)}</div>
      <div class="tsum-block-title">🎤 Meine ${escHtml(subject.name)}-Talks:</div>
      <div class="tsum-table">
        <div class="tsum-label"><ol><li>Thema wählen</li><li>Vorbereiten (Fachbegriffe!)</li><li>Präsentieren &amp; Fragen beantworten</li></ol></div>
        ${presentRow}
      </div>
      <div class="tsum-block-title">👂 ${escHtml(subject.name)}-Talks anderer:</div>
      <div class="tsum-table">
        <div class="tsum-label"><ol><li>Eingeladen werden</li><li>Aufmerksam zuhören</li><li>Fragen stellen</li></ol></div>
        ${listenRow}
      </div>
      ${fabueBlockHtml(data.fabue, g.halbjahr, subject)}`;
  }).join('');

  return `
    <div class="trophy-panel" style="margin-bottom:16px;">
      <div class="tsum-header" style="background:linear-gradient(135deg, ${subject.colorBg}, ${subject.color}33);">
        <div class="tsum-header-title" style="color:${subject.color};">
          <span style="display:inline-block;width:14px;height:14px;border-radius:50%;background:${subject.color};flex-shrink:0;"></span>
          ${escHtml(subject.name)}-Talks
        </div>
        <div class="tsum-header-legend"><span class="tsum-legend-swatch grey"></span> graues Feld: Pflicht<br><span class="tsum-legend-swatch white"></span> weißes Feld: Zusatz-Punkte</div>
      </div>
      ${pendingCount ? `<div style="margin-bottom:12px;">
        <span class="pill pill-yellow" style="font-size:12.5px;padding:5px 12px;font-weight:700;cursor:pointer;" onclick="showView('calendar')">
          📬 ${pendingCount} ausstehende Einladung${pendingCount > 1 ? 'en' : ''} – im Kalender beantworten
        </span>
      </div>` : ''}
      ${blocks}
      <button class="btn-sm" style="margin-top:12px;" onclick="showView('halbjahr')">→ Alle Halbjahre in „Mein Halbjahr“</button>
    </div>`;
}

// Klick auf einen der drei Fach-Talks-Tabs: merkt sich das Fach, zeigt die (gemeinsame)
// Talks-View, markiert nur den angeklickten Tab als aktiv (die anderen beiden Fach-Tabs nicht).
// Ein gemeinsamer Talks-Tab; das Fach wird INNERHALB der Ansicht umgeschaltet.
// Vorher gab es je Fach einen eigenen Tab - das waren drei Menüeinträge für ein
// Konzept, und jedes weitere Fach hätte einen vierten ergeben.
function showSubjectTalking(key) {
  // Schueler:innen haben keinen Talks-Reiter mehr (2026-12-09) - alte Wege fuehren zu "Mein Halbjahr".
  if (!me || me.role !== 'admin') { showView('halbjahr'); return; }
  activeSubject = key;
  showView('talking');
  const subj = subjectByKey(key);
  const headerText = document.getElementById('talking-header-text');
  if (headerText) headerText.textContent = subj.name + '-Talks';
  const header = document.getElementById('talking-header');
  if (header) header.style.background = `linear-gradient(135deg, ${subj.colorBg}, ${subj.color}33)`;
  renderSubjectSwitch();
}

// Fach-Umschalter im Kopf der Talks-Ansicht. aria-pressed macht für Screenreader
// hörbar, welches Fach gerade aktiv ist (Farbe allein reicht nicht).
function renderSubjectSwitch() {
  const el = document.getElementById('talking-subject-switch');
  if (!el) return;
  const list = angebotsFaecher();
  el.innerHTML = list.map(s => {
    const on = s.key === activeSubject;
    return `<button type="button" class="subject-btn${on ? ' active' : ''}" aria-pressed="${on}"
      style="${on ? `background:${s.color};border-color:${s.color};` : `color:${s.color};border-color:${s.color}66;`}"
      onclick="showSubjectTalking('${s.key}')">${escHtml(s.name)}</button>`;
  }).join('');
}

// Die Talks-Ansicht gibt es seit 2026-12-09 nur noch fuer Lernbegleitungen.
async function loadTalkingSessions() {
  if (!me || me.role !== 'admin') return;
  document.getElementById('talking-admin').style.display = 'block';
  await loadTalkingAdmin();
}

// ── Talk: wer traegt vor, wer hoert zu ─────────────────────────────────────────
// Grenzen je Talk aus den Fach-Einstellungen (Standard 1-2 Vortragende, 2-5 Zuhoerende) - oder
// die eigenen des Termins (slot), wenn er ein anderes Format ist (2026-12-03, wie talkGrenzen()
// in server.js). Die buchende Person zaehlt bei den Vortragenden mit.
function talkGrenzen(subj, slot) {
  const z = (v, d) => (v == null || isNaN(parseInt(v))) ? d : parseInt(v);
  const q = k => (slot && slot[k] != null) ? slot[k] : (subj && subj[k]);
  return { minV: z(q('minVortragende'), 1), maxV: z(q('maxVortragende'), 2),
           minZ: z(q('minZuhoerende'), 2), maxZ: z(q('maxZuhoerende'), 5) };
}
// Auswahl fuer "Talk anmelden" und "weitere einladen": oben, wer mit vortraegt (nur wenn das
// Fach mehr als eine vortragende Person erlaubt), darunter, wer zuhoert. Dieselbe Person nie in
// beiden Listen, und nie mehr Haken, als die Grenzen erlauben - das regelt talkAuswahlPruefen().
// schon = wer bei einer bestehenden Buchung schon dabei ist (nicht abgesagt), fuer die Grenzen.
// Suchfeld ueber Personenlisten (Nutzerwunsch 2026-11-04): blendet aus, wessen Name nicht passt.
// Wer schon einen Haken hat, bleibt sichtbar - so sieht man beim Suchen, wen man gewaehlt hat.
// Die Zeilen sind label[data-name] mit dem Namen in Kleinbuchstaben.
function personenFiltern(bereichId, text) {
  const t = String(text || '').trim().toLowerCase();
  let sichtbar = 0;
  document.querySelectorAll('#' + bereichId + ' label[data-name]').forEach(l => {
    const cb = l.querySelector('input');
    l.hidden = !!t && !l.dataset.name.includes(t) && !(cb && cb.checked);
    if (!l.hidden) sichtbar++;
  });
  const keiner = document.getElementById(bereichId + '-keiner');
  if (keiner) keiner.hidden = !t || sichtbar > 0;
  personenAlleStand(bereichId);
}
// "Alle auswählen" ueber einer Personenliste (Nutzerwunsch 2026-11-05: zu einem Fachbüro alle
// einladen). Hakt alle angezeigten Zeilen an bzw. ab - bei aktiver Suche also nur, wen man sieht.
// Markup: Kaestchen <bereichId>-alle und Text <bereichId>-alle-text; ohne sie tut das nichts.
function personenAlleWaehlen(bereichId, an) {
  document.querySelectorAll('#' + bereichId + ' label[data-name]').forEach(l => {
    const cb = l.querySelector('input');
    if (cb && !l.hidden) cb.checked = !!an;
  });
  personenAlleStand(bereichId);
}
// Stellt "Alle auswählen" passend zur Liste: an, wenn alle angezeigten gewaehlt sind, halb, wenn
// nur einige. Der Text nennt, wie viele es betrifft.
function personenAlleStand(bereichId) {
  const alle = document.getElementById(bereichId + '-alle');
  if (!alle) return;
  let n = 0, an = 0, versteckt = 0;
  document.querySelectorAll('#' + bereichId + ' label[data-name]').forEach(l => {
    const cb = l.querySelector('input');
    if (!cb) return;
    if (l.hidden) { versteckt++; return; }
    n++; if (cb.checked) an++;
  });
  alle.checked = n > 0 && an === n;
  alle.indeterminate = an > 0 && an < n;
  alle.disabled = n === 0;
  const text = document.getElementById(bereichId + '-alle-text');
  if (text) text.textContent = !n ? 'Alle auswählen' : `${versteckt ? 'Alle angezeigten' : 'Alle'} auswählen (${n})`;
}
function personenSucheHtml(bereichId) {
  return `<input class="form-input personen-suche" type="search" placeholder="🔍 Name suchen…" autocomplete="off"
      aria-label="Personen nach Namen filtern" aria-controls="${bereichId}" oninput="personenFiltern('${bereichId}', this.value)">
    <div id="${bereichId}-keiner" class="personen-keiner" hidden>Niemand gefunden.</div>`;
}
function personenName(c) { return escHtml(String(c.username || '').toLowerCase()); }
function talkAuswahlHtml(praefix, leute, g, schon) {
  const nachladen = !!schon;
  schon = schon || { mit: 0, zu: 0 };
  const mitPlaetze = Math.max(0, g.maxV - 1 - schon.mit);
  const zuPlaetze = Math.max(0, g.maxZ - schon.zu);
  const mitMin = Math.max(0, g.minV - 1);
  const zeile = (typ, c) => `<label data-name="${personenName(c)}" style="display:flex;align-items:center;gap:6px;padding:3px 0;">
      <input type="checkbox" value="${c.id}" class="${praefix}-${typ}-cb" onchange="talkAuswahlPruefen('${praefix}', ${mitPlaetze}, ${zuPlaetze})"><span>${escHtml(c.username)}</span></label>`;
  const leer = '<span style="color:var(--md-on-surface-variant);font-size:13px;">Keine Mitschüler:innen gefunden.</span>';
  const teil = (typ, frage, zusatz) => `
    <div class="form-group">
      <div class="form-label" id="${praefix}-${typ}-lbl">${frage} <span style="font-weight:500;">(${zusatz})</span></div>
      <div class="talk-auswahl" role="group" aria-labelledby="${praefix}-${typ}-lbl">${leute.map(c => zeile(typ, c)).join('') || leer}</div>
    </div>`;
  // Mit-Vortrag nur, wenn das Fach mehr als eine vortragende Person erlaubt und noch Platz ist.
  // Ist er freiwillig, steht zuerst nur "Ich möchte nicht alleine vortragen" da; die Liste
  // erscheint erst mit dem Haken (talkMitUmschalten). Verlangt das Fach zwei Vortragende oder
  // traegt schon jemand mit vor, gibt es nichts zu fragen - dann gleich die Liste.
  const mitListe = teil('mit', '🎤 Mit wem trägst du vor?',
    nachladen ? `noch höchstens ${mitPlaetze}` : `${mitMin ? `mind. ${mitMin}, ` : ''}höchstens ${mitPlaetze}`);
  const mitTeil = mitPlaetze <= 0 ? '' : (mitMin > 0 || schon.mit > 0) ? mitListe : `
    <div class="form-group">
      <label style="display:flex;align-items:center;gap:8px;font-weight:600;cursor:pointer;">
        <input type="checkbox" id="${praefix}-nicht-allein" aria-controls="${praefix}-mit-box" aria-expanded="false"
          onchange="talkMitUmschalten('${praefix}', this.checked, ${mitPlaetze}, ${zuPlaetze})"><span>🎤 Ich möchte nicht alleine vortragen</span></label>
    </div>
    <div id="${praefix}-mit-box" style="display:none;">${mitListe}</div>`;
  // Ein anderes Format ganz ohne Zuhoerende (2026-12-03): dann gibt es nichts zu fragen.
  const zuTeil = g.maxZ <= 0 ? '' : zuPlaetze > 0
    ? teil('zu', '👂 Wen lädst du zum Zuhören ein?', nachladen ? `noch höchstens ${zuPlaetze}` : `${g.minZ}–${g.maxZ}`)
    : `<div class="form-group" style="color:var(--md-on-surface-variant);font-size:13px;">👂 Zum Zuhören sind schon ${schon.zu} eingeladen – mehr passen nicht (höchstens ${g.maxZ}).</div>`;
  // Ein Suchfeld fuer beide Listen (wer vortraegt, wer zuhoert).
  const suche = leute.length && (mitPlaetze > 0 || zuPlaetze > 0) ? personenSucheHtml(praefix + '-personen') : '';
  return `<div id="${praefix}-personen">${suche}${mitTeil}${zuTeil}</div>`;
}
function talkAuswahlPruefen(praefix, mitPlaetze, zuPlaetze) {
  const mit = [...document.querySelectorAll('.' + praefix + '-mit-cb')];
  const zu = [...document.querySelectorAll('.' + praefix + '-zu-cb')];
  const mitIds = new Set(mit.filter(b => b.checked).map(b => b.value));
  const zuIds = new Set(zu.filter(b => b.checked).map(b => b.value));
  mit.forEach(b => { b.disabled = !b.checked && (zuIds.has(b.value) || mitIds.size >= mitPlaetze); });
  zu.forEach(b => { b.disabled = !b.checked && (mitIds.has(b.value) || zuIds.size >= zuPlaetze); });
}
// "Ich möchte nicht alleine vortragen": blendet die Liste ein bzw. aus. Beim Ausblenden fallen die
// Haken dort weg - sonst wuerde unsichtbar doch jemand als Vortragende:r eingeladen.
function talkMitUmschalten(praefix, an, mitPlaetze, zuPlaetze) {
  const box = document.getElementById(praefix + '-mit-box');
  if (box) box.style.display = an ? '' : 'none';
  const schalter = document.getElementById(praefix + '-nicht-allein');
  if (schalter) schalter.setAttribute('aria-expanded', an ? 'true' : 'false');
  if (!an) document.querySelectorAll('.' + praefix + '-mit-cb').forEach(b => { b.checked = false; });
  talkAuswahlPruefen(praefix, mitPlaetze, zuPlaetze);
}
// Liest die Auswahl und prueft sie gegen die Grenzen - dieselben Regeln wie der Server.
// verfuegbar = wie viele Mitschueler:innen es ueberhaupt gibt (die Mindestzahl Zuhoerende ist
// hoechstens so gross). Beim Nachladen (schon gesetzt) gilt nur das Maximum.
function talkAuswahlLesen(praefix, g, verfuegbar, schon) {
  const ids = typ => [...document.querySelectorAll('.' + praefix + '-' + typ + '-cb')]
    .filter(b => b.checked).map(b => parseInt(b.value));
  const mit = ids('mit');
  const zu = ids('zu').filter(id => !mit.includes(id));
  // Haken bei "nicht alleine", aber niemand gewaehlt: nachfragen statt still allein zu buchen.
  const schalter = document.getElementById(praefix + '-nicht-allein');
  if (schalter && schalter.checked && !mit.length)
    return { fehler: 'Wähle, mit wem du vorträgst – oder nimm den Haken bei „Ich möchte nicht alleine vortragen“ heraus.' };
  if (schon) {
    if (!mit.length && !zu.length) return { fehler: 'Bitte mindestens eine Person auswählen.' };
    if (1 + schon.mit + mit.length > g.maxV) return { fehler: `Höchstens ${g.maxV} Personen tragen gemeinsam vor.` };
    if (schon.zu + zu.length > g.maxZ) return { fehler: `Höchstens ${g.maxZ} Personen zum Zuhören.` };
    return { mit, zu };
  }
  const vortragende = 1 + mit.length;
  if (vortragende > g.maxV) return { fehler: `Höchstens ${g.maxV} Personen tragen gemeinsam vor.` };
  if (vortragende < g.minV) return { fehler: `In diesem Fach tragen mindestens ${g.minV} Personen gemeinsam vor – wähle, mit wem du vorträgst.` };
  const noetig = g.minZ <= 0 ? 0 : Math.max(1, Math.min(g.minZ, verfuegbar - mit.length));
  if (zu.length < noetig) return { fehler: noetig === 1 ? 'Lade mindestens eine Person zum Zuhören ein.' : `Lade mindestens ${noetig} Personen zum Zuhören ein.` };
  if (zu.length > g.maxZ) return { fehler: `Höchstens ${g.maxZ} Personen zum Zuhören.` };
  return { mit, zu };
}
// Die Vortragenden eines Talks als Text: buchende Person und zugesagte bzw. noch gefragte weitere.
// "Du" fuer einen selbst; wer noch nicht geantwortet hat, bekommt ⏳.
function talkVortragendeText(praesentierend, weitere) {
  const ich = me && me.userId;
  const namen = [];
  if (praesentierend) namen.push(praesentierend);
  (weitere || []).forEach(c => namen.push((c.userId === ich ? 'Du' : escHtml(c.username))
    + (c.status === 'angenommen' ? '' : ' <span title="noch keine Antwort">⏳</span>')));
  return namen.join(' & ');
}

// ── Anderes Format statt "Talk" (Nutzerwunsch 2026-12-03) ─────────────────────
// Ein Talk-Termin kann anders heissen (z.B. "Checkout"): Bewertung und Rollen wie beim Talk, die
// Zahl der Vortragenden und Zuhoerenden setzt die Lernbegleitung frei, und sie waehlt, ob er fuer
// die Talk-Uebersicht des Fachs zaehlt (Vorgabe: nein). Dieselben Grenzen prueft talkFormatLesen()
// in server.js. Der Block steht im Anlegen- (praefix 'tslot') und im Bearbeiten-Fenster ('tsedit').
const FORMAT_NAME_MAX = 30, FORMAT_MAX_VORTRAGENDE = 10, FORMAT_MAX_ZUHOERENDE = 50, FORMAT_MAX_FLAMMEN = 4;
// s = Termin mit Format (Bearbeiten) oder null. Ein neues Format startet mit nur der buchenden
// Person - Vortragende 1 bis 1, Zuhörende 0 bis 0 (Wunsch 2026-12-03: bei Checkouts braucht es
// niemanden sonst); ein schon benutzter Name bringt seine Einstellungen mit (talkFormatVorschlag).
// Flammen hoechstens (Wunsch 2026-12-04): nur wenn es nicht zaehlt, neu Vortrag 2 und Zuhoeren 0.
const FORMAT_NEU_GRENZEN = { minV: 1, maxV: 1, minZ: 0, maxZ: 0, fV: 2, fZ: 0 };
function talkFormatHtml(praefix, s, subj) {
  const an = !!(s && s.bezeichnung);
  const g = an ? talkGrenzen(subj, s) : FORMAT_NEU_GRENZEN;
  const zaehlt = an && s.zaehlt !== false;
  // Ein Format, das schon nicht zaehlt, zeigt seine Flammen (ohne eigene: die des Talks, wie bisher).
  const fl = an && s.zaehlt === false ? { fV: talkMaxFlammen(s, true), fZ: talkMaxFlammen(s, false) } : FORMAT_NEU_GRENZEN;
  const zahl = (id, wert, min, max, text) => `<input class="form-input" id="${praefix}-format-${id}" type="number" min="${min}" max="${max}" value="${wert}" aria-label="${text}">`;
  return `<div class="form-group">
      <label style="display:flex;align-items:center;gap:8px;font-size:14px;">
        <input type="checkbox" id="${praefix}-format" aria-controls="${praefix}-format-felder" onchange="talkFormatUmschalten('${praefix}')"${an ? ' checked' : ''}> ✨ Anderes Format statt „Talk“ (z.B. Checkout)
      </label>
    </div>
    <div id="${praefix}-format-felder" style="display:${an ? 'block' : 'none'};">
      <div class="form-group">
        <label class="form-label" for="${praefix}-format-name">Bezeichnung</label>
        <input class="form-input" id="${praefix}-format-name" list="${praefix}-format-liste" maxlength="${FORMAT_NAME_MAX}" autocomplete="off"
          placeholder="z.B. Checkout" value="${an ? escHtml(s.bezeichnung) : ''}" oninput="talkFormatVorschlag('${praefix}')">
        <datalist id="${praefix}-format-liste"></datalist>
      </div>
      <div class="form-group">
        <label style="display:flex;align-items:center;gap:8px;font-size:14px;">
          <input type="checkbox" id="${praefix}-format-zaehlt" aria-controls="${praefix}-format-flammen" onchange="talkFormatZaehltUmschalten('${praefix}')"${zaehlt ? ' checked' : ''}> Zählt für die Talk-Übersicht des Fachs
        </label>
        <div class="nb-klein" style="margin-top:4px;">Ohne Haken zählt es nicht als Talk – die Flammen stehen am Termin, zählen aber nicht für Pflicht und Rangliste. In der Halbjahr-Übersicht steht es getrennt (dort einblendbar).</div>
      </div>
      <div id="${praefix}-format-flammen"${zaehlt ? ' style="display:none;"' : ''}>
        <div class="ssettings-minmax fmt-flammen">
          <span class="form-label">🔥 Flammen</span>
          Vortrag ${zahl('fv', fl.fV, 0, FORMAT_MAX_FLAMMEN, 'Flammen höchstens beim Vortrag')}
          Zuhören ${zahl('fz', fl.fZ, 0, FORMAT_MAX_FLAMMEN, 'Flammen höchstens beim Zuhören')}
        </div>
        <div class="nb-klein" style="margin:0 0 12px;">Höchstens so viele Flammen je Person (0 bis ${FORMAT_MAX_FLAMMEN}).</div>
      </div>
      <div class="ssettings-minmax">
        <span class="form-label">🎤 Vortragende</span>
        von ${zahl('minv', g.minV, 1, FORMAT_MAX_VORTRAGENDE, 'Vortragende mindestens')}
        bis ${zahl('maxv', g.maxV, 1, FORMAT_MAX_VORTRAGENDE, 'Vortragende höchstens')}
      </div>
      <div class="ssettings-minmax">
        <span class="form-label">👂 Zuhörende</span>
        von ${zahl('minz', g.minZ, 0, FORMAT_MAX_ZUHOERENDE, 'Zuhörende mindestens')}
        bis ${zahl('maxz', g.maxZ, 0, FORMAT_MAX_ZUHOERENDE, 'Zuhörende höchstens')}
      </div>
      <div class="nb-klein" style="margin:-4px 0 12px;">Gilt, wenn Schüler:innen buchen oder nachladen – die buchende Person zählt bei den Vortragenden mit.</div>
    </div>`;
}
function talkFormatUmschalten(praefix) {
  const an = document.getElementById(praefix + '-format').checked;
  document.getElementById(praefix + '-format-felder').style.display = an ? 'block' : 'none';
}
// Zaehlt es als Talk, gelten die Flammen des Talks - die eigene Hoechstzahl gibt es nur ohne Haken.
function talkFormatZaehltUmschalten(praefix) {
  const zaehlt = document.getElementById(praefix + '-format-zaehlt').checked;
  document.getElementById(praefix + '-format-flammen').style.display = zaehlt ? 'none' : '';
}
// Vorschlaege fuer die Bezeichnung: die im Fach schon benutzten (zuletzt benutzte zuerst).
let _formatVorschlaege = {};
async function talkFormatVorschlaegeLaden(praefix, subjectId) {
  _formatVorschlaege[praefix] = [];
  try {
    const r = await fetch('/api/admin/talk-formate?subjectId=' + encodeURIComponent(subjectId));
    if (r.ok) _formatVorschlaege[praefix] = await r.json();
  } catch (e) { /* ohne Vorschlaege geht es auch */ }
  const liste = document.getElementById(praefix + '-format-liste');
  if (liste) liste.innerHTML = (_formatVorschlaege[praefix] || []).map(v => `<option value="${escHtml(v.bezeichnung)}"></option>`).join('');
}
// Passt die Bezeichnung genau zu einem Vorschlag, kommen seine Einstellungen vom letzten Mal mit.
function talkFormatVorschlag(praefix) {
  const name = document.getElementById(praefix + '-format-name').value.trim().toLowerCase();
  const v = (_formatVorschlaege[praefix] || []).find(x => String(x.bezeichnung).toLowerCase() === name);
  if (!v) return;
  document.getElementById(praefix + '-format-zaehlt').checked = v.zaehlt !== false;
  [['minv', 'minVortragende'], ['maxv', 'maxVortragende'], ['minz', 'minZuhoerende'], ['maxz', 'maxZuhoerende'],
   ['fv', 'flammenVortrag'], ['fz', 'flammenZuhoeren']]
    .forEach(([id, k]) => { if (v[k] != null) document.getElementById(`${praefix}-format-${id}`).value = String(v[k]); });
  talkFormatZaehltUmschalten(praefix);
}
// { format: null } = normaler Talk, { format: {...} } = anderes Format, { fehler } - dieselben Regeln wie der Server.
function talkFormatAusFeldern(praefix) {
  const cb = document.getElementById(praefix + '-format');
  if (!cb || !cb.checked) return { format: null };
  const name = document.getElementById(praefix + '-format-name').value.trim().replace(/\s+/g, ' ');
  if (!name) return { fehler: 'Bitte eine Bezeichnung für das Format angeben (z.B. Checkout).' };
  if (name.length > FORMAT_NAME_MAX) return { fehler: `Die Bezeichnung ist zu lang (höchstens ${FORMAT_NAME_MAX} Zeichen).` };
  const [minV, maxV, minZ, maxZ] = ['minv', 'maxv', 'minz', 'maxz']
    .map(id => Number(String(document.getElementById(`${praefix}-format-${id}`).value).trim() || NaN));
  if (![minV, maxV, minZ, maxZ].every(Number.isInteger))
    return { fehler: 'Bitte für Vortragende und Zuhörende je „von“ und „bis“ als Zahl angeben.' };
  if (minV < 1 || maxV > FORMAT_MAX_VORTRAGENDE || minV > maxV)
    return { fehler: `Vortragende: mindestens 1, höchstens ${FORMAT_MAX_VORTRAGENDE}, und „von“ nicht über „bis“.` };
  if (minZ < 0 || maxZ > FORMAT_MAX_ZUHOERENDE || minZ > maxZ)
    return { fehler: `Zuhörende: 0 bis ${FORMAT_MAX_ZUHOERENDE}, und „von“ nicht über „bis“.` };
  const zaehlt = document.getElementById(praefix + '-format-zaehlt').checked;
  let flammenVortrag = null, flammenZuhoeren = null;
  if (!zaehlt) {
    [flammenVortrag, flammenZuhoeren] = ['fv', 'fz'].map(id => Number(String(document.getElementById(`${praefix}-format-${id}`).value).trim() || NaN));
    if (![flammenVortrag, flammenZuhoeren].every(n => Number.isInteger(n) && n >= 0 && n <= FORMAT_MAX_FLAMMEN))
      return { fehler: `Flammen höchstens: für Vortrag und Zuhören je 0 bis ${FORMAT_MAX_FLAMMEN}.` };
  }
  return { format: { bezeichnung: name, zaehlt,
    minVortragende: minV, maxVortragende: maxV, minZuhoerende: minZ, maxZuhoerende: maxZ, flammenVortrag, flammenZuhoeren } };
}
// Pille in den Listen der Lernbegleitung: welches Format - und ob es zaehlt.
function talkFormatPille(s) {
  if (!s || s.typ === 'input' || !s.bezeichnung) return '';
  return ` <span class="pill pill-purple" title="Anderes Format – ${s.zaehlt === false ? 'zählt nicht' : 'zählt'} für die Talk-Übersicht">${escHtml(s.bezeichnung)}${s.zaehlt === false ? ' · zählt nicht' : ''}</span>`;
}
