// Konten: Schüler:innen und Lernbegleitungen anlegen, Passwort zurücksetzen, Tandem-Übersicht.

// ══ Admin actions ═════════════════════════════════════════════════════════════
function openBulk() {
  document.getElementById('bulk-txt').value = '';
  document.getElementById('bulk-msg').innerHTML = '';
  openModal('modal-bulk');
}

async function doBulk() {
  const lines = document.getElementById('bulk-txt').value
    .split('\n').map(l=>l.trim()).filter(Boolean);
  const students = lines.map(l => {
    const [username,...rest] = l.split(',');
    return { username: username?.trim(), password: rest.join(',').trim() };
  }).filter(s => s.username && s.password);

  if (!students.length) {
    showMsg('bulk-msg', 'Keine gültigen Zeilen gefunden.', 'err');
    return;
  }
  const r = await fetch('/api/admin/bulk-create', {
    method:'POST', headers:{'Content-Type':'application/json'},
    body: JSON.stringify({ students })
  });
  const d = await r.json();
  if (!r.ok) { showMsg('bulk-msg', d.error, 'err'); return; }
  showMsg('bulk-msg', `✓ ${d.created} angelegt, ${d.skipped} übersprungen.`, 'ok');
  setTimeout(() => { closeModal('modal-bulk'); loadStudents(); }, 1500);
}

let createIsAdmin = false;
function openSingle() {
  createIsAdmin = false;
  document.getElementById('single-title').textContent = 'Schüler:in anlegen';
  document.getElementById('s-user').value = '';
  document.getElementById('s-pass').value = '';
  document.getElementById('single-msg').innerHTML = '';
  openModal('modal-single');
}
function openSingleAdmin() {
  createIsAdmin = true;
  document.getElementById('single-title').textContent = 'Mit-Admin anlegen';
  document.getElementById('s-user').value = '';
  document.getElementById('s-pass').value = '';
  document.getElementById('single-msg').innerHTML = '';
  openModal('modal-single');
}

async function doSingle() {
  const username = document.getElementById('s-user').value.trim();
  const password = document.getElementById('s-pass').value;
  const r = await fetch(createIsAdmin ? '/api/admin/create-admin' : '/api/admin/create-student', {
    method:'POST', headers:{'Content-Type':'application/json'},
    body: JSON.stringify({ username, password })
  });
  const d = await r.json();
  if (!r.ok) { showMsg('single-msg', d.error, 'err'); return; }
  showMsg('single-msg', `✓ ${username} angelegt.`, 'ok');
  setTimeout(() => {
    closeModal('modal-single');
    if (createIsAdmin) loadAdminPeers(); else loadStudents();
  }, 1200);
}

function openReset(id, name) {
  resetId = id;
  resetIsAdmin = false;
  document.getElementById('reset-name').textContent = name;
  document.getElementById('reset-pw').value = '';
  document.getElementById('reset-msg').innerHTML = '';
  openModal('modal-reset');
}

function openResetAdmin(id, name) {
  resetId = id;
  resetIsAdmin = true;
  document.getElementById('reset-name').textContent = name;
  document.getElementById('reset-pw').value = '';
  document.getElementById('reset-msg').innerHTML = '';
  openModal('modal-reset');
}

async function doReset() {
  const newPassword = document.getElementById('reset-pw').value;
  const r = await fetch(resetIsAdmin ? '/api/admin/reset-admin-password' : '/api/admin/reset-password', {
    method:'POST', headers:{'Content-Type':'application/json'},
    body: JSON.stringify({ userId: resetId, newPassword })
  });
  const d = await r.json();
  if (!r.ok) { showMsg('reset-msg', d.error, 'err'); return; }
  showMsg('reset-msg', '✓ Passwort geändert.', 'ok');
  setTimeout(() => closeModal('modal-reset'), 1200);
}

async function loadAdminPeers() {
  const panel = document.getElementById('admin-peers-panel');
  const list = document.getElementById('admin-peers-list');
  if (!panel || !list) return;
  try {
    const r = await fetch('/api/admin/peers');
    if (!r.ok) return;
    const peers = await r.json();
    if (!peers.length) { panel.style.display = 'none'; return; }
    // Fach zuweisen, zum Super-Admin machen und löschen darf nur ein Super-Admin - und das Passwort eines
    // Super-Admins zurücksetzen auch (der Server prüft es ebenso).
    const canManage = !!(me && me.superAdmin);
    list.innerHTML = peers.map(p => `
      <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;">
        <span>${escHtml(p.username)}${p.superAdmin ? ' <span class="pill pill-purple" style="font-size:11px;">Super-Admin</span>' : ''}</span>
        <div style="display:flex;gap:4px;align-items:center;flex-wrap:wrap;">
          ${canManage ? `
            <select class="form-input" style="width:auto;min-height:36px;padding:4px 8px;font-size:12px;"
              title="Fach dieser Lernbegleitung" onchange="setPeerDefaultSubject(${p.id}, this.value)">
              <option value="">Fach: keine Präferenz</option>
              ${angebotsFaecher().map(s => `<option value="${s.id}"${p.defaultSubjectId === s.id ? ' selected' : ''}>Fach: ${escHtml(s.name)}</option>`).join('')}
            </select>
            <button class="btn-icon" title="${p.superAdmin ? 'Super-Admin-Status entziehen' : 'Zum Super-Admin machen'}"
              onclick="setPeerSuperAdmin(${p.id},'${escHtml(p.username)}',${p.superAdmin ? 'false' : 'true'})">${p.superAdmin ? '★' : '☆'}</button>` : ''}
          ${canManage || !p.superAdmin ? `<button class="btn-icon" onclick="openResetAdmin(${p.id},'${p.username}')" title="Passwort zurücksetzen">🔑</button>` : ''}
          ${canManage ? `<button class="btn-icon red" onclick="deleteAdminPeer(${p.id},'${p.username}')" title="Admin-Account löschen">🗑</button>` : ''}
        </div>
      </div>
    `).join('');
    panel.style.display = '';
  } catch {}
}

// Super-Admin legt das Fach einer anderen Lernbegleitung fest (die kann es selbst nicht ändern).
async function setPeerDefaultSubject(id, value) {
  const subjectId = value ? parseInt(value) : null;
  const r = await fetch(`/api/admin/peer/${id}/default-subject`, {
    method: 'POST', headers: {'Content-Type':'application/json'},
    body: JSON.stringify({ subjectId })
  });
  if (!r.ok) { const d = await r.json().catch(() => ({})); meldung(d.error || 'Fehler beim Speichern.', 'fehler'); loadAdminPeers(); }
}

// Super-Admin-Status vergeben oder entziehen.
async function setPeerSuperAdmin(id, name, makeSuper) {
  const frage = makeSuper
    ? `${name} zum Super-Admin machen? Damit darf die Person Admins anlegen/löschen, Fächer festlegen und fremde Termine stornieren.`
    : `${name} den Super-Admin-Status entziehen?`;
  if (!(await rueckfrage(frage, { ja: makeSuper ? 'Zum Super-Admin machen' : 'Status entziehen', gefahr: !makeSuper }))) return;
  const r = await fetch(`/api/admin/peer/${id}/super-admin`, {
    method: 'POST', headers: {'Content-Type':'application/json'},
    body: JSON.stringify({ superAdmin: makeSuper })
  });
  if (!r.ok) { const d = await r.json().catch(() => ({})); meldung(d.error || 'Fehler beim Ändern.', 'fehler'); return; }
  loadAdminPeers();
}

async function deleteAdminPeer(id, name) {
  if (!(await rueckfrage(`${name} wirklich als Admin-Account löschen? Das kann nicht rückgängig gemacht werden.`, { ja: 'Löschen', gefahr: true }))) return;
  let r = await fetch(`/api/admin/peer/${id}`, { method:'DELETE' });
  let d = await r.json().catch(() => ({}));
  if (r.status === 409 && d.termine) {
    const n = d.termine;
    if (!(await rueckfrage(`${name} hat noch ${n} ${n === 1 ? 'anstehenden Termin' : 'anstehende Termine'}. Trotzdem löschen?\n\n`
      + `${n === 1 ? 'Er bleibt' : 'Sie bleiben'} samt Buchungen stehen, aber ohne Lernbegleitung – ändern oder absagen `
      + `kann ${n === 1 ? 'ihn' : 'sie'} dann nur noch ein Super-Admin.`, { ja: 'Trotzdem löschen', gefahr: true }))) return;
    r = await fetch(`/api/admin/peer/${id}?trotzdem=1`, { method:'DELETE' });
    d = await r.json().catch(() => ({}));
  }
  if (!r.ok) { meldung(d.error || 'Fehler beim Löschen.', 'fehler'); return; }
  loadAdminPeers();
}

// ── Tandem-Übersicht (Account-/Nutzerverwaltung, getrennt von der Lerntheken-Übersicht) ──
async function loadKlasse() {
  loadAdminPeers();
  try {
    if (!allStudents.length) {
      const r = await fetch('/api/admin/students');
      if (r.ok) allStudents = await r.json();
    }
  } catch(e) { console.error('loadKlasse error:', e); }
  renderKlasseTable();
}

function renderKlasseTable() {
  const tbody = document.getElementById('klasse-tbl');
  if (!tbody) return;
  const thead = document.getElementById('klasse-thead-row');
  // Kursung gibt es nur in Angebotsfaechern - die Lernberatung (nurZugewiesen) ist nicht gekurst.
  const kursFaecher = angebotsFaecher();
  if (thead) thead.innerHTML = '<th>Name</th>' + kursFaecher.map(s => `<th>${escHtml(s.name)}</th>`).join('') + '<th>Status</th><th></th>';
  if (!allStudents.length) {
    tbody.innerHTML = `<tr><td colspan="${kursFaecher.length + 3}" style="color:var(--ink2);text-align:center;padding:24px;">Noch keine Schüler:innen angelegt.</td></tr>`;
    return;
  }
  // Suche nach Name (Nutzerwunsch 2026-11-04) - bleibt beim Neuzeichnen (Kurs, aktiv/passiv) stehen.
  const suche = document.getElementById('klasse-suche');
  const q = String((suche && suche.value) || '').trim().toLowerCase();
  // Aktive zuerst (jeweils neueste oben), passive Schüler:innen rutschen ans Ende - bleiben aber
  // sichtbar/reaktivierbar statt komplett zu verschwinden (das passiert nur in den Übersichten).
  const sorted = allStudents.filter(s => !q || String(s.username || '').toLowerCase().includes(q)).sort((a, b) => {
    const aa = a.aktiv !== false, ba = b.aktiv !== false;
    if (aa !== ba) return aa ? -1 : 1;
    return new Date(b.created_at) - new Date(a.created_at);
  });
  if (!sorted.length) {
    tbody.innerHTML = `<tr><td colspan="${kursFaecher.length + 3}" style="color:var(--ink2);text-align:center;padding:24px;">Niemand gefunden für „${escHtml(q)}“.</td></tr>`;
    return;
  }
  tbody.innerHTML = sorted.map(s => {
    const isAktiv = s.aktiv !== false;
    const subjCols = kursFaecher.map(subj => {
      const kurs = (subj.key === 'mathe') ? (s.kurs || 'E') : ((s.subject_kurs && s.subject_kurs[subj.key]) || 'E');
      return `<td>
        <button class="kurs-btn ${kurs === 'G' ? 'kurs-g' : 'kurs-e'}"
          title="${escHtml(subj.name)}-Kurs – klicken zum Wechseln"
          onclick="setKurs(event,${s.id},'${kurs === 'G' ? 'E' : 'G'}',this,${subj.id})">${kurs}</button>
      </td>`;
    }).join('');
    return `<tr data-name="${s.username}"${isAktiv ? '' : ' style="opacity:.55;"'}>
      <td style="font-weight:600;">${s.username}</td>
      ${subjCols}
      <td>
        <button class="aktiv-btn ${isAktiv ? 'aktiv-on' : 'aktiv-off'}"
          title="Klicken zum Wechseln – passive Schüler:innen verschwinden aus Übersichten/Ranglisten"
          onclick="setAktiv(event,${s.id},${isAktiv ? 'false' : 'true'})">${isAktiv ? '✓ Aktiv' : '⏸ Passiv'}</button>
      </td>
      <td>
        <div class="action-btns">
          <button class="btn-icon" onclick="openReset(${s.id},'${s.username}')">🔑</button>
          <button class="btn-icon red" onclick="deleteStudent(${s.id},'${s.username}')">🗑</button>
        </div>
      </td>
    </tr>`;
  }).join('');
}

async function deleteStudent(id, name) {
  if (!(await rueckfrage(`${name} wirklich löschen? Lernstand, LZK, Talks und Flammen von ${name} gehen verloren. Wer bei einem Talk zugehört oder mit vorgetragen hat, behält die eigenen Flammen.`, { ja: 'Löschen', gefahr: true }))) return;
  const antwort = await sendeOderMelde(`/api/admin/student/${id}`, undefined, `${name} ließ sich nicht löschen.`, 'DELETE');
  if (!antwort) return;
  // Kommende Talks, die sonst niemand hält, fallen aus - die Eingeladenen erfahren es nur so.
  const { ausgefallen = [] } = await antwort.json().catch(() => ({}));
  if (ausgefallen.length) meldung('Diese Talks fallen jetzt aus – bitte sag den Eingeladenen Bescheid:\n'
    + ausgefallen.map(t => `${fmtTalkingDatum(t.datum)} ${t.uhrzeit || ''} „${t.thema || 'Talk'}“: ${t.leute.join(', ')}`).join('\n'));
  allStudents = allStudents.filter(s => s.id !== id);
  if (document.getElementById('stbl')) filterTable();
  if (document.getElementById('klasse-tbl')) renderKlasseTable();
}
