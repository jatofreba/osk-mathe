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
    showApp();
  } catch {
    err.textContent = 'Verbindungsfehler – bitte Seite neu laden.';
    btn.disabled=false; btn.textContent='Anmelden →';
  }
}

async function doLogout() {
  // Save all lerntheke progress to server BEFORE clearing localStorage
  const ltKeys = Object.keys(localStorage).filter(k => k.startsWith('lerntheke_'));
  await Promise.all(ltKeys.map(k => {
    const v = localStorage.getItem(k);
    if (!v) return Promise.resolve();
    return fetch('/api/progress', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ key: k, value: v })
    }).catch(() => {});
  }));
  await fetch('/api/logout', { method: 'POST' });
  ltKeys.forEach(k => localStorage.removeItem(k));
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
