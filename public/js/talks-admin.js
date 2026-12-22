// Talks-Reiter der Lernbegleitung: Termine je Fach, Beteiligte bearbeiten, einteilen,
// Talks je Person bewerten ("Noch zu bewerten").

// ── Admin ────────────────────────────────────────────────────────────────────
let talkingAdminSlots = [];
let talkingAdminRoster = [];

async function loadTalkingAdmin() {
  const el = document.getElementById('talking-admin');
  el.innerHTML = '<div style="padding:20px;color:var(--md-on-surface-variant);">Lade…</div>';
  try {
    const [slotsRes, rosterRes, nbRes] = await Promise.all([
      fetch('/api/admin/talking-slots?subject=' + encodeURIComponent(activeSubject)), fetch('/api/classmates'),
      fetch('/api/admin/nachbuchen?subject=' + encodeURIComponent(activeSubject))
    ]);
    talkingAdminSlots = slotsRes.ok ? await slotsRes.json() : [];
    talkingAdminRoster = rosterRes.ok ? await rosterRes.json() : [];
    talkNachbuchen = nbRes.ok ? await nbRes.json() : [];
  } catch(e) {
    el.innerHTML = '<div style="padding:20px;color:var(--md-error);">Fehler beim Laden.</div>';
    return;
  }
  renderTalkingAdmin();
  reiterZahlenNachladen();
}

function renderTalkingAdmin() {
  const el = document.getElementById('talking-admin');
  const today = new Date(new Date().toDateString());
  const upcoming = talkingAdminSlots
    .filter(s => new Date(s.datum) >= today)
    .sort((a, b) => new Date(a.datum) - new Date(b.datum) || (a.uhrzeit || '').localeCompare(b.uhrzeit || ''));
  const past = talkingAdminSlots
    .filter(s => new Date(s.datum) < today)
    .sort((a, b) => new Date(b.datum) - new Date(a.datum) || (b.uhrzeit || '').localeCompare(a.uhrzeit || ''));
  // Vergangene Termine der letzten 6 Monate offen anzeigen, ältere kollabiert (lange Liste sonst unübersichtlich).
  const sixMonthsAgo = new Date(today);
  sixMonthsAgo.setMonth(sixMonthsAgo.getMonth() - 6);
  const recentPast = past.filter(s => new Date(s.datum) >= sixMonthsAgo);
  const olderPast = past.filter(s => new Date(s.datum) < sixMonthsAgo);

  const renderSlotCard = (s) => {
    const booked = !!s.session_id;
    return `
      <div class="stat-card" style="margin-bottom:10px;">
        <div style="display:flex;justify-content:space-between;align-items:start;gap:8px;flex-wrap:wrap;">
          <div>
            <strong>${fmtTalkingDatum(s.datum)}</strong> · ${escHtml(s.uhrzeit || '')} ${escHtml(s.ort || '')} · <span class="pill pill-blue">${escHtml(s.halbjahr)}</span>${talkFormatPille(s)}${s.ausfall ? ' <span class="pill">🤒 fällt aus</span>' : ''}
          </div>
          <div style="display:flex;gap:6px;">
            <button class="btn-icon" onclick="openTalkingSlotEditModal(${s.id})" title="Termin verschieben">✏️</button>
            ${booked ? '' : `<button class="btn-icon red" onclick="deleteTalkingSlot(${s.id})" title="Termin löschen">🗑</button>`}
          </div>
        </div>
        ${booked ? `
          <div style="margin-top:8px;display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
            <span>${s.thema ? `„${escHtml(s.thema)}“` : escHtml(talkName(s))}</span>
            <button class="btn-icon" onclick="openTalkBeteiligte(${s.session_id}, 'talks')" title="Beteiligte bearbeiten / einladen" aria-label="Beteiligte bearbeiten / einladen">👥</button>
            <button class="btn-icon red" onclick="cancelTalkingSession(${s.session_id})" title="Buchung stornieren">🗑</button>
          </div>
          <div class="tzb-karte">${talkKarteHtml(s, today)}</div>
        ` : `<div style="margin-top:8px;display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
            <span style="color:var(--md-on-surface-variant);font-size:13px;">Offen – noch nicht gebucht.</span>
            <button class="btn-sm" onclick="openTalkEinteilen(${s.id}, 'talks')">+ einteilen</button></div>`}
      </div>`;
  };

  const upcomingHtml = upcoming.map(renderSlotCard).join('');
  const recentPastHtml = recentPast.map(renderSlotCard).join('');
  const olderPastHtml = olderPast.map(renderSlotCard).join('');

  // Die Soll-Uebersicht (wer sein Pflicht-Soll schon hat) stand bis 2026-10-14 hier - sie ist in
  // der Halbjahr-Uebersicht enthalten und flog auf Wunsch des Users raus.
  el.innerHTML = `
    ${talkZuBewertenHtml(talkingAdminSlots, _talkZbAuswahl, today, _talkZbHerkunft, _talkBewertetOffen)}
    ${talkNachbuchenHtml(talkNachbuchen)}
    <div class="admin-top" style="margin-top:24px;">
      <div class="admin-title" style="font-size:16px;">📅 Termine verwalten</div>
      <button class="btn-act btn-green" onclick="openTalkingSlotModal()">+ Termin anlegen</button>
      <button class="btn-act btn-outline" onclick="openSubjectSettingsModal()">⚙ Fach-Einstellungen</button>
      <button class="btn-act btn-outline" onclick="loadTalkingAdmin()">↺ Laden</button>
    </div>
    ${talkingAdminSlots.length === 0 ? '<div style="color:var(--md-on-surface-variant);font-size:13px;">Noch keine Termine angelegt.</div>' : `
      <div style="font-weight:700;font-size:13px;margin:12px 0 6px;">Anstehende Termine</div>
      ${upcomingHtml || '<div style="color:var(--md-on-surface-variant);font-size:13px;">Keine anstehenden Termine.</div>'}
      <div style="font-weight:700;font-size:13px;margin:20px 0 6px;">Vergangene Termine</div>
      ${past.length === 0 ? '<div style="color:var(--md-on-surface-variant);font-size:13px;">Keine vergangenen Termine.</div>' : ''}
      ${recentPastHtml}
      ${olderPast.length ? `<details style="margin-top:10px;">
        <summary style="cursor:pointer;font-weight:700;font-size:13px;padding:2px 0;">Ältere Termine (vor mehr als 6 Monaten) – ${olderPast.length}</summary>
        <div style="margin-top:8px;">${olderPastHtml}</div>
      </details>` : ''}
    `}
  `;
}

// Schuljahr läuft 01.08.-31.07. Format "<StartJJ><EndJJ>_<1|2>", z.B. 01.08.2026-31.01.2027 -> "2627_1",
// 01.02.2027-31.07.2027 -> "2627_2" (und folgend für alle weiteren Schuljahre).
// Client-Pendant zu halbjahrForDate() im Server: Datum -> "<StartJJ><EndJJ>_<1|2>".
// null bei fehlendem/ungültigem Datum (dann gilt der Account als "schon immer da").
function halbjahrForDateClient(d) {
  if (!d) return null;
  const dt = (d instanceof Date) ? d : new Date(d);
  if (isNaN(dt)) return null;
  const m = dt.getMonth() + 1, y = dt.getFullYear();
  let startYear, sem;
  if (m >= 8) { startYear = y; sem = 1; }
  else if (m === 1) { startYear = y - 1; sem = 1; }
  else { startYear = y - 1; sem = 2; } // Februar-Juli
  return String(startYear).slice(-2) + String(startYear + 1).slice(-2) + '_' + sem;
}
function currentHalbjahrGuess() {
  return halbjahrForDateClient(new Date());
}

// ── Talk: Beteiligte nachtraeglich bearbeiten (Lernbegleitung) ────────────────
// Die buchende Person bleibt; weitere Vortragende und Zuhoerende setzt die Lernbegleitung frei.
// Die Grenzen des Fachs gelten nur fuer Schueler:innen beim Buchen - hier stehen sie als Hinweis.
// quelle 'talks' = Terminkarten im Talks-Reiter (talkingAdminSlots), 'kalender' = Wochenleiste (calData).
let _tbet = null;
function talkBeteiligteDaten() {
  if (!_tbet) return null;
  if (_tbet.quelle === 'kalender') {
    const s = (calData.slots || []).find(x => x.session_id === _tbet.sessionId);
    return s && { subj: subjectById(s.subjectId), slot: s, datum: s.datum, uhrzeit: s.uhrzeit, thema: s.thema || s.slotThema || '',
      presenter: s.presenterUsername || '', coPresenters: s.coPresenters || [], invitees: s.invitees || [],
      roster: calClassmates || [] };
  }
  const s = (talkingAdminSlots || []).find(x => x.session_id === _tbet.sessionId);
  return s && { subj: subjectByKey(activeSubject), slot: s, datum: s.datum, uhrzeit: s.uhrzeit, thema: s.thema || '',
    presenter: s.presenter_username || '', coPresenters: s.coPresenters || [], invitees: s.invitees || [],
    roster: talkingAdminRoster || [] };
}
function openTalkBeteiligte(sessionId, quelle) {
  _tbet = { sessionId, quelle };
  document.getElementById('tbet-error').style.display = 'none';
  // Das Kaestchen lebt im festen Markup - ohne Zuruecksetzen bliebe es vom letzten Talk
  // ausgeschaltet, und beim naechsten Austausch flöge die bisherige Person ungewollt ganz raus.
  document.getElementById('tbet-alt-bleibt').checked = true;
  document.getElementById('tbet-suche').value = '';
  talkBeteiligteRender();
  openModal('modal-talk-beteiligte');
}
function talkBeteiligteRender() {
  const d = talkBeteiligteDaten();
  if (!d) { closeModal('modal-talk-beteiligte'); return; }
  const g = talkGrenzen(d.subj, d.slot);
  // Ein anderes Format hat eigene Grenzen (2026-12-03) - dann gelten sie fuer diesen Termin.
  const grenzenVon = d.slot && d.slot.minVortragende != null ? 'an diesem Termin' : 'im Fach';
  document.getElementById('tbet-info').textContent =
    [fmtTalkingDatum(d.datum), d.uhrzeit, d.thema ? '„' + d.thema + '“' : ''].filter(Boolean).join(' · ');
  const zustand = x => x.attendedStatus === 'erledigt' ? '✓ bewertet' : x.attendedStatus === 'nicht_erledigt' ? '✗ gefehlt'
    : x.status === 'angenommen' ? '' : x.status === 'abgelehnt' ? 'abgesagt' : x.status === 'angefragt' ? 'fragt an' : '⏳ noch keine Antwort';
  // Bewertete Zeilen nicht entfernen - daran haengen Flammen (erst die Bewertung zuruecksetzen).
  // Ein ✗ traegt keine, das sperrt nicht (wie der Server).
  const weg = x => x.attendedStatus !== 'erledigt'
    ? ` <button class="btn-icon red" title="Aus dem Talk nehmen" aria-label="${escHtml(x.username)} aus dem Talk nehmen" onclick="talkBeteiligteEntfernen(${x.id})">✕</button>` : '';
  const zeile = (name, text, knopf) => `<div style="display:flex;align-items:center;gap:8px;padding:2px 0;">
      <span>${escHtml(name)}</span>${text ? `<span style="color:var(--md-on-surface-variant);font-size:12px;">${escHtml(text)}</span>` : ''}${knopf || ''}</div>`;
  const dabeiZu = d.invitees.filter(iv => iv.status !== 'abgelehnt' && iv.status !== 'angefragt');
  const nV = (d.presenter ? 1 : 0) + d.coPresenters.length;
  const kopf = (t, n, von, bis) => `<div class="form-label" style="margin-top:6px;">${t} (${n}) <span style="font-weight:500;">· ${grenzenVon} ${von}–${bis}</span></div>`;
  document.getElementById('tbet-liste').innerHTML = `
    <div class="form-group">
      ${kopf('🎤 Vortragende', nV, g.minV, g.maxV)}
      ${d.presenter ? zeile(d.presenter, 'hat gebucht') : ''}
      ${d.coPresenters.map(c => zeile(c.username, zustand(c), weg(c))).join('')}
    </div>
    <div class="form-group">
      ${kopf('👂 Zuhörende', dabeiZu.length, g.minZ, g.maxZ)}
      ${d.invitees.map(iv => zeile(iv.username, zustand(iv), weg(iv))).join('')
        || '<span style="color:var(--md-on-surface-variant);font-size:13px;">Noch niemand.</span>'}
    </div>`;
  // Frisch geoeffnet oder nach einer Aktion: wieder "– Person wählen –" wie vorher.
  document.getElementById('tbet-person').value = '';
  talkBeteiligteOptionen();
  document.getElementById('tbet-alt-zeile').style.display = d.presenter ? 'flex' : 'none';
  document.getElementById('tbet-alt-text').textContent = `Beim Austauschen der buchenden Person trägt ${d.presenter || 'sie'} weiter mit vor`;
  const drueber = nV > g.maxV || dabeiZu.length > g.maxZ;
  document.getElementById('tbet-hinweis').textContent =
    'Wer schon dabei ist, wechselt mit „trägt vor“ / „hört zu“ die Rolle; „bucht“ macht die Person zur buchenden (sie verwaltet dann die Einladungen). Neu Eingetragene gelten als dabei und sehen den Termin mit dem Hinweis „Deine Lernbegleitung hat dich eingeladen“.'
    + (drueber ? ' Mehr als im Fach vorgesehen – für die Lernbegleitung ist das erlaubt.' : '');
}
// Die Auswahlliste "Person hinzufuegen oder umsetzen", gefiltert nach dem Suchfeld darueber
// (Nutzerwunsch 2026-11-04). Bleibt genau eine Person uebrig, ist sie gleich gewaehlt - dann
// reicht ein Klick auf die Rolle.
function talkBeteiligteOptionen() {
  const d = talkBeteiligteDaten();
  const sel = document.getElementById('tbet-person');
  if (!d || !sel) return;
  const rolleVon = {};
  d.coPresenters.forEach(c => { rolleVon[c.username] = 'trägt vor'; });
  d.invitees.forEach(iv => { rolleVon[iv.username] = iv.status === 'abgelehnt' ? 'hat abgesagt' : 'hört zu'; });
  personenOptionen(sel, d.roster.filter(p => p.username !== d.presenter),
    document.getElementById('tbet-suche').value, p => rolleVon[p.username] ? ' (' + rolleVon[p.username] + ')' : '');
}
// Auswahlliste mit Suchfeld davor ("Beteiligte", "Talk einteilen"): bleibt genau eine Person
// uebrig, ist sie gleich gewaehlt; eine passende alte Wahl bleibt stehen. zusatz(p) haengt z.B.
// die Rolle an den Namen.
function personenOptionen(sel, leute, suchtext, zusatz) {
  const t = String(suchtext || '').trim().toLowerCase();
  const passend = leute.filter(p => !t || String(p.username || '').toLowerCase().includes(t));
  const vorher = sel.value;
  sel.innerHTML = (passend.length === 1 ? ''
    : `<option value="">${t && !passend.length ? '– niemand gefunden –' : '– Person wählen –'}</option>`) +
    passend.map(p => `<option value="${p.id}">${escHtml(p.username)}${zusatz ? zusatz(p) : ''}</option>`).join('');
  sel.value = passend.length === 1 ? String(passend[0].id)
    : passend.some(p => String(p.id) === vorher) ? vorher : '';
}

// ── Talk einteilen (Wunsch einer Kollegin, 2026-11-18) ────────────────────────────
// Ein freier Talk-Termin: die Lernbegleitung bestimmt, wer ihn haelt - damit ist er fest vergeben
// und kann nicht mehr von anderen gebucht werden. Gleich danach oeffnet "Beteiligte", um weitere
// Vortragende und Zuhoerende fest einzutragen (die gelten als dabei, ohne Zusage).
let _tein = null;   // { slotId, quelle: 'kalender' | 'talks' }
function talkEinteilenSlot() {
  if (!_tein) return null;
  return ((_tein.quelle === 'kalender' ? calData.slots : talkingAdminSlots) || []).find(x => x.id === _tein.slotId) || null;
}
function openTalkEinteilen(slotId, quelle) {
  _tein = { slotId, quelle };
  const s = talkEinteilenSlot();
  if (!s) return;
  const subj = quelle === 'kalender' ? subjectById(s.subjectId) : subjectByKey(activeSubject);
  document.getElementById('tein-titel').textContent = `🎤 ${subj.name}-${talkName(s)} einteilen`;
  document.getElementById('tein-info').textContent = [fmtTalkingDatum(s.datum), s.uhrzeit, s.ort].filter(Boolean).join(' · ');
  // Ein ausgeschriebenes Thema steht schon drin (aenderbar).
  document.getElementById('tein-thema').value = s.slotThema || '';
  document.getElementById('tein-suche').value = '';
  document.getElementById('tein-person').value = '';
  document.getElementById('tein-error').style.display = 'none';
  talkEinteilenOptionen();
  openModal('modal-talk-einteilen');
}
function talkEinteilenOptionen() {
  const sel = document.getElementById('tein-person');
  if (!sel || !_tein) return;
  personenOptionen(sel, (_tein.quelle === 'kalender' ? calClassmates : talkingAdminRoster) || [],
    document.getElementById('tein-suche').value);
}
async function submitTalkEinteilen() {
  const fehler = document.getElementById('tein-error');
  const zeige = t => { fehler.textContent = t; fehler.style.display = t ? 'block' : 'none'; };
  zeige('');
  if (!_tein) return;
  const userId = parseInt(document.getElementById('tein-person').value);
  if (!userId) return zeige('Bitte wählen, wer den Talk hält.');
  const thema = document.getElementById('tein-thema').value.trim();
  if (!thema) return zeige('Bitte ein Thema angeben.');
  const r = await fetch(`/api/admin/talking-slots/${_tein.slotId}/einteilen`, {
    method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify({ userId, thema })
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) return zeige(d.error || 'Fehler beim Einteilen.');
  const quelle = _tein.quelle;
  closeModal('modal-talk-einteilen');
  if (quelle === 'kalender') await loadCalendar(); else await talkingAdminAktualisieren();
  // Gleich weiter: wer traegt mit vor, wer hoert zu.
  openTalkBeteiligte(d.sessionId, quelle);
}
function talkBeteiligteFehler(t) {
  const el = document.getElementById('tbet-error');
  el.textContent = t; el.style.display = t ? 'block' : 'none';
}
async function talkBeteiligteNeuLaden() {
  // Im Talks-Reiter ohne "Lade…" dazwischen: die Ansicht springt nicht, und ein unter
  // "Noch zu bewerten" aufgeklappter Talk bleibt offen - mit den neuen Personen darin.
  if (_tbet.quelle === 'kalender') await loadCalendar(); else await talkingAdminAktualisieren();
  // Erledigt - fuer die naechste Person wieder die ganze Liste.
  document.getElementById('tbet-suche').value = '';
  talkBeteiligteRender();
}
async function talkBeteiligteSetzen(rolle) {
  talkBeteiligteFehler('');
  const id = parseInt(document.getElementById('tbet-person').value);
  if (!id) return talkBeteiligteFehler('Bitte erst eine Person wählen.');
  const r = await fetch(`/api/admin/talking-sessions/${_tbet.sessionId}/assign`, {
    method: 'POST', headers: {'Content-Type':'application/json'},
    body: JSON.stringify({ studentIds: [id], rolle })
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) return talkBeteiligteFehler(d.error || 'Fehler beim Eintragen.');
  await talkBeteiligteNeuLaden();
  if ((d.conflicts || []).length) talkBeteiligteFehler(d.conflicts.map(c => `${c.username}: ${c.reason}`).join(' · '));
}
async function talkBuchendeSetzen() {
  talkBeteiligteFehler('');
  const id = parseInt(document.getElementById('tbet-person').value);
  if (!id) return talkBeteiligteFehler('Bitte erst eine Person wählen.');
  const r = await fetch(`/api/admin/talking-sessions/${_tbet.sessionId}/presenter`, {
    method: 'POST', headers: {'Content-Type':'application/json'},
    body: JSON.stringify({ userId: id, altBleibt: document.getElementById('tbet-alt-bleibt').checked })
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) return talkBeteiligteFehler(d.error || 'Fehler beim Austauschen.');
  await talkBeteiligteNeuLaden();
}
async function talkBeteiligteEntfernen(invitationId) {
  talkBeteiligteFehler('');
  if (!(await rueckfrage('Diese Person aus dem Talk nehmen?', { ja: 'Herausnehmen', gefahr: true }))) return;
  const r = await fetch(`/api/admin/talking-invitations/${invitationId}`, { method: 'DELETE' });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) return talkBeteiligteFehler(d.error || 'Fehler beim Entfernen.');
  await talkBeteiligteNeuLaden();
}

// ── Talks bewerten: je Person (Nutzerwunsch 2026-10-14) ───────────────────────────
// Jede vortragende und jede zuhoerende Person hat ihre EIGENE Bewertung: die buchende Person
// an der Buchung (confirm-presented), weitere Vortragende und Zuhoerende an ihrer Einladung
// (confirm-attended). talkPersonen() legt sie fuer einen Termin nebeneinander - fuer die
// Terminkarte und fuer "Noch zu bewerten".
function talkPersonen(s) {
  const leute = [];
  if (s.session_id && s.presenter_username) leute.push({ typ: 'presented', id: s.session_id, uid: s.presenterId,
    name: s.presenter_username, vortrag: true, max: talkMaxFlammen(s, true), status: s.presentedStatus || 'ausstehend',
    pokale: s.pokale || 0, emoji: s.qualityEmoji || null, einladung: null });
  (s.coPresenters || []).forEach(c => leute.push({ typ: 'mitvortrag', id: c.id, uid: c.userId, name: c.username,
    vortrag: true, max: talkMaxFlammen(s, true), status: c.attendedStatus || 'ausstehend', pokale: c.pokale || 0,
    emoji: c.qualityEmoji || null, einladung: c.status }));
  (s.invitees || []).forEach(iv => leute.push({ typ: 'attended', id: iv.id, uid: iv.listenerId, name: iv.username,
    vortrag: false, max: talkMaxFlammen(s, false), status: iv.attendedStatus || 'ausstehend', pokale: iv.pokale || 0,
    emoji: iv.qualityEmoji || null, einladung: iv.status }));
  return leute;
}
// Ist die Person beim Talk dabei, also zu bewerten? Die buchende Person immer; sonst wer
// zugesagt hat oder schon bewertet ist - dieselbe Regel wie in der Soll-Uebersicht.
function talkPersonDabei(p) {
  return p.typ === 'presented' || p.einladung === 'angenommen' || p.status !== 'ausstehend';
}
// Bewertet wird ab dem Termintag (wie Anwesenheit und LZK). Verglichen wird der Kalendertag -
// datum kommt als Zeitstempel der lokalen Mitternacht.
function talkTagErreicht(s, heute) {
  return calDateStr(new Date(s.datum)) <= calDateStr(heute || new Date());
}
function talkFrueher(a, b) {
  return calDateStr(new Date(a.datum)).localeCompare(calDateStr(new Date(b.datum)))
    || (a.uhrzeit || '').localeCompare(b.uhrzeit || '');
}
function talkSpaeter(a, b) { return talkFrueher(b, a); }
// Termine fuer "Noch zu bewerten": gebucht, Termintag erreicht, und mindestens eine Person,
// die dabei ist, hat noch keine Bewertung. Neueste zuerst (Nutzerwunsch 2026-11-05; vorher
// aelteste zuerst wie bei den LZK) - der Talk von eben steht oben.
function talksZuBewerten(slots, heute) {
  return (slots || [])
    .filter(s => s.session_id && !s.ausfall && talkTagErreicht(s, heute)
      && talkPersonen(s).some(p => talkPersonDabei(p) && p.status === 'ausstehend'))
    .sort(talkSpaeter);
}
// Bewertung einer Person als Text (Terminkarte).
function talkBewertungText(p, tagErreicht) {
  if (p.status === 'erledigt')
    return (p.pokale ? '✓ ' + talkingPokalStr(p.pokale, p.max) : '✓ hat stattgefunden') + (p.emoji ? ' ' + p.emoji : '');
  if (p.status === 'nicht_erledigt') return p.vortrag ? '✗ nicht gehalten' : '✗ nicht teilgenommen';
  if (p.einladung === 'abgelehnt') return '✗ abgesagt';
  if (p.einladung === 'eingeladen') return '⏳ noch keine Antwort';
  if (tagErreicht) return '⏳ bewerten';
  return p.typ === 'presented' ? 'hält den Talk' : p.vortrag ? 'trägt mit vor' : '✓ zugesagt';
}
// Aufruf des Bewertungsfensters fuer genau diese Person (fuer ein onclick-Attribut); ihr
// Name steht im Fenstertitel.
function talkRateAufruf(p) {
  return `openTalkingRateModal('${p.typ}', ${p.id}, ${p.max}, ${p.pokale}, ${p.emoji ? `'${p.emoji}'` : 'null'}, '${p.status}', ${escHtml(JSON.stringify(p.name))})`;
}
// Terminkarte im Talks-Reiter: je Person eine Zeile mit ihrer eigenen Bewertung zum Antippen.
// Vorher stand der erste Bewerten-Knopf neben "A & B" und bewertete nur A, und den Pillen der
// Zuhoerenden sah man nicht an, dass sie sich antippen lassen.
function talkKarteHtml(s, heute) {
  const tag = talkTagErreicht(s, heute);
  const leute = talkPersonen(s);
  const zeilen = leute.map(p => {
    const offen = p.status === 'ausstehend' && tag && talkPersonDabei(p);
    const cls = p.status === 'erledigt' ? 'pill-green' : p.status === 'nicht_erledigt' ? 'pill-red'
      : offen ? 'pill-yellow' : 'pill-blue';
    return `<div class="tzb-person">
      <span class="tzb-name">${p.vortrag ? '🎤' : '👂'} ${personKnopf(p.uid, p.name, subjectById(s.subjectId).key, false)}</span>
      <button type="button" class="pill ${cls} tzb-pille" title="${p.vortrag ? 'Vortrag' : 'Teilnahme'} von ${escHtml(p.name)} bewerten"
        onclick="${talkRateAufruf(p)}">${talkBewertungText(p, tag)}</button>
    </div>`;
  });
  if (!leute.some(p => !p.vortrag)) zeilen.push('<div class="tzb-hinweis">Niemand eingeladen</div>');
  return zeilen.join('');
}

// "✍️ Noch zu bewerten" ganz oben im Talks-Reiter (Nutzerwunsch 2026-10-14, wie bei den LZK):
// erst den Talk antippen, dann je Person mit einem Klick bewerten. Darunter, zugeklappt,
// "✅ Bewertet in diesem Halbjahr" - dort findet man einen gerade fertig bewerteten Talk wieder
// (vorher rutschte er weg und war nur unter den vergangenen Terminen zu finden).
// Der gewaehlte Talk bleibt in der Liste stehen, aus der er gewaehlt wurde, bis man ihn wieder
// zuklappt - auch wenn er durch die Bewertung in die andere gehoerte. Sonst verschwaende er
// unter dem Finger, und die letzte Bewertung liesse sich nicht mehr pruefen.
let _talkZbAuswahl = null;
let _talkZbHerkunft = 'offen';          // 'offen' | 'bewertet' - woraus der Talk gewaehlt wurde
// "✅ Bewertet" aufgeklappt? Ueberlebt das Neuzeichnen nach jedem Klick (sonst klappte die Liste
// bei jeder Bewertung zu); nach dem Neuladen der Seite wieder zu - wie bei den LZK.
let _talkBewertetOffen = false;
// Fertig bewertete Talks dieses Halbjahres (nach Datum): Termintag erreicht, niemand, der dabei
// ist, mehr offen. Neueste zuerst.
function talksBewertet(slots, heute) {
  const hj = halbjahrForDateClient(heute || new Date());
  return (slots || [])
    .filter(s => s.session_id && !s.ausfall && talkTagErreicht(s, heute) && halbjahrForDateClient(new Date(s.datum)) === hj
      && !talkPersonen(s).some(p => talkPersonDabei(p) && p.status === 'ausstehend'))
    .sort(talkSpaeter);
}
function talkZuBewertenHtml(slots, auswahl, heute, herkunft, bewertetOffen) {
  const offen = talksZuBewerten(slots, heute);
  const fertig = talksBewertet(slots, heute);
  const sel = auswahl ? (slots || []).find(s => s.session_id === auswahl) || null : null;
  const imUnten = !!sel && herkunft === 'bewertet';
  const imOben = !!sel && !imUnten;
  const hat = (liste, x) => liste.some(y => y.session_id === x.session_id);
  const oben = imUnten ? offen.filter(x => x.session_id !== sel.session_id)
    : (imOben && !hat(offen, sel)) ? [...offen, sel].sort(talkSpaeter) : offen;
  const unten = imOben ? fertig.filter(x => x.session_id !== sel.session_id)
    : (imUnten && !hat(fertig, sel)) ? [...fertig, sel].sort(talkSpaeter) : fertig;
  const kopf = `<h3 class="lzk-ue-kopf">✍️ Noch zu bewerten <span class="pill">${offen.length}</span></h3>
    <div class="lzk-ue-erkl">Ab dem Termintag. Talk antippen, dann je Person: ✗ nicht gehalten bzw. nicht teilgenommen · 🤒 herausnehmen – krank, entschuldigt oder falsch eingetragen (zählt nicht, kein ✗) · ○ hat stattgefunden, ohne Flamme · 🔥 bis 🔥🔥🔥🔥 (Zuhören bis 🔥🔥) hat stattgefunden. Nochmal tippen setzt zurück; ✎ öffnet alle Angaben (Emoji).</div>`;
  const obenHtml = oben.length ? oben.map(s => talkZbTalkHtml(s, s.session_id === auswahl, 'offen')).join('')
    : '<div class="lzk-ue-leer">Nichts zu bewerten.</div>';
  const untenHtml = !unten.length ? '' : `<details class="lzk-ue-bewertet"${(bewertetOffen || imUnten) ? ' open' : ''} ontoggle="talkBewertetUmschalten(this.open)">
      <summary>✅ Bewertet in diesem Halbjahr <span class="pill">${fertig.length}</span></summary>
      <div class="lzk-ue-erkl">Neueste zuerst – antippen, um eine Bewertung zu ändern.</div>
      ${unten.map(s => talkZbTalkHtml(s, s.session_id === auswahl, 'bewertet')).join('')}
    </details>`;
  return kopf + obenHtml + untenHtml;
}
function talkBewertetUmschalten(auf) {
  _talkBewertetOffen = !!auf;
  // Zugeklappt, waehrend ein Talk daraus offen war: der ist dann auch abgewaehlt - sonst
  // oeffnete das naechste Neuzeichnen die Liste gleich wieder.
  if (!auf && _talkZbHerkunft === 'bewertet') _talkZbAuswahl = null;
}
function talkZbTalkHtml(s, offen, herkunft) {
  const leute = talkPersonen(s);
  const dabei = leute.filter(talkPersonDabei);
  const nOffen = dabei.filter(p => p.status === 'ausstehend').length;
  const vortragende = leute.filter(p => p.vortrag).map(p => escHtml(p.name)).join(' & ');
  const tag = new Date(s.datum).toLocaleDateString('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit' });
  const knopf = `<button type="button" class="tzb-talk${offen ? ' aktiv' : ''}" aria-expanded="${offen}" onclick="talkZbWaehlen(${s.session_id}, '${herkunft === 'bewertet' ? 'bewertet' : 'offen'}')">
      <span class="tzb-wann">${escHtml(tag)}${s.uhrzeit ? ' · ' + escHtml(s.uhrzeit) : ''}</span>
      <span class="tzb-was">${s.bezeichnung ? `<b>${escHtml(s.bezeichnung)}</b> · ` : ''}${s.thema ? `„${escHtml(s.thema)}“ · ` : ''}🎤 ${vortragende}</span>
      <span class="pill ${nOffen ? 'pill-yellow' : 'pill-green'}">${nOffen ? nOffen + ' offen' : '✓ alle bewertet'}</span>
    </button>`;
  if (!offen) return knopf;
  // Wer auf die Einladung nie geantwortet hat, steht mit eigenen Knoepfen dabei (vorher nur
  // als Hinweis "unten an der Terminkarte bewerten" - Wunsch des Users 2026-10-14). Zaehlt
  // nicht zu "offen": ohne Zusage muss niemand bewertet werden. Absagen bleiben draussen.
  const zeigen = leute.filter(p => talkPersonDabei(p) || p.einladung === 'eingeladen');
  // Fehlt jemand oder ist zu viel eingetragen, laesst sich das gleich hier richten
  // (Nutzerwunsch 2026-11-05) - dasselbe Fenster wie 👥 an der Terminkarte. Hat der Talk
  // entschuldigt nicht stattgefunden, kommt er ganz weg (nur unter "Noch zu bewerten" - unter
  // "Bewertet" ist immer schon jemand bewertet, dann ginge es ohnehin nicht).
  const loeschen = herkunft === 'bewertet' ? ''
    : `<button type="button" class="btn-sm loeschen" onclick="talkZbLoeschen(${s.id})">🗑 Termin löschen</button>`;
  return knopf + `<div class="tzb-personen">${zeigen.map(talkZbPersonHtml).join('')}
    <div class="tzb-aktionen"><button type="button" class="btn-sm" onclick="openTalkBeteiligte(${s.session_id}, 'talks')">👥 Beteiligte bearbeiten</button>${loeschen}</div>
  </div>`;
}
// "🗑 Termin löschen" (Nutzerwunsch 2026-11-05): ein Talk, der entschuldigt nicht stattgefunden
// hat, verschwindet ganz - Termin, Buchung und Einladungen; er zaehlt fuer niemanden. Ist schon
// jemand bewertet, bleibt er (der Server prueft dasselbe) - sonst gingen Flammen still verloren.
// grund: ein Satz davor, wenn das Loeschen aus 🤒 kommt ("... sonst traegt niemand vor").
// eigene (2026-12-20, ebenfalls aus 🤒): die Angabe der buchenden Person selbst (✗, ○, Flammen)
// sperrt nicht - sie geht mit weg (Server: ?mitBewertung=1); die der anderen schuetzt weiter.
async function talkZbLoeschen(slotId, grund, eigene) {
  const s = (talkingAdminSlots || []).find(x => x.id === slotId);
  if (!s) return;
  const leute = talkPersonen(s);
  if (leute.some(p => p.status !== 'ausstehend' && !(eigene && p.typ === 'presented'))) {
    meldung((grund ? grund + '\n\n' : '') + 'Hier ist schon jemand bewertet – erst die Bewertungen zurücksetzen (nochmal tippen), dann löschen.', 'fehler');
    return;
  }
  const buchend = eigene ? leute.find(p => p.typ === 'presented') : null;
  const mitWeg = buchend && talkBewertungKurz(buchend) ? `Die Bewertung von ${buchend.name} (${talkBewertungKurz(buchend)}) geht mit weg. ` : '';
  // Wer dabei war, steht seit 2026-11-25 als Haken für "Bitte neu buchen" im Fenster.
  stornoFragen({
    titel: '🗑 Termin löschen',
    info: (grund ? grund + ' ' : '') + mitWeg + `Talk am ${fmtTalkingDatum(s.datum)}${s.uhrzeit ? ' um ' + s.uhrzeit : ''}${s.thema ? ' „' + s.thema + '“' : ''} ganz löschen? `
      + 'Termin, Buchung und Einladungen sind danach weg – der Talk zählt für niemanden. Das lässt sich nicht rückgängig machen.',
    personen: nbPersonen(s).map(p => ({ ...p, an: p.vortrag && p.dabei })),
    ok: 'Löschen',
    senden: ids => fetch(`/api/admin/talking-slots/${slotId}?mitBuchung=1${eigene ? '&mitBewertung=1' : ''}`,
      { method: 'DELETE', headers: NB_JSON, body: JSON.stringify({ nachbuchen: ids }) }),
    danach: async () => {
      if (_talkZbAuswahl === s.session_id) _talkZbAuswahl = null;
      await talkingAdminAktualisieren();
    },
  });
}
// Kurzform einer Bewertung fuer "geht mit weg": Flammen oder ○ (mit Emoji) - '' ohne Bewertung
// (auch beim ✗: das traegt nie Flammen und soll beim Herausnehmen ja gerade verschwinden).
function talkBewertungKurz(p) {
  if (p.status !== 'erledigt') return '';
  return (p.pokale ? '🔥'.repeat(p.pokale) : '○') + (p.emoji ? ' ' + p.emoji : '');
}
// 🤒 herausnehmen (Wunsch einer Kollegin 2026-11-18; seit 2026-12-20 fuer jeden Grund: krank,
// entschuldigt oder falsch eingetragen) - wie das × beim Fachbuero: die Person kommt aus dem
// Talk, ohne ✗ und ohne Spur; der Talk zaehlt fuer sie nicht, ihre Pflicht bleibt offen. Seit
// 2026-12-20 auch nach einer Bewertung - die geht dann mit weg, das Fenster bzw. der Hinweis sagt es.
//  - Zuhoerende: sofort, ohne Fenster, mit "↩ Rückgängig" im Hinweis (talkZbZuhoerendeRaus).
//  - weitere Vortragende: Fenster mit Haken "Bitte neu buchen" (vorgehakt, seit 2026-11-25).
//  - die buchende Person gibt die Buchung an die erste weitere vortragende Person ab (Server:
//    .../entschuldigt); traegt sonst niemand vor, faellt der Talk aus - dann das Loeschen.
async function talkZbEntschuldigt(typ, id) {
  let p = null, s = null;
  (talkingAdminSlots || []).some(x => (p = talkPersonen(x).find(y => y.typ === typ && y.id === id)) && (s = x));
  if (!p || !s) return;
  if (typ === 'attended') return talkZbZuhoerendeRaus(p);
  const kurz = talkBewertungKurz(p);
  const mitWeg = kurz ? ` Die Bewertung (${kurz}) geht mit weg.` : '';
  let info, url, method;
  if (typ === 'presented') {
    // Nachfolge wie auf dem Server: die erste weitere vortragende Person, die zugesagt hat oder
    // schon bewertet ist (coPresenters kommt nach Einladung sortiert, ohne Absagen).
    const nach = (s.coPresenters || []).find(c => c.status === 'angenommen' || c.attendedStatus !== 'ausstehend');
    if (!nach) return talkZbLoeschen(s.id, `${p.name} kommt heraus, und sonst trägt niemand vor – der Talk fällt aus.`, true);
    info = `${nach.username} übernimmt die Buchung (mit der eigenen Bewertung). `
      + `${p.name} kommt aus dem Talk – ohne ✗, der Talk zählt für ${p.name} nicht.` + mitWeg;
    url = `/api/admin/talking-sessions/${id}/entschuldigt`; method = 'POST';
  } else {
    info = `${p.name} kommt aus diesem Talk – ohne ✗, der Talk zählt für ${p.name} nicht.` + mitWeg;
    url = `/api/admin/talking-invitations/${id}`; method = 'DELETE';
  }
  stornoFragen({
    titel: `🤒 ${p.name} aus dem Talk nehmen`,
    info,
    personen: s.zaehlt === false ? [] : [{ uid: p.uid, name: p.name, vortrag: p.vortrag, dabei: true, an: p.vortrag }],
    ok: 'Herausnehmen',
    senden: ids => fetch(url, { method, headers: NB_JSON,
      body: JSON.stringify({ nachbuchen: ids.length > 0, mitBewertung: !!kurz }) }),
    danach: () => talkingAdminAktualisieren(),
  });
}
// Zuhoerende heraus ohne Fenster (2026-12-20): danach ein Hinweis mit "↩ Rückgängig" - der
// Server stellt die Zeile dann genau wieder her (Zusage, Bewertung, Emoji). Ohne "Bitte neu
// buchen" (bei Zuhoerenden war der Haken ohnehin nicht gesetzt). Ein zweites Tippen, solange
// das erste laeuft, zaehlt nicht - sonst kaeme "Nicht gefunden".
const _talkZbRaus = new Set();
async function talkZbZuhoerendeRaus(p) {
  if (_talkZbRaus.has(p.id)) return;
  _talkZbRaus.add(p.id);
  let r = null, d = {};
  try {
    r = await fetch(`/api/admin/talking-invitations/${p.id}`,
      { method: 'DELETE', headers: NB_JSON, body: JSON.stringify({ mitBewertung: true }) });
    d = await r.json().catch(() => ({}));
    if (r.ok) await talkingAdminAktualisieren();
  } catch (e) { /* r bleibt null - Meldung unten */ } finally { _talkZbRaus.delete(p.id); }
  if (!r || !r.ok) {
    meldung(d.error || (r ? 'Fehler beim Herausnehmen.' : 'Keine Verbindung – bitte nochmal versuchen.'), 'fehler');
    return;
  }
  const kurz = talkBewertungKurz(p);
  const text = `${p.name} ist aus dem Talk genommen${kurz ? ` – die Bewertung (${kurz}) ist mit weg` : ''}.`;
  if (d.rueckgaengig) hinweisMitKnopf(text, '↩ Rückgängig', () => talkZbZurueck(d.rueckgaengig));
  else meldung(text);
}
async function talkZbZurueck(marke) {
  let r = null, d = {};
  try {
    r = await fetch('/api/admin/talking-invitations/zurueck',
      { method: 'POST', headers: NB_JSON, body: JSON.stringify({ marke }) });
    d = await r.json().catch(() => ({}));
  } catch (e) { /* r bleibt null - Meldung unten */ }
  if (!r || !r.ok) {
    meldung(d.error || (r ? 'Rückgängig hat nicht geklappt.' : 'Keine Verbindung – bitte nochmal versuchen.'), 'fehler');
    return;
  }
  await talkingAdminAktualisieren();
}
function talkZbPersonHtml(p) {
  const an = n => n === -1 ? p.status === 'nicht_erledigt' : (p.status === 'erledigt' && p.pokale === n);
  const name = escHtml(p.name);
  const k = (n, text, titel) => `<button type="button" class="lzk-pokal-btn${an(n) ? ' active' : ''}" title="${titel}"`
    + ` aria-label="${name}: ${titel}" aria-pressed="${an(n)}" onclick="talkZbBewerten('${p.typ}', ${p.id}, ${n})">${text}</button>`;
  // ○ = hat stattgefunden, ohne Flamme (Nutzerwunsch 2026-11-05) - vorher nur ueber ✎, und
  // dafuer stand eine eigene Pille "✓ ohne Flamme" am Namen; jetzt zeigt der gedrueckte Knopf es.
  // 🤒 = herausnehmen (2026-11-18, seit 2026-12-20 auch "falsch eingetragen"): kein Bewertungs-
  // Knopf, sondern "aus dem Talk nehmen" - deshalb nie gedrueckt. Bis 2026-12-20 mit Flammen
  // oder ○ gesperrt; jetzt geht die Bewertung mit weg (Fenster bzw. ↩ Rückgängig sagen es).
  const krankTitel = 'herausnehmen – krank, entschuldigt oder falsch eingetragen (zählt nicht, kein ✗)'
    + (p.status === 'erledigt' ? '; die Bewertung geht mit weg' : '');
  const krank = `<button type="button" class="lzk-pokal-btn" title="${krankTitel}" aria-label="${name}: ${krankTitel}"`
    + ` onclick="talkZbEntschuldigt('${p.typ}', ${p.id})">🤒</button>`;
  const knoepfe = [k(-1, '✗', p.vortrag ? 'nicht gehalten' : 'nicht teilgenommen'), krank,
    k(0, '○', 'hat stattgefunden – ohne Flamme')];
  for (let n = 1; n <= p.max; n++) knoepfe.push(k(n, '🔥'.repeat(n), `hat stattgefunden – ${n} Flamme${n > 1 ? 'n' : ''}`));
  const emoji = p.status === 'erledigt' && p.emoji ? ' ' + p.emoji : '';
  const ohneAntwort = !talkPersonDabei(p)
    ? ' <span class="tzb-zusatz" title="Hat auf die Einladung nicht geantwortet – nur bewerten, wenn sie oder er da war.">· keine Antwort</span>' : '';
  return `<div class="tzb-person">
    <span class="tzb-name">${p.vortrag ? '🎤' : '👂'} ${name}${emoji}${ohneAntwort}</span>
    <span class="tzb-knoepfe">${knoepfe.join('')}<button type="button" class="btn-icon" title="Alle Angaben" aria-label="${name}: alle Angaben" onclick="${talkRateAufruf(p)}">✎</button></span>
  </div>`;
}
function talkZbWaehlen(sessionId, herkunft) {
  // Nochmal antippen klappt wieder zu.
  if (_talkZbAuswahl === sessionId) _talkZbAuswahl = null;
  else { _talkZbAuswahl = sessionId; _talkZbHerkunft = herkunft === 'bewertet' ? 'bewertet' : 'offen'; }
  renderTalkingAdmin();
}
// Ein Klick bewertet eine Person; derselbe Klick nochmal setzt sie zurueck auf "ausstehend"
// (wie lzkBewerten). Das Emoji bleibt dabei stehen - es wird nicht mitgeschickt.
async function talkZbBewerten(typ, id, n) {
  let p = null;
  (talkingAdminSlots || []).some(s => (p = talkPersonen(s).find(x => x.typ === typ && x.id === id)));
  const schonSo = p && (n === -1 ? p.status === 'nicht_erledigt' : (p.status === 'erledigt' && p.pokale === n));
  const body = schonSo ? { status: 'ausstehend', pokale: 0 }
    : n === -1 ? { status: 'nicht_erledigt', pokale: 0 } : { status: 'erledigt', pokale: n };
  const url = typ === 'presented' ? `/api/admin/talking-sessions/${id}/confirm-presented`
    : `/api/admin/talking-invitations/${id}/confirm-attended`;
  const r = await fetch(url, { method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify(body) });
  if (!r.ok) { const d = await r.json().catch(() => ({})); meldung(d.error || 'Fehler beim Bewerten.', 'fehler'); return; }
  await talkingAdminAktualisieren();
}
// Neu laden ohne "Lade…" dazwischen: nach einer Bewertung bleibt die Ansicht stehen (kein
// Springen nach oben, die Auswahl unter "Noch zu bewerten" bleibt).
async function talkingAdminAktualisieren() {
  try {
    const [r, nb] = await Promise.all([fetch('/api/admin/talking-slots?subject=' + encodeURIComponent(activeSubject)),
      fetch('/api/admin/nachbuchen?subject=' + encodeURIComponent(activeSubject))]);
    if (r.ok) talkingAdminSlots = await r.json();
    if (nb.ok) talkNachbuchen = await nb.json();
  } catch (e) { /* der alte Stand bleibt stehen */ }
  renderTalkingAdmin();
  reiterZahlenNachladen();
}

let _talkingRateModal = {};
function openTalkingRateModal(type, id, maxPokale, currentPokale, currentEmoji, currentStatus, name) {
  _talkingRateModal = { type, id, pokale: currentPokale || 0, emoji: currentEmoji || null };
  // 'mitvortrag' = weitere vortragende Person: bewertet wie ein Vortrag (bis 4 Flammen),
  // gespeichert an ihrer Einladung (confirm-attended). Mit Namen im Titel: bewertet wird
  // immer genau EINE Person - beim gemeinsamen Talk jede fuer sich.
  const vortrag = type === 'presented' || type === 'mitvortrag';
  document.getElementById('trate-modal-title').textContent =
    (vortrag ? '🎤 Vortrag bewerten' : '👂 Teilnahme bewerten') + (name ? ' – ' + name : '');
  document.getElementById('trate-modal-status-no').textContent = vortrag ? '✗ Nicht gehalten' : '✗ Nicht teilgenommen';
  document.getElementById('trate-modal-status').value = currentStatus || 'ausstehend';
  document.getElementById('trate-modal-pokale').innerHTML = Array.from({ length: maxPokale + 1 }, (_, v) =>
    `<button class="lzk-pokal-btn ${v === (currentPokale || 0) ? 'active' : ''}" data-v="${v}" onclick="selectTalkingRatePokal(${v})">${v} 🔥</button>`
  ).join('');
  document.getElementById('trate-modal-emojis').innerHTML = TALKING_QUALITY_EMOJIS.map(e =>
    `<button class="lzk-pokal-btn ${e === currentEmoji ? 'active' : ''}" data-e="${e}" onclick="selectTalkingRateEmoji('${e}')" style="font-size:16px;">${e}</button>`
  ).join('');
  openModal('modal-talking-rate');
}

function selectTalkingRatePokal(v) {
  _talkingRateModal.pokale = v;
  document.querySelectorAll('#trate-modal-pokale .lzk-pokal-btn').forEach(b => b.classList.toggle('active', parseInt(b.dataset.v) === v));
  // Eine Flamme heisst: hat stattgefunden (Nutzerwunsch 2026-10-14) - der Status springt mit.
  // Vorher blieb er auf "Ausstehend", und der Talk zaehlte trotz Flammen nirgends.
  if (v > 0) document.getElementById('trate-modal-status').value = 'erledigt';
}
// "Ausstehend" und "nicht gehalten/teilgenommen" tragen keine Flammen - die Knoepfe zeigen
// das gleich, statt dass der Server sie beim Speichern stillschweigend wegnimmt.
function talkRateStatusGeaendert() {
  if (document.getElementById('trate-modal-status').value !== 'erledigt') selectTalkingRatePokal(0);
}

function selectTalkingRateEmoji(e) {
  _talkingRateModal.emoji = (_talkingRateModal.emoji === e) ? null : e;
  document.querySelectorAll('#trate-modal-emojis .lzk-pokal-btn').forEach(b => b.classList.toggle('active', b.dataset.e === _talkingRateModal.emoji));
}

async function saveTalkingRateModal() {
  const status = document.getElementById('trate-modal-status').value;
  const { type, id, pokale, emoji } = _talkingRateModal;
  const url = type === 'presented'
    ? `/api/admin/talking-sessions/${id}/confirm-presented`
    : `/api/admin/talking-invitations/${id}/confirm-attended`;
  const r = await fetch(url, {
    method: 'POST', headers: {'Content-Type':'application/json'},
    body: JSON.stringify({ status, pokale, qualityEmoji: emoji })
  });
  if (!r.ok) { const d = await r.json().catch(() => ({})); meldung(d.error || 'Fehler beim Speichern.', 'fehler'); return; }
  closeModal('modal-talking-rate');
  await talkingAdminAktualisieren();
}
