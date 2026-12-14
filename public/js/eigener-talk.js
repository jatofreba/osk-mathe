// Eigener Talk (Schüler:innen): Mitschüler:innen einladen und ausladen, direkt am Termin.

// ── Eigener Talk (Schüler:innen) ─────────────────────────────────────────────
// Seit 2026-12-09 gibt es fuer Schueler:innen keinen Talks-Reiter mehr: gebucht und geantwortet
// wird in "Meine Woche" und "Mein Kalender", der Stand steht auf der Startseite und in "Mein
// Halbjahr". Das Einzige, was nur der Reiter konnte - am selbst gebuchten Talk weitere Personen
// einladen oder jemanden wieder ausladen -, sitzt jetzt am Termin selbst: "👥 Einladen / ausladen".
// Die Daten kommen frisch aus /api/talking-sessions/mine: nur dort stehen die Einladungs-Ids und
// die Absagen beim Mit-Vortrag, die der Kalender nicht mitliefert.

// Darf ich an diesem Termin (Eintrag aus /api/calendar) einladen und ausladen? Nur die buchende
// Person, nur bei einem Talk (auch einem anderen Format wie Checkout), solange er nicht bewertet,
// nicht ausgefallen und nicht vorbei ist. Was vorbei ist, gehoert der Lernbegleitung.
function eigenerTalkVerwaltbar(s) {
  return !!(s && s.mineAsPresenter && s.typ === 'talk' && s.booked && s.session_id
    && s.presentedStatus === 'ausstehend' && !s.ausfall && !slotVorbei(s));
}
let _eigenerTalk = null;   // { sessionId, subjectId, session, mitschueler, rest, schon, grenzen }
let _eigenerTalkLauf = 0;
async function openEigenerTalk(sessionId, subjectId) {
  const ok = await eigenerTalkLaden(sessionId, subjectId);
  if (ok === 'alt') return;   // inzwischen wurde ein anderer Termin geoeffnet
  if (!ok) { meldung('Dein Talk ließ sich gerade nicht laden.', 'fehler'); return; }
  openModal('modal-talking-invite');
}
// Laedt die Buchung und die Mitschueler:innen und zeichnet das Fenster neu.
// true = geladen, false = Fehler/nicht (mehr) meine Buchung, 'alt' = ueberholt.
async function eigenerTalkLaden(sessionId, subjectId) {
  const lauf = ++_eigenerTalkLauf;
  const subj = subjectById(subjectId);
  let mine, mitschueler;
  try {
    const [mr, cr] = await Promise.all([
      fetch('/api/talking-sessions/mine?subject=' + encodeURIComponent(subj.key)),
      fetch('/api/classmates'),
    ]);
    if (!mr.ok || !cr.ok) return lauf === _eigenerTalkLauf ? false : 'alt';
    [mine, mitschueler] = await Promise.all([mr.json(), cr.json()]);
  } catch (e) { return lauf === _eigenerTalkLauf ? false : 'alt'; }
  if (lauf !== _eigenerTalkLauf) return 'alt';
  // Ein anderes Format, das nicht zaehlt, steht getrennt (formate, 2026-12-03). Wo ich nur MIT
  // vortrage, verwaltet die buchende Person die Liste - das ist nicht "mein" Talk.
  const session = [...(mine.presenting || []), ...((mine.formate || {}).presenting || [])]
    .find(s => s.id === sessionId && !s.alsMitVortrag);
  if (!session) return false;
  _eigenerTalk = { sessionId, subjectId, session, mitschueler: Array.isArray(mitschueler) ? mitschueler : [] };
  eigenerTalkRendern();
  return true;
}
// Oben, wer dabei ist (🎤 trägt mit vor, 👂 hört zu; ✓ zugesagt, ⏳ offen, ✗ abgesagt) - mit ×
// zum Ausladen nach denselben Regeln wie am Server. Darunter die Auswahl fuer weitere Personen,
// begrenzt durch die Grenzen des Termins (talkGrenzen).
function eigenerTalkRendern() {
  const et = _eigenerTalk;
  if (!et) return;
  const s = et.session, subj = subjectById(et.subjectId);
  const offen = s.presentedStatus === 'ausstehend';
  const zeichen = st => st === 'angenommen' ? '✓' : st === 'abgelehnt' ? '✗' : '⏳';
  const weg = c => ` <button type="button" class="aw-btn aw-btn-weg" onclick="uninviteFromSession(${Number(c.id)})" title="${escHtml(c.username)} ausladen" aria-label="${escHtml(c.username)} ausladen">×</button>`;
  const mit = s.coPresenters || [], abgesagt = s.coPresentersAbgesagt || [], zu = s.invitees || [];
  const pillsMit = [
    ...mit.map(c => `<span class="pill pill-purple">🎤 ${escHtml(c.username)} ${zeichen(c.status)}${offen && c.attendedStatus === 'ausstehend' ? weg(c) : ''}</span>`),
    // Absagen sieht nur die buchende Person - mit ×, damit sie die Person danach anders einladen kann.
    ...abgesagt.map(c => `<span class="pill pill-purple" title="hat abgesagt">🎤 ${escHtml(c.username)} ✗${offen ? weg(c) : ''}</span>`)];
  const pillsZu = zu.map(iv => `<span class="pill pill-blue">👂 ${escHtml(iv.username)} ${zeichen(iv.status)}${offen && iv.attendedStatus === 'ausstehend' ? weg(iv) : ''}</span>`);
  const zeile = (titel, pills, leer) => `<div class="form-group">
      <div class="form-label">${titel}</div>
      <div style="display:flex;gap:5px;flex-wrap:wrap;">${pills.length ? pills.join(' ') : `<span style="font-size:13px;color:var(--md-on-surface-variant);">${leer}</span>`}</div>
    </div>`;
  document.getElementById('tinvite-titel').textContent = `👥 ${subj.name}-${talkName(s)}: ${s.thema || ''}`;
  document.getElementById('tinvite-info').textContent =
    `${fmtTalkingDatum(s.datum)} · ${s.uhrzeit || ''}${s.ort ? ' · ' + s.ort : ''}`;
  const mitX = [...pillsMit, ...pillsZu].some(p => p.includes('uninviteFromSession('));
  document.getElementById('tinvite-dabei').innerHTML =
    (pillsMit.length ? zeile('🎤 Trägt mit dir vor', pillsMit, '') : '')
    + zeile('👂 Hört zu', pillsZu, 'Noch niemand eingeladen.')
    + (pillsMit.length || pillsZu.length ? `<div style="font-size:11.5px;color:var(--md-on-surface-variant);margin:-6px 0 12px;">✓ zugesagt · ⏳ noch keine Antwort · ✗ abgesagt${mitX ? ' · × lädt wieder aus' : ''}</div>` : '');
  // Wer schon dabei ist oder abgesagt hat, steht nicht mehr zur Wahl (Absagen erst ausladen,
  // dann neu fragen). Fuer die Grenzen zaehlt, wer dabei ist - Absagen nicht.
  const schonDa = new Set([...zu.map(iv => iv.listenerId), ...mit.map(c => c.userId), ...abgesagt.map(c => c.userId)]);
  et.rest = et.mitschueler.filter(c => !schonDa.has(c.id));
  et.schon = { mit: mit.length, zu: zu.filter(iv => iv.status !== 'abgelehnt').length };
  et.grenzen = talkGrenzen(subj, s);
  const platz = et.grenzen.maxV - 1 - et.schon.mit > 0 || (et.grenzen.maxZ > 0 && et.grenzen.maxZ - et.schon.zu > 0);
  document.getElementById('tinvite-classmates').innerHTML = !offen
    ? '<div class="form-group" style="color:var(--md-on-surface-variant);font-size:13px;">Der Talk ist schon bewertet – ändern kann jetzt nur die Lernbegleitung.</div>'
    : !platz
    ? '<div class="form-group" style="color:var(--md-on-surface-variant);font-size:13px;">Mehr Personen passen nicht in diesen Termin.</div>'
    : !et.rest.length
    ? '<div class="form-group" style="color:var(--md-on-surface-variant);font-size:13px;">Bereits alle Mitschüler:innen eingeladen.</div>'
    : talkAuswahlHtml('tinvite', et.rest, et.grenzen, et.schon);
  document.getElementById('tinvite-ok').style.display = (offen && et.rest.length && platz) ? '' : 'none';
}

async function submitInviteMore() {
  const et = _eigenerTalk;
  if (!et) return;
  const w = talkAuswahlLesen('tinvite', et.grenzen, et.mitschueler.length, et.schon);
  if (w.fehler) { meldung(w.fehler, 'fehler'); return; }
  const r = await fetch(`/api/talking-sessions/${et.sessionId}/invite`, {
    method: 'POST', headers: {'Content-Type':'application/json'},
    body: JSON.stringify({ inviteeIds: w.zu, coPresenterIds: w.mit })
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) { meldung(d.error || 'Fehler beim Einladen.', 'fehler'); return; }
  closeModal('modal-talking-invite');
  calReload();
}

// × im Fenster: ausladen, dann bleibt das Fenster offen und zeigt den neuen Stand.
async function uninviteFromSession(invitationId) {
  const et = _eigenerTalk;
  const s = et && et.session;
  const wer = s && [...(s.invitees || []), ...(s.coPresenters || []), ...(s.coPresentersAbgesagt || [])]
    .find(c => c.id === invitationId);
  if (!(await rueckfrage(`${wer ? wer.username : 'Diese Person'} wirklich wieder ausladen?`, { ja: 'Ausladen', gefahr: true }))) return;
  const r = await fetch(`/api/talking-invitations/${invitationId}`, { method: 'DELETE' });
  if (!r.ok) { const d = await r.json().catch(() => ({})); meldung(d.error || 'Fehler beim Ausladen.', 'fehler'); return; }
  if (et) {
    const ok = await eigenerTalkLaden(et.sessionId, et.subjectId);
    if (ok === false) closeModal('modal-talking-invite');
  }
  calReload();
}
