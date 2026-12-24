// Woche der Lernbegleitung (Kalender-Startseite): Kacheln mit Teilnehmenden, Auswahl und Aktionen,
// Schnellanlegen an freier Stelle, "Zu erledigen".

// ── "Meine Woche" für Admins (Kalender-Landingpage) ──────────────────────────
// Gleiches Blockraster wie bei den Schüler:innen, aber mit der für die Lernbegleitung
// entscheidenden Info: WER nimmt an welchem Termin teil. Quelle ist calData
// (/api/calendar, bereits in loadCalendar geladen) - kein zusätzlicher Request.
// Eigene Angebote (zugewiesene Lernbegleitung = ich) sind hervorgehoben.
// Ab so vielen Teilnehmenden lohnt die Namensliste in der kleinen Kachel nicht mehr -
// dann sagt die Zahl mehr als ein Block aus Namen. Kleine Fachbüros bleiben lesbar.
const AW_NAMEN_MAX = 6;

// Teilnehmende einer Wochenkachel: entweder als Namensreihe (klein) oder als Zahl plus
// dem, was noch aussteht (gross). Bewusst schlichter Text statt Kapseln - 18 gerahmte
// Kaestchen untereinander waren der Hauptgrund, warum die Zellen unlesbar wurden.
function awPersonenHtml(leute) {
  if (!leute.length) return '';
  const marke = p => `<span class="aw-person${p.haupt ? ' aw-person-main' : ''}`
    + `${p.offen ? ' aw-person-pending' : ''}${p.fehlt ? ' aw-person-fehlt' : ''}" title="${escHtml(p.titel)}">`
    + `${escHtml(p.name)}${p.icon ? ' ' + p.icon : ''}</span>`;
  if (leute.length <= AW_NAMEN_MAX) return leute.map(marke).join(', ');

  // Zu viele Namen: die Zahl reicht. Wer ein Zeichen traegt, wird nach Art zusammengefasst -
  // "✗ 2" heisst "zwei haben unentschuldigt gefehlt", "📋 10" "zehn wissen noch nichts davon".
  const nachArt = [];
  ['✗', '⏳', '📋'].forEach(icon => {
    const n = leute.filter(p => p.icon === icon).length;
    if (n) nachArt.push(`${icon} ${n}`);
  });
  const zahl = `<span class="aw-person aw-person-main">👥 ${leute.length}</span>`;
  return nachArt.length
    ? `${zahl} · <span class="aw-person aw-person-pending">${nachArt.join(' · ')}</span>`
    : zahl;
}

// Wer an einem Termin dabei ist - fuer die Kachel UND die Zeilen einer gebuchten Reihe (2026-12-03).
function awLeute(s) {
  // Teilnehmende: buchende Person zuerst (bei Fachbüro die anfragende, bei Talk die
  // vortragende), danach die Eingeladenen.
  //
  // Das Raster beantwortet "wann, was, wie voll - und wo hakt es". WER genau dabei ist,
  // steht einen Tipper entfernt in der Aktionsleiste. Deshalb: ein Symbol NUR dort, wo
  // etwas aussteht. Ein Zeichen, das an jedem Namen gleich klebt, unterscheidet nichts -
  // bei 18 Personen war die Kachel dadurch eine Wand aus 18-mal demselben Symbol.
  //
  // Fachbuero/Lernberatung (seit 2026-10-04): wer eingetragen ist, hat ab dem Termintag
  // teilgenommen. Ein Zeichen bekommt dort nur, wer unentschuldigt gefehlt hat (✗) - und,
  // solange der Termin nicht vorbei ist, wer von der Lernbegleitung eingeladen wurde und es
  // noch nicht weiss (📋). Danach aendert das nichts mehr: die Kachel zeigt, was zaehlt.
  const fachbuero = s.typ === 'input';
  const vorbei = slotVorbei(s);
  const fehlte = st => fachbuero && st === 'nicht_erledigt';
  const leute = [];
  if (s.presenterUsername) {
    const fehlt = fehlte(s.presentedStatus);
    leute.push({ name: s.presenterUsername, haupt: true, offen: false, fehlt, icon: fehlt ? '✗' : '',
                 titel: fehlt ? 'hat gebucht - hat unentschuldigt gefehlt' : fachbuero ? 'hat gebucht' : 'hält den Talk' });
  }
  (s.coPresenters || []).forEach(c => {
    const offen = c.status !== 'angenommen';
    leute.push({ name: c.username, haupt: true, offen, icon: offen ? '⏳' : '',
                 titel: offen ? 'trägt mit vor - noch keine Antwort' : 'trägt mit vor' });
  });
  (s.invitees || []).forEach(iv => {
    if (iv.status === 'abgelehnt') return; // abgesagt - nimmt nicht teil
    if (fehlte(iv.attendedStatus)) {
      leute.push({ name: iv.username, haupt: false, offen: false, fehlt: true, icon: '✗',
                   titel: 'hat unentschuldigt gefehlt' });
      return;
    }
    // Offen = da wartet noch etwas: eine Einladung zum Talk auf eine Antwort, oder die
    // eingeladene Person hat den Termin noch nicht zur Kenntnis genommen (beim Fachbuero
    // nur, solange er nicht vorbei ist).
    const offen = iv.status !== 'angenommen' || (invEingeteilt(iv) && !iv.gesehen && !(fachbuero && vorbei));
    leute.push({
      name: iv.username, haupt: false, offen,
      // Reihenfolge: erst der Status, dann die Herkunft. 📋 meint genau einen Fall -
      // eingeladen, aber noch nicht zur Kenntnis genommen. Wer noch gar nicht geantwortet
      // hat, wartet unabhaengig davon, wer ihn eingeladen hat. Mitmach-Anfragen (frueher ❓)
      // gibt es seit 2026-10-04 nicht mehr; eine alte stuende hier wie eine offene Einladung.
      icon: !offen ? '' : iv.status !== 'angenommen' ? '⏳' : '📋',
      titel: iv.status === 'angefragt' ? 'möchte mitmachen - wartet auf deine Zusage'
        : iv.status !== 'angenommen' ? 'eingeladen, noch keine Antwort'
        : fachbuero && vorbei ? 'hat teilgenommen'
        : invEingeteilt(iv)
          ? (iv.gesehen ? 'von dir eingeladen, hat es gesehen' : 'von dir eingeladen - weiß es vermutlich noch nicht')
          : fachbuero ? 'macht mit' : 'zugesagt',
    });
  });
  return leute;
}

function awChip(s) {
  const subj = subjectById(s.subjectId);
  const color = subj.color || '#94a3b8';
  const typLabel = lwArtLang(s);
  const isMine = s.teacherUsername && me && s.teacherUsername === me.username;
  const state = !s.booked ? 'free' : (isMine ? 'mine' : 'taken');

  const leute = awLeute(s);
  const personenHtml = awPersonenHtml(leute);

  // Fremd gebuchtes Fachbuero, bei dem man noch mitmachen anfragen kann, ist nicht "erledigt
  // grau", sondern gruen wie ein freier Termin (2026-10-04).
  const plaetze = lwPlaetzeFrei(s);
  // Faellt der Termin aus (Lernbegleitung krank), ist er grau - egal, ob gebucht.
  // Eine gebuchte Gruppenarbeit behaelt die Farbe ihres Fachbueros (2026-12-03) - sie gehoert
  // keiner Lernbegleitung, die Farbe sagt, in welchem Raum sie ist.
  const neutral = !!s.ausfall || (state === 'taken' && !plaetze && !s.gruppenarbeit);
  const chipStyle = neutral ? '' : ` style="border-left-color:${color};color:${fachSchrift(color)};--fach:${color};"`;
  // Ort nur, wenn er vom Raum des Fachs abweicht; das Kuerzel nur an fremden Terminen - am eigenen
  // steht "von dir" (2026-12-03, Nutzerwunsch: eine Zeile weniger je Kachel).
  const meta = [
    escHtml(lwOrtAbweichend(s)),
    s.teacherUsername && !isMine ? escHtml(formatTeacherShort(s.teacherUsername)) : '',
  ].filter(Boolean);

  // Am gebuchten Termin gilt das Thema der Buchung, am freien das ausgeschriebene
  // (ein fuehrendes "frei" faellt weg - der Status sagt es schon). Vorher stand das
  // ausgeschriebene Thema nur in der Leiste darunter, nicht an der Kachel (2026-10-04).
  const themaText = s.booked ? (s.thema || '') : lwThemaOhneFrei(s.slotThema || '');
  const tip = escHtml([subj.name, typLabel, s.uhrzeit, s.ort,
    s.teacherUsername ? 'Lernbegleitung: ' + formatTeacherShort(s.teacherUsername) : '',
    themaText ? 'Thema: ' + themaText : '',
    s.ausfall ? 'fällt aus – Lernbegleitung krank'
      : s.booked ? (plaetze ? 'gebucht · noch Plätze frei' : 'gebucht') : (lwBuchbar(s) ? 'frei' : 'nicht gebucht')]
    .filter(Boolean).join(' · '));
  // Fach nur als Buchstaben-Badge, Talk/Fachbüro nur als Piktogramm - analog zur
  // Ansicht vor dem Login. Die volle Information steckt in title + aria-label.
  const subjLetter = (subj.name || '?').trim().charAt(0).toUpperCase();
  const badge = lwBadge(s.typ, subjLetter, neutral ? 'var(--md-outline-variant)' : color);
  const icon = `<span style="color:${neutral ? 'var(--md-on-surface-variant)' : fachSchrift(color)};">${lwIcon(s.typ)}</span>`;
  // Auch am eigenen Termin steht, ob noch jemand dazukommen kann - genau das will die
  // Lernbegleitung bei ihren Fachbueros wissen.
  const plaetzeHtml = '<span class="mw-chip-status lw-frei">noch Plätze frei</span>';
  const statusHtml = s.ausfall ? '<span class="mw-chip-status">🤒 fällt aus</span>' : isMine
    ? `<span class="mw-chip-status" style="color:${fachSchrift(color)};">von dir</span>${plaetze ? ' · ' + plaetzeHtml : ''}`
    : (!s.booked ? `<span class="mw-chip-status lw-frei">${lwBuchbar(s) ? 'frei' : 'nicht gebucht'}</span>`
       : plaetze ? plaetzeHtml : '');
  // Thema mit anzeigen (nicht nur im Tooltip): es sagt auf einen Blick, worum es
  // in dem Termin geht - und danach fragen Schueler:innen, wenn sie dazu wollen.
  const themaHtml = themaText ? `„${escHtml(themaText)}“` : '';
  const line2 = [statusHtml, themaHtml].filter(Boolean).join(' · ');

  return `<div class="lw-chip mw-${state} ${lwFreiKlasse(s)}${s.ausfall ? ' ist-ausfall' : ''}"${chipStyle} title="${tip}" aria-label="${tip}"
    data-aw="${s.id}" role="button" tabindex="0" onclick="awSelect(${s.id})"
    onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();awSelect(${s.id});}">
    <div class="lw-chip-time" style="color:var(--md-on-surface);">${badge}${icon}${lwTimeRange(s.uhrzeit, s.dauer)}${lwTypText(s.typ, s.gruppenarbeit, s.bezeichnung)}</div>
    ${line2 ? `<div class="lw-chip-meta">${line2}</div>` : ''}
    ${meta.length ? `<div class="lw-chip-meta lw-chip-sub">${meta.join(' · ')}</div>` : ''}
    ${personenHtml ? `<div class="aw-people">${personenHtml}</div>` : ''}
  </div>`;
}

// ── Auswahl in der Wochenansicht der Lernbegleitung ───────────────────────────
// Termin antippen -> unten stehen die Teilnehmenden mit genau den Knoepfen, die
// gerade dran sind: beim Fachbuero ein- und austragen und ab dem Termintag "hat
// unentschuldigt gefehlt" vermerken (zu bestaetigen gibt es seit 2026-10-04 nichts mehr).
let _awPicked = null;

function awApplyPick() {
  document.querySelectorAll('#cal-adminweek [data-aw]').forEach(el => {
    el.classList.toggle('mw-picked', Number(el.dataset.aw) === _awPicked);
  });
  awRenderBar();
}
function awSelect(id) {
  _awPicked = (_awPicked === id) ? null : id;
  awApplyPick();
  barInsBlickfeld('aw-actionbar');
}

// Eigene Termine verwaltet jede Lernbegleitung selbst, fremde nur Super-Admins -
// dieselbe Regel wie beim Bearbeiten/Loeschen eines Termins (mayManageSlot serverseitig).
function awDarfVerwalten(s) {
  if (!me || me.role !== 'admin') return false;
  if (me.superAdmin) return true;
  return s.teacherId == null || s.teacherId === me.userId;
}

function awRenderBar() {
  const bar = document.getElementById('aw-actionbar');
  if (!bar) return;
  const s = (calData.slots || []).find(x => x.id === _awPicked);
  if (!s) { bar.innerHTML = ''; bar.style.display = 'none'; return; }
  const subj = subjectById(s.subjectId);
  const kopf = [lwFmtDay(s.datum), lwTimeRange(s.uhrzeit, s.dauer),
    lwTerminName(s, subj), s.ort].filter(Boolean).join(' · ');
  const thema = s.thema || s.slotThema || '';
  const darf = awDarfVerwalten(s);
  // Teilnahme eintragen ergibt erst ab dem Termintag Sinn.
  const gelaufen = !!s.datum && s.datum <= new Date().toISOString().slice(0, 10);
  // Einladen geht nur beim Fachbüro (bei Talks lädt die vortragende Person ein) - und zwar
  // jederzeit: auch wenn schon Teilnahmen eingetragen sind oder der Termin vorbei ist
  // (2026-10-04: wer spontan dazukam, wird nachgetragen).
  const einladbar = darf && s.typ === 'input' && !s.ausfall;
  // Schliessen betrifft nur die Selbst-Anmeldung der Schueler:innen. Die Lernbegleitung
  // kann weiterhin Leute eintragen - deshalb bleibt "+ einladen" davon unberuehrt.
  const schliessbar = darf && s.typ === 'input' && !s.ausfall;
  // Fachbuero und Lernberatung (seit 2026-10-04): wer eingetragen ist, hat teilgenommen - es
  // gibt nichts zu bestaetigen. Ab dem Termintag laesst sich vermerken, wer UNENTSCHULDIGT
  // gefehlt hat (✗, zuruecknehmbar mit ↩) - anders als ×, das jemanden ohne Vermerk austraegt
  // (z.B. entschuldigt). Bei Talks gehoeren Flammen zur Bewertung im Talks-Reiter.
  const fachbuero = s.typ === 'input';
  // Gruppenarbeit (2026-12-03): nur der Raum, ohne Lernbegleitung - niemand vermerkt Fehlen oder
  // vergibt Flammen, und sie zaehlt nicht als Teilnahme. Austragen (×) geht weiter.
  const gruppe = fachbuero && !!s.gruppenarbeit;
  const fehltKnopf = darf && gelaufen && fachbuero && !s.ausfall && !gruppe;
  // 🔥 fuer einen besonders guten Beitrag (Nutzerwunsch 2026-12-02): eine Flamme je Teilnahme,
  // ab dem Termintag, nur am Fachbuero (nicht Lernberatung). Nochmal tippen nimmt sie zurueck.
  const flammeKnopf = fehltKnopf && !subj.nurZugewiesen;
  const flamme = (an, ruf) => ` <button type="button" class="aw-btn aw-btn-flamme${an ? ' an' : ''}" onclick="${ruf}" aria-pressed="${an}"`
    + ` title="${an ? 'Flamme zurücknehmen' : 'Flamme für einen besonders guten Beitrag'}" aria-label="${an ? 'Flamme zurücknehmen' : 'Flamme für einen besonders guten Beitrag'}">🔥</button>`;
  // Echte <button>, keine anklickbaren <span>: nur so sind die Entscheidungen auch
  // per Tastatur erreichbar, und aria-label sagt an, was ✓/✗/× bedeuten.
  const ja = (ruf, titel) => ` <button type="button" class="aw-btn" onclick="${ruf}" title="${titel}" aria-label="${titel}">✓</button>`;
  const nein = (ruf, titel) => ` <button type="button" class="aw-btn aw-btn-rot" onclick="${ruf}" title="${titel}" aria-label="${titel}">✗</button>`;
  // "Hat unentschuldigt gefehlt" vermerken bzw. zuruecknehmen.
  const fehlt = ruf => ` <button type="button" class="aw-btn aw-btn-rot" onclick="${ruf}" title="Hat unentschuldigt gefehlt" aria-label="Hat unentschuldigt gefehlt">✗</button>`;
  const fehltZurueck = ruf => ` <button type="button" class="aw-btn" onclick="${ruf}" title="Fehlen zurücknehmen" aria-label="Fehlen zurücknehmen">↩</button>`;
  // Entfernen ist etwas anderes als "hat unentschuldigt gefehlt": der Eintrag verschwindet
  // ganz, es bleibt kein Fehlen stehen - wer entschuldigt fehlte oder faelschlich auf dem
  // Termin stand, soll keins bekommen.
  const weg = (id) => ` <button type="button" class="aw-btn aw-btn-weg" onclick="calRemoveInvitee(${id})" title="Aus dem Termin entfernen" aria-label="Aus dem Termin entfernen">×</button>`;
  // Am Fachbüro bleibt Entfernen IMMER moeglich - ein "da gewesen"/"gefehlt" ist dort
  // reine Anwesenheit und kein Ergebnis, das verloren gehen koennte. Bei Talks haengen
  // Flammen an der Bewertung, deshalb dort nur, solange die Person keine hat (✗ traegt nie
  // welche) - genau so prueft es der Server (DELETE talking-invitations).
  const entfernbar = iv => darf && iv.id && (s.typ === 'input' || iv.attendedStatus !== 'erledigt');
  // Beim Fachbüro auch die buchende Person (z.B. krank) - der Termin findet mit den
  // anderen trotzdem statt. Bei Talks tauscht man sie im Fenster "Beteiligte" aus.
  const wegBuchend = darf && s.typ === 'input' && s.session_id
    ? ` <button type="button" class="aw-btn aw-btn-weg" onclick="calRemoveBooker(${s.session_id})" title="Buchende Person aus dem Termin nehmen" aria-label="Buchende Person aus dem Termin nehmen">×</button>`
    : '';

  const leute = [];
  if (s.presenterUsername) {
    const st = s.presentedStatus;
    const zustand = st === 'nicht_erledigt' ? (fachbuero ? '✗ unentschuldigt gefehlt' : '✗ gefehlt')
      : (s.typ === 'input' ? 'hat gebucht' : 'hält den Talk');
    // Gruppenarbeit: kein "teilgenommen" (gruen) und keine Flamme - auch keine aus der Zeit, als
    // der Termin noch ein normales Fachbuero war (sie bleibt gespeichert, zaehlt aber nicht).
    const klasse = st === 'nicht_erledigt' ? 'pill-red' : gruppe ? 'pill-blue'
      : (fachbuero && gelaufen) || st === 'erledigt' ? 'pill-green' : 'pill-blue';
    const hatFlamme = fachbuero && !gruppe && st === 'erledigt' && s.pokale > 0;
    const knoepfe = (flammeKnopf && st !== 'nicht_erledigt' ? flamme(hatFlamme, `awFlamme('presented', ${s.session_id}, ${!hatFlamme})`) : '')
      + (fehltKnopf
      ? (st === 'nicht_erledigt' ? fehltZurueck(`awVortrag(${s.session_id}, 'ausstehend')`) : fehlt(`awVortrag(${s.session_id}, 'nicht_erledigt')`))
      : '') + wegBuchend;
    leute.push(`<span class="pill ${klasse}" style="font-size:12px;">${personKnopf(s.presenterId, s.presenterUsername, subj.key, true)} · ${zustand}${hatFlamme ? ' 🔥' : ''}${knoepfe}</span>`);
  }
  // Weitere Vortragende: bewertet wird im Talks-Reiter (Flammen), hier nur, wer dabei ist.
  (s.coPresenters || []).forEach(c => {
    const zustand = c.attendedStatus === 'erledigt' ? '✓ da gewesen' : c.attendedStatus === 'nicht_erledigt' ? '✗ gefehlt'
      : c.status === 'angenommen' ? 'trägt mit vor' : 'trägt mit vor · ⏳ noch keine Antwort';
    const klasse = c.attendedStatus === 'erledigt' ? 'pill-green' : c.attendedStatus === 'nicht_erledigt' ? 'pill-red' : 'pill-blue';
    leute.push(`<span class="pill ${klasse}" style="font-size:12px;">${personKnopf(c.userId, c.username, subj.key, true)} · ${zustand}</span>`);
  });
  (s.invitees || []).forEach(iv => {
    const name = personKnopf(iv.listenerId, iv.username, subj.key, false);
    if (iv.status === 'angefragt') {
      // Ablehnen loescht die Anfrage ohnehin - ein zusaetzliches "entfernen" waere dasselbe.
      const knoepfe = darf
        ? ja(`awEntscheiden(${iv.id}, true)`, 'Zusagen')
          + nein(`awEntscheiden(${iv.id}, false)`, 'Ablehnen')
        : '';
      leute.push(`<span class="pill pill-yellow" style="font-size:12px;">${name} · ⏳ fragt an${knoepfe}</span>`);
      return;
    }
    if (iv.status === 'abgelehnt') {
      leute.push(`<span class="pill" style="font-size:12px;">${name} · ✗ abgesagt${entfernbar(iv) ? weg(iv.id) : ''}</span>`);
      return;
    }
    const att = iv.attendedStatus;
    // Fachbuero/Lernberatung: eingetragen = dabei, ab dem Termintag = teilgenommen - ausser
    // "unentschuldigt gefehlt" ist vermerkt.
    const fbDabei = fachbuero && iv.status === 'angenommen' && att !== 'nicht_erledigt';
    const zustand = att === 'nicht_erledigt' ? (fachbuero ? '✗ unentschuldigt gefehlt' : '✗ gefehlt')
      : fbDabei ? (gelaufen && !gruppe ? '✓ teilgenommen' : (invEingeteilt(iv) ? invStatusText(iv) : '✓ dabei'))
      : att === 'erledigt' ? '✓ da gewesen'
      : invStatusText(iv);
    const klasse = att === 'nicht_erledigt' ? 'pill-red' : gruppe ? 'pill-blue'
      : (att === 'erledigt' || (fbDabei && gelaufen)) ? 'pill-green' : 'pill-blue';
    const hatFlamme = fbDabei && !gruppe && att === 'erledigt' && iv.pokale > 0;
    const knoepfe = (flammeKnopf && fbDabei ? flamme(hatFlamme, `awFlamme('attended', ${iv.id}, ${!hatFlamme})`) : '')
      + (fehltKnopf && (fbDabei || att === 'nicht_erledigt')
      ? (att === 'nicht_erledigt' ? fehltZurueck(`awAnwesenheit(${iv.id}, 'ausstehend')`) : fehlt(`awAnwesenheit(${iv.id}, 'nicht_erledigt')`))
      : '') + (entfernbar(iv) ? weg(iv.id) : '');
    leute.push(`<span class="pill ${klasse}" style="font-size:12px;">${name} · ${zustand}${hatFlamme ? ' 🔥' : ''}${knoepfe}</span>`);
  });

  const hinweis = s.ausfall ? 'Fällt aus – die Lernbegleitung ist krank. Wer dabei ist, sieht einen Hinweis; der Termin zählt nirgends und gibt die Zeit frei.'
    : gruppe ? '👥 Nur der Raum, ohne Lernbegleitung – zählt nicht als Fachbüro-Teilnahme.'
      + (darf && leute.length ? ' × trägt jemanden aus.' : '')
    : !darf ? 'Termin einer anderen Lernbegleitung.'
    : !leute.length ? 'Noch niemand auf diesem Termin.'
    : (s.typ === 'talk' && gelaufen) ? 'Talks werden im Talks-Tab bewertet (Flammen).'
    : fachbuero ? (gelaufen
      ? (subj.nurZugewiesen ? '' : '🔥 für einen besonders guten Beitrag · ')
        + 'Wer eingetragen ist, hat teilgenommen. ✗ vermerkt: hat unentschuldigt gefehlt · × trägt aus (z.B. entschuldigt – zählt dann nicht).'
      : 'Wer eingetragen ist, nimmt teil. × trägt jemanden aus; unentschuldigtes Fehlen vermerkst du ab dem Termintag.')
    : !gelaufen ? 'Teilnahme eintragen geht ab dem Termintag; × nimmt jemanden schon vorher wieder raus.'
    : '✓ war da · ✗ hat gefehlt · × ganz vom Termin nehmen (ohne Fehlzeit).';
  // Der Server loescht keinen gebuchten Termin (409) - sonst gingen Teilnahmen verloren.
  // Deshalb steht am gebuchten Termin dazu, wie man ihn doch los wird.
  const hinweisVoll = hinweis
    + ((darf && s.booked && s.session_id) ? ' Zum Löschen erst stornieren.' : '');

  bar.style.display = 'flex';
  bar.innerHTML = `<div style="min-width:0;">
      <div class="mw-bar-kopf">${escHtml(kopf)}${s.geschlossen ? ' <span class="pill" style="font-size:11px;">🔒 keine weiteren Anmeldungen</span>' : ''}${s.ausfall ? ' <span class="pill" style="font-size:11px;">🤒 fällt aus</span>' : ''}</div>
      ${thema ? `<div class="mw-bar-thema">„${escHtml(thema)}“</div>` : ''}
      ${leute.length ? `<div style="display:flex;gap:4px;flex-wrap:wrap;margin-top:5px;">${leute.join('')}</div>` : ''}
      ${hinweisVoll ? `<div class="mw-bar-hint" style="margin-top:4px;">${escHtml(hinweisVoll)}</div>` : ''}
    </div>
    <div style="display:flex;gap:6px;flex-wrap:wrap;">
      ${einladbar ? `<button class="mw-bar-btn mw-bar-btn-blau" onclick="openInputAssignModal(${s.id})">${slotVorbei(s) ? '+ nachtragen' : s.booked ? '+ weitere einladen' : '+ einladen'}</button>` : ''}
      ${(darf && s.typ === 'talk' && s.booked && s.session_id && !s.ausfall) ? `<button class="mw-bar-btn mw-bar-btn-blau" onclick="openTalkBeteiligte(${s.session_id}, 'kalender')">👥 Beteiligte / einladen</button>` : ''}
      ${(darf && s.typ === 'talk' && !s.booked && !s.ausfall) ? `<button class="mw-bar-btn mw-bar-btn-blau" onclick="openTalkEinteilen(${s.id}, 'kalender')">+ einteilen</button>` : ''}
      ${(!gruppe || s.ausfall) ? `<button class="mw-bar-btn" onclick="openAusfall(${s.id})">${s.ausfall ? '↩ Findet doch statt' : '🤒 Lernbegleitung krank'}</button>` : ''}
      ${schliessbar ? `<button class="mw-bar-btn" onclick="calSlotGeschlossen(${s.id}, ${!s.geschlossen})">${s.geschlossen ? 'Wieder öffnen' : 'Keine weiteren Anmeldungen'}</button>` : ''}
      ${darf ? `<button class="mw-bar-btn" onclick="openTalkingSlotEditModal(${s.id},'calendar')">Bearbeiten</button>` : ''}
      ${(darf && s.booked && s.session_id) ? `<button class="mw-bar-btn mw-bar-btn-rot" onclick="calCancelSession(${s.session_id})">Stornieren</button>` : ''}
      ${(darf && !s.booked) ? `<button class="mw-bar-btn mw-bar-btn-rot" onclick="calDeleteSlot(${s.id})">Termin löschen</button>` : ''}
    </div>`;
}

// Die drei Schreib-Aktionen der Leiste. Danach frischt der Kalender auf, damit die
// Kacheln (und die Zaehler darueber) sofort den neuen Stand zeigen.
async function awEntscheiden(invitationId, zusagen) {
  const r = await fetch(`/api/admin/talking-invitations/${invitationId}/decide`, {
    method: 'POST', headers: {'Content-Type':'application/json'},
    body: JSON.stringify({ accept: zusagen })
  });
  if (!r.ok) { const d = await r.json().catch(() => ({})); meldung(d.error || 'Fehler.', 'fehler'); return; }
  loadCalendar();
}
async function awAnwesenheit(invitationId, status) {
  // ✗ und ↩ nehmen eine Fachbuero-Flamme mit weg (pokale 0) - Flammen setzt awFlamme.
  const r = await fetch(`/api/admin/talking-invitations/${invitationId}/confirm-attended`, {
    method: 'POST', headers: {'Content-Type':'application/json'},
    body: JSON.stringify({ status, pokale: 0 })
  });
  if (!r.ok) { const d = await r.json().catch(() => ({})); meldung(d.error || 'Fehler.', 'fehler'); return; }
  loadCalendar();
}
// 🔥 am Fachbuero setzen oder zuruecknehmen (2026-12-02): eine Flamme = "erledigt" mit 1;
// zurueck = wieder einfach "teilgenommen" (ausstehend, 0) - so wie vorher.
async function awFlamme(art, id, an) {
  const url = art === 'presented' ? `/api/admin/talking-sessions/${id}/confirm-presented`
    : `/api/admin/talking-invitations/${id}/confirm-attended`;
  const r = await fetch(url, {
    method: 'POST', headers: {'Content-Type':'application/json'},
    body: JSON.stringify({ status: an ? 'erledigt' : 'ausstehend', pokale: an ? 1 : 0 })
  });
  if (!r.ok) { const d = await r.json().catch(() => ({})); meldung(d.error || 'Fehler.', 'fehler'); return; }
  loadCalendar();
}
async function awVortrag(sessionId, status) {
  const r = await fetch(`/api/admin/talking-sessions/${sessionId}/confirm-presented`, {
    method: 'POST', headers: {'Content-Type':'application/json'},
    body: JSON.stringify({ status, pokale: 0 })
  });
  if (!r.ok) { const d = await r.json().catch(() => ({})); meldung(d.error || 'Fehler.', 'fehler'); return; }
  loadCalendar();
}

// ── Schnellanlegen in der Woche der Lernbegleitung (Nutzerwunsch 2026-11-09) ──────
// Freie Stelle in einem Feld antippen (oder Rechtsklick) -> kleines Menue "＋ Mathe-FaBü /
// ＋ Mathe-Talk". Daraus oeffnet das bekannte Anlege-Fenster, vorausgefuellt mit dem Tag und
// der ersten Zeit, die im Feld fuer das eigene Fach noch frei ist. Die Dauer reicht bis zum
// naechsten belegten Termin bzw. zum Feldende, aber nicht ueber die Fach-Vorgabe hinaus (bei
// 15-Minuten-Fachbueros also 15). Im Fenster bleibt alles aenderbar.
// Belegt ist, was das eigene Fach im Feld hat oder was man selbst haelt - andere Faecher
// laufen bewusst parallel (wie beim Verschieben, siehe reschedule im Server).
let _awSchnell = null;

// "Mein Fach": das Standard-Fach der Lernbegleitung, sonst wie beim Fachbuero-Fenster.
function awSchnellFach() {
  return (me && me.defaultSubjectId != null) ? subjectById(me.defaultSubjectId) : subjectByKey(activeSubject);
}

// Freie Zeitspannen [von, bis] in Minuten zwischen den belegten [a, e) - jede mindestens 5 Minuten
// lang (kuerzere Termine nimmt der Server nicht an).
function awFreieSpannen(von, bis, belegt) {
  const frei = [];
  for (const [a, e] of [...belegt].sort((x, y) => x[0] - y[0])) {
    if (e <= von) continue;
    if (a >= bis) break;
    if (a > von) frei.push([von, a]);
    von = Math.max(von, e);
  }
  if (von < bis) frei.push([von, bis]);
  return frei.filter(([a, e]) => e - a >= 5);
}

// Zustand eines Felds (Tag + Block): vorbei / frist (hinter der 8-Wochen-Frist) / voll / frei.
// frei = die freien Zeitspannen fuer einen Termin des Fachs (awFreieSpannen).
// raum = die freien Zeitspannen fuer eine Gruppenarbeit (2026-12-03): sie ist nur der Raum, ohne
// Lernbegleitung - es zaehlen nur andere Gruppenarbeiten des Fachs. So laesst sich der Raum auch
// vergeben, wenn fuer das Fach keine Zeit mehr frei ist (Nutzerwunsch).
function awFeldZustand(datum, bi) {
  const b = LW_BLOCKS[bi];
  const fach = awSchnellFach();
  const jetzt = new Date();
  const heute = calDateStr(jetzt);
  let von = lwMin(b.von);
  const bis = lwMin(b.bis);
  if (datum < heute) return { art: 'vorbei', fach, frei: [], raum: [] };
  if (datum === heute) {
    // Heute zaehlt erst die Zeit ab jetzt (auf 5 Minuten aufgerundet).
    von = Math.max(von, Math.ceil((jetzt.getHours() * 60 + jetzt.getMinutes()) / 5) * 5);
    if (von >= bis) return { art: 'vorbei', fach, frei: [], raum: [] };
  }
  if (datum > planStichtagClient()) return { art: 'frist', fach, frei: [], raum: [] };
  // Auch ein Termin aus dem Feld davor belegt mit, wenn er hineinreicht.
  const zeiten = liste => liste
    .map(s => { const a = lwMin(s.uhrzeit); return a === null ? null : [a, a + (parseInt(s.dauer, 10) || 45)]; })
    .filter(Boolean);
  const amTag = (calData.slots || []).filter(s => s.datum === datum && !s.ausfall);
  // Eine Veranstaltung fuer die ganze Gruppe belegt fuer alle Faecher - dort wird nichts angelegt.
  const sperren = vstAm(calData.veranstaltungen, datum).filter(v => v.alle);
  const gesperrt = sperren.map(vstFenster);
  // Eine Gruppenarbeit belegt weder das Fach noch die Person, die sie angelegt hat.
  const frei = awFreieSpannen(von, bis, [...gesperrt,
    ...zeiten(amTag.filter(s => !s.gruppenarbeit && (s.subjectId === fach.id || (me && s.teacherId === me.userId))))]);
  // Lernberatung & Co. werden zugeordnet - eine Gruppenarbeit gibt es dort nicht.
  const raum = fach.nurZugewiesen ? [] : awFreieSpannen(von, bis, [...gesperrt,
    ...zeiten(amTag.filter(s => s.gruppenarbeit && s.subjectId === fach.id))]);
  if (frei.length) return { art: 'frei', fach, frei, raum };
  const v = sperren.find(x => vstTrifft(x, lwMin(b.von), lwMin(b.bis) - lwMin(b.von)));
  return v ? { art: 'veranstaltung', fach, frei: [], raum, veranstaltung: v } : { art: 'voll', fach, frei: [], raum };
}

function awFeldKlick(e, datum, bi) {
  // Auf einer Kachel bleibt der Klick bei der Kachel (Termin auswaehlen, Serie aufklappen).
  // Der Rechtsklick oeffnet das Menue auch dort - in vollen Feldern bleibt sonst kaum Flaeche.
  if (e.type !== 'contextmenu' && e.target && e.target.closest && e.target.closest('.lw-chip, .mw-serie')) return;
  e.preventDefault();
  awSchnellZeigen(datum, bi, e.clientX, e.clientY);
}

function awSchnellZeigen(datum, bi, x, y) {
  const menue = document.getElementById('aw-schnell');
  if (!menue) return;
  _awSchnell = null;
  _awSchnellFeld = { datum, bi };
  const z = awFeldZustand(datum, bi);
  if (z.art === 'vorbei') { awSchnellZu(); return; }
  const fach = z.fach;
  const kopf = `<div class="aw-schnell-kopf">${escHtml(lwFmtDay(datum))} · ${escHtml(LW_BLOCKS[bi].label)}</div>`;
  let inhalt;
  if (z.art === 'frist') {
    inhalt = `<div class="aw-schnell-hinweis">Liegt hinter der ${PLAN_WOCHEN}-Wochen-Frist – planbar bis ${escHtml(planTagText(planStichtagClient()))}.</div>`;
  } else if (z.art === 'veranstaltung') {
    inhalt = `<div class="aw-schnell-hinweis">📌 ${escHtml(z.veranstaltung.titel)} (ganze Gruppe) – hier wird nichts angelegt.</div>`;
  } else if (z.art === 'voll') {
    inhalt = `<div class="aw-schnell-hinweis">In diesem Feld ist für ${escHtml(fach.name)} keine Zeit mehr frei.</div>`;
  } else {
    const [von, bis] = z.frei[0];
    // Je Art die eigene Standarddauer des Fachs (Talks seit 2026-12-02 eigene), hoechstens so viel,
    // wie frei ist.
    const dauer = {
      input: Math.min(parseInt(fach.defaultDauer, 10) || 45, bis - von),
      talk: Math.min(parseInt(fach.defaultDauerTalk, 10) || 15, bis - von),
    };
    _awSchnell = { datum, uhrzeit: lwFmtMin(von), dauer, subjectId: fach.id };
    const knopf = (typ, text) => `<button type="button" class="aw-schnell-knopf" onclick="awSchnellAnlegen('${typ}')">＋ ${escHtml(text)} · ${lwFmtMin(von)}–${lwFmtMin(von + dauer[typ])}</button>`;
    inhalt = `<div class="aw-schnell-hinweis">noch frei: ${z.frei.map(([a, e]) => `${lwFmtMin(a)}–${lwFmtMin(e)}`).join(', ')}</div>`
      + knopf('input', fach.nurZugewiesen ? `${fach.name}-Termin` : `${fach.name}-FaBü`)
      // Lernberatung & Co. werden zugeordnet - Talks gibt es dort nicht.
      + (fach.nurZugewiesen ? '' : knopf('talk', `${fach.name}-Talk`));
  }
  // Eine Veranstaltung laesst sich in jedes Feld eintragen (2026-11-18) - Tag und Block stehen schon drin.
  inhalt += '<div class="aw-schnell-trenner"></div>'
    + '<button type="button" class="aw-schnell-knopf" onclick="awSchnellVeranstaltung()">📌 Veranstaltung eintragen …</button>';
  // Gruppenarbeit = nur der Raum (2026-12-03): auch wenn fuer das Fach keine Zeit mehr frei ist.
  // Vorgeschlagen wird die erste freie Raumzeit im Feld; im Fenster bleibt alles aenderbar.
  _awSchnellRaum = null;
  if ((z.art === 'frei' || z.art === 'voll') && z.raum.length) {
    const [rv, rb] = z.raum[0];
    _awSchnellRaum = { datum, uhrzeit: lwFmtMin(rv), bis: lwFmtMin(rb), subjectId: fach.id };
    inhalt += `<button type="button" class="aw-schnell-knopf" onclick="awSchnellGruppe()">＋ 👥 Gruppenarbeit im ${escHtml(fach.name)}-Fachbüro · ${lwFmtMin(rv)}–${lwFmtMin(rb)}</button>`;
  }
  menue.innerHTML = kopf + inhalt;
  menue.hidden = false;
  // Am Klickpunkt, aber nie aus dem Bild heraus.
  const w = menue.offsetWidth || 220, h = menue.offsetHeight || 120;
  menue.style.left = Math.max(8, Math.min(x, window.innerWidth - w - 8)) + 'px';
  menue.style.top = Math.max(8, y + h > window.innerHeight - 8 ? y - h : y) + 'px';
  const erster = menue.querySelector('button');
  if (erster) erster.focus();
}

function awSchnellZu() {
  const menue = document.getElementById('aw-schnell');
  if (menue) { menue.hidden = true; menue.innerHTML = ''; }
}

let _awSchnellFeld = null;   // { datum, bi } des zuletzt angetippten Felds
function awSchnellVeranstaltung() {
  const f = _awSchnellFeld;
  awSchnellZu();
  if (f) openVeranstaltungNeu({ datumVon: f.datum, von: LW_BLOCKS[f.bi].von, bis: LW_BLOCKS[f.bi].bis });
}
let _awSchnellRaum = null;   // Vorschlag fuer eine Gruppenarbeit im zuletzt angetippten Feld
function awSchnellGruppe() {
  const v = _awSchnellRaum;
  awSchnellZu();
  if (v) openInputSlotModal(v.datum, { ...v, gruppenarbeit: true });
}
function awSchnellAnlegen(typ) {
  const v = _awSchnell;
  awSchnellZu();
  if (!v) return;
  if (typ === 'talk') openTalkingSlotModal({ ...v, dauer: v.dauer.talk, quelle: 'kalender' });
  else openInputSlotModal(v.datum, { ...v, dauer: v.dauer.input });
}

// "Zu erledigen" (2026-12-03) ueber der Admin-Woche: was auf die Lernbegleitung wartet - gezaehlt wie
// in den Listen, zu denen die Knoepfe springen: "Noch zu bewerten" im Talks-Reiter (Standard-Fach),
// LZK-Anfragen unter der Woche und "Zu bewerten" im LZK-Reiter (Standard-Fach, sonst alle).
function awZuErledigen(heute, daten = calData) {
  const fachTalks = subjectsMeta.find(x => x.key === defaultSubjectKey());
  const talks = fachTalks ? talksZuBewerten((daten.slots || [])
    .filter(s => s.typ === 'talk' && s.subjectId === fachTalks.id)
    .map(s => ({ ...s, presenter_username: s.presenterUsername, datum: s.datum + 'T00:00:00' })), heute).length : 0;
  const lzkAnfragen = (daten.lzk || []).filter(l => l.anfrage === 'offen'
    && (me.defaultSubjectId == null || l.subjectId === me.defaultSubjectId)).length;
  const lzkBewerten = lzkOffeneAufgaben(daten.lzk, lzkStandardFach(), calDateStr(heute)).zuBewerten.length;
  return { talks, lzkAnfragen, lzkBewerten };
}
function awZuErledigenHtml() {
  const z = awZuErledigen(new Date());
  const teile = [];
  if (z.talks) teile.push(`<button type="button" class="aw-todo-knopf" onclick="showSubjectTalking(defaultSubjectKey())">✍️ ${z.talks} ${z.talks === 1 ? 'Talk' : 'Talks'} bewerten</button>`);
  if (z.lzkAnfragen) teile.push(`<button type="button" class="aw-todo-knopf" onclick="awZuLzkAnfragen()">📝 ${z.lzkAnfragen} ${z.lzkAnfragen === 1 ? 'LZK-Anfrage' : 'LZK-Anfragen'}</button>`);
  if (z.lzkBewerten) teile.push(`<button type="button" class="aw-todo-knopf" onclick="awZuLzkBewerten()">✍️ ${z.lzkBewerten} LZK bewerten</button>`);
  if (!teile.length) return '';
  return `<div class="mw-naechstes aw-todo"><span class="mw-naechstes-label">Zu erledigen</span>${teile.join('')}</div>`;
}
// Die LZK-Anfragen stehen gleich unter der Woche (cal-invites).
function awZuLzkAnfragen() {
  const el = document.getElementById('cal-invites');
  if (el) el.scrollIntoView({ block: 'start', behavior: 'smooth' });
}
// Der LZK-Reiter oeffnet mit dem Standard-Fach (lzkUeOeffnen); eine alte Suche wuerde die Liste kuerzen.
function awZuLzkBewerten() {
  _lzkUeSuche = '';
  const f = document.getElementById('lzk-ue-suche');
  if (f) f.value = '';
  showView('lzk');
}

function renderAdminWeek() {
  const el = document.getElementById('cal-adminweek');
  if (!el) return;
  if (!me || me.role !== 'admin') { el.innerHTML = ''; return; }

  const monday = lwMonday();
  monday.setDate(monday.getDate() + _awWoche * 7);
  const dayDates = LW_DAY_NAMES.map((_, i) => {
    const d = new Date(monday); d.setDate(monday.getDate() + i); return d;
  });
  const dayStrs = dayDates.map(lwDateStr);
  const weekSlots = (calData.slots || []).filter(s => dayStrs.indexOf(s.datum) !== -1);
  // "Meine Termine": nur die eigenen (auch angelegte Gruppenarbeiten); die Zahlen oben zaehlen
  // weiter alles, und ob ein Feld frei ist, rechnet awFeldZustand() ohnehin mit allen Terminen.
  const ansicht = wocheAnsicht('admin');
  // Vergangene Tage (2026-12-03): fremde Termine, die niemand gebucht hat, fallen weg - da ist nichts
  // mehr zu tun. Eigene bleiben (auch ungebuchte), Gebuchtes bleibt wegen der Namen.
  const heuteIso = calDateStr(new Date());
  const imRaster = (ansicht === 'meine' ? weekSlots.filter(s => s.teacherId === me.userId) : weekSlots)
    .filter(s => s.booked || s.datum >= heuteIso || s.teacherId === me.userId);

  const cells = LW_BLOCKS.map(() => LW_DAY_NAMES.map(() => []));
  const extras = [];
  imRaster.forEach(s => {
    const dayIdx = dayStrs.indexOf(s.datum);
    const start = lwMin(s.uhrzeit);
    const blockIdx = start === null ? -1 : LW_BLOCKS.findIndex(b => start >= lwMin(b.von) && start < lwMin(b.bis));
    if (blockIdx === -1) extras.push(s);
    else cells[blockIdx][dayIdx].push(s);
  });
  cells.forEach(row => row.forEach(list => list.sort((a, b) => (lwMin(a.uhrzeit) ?? 0) - (lwMin(b.uhrzeit) ?? 0))));

  const booked = weekSlots.filter(s => s.booked).length;
  const free = weekSlots.filter(s => !s.booked).length;
  // Teilnahmen = alle Personen, die diese Woche tatsächlich an einem Termin sind
  // (buchende Person + zugesagte/noch offene Eingeladene, ohne Absagen). Eine Gruppenarbeit ist
  // keine Teilnahme (nur der Raum, 2026-12-03).
  const teilnahmen = weekSlots.filter(s => !s.gruppenarbeit).reduce((sum, s) =>
    sum + (s.presenterUsername ? 1 : 0) + (s.coPresenters || []).length
      + (s.invitees || []).filter(iv => iv.status !== 'abgelehnt' && iv.status !== 'angefragt').length, 0);

  const headRow = '<div></div>' + LW_DAY_NAMES.map((name, i) => lwTagKopf(name, dayDates[i], dayStrs[i], _awWoche === 0)).join('');

  const vr = vstRaster(calData.veranstaltungen, dayStrs);
  const blockRows = LW_BLOCKS.map((b, bi) => {
    const { trenner, zebra } = lwZeilenStil(bi);
    return `${trenner}<div class="lw-blockhead${zebra}">${b.label}<span>${b.von}–${b.bis}</span></div>` +
      LW_DAY_NAMES.map((_, di) => {
        // Vergangenes bleibt stumm. Volle Felder und solche hinter der Frist antworten auch -
        // mit dem Grund, warum dort nichts mehr geht.
        const feld = awFeldZustand(dayStrs[di], bi);
        const ruf = `awFeldKlick(event,'${dayStrs[di]}',${bi})`;
        const klasse = feld.art === 'vorbei' ? '' : feld.art === 'frei' ? ' aw-feld aw-feld-frei' : ' aw-feld';
        const attr = feld.art === 'vorbei' ? ''
          : `${feld.art === 'frei' ? ' title="Hier einen Termin anlegen"' : ''} onclick="${ruf}" oncontextmenu="${ruf}"`;
        return `<div class="lw-cell${zebra}${lwTagKlasse(dayStrs[di], _awWoche === 0)}${klasse}${vstBand(vr.block[bi][di], true)}"${attr}>${vr.block[bi][di].map(v => vstChip(v, true)).join('')}${awZelleHtml(cells[bi][di])}</div>`;
      }).join('');
  }).join('');

  const extrasHtml = extras.length ? `<div class="lw-extra">
    <div class="lw-extra-title">Weitere Termine dieser Woche</div>
    ${extras.map(s => `<div style="margin-bottom:3px;">${awChip(s)}</div>`).join('')}
  </div>` : '';

  const fmt = d => `${String(d.getDate()).padStart(2,'0')}.${String(d.getMonth()+1).padStart(2,'0')}.`;
  const andereWoche = _awWoche !== 0;
  el.innerHTML = `<div class="mw-panel${andereWoche ? ' mw-andere-woche' : ''}" style="margin-bottom:14px;">
    <div class="mw-head">
      <div>
        <div class="mw-title">📅 Meine Woche${andereWoche
          ? `<span class="mw-wochenmarke">${escHtml(mwWochenName(_awWoche))}</span>` : ''}</div>
        <div class="mw-sub">${fmt(dayDates[0])}–${fmt(dayDates[4])} · ${booked} gebucht${free ? ` · ${free} frei` : ''} · ${teilnahmen} Teilnahme${teilnahmen === 1 ? '' : 'n'}${andereWoche ? ' – in dieser Woche' : ''}</div>
      </div>
      <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
        ${wocheUmschalter('admin', 'Meine Termine', 'Alle Termine')}
        <span class="mw-nav">
          <button type="button" class="mw-nav-btn" onclick="awWocheWechseln(-1)"
            title="Eine Woche zurück" aria-label="Eine Woche zurück">‹</button>
          <button type="button" class="mw-nav-btn" onclick="awWocheWechseln(1)"
            title="Eine Woche weiter" aria-label="Eine Woche weiter">›</button>
          ${andereWoche ? '<button type="button" class="mw-serie-knopf" onclick="awWocheHeute()">Heute</button>' : ''}
        </span>
        <button class="mw-serie-knopf" id="aw-serien-knopf" type="button" style="display:none;"></button>
        <button class="mw-book-btn" onclick="openInputSlotModal()">+ FaBü-Termin</button>
      </div>
    </div>
    ${awZuErledigenHtml()}
    ${(ansicht === 'meine' && weekSlots.length && !imRaster.length)
      ? '<div class="mw-ansicht-hinweis lw-empty">Diese Woche hast du keine eigenen Termine – „Alle Termine“ zeigt die der anderen.</div>' : ''}
    <div class="lw-grid-wrap"><div class="lw-grid">${headRow}${blockRows}</div></div>
    ${(weekSlots.length || vr.woche.length)
      ? lwLegende(`
           <span>Buchstabe/Farbe = Fach${weekSlots.some(s => s.gruppenarbeit) ? ' – bei 👥 Gruppenarbeit das Fachbüro, in dem sie ist' : ''}</span>
           <span>${lwBadge('talk', 'M', 'var(--md-on-surface-variant)')} ${lwIcon('talk')} Talk – runder Fach-Buchstabe</span>
           <span>${lwBadge('input', 'M', 'var(--md-on-surface-variant)')} ${lwIcon('input')} FaBü – eckiger</span>
           <span><span class="lw-legende-feld ist-frei"></span> frei = noch buchbar · noch Plätze frei = Fachbüro, mitmachen geht</span>
           <span><span class="lw-legende-feld ist-vergeben"></span> vergeben, voll (keine Anmeldung mehr) oder vorbei</span>
           <span><b>von dir</b> = du bist als Lernbegleitung eingetragen</span>
           <span>Name ohne Zeichen = ist dabei – beim FaBü zählt das ab dem Termintag als teilgenommen</span>
           <span><span class="aw-person-fehlt">✗</span> hat unentschuldigt gefehlt (FaBü)</span>
           <span>📋 von dir eingeladen – weiß es noch nicht</span>
           <span>⏳ Talk: wartet auf die Antwort der Schüler:in (von einer Mitschüler:in eingeladen)</span>
           <span>👥 = Anzahl statt Namen, wenn es viele sind</span>
           <span>Termin antippen zeigt alle Namen – beim FaBü trägst du dort Leute ein und aus und vermerkst ab dem Termintag, wer unentschuldigt gefehlt hat.</span>
           <span>Kacheln wie „3 × 15 Min" fassen freie Termine zusammen – gebuchte Reihen (gleiches Thema, direkt hintereinander) stehen als Liste, eine Zeile je Termin.</span>
           <span>Der Ort steht nur da, wenn es nicht der übliche Raum des Fachs ist. An vergangenen Tagen fehlen fremde Termine, die niemand gebucht hat.</span>
           <span>＋ freie Stelle in einem Feld antippen: Termin dort anlegen – Tag, Uhrzeit und noch freie Zeit sind schon eingetragen.</span>
           ${vr.woche.length ? '<span>📌 Veranstaltung – ganze Gruppe: dort wird nichts angelegt; sonst sind nur die Genannten verhindert. Antippen bearbeitet sie.</span>' : ''}
           <span>„Meine Termine“ zeigt nur deine – „Alle Termine“ auch die der anderen Lernbegleitungen.</span>`)
      : '<div class="lw-empty">Diese Woche sind keine Termine angelegt – freie Stelle in einem Feld antippen legt einen an.</div>'}
    <div class="mw-bar" id="aw-actionbar"></div>
    ${extrasHtml}
  </div>`;
  // Auswahl ueberlebt das Neuzeichnen, solange es den Termin noch gibt.
  if (!(calData.slots || []).some(s => s.id === _awPicked)) _awPicked = null;
  awApplyPick();
  lwSerienKnoepfe();
  // Die Wunschliste steht ueber der Woche - sie gehoert zum selben Arbeitsschritt
  // ("was lege ich als naechstes an?") und wird deshalb hier mitgeladen.
  loadWuensche();
}
