// Anmelden, Abmelden, eigenes Passwort ändern.

async function doLogin() {
  const btn = document.getElementById('btn-login');
  const err = document.getElementById('login-error');
  const username = document.getElementById('inp-user').value.trim();
  const password = document.getElementById('inp-pass').value;
  err.textContent = '';
  btn.disabled = true; btn.textContent = '…';
  try {
    const r = await fetch('/api/login', {
      method:'POST', headers:{'Content-Type':'application/json'},
      body: JSON.stringify({ username, password })
    });
    const d = await r.json();
    if (!r.ok) { err.textContent = d.error; btn.disabled=false; btn.textContent='Anmelden →'; return; }
    me = d;
    lernstandZuordnen(true);
    showApp();
  } catch {
    err.textContent = 'Verbindungsfehler – bitte Seite neu laden.';
    btn.disabled=false; btn.textContent='Anmelden →';
  }
}

async function doLogout() {
  // Erst nachreichen, was noch nicht auf dem Server ist. Klappt das nicht, bleibt es auf dem Gerät und wird
  // gespeichert, wenn sich dieselbe Person hier wieder anmeldet (lernstand.js) - gelöscht wird nur Gespeichertes.
  const gespeichert = !(me && me.role === 'student') || await lernstandSenden();
  if (!gespeichert && !(await rueckfrage('Trotzdem abmelden?\n\nDein letzter Stand in der Lerntheke ist noch nicht gespeichert. '
    + 'Er bleibt auf diesem Gerät, bis du dich hier wieder anmeldest – meldet sich vorher jemand anderes an, ist er weg.',
    { ja: 'Trotzdem abmelden', gefahr: true }))) return;
  try {
    const r = await fetch('/api/logout', { method: 'POST' });
    if (!r.ok) throw new Error(String(r.status));
  } catch {
    meldung('Das Abmelden hat nicht geklappt – du bist auf diesem Gerät noch angemeldet. Bitte prüfe die Verbindung und versuch es noch einmal.', 'fehler');
    return;
  }
  if (gespeichert) lernstandSchluessel().forEach(k => localStorage.removeItem(k));
  me = null;
  location.reload();
}

// ══ Change own password ════════════════════════════════════════════════════════
async function doChangePw() {
  const oldPw = document.getElementById('cpw-old').value;
  const newPw = document.getElementById('cpw-new').value;
  const rep   = document.getElementById('cpw-rep').value;
  const msg   = document.getElementById('cpw-msg');
  if (newPw !== rep) { showMsg('cpw-msg','Passwörter stimmen nicht überein.','err'); return; }
  if (newPw.length < 6) { showMsg('cpw-msg','Mind. 6 Zeichen.','err'); return; }
  const r = await fetch('/api/change-password', {
    method:'POST', headers:{'Content-Type':'application/json'},
    body: JSON.stringify({ oldPassword: oldPw, newPassword: newPw })
  });
  const d = await r.json();
  if (!r.ok) { showMsg('cpw-msg', d.error, 'err'); return; }
  showMsg('cpw-msg','✓ Passwort geändert!','ok');
  me.mustChangePassword = false;
  if (forcePasswordChange) {
    forcePasswordChange = false;
    const tabs = document.getElementById('app-tabs');
    if (tabs) tabs.style.display = '';
    setTimeout(() => showApp(), 1500);
  } else {
    setTimeout(() => (me.role === 'admin' ? showView('admin') : showHome()), 1500);
  }
}
