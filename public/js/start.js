// Was beim Laden der Seite passiert - als LETZTES Skript geladen, damit alle Funktionen der
// anderen Dateien schon da sind (die definieren nur). Neue Ereignis-Handler auf document/window
// und alles, was sofort laufen soll, gehören hierher - nicht in die Themen-Dateien: dort liefe es,
// bevor die späteren Dateien geladen sind (z.B. kommt die Antwort von /api/me schneller zurück).

// ── Sitzung prüfen: angemeldet → App, sonst die öffentliche Woche (rahmen.js, woche.js) ──
(async () => {
  let loggedIn = false;
  try {
    const r = await fetch('/api/me');
    const d = await r.json();
    if (d.loggedIn) { loggedIn = true; me = d; lernstandZuordnen(false); showApp(); }
  } catch {}
  if (!loggedIn) loadLoginWeek();
})();

// ── Login: Enter meldet an (anmeldung.js) ────────────────────────────────────────────────
document.addEventListener('keydown', e => {
  if (e.key === 'Enter' && document.getElementById('login-screen').style.display !== 'none')
    doLogin();
});

// ── Plenum: Vollbild verlassen (plenum.js) ───────────────────────────────────────────────
document.addEventListener('fullscreenchange', () => {
  if (!document.fullscreenElement) document.body.classList.remove('plenum-voll');
  plVollbildKnopf();
});

// ── Lerntheke im iframe (rahmen.js, lernstand.js) ─────────────────────────────────────────
window.addEventListener('message', async (e) => {
  if (!e.data) return;
  if (e.data.type === 'SAVE_PROGRESS') {
    lernstandMerken(e.data.key, e.data.value);
  } else if (e.data.type === 'RESET_KORREKTUR') {
    const { gruppe, lerntheke } = e.data;
    if (me && me.role === 'student')
      await sendeOderMelde('/api/korrektur/reset', { gruppe, lerntheke: lerntheke || '' }, 'Die neue Abgabe ließ sich nicht melden.');
  } else if (e.data.type === 'SCROLL_TOP') {
    window.scrollTo(0, 0);
  } else if (e.data.type === 'STATION_VIEW') {
    document.getElementById('app').classList.toggle('station-open', e.data.open);
    if (!e.data.open) window.scrollTo(0, 0);
  }
});

if (window.visualViewport) window.visualViewport.addEventListener('resize', ltSeiteNachOben);

// Verbindung wieder da: gleich nachreichen, was noch nicht gespeichert ist (lernstand.js).
window.addEventListener('online', () => { if (me && me.role === 'student' && lernstandOffen().length) lernstandSenden(); });
// In einem anderen Tab hat sich jemand anderes angemeldet: hier nicht unter dem alten Namen weitermachen.
window.addEventListener('storage', e => {
  if (e.key === LS_PERSON && me && e.newValue && e.newValue !== String(me.userId)) location.reload();
});

// ── Höhe der Kopfleiste (rahmen.js) ──────────────────────────────────────────────────────
// Die Tabs kleben per CSS unter der Topbar (top:var(--shell-h)). Deren Höhe ändert
// sich je nach Rolle (Admin-Pills, Fach-Auswahl) und bei schmalen Fenstern durch
// Umbruch - deshalb laufend nachmessen statt einmalig beim Start.
(function trackShellHeight() {
  const tb = document.querySelector('.topbar');
  if (!tb) return;
  updateShellHeight();
  if (window.ResizeObserver) new ResizeObserver(updateShellHeight).observe(tb);
  else window.addEventListener('resize', updateShellHeight);
})();

// ── Schnellanlegen in der Woche der Lernbegleitung (admin-woche.js) ──────────────────────
// Das Menue geht zu bei Escape, beim Tippen daneben und beim Scrollen - es steht fest im
// Fenster und wuerde sonst vom Feld wegwandern.
document.addEventListener('pointerdown', e => {
  const menue = document.getElementById('aw-schnell');
  if (menue && !menue.hidden && !menue.contains(e.target)) awSchnellZu();
});

document.addEventListener('keydown', e => { if (e.key === 'Escape') awSchnellZu(); });

window.addEventListener('scroll', () => awSchnellZu(), true);

// ── Menü "⋯" der Lerntheken-Übersicht ────────────────────────────────────────────────────
document.addEventListener('pointerdown', e => {
  const m = document.getElementById('ue-mehr');
  if (m && m.open && !m.contains(e.target)) m.open = false;
});

// ── Fenster (kern.js) ────────────────────────────────────────────────────────────────────
// Escape schliesst den obersten offenen Dialog.
document.addEventListener('keydown', e => {
  if (e.key !== 'Escape') return;
  const open = [...document.querySelectorAll('.overlay.open')];
  if (!open.length) return;
  e.preventDefault();
  closeModal(open[open.length - 1].id);
});

// Danebentippen schliesst ein Fenster - ausser es hat Eingaben (overlayKlick).
document.querySelectorAll('.overlay').forEach(el => el.addEventListener('click', overlayKlick));
