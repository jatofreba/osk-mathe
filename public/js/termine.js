// Termine der Lernbegleitung: Fachbüro und Talk-Termine anlegen/bearbeiten (höchstens 8 Wochen
// im Voraus), einteilen, löschen/stornieren, "Termine verwalten", Ausfall.

// Admin: Fachbüro-Termin freischalten
function toggleInputRecurring() {
  const c = document.getElementById('islot-recurring').checked;
  document.getElementById('islot-recurring-fields').style.display = c ? 'block' : 'none';
  document.getElementById('islot-single-fields').style.display = c ? 'none' : 'block';
}
function applyInputSlotSubjectDefaults() {
  const sel = document.getElementById('islot-subject');
  if (!sel || !sel.value) return;
  const subj = subjectById(parseInt(sel.value));
  document.getElementById('islot-dauer').value = String(subj.defaultDauer || 45);
  document.getElementById('islot-ort').value = subj.defaultOrt || '';
  // Lernberatung & Co. sind kein Fachbüro-Angebot: sie werden zugeordnet, nicht gebucht.
  const titel = document.getElementById('islot-modal-title');
  if (titel) titel.textContent = subj.nurZugewiesen
    ? `${subj.name}-Termin anlegen` : 'Fachbüro-Termin freischalten';
  const hinweis = document.getElementById('islot-nurzugewiesen-hinweis');
  if (hinweis) hinweis.style.display = subj.nurZugewiesen ? '' : 'none';
  const themaHinweis = document.getElementById('islot-thema-hinweis');
  if (themaHinweis) themaHinweis.style.display = subj.nurZugewiesen ? 'none' : '';
  // Gruppenarbeit gibt es nur bei Fachbueros, die man bucht - nicht bei Lernberatung & Co.
  const gruppe = document.getElementById('islot-gruppe');
  if (gruppe) {
    document.getElementById('islot-gruppe-zeile').style.display = subj.nurZugewiesen ? 'none' : '';
    if (subj.nurZugewiesen) gruppe.checked = false;
    islotGruppeUmschalten();
  }
}

// Gruppenarbeit (Nutzerwunsch 2026-12-02): je Termin genau eine Gruppe; ein Zeitraum Von-Bis wird
// in Termine der Dauer geteilt (Vorgabe 15 Min, wie es der Server rechnet). Das Thema bringt die
// Gruppe beim Buchen mit - deshalb ist das Feld dann weg. Seit 2026-12-03 nur der Raum, ohne
// Lernbegleitung - deshalb auch keine Auswahl dafuer.
const GRUPPE_DAUER = 15;
function islotGruppeUmschalten() {
  const an = document.getElementById('islot-gruppe').checked;
  document.getElementById('islot-ende-feld').style.display = an ? '' : 'none';
  document.getElementById('islot-thema-gruppe').style.display = an ? 'none' : '';
  document.getElementById('islot-teacher-zeile').style.display = an ? 'none' : '';
  // Eine Gruppenarbeit ist nicht fachgebunden (2026-12-03) - gewaehlt wird das Fachbuero (der Raum).
  document.getElementById('islot-subject-lbl').textContent = an ? 'Fachbüro (Raum)' : 'Fach';
  document.getElementById('islot-uhrzeit-lbl').textContent = an ? 'Von' : 'Uhrzeit';
  document.getElementById('islot-dauer-lbl').textContent = an ? 'Dauer je Gruppe (Minuten)' : 'Dauer (Minuten)';
  const sel = document.getElementById('islot-subject');
  const subj = sel && sel.value ? subjectById(parseInt(sel.value)) : null;
  document.getElementById('islot-dauer').value = String(an ? GRUPPE_DAUER : ((subj && subj.defaultDauer) || 45));
  islotGruppeHinweis();
}
// Wie viele Termine entstehen: { n } oder { fehler }. Ohne "Bis" ist es einer.
function islotGruppeZeiten() {
  const von = lwMin(document.getElementById('islot-uhrzeit').value);
  const bis = lwMin(document.getElementById('islot-ende').value);
  const dauer = parseInt(document.getElementById('islot-dauer').value, 10) || GRUPPE_DAUER;
  if (bis === null) return { n: 1, von, dauer };
  if (von === null || bis <= von) return { fehler: 'Bitte „Von“ und „Bis“ angeben – „Bis“ nach „Von“.' };
  const n = Math.floor((bis - von) / dauer);
  if (n < 1) return { fehler: `Der Zeitraum ist kürzer als ein Termin (${dauer} Min).` };
  if (n > 24) return { fehler: 'Höchstens 24 Termine auf einmal – bitte den Zeitraum kürzen.' };
  return { n, von, dauer };
}
function islotGruppeHinweis() {
  const el = document.getElementById('islot-gruppe-hinweis');
  if (!el) return;
  if (!document.getElementById('islot-gruppe').checked) { el.style.display = 'none'; el.textContent = ''; return; }
  const z = islotGruppeZeiten();
  el.textContent = z.fehler ? z.fehler
    : z.von === null ? '„Von“ und „Bis“ angeben – der Zeitraum wird in Termine je Gruppe geteilt.'
    : z.n === 1 && !document.getElementById('islot-ende').value ? 'Ohne „Bis“ entsteht ein Termin.'
    : `→ ${z.n} Termin${z.n === 1 ? '' : 'e'} à ${z.dauer} Min (${lwFmtMin(z.von)}–${lwFmtMin(z.von + z.n * z.dauer)}), je Termin eine Gruppe`;
  el.style.display = '';
}
async function openInputSlotModal(presetDate, vorbelegung) {
  // Ein Wunsch haengt nur an dem Fenster, das aus ihm heraus geoeffnet wurde. Vorher blieb er
  // nach "Abbrechen" stehen - der naechste Termin, egal von wo angelegt, lud dann die
  // Interessierten ein.
  if (!(vorbelegung && vorbelegung.ausWunsch)) _wunschFuerTermin = null;
  const subjSel = document.getElementById('islot-subject');
  if (subjSel) {
    subjSel.innerHTML = subjectsMeta.map(s => `<option value="${s.id}">${escHtml(s.name)}</option>`).join('');
    // Vorbelegung: Standard-Fach des Admin-Accounts hat Vorrang (Account-Attribut), sonst zuletzt
    // besuchter Fach-Talks-Tab (activeSubject), sonst erstes Fach.
    const hintSubj = (me && me.defaultSubjectId != null) ? subjectById(me.defaultSubjectId) : subjectByKey(activeSubject);
    subjSel.value = String((hintSubj && hintSubj.id) || (subjectsMeta[0] && subjectsMeta[0].id) || '');
  }
  // Lernbegleitung: Default ist der eigene Account, wählbar ist jeder Mit-Admin derselben Klasse
  // (z.B. wenn eine andere Lernbegleitung das Fachbüro tatsächlich hält).
  const teacherSel = document.getElementById('islot-teacher');
  if (teacherSel && me) {
    teacherSel.innerHTML = `<option value="${me.userId}">${escHtml(me.username)}</option>`;
    teacherSel.value = String(me.userId);
    try {
      const pr = await fetch('/api/admin/peers');
      if (pr.ok) {
        const peers = await pr.json();
        teacherSel.innerHTML += peers.map(p => `<option value="${p.id}">${escHtml(p.username)}</option>`).join('');
      }
    } catch {}
  }
  document.getElementById('islot-datum').value = presetDate || calSelected || calDateStr(new Date());
  document.getElementById('islot-uhrzeit').value = '';
  document.getElementById('islot-recurring').checked = false;
  document.getElementById('islot-recurring-fields').style.display = 'none';
  document.getElementById('islot-single-fields').style.display = 'block';
  // Serie: Start und Wochentag richten sich nach dem Tag, um den es gerade geht
  // (angeklickter Kalendertag, sonst heute) - so muss man im Normalfall nur noch
  // das Enddatum setzen, statt jedes Mal Montag und ein Datum zu korrigieren.
  const startTag = document.getElementById('islot-datum').value
    || calDateStr(new Date());
  document.getElementById('islot-von').value = startTag;
  document.getElementById('islot-bis').value = '';
  document.getElementById('islot-weekday').value =
    String(new Date(startTag + 'T00:00:00').getDay());
  document.getElementById('islot-thema').value = '';
  document.getElementById('islot-gruppe').checked = false;
  document.getElementById('islot-ende').value = '';
  document.getElementById('islot-error').style.display = 'none';
  planFristSetzen(['islot-datum', 'islot-von', 'islot-bis'], 'islot-frist');
  applyInputSlotSubjectDefaults();
  // Aus einem Wunsch heraus: Fach und Thema stehen schon drin, bleiben aber
  // aenderbar - der Titel kommt von Schueler:innen und soll nachschaerfbar sein.
  if (vorbelegung) {
    if (vorbelegung.subjectId && subjSel) {
      subjSel.value = String(vorbelegung.subjectId);
      applyInputSlotSubjectDefaults();
    }
    if (vorbelegung.thema) document.getElementById('islot-thema').value = vorbelegung.thema;
    // Aus "Meine Woche" (Schnellanlegen): die freie Zeit im angetippten Feld.
    if (vorbelegung.uhrzeit) document.getElementById('islot-uhrzeit').value = vorbelegung.uhrzeit;
    if (vorbelegung.dauer) document.getElementById('islot-dauer').value = String(vorbelegung.dauer);
    // Gruppenarbeit aus dem Schnellanlegen (2026-12-03): Haken an, Zeitraum des Felds.
    if (vorbelegung.gruppenarbeit) {
      document.getElementById('islot-gruppe').checked = true;
      islotGruppeUmschalten();
      if (vorbelegung.bis) document.getElementById('islot-ende').value = vorbelegung.bis;
      islotGruppeHinweis();
    }
  }
  openModal('modal-input-slot');
}
async function submitInputSlot() {
  const errEl = document.getElementById('islot-error'); errEl.style.display = 'none';
  const subjectId = parseInt(document.getElementById('islot-subject').value) || null;
  const teacherSel = document.getElementById('islot-teacher');
  const gruppenarbeit = document.getElementById('islot-gruppe').checked;
  // Gruppenarbeit: ohne Lernbegleitung - sie gehoert der anlegenden Person.
  const teacherId = (teacherSel && !gruppenarbeit) ? parseInt(teacherSel.value) || null : null;
  const uhrzeit = document.getElementById('islot-uhrzeit').value.trim();
  const dauer = parseInt(document.getElementById('islot-dauer').value) || 45;
  const ort = document.getElementById('islot-ort').value.trim();
  const thema = gruppenarbeit ? '' : document.getElementById('islot-thema').value.trim();
  const recurring = document.getElementById('islot-recurring').checked;
  // Gruppenarbeit: ein Zeitraum wird in Termine geteilt - dieselbe Rechnung wie auf dem Server.
  const ende = gruppenarbeit ? document.getElementById('islot-ende').value.trim() : '';
  if (gruppenarbeit) {
    const z = islotGruppeZeiten();
    if (z.fehler) { errEl.textContent = z.fehler; errEl.style.display = 'block'; return; }
  }
  const gruppe = gruppenarbeit ? { gruppenarbeit: true, bis: ende || undefined } : {};
  let body;
  if (recurring) {
    const weekday = document.getElementById('islot-weekday').value;
    const von = document.getElementById('islot-von').value;
    const bis = document.getElementById('islot-bis').value;
    if (!von || !bis) { errEl.textContent = 'Bitte Zeitraum (Von/Bis) angeben.'; errEl.style.display = 'block'; return; }
    body = { typ:'input', uhrzeit, dauer, ort, thema, subjectId, teacherId, recurring: { weekday, von, bis }, ...gruppe };
  } else {
    const datum = document.getElementById('islot-datum').value;
    if (!datum) { errEl.textContent = 'Bitte Datum angeben.'; errEl.style.display = 'block'; return; }
    body = { typ:'input', datum, uhrzeit, dauer, ort, thema, subjectId, teacherId, ...gruppe };
  }
  const r = await fetch('/api/admin/talking-slots', {
    method:'POST', headers:{'Content-Type':'application/json'},
    body: JSON.stringify(body)
  });
  const d = await r.json().catch(()=>({}));
  if (!r.ok) { errEl.textContent = d.error || 'Fehler.'; errEl.style.display = 'block'; return; }
  if (d.gekuerzt) meldung(planGekuerztText(d));
  if (d.gesperrt && d.gesperrt.length) meldung(vstGesperrtText(d.gesperrt));
  // Kam der Termin aus einem Wunsch, werden jetzt die Interessierten eingeladen.
  // Bei einer Serie haengt der Wunsch am ersten Termin.
  if (_wunschFuerTermin && d.ids && d.ids.length) {
    const wid = _wunschFuerTermin;
    _wunschFuerTermin = null;
    const tr = await fetch(`/api/admin/wuensche/${wid}/termin`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ slotId: d.ids[0] })
    });
    const td = await tr.json().catch(() => ({}));
    if (!tr.ok) {
      meldung(td.error || 'Der Termin steht, aber die Einladungen haben nicht geklappt.', 'fehler');
    } else if (td.conflicts && td.conflicts.length) {
      meldung(`${td.eingeladen} eingeladen.\n\nNicht eingeladen (Zeitkonflikt):\n`
        + td.conflicts.map(c => `${c.username}: ${c.reason}`).join('\n'));
    }
  }
  _wunschFuerTermin = null;
  closeModal('modal-input-slot');
  loadCalendar();
  loadWuensche();
}

// Admin: bei einem Fachbüro-Termin direkt Schüler:innen einladen (bei Erstellung, wenn noch offen -
// ODER nachträglich, wenn schon gebucht). Terminkonflikte werden serverseitig geprüft; wer wegen
// Konflikt nicht dazukam, kommt mit Grund zurück (assignStudentsToSlot(), siehe server.js).
let _iassignSlot = null;
function openInputAssignModal(slotId) {
  const slot = (calData.slots || []).find(s => s.id === slotId);
  if (!slot) return;
  _iassignSlot = slot;
  const subj = subjectById(slot.subjectId);
  document.getElementById('iassign-title').textContent =
    `📘 ${subj.nurZugewiesen ? subj.name : subj.name + '-FaBü'}: Schüler:innen einladen`;
  document.getElementById('iassign-info').textContent =
    `${new Date(slot.datum+'T00:00:00').toLocaleDateString('de-DE',{weekday:'long',day:'2-digit',month:'long'})} · ${slot.uhrzeit||''}${slot.dauer?' · '+slot.dauer+' Min':''}${slot.ort?' · '+slot.ort:''}`;
  const themaGroup = document.getElementById('iassign-thema-group');
  if (slot.booked) {
    themaGroup.style.display = 'none';
  } else {
    themaGroup.style.display = '';
    // Ist am Termin schon ein Thema ausgeschrieben, steht es hier drin statt leer.
    document.getElementById('iassign-thema').value = slot.slotThema || '';
  }
  // Wer schon eingetragen ist - auch die buchende Person - steht nicht noch einmal zur Wahl.
  const already = new Set([...(slot.invitees || []).map(iv => iv.username), slot.presenterUsername].filter(Boolean));
  const available = (calClassmates || []).filter(c => !already.has(c.username));
  document.getElementById('iassign-suche').value = '';
  document.getElementById('iassign-classmates-keiner').hidden = true;
  document.getElementById('iassign-classmates').innerHTML = available.map(c =>
    `<label data-name="${personenName(c)}" style="display:flex;align-items:center;gap:6px;padding:3px 0;">
      <input type="checkbox" value="${c.id}" class="iassign-cm-cb" onchange="personenAlleStand('iassign-classmates')"> ${escHtml(c.username)}
    </label>`).join('') || '<span style="color:var(--md-on-surface-variant);font-size:13px;">Alle Schüler:innen sind schon dabei.</span>';
  // "Alle auswählen" erst ab zwei Personen - fuer eine reicht ihr eigener Haken.
  document.getElementById('iassign-classmates-alle-zeile').hidden = available.length < 2;
  personenAlleStand('iassign-classmates');
  document.getElementById('iassign-error').style.display = 'none';
  openModal('modal-input-assign');
}

async function submitInputAssign() {
  const errEl = document.getElementById('iassign-error');
  errEl.style.display = 'none';
  const studentIds = [...document.querySelectorAll('.iassign-cm-cb:checked')].map(cb => parseInt(cb.value));
  if (!studentIds.length) { errEl.textContent = 'Bitte mindestens eine Person auswählen.'; errEl.style.display = 'block'; return; }

  let r;
  if (_iassignSlot.booked) {
    r = await fetch(`/api/admin/talking-sessions/${_iassignSlot.session_id}/assign`, {
      method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify({ studentIds })
    });
  } else {
    const thema = document.getElementById('iassign-thema').value.trim();
    if (!thema) { errEl.textContent = 'Bitte Thema angeben.'; errEl.style.display = 'block'; return; }
    r = await fetch('/api/admin/talking-sessions', {
      method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify({ slotId: _iassignSlot.id, thema, studentIds })
    });
  }
  const d = await r.json().catch(() => ({}));
  if (!r.ok) { errEl.textContent = d.error || 'Fehler beim Einladen.'; errEl.style.display = 'block'; return; }

  if (d.conflicts && d.conflicts.length) {
    meldung('⚠️ Wegen Terminkonflikt nicht dabei:\n' + d.conflicts.map(c => `· ${c.username}: ${c.reason}`).join('\n'));
  }
  closeModal('modal-input-assign');
  loadCalendar();
}

// ── Terminplanung: hoechstens 8 Wochen im Voraus (Nutzerwunsch 2026-10-31) ──────────
// Dieselbe Zahl wie PLAN_WOCHEN in server.js - dort wird geprueft, hier nur angezeigt: die
// Datumsfelder bieten keine spaeteren Tage an, darunter steht der Stichtag.
const PLAN_WOCHEN = 8;
function planStichtagClient(heute) {
  const h = heute || new Date();
  return calDateStr(new Date(h.getFullYear(), h.getMonth(), h.getDate() + PLAN_WOCHEN * 7));
}
function planTagText(iso) {
  return new Date(iso + 'T00:00:00').toLocaleDateString('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric' });
}
// `aktuell`: Datum eines bestehenden Termins - liegt es schon hinter dem Stichtag (von vor der
// Frist), bleibt es waehlbar, damit sich der Termin weiter bearbeiten laesst.
function planFristSetzen(feldIds, hinweisId, aktuell) {
  const st = planStichtagClient();
  feldIds.forEach(id => {
    const el = document.getElementById(id);
    if (el) el.max = (aktuell && aktuell > st) ? aktuell : st;
  });
  const h = document.getElementById(hinweisId);
  if (h) h.textContent = `Planbar bis ${planTagText(st)} – höchstens ${PLAN_WOCHEN} Wochen im Voraus.`;
}
// Eine Reihe ueber den Stichtag hinaus legt der Server nur bis dorthin an.
function planGekuerztText(d) {
  return `${d.count} ${d.count === 1 ? 'Termin' : 'Termine'} bis zum ${planTagText(d.stichtag)} angelegt. `
    + `${d.gekuerzt} weitere ${d.gekuerzt === 1 ? 'läge' : 'lägen'} hinter der ${PLAN_WOCHEN}-Wochen-Frist – `
    + 'die kannst du anlegen, sobald die Frist nachrückt.';
}

function toTimeInputValue(u) { const m = String(u || '').match(/(\d{1,2}):(\d{2})/); return m ? m[1].padStart(2,'0') + ':' + m[2] : ''; }
// Aus dem Talks-Reiter gilt das dort offene Fach. Aus "Meine Woche" (Schnellanlegen) kommen
// Fach, Tag, Uhrzeit und Dauer mit - danach wird die Ansicht aufgefrischt, aus der es kam.
let _tslotFachId = null;
let _tslotQuelle = 'admin';
function openTalkingSlotModal(vorbelegung) {
  const v = vorbelegung || {};
  const subj = v.subjectId != null ? subjectById(v.subjectId) : subjectByKey(activeSubject);
  _tslotFachId = subj.id;
  _tslotQuelle = v.quelle || 'admin';
  document.getElementById('tslot-titel').textContent = `${subj.name}-Talk-Termin anlegen`;
  document.getElementById('tslot-datum').value = v.datum || '';
  document.getElementById('tslot-uhrzeit').value = v.uhrzeit || '';
  // Talks haben seit 2026-12-02 eine eigene Standarddauer je Fach (Vorgabe 15 Min).
  document.getElementById('tslot-dauer').value = String(v.dauer || subj.defaultDauerTalk || 15);
  document.getElementById('tslot-ort').value = subj.defaultOrt || '';
  document.getElementById('tslot-recurring').checked = false;
  document.getElementById('tslot-recurring-fields').style.display = 'none';
  document.getElementById('tslot-single-fields').style.display = 'block';
  document.getElementById('tslot-von').value = '';
  document.getElementById('tslot-bis').value = '';
  document.getElementById('tslot-weekday').value = '1';
  planFristSetzen(['tslot-datum', 'tslot-von', 'tslot-bis'], 'tslot-frist');
  document.getElementById('tslot-format-box').innerHTML = talkFormatHtml('tslot', null, subj);
  talkFormatVorschlaegeLaden('tslot', subj.id);
  openModal('modal-talking-slot');
}

function toggleTalkingRecurring() {
  const checked = document.getElementById('tslot-recurring').checked;
  document.getElementById('tslot-recurring-fields').style.display = checked ? 'block' : 'none';
  document.getElementById('tslot-single-fields').style.display = checked ? 'none' : 'block';
}

async function submitTalkingSlot() {
  const uhrzeit = document.getElementById('tslot-uhrzeit').value.trim();
  const dauer = parseInt(document.getElementById('tslot-dauer').value) || 15;
  const ort = document.getElementById('tslot-ort').value.trim();
  const subjectId = _tslotFachId;
  const fmt = talkFormatAusFeldern('tslot');
  if (fmt.fehler) { meldung(fmt.fehler, 'fehler'); return; }
  const recurring = document.getElementById('tslot-recurring').checked;
  let body;
  if (recurring) {
    const weekday = document.getElementById('tslot-weekday').value;
    const von = document.getElementById('tslot-von').value;
    const bis = document.getElementById('tslot-bis').value;
    if (!von || !bis) { meldung('Bitte Zeitraum angeben.', 'fehler'); return; }
    body = { uhrzeit, dauer, ort, subjectId, recurring: { weekday, von, bis } };
  } else {
    const datum = document.getElementById('tslot-datum').value;
    if (!datum) { meldung('Bitte Datum angeben.', 'fehler'); return; }
    body = { uhrzeit, dauer, ort, subjectId, datum };
  }
  if (fmt.format) body.format = fmt.format;
  const r = await fetch('/api/admin/talking-slots', {
    method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify(body)
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) { meldung(d.error || 'Fehler beim Anlegen.', 'fehler'); return; }
  if (d.gekuerzt) meldung(planGekuerztText(d));
  if (d.gesperrt && d.gesperrt.length) meldung(vstGesperrtText(d.gesperrt));
  closeModal('modal-talking-slot');
  if (_tslotQuelle === 'kalender') loadCalendar(); else loadTalkingAdmin();
}

let _talkingEditSlotId = null;
// Buchung des gerade bearbeiteten Termins (null = noch offen) - entscheidet, ob das
// Themafeld die Buchung oder das ausgeschriebene Thema aendert.
let _talkingEditSessionId = null;
// 'admin' = Aufruf aus dem Talks-Admin-Tab, 'calendar' = Aufruf aus dem Kalender-Tagesdetail -
// steuert, welche Ansicht nach dem Speichern neu geladen wird (siehe submitTalkingSlotEdit()).
let _talkingEditSlotSource = 'admin';
let _talkingEditIstTalk = false;
// Der Termin aus der Liste, aus der heraus bearbeitet wird. Die andere kann veraltet sein (sie lädt erst
// beim Öffnen ihrer Ansicht neu) - bis 2026-12-23 kam aus dem Kalender der Stand des Talks-Reiters, und
// Speichern machte eine Verschiebung wieder rückgängig.
function terminZumBearbeiten(id, source) {
  const kalender = calData.slots || [], talks = talkingAdminSlots || [];
  const finde = liste => liste.find(sl => sl.id === id);
  return source === 'calendar' ? finde(kalender) || finde(talks) : finde(talks) || finde(kalender);
}
// Tag eines Termins als JJJJ-MM-TT: der Kalender liefert ihn so, die Talks-Liste als Zeitpunkt
// (Mitternacht des Servers) - der gehört zum hiesigen Kalendertag, nicht zum Tag in UTC.
function terminTag(datum) {
  return /^\d{4}-\d{2}-\d{2}$/.test(String(datum)) ? String(datum) : calDateStr(new Date(datum));
}
function openTalkingSlotEditModal(id, source) {
  const s = terminZumBearbeiten(id, source);
  if (!s) return;
  _talkingEditSlotId = id;
  _talkingEditSlotSource = source || 'admin';
  document.getElementById('tsedit-datum').value = terminTag(s.datum);
  planFristSetzen(['tsedit-datum'], 'tsedit-frist', document.getElementById('tsedit-datum').value);
  document.getElementById('tsedit-uhrzeit').value = toTimeInputValue(s.uhrzeit);
  document.getElementById('tsedit-dauer').value = s.dauer || 45;
  document.getElementById('tsedit-ort').value = s.ort || '';
  // Das Thema darf die Lernbegleitung immer nachschaerfen -- auch wenn es eine Schueler:in
  // beim Buchen gesetzt hat. Bei einem gebuchten Termin wird das Thema der BUCHUNG
  // geaendert (das steht ueberall in der Anzeige), bei einem offenen das ausgeschriebene
  // Thema des Termins selbst.
  _talkingEditSessionId = s.session_id || null;
  document.getElementById('tsedit-thema').value =
    (_talkingEditSessionId ? (s.thema || '') : (s.slotThema || ''));
  const themaHinweis = document.getElementById('tsedit-thema-hinweis');
  if (themaHinweis) themaHinweis.textContent = _talkingEditSessionId
    ? 'Thema der Buchung – du kannst es nachschärfen.'
    : 'Wird schon am ausgeschriebenen Termin angezeigt.';
  // Gruppenarbeit umstellen (Nutzerwunsch 2026-12-03) - nur am Fachbuero, das man bucht.
  const subj = subjectById(s.subjectId);
  const gruppeMoeglich = s.typ === 'input' && !(subj && subj.nurZugewiesen);
  document.getElementById('tsedit-gruppe-zeile').style.display = gruppeMoeglich ? '' : 'none';
  document.getElementById('tsedit-gruppe').checked = gruppeMoeglich && !!s.gruppenarbeit;
  // Fachbuero (Raum) einer Gruppenarbeit (2026-12-03): nur Fachbueros, die man bucht.
  const fbSel = document.getElementById('tsedit-fachbuero');
  fbSel.innerHTML = (subjectsMeta || []).filter(x => !x.nurZugewiesen)
    .map(x => `<option value="${x.id}">${escHtml(x.name)}-Fachbüro</option>`).join('');
  fbSel.value = String(s.subjectId);
  _tseditFachbuero = s.subjectId;
  tseditGruppeUmschalten();
  // Anderes Format statt "Talk" (2026-12-03) - nur an Talks.
  _talkingEditIstTalk = s.typ !== 'input';
  document.getElementById('tsedit-format-box').innerHTML = _talkingEditIstTalk ? talkFormatHtml('tsedit', s, subj) : '';
  if (_talkingEditIstTalk) talkFormatVorschlaegeLaden('tsedit', s.subjectId);
  document.getElementById('tsedit-error').style.display = 'none';
  openModal('modal-talking-slot-edit');
}
// Eine freie Gruppenarbeit hat kein ausgeschriebenes Thema (das bringt die Gruppe mit) - das Feld
// geht weg. Gebucht bleibt es: dort ist es das Thema der Buchung.
function tseditGruppeUmschalten() {
  const an = document.getElementById('tsedit-gruppe').checked;
  document.getElementById('tsedit-thema-group').style.display = (an && !_talkingEditSessionId) ? 'none' : '';
  document.getElementById('tsedit-fachbuero-feld').style.display = an ? '' : 'none';
}
// Anderes Fachbuero gewaehlt: der Ort zieht mit, solange er noch der Standard-Ort des bisherigen ist.
let _tseditFachbuero = null;
function tseditFachbueroGewaehlt() {
  const neu = parseInt(document.getElementById('tsedit-fachbuero').value);
  const ortFeld = document.getElementById('tsedit-ort');
  const ortJetzt = ortFeld.value.trim();
  const altOrt = String((subjectById(_tseditFachbuero) || {}).defaultOrt || '').trim();
  const neuOrt = String((subjectById(neu) || {}).defaultOrt || '').trim();
  if (neuOrt && (!ortJetzt || ortJetzt === altOrt)) ortFeld.value = neuOrt;
  _tseditFachbuero = neu;
}

async function submitTalkingSlotEdit() {
  const errEl = document.getElementById('tsedit-error');
  errEl.style.display = 'none';
  const datum = document.getElementById('tsedit-datum').value;
  const uhrzeit = document.getElementById('tsedit-uhrzeit').value.trim();
  const dauer = parseInt(document.getElementById('tsedit-dauer').value) || 45;
  const ort = document.getElementById('tsedit-ort').value.trim();
  const thema = document.getElementById('tsedit-thema').value.trim();
  if (!datum) { meldung('Bitte Datum angeben.', 'fehler'); return; }
  // Bei einem gebuchten Termin bleibt das ausgeschriebene Thema unberuehrt (deshalb ohne
  // thema-Feld) - dort zaehlt das der Buchung, das gleich darunter gesetzt wird.
  // Das Halbjahr rechnet der Server aus dem Datum.
  const slotBody = { datum, uhrzeit, dauer, ort };
  // Gruppenarbeit nur mitschicken, wo es sie gibt (sonst bleibt sie, wie sie ist).
  const gruppe = document.getElementById('tsedit-gruppe-zeile').style.display !== 'none'
    ? document.getElementById('tsedit-gruppe').checked : undefined;
  if (gruppe !== undefined) slotBody.gruppenarbeit = gruppe;
  // Das Fachbuero (der Raum) nur bei einer Gruppenarbeit - sonst bleibt das Fach, wie es ist.
  if (gruppe) slotBody.subjectId = parseInt(document.getElementById('tsedit-fachbuero').value);
  if (!_talkingEditSessionId && !gruppe) slotBody.thema = thema;
  // Format nur am Talk - null macht daraus wieder einen normalen Talk.
  if (_talkingEditIstTalk) {
    const fmt = talkFormatAusFeldern('tsedit');
    if (fmt.fehler) { errEl.textContent = fmt.fehler; errEl.style.display = 'block'; return; }
    slotBody.format = fmt.format;
  }
  const senden = body => fetch(`/api/admin/talking-slots/${_talkingEditSlotId}/reschedule`, {
    method: 'POST', headers: {'Content-Type':'application/json'},
    body: JSON.stringify(body)
  });
  let r = await senden(slotBody);
  let d = await r.json().catch(() => ({}));
  // Jemand aus dem Termin hat zur neuen Zeit schon etwas anderes: nachfragen statt ablehnen - oft ist es
  // mit den Leuten abgesprochen.
  if (r.status === 409 && Array.isArray(d.konflikte) && d.konflikte.length) {
    if (!(await rueckfrage(`Trotzdem verschieben?\n\n${d.error || ''}`, { ja: 'Trotzdem verschieben' }))) return;
    r = await senden({ ...slotBody, trotzdem: true });
    d = await r.json().catch(() => ({}));
  }
  if (!r.ok) { errEl.textContent = d.error || 'Fehler beim Verschieben.'; errEl.style.display = 'block'; return; }
  // Leeres Feld laesst das Thema der Buchung stehen, statt es zu loeschen - eine Buchung
  // ohne Thema gibt es nicht.
  if (_talkingEditSessionId && thema) {
    const tr = await fetch(`/api/admin/talking-sessions/${_talkingEditSessionId}/thema`, {
      method: 'POST', headers: {'Content-Type':'application/json'},
      body: JSON.stringify({ thema })
    });
    if (!tr.ok) {
      const td = await tr.json().catch(() => ({}));
      errEl.textContent = td.error || 'Das Thema konnte nicht geändert werden.';
      errEl.style.display = 'block';
      return;
    }
  }
  closeModal('modal-talking-slot-edit');
  // Im Talks-Reiter ohne "Lade…": die Liste springt sonst nach oben.
  if (_talkingEditSlotSource === 'calendar') loadCalendar(); else talkingAdminAktualisieren();
}

async function deleteTalkingSlot(id) {
  if (!(await rueckfrage('Termin wirklich löschen?', { ja: 'Löschen', gefahr: true }))) return;
  const r = await fetch(`/api/admin/talking-slots/${id}`, { method: 'DELETE' });
  if (!r.ok) { const d = await r.json().catch(() => ({})); meldung(d.error || 'Fehler beim Löschen.', 'fehler'); return; }
  talkingAdminAktualisieren();
}

async function cancelTalkingSession(sessionId) {
  // Mit "Bitte neu buchen"-Fenster (2026-11-25); ohne Daten (veraltet) wie bisher.
  const s = (talkingAdminSlots || []).find(x => x.session_id === sessionId);
  if (s) return stornoTalk(s, () => talkingAdminAktualisieren());
  if (!(await rueckfrage('Buchung wirklich stornieren? Der Termin wird wieder frei.', { ja: 'Stornieren', gefahr: true }))) return;
  await fetch(`/api/admin/talking-sessions/${sessionId}`, { method: 'DELETE' });
  loadTalkingAdmin();
}

// ── Termine verwalten (Nutzerwunsch 2026-10-31) ──────────────────────────────────────
// Alle anstehenden Termine als Liste mit Kaestchen: Super-Admins sehen die des ganzen Tandems
// (mit Filter nach Lernbegleitung), alle anderen ihre eigenen. Mehrere auswaehlen, dann
// "Buchungen stornieren" (Termine bleiben frei) oder "Loeschen" - bei gebuchten fragt die Leiste
// erst nach (Zahl der Betroffenen) und sagt sie dann ab. Termine, an denen schon etwas
// eingetragen ist, lassen sich nicht auswaehlen. Die Rechte prueft der Server je Termin.
let _tv = { termine: [], superAdmin: false, auswahl: new Set(),
  filter: { admin: '', fach: '', art: '', nurFrei: false }, frage: null, meldung: '' };
async function openTermineVerwalten() {
  _tv.auswahl = new Set(); _tv.frage = null; _tv.meldung = '';
  await tvLaden();
  openModal('modal-termine');
}
async function tvLaden() {
  const el = document.getElementById('tv-inhalt');
  try {
    const r = await fetch('/api/admin/termine');
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || 'Fehler');
    _tv.termine = d.termine || []; _tv.superAdmin = !!d.superAdmin;
  } catch (e) {
    if (el) el.innerHTML = '<div style="color:var(--md-error);">Die Termine ließen sich nicht laden.</div>';
    return;
  }
  // Was es nicht mehr gibt, ist auch nicht mehr ausgewaehlt.
  const da = new Set(_tv.termine.map(t => t.id));
  _tv.auswahl = new Set([..._tv.auswahl].filter(id => da.has(id)));
  tvRender();
}
function tvSichtbar() {
  const f = _tv.filter;
  return _tv.termine.filter(t => (!f.admin || String(t.adminId) === f.admin)
    && (!f.fach || String(t.subjectId) === f.fach) && (!f.art || t.typ === f.art)
    && (!f.nurFrei || !t.sessionId));
}
function tvPersonen(t) { return (t.buchend ? [t.buchend] : []).concat(t.beteiligte || []); }
function tvZeile(t) {
  const subj = subjectById(t.subjectId);
  const leute = tvPersonen(t);
  const an = _tv.auswahl.has(t.id);
  const tag = new Date(t.datum + 'T00:00:00').toLocaleDateString('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit' });
  const art = t.typ === 'talk' ? talkName(t) : (subj.nurZugewiesen ? subj.name : 'FaBü');
  const belegung = !t.sessionId ? '<span class="pill pill-green">frei</span>'
    : `<span class="pill pill-blue" title="${escHtml(leute.join(', '))}">${t.typ === 'talk' && t.buchend
      ? 'gebucht: ' + escHtml(t.buchend) : leute.length + ' dabei'}</span>`;
  const sperre = t.bewertet ? ' <span class="pill" title="Hier ist schon eine Bewertung oder Anwesenheit eingetragen – der Termin bleibt stehen.">schon eingetragen</span>' : '';
  return `<label class="tv-zeile${an ? ' an' : ''}${t.bewertet ? ' gesperrt' : ''}">
    <input type="checkbox" id="tv-cb-${t.id}" ${an ? 'checked' : ''} ${t.bewertet ? 'disabled' : ''} onchange="tvWaehlen(${t.id}, this.checked)"
      aria-label="${escHtml(tag + ' ' + (t.uhrzeit || '') + ' ' + art + ' ' + subj.name)} auswählen">
    <span class="tv-wann">${escHtml(tag)}${t.uhrzeit ? ' · ' + escHtml(t.uhrzeit) : ''}</span>
    <span class="tv-art" style="color:${fachSchrift(subj.color)};">${lwIcon(t.typ)} ${escHtml(art)} · ${escHtml(subj.name)}</span>
    ${_tv.superAdmin ? `<span class="tv-wer">${escHtml(t.adminName || '–')}</span>` : ''}
    <span class="tv-was">${t.thema ? '„' + escHtml(t.thema) + '“' : ''}</span>
    ${belegung}${sperre}
  </label>`;
}
function tvRender() {
  const el = document.getElementById('tv-inhalt');
  if (!el) return;
  // Neu zeichnen, ohne dass etwas springt (Wunsch des Users 2026-10-31): die Rollposition der
  // Liste und das Bedienelement mit dem Fokus bleiben. Vorher sprang die Liste nach jedem
  // Haekchen wieder nach oben.
  const altListe = el.querySelector ? el.querySelector('.tv-liste') : null;
  const rollen = altListe ? altListe.scrollTop : 0;
  const aktiv = document.activeElement;
  const fokusId = aktiv && typeof aktiv.id === 'string' && aktiv.id.startsWith('tv-') ? aktiv.id : '';
  document.getElementById('tv-titel').textContent = _tv.superAdmin
    ? '☰ Termine verwalten – alle anstehenden des Tandems' : '☰ Termine verwalten – deine anstehenden';
  const f = _tv.filter;
  const auswahlListe = (wert, optionen, feld) => `<select class="form-input" id="tv-f-${feld}" onchange="tvFilter('${feld}', this.value)">`
    + optionen.map(([v, t]) => `<option value="${escHtml(v)}"${v === wert ? ' selected' : ''}>${escHtml(t)}</option>`).join('')
    + '</select>';
  const admins = [...new Map(_tv.termine.map(t => [String(t.adminId), t.adminName || '–'])).entries()]
    .sort((a, b) => a[1].localeCompare(b[1], 'de'));
  const faecher = [...new Set(_tv.termine.map(t => t.subjectId))].map(subjectById)
    .map(x => [String(x.id), x.name]).sort((a, b) => a[1].localeCompare(b[1], 'de'));
  const sichtbar = tvSichtbar();
  const waehlbar = sichtbar.filter(t => !t.bewertet);
  const alleAn = waehlbar.length > 0 && waehlbar.every(t => _tv.auswahl.has(t.id));
  const gewaehlt = _tv.termine.filter(t => _tv.auswahl.has(t.id));
  const gebucht = gewaehlt.filter(t => t.sessionId);
  const personen = gebucht.reduce((n, t) => n + tvPersonen(t).length, 0);
  const pl = (n, ein, mehr) => `${n} ${n === 1 ? ein : mehr}`;

  let leiste = '';
  if (_tv.frage === 'loeschen' && gewaehlt.length) {
    const frei = gewaehlt.length - gebucht.length;
    leiste = `<div class="tv-frage" role="alert">${gebucht.length
      ? `Von ${pl(gewaehlt.length, 'ausgewähltem Termin', 'ausgewählten Terminen')} ${gebucht.length === 1 ? 'ist' : 'sind'} ${gebucht.length} gebucht – ${pl(personen, 'Person ist', 'Personen sind')} dabei.`
      : `${pl(gewaehlt.length, 'Termin', 'Termine')} löschen?`}
      <div class="tv-leiste">
        <button class="btn-act btn-red" onclick="tvAusfuehren('loeschen', true)">${gebucht.length
          ? `Alle ${gewaehlt.length} löschen – Gebuchte werden abgesagt` : 'Löschen'}</button>
        ${gebucht.length && frei ? `<button class="btn-act btn-outline" onclick="tvAusfuehren('loeschen', false)">Nur die ${pl(frei, 'freien', 'freien')} löschen</button>` : ''}
        <button class="btn-cancel" onclick="tvFrage(null)">Abbrechen</button>
      </div></div>`;
  } else if (_tv.frage === 'stornieren' && gebucht.length) {
    leiste = `<div class="tv-frage" role="alert">${pl(gebucht.length, 'Buchung', 'Buchungen')} stornieren – ${pl(personen, 'Person verliert ihren', 'Personen verlieren ihren')} Platz. Die Termine bleiben frei stehen.
      <div class="tv-leiste">
        <button class="btn-act btn-red" onclick="tvAusfuehren('stornieren', false)">Stornieren</button>
        <button class="btn-cancel" onclick="tvFrage(null)">Abbrechen</button>
      </div></div>`;
  } else if (gewaehlt.length) {
    leiste = `<div class="tv-leiste"><strong>${gewaehlt.length} ausgewählt:</strong>
      <button class="btn-act btn-outline" onclick="tvFrage('stornieren')" ${gebucht.length ? '' : 'disabled title="Keiner der ausgewählten Termine ist gebucht."'}>Buchungen stornieren</button>
      <button class="btn-act btn-outline" onclick="tvFrage('loeschen')">Löschen</button>
      <button class="btn-cancel" onclick="tvAlleWaehlen(false)">Auswahl aufheben</button></div>`;
  }

  el.innerHTML = `
    <div class="tv-filterzeile">
      ${_tv.superAdmin ? auswahlListe(f.admin, [['', 'Alle Lernbegleitungen'], ...admins], 'admin') : ''}
      ${auswahlListe(f.fach, [['', 'Alle Fächer'], ...faecher], 'fach')}
      ${auswahlListe(f.art, [['', 'Alle Arten'], ['talk', 'Talks'], ['input', 'Fachbüro & Lernberatung']], 'art')}
      <label class="tv-check"><input type="checkbox" id="tv-f-nurFrei" ${f.nurFrei ? 'checked' : ''} onchange="tvFilter('nurFrei', this.checked)"> nur freie</label>
    </div>
    ${waehlbar.length ? `<label class="tv-check" style="margin:0 0 6px 10px;"><input type="checkbox" id="tv-alle" ${alleAn ? 'checked' : ''}
      onchange="tvAlleWaehlen(this.checked)"> alle ${waehlbar.length} sichtbaren auswählen</label>` : ''}
    <div class="tv-liste">${sichtbar.length ? sichtbar.map(tvZeile).join('')
      : `<div class="lzk-ue-leer" style="padding:12px;">${_tv.termine.length ? 'Kein Termin passt zu den Filtern.' : 'Keine anstehenden Termine.'}</div>`}</div>
    ${leiste}
    ${_tv.meldung ? `<div class="tv-meldung" role="status">${escHtml(_tv.meldung)}</div>` : ''}`;
  const neuListe = el.querySelector ? el.querySelector('.tv-liste') : null;
  if (neuListe) neuListe.scrollTop = rollen;
  if (fokusId) {
    const f = document.getElementById(fokusId);
    if (f && f.focus) f.focus({ preventScroll: true });
  }
}
function tvFilter(feld, wert) {
  _tv.filter[feld] = wert;
  // Ausgeblendetes bleibt nicht unbemerkt ausgewaehlt.
  const sicht = new Set(tvSichtbar().map(t => t.id));
  _tv.auswahl = new Set([..._tv.auswahl].filter(id => sicht.has(id)));
  _tv.frage = null;
  tvRender();
}
function tvWaehlen(id, an) {
  if (an) _tv.auswahl.add(id); else _tv.auswahl.delete(id);
  _tv.frage = null; _tv.meldung = '';
  tvRender();
}
function tvAlleWaehlen(an) {
  _tv.auswahl = an ? new Set(tvSichtbar().filter(t => !t.bewertet).map(t => t.id)) : new Set();
  _tv.frage = null; _tv.meldung = '';
  tvRender();
}
function tvFrage(was) { _tv.frage = was; tvRender(); }
async function tvAusfuehren(aktion, gebuchteAuch) {
  const gewaehlt = _tv.termine.filter(t => _tv.auswahl.has(t.id));
  // "Nur die freien loeschen": die gebuchten bleiben ausgewaehlt stehen.
  const ids = (aktion === 'loeschen' && !gebuchteAuch) ? gewaehlt.filter(t => !t.sessionId).map(t => t.id)
    : aktion === 'stornieren' ? gewaehlt.filter(t => t.sessionId).map(t => t.id) : gewaehlt.map(t => t.id);
  if (!ids.length) { _tv.frage = null; tvRender(); return; }
  const r = await fetch('/api/admin/termine/sammel', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ids, aktion, gebuchteAuch })
  });
  const d = await r.json().catch(() => ({}));
  _tv.frage = null;
  if (!r.ok) { _tv.meldung = d.error || 'Das hat nicht geklappt.'; tvRender(); return; }
  const n = (d.erledigt || []).length;
  const rest = d.uebersprungen || [];
  _tv.meldung = `✓ ${n} ${n === 1 ? 'Termin' : 'Termine'} ${aktion === 'stornieren' ? 'storniert (bleiben frei stehen)' : 'gelöscht'}.`
    + (rest.length ? ` ${rest.length} ${rest.length === 1 ? 'blieb' : 'blieben'} stehen: `
      + [...new Set(rest.map(x => x.grund))].join(', ') + '.' : '');
  (d.erledigt || []).forEach(id => _tv.auswahl.delete(id));
  await tvLaden();
  if (typeof loadCalendar === 'function') loadCalendar();
}

// ── Ausfall: Lernbegleitung krank (Nutzerwunsch 2026-11-19) ─────────────────────────
// Eine Lernbegleitung meldet eine kranke Kollegin: der Termin faellt aus - auf Wunsch alle ihre
// Termine an dem Tag. Er bleibt durchgestrichen sichtbar, zaehlt nirgends (Halbjahr-Uebersicht,
// Flammen, Rangliste), belegt keine Zeit und nimmt niemanden mehr auf - das prueft der Server.
// Wer dabei ist, sieht oben in "Meine Woche" einen Hinweis. Zuruecknehmen: "Findet doch statt".
let _ausfall = null;   // { slotId, an: true = faellt aus / false = findet doch statt, andere: Anzahl }
function ausfallTermintext(s) {
  const subj = subjectById(s.subjectId);
  const art = subj.nurZugewiesen ? subj.name : lwTerminName(s, subj);
  return `${art} ${lwFmtDay(s.datum)}${s.uhrzeit ? ' ' + s.uhrzeit : ''}`;
}
function openAusfall(slotId) {
  const s = (calData.slots || []).find(x => x.id === slotId);
  if (!s) return;
  const an = !s.ausfall;
  const wer = s.teacherUsername ? formatTeacherShort(s.teacherUsername) : 'die Lernbegleitung';
  // Die uebrigen Termine dieser Lernbegleitung am selben Tag, die mitgehen wuerden.
  // Gruppenarbeiten gehen nicht mit (nur der Raum, ohne Lernbegleitung - wie im Server).
  const andere = (calData.slots || []).filter(x => x.id !== s.id && s.teacherId != null && !x.gruppenarbeit
    && x.teacherId === s.teacherId && x.datum === s.datum && !x.ausfall === an).length;
  _ausfall = { slotId, an, andere };
  document.getElementById('ausfall-kopf').textContent = an ? '🤒 Lernbegleitung krank' : '↩ Termin findet doch statt';
  document.getElementById('ausfall-info').textContent = an
    ? `${ausfallTermintext(s)} fällt aus – ${wer} ist krank. Wer gebucht hat oder eingeladen ist, sieht oben in der Woche einen Hinweis. Der Termin zählt nirgends und gibt die Zeit frei; Buchungen bleiben stehen.`
    : `${ausfallTermintext(s)} findet doch statt – Buchungen und Einladungen gelten wieder.`;
  document.getElementById('ausfall-tag-zeile').style.display = andere ? 'flex' : 'none';
  document.getElementById('ausfall-tag').checked = true;
  document.getElementById('ausfall-tag-text').textContent = an
    ? `Auch die ${andere} weiteren Termine von ${wer} an diesem Tag`
    : `Auch die ${andere} weiteren ausgefallenen Termine von ${wer} an diesem Tag`;
  document.getElementById('ausfall-ok').textContent = an ? 'Fällt aus' : 'Findet doch statt';
  document.getElementById('ausfall-error').style.display = 'none';
  openModal('modal-ausfall');
}
async function ausfallSpeichern() {
  if (!_ausfall) return;
  const ganzerTag = _ausfall.andere > 0 && document.getElementById('ausfall-tag').checked;
  const r = await fetch(`/api/admin/talking-slots/${_ausfall.slotId}/ausfall`, {
    method: 'POST', headers: {'Content-Type':'application/json'},
    body: JSON.stringify({ ausfall: _ausfall.an, ganzerTag })
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) {
    const fehler = document.getElementById('ausfall-error');
    fehler.textContent = d.error || 'Fehler beim Speichern.'; fehler.style.display = 'block';
    return;
  }
  closeModal('modal-ausfall');
  if (d.uebersprungen) meldung(`${d.uebersprungen} Termin${d.uebersprungen === 1 ? '' : 'e'} ${d.uebersprungen === 1 ? 'bleibt' : 'bleiben'}, weil dort schon jemand bewertet ist.`);
  await loadCalendar();
}
