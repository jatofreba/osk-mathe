// Mein Kalender: Monat, Tagesdetails, Buchen, Einladungen und Anfragen, Austragen.

// ── Mein Kalender ─────────────────────────────────────────────────────────────
// Zeigt alle Mathe-Termine des Tandems (Talks + Fachbüro + Deadlines, alles blau).
// Tandemweit sichtbar; Buchung/Antwort direkt aus der Tagesansicht. Quelle: /api/calendar.
let calYear = null, calMonth = null; // aktuell angezeigter Monat (0-basiert)
let calData = { slots: [], deadlines: [] };
let calSelected = null; // 'YYYY-MM-DD'
let calClassmates = [];
const CAL_MONTHS = ['Januar','Februar','März','April','Mai','Juni','Juli','August','September','Oktober','November','Dezember'];

function calDateStr(d) {
  return d.getFullYear() + '-' + String(d.getMonth()+1).padStart(2,'0') + '-' + String(d.getDate()).padStart(2,'0');
}
function calInit() {
  if (calYear == null) { const n = new Date(); calYear = n.getFullYear(); calMonth = n.getMonth(); }
}
function calShiftMonth(delta) {
  calInit();
  calMonth += delta;
  if (calMonth < 0) { calMonth = 11; calYear--; }
  if (calMonth > 11) { calMonth = 0; calYear++; }
  // Die Liste unter dem Raster zieht mit: sonst blaettert man den Monat weiter und
  // liest darunter weiter den Tag aus dem alten - es sieht aus, als waere nichts
  // passiert. Im laufenden Monat ist das Heute, sonst der Monatserste.
  const heute = new Date();
  calSelected = (heute.getFullYear() === calYear && heute.getMonth() === calMonth)
    ? calDateStr(heute)
    : calDateStr(new Date(calYear, calMonth, 1));
  renderCalendar();
  renderCalDetail();
}
function calGoToday() {
  const n = new Date();
  calYear = n.getFullYear(); calMonth = n.getMonth();
  calSelected = calDateStr(n);
  renderCalendar(); renderCalDetail();
}

async function loadCalendar() {
  calInit();
  const grid = document.getElementById('cal-grid');
  if (grid) grid.innerHTML = '<div style="grid-column:1/-1;padding:20px;color:var(--md-on-surface-variant);">Lade…</div>';
  try {
    const [cr, cmr] = await Promise.all([
      fetch('/api/calendar'),
      fetch('/api/classmates'), // funktioniert auch für Admins (nur role='student'+klasse-Filter) - Roster fürs Fachbüro-Zuweisen
    ]);
    calData = cr.ok ? await cr.json() : { slots: [], deadlines: [] };
    calClassmates = (cmr && cmr.ok) ? await cmr.json() : [];
  } catch(e) { calData = { slots: [], deadlines: [] }; }
  const adminActions = document.getElementById('cal-admin-actions');
  if (adminActions) adminActions.style.display = (me && me.role === 'admin') ? 'flex' : 'none';
  // Rollen der beiden Terminansichten benennen: die Startseite zeigt den Überblick
  // ("Meine Woche"), gebucht und geantwortet wird hier im Kalender. Ohne diesen
  // Hinweis war nicht erkennbar, wofür man welche Ansicht nimmt.
  const calSub = document.getElementById('cal-subtitle');
  if (calSub) calSub.textContent = (me && me.role === 'admin')
    ? (me.defaultSubjectId != null
        ? 'Deine Termine und die aus deinem Fach – hier legst du Fachbüro-Termine und Deadlines an.'
        : 'Deine eigenen Termine – hier legst du Fachbüro-Termine und Deadlines an. (Setz oben ein Standard-Fach, dann siehst du auch die Termine dieses Fachs.)')
    : 'Deine gebuchten Termine und offene Einladungen. Neue Termine buchst du unter „Start" in deiner Woche. An deinem eigenen Talk lädst du mit „👥 Einladen / ausladen" weitere Personen ein.';
  renderAdminWeek(); renderCalendar(); renderCalDetail(); renderCalInvites();
  reiterZahlenSetzen(calData);
}

// Der Kalender zeigt nur, was einen selbst angeht. Gebucht wird seit der
// Wochenuebersicht ohnehin dort; der Monatskalender ist der Ueberblick ueber die
// eigenen Termine - vorher stand dort das gesamte Tandem, und eigene Termine gingen
// zwischen fremden unter ("+10 mehr").
//
// Lernbegleitung: eigene Termine (auch die noch ohne zugeordnete Person) und alles
// aus dem eigenen Fach. Ohne gesetztes Standard-Fach bleiben es die eigenen.
// Schueler:innen: gebuchte UND solche, zu denen sie eingeladen oder angefragt sind -
// dort wird geantwortet, das darf nicht verschwinden.
// Zwei Fragen, die leicht zu verwechseln sind: WAS steht im Kalender (hier) und
// GEHOERT ein Termin mir persoenlich (calGehoertMir weiter unten). Beide hiessen
// einmal calMeinTermin und haben sich still ueberschrieben - Funktionsnamen sind
// in dieser einen grossen Datei global, deshalb tragen sie jetzt klare Namen.
function calImKalenderZeigen(s) {
  if (!me) return true;
  if (me.role === 'admin') {
    const meiner = s.teacherId == null || s.teacherId === me.userId;
    const meinFach = me.defaultSubjectId != null && s.subjectId === me.defaultSubjectId;
    return meiner || meinFach;
  }
  return !!(s.mineAsPresenter || s.mineAsListener);
}

// Ein Termin gehoert mir, wenn ich ihn halte oder dazu eingeladen/angemeldet bin -
// unabhaengig davon, ob es dort noch etwas zu tun gibt.
function calGehoertMir(it) {
  return !!(it.mineAsPresenter || it.mineAsListener);
}

function calItemsByDay() {
  const map = {};
  // Deadlines bleiben fuer alle sichtbar: sie gehoeren dem ganzen Tandem.
  (calData.slots || []).filter(calImKalenderZeigen).forEach(s => { (map[s.datum] = map[s.datum] || []).push({ kind: 'slot', ...s }); });
  (calData.deadlines || []).forEach(d => { (map[d.datum] = map[d.datum] || []).push({ kind: 'deadline', ...d }); });
  (calData.lzk || []).filter(calLzkZeigen).forEach(l => { (map[l.datumIso] = map[l.datumIso] || []).push({ kind: 'lzk', ...l }); });
  // Veranstaltungen an jedem ihrer Tage (2026-11-18); ganztaegige sortieren nach vorn.
  (calData.veranstaltungen || []).forEach(v => {
    for (const d = new Date(v.datumVon + 'T00:00:00'); calDateStr(d) <= v.datumBis; d.setDate(d.getDate() + 1)) {
      const ds = calDateStr(d);
      (map[ds] = map[ds] || []).push({ kind: 'vst', ...v, uhrzeit: v.von || '' });
    }
  });
  return map;
}

// Wie steht ein Termin im Monatsraster fuer die eingeloggte Person?
//   'mine'   - eigener Termin
//   'free'   - noch niemand drauf und ohne ausgeschriebenes Thema: direkt buchbar
//   'join'   - Fachbüro, bei dem man mitmachen anfragen kann
//   'closed' - da ist wirklich nichts mehr zu holen
// Wichtig: ein Fachbüro ist NICHT ausgebucht, nur weil schon jemand drauf ist -
// solange es noch nicht gelaufen ist, kann man mitmachen anfragen. Dieselbe
// Unterscheidung trifft mwAktion() in "Meine Woche".
// Ein Termin, der vorbei ist, steht fuer Schueler:innen nicht mehr zur Verfuegung:
// weder buchen noch mitmachen anfragen. Wer trotzdem da war, wird von der
// Lernbegleitung nachgetragen. Der Server lehnt beides ebenfalls ab.
function slotVorbei(s) {
  return !!s.datum && s.datum < new Date().toISOString().slice(0, 10);
}

function calSlotState(it) {
  // Eine Einladung, die man noch nicht beantwortet hat, ist noch kein eigener Termin (gelb, siehe Legende).
  if (it.mineAsListener && it.myInvitationStatus === 'eingeladen') return slotVorbei(it) ? 'offengeblieben' : 'eingeladen';
  if (it.mineAsPresenter || it.mineAsListener) return 'mine';
  if (me && me.role === 'admin') return it.booked ? 'closed' : 'free';
  if (slotVorbei(it)) return 'closed';
  // Fuer weitere Anmeldungen geschlossen - sichtbar, aber nicht mehr buchbar.
  if (it.geschlossen) return 'closed';
  // Lernberatung & Co. vergibt die Lernbegleitung; solche Termine sieht man ohnehin
  // nur, wenn man zugeordnet ist - dann greift schon 'mine' oben.
  if (subjectById(it.subjectId).nurZugewiesen) return 'closed';
  if (it.typ === 'input') {
    if (!it.booked) return it.slotThema ? 'join' : 'free';
    // Mitmachen geht ohne Zusage (2026-10-04) - geschlossen und vorbei sind oben schon raus.
    return 'join';
  }
  return it.booked ? 'closed' : 'free';
}

function renderCalendar() {
  calInit();
  const dowRow = document.getElementById('cal-dow-row');
  const grid = document.getElementById('cal-grid');
  const label = document.getElementById('cal-month-label');
  if (!grid) return;
  if (label) label.textContent = CAL_MONTHS[calMonth] + ' ' + calYear;
  if (dowRow) dowRow.innerHTML = ['Mo','Di','Mi','Do','Fr','Sa','So'].map(d => `<div class="cal-dow">${d}</div>`).join('');

  const legendSubj = document.getElementById('cal-legend-subjects');
  // "Nur zugewiesen"-Faecher stehen in der Legende erst, wenn im Kalender tatsaechlich
  // so ein Termin liegt - sonst wuerde bei allen anderen ein leerer Farbpunkt erklaert.
  const legendListe = subjectsMeta.filter(s => !s.nurZugewiesen
    || (calData.slots || []).some(it => it.subjectId === s.id));
  if (legendSubj) legendSubj.innerHTML = legendListe.map(s => `<span><i style="background:${s.color};"></i> ${escHtml(s.name)}</span>`).join('');

  // Die Zustands-Legende unterscheidet sich je Rolle: Schüler:innen interessiert, wo sie
  // noch mitkommen, Lernbegleitungen, was belegt ist.
  const isAdminView = me && me.role === 'admin';
  const legendStates = document.getElementById('cal-legend-states');
  const swatch = stil => `<i style="${stil}"></i>`;
  if (legendStates) legendStates.innerHTML = isAdminView
    ? `<span>${swatch('background:#94a3b8;')} Eigene Termine (gefüllt)</span>
       <span>${swatch('background:#fff;border:1px solid #94a3b8;')} Offen</span>
       <span>${swatch('background:#e2e8f0;border:1px solid #94a3b8;')} Gebucht</span>`
    : `<span>${swatch('background:#94a3b8;')} Deine Termine (gefüllt)</span>
       <span>${swatch('background:#fef9c3;border:1px solid #ca8a04;')} Einladung – noch offen</span>`;
  // Frei/ausgebucht stand hier frueher auch: seit der Kalender nur eigene Termine
  // zeigt, kann es das nicht mehr geben - eine Legende, die Nichtvorhandenes
  // erklaert, laesst die Ansicht kaputt aussehen.

  const byDay = calItemsByDay();
  // Ein leerer Kalender ist der Normalfall, solange man nichts gebucht hat - dann
  // muss dort stehen, wo gebucht wird, sonst wirkt die Ansicht kaputt.
  const hinweis = document.getElementById('cal-leer-hinweis');
  if (hinweis) {
    const nichts = !Object.keys(byDay).length;
    hinweis.style.display = nichts ? '' : 'none';
    hinweis.innerHTML = nichts
      ? (isAdminView
          ? 'Hier stehen deine Termine und die aus deinem Fach. Leg unten am Tag einen Fachbüro-Termin oder eine Deadline an.'
          : 'Hier stehen deine gebuchten Termine, Einladungen und Deadlines. '
            + '<button type="button" class="btn-sm" onclick="showHome()">Zu deiner Woche</button> – dort buchst du neue Termine.')
      : '';
  }
  const todayStr = calDateStr(new Date());
  const first = new Date(calYear, calMonth, 1);
  const startOffset = (first.getDay() + 6) % 7; // Montag = 0
  const daysInMonth = new Date(calYear, calMonth + 1, 0).getDate();
  const cells = [];
  for (let i = 0; i < startOffset; i++) cells.push({ date: new Date(calYear, calMonth, 1 - (startOffset - i)), other: true });
  for (let day = 1; day <= daysInMonth; day++) cells.push({ date: new Date(calYear, calMonth, day), other: false });
  while (cells.length % 7 !== 0) {
    const last = cells[cells.length - 1].date;
    cells.push({ date: new Date(last.getFullYear(), last.getMonth(), last.getDate() + 1), other: true });
  }

  grid.innerHTML = cells.map(c => {
    const ds = calDateStr(c.date);
    const items = (byDay[ds] || []).slice().sort((a,b) => (a.uhrzeit||'z').localeCompare(b.uhrzeit||'z'));
    // LZK sind ganztaegig und stehen oben, zusammengefasst in einer Kachel.
    const lzks = items.filter(it => it.kind === 'lzk');
    const rest = items.filter(it => it.kind !== 'lzk');
    const platz = lzks.length ? 2 : 3;
    const evs = (lzks.length ? calLzkChip(lzks, isAdminView) : '') + rest.slice(0, platz).map(it => {
      if (it.kind === 'deadline') return `<div class="cal-ev cal-ev-deadline" title="${escHtml(it.titel)}">⏰ ${escHtml(it.titel)}</div>`;
      if (it.kind === 'slot' && it.ausfall) return `<div class="cal-ev cal-ev-ausfall" title="${escHtml(subjectById(it.subjectId).name + ' ' + (it.uhrzeit || '') + ' · fällt aus – Lernbegleitung krank')}">${lwIcon(it.typ)}${escHtml(it.uhrzeit || '')}</div>`;
      if (it.kind === 'vst') return `<div class="cal-ev cal-ev-vst" title="${escHtml(it.titel + ' · ' + vstZeitText(it))}">📌 ${escHtml(it.titel)}</div>`;
      const subj = subjectById(it.subjectId);
      // Piktogramm als SVG statt Emoji: 📘/🎤 sind immer gleich eingefaerbt, egal zu
      // welchem Fach der Termin gehoert - dadurch sah das ganze Raster blau aus. Das
      // SVG erbt per currentColor die Fachfarbe.
      const zustand = calSlotState(it);
      const st = { mine: 'dein Termin', eingeladen: 'Einladung – bitte antworten',
                   offengeblieben: 'Einladung nicht beantwortet', join: 'mitmachen möglich',
                   free: 'offen – buchbar',
                   closed: isAdminView ? 'gebucht' : 'ausgebucht' }[zustand];
      // Die FACHFARBE bleibt in jedem Zustand erhalten - sie ist die Orientierung im
      // Raster. Der Zustand steckt nur in der Fuellung: gefuellt = eigener Termin,
      // weiss = frei, getoent = da geht noch was.
      // Neutralgrau NUR fuer Schueler:innen bei "ausgebucht" ("fuer dich nichts zu holen").
      // Fuer die Lernbegleitung ist "gebucht" der Normalfall und darf die Farbe nicht
      // verlieren - sonst ist der ganze Monat grau und die Faecher-Legende gelogen.
      const style = {
        mine:   `background:${subj.color};color:${fachAuf(subj.color)};border-color:${subj.color};`,
        eingeladen: 'background:#fef9c3;color:#854d0e;border-color:#ca8a04;',
        offengeblieben: 'background:#eef1f5;color:#64748b;border-color:#cbd5e1;',
        join:   `background:${subj.colorBg};color:${fachSchrift(subj.color)};border-color:${subj.color}66;`,
        free:   `background:#fff;color:${fachSchrift(subj.color)};border-color:${subj.color}88;`,
        closed: isAdminView
          ? `background:${subj.colorBg};color:${fachSchrift(subj.color)};border-color:${subj.color}66;`
          : 'background:#eef1f5;color:#64748b;border-color:#cbd5e1;',
      }[zustand];
      return `<div class="cal-ev" style="${style}" title="${escHtml(subj.name + ' ' + (it.uhrzeit||'') + ' ' + (it.typ==='input'?'Fachbüro':talkName(it)) + ' · ' + st)}">${lwIcon(it.typ)}${escHtml(it.uhrzeit || (it.typ==='input'?'FaBü':talkName(it)))}</div>`;
    }).join('');
    const more = rest.length > platz ? `<div class="cal-more">+${rest.length - platz} mehr</div>` : '';
    const cls = ['cal-cell'];
    if (c.other) cls.push('cal-other');
    if (ds === todayStr) cls.push('cal-today');
    if (ds === calSelected) cls.push('cal-sel');
    return `<div class="${cls.join(' ')}" onclick="calSelectDay('${ds}')"><div class="cal-daynum">${c.date.getDate()}</div>${evs}${more}</div>`;
  }).join('');
}

function calSelectDay(ds) { calSelected = ds; renderCalendar(); renderCalDetail(); }

function renderCalDetail() {
  const el = document.getElementById('cal-detail');
  if (!el) return;
  if (!calSelected) { el.innerHTML = '<div class="cal-detail-empty">Wähle einen Tag, um Details & Buchung zu sehen.</div>'; return; }
  const items = (calItemsByDay()[calSelected] || []).slice().sort((a,b) => (a.uhrzeit||'z').localeCompare(b.uhrzeit||'z'));
  const dateLabel = new Date(calSelected + 'T00:00:00').toLocaleDateString('de-DE', { weekday:'long', day:'2-digit', month:'long', year:'numeric' });
  const isAdmin = me && me.role === 'admin';

  const rows = items.map(it => {
    if (it.kind === 'lzk') return calLzkZeile(it, isAdmin);
    if (it.kind === 'vst') {
      const wer = isAdmin ? vstWerText(it) : (it.alle ? 'ganze Gruppe' : 'du bist dabei');
      return `<div class="stat-card" style="margin-bottom:8px;border-left:3px dashed var(--md-on-surface-variant);">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
          <div>📌 <strong>${escHtml(it.titel)}</strong> <span style="color:var(--md-on-surface-variant);font-size:12px;">· ${escHtml(vstZeitText(it))} · ${escHtml(wer)}</span></div>
          ${isAdmin ? `<button class="btn-icon" onclick="openVeranstaltung(${it.id})" title="Veranstaltung bearbeiten" aria-label="Veranstaltung bearbeiten">✎</button>` : ''}
        </div></div>`;
    }
    if (it.kind === 'deadline') {
      return `<div class="stat-card" style="margin-bottom:8px;border-left:3px solid #1d4ed8;">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
          <div>⏰ <strong>${escHtml(it.titel)}</strong> <span style="color:var(--md-on-surface-variant);font-size:12px;">· Deadline</span></div>
          ${isAdmin ? `<button class="btn-icon red" onclick="deleteDeadline(${it.id})" title="Deadline löschen">🗑</button>` : ''}
        </div></div>`;
    }
    const subj = subjectById(it.subjectId);
    // Farbiges SVG statt Emoji: 📘 war bei jedem Fach gleich blau, dadurch sah ein
    // Englisch-Fachbüro aus wie ein Mathe-Termin.
    const icon = `<span style="color:${fachSchrift(subj.color)};">${lwIcon(it.typ)}</span>`;
    const typLabel = subj.nurZugewiesen ? subj.name
      : lwTerminName(it, subj);
    const teacherLabel = (it.typ === 'input' && it.teacherUsername) ? ' · Lernbegleitung: ' + escHtml(formatTeacherShort(it.teacherUsername)) : '';
    const meta = `${escHtml(it.uhrzeit || '–')}${it.dauer ? ' · ' + it.dauer + ' Min' : ''}${it.ort ? ' · ' + escHtml(it.ort) : ''}${teacherLabel}`;
    // Faellt aus (Lernbegleitung krank, 2026-11-19): durchgestrichen, ohne Buchen und Einladen.
    if (it.ausfall) {
      return `<div class="stat-card" style="margin-bottom:8px;border-left:3px solid var(--md-outline-variant);">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
          <div><span style="text-decoration:line-through;color:var(--md-on-surface-variant);">${icon} <strong>${escHtml(typLabel)}</strong> · ${meta}</span>
            <span class="pill" style="font-size:11px;">🤒 fällt aus – Lernbegleitung krank</span></div>
          ${isAdmin ? `<button class="btn-act btn-outline" onclick="openAusfall(${it.id})">↩ Findet doch statt</button>` : ''}
        </div></div>`;
    }
    let body, actions = '';
    if (!it.booked) {
      // Ein ausgeschriebenes Thema steht auch dann schon da, wenn noch niemand gebucht ist.
      body = (it.slotThema ? `<div><strong>${escHtml(it.slotThema)}</strong></div>` : '')
           + '<span style="color:var(--md-on-surface-variant);font-size:13px;">Offen – noch nicht gebucht.</span>';
      // Hat die Lernbegleitung schon ein Thema ausgeschrieben, gehoert ihr der Termin: dann
      // wird angefragt statt gebucht, damit die Buchung das Thema nicht ueberschreibt.
      // Ein eigenes Thema setzt man nur auf einem komplett freien Termin.
      const nurAnfragen = it.typ === 'input' && !!it.slotThema && !subj.nurZugewiesen;
      if (!isAdmin) actions = slotVorbei(it)
        ? `<span class="pill" style="font-size:11px;">Termin ist vorbei</span>`
        : it.geschlossen
        ? `<span class="pill" style="font-size:11px;">Keine weiteren Anmeldungen</span>`
        : nurAnfragen
          ? `<button class="btn-act btn-outline" onclick="calRequestJoin(${it.id})">Mitmachen</button>`
          : `<button class="btn-act btn-blue" onclick="openCalBookModal(${it.id})">${it.typ==='input'?(it.gruppenarbeit?'👥 Gruppenarbeit buchen':'FaBü buchen'):escHtml(talkName(it)) + ' anmelden'}</button>`;
    } else {
      // Bei einem FaBü, das die Lernbegleitung angelegt und zugewiesen hat, gibt es keine
      // vortragende Person - dann steht dort nur das Thema statt eines Platzhalters.
      const who = talkVortragendeText(it.mineAsPresenter ? 'Du' : escHtml(it.presenterUsername || ''), it.coPresenters);
      // Lernbegleitung: auch die buchende Person eines Fachbueros laesst sich herausnehmen.
      const buchendWeg = (isAdmin && it.typ === 'input' && it.presenterUsername && it.session_id)
        ? ` <button type="button" class="aw-btn aw-btn-weg" onclick="calRemoveBooker(${it.session_id})" title="Buchende Person aus dem Termin nehmen" aria-label="Buchende Person aus dem Termin nehmen">×</button>`
        : '';
      const kopf = [who ? `<strong>${who}</strong>${buchendWeg}` : '', escHtml(it.thema || '')].filter(Boolean).join(' · ');
      body = `<div>${kopf || 'Gebucht'}</div>` + calInviteeListHtml(it);
      if (!isAdmin && eigenerTalkVerwaltbar(it)) {
        // Eigener Talk: weitere einladen oder ausladen (2026-12-09, vorher im Talks-Reiter).
        actions = `<button class="btn-act btn-outline" onclick="openEigenerTalk(${Number(it.session_id)}, ${Number(it.subjectId)})">👥 Einladen / ausladen</button>`;
      } else if (!isAdmin && it.mineAsListener && it.myInvitationStatus === 'eingeladen' && slotVorbei(it)) {
        actions = `<span class="pill" style="font-size:11px;">Termin ist vorbei</span>`;
      } else if (!isAdmin && it.mineAsListener && it.myInvitationStatus === 'eingeladen' && it.presentedStatus === 'ausstehend') {
        actions = `<button class="btn-act btn-green" onclick="calRespondInvite(${it.myInvitationId}, true)">Annehmen</button>
                   <button class="btn-cancel" onclick="calRespondInvite(${it.myInvitationId}, false)">Ablehnen</button>`;
      } else if (!isAdmin && it.mineAsListener && it.myInvitationStatus === 'angefragt') {
        actions = `<span class="pill pill-yellow">⏳ Anfrage läuft</span>
                   <button class="btn-cancel" onclick="calWithdrawRequest(${it.myInvitationId})">Zurückziehen</button>`;
      } else if (!isAdmin && it.mineAsListener) {
        // Aus eigener Sicht: "zugesagt" nur, wenn man wirklich zugesagt hat. Bei einer
        // Zuweisung steht dort, dass die Lernbegleitung einen eingeladen hat - mit dem
        // Knopf, das zur Kenntnis zu nehmen.
        const meins = { status: it.myInvitationStatus, herkunft: it.myInvitationHerkunft, gesehen: it.myInvitationGesehen };
        const s = it.myInvitationStatus === 'abgelehnt' ? '✗ abgelehnt'
          : it.myInvitationStatus === 'angenommen'
            ? (it.mineAsCoPresenter ? '🎤 Du trägst mit vor'
              : invEingeteilt(meins) ? '📋 Von der Lernbegleitung eingeladen'
              : it.typ === 'input' ? '✓ Du machst mit' : '✓ zugesagt')
            : '';
        if (s) actions = `<span class="pill pill-blue">${s}</span>`
          + (invEingeteilt(meins) && !meins.gesehen && !slotVorbei(it)
             ? ` <button class="btn-act btn-green" onclick="calGesehen(${it.myInvitationId})">Alles klar</button>` : '')
          + (mwSelbstAustragbar(it)
             ? ` <button class="btn-cancel" onclick="calNichtMehrMitmachen(${it.myInvitationId})">Nicht mehr mitmachen</button>` : '');
      } else if (!isAdmin && it.typ === 'input' && !it.mineAsPresenter && !it.geschlossen && !it.gruppenarbeit
                 && !subj.nurZugewiesen && !slotVorbei(it)) {
        // Bei einem schon laufenden Fachbüro, bei dem man nicht dabei ist, macht man direkt mit.
        actions = `<button class="btn-act btn-outline" onclick="calRequestJoin(${it.id})">Mitmachen</button>`;
      }
    }
    if (isAdmin) {
      // Eigene Termine darf jede Lernbegleitung ändern; fremde nur Super-Admins (der Server
      // prüft das nochmal, hier geht es nur darum, keine Buttons anzubieten, die scheitern).
      const mine = it.teacherId == null || it.teacherId === me.userId;
      const mayManage = mine || !!me.superAdmin;
      if (mayManage) {
        const editBtn = `<button class="btn-act btn-outline" onclick="openTalkingSlotEditModal(${it.id},'calendar')">Bearbeiten</button>`;
        actions = it.booked
          ? editBtn + `<button class="btn-act btn-red" onclick="calCancelSession(${it.session_id})">Stornieren</button>`
          : editBtn + `<button class="btn-act btn-red" onclick="calDeleteSlot(${it.id})">Löschen</button>`;
      } else {
        actions = `<span class="pill" style="font-size:11px;">Termin einer anderen Lernbegleitung</span>`;
      }
      // Admin darf bei Fachbüro-Terminen direkt Schüler:innen einladen - bei Erstellung (noch offen)
      // UND nachträglich (schon gebucht, weitere Personen dazu).
      if (it.typ === 'input') {
        // Schliessen laesst den Termin und alle Angemeldeten unberuehrt - es kommt nur
        // niemand mehr dazu, und fuer alle uebrigen verschwindet er aus dem Kalender.
        actions = `<button class="btn-act btn-outline" onclick="calSlotGeschlossen(${it.id}, ${!it.geschlossen})">`
          + `${it.geschlossen ? 'Wieder öffnen' : 'Keine weiteren Anmeldungen'}</button> ` + actions;
        actions = `<button class="btn-act btn-blue" onclick="openInputAssignModal(${it.id})">${it.booked ? '+ weitere einladen' : '+ einladen'}</button> ` + actions;
      }
      // Talks (2026-11-18): gebucht -> Beteiligte eintragen; frei -> fest einteilen, wer vortraegt.
      if (it.typ === 'talk' && mayManage) {
        actions = (it.booked && it.session_id
          ? `<button class="btn-act btn-blue" onclick="openTalkBeteiligte(${it.session_id}, 'kalender')">👥 Beteiligte / einladen</button> `
          : `<button class="btn-act btn-blue" onclick="openTalkEinteilen(${it.id}, 'kalender')">+ einteilen</button> `) + actions;
      }
      // Kollegin krank (2026-11-19): melden darf das jede Lernbegleitung.
      actions += ` <button class="btn-act btn-outline" onclick="openAusfall(${it.id})">🤒 Lernbegleitung krank</button>`;
    }
    // Schueler:innen sehen nur, wo sie noch etwas tun koennen - oder was ihnen selbst
    // gehoert. Das trifft beide Terminarten richtig: ein fremder Talk ist mit der
    // Buchung vergeben, ein Fachbuero bleibt dagegen anfragbar, solange es laeuft und
    // offen ist. Was hier ohne Knopf ankommt, ist vorbei oder geschlossen.
    // Entschieden wird am fertigen `actions` statt an einer zweiten, nachgebauten
    // Bedingung - sonst laufen die beiden Regeln beim naechsten Knopf auseinander.
    // Eigene Termine (auch nur mit Pille) und Deadlines bleiben sichtbar.
    if (!isAdmin && !actions.includes('<button') && !calGehoertMir(it)) return '';
    return `<div class="stat-card" style="margin-bottom:8px;border-left:3px solid ${subj.color};">
      <div style="display:flex;justify-content:space-between;align-items:start;gap:8px;flex-wrap:wrap;">
        <div>
          <div>${icon} <strong>${typLabel}</strong> ${it.booked ? '<span class="pill pill-green" style="font-size:11px;">✓ gebucht</span>' : '<span class="pill pill-yellow" style="font-size:11px;">○ offen</span>'}${it.geschlossen ? ' <span class="pill" style="font-size:11px;">🔒 keine weiteren Anmeldungen</span>' : ''}</div>
          <div style="color:var(--md-on-surface-variant);font-size:12px;">${meta}</div>
          <div style="margin-top:4px;">${body}</div>
        </div>
        <div style="display:flex;gap:6px;flex-wrap:wrap;">${actions}</div>
      </div></div>`;
  }).join('');

  el.innerHTML = `<div style="font-weight:800;font-size:15px;margin-bottom:10px;color:#1d4ed8;">${dateLabel}</div>
    ${rows || `<div class="cal-detail-empty">${items.length
        ? 'An diesem Tag ist nichts für dich dabei.'
        : 'Keine Termine an diesem Tag.'}</div>`}
    ${isAdmin ? `<div style="margin-top:10px;display:flex;gap:8px;flex-wrap:wrap;">
      <button class="btn-sm" onclick="openInputSlotModal('${calSelected}')">+ FaBü-Termin an diesem Tag</button>
      <button class="btn-sm" onclick="openDeadlineModal('${calSelected}')">+ Deadline an diesem Tag</button>
      <button class="btn-sm" onclick="openLzkEintragModal('${calSelected}')">+ LZK an diesem Tag</button>
    </div>` : (calSelected >= calDateStr(new Date())
      ? `<div style="margin-top:10px;"><button class="btn-sm" onclick="openLzkEintragModal('${calSelected}')">+ LZK-Termin für diesen Tag anfragen</button></div>`
      : '')}`;
}

// Fachbuero fuer weitere Anmeldungen schliessen bzw. wieder oeffnen (nur Lernbegleitung).
async function calSlotGeschlossen(slotId, geschlossen) {
  const r = await fetch(`/api/admin/talking-slots/${slotId}/geschlossen`, {
    method:'POST', headers:{'Content-Type':'application/json'},
    body: JSON.stringify({ geschlossen })
  });
  const d = await r.json().catch(()=>({}));
  if (!r.ok) { meldung(d.error || 'Fehler.', 'fehler'); return; }
  loadCalendar();
}

async function calRespondInvite(id, accept) {
  const r = await fetch(`/api/talking-invitations/${id}/respond`, {
    method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ accept })
  });
  const d = await r.json().catch(()=>({}));
  if (!r.ok) { meldung(d.error || 'Fehler.', 'fehler'); return; }
  loadCalendar();
}

// Buchung (Talk oder Fachbüro) direkt aus dem Kalender
let _calBookSlot = null;
function openCalBookModal(slotId, slots = calData.slots) {
  const slot = (slots || []).find(s => s.id === slotId);
  if (!slot) return;
  _calBookSlot = slot;
  const isInput = slot.typ === 'input';
  const bookSubj = subjectById(slot.subjectId);
  const gruppe = isInput && !!slot.gruppenarbeit;
  document.getElementById('calbook-title').textContent = gruppe ? `👥 Gruppenarbeit buchen · ${bookSubj.name}-Fachbüro`
    : isInput ? `📘 ${bookSubj.name}-FaBü buchen` : `🎤 ${bookSubj.name}-${talkName(slot)} anmelden`;
  const teacherInfo = (isInput && slot.teacherUsername) ? ' · Lernbegleitung: ' + formatTeacherShort(slot.teacherUsername) : '';
  document.getElementById('calbook-info').textContent =
    `${new Date(slot.datum+'T00:00:00').toLocaleDateString('de-DE',{weekday:'long',day:'2-digit',month:'long'})} · ${slot.uhrzeit||''}${slot.dauer?' · '+slot.dauer+' Min':''}${slot.ort?' · '+slot.ort:''}${teacherInfo}`
    + (gruppe ? ' · Nur der Raum für eure Gruppe, ohne Lernbegleitung – danach kommt niemand mehr dazu.' : '');
  // Gruppenarbeit (2026-12-02): wer bucht, waehlt die eigene Gruppe aus.
  document.getElementById('calbook-cm-label').textContent = gruppe
    ? 'Deine Gruppe (Mitschüler:innen auswählen)' : 'Mitschüler:innen mitbringen (optional)';
  document.getElementById('calbook-thema').value = '';
  // Fachbuero: wie bisher, wer mitkommt (optional). Talk: wer mit vortraegt und wer zuhoert, in
  // den Grenzen des Fachs.
  document.getElementById('calbook-cm-gruppe').style.display = isInput ? '' : 'none';
  document.getElementById('calbook-suche').value = '';
  document.getElementById('calbook-classmates-keiner').hidden = true;
  document.getElementById('calbook-classmates').innerHTML = !isInput ? '' : (calClassmates || []).map(c =>
    `<label data-name="${personenName(c)}" style="display:flex;align-items:center;gap:6px;padding:3px 0;">
      <input type="checkbox" value="${c.id}" class="calbook-cm-cb"> ${escHtml(c.username)}
    </label>`).join('') || '<span style="color:var(--md-on-surface-variant);font-size:13px;">Keine Mitschüler:innen gefunden.</span>';
  document.getElementById('calbook-talk-auswahl').innerHTML = isInput ? ''
    : talkAuswahlHtml('calbook', calClassmates || [], talkGrenzen(bookSubj, slot));
  document.getElementById('calbook-error').style.display = 'none';
  openModal('modal-cal-book');
}
async function submitCalBook() {
  const errEl = document.getElementById('calbook-error'); errEl.style.display = 'none';
  if (!_calBookSlot) return;
  const isInput = _calBookSlot.typ === 'input';
  const thema = document.getElementById('calbook-thema').value.trim();
  if (!thema) { errEl.textContent = 'Bitte ein Thema angeben.'; errEl.style.display = 'block'; return; }
  let inviteeIds, coPresenterIds = [];
  if (isInput) {
    inviteeIds = [...document.querySelectorAll('.calbook-cm-cb:checked')].map(cb => parseInt(cb.value));
  } else {
    const w = talkAuswahlLesen('calbook', talkGrenzen(subjectById(_calBookSlot.subjectId), _calBookSlot), (calClassmates || []).length);
    if (w.fehler) { errEl.textContent = w.fehler; errEl.style.display = 'block'; return; }
    inviteeIds = w.zu; coPresenterIds = w.mit;
  }
  const r = await fetch('/api/talking-sessions', {
    method:'POST', headers:{'Content-Type':'application/json'},
    body: JSON.stringify({ slotId: _calBookSlot.id, thema, inviteeIds, coPresenterIds })
  });
  const d = await r.json().catch(()=>({}));
  if (!r.ok) {
    errEl.textContent = d.error || 'Fehler beim Buchen.'; errEl.style.display = 'block';
    if (r.status === 409) calReload();   // z.B. inzwischen vergeben: die Ansicht dahinter zeigt es dann auch
    return;
  }
  closeModal('modal-cal-book');
  // Ohne await: sonst bliebe "Buchen" gesperrt, bis die Woche neu geladen ist.
  nachBuchung(_calBookSlot.id, gebuchtText(!isInput, inviteeIds.length + coPresenterIds.length));
}

// Eingeladene Personen eines gebuchten Slots (für Admin + Presenter sichtbar) mit Status.
// ── Herkunft einer Teilnahme ──────────────────────────────────────────────────
// status beantwortet "ist die Person dabei?", herkunft "hat sie dem zugestimmt?".
// Ohne die Trennung stand bei jemandem, den die Lernbegleitung eingeladen hat,
// "zugesagt" - obwohl sie nie gefragt wurde und oft noch gar nichts davon weiß.
function invEingeteilt(iv) { return !!iv && iv.herkunft === 'zugewiesen'; }

// Kurzform für Marken und Kacheln: Symbol + Wort.
function invStatusText(iv) {
  if (!iv) return '';
  if (iv.status === 'angefragt') return '⏳ fragt an';
  if (iv.status === 'abgelehnt') return '✗ abgelehnt';
  // "eingeladen" ist fuer die Zuweisung durch die Lernbegleitung reserviert - so nennt
  // sie es selbst. Die unbeantwortete Einladung EINER MITSCHUELER:IN heisst deshalb nach
  // dem, was dort fehlt: eine Antwort. Sonst stuenden zwei verschiedene Dinge unter
  // demselben Wort, und genau das war ja der Ausgangsfehler.
  if (iv.status !== 'angenommen') return '⏳ noch keine Antwort';
  if (!invEingeteilt(iv)) return '✓ zugesagt';
  // "gesehen" heißt: die Person hat den Termin zur Kenntnis genommen. Fehlt das,
  // muss die Lernbegleitung sie vermutlich noch ansprechen.
  return iv.gesehen ? '📋 eingeladen · gesehen' : '📋 eingeladen';
}
function invStatusIcon(iv) {
  if (!iv) return '';
  if (iv.status === 'abgelehnt') return '✗';
  if (iv.status !== 'angenommen') return '⏳';
  return invEingeteilt(iv) ? (iv.gesehen ? '📋✓' : '📋') : '✓';
}

function calInviteeListHtml(it) {
  const inv = it.invitees || [];
  if (!inv.length) return it.typ === 'input' ? '' : '<div style="font-size:12px;color:var(--md-on-surface-variant);margin-top:3px;">Niemand eingeladen</div>';
  const isAdminView = me && me.role === 'admin';
  // Am Fachbüro auch nach dem Eintragen noch entfernbar (kein Ergebnis, nur Anwesenheit) -
  // bei Talks nur, solange nichts bewertet ist, sonst verschwaenden Flammen.
  const canRemove = isAdminView && (it.typ === 'input' || it.presentedStatus === 'ausstehend');
  const pills = inv.map(iv => {
    // Offene Anfragen sind gelb und bekommen für die Lernbegleitung ✓/✗ statt des ×-Buttons.
    if (iv.status === 'angefragt') {
      const decide = (isAdminView && it.presentedStatus === 'ausstehend' && iv.id)
        ? ` <button type="button" class="aw-btn" onclick="calDecideRequest(${iv.id}, true)" title="Anfrage zusagen" aria-label="Anfrage zusagen">✓</button>`
          + ` <button type="button" class="aw-btn aw-btn-rot" onclick="calDecideRequest(${iv.id}, false)" title="Anfrage ablehnen" aria-label="Anfrage ablehnen">✗</button>`
        : '';
      return `<span class="pill pill-yellow" style="font-size:11px;" title="Möchte mitmachen">${escHtml(iv.username)} ⏳ fragt an${decide}</span>`;
    }
    const s = invStatusIcon(iv);
    const att = iv.attendedStatus === 'erledigt' ? ' 👂' : iv.attendedStatus === 'nicht_erledigt' ? ' 🚫' : '';
    const removeBtn = (canRemove && (it.typ === 'input' || iv.attendedStatus === 'ausstehend') && iv.id)
      ? ` <button type="button" class="aw-btn aw-btn-weg" onclick="calRemoveInvitee(${iv.id})" title="Aus dem Termin entfernen" aria-label="Aus dem Termin entfernen">×</button>`
      : '';
    return `<span class="pill pill-blue" style="font-size:11px;">${escHtml(iv.username)} ${s}${att}${removeBtn}</span>`;
  }).join(' ');
  return `<div style="margin-top:5px;display:flex;gap:4px;flex-wrap:wrap;align-items:center;"><span style="font-size:12px;color:var(--md-on-surface-variant);">${it.typ === 'input' ? 'Dabei:' : 'Eingeladen:'}</span> ${pills}</div>`;
}

// Prominente Liste aller offenen Einladungen (monatsunabhängig), damit Eingeladene sie nicht verpassen.
// Offene Mitmach-Anfragen an den eigenen Terminen - fuer die Lernbegleitung an
// derselben Stelle wie die Einladungen der Schueler:innen. Ohne diesen Banner
// muesste man jeden Termin einzeln aufklappen, um zu merken, dass jemand wartet;
// eine unbeantwortete Anfrage blockiert fuer die Person auch den Zeitraum.
// Der Banner ist eine To-do-Liste, keine Berechtigungsfrage: er zeigt ausschliesslich
// Anfragen an Terminen, fuer die DIESE Lernbegleitung eingetragen ist. Super-Admins
// duerfen zwar ueberall entscheiden (awDarfVerwalten), bekaemen sonst aber die Anfragen
// aller Faecher in ihre Liste. Termine ohne zustaendige Person (Altbestand, admin_id
// NULL) gehoeren niemandem und wuerden bei allen auftauchen - deshalb auch die raus.
function awMeinTermin(s) {
  return !!me && me.role === 'admin' && s.teacherId != null && s.teacherId === me.userId;
}

function adminAnfragenHtml() {
  return adminLzkAnfragenHtml() + adminSlotAnfragenHtml();
}

// LZK-Anfragen des eigenen Fachs (ohne Standard-Fach: alle). Annehmen oeffnet den
// Dialog, weil ein Termin feststehen muss - ein Wunschtermin ist vorbelegt.
function adminLzkAnfragenHtml() {
  const offen = (calData.lzk || []).filter(l => l.anfrage === 'offen'
    && (me.defaultSubjectId == null || l.subjectId === me.defaultSubjectId))
    .sort((a, b) => (a.datumIso || '9999').localeCompare(b.datumIso || '9999'));
  if (!offen.length) return '';
  return `<div style="background:#fef9c3;border:1px solid #ca8a04;border-radius:12px;padding:14px;margin-bottom:14px;">
    <div style="font-weight:800;color:#854d0e;margin-bottom:8px;">📝 Offene LZK-Anfragen (${offen.length})</div>
    ${offen.map(l => {
      const subj = subjectById(l.subjectId);
      const wunsch = l.datumIso
        ? 'Wunsch: ' + new Date(l.datumIso + 'T00:00:00').toLocaleDateString('de-DE', { weekday:'short', day:'2-digit', month:'2-digit' })
        : 'ohne Wunschtermin';
      return `<div class="stat-card" style="margin-bottom:8px;">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
          <div><strong>${escHtml(l.username || '')}</strong> möchte eine ${escHtml(subj.name)}-LZK schreiben<br>
            <span style="color:var(--md-on-surface-variant);font-size:12px;">📝 ${escHtml(lzkTitel(l))} · ${wunsch}</span></div>
          <div style="display:flex;gap:6px;">
            <button class="btn-act btn-green" onclick="openLzkEintragModal(null, ${l.id}, 'annehmen')">Annehmen</button>
            <button class="btn-cancel" onclick="lzkAnfrage(${l.id}, 'ablehnen')">Ablehnen</button>
          </div>
        </div></div>`;
    }).join('')}
  </div>`;
}

function adminSlotAnfragenHtml() {
  const offen = [];
  (calData.slots || []).forEach(s => {
    if (!awMeinTermin(s) || slotVorbei(s) || s.presentedStatus !== 'ausstehend') return;
    (s.invitees || []).forEach(iv => { if (iv.status === 'angefragt') offen.push({ s, iv }); });
  });
  if (!offen.length) return '';
  offen.sort((a, b) => ((a.s.datum || '') + (a.s.uhrzeit || '')).localeCompare((b.s.datum || '') + (b.s.uhrzeit || '')));
  return `<div style="background:#fef9c3;border:1px solid #ca8a04;border-radius:12px;padding:14px;margin-bottom:14px;">
    <div style="font-weight:800;color:#854d0e;margin-bottom:8px;">❓ Offene Mitmach-Anfragen (${offen.length})</div>
    ${offen.map(({ s, iv }) => {
      const dl = new Date(s.datum + 'T00:00:00').toLocaleDateString('de-DE', { weekday:'short', day:'2-digit', month:'2-digit' });
      const subj = subjectById(s.subjectId);
      return `<div class="stat-card" style="margin-bottom:8px;">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
          <div><strong>${escHtml(iv.username)}</strong> möchte mitmachen<br>
            <span style="color:var(--md-on-surface-variant);font-size:12px;">${s.typ === 'input' ? '📘' : '🎤'} ${escHtml(subj.name)} · ${escHtml(s.thema || s.slotThema || '')} · ${dl} · ${escHtml(s.uhrzeit || '')} ${escHtml(s.ort || '')}</span></div>
          <div style="display:flex;gap:6px;">
            <button class="btn-act btn-green" onclick="awEntscheiden(${iv.id}, true)">Zusagen</button>
            <button class="btn-cancel" onclick="awEntscheiden(${iv.id}, false)">Ablehnen</button>
          </div>
        </div></div>`;
    }).join('')}
  </div>`;
}

// Termine, zu denen die Lernbegleitung einen eingeladen hat und die man noch nicht
// bestätigt hat. Stehen ganz oben, weil man sie nirgends "annehmen" muss und sie
// im Raster sonst genauso aussehen wie alles andere, was man selbst gebucht hat.
// Bewusst getrennt vom Kasten darunter: dort liegen Einladungen von Mitschüler:innen,
// die eine Antwort brauchen - hier ist nichts zu entscheiden.
function eingeladenHtml(nachDatum) {
  const neu = (calData.slots || []).filter(s =>
    s.mineAsListener && s.myInvitationHerkunft === 'zugewiesen' && !s.myInvitationGesehen
    && s.presentedStatus === 'ausstehend' && !s.ausfall && !slotVorbei(s)).sort(nachDatum);
  if (!neu.length) return '';
  return `<div style="background:#eff6ff;border:1px solid #93c5fd;border-radius:12px;padding:14px;margin-bottom:14px;">
    <div style="font-weight:800;color:#1d4ed8;margin-bottom:8px;">📋 Deine Lernbegleitung hat dich eingeladen (${neu.length})</div>
    <div style="font-size:12px;color:var(--md-on-surface-variant);margin-bottom:8px;">
      Du musst nichts zusagen – tippe nur kurz „Alles klar“, damit sie weiß, dass du Bescheid weißt.
    </div>
    ${neu.map(s => {
      const icon = s.typ === 'input' ? '📘' : '🎤';
      const dl = new Date(s.datum + 'T00:00:00').toLocaleDateString('de-DE', { weekday:'short', day:'2-digit', month:'2-digit' });
      return `<div class="stat-card" style="margin-bottom:8px;">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
          <div>${icon} ${escHtml(s.thema || s.slotThema || '')}${s.myInvitationRolle === 'vortrag' ? ' · <strong>du trägst mit vor</strong>' : ''}<br>
            <span style="color:var(--md-on-surface-variant);font-size:12px;">${dl} · ${escHtml(s.uhrzeit || '')} ${escHtml(s.ort || '')}${s.teacherUsername ? ' · ' + escHtml(formatTeacherShort(s.teacherUsername)) : ''}</span></div>
          <button class="btn-act btn-green" onclick="calGesehen(${s.myInvitationId})">Alles klar</button>
        </div></div>`;
    }).join('')}
  </div>`;
}

// Eigene LZK-Anfragen: eine Anfrage ohne Wunschtermin steht sonst nirgends. Abgelehnte
// bleiben stehen, bis man sie ausblendet - sonst erfaehrt man es nicht.
function eigeneLzkAnfragenHtml() {
  const liste = (calData.lzk || []).filter(l => l.anfrage === 'offen' || l.anfrage === 'abgelehnt');
  if (!liste.length) return '';
  return `<div style="background:#fefce8;border:1px solid #fde68a;border-radius:12px;padding:14px;margin-bottom:14px;">
    <div style="font-weight:800;color:#854d0e;margin-bottom:8px;">📝 Deine LZK-Anfragen (${liste.length})</div>
    ${liste.map(l => {
      const subj = subjectById(l.subjectId);
      const wunsch = l.datumIso
        ? new Date(l.datumIso + 'T00:00:00').toLocaleDateString('de-DE', { weekday:'short', day:'2-digit', month:'2-digit' })
        : 'ohne Wunschtermin';
      const abgelehnt = l.anfrage === 'abgelehnt';
      return `<div class="stat-card" style="margin-bottom:8px;">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
          <div>${abgelehnt ? '<span class="pill pill-red" style="font-size:11px;">✗ abgelehnt</span>' : '<span class="pill pill-yellow" style="font-size:11px;">⏳ wartet auf die Lernbegleitung</span>'}
            <strong>${escHtml(subj.name)}-LZK</strong><br>
            <span style="color:var(--md-on-surface-variant);font-size:12px;">${escHtml(lzkTitel(l))} · ${wunsch}</span></div>
          <button class="btn-cancel" onclick="lzkZurueck(${l.id})">${abgelehnt ? 'Ausblenden' : 'Zurückziehen'}</button>
        </div></div>`;
    }).join('')}
  </div>`;
}

function renderCalInvites() {
  const el = document.getElementById('cal-invites');
  if (!el) return;
  if (me && me.role === 'admin') { el.innerHTML = adminAnfragenHtml(); return; }
  const lzkAnfragen = eigeneLzkAnfragenHtml();
  const nachDatum = (a,b) => ((a.datum||'') + (a.uhrzeit||'')).localeCompare((b.datum||'') + (b.uhrzeit||''));
  // Nur, was noch zu beantworten ist: nicht vorbei, nicht ausgefallen (wie die Zahl am Reiter).
  const pending = mwOffeneEinladungen(calData.slots)
    .filter(s => s.presentedStatus === 'ausstehend')
    .sort(nachDatum);
  const vonLb = lzkAnfragen + eingeladenHtml(nachDatum);
  if (!pending.length) { el.innerHTML = vonLb; return; }
  el.innerHTML = vonLb + `<div style="background:#eff6ff;border:1px solid #93c5fd;border-radius:12px;padding:14px;margin-bottom:14px;">
    <div style="font-weight:800;color:#1d4ed8;margin-bottom:8px;">📬 Einladungen von Mitschüler:innen – bitte antworten (${pending.length})</div>
    ${pending.map(s => {
      const icon = s.typ === 'input' ? '📘' : '🎤';
      const dl = new Date(s.datum + 'T00:00:00').toLocaleDateString('de-DE', { weekday:'short', day:'2-digit', month:'2-digit' });
      return `<div class="stat-card" style="margin-bottom:8px;">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
          <div>${icon} ${s.presenterUsername ? `<strong>${escHtml(s.presenterUsername)}</strong>${s.myInvitationRolle === 'vortrag' ? ' möchte mit dir zusammen vortragen' : ''}${s.typ === 'talk' && s.bezeichnung ? ' (' + escHtml(s.bezeichnung) + ')' : ''} · ` : ''}${escHtml(s.thema || '')}<br>
            <span style="color:var(--md-on-surface-variant);font-size:12px;">${dl} · ${escHtml(s.uhrzeit || '')} ${escHtml(s.ort || '')}</span></div>
          <div style="display:flex;gap:6px;">
            <button class="btn-act btn-green" onclick="calRespondInvite(${s.myInvitationId}, true)">Annehmen</button>
            <button class="btn-cancel" onclick="calRespondInvite(${s.myInvitationId}, false)">Ablehnen</button>
          </div>
        </div></div>`;
    }).join('')}
  </div>`;
}

// Admin: Buchung stornieren (Slot wird wieder frei) bzw. unbebuchten Slot löschen - refresht den Kalender.
// Talks fragen seit 2026-11-25 im Fenster, wer "Bitte neu buchen" bekommt (stornoTalk);
// Fachbueros stornieren wie bisher ohne (Wahl des Users).
async function calCancelSession(sessionId) {
  const s = (calData.slots || []).find(x => x.session_id === sessionId);
  if (s && (s.typ || 'talk') === 'talk') return stornoTalk(s, () => loadCalendar());
  if (!(await rueckfrage('Buchung wirklich stornieren? Der Termin wird wieder frei.', { ja: 'Stornieren', gefahr: true }))) return;
  const r = await fetch(`/api/admin/talking-sessions/${sessionId}`, { method:'DELETE' });
  if (!r.ok) { const d = await r.json().catch(() => ({})); meldung(d.error || 'Fehler beim Stornieren.', 'fehler'); }
  loadCalendar();
}
async function calDeleteSlot(slotId) {
  if (!(await rueckfrage('Termin wirklich löschen?', { ja: 'Löschen', gefahr: true }))) return;
  const r = await fetch(`/api/admin/talking-slots/${slotId}`, { method:'DELETE' });
  if (!r.ok) { const d = await r.json().catch(()=>({})); meldung(d.error || 'Fehler beim Löschen.', 'fehler'); return; }
  loadCalendar();
}
// Schüler:in macht bei einem Fachbüro mit - egal ob schon jemand gebucht hat oder ob die
// Lernbegleitung erst ein Thema ausgeschrieben hat (dann entsteht die Runde mit der ersten
// Person). Deshalb geht es über den Termin, nicht über die Session. Seit 2026-10-04 ohne
// Zusage der Lernbegleitung: man ist sofort dabei (und kann sich selbst wieder austragen).
async function calRequestJoin(slotId) {
  const r = await fetch(`/api/talking-slots/${slotId}/request`, { method: 'POST' });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) {
    meldung(d.error || 'Mitmachen nicht möglich.', 'fehler');
    if (r.status === 409) calReload();
    return;
  }
  await nachBuchung(slotId, '✓ Du machst mit');
}

// Schüler:in trägt sich selbst wieder aus einem Fachbüro aus (bis zum Termintag).
async function calNichtMehrMitmachen(invitationId) {
  if (!(await rueckfrage('Nicht mehr mitmachen?\n\nDu wirst aus dem Fachbüro ausgetragen. Mitmachen kannst du später wieder, solange noch Plätze frei sind.', { ja: 'Austragen', gefahr: true }))) return;
  const r = await fetch(`/api/talking-invitations/${invitationId}/withdraw`, { method: 'POST' });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) { meldung(d.error || 'Austragen nicht möglich.', 'fehler'); return; }
  calReload();
}

// Schüler:in nimmt einen zugewiesenen Termin zur Kenntnis. Keine Zusage - eine Zuweisung
// lehnt man nicht ab -, sondern die Antwort auf "weißt du davon?".
async function calGesehen(invitationId) {
  const r = await fetch(`/api/talking-invitations/${invitationId}/gesehen`, { method: 'POST' });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) { meldung(d.error || 'Hat nicht geklappt.', 'fehler'); return; }
  calReload();
}

// Schüler:in nimmt die eigene Anfrage zurück - erneut anfragen bleibt möglich.
async function calWithdrawRequest(invitationId) {
  if (!(await rueckfrage('Deine Anfrage zurückziehen?\n\nDu kannst später wieder anfragen.', { ja: 'Zurückziehen', gefahr: true }))) return;
  const r = await fetch(`/api/talking-invitations/${invitationId}/withdraw`, { method: 'POST' });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) { meldung(d.error || 'Zurückziehen nicht möglich.', 'fehler'); return; }
  calReload();
}

// Lernbegleitung sagt einer Anfrage zu oder lehnt sie ab.
async function calDecideRequest(invitationId, accept) {
  const r = await fetch(`/api/admin/talking-invitations/${invitationId}/decide`, {
    method: 'POST', headers: {'Content-Type':'application/json'},
    body: JSON.stringify({ accept })
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) { meldung(d.error || 'Fehler.', 'fehler'); return; }
  loadCalendar();
}

// Admin entfernt nachträglich eine einzelne Person aus einem Talk (Zuhören) oder Fachbüro (Teilnahme).
async function calRemoveInvitee(invitationId) {
  if (!(await rueckfrage('Diese Person wirklich aus dem Termin entfernen?\n\nIhre Teilnahme zählt dann nicht mehr.', { ja: 'Entfernen', gefahr: true }))) return;
  const r = await fetch(`/api/admin/talking-invitations/${invitationId}`, { method:'DELETE' });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) { meldung(d.error || 'Fehler beim Entfernen.', 'fehler'); return; }
  loadCalendar();
}

// Lernbegleitung nimmt die buchende Person aus einem Fachbüro (z.B. krank) - der Termin
// findet mit den anderen trotzdem statt. Bleibt niemand eingetragen, wird er wieder frei.
async function calRemoveBooker(sessionId) {
  if (!(await rueckfrage('Die buchende Person aus dem Fachbüro nehmen?\n\nDer Termin und das Thema bleiben, alle anderen bleiben eingetragen. '
    + 'Ihre Teilnahme zählt dann nicht mehr. Ist danach niemand mehr eingetragen, wird der Termin wieder frei.', { ja: 'Herausnehmen', gefahr: true }))) return;
  const r = await fetch(`/api/admin/talking-sessions/${sessionId}/presenter`, { method: 'DELETE' });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) { meldung(d.error || 'Fehler beim Herausnehmen.', 'fehler'); return; }
  loadCalendar();
}
