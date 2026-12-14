// App-Rahmen nach dem Anmelden: Rolle einrichten, Ansichten wechseln (showView), Reiter-Gruppen
// und Zahlen an den Reitern, Fortschritt an die Lerntheke im iframe.

// ══ App shell ════════════════════════════════════════════════════════════════
async function showApp() {
  document.getElementById('login-screen').style.display = 'none';
  const app = document.getElementById('app');
  app.style.display = 'flex';

  document.getElementById('bar-user').textContent = me.username;
  document.getElementById('bar-klasse').textContent = 'Tandem ' + me.klasse;

  // Erst das Passwort: solange es geändert werden muss, lädt die Seite nichts weiter - der Server
  // lehnt bis dahin ohnehin alles außer Passwort ändern/Abmelden ab (passwortwechselErzwingen).
  // Nach dem Ändern ruft doChangePw() showApp() noch einmal auf, dann läuft alles Folgende.
  if (me.mustChangePassword) {
    forcePasswordChange = true;
    const tabs = document.getElementById('app-tabs');
    if (tabs) tabs.style.display = 'none';
    showView('changepw');
    return;
  }

  await loadSubjectsMeta();
  activeSubject = defaultSubjectKey(); // persoenliches Standard-Fach als Startpunkt

  if (me.role === 'student') {
    const barKurs = document.getElementById('bar-kurs');
    if (barKurs) {
      // Die Kursung gilt seit dem Fächer-System PRO FACH. Ein einzelnes "E-Kurs" in der
      // Kopfzeile war deshalb bestenfalls die Mathe-Kursung und im schlechteren Fall
      // schlicht falsch. Jetzt je Angebotsfach ein Fach-Badge mit seinem Buchstaben;
      // "nur zugewiesen"-Fächer (Lernberatung) sind nicht gekurst und bleiben draußen.
      const teile = angebotsFaecher()
        .map(subj => ({ subj, kurs: fachKurs(me.subjectKurs, subj, me.kurs) }))
        .filter(x => x.kurs)
        .map(({ subj, kurs }) =>
          `<span class="bar-kurs-fach" title="${escHtml(subj.name)}: ${escHtml(kurs)}-Kurs">`
          + `<span class="lw-chip-subj" style="background:${subj.color};">${escHtml((subj.name || '?').charAt(0).toUpperCase())}</span>`
          + `${escHtml(kurs)}</span>`);
      barKurs.innerHTML = teile.join('');
      barKurs.className = 'pill';
      barKurs.style.display = teile.length ? '' : 'none';
    }
  }

  if (me.role === 'admin') {
    const barRole = document.getElementById('bar-role');
    const tabAdmin = document.getElementById('tab-admin');
    const tabLerntheke = document.getElementById('tab-lerntheke');
    const tabHome = document.getElementById('tab-home');
    if (barRole) {
      barRole.textContent = me.superAdmin ? 'Super-Admin' : 'Admin';
      barRole.style.display = '';
    }
    if (tabAdmin) tabAdmin.style.display = '';
    // Standard-Fach wählt nur ein Super-Admin selbst - bei normalen Admins legt es ein
    // Super-Admin in der Tandem-Übersicht fest, deshalb bleibt das Feld dort verborgen.
    const barSubj = document.getElementById('bar-default-subject');
    if (barSubj && me.superAdmin) {
      barSubj.innerHTML = '<option value="">Fach: keine Präferenz</option>' + angebotsFaecher().map(s => `<option value="${s.id}">Fach: ${escHtml(s.name)}</option>`).join('');
      barSubj.value = (me.defaultSubjectId != null) ? String(me.defaultSubjectId) : '';
      barSubj.style.display = '';
    }
    // Admins anlegen/löschen ist Super-Admin-Sache.
    const btnCreateAdmin = document.getElementById('btn-create-admin');
    if (btnCreateAdmin && me.superAdmin) btnCreateAdmin.style.display = '';
    const tabKlasse = document.getElementById('tab-klasse');
    if (tabKlasse) tabKlasse.style.display = '';
    const tabPlenum = document.getElementById('tab-plenum');
    if (tabPlenum) tabPlenum.style.display = '';
    const tabLzk = document.getElementById('tab-lzk');
    if (tabLzk) tabLzk.style.display = '';
    // Kein eigenständiger Lerntheke-/Start-Tab für Admins: die Vorschau einer Lerntheke
    // läuft ausschließlich über den 👁-Button (viewStudent()) in der Lerntheken-Übersicht,
    // und "Start" zeigt eigene Pokale/Talks, die Admins nicht haben.
    if (tabLerntheke) tabLerntheke.style.display = 'none';
    if (tabHome) tabHome.style.display = 'none';
  }

  // Die Halbjahr-Übersicht gibt es fuer beide Rollen: Lernbegleitungen sehen das ganze
  // Tandem, Schueler:innen dieselbe Auswertung nur fuer sich selbst.
  // Seit 2026-12-04 stecken Halbjahr-Übersicht und Allgemeine Infos bei Lernbegleitungen in den
  // zusammengelegten Reitern "Übersichten" und "Plenum & Infos" (REITER_GRUPPEN).
  const tabHalbjahr = document.getElementById('tab-halbjahr');
  if (tabHalbjahr) {
    tabHalbjahr.style.display = (me.role === 'admin') ? 'none' : '';
    tabHalbjahr.textContent = (me.role === 'admin') ? '🎓 Halbjahr-Übersicht' : '🎓 Mein Halbjahr';
  }
  const tabInfos = document.getElementById('tab-infos');
  if (tabInfos) tabInfos.style.display = (me.role === 'admin') ? 'none' : '';
  // Den Talks-Reiter haben seit 2026-12-09 nur noch Lernbegleitungen. Schueler:innen buchen und
  // antworten in "Meine Woche"/"Mein Kalender", den eigenen Talk verwalten sie am Termin
  // (openEigenerTalk), ihren Stand sehen sie auf der Startseite und in "Mein Halbjahr".
  const tabTalking = document.getElementById('tab-talking');
  if (tabTalking) tabTalking.style.display = (me.role === 'admin') ? '' : 'none';
  // Zahlen an den Reitern: beim Start und alle 5 Minuten nachsehen (neue Anfragen, Einladungen).
  clearInterval(_reiterZahlenUhr);
  _reiterZahlenUhr = setInterval(() => { if (document.visibilityState !== 'hidden') reiterZahlenNachladen(); }, 5 * 60 * 1000);
  const hjTitel = document.getElementById('hj-view-title');
  if (hjTitel) hjTitel.textContent = (me.role === 'admin')
    ? '🎓 Schüler:innen-Übersicht nach Halbjahr' : '🎓 Mein Halbjahr';

  if (me.role === 'admin') {
    // Lädt eine Lerntheke unsichtbar ins iframe vor, damit viewStudent() sofort Inhalt hat
    await loadLerntheken();
    // Landing page für Admins ist der Kalender (Tagesgeschäft: Termine, Deadlines) statt der
    // Lerntheken-Übersicht - die bleibt über den eigenen Tab weiterhin einen Klick entfernt.
    showView('calendar');
  } else {
    // Load metadata first so picker/switcher knows what's available
    if (!ltMeta.length) {
      try { const mr = await fetch('/api/lerntheken-meta'); if (mr.ok) ltMeta = await mr.json(); } catch {}
    }
    // Landing page ist jetzt die Pokale-/Talks-Übersicht (unabhängig von der Lerntheken-Anzahl) -
    // Lerntheken-Auswahl passiert nur noch über den eigenen "Mathe-Lerntheken"-Tab (showLerntheken()).
    await showHome();
  }
}

async function syncProgressToFrame() {
  // Wait a tick to ensure iframe JS has initialized
  await new Promise(r => setTimeout(r, 100));
  try {
    const r = await fetch('/api/progress');
    if (!r.ok) return;
    const data = await r.json();
    const frame = document.getElementById('lerntheke-frame');
    if (!frame.contentWindow) return;
    // Inject server data into iframe localStorage
    Object.entries(data).forEach(([k, v]) => {
      // For abgabe keys: merge server + local (union of all true values)
      if (k.includes('_abgabe_')) {
        const existing = frame.contentWindow.localStorage.getItem(k);
        if (existing && existing !== '{}') {
          try {
            const merged = Object.assign({}, JSON.parse(v || '{}'), JSON.parse(existing));
            frame.contentWindow.localStorage.setItem(k, JSON.stringify(merged));
            return;
          } catch {}
        }
      }
      // For progress arrays: take union of DB + local (preserves locally-saved progress on session expiry)
      const existing = frame.contentWindow.localStorage.getItem(k);
      try {
        const dbArr = JSON.parse(v || '[]');
        const localArr = JSON.parse(existing || '[]');
        if (Array.isArray(dbArr) && Array.isArray(localArr)) {
          frame.contentWindow.localStorage.setItem(k, JSON.stringify([...new Set([...dbArr, ...localArr])]));
          return;
        }
      } catch {}
      const isEmpty = !v || v === '[]' || v === '{}';
      const existingEmpty = !existing || existing === '[]' || existing === '{}';
      if (!isEmpty || existingEmpty) {
        frame.contentWindow.localStorage.setItem(k, v);
      }
    });
    // Inject kurs for this lerntheke
    const _frameLt = ltMeta.find(l => frame.src.includes(l.url.split('?')[0]));
    frame.contentWindow.localStorage.setItem('_kurs', _frameLt ? effectiveKurs(_frameLt.key) : (me?.kurs || 'E'));
    // Signal iframe: server data is ready, unlock saves
    frame.contentWindow.postMessage({ type: 'RELOAD_PROGRESS' }, '*');
    console.log('[Sync] Sent RELOAD_PROGRESS with keys:', Object.keys(data));
  } catch(e) { console.warn('[Sync] Progress sync failed:', e); }
}

// iPad: Nach dem Tippen (Tastatur geht zu) laesst iOS die Seite manchmal hochgeschoben stehen -
// dann fehlt oben die Stationsleiste. Waehrend die Lerntheke offen ist, gehoert die Seite
// immer ganz nach oben; der iframe scrollt seinen Inhalt selbst. Nur wenn die Tastatur wieder
// zu ist (sichtbarer Bereich wieder so hoch wie das Fenster) - waehrend sie offen ist, schiebt
// iOS absichtlich, damit das Eingabefeld sichtbar bleibt.
function ltSeiteNachOben() {
  const vv = window.visualViewport;
  if (!document.documentElement.classList.contains('lt-vollbild')) return;
  if (vv && vv.height < window.innerHeight - 1) return;
  if (window.scrollY || window.pageYOffset) window.scrollTo(0, 0);
}

// ══ View switching ═══════════════════════════════════════════════════════════
function updateShellHeight() {
  const tb = document.querySelector('.topbar');
  // Nur bei echter Höhe setzen: solange #app noch display:none ist (vor dem Login),
  // wäre offsetHeight 0 - dann würden die Tabs hinter der Topbar kleben, statt den
  // CSS-Fallback zu nutzen.
  if (tb && tb.offsetHeight > 0) {
    document.documentElement.style.setProperty('--shell-h', tb.offsetHeight + 'px');
  }
}

function showView(v) {
  const appEl = document.getElementById('app');
  if (appEl) appEl.className = `view-${v}`;
  document.documentElement.classList.toggle('lt-vollbild', v === 'lerntheke');
  if (v === 'lerntheke') updateShellHeight();
  ['lerntheke','home','picker','admin','talking','calendar','lzk','halbjahr','flammen','klasse','plenum','infos','changepw'].forEach(id => {
    const el = document.getElementById('view-' + id);
    if (!el) return;
    const isActive = (v === id);
    if (id === 'lerntheke') {
      el.style.display = isActive ? 'flex' : 'none';
    } else if (id === 'home' || id === 'picker' || id === 'admin' || id === 'talking' || id === 'calendar' || id === 'lzk' || id === 'halbjahr' || id === 'flammen' || id === 'klasse' || id === 'plenum' || id === 'infos') {
      el.style.display = isActive ? 'block' : 'none';
      el.style.flex = isActive ? '1' : '';
    } else {
      el.style.display = isActive ? 'flex' : 'none';
      el.style.flex = isActive ? '1' : '';
    }
    const tab = document.getElementById('tab-' + id);
    if (tab) { tab.classList.toggle('active', isActive); tab.setAttribute('aria-current', isActive ? 'page' : 'false'); }
  });
  // Picker gehört zum Lerntheke-Bereich, hat aber keinen eigenen Tab - Lerntheke-Tab mit hervorheben
  if (v === 'picker') {
    const tabLerntheke = document.getElementById('tab-lerntheke');
    if (tabLerntheke) { tabLerntheke.classList.add('active'); tabLerntheke.setAttribute('aria-current', 'page'); }
  }
  reiterUnterRendern(v);
  // Die Ansichten mit /api/calendar setzen die Zahlen selbst; sonst kurz nachsehen.
  if (!['calendar', 'lzk', 'plenum', 'home', 'changepw'].includes(v)) reiterZahlenNachladen();
  // Show back-to-picker bar only when in lerntheke view with multiple options
  const backBar = document.getElementById('picker-back-bar');
  if (backBar) {
    backBar.style.display = (v === 'lerntheke' && ltMeta.length > 1 && me && me.role !== 'admin') ? 'flex' : 'none';
    if (v === 'lerntheke') requestAnimationFrame(updateShellHeight);
  }
  if (v === 'admin') {
    loadStudents();
    clearInterval(adminRefreshTimer);
    adminRefreshTimer = setInterval(loadStudents, 30000);
  } else {
    clearInterval(adminRefreshTimer);
  }
  if (v === 'talking') { renderSubjectSwitch(); loadTalkingSessions(); }
  if (v === 'calendar') loadCalendar();
  if (v === 'halbjahr') loadHalbjahr();
  if (v === 'flammen') loadFlammen();
  if (v === 'klasse') loadKlasse();
  if (v === 'plenum') loadPlenum();
  if (v === 'infos') loadInfos();
  if (v === 'lzk') lzkUeOeffnen();
  if (v === 'changepw') {
    const forcedMsg = document.getElementById('cpw-forced-msg');
    const cancelBtn = document.getElementById('cpw-cancel-btn');
    if (forcedMsg) forcedMsg.style.display = forcePasswordChange ? '' : 'none';
    if (cancelBtn) cancelBtn.style.display = forcePasswordChange ? 'none' : '';
  }
}

// ── Zusammengelegte Reiter (Nutzerwunsch 2026-12-04) ──────────────────────────
// Lernbegleitungen: "📊 Übersichten" = Halbjahr- + Lerntheken-Übersicht + Flammen-Rangliste
// (seit 2026-12-09), "🖥️ Plenum & Infos" =
// Plenum + Allgemeine Infos. Die Ansichten selbst bleiben, wie sie sind; darunter steht ein
// Umschalter. Der Reiter öffnet IMMER den ersten Teil - bei den Übersichten das Halbjahr (Vorgabe
// des Users, 2026-12-04). Bewusst ohne Merken: "Lerntheken" öffnet sich auch von selbst (nach
// "Ansehen", nach dem Passwortwechsel), eine gemerkte Wahl wäre oft gar keine gewesen. Die
// Tandem-Übersicht (Accounts) bleibt ein eigener Reiter; Schüler:innen behalten ihre Reiter.
const REITER_GRUPPEN = [
  { key: 'uebersichten', tab: 'tab-admin',
    teile: [{ view: 'halbjahr', name: '🎓 Halbjahr' }, { view: 'admin', name: '📚 Lerntheken' },
            { view: 'flammen', name: '🔥 Flammen' }] },
  { key: 'plenum', tab: 'tab-plenum',
    teile: [{ view: 'plenum', name: '🖥️ Plenum' }, { view: 'infos', name: 'ℹ️ Allgemeine Infos' }] },
];
function reiterGruppeVon(v) {
  if (!me || me.role !== 'admin') return null;
  return REITER_GRUPPEN.find(g => g.teile.some(t => t.view === v)) || null;
}
function reiterGruppeOeffnen(key) {
  const g = REITER_GRUPPEN.find(x => x.key === key);
  if (g) showView(g.teile[0].view);
}
function reiterUnterRendern(v) {
  const el = document.getElementById('reiter-unter');
  if (!el) return;
  const g = reiterGruppeVon(v);
  el.hidden = !g;
  if (!g) { el.innerHTML = ''; return; }
  const tab = document.getElementById(g.tab);
  if (tab) { tab.classList.add('active'); tab.setAttribute('aria-current', 'page'); }
  el.innerHTML = g.teile.map(t => {
    const an = t.view === v;
    return `<button type="button" class="subject-btn${an ? ' active' : ''}" aria-current="${an ? 'page' : 'false'}" onclick="showView('${t.view}')">${escHtml(t.name)}</button>`;
  }).join('');
}

// ── Zahlen an den Reitern (Nutzerwunsch 2026-12-04) ──────────────────────────
// Was dort wartet, gezählt wie in den Listen dahinter: Lernbegleitungen an "Talks" die Talks zum
// Bewerten (wie "Noch zu bewerten" im Standard-Fach), an "LZK" offene Anfragen + LZK zum Bewerten
// (wie im LZK-Reiter, der mit dem Standard-Fach öffnet); Schüler:innen an "Mein Kalender" die
// offenen Einladungen (dort beantworten sie sie). Quelle ist immer /api/calendar.
let _reiterZahlenUhr = null, _reiterZahlenLaeuft = null, _reiterZahlenNochmal = false;
function reiterZahlen(daten, heute) {
  if (me && me.role === 'admin') {
    const z = awZuErledigen(heute, daten);
    const lzk = lzkOffeneAufgaben(daten.lzk, lzkStandardFach(), calDateStr(heute));
    return { talking: z.talks, lzk: lzk.anfragen.length + lzk.zuBewerten.length,
      lzkAnfragen: lzk.anfragen.length, lzkBewerten: lzk.zuBewerten.length };
  }
  return { calendar: mwOffeneEinladungen(daten.slots).length };
}
function reiterZahlSetzen(reiter, n, titel) {
  const el = document.getElementById('tab-zahl-' + reiter);
  if (!el) return;
  el.textContent = n ? String(n) : '';
  el.title = n ? titel : '';
  el.style.display = n ? '' : 'none';
}
function reiterZahlenSetzen(daten) {
  if (!me || !daten) return;
  const z = reiterZahlen(daten, new Date());
  const mz = (n, eins, viele) => `${n} ${n === 1 ? eins : viele}`;
  if (me.role === 'admin') {
    reiterZahlSetzen('talking', z.talking, mz(z.talking, 'Talk', 'Talks') + ' zu bewerten');
    reiterZahlSetzen('lzk', z.lzk, [z.lzkAnfragen ? mz(z.lzkAnfragen, 'offene Anfrage', 'offene Anfragen') : '',
      z.lzkBewerten ? mz(z.lzkBewerten, 'LZK', 'LZK') + ' zu bewerten' : ''].filter(Boolean).join(', '));
  } else {
    reiterZahlSetzen('calendar', z.calendar, mz(z.calendar, 'Einladung', 'Einladungen') + ' offen');
  }
}
// Holt /api/calendar nur für die Zahlen. Läuft schon eine Abfrage, kommt danach genau eine weitere.
async function reiterZahlenNachladen() {
  if (!me) return;
  if (_reiterZahlenLaeuft) { _reiterZahlenNochmal = true; return; }
  _reiterZahlenLaeuft = true;
  try {
    const r = await fetch('/api/calendar');
    if (r && r.ok) reiterZahlenSetzen(await r.json());
  } catch (e) { /* die alten Zahlen bleiben stehen */ }
  _reiterZahlenLaeuft = null;
  if (_reiterZahlenNochmal) { _reiterZahlenNochmal = false; return reiterZahlenNachladen(); }
}
