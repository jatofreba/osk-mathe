// Fach-Einstellungen (Vorgaben je Halbjahr, Grenzen je Talk) und Deadlines.

// Admin: Fach-Einstellungen (Standard-Ort/-Dauer/Pflicht-Mindestanzahl) - wirkt auf den aktuell
// offenen Fach-Talks-Tab (activeSubject). Name/Farbe/Key sind fest, nicht editierbar.
function openSubjectSettingsModal() {
  const subj = subjectByKey(activeSubject);
  document.getElementById('ssettings-title').textContent = `⚙ ${subj.name}-Einstellungen`;
  document.getElementById('ssettings-ort').value = subj.defaultOrt || '';
  document.getElementById('ssettings-dauer').value = subj.defaultDauer || 45;
  document.getElementById('ssettings-dauer-talk').value = subj.defaultDauerTalk || 15;
  const g = talkGrenzen(subj);
  document.getElementById('ssettings-minv').value = g.minV;
  document.getElementById('ssettings-maxv').value = g.maxV;
  document.getElementById('ssettings-minz').value = g.minZ;
  document.getElementById('ssettings-maxz').value = g.maxZ;
  // Auswahl "Gilt für": Fach-Standard + alle Halbjahre, die in den Terminen dieses Fachs
  // vorkommen, plus das laufende Halbjahr und bereits gepflegte Abweichungen.
  const hjSel = document.getElementById('ssettings-hj');
  if (hjSel) {
    const aktuell = currentHalbjahrGuess();
    const known = new Set([aktuell]);
    (talkingAdminSlots || []).forEach(s => { if (s.halbjahr) known.add(String(s.halbjahr).trim()); });
    Object.keys(subj.halbjahrTargets || {}).forEach(hj => known.add(hj));
    const list = [...known].filter(Boolean).sort().reverse();
    hjSel.innerHTML = '<option value="">Standard (alle Halbjahre)</option>' +
      list.map(hj => `<option value="${escHtml(hj)}">Halbjahr ${escHtml(hj)}${hj === aktuell ? ' (aktuell)' : ''}${(subj.halbjahrTargets || {})[hj] ? ' ·  abweichend' : ''}</option>`).join('');
    // Vorbelegt ist das laufende Halbjahr - dort wird im Alltag nachgesteuert.
    hjSel.value = aktuell;
  }
  fillSubjectSettingsTargets();
  document.getElementById('ssettings-error').style.display = 'none';
  openModal('modal-subject-settings');
}

// Zahlenfelder auf das gerade gewählte Halbjahr (bzw. den Fach-Standard) setzen.
function fillSubjectSettingsTargets() {
  const subj = subjectByKey(activeSubject);
  const hjSel = document.getElementById('ssettings-hj');
  const hj = hjSel ? hjSel.value : '';
  document.getElementById('ssettings-pp').value = subjPflichtP(subj, hj);
  document.getElementById('ssettings-op').value = subjOptionalP(subj, hj);
  document.getElementById('ssettings-pz').value = subjPflichtZ(subj, hj);
  document.getElementById('ssettings-oz').value = subjOptionalZ(subj, hj);
  const hasOverride = !!(hj && (subj.halbjahrTargets || {})[hj]);
  const resetBtn = document.getElementById('ssettings-reset');
  if (resetBtn) resetBtn.style.display = hasOverride ? '' : 'none';
  const hint = document.getElementById('ssettings-hj-hint');
  if (hint) hint.textContent = hj
    ? (hasOverride ? ` Für ${hj} gilt aktuell eine eigene Vorgabe.` : ` Änderst du die Zahlen, gilt das nur für ${hj}.`)
    : ' Gilt für alle Halbjahre ohne eigene Vorgabe.';
}
function onSubjectSettingsHalbjahrChange() { fillSubjectSettingsTargets(); }

// Abweichung für ein Halbjahr löschen - danach greift dort wieder der Fach-Standard.
async function resetSubjectHalbjahrTargets() {
  const subj = subjectByKey(activeSubject);
  const hj = document.getElementById('ssettings-hj').value;
  if (!hj || !subj.id) return;
  if (!(await rueckfrage(`Eigene Vorgabe für Halbjahr ${hj} entfernen? Danach gilt dort der Fach-Standard.`, { ja: 'Entfernen', gefahr: true }))) return;
  const r = await fetch(`/api/admin/subjects/${subj.id}`, {
    method: 'POST', headers: {'Content-Type':'application/json'},
    body: JSON.stringify({
      defaultOrt: document.getElementById('ssettings-ort').value.trim(),
      defaultDauer: parseInt(document.getElementById('ssettings-dauer').value) || 45,
      halbjahr: hj, reset: true,
    })
  });
  if (!r.ok) { const d = await r.json().catch(() => ({})); meldung(d.error || 'Fehler beim Zurücksetzen.', 'fehler'); return; }
  if (subj.halbjahrTargets) delete subj.halbjahrTargets[hj];
  fillSubjectSettingsTargets();
}

async function submitSubjectSettings() {
  const errEl = document.getElementById('ssettings-error');
  errEl.style.display = 'none';
  const subj = subjectByKey(activeSubject);
  if (!subj.id) { errEl.textContent = 'Fach nicht gefunden.'; errEl.style.display = 'block'; return; }
  const defaultOrt = document.getElementById('ssettings-ort').value.trim();
  const defaultDauer = parseInt(document.getElementById('ssettings-dauer').value) || 45;
  const defaultDauerTalk = parseInt(document.getElementById('ssettings-dauer-talk').value) || 15;
  const pflichtPraesentieren = parseInt(document.getElementById('ssettings-pp').value);
  const pflichtZuhoeren = parseInt(document.getElementById('ssettings-pz').value);
  const optionalPraesentieren = parseInt(document.getElementById('ssettings-op').value);
  const optionalZuhoeren = parseInt(document.getElementById('ssettings-oz').value);
  let halbjahr = document.getElementById('ssettings-hj').value;
  const zahl = id => parseInt(document.getElementById(id).value);
  const grenzen = { minVortragende: zahl('ssettings-minv'), maxVortragende: zahl('ssettings-maxv'),
                    minZuhoerende: zahl('ssettings-minz'), maxZuhoerende: zahl('ssettings-maxz') };
  const fehler = t => { errEl.textContent = t; errEl.style.display = 'block'; };
  if (Object.values(grenzen).some(v => isNaN(v))) return fehler('Bitte bei „Je Talk“ alle vier Zahlen angeben.');
  if (grenzen.minVortragende < 1 || grenzen.maxVortragende > 4 || grenzen.minVortragende > grenzen.maxVortragende)
    return fehler('Vortragende: mindestens 1, höchstens 4 – und min nicht über max.');
  if (grenzen.minZuhoerende < 1 || grenzen.minZuhoerende > grenzen.maxZuhoerende)
    return fehler('Zuhörende: mindestens 1 – und min nicht über max.');
  // Vorbelegt ist das laufende Halbjahr. Hat es noch keine eigene Vorgabe und sind die Zahlen
  // unveraendert (z.B. nur Ort oder Grenzen geaendert), bleibt es beim Fach-Standard - sonst
  // legte schon dieses Speichern eine eigene Vorgabe an, und spaetere Aenderungen am Standard
  // kaemen in diesem Halbjahr nicht mehr an.
  if (halbjahr && !(subj.halbjahrTargets || {})[halbjahr]
      && pflichtPraesentieren === subjPflichtP(subj, '') && pflichtZuhoeren === subjPflichtZ(subj, '')
      && optionalPraesentieren === subjOptionalP(subj, '') && optionalZuhoeren === subjOptionalZ(subj, '')) {
    halbjahr = '';
  }
  const r = await fetch(`/api/admin/subjects/${subj.id}`, {
    method: 'POST', headers: {'Content-Type':'application/json'},
    body: JSON.stringify({ defaultOrt, defaultDauer, defaultDauerTalk, pflichtPraesentieren, pflichtZuhoeren,
                           optionalPraesentieren, optionalZuhoeren, halbjahr, ...grenzen })
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) { errEl.textContent = d.error || 'Fehler beim Speichern.'; errEl.style.display = 'block'; return; }
  // Ort/Dauer und die Grenzen je Talk gelten immer fach-weit; die Vorgaben je nach Auswahl
  // als Standard oder Halbjahr.
  Object.assign(subj, { defaultOrt, defaultDauer, defaultDauerTalk, ...grenzen });
  if (halbjahr) {
    subj.halbjahrTargets = subj.halbjahrTargets || {};
    subj.halbjahrTargets[halbjahr] = { pflichtPraesentieren, pflichtZuhoeren, optionalPraesentieren, optionalZuhoeren };
  } else {
    Object.assign(subj, { pflichtPraesentieren, pflichtZuhoeren, optionalPraesentieren, optionalZuhoeren });
  }
  closeModal('modal-subject-settings');
}

// Admin: Deadline eintragen/löschen
function openDeadlineModal(presetDate) {
  document.getElementById('dl-datum').value = presetDate || calSelected || calDateStr(new Date());
  document.getElementById('dl-titel').value = '';
  document.getElementById('dl-error').style.display = 'none';
  openModal('modal-deadline');
}
async function submitDeadline() {
  const errEl = document.getElementById('dl-error'); errEl.style.display = 'none';
  const datum = document.getElementById('dl-datum').value;
  const titel = document.getElementById('dl-titel').value.trim();
  if (!datum || !titel) { errEl.textContent = 'Bitte Datum und Titel angeben.'; errEl.style.display = 'block'; return; }
  const r = await fetch('/api/admin/deadlines', {
    method:'POST', headers:{'Content-Type':'application/json'},
    body: JSON.stringify({ datum, titel })
  });
  const d = await r.json().catch(()=>({}));
  if (!r.ok) { errEl.textContent = d.error || 'Fehler.'; errEl.style.display = 'block'; return; }
  closeModal('modal-deadline');
  loadCalendar();
}
async function deleteDeadline(id) {
  if (!(await rueckfrage('Deadline wirklich löschen?', { ja: 'Löschen', gefahr: true }))) return;
  const r = await fetch(`/api/admin/deadlines/${id}`, { method:'DELETE' });
  if (!r.ok) { meldung('Fehler beim Löschen.', 'fehler'); return; }
  loadCalendar();
}
