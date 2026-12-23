// Lerntheken-Übersicht der Lernbegleitung: Tabelle je Schüler:in, Korrektur, Kurs, Freigabe,
// Ansicht als Schüler:in, CSV-Export.

// ══ Admin: load students ══════════════════════════════════════════════════════
let adminRefreshTimer = null;
async function loadStudents() {
  try {
    // Load lerntheke metadata once
    if (!ltMeta.length) {
      const mr = await fetch('/api/lerntheken-meta');
      if (mr.ok) ltMeta = await mr.json();
    }

    loadLzkPanel();

    const r = await fetch('/api/admin/students');
    if (!r.ok) { console.error('loadStudents failed:', r.status); return; }
    allStudents = await r.json();
    // Ansehen schreibt nie. Hier lief frueher autoMigrateLzk() - bei jedem Laden (alle 30 s)
    // legte es fuer "verwaiste" LZK eine Lerntheken-LZK an und kopierte so auch freie LZK
    // (Fehler bis 7ba7a50). Die Altdaten, fuer die es gedacht war, gibt es nicht mehr.

    const sr = await fetch('/api/admin/stats');
    if (sr.ok) {
      const stats = await sr.json();
      document.getElementById('admin-title').textContent = `Tandem ${stats.klasse} – Fortschritt`;
      const lt = ltMeta[0];
      const statCards = lt ? Object.entries(lt.groups).map(([g, grp]) => {
        const n = allStudents.filter(s => {
          if (s.aktiv === false) return false;
          const ap = buildAp(s, lt);
          const gd = parseGroupsForLt(lt, ap[lt.key], ap[lt.abgabeKey], s.korrektur);
          return gd[g] && gd[g].complete;
        }).length;
        const label = g === 'Pflicht' ? `${g} ✓` : `${g} LZK bereit`;
        return `<div class="stat-card"><div class="stat-val">${n}</div><div class="stat-lbl">${label}</div></div>`;
      }).join('') : '';
      document.getElementById('stats-row').innerHTML = `
        <div class="stat-card"><div class="stat-val">${stats.total}</div><div class="stat-lbl">Schüler:innen</div></div>
        <div class="stat-card"><div class="stat-val">${stats.active}</div><div class="stat-lbl">Aktiv (7 Tage)</div></div>
        ${statCards}
      `;
    }
    filterTable();
  } catch(e) { console.error('loadStudents error:', e); }
}

// Zeichnet die Tabelle; gesucht = der Suchbegriff, nach dem `students` schon gefiltert ist (filterTable).
function renderTable(students, gesucht = '') {
  // Passive Schüler:innen (Klassen-Übersicht → "⏸ Passiv") tauchen in der Lerntheken-Übersicht
  // nicht mehr auf - Verwaltung/Reaktivierung bleibt weiterhin über die Klassen-Übersicht möglich.
  students = students.filter(s => s.aktiv !== false);
  const tbody = document.getElementById('stbl');
  const lt = ltMeta[0];
  const thead = tbody.closest('table').querySelector('thead tr');

  if (!students.length) {
    if (thead) thead.innerHTML = '<th>Name</th><th>–</th>';
    tbody.innerHTML = `<tr><td colspan="2" style="color:var(--ink2);text-align:center;padding:24px;">${gesucht ? `Niemand gefunden für „${escHtml(gesucht)}“.` : 'Noch keine Schüler:innen angelegt.'}</td></tr>`;
    return;
  }

  // ── MATRIX MODE ────────────────────────────────────────────────────────────
  if (adminViewMode === 'matrix') {
    if (thead) {
      thead.innerHTML = '<th>Name</th>' +
        ltMeta.map(l => `<th>${l.title}</th>`).join('') +
        '<th>Zuletzt aktiv</th><th></th>';
    }
    tbody.innerHTML = students.map(s => {
      const ltCells = ltMeta.map(lti => {
        const { groups, pct } = studentLtStats(s, lti);
        const color = pct===100?'#16a34a':pct>0?'#d97706':'#94a3b8';
        const bg    = pct===100?'#f0fdf4':pct>0?'#fffbeb':'#f8fafc';
        const groupOrder = Object.keys(lti.groups);
        const gBadges = groupOrder.map(g => {
          const st = groups[g]||{};
          const c = st.stationsOk?'#16a34a':st.done>0?'#d97706':'#94a3b8';
          const bb= st.stationsOk?'#f0fdf4':st.done>0?'#fffbeb':'#f8fafc';
          return `<span class="lt-pct-g" style="background:${bb};color:${c};">${g[0]}:${st.stationsOk?'✓':(st.done||0)+'/'+st.req}</span>`;
        }).join('');
        return `<td><div class="lt-pct-cell">
          <span class="lt-pct-pill" style="background:${bg};color:${color};">${pct===100?'✓ ':''} ${pct}%</span>
          <div class="lt-pct-groups">${gBadges}</div>
        </div></td>`;
      }).join('');
      const lai = s.last_active_info;
      const lastDate = lai&&lai.updated_at ? new Date(lai.updated_at).toLocaleDateString('de-DE',{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'}) : '–';
      return `<tr data-name="${s.username}">
        <td style="font-weight:600;cursor:pointer;" onclick="openStudentSummary(${s.id},'${s.username}')">${s.username} <span style="color:var(--blue);font-size:11px;">↗</span></td>
        ${ltCells}
        <td style="color:var(--ink2);">${lastDate}</td>
        <td><div class="action-btns">
          <button class="btn-icon" onclick="viewStudent(${s.id},'${s.username}')">👁</button>
        </div></td>
      </tr>`;
    }).join('');
    return;
  }

  // ── GROUPS MODE (default) ──────────────────────────────────────────────────
  const multiLt = ltMeta.length > 1;
  const colCount = lt ? Object.keys(lt.groups).length + 5 + (multiLt ? 1 : 0) : 9;

  // Update table header dynamically
  if (thead && lt) {
    const groupHeaders = Object.entries(lt.groups)
      .map(([g, info]) => `<th>${info.emoji} ${g}</th>`).join('');
    const ltHeader = multiLt ? '<th>Mathe-Lerntheke</th>' : '';
    thead.innerHTML = `<th>Name</th>${groupHeaders}<th>Abgaben</th><th>Korrektur</th><th>LZK</th>${ltHeader}<th>Zuletzt aktiv</th><th></th>`;
  }

  tbody.innerHTML = students.map(s => {
    // Support both new format (all_progress) and old server format (prog/abgabe)
    const ap = buildAp(s, lt);

    // Determine the effective lerntheke for this student (needed for all columns)
    // Priority: 1) DB-assigned active_lerntheke, 2) last-touched LT, 3) first in ltMeta
    const lai = s.last_active_info;
    const lastDate = lai && lai.updated_at
      ? new Date(lai.updated_at).toLocaleDateString('de-DE',{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'})
      : '–';
    const lastLt = lai ? ltMeta.find(l => lai.key && lai.key.startsWith(l.key.split('_v')[0])) : null;
    const activeLtKey = (lastLt || ltMeta[0] || {}).key || (lt||{}).key;
    const kor = korForLt(s.korrektur, activeLtKey);

    // Per-lerntheke group stats
    const ltRows = ltMeta.map(lti => {
      const g = parseGroupsForLt(lti, ap[lti.key], ap[lti.abgabeKey], kor);
      return { lti, g };
    });
    const activeLtRow = ltRows.find(r => r.lti.key === activeLtKey);
    const { lti: primaryLt, g } = activeLtRow || ltRows[0] || { lti: lt, g: {} };
    const primaryGroupOrder = primaryLt ? Object.keys(primaryLt.groups) : [];
    // Tabellenkopf ist über alle Lerntheken hinweg fix (aus ltMeta[0]) - jede Zeile muss
    // genau so viele <td> liefern, sonst verschiebt sich der Inhalt für Lerntheken mit
    // weniger Gruppen (z.B. Wahrscheinlichkeit und Zufall ohne Aufbau).
    const headerGroupOrder = lt ? Object.keys(lt.groups) : primaryGroupOrder;

    const groupCells = headerGroupOrder.map(grp => {
      if (!primaryLt || !primaryLt.groups || !primaryLt.groups[grp]) {
        return `<td><span style="color:var(--ink2);font-size:12px;">–</span></td>`;
      }
      const st = g[grp] || { done:0, req:1, total:1, complete:false, stationsOk:false };
      const pct = st.total > 0 ? Math.min(100, Math.round(st.done / st.total * 100)) : 0;
      const cls = st.complete ? 'gpill-ok' : st.stationsOk ? 'gpill-partial' : 'gpill-none';
      const lbl = st.complete ? '✓' : `${st.done}/${st.req}`;
      return `<td>
        <span class="gpill ${cls}">${lbl}</span>
        <div class="mini-bar" style="margin-top:4px;">
          <div class="mini-fill" style="width:${pct}%;background:${st.complete?'#16a34a':st.stationsOk?'#d97706':'#3b82f6'};"></div>
        </div>
      </td>`;
    }).join('');

    const nonPflicht = primaryGroupOrder.filter(g => g !== 'Pflicht');
    const abgaben = nonPflicht
      .filter(gr => g[gr] && g[gr].abgabe)
      .map(gr => `<span class="gpill gpill-ok">${gr}</span>`)
      .join('') || '<span style="color:var(--ink2);font-size:12px;">–</span>';

    const korCell = nonPflicht.map(gr => {
      const k = kor[gr] || {};
      const st = k.status || 'ausstehend';
      const hasAbgabe = g[gr] && g[gr].abgabe;
      const hasKor = k.status && k.status !== 'ausstehend';
      if (!hasAbgabe && !hasKor) return '';
      return `<div class="kor-cell" style="margin-bottom:2px;">
        <span style="font-size:10px;color:var(--ink2);font-weight:600;">${gr}${hasAbgabe?' 📋':''}</span>
        <div style="display:flex;gap:4px;">
          <button class="kor-btn bestanden ${st==='bestanden'?'active':''}"
            onclick="setKorrektur(${s.id},'${gr}','bestanden','${primaryLt ? primaryLt.key : ''}',event)">✓</button>
          <button class="kor-btn nicht_bestanden ${st==='nicht_bestanden'?'active':''}"
            onclick="setKorrektur(${s.id},'${gr}','nicht_bestanden','${primaryLt ? primaryLt.key : ''}',event)">✗</button>
        </div>
      </div>`;
    }).join('');

    const activeLt = lastLt || primaryLt;
    const ltCell = multiLt
      ? `<td>${lastLt ? `<span class="gpill pill-blue">${lastLt.title}</span>` : '–'}</td>`
      : '';

    const globalKurs = s.kurs || 'E';
    const accessToggles = ltMeta.map(lti => {
      const accessEntry = (s.access||[]).find(a => a.lerntheke === lti.key);
      const gesperrt = accessEntry ? accessEntry.gesperrt : true;
      const ltKurs = accessEntry?.kurs || globalKurs;
      const overrideClass = accessEntry?.kurs ? (ltKurs==='G'?'kurs-g':'kurs-e') : 'kurs-e';
      const overrideStyle = accessEntry?.kurs ? '' : 'opacity:.4;';
      const kursBtnHtml = !gesperrt
        ? `<button class="kurs-lt-btn ${overrideClass}" style="${overrideStyle}"
            title="Kurs für diese Mathe-Lerntheke (überschreibt globalen Kurs)"
            onclick="setKursLt(event,${s.id},'${lti.key}','${ltKurs==='G'?'E':'G'}',this,'${globalKurs}')">${ltKurs}</button>`
        : '';
      return `<span style="display:inline-flex;align-items:center;gap:2px;">
        <button class="access-btn ${gesperrt?'locked':'open'}"
          onclick="toggleAccess(${s.id},'${lti.key}',${!gesperrt},this)">
          ${gesperrt?'🔒':'🔓'} ${lti.title.split(' ').slice(-1)[0]}
        </button>${kursBtnHtml}</span>`;
    }).join('');

    return `<tr data-name="${s.username}">
      <td style="font-weight:600;cursor:pointer;" onclick="openStudentSummary(${s.id},'${s.username}')">
        ${s.username} <span style="color:var(--blue);font-size:11px;">↗</span>
        <button class="kurs-btn ${globalKurs==='G'?'kurs-g':'kurs-e'}" style="margin-left:4px;"
          title="Globaler Kurs – klicken zum Wechseln"
          onclick="setKurs(event,${s.id},'${globalKurs==='G'?'E':'G'}',this)">${globalKurs}-Kurs</button>
      </td>
      ${groupCells}
      <td>${abgaben}</td>
      <td>${korCell||'<span style="color:var(--ink2);font-size:12px;">–</span>'}</td>
      <td>${lzkCellHtml(s.lzk, s, activeLt)}</td>
      ${ltCell}
      <td style="color:var(--ink2);">${lastDate}</td>
      <td>
        <div class="action-btns">
          <button class="btn-icon" onclick="viewStudent(${s.id},'${s.username}')">👁</button>
        </div>
        <div class="access-toggle">${accessToggles}</div>
      </td>
    </tr>`;
  }).join('');
}

function openStudentSummary(userId, username) {
  const s = allStudents.find(st => st.id === userId);
  if (!s) return;
  document.getElementById('summary-name').textContent = `Arbeitsstand: ${username}`;
  const content = ltMeta.map(lt => {
    const { groups, pct } = studentLtStats(s, lt);
    const color = pct===100?'#16a34a':pct>0?'#d97706':'#94a3b8';
    const groupBadges = ltGruppenPills(lt, groups);
    return `<div class="summary-lt">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
        <div class="summary-lt-title">${lt.title}</div>
        <button class="btn-sm" onclick="closeModal('modal-summary');viewStudent(${userId},'${username}')">👁 Ansehen</button>
      </div>
      <div class="summary-groups">${groupBadges}</div>
      <div class="summary-bar-wrap"><div class="summary-bar-fill" style="width:${pct}%;background:${color};"></div></div>
      <div class="summary-pct">${pct}% der Anforderungen</div>
    </div>`;
  }).join('');
  document.getElementById('summary-content').innerHTML = content || '<p style="color:var(--ink2);">Keine Mathe-Lerntheken gefunden.</p>';
  openModal('modal-summary');
}

// Je Gruppe einer Lerntheke eine Pille (Stationen, 📋 Abgabe, ✓ Bestanden) - im Arbeitsstand-
// Fenster und im Personen-Fenster.
function ltGruppenPills(lt, groups) {
  return Object.keys(lt.groups).map(g => {
    const st = groups[g]||{};
    const grp = lt.groups[g];
    const c  = st.complete?'#16a34a':st.stationsOk?'#d97706':'#94a3b8';
    const bb = st.complete?'#f0fdf4':st.stationsOk?'#fffbeb':'#f8fafc';
    let txt = st.stationsOk ? `${grp.emoji} ${g} ✓` : `${grp.emoji} ${g}: ${st.done||0}/${st.req}`;
    if (g!=='Pflicht') {
      if (st.abgabe) txt += ' 📋';
      if (st.korOk) txt += ' ✓ Bestanden';
      else if (st.abgabe) txt += ' ⏳';
    }
    return `<span class="gpill" style="background:${bb};color:${c};">${txt}</span>`;
  }).join('');
}

// Die Tabelle mit der Suche, die gerade im Feld steht. Alles, was neu zeichnet, geht hier durch - die
// Übersicht lädt alle 30 s neu, und dabei sprang sie bis 2026-12-23 auf alle zurück.
function filterTable() {
  const feld = document.getElementById('search-inp');
  const q = String((feld && feld.value) || '').trim().toLowerCase();
  renderTable(allStudents.filter(s => String(s.username || '').toLowerCase().includes(q)), q);
}

// ══ CSV Export ════════════════════════════════════════════════════════════════

async function setKorrektur(userId, gruppe, status, lerntheke, event) {
  event.stopPropagation();
  await sendeOderMelde('/api/admin/korrektur', { userId, gruppe, status, lerntheke: lerntheke || '' },
    'Die Korrektur ließ sich nicht speichern.');
  loadStudents();
}

// ── Active Lerntheke (Student) ────────────────────────────────────────────────

// ── Kurs-Buttons ──────────────────────────────────────────────────────────────
async function setKurs(e, userId, newKurs, btn, subjectId) {
  e.stopPropagation();
  if (!(await sendeOderMelde('/api/admin/set-kurs', { userId, kurs: newKurs, subjectId }, 'Der Kurs ließ sich nicht ändern.'))) return;
  const s = allStudents.find(st => st.id === userId);
  if (s) {
    const subj = subjectId ? subjectById(subjectId) : subjectByKey('mathe');
    if (!subjectId || (subj && subj.key === 'mathe')) s.kurs = newKurs;
    if (subj) { s.subject_kurs = s.subject_kurs || {}; s.subject_kurs[subj.key] = newKurs; }
  }
  btn.textContent = subjectId ? newKurs : (newKurs + '-Kurs');
  btn.className = `kurs-btn ${newKurs==='G'?'kurs-g':'kurs-e'}`;
  btn.onclick = e2 => setKurs(e2, userId, newKurs==='G'?'E':'G', btn, subjectId);
}

async function setAktiv(e, userId, newAktiv) {
  e.stopPropagation();
  if (!(await sendeOderMelde('/api/admin/set-aktiv', { userId, aktiv: newAktiv }, 'Das ließ sich nicht ändern.'))) return;
  const s = allStudents.find(st => st.id === userId);
  if (s) s.aktiv = newAktiv;
  // Volles Re-Render statt In-Place-Patch, da sich die Zeilenposition ändert
  // (aktiv/passiv sortiert die Klassen-Übersicht neu).
  renderKlasseTable();
}

async function setKursLt(e, userId, ltKey, newKurs, btn, globalKurs) {
  e.stopPropagation();
  if (!(await sendeOderMelde('/api/admin/set-kurs', { userId, kurs: newKurs, lerntheke: ltKey }, 'Der Kurs ließ sich nicht ändern.'))) return;
  const s = allStudents.find(st => st.id === userId);
  if (s) {
    const acc = (s.access||[]).find(a => a.lerntheke === ltKey);
    if (acc) acc.kurs = newKurs; else (s.access = s.access||[]).push({ lerntheke: ltKey, gesperrt: false, kurs: newKurs });
  }
  const isOverride = newKurs !== globalKurs;
  btn.textContent = newKurs;
  btn.className = `kurs-lt-btn ${newKurs==='G'?'kurs-g':'kurs-e'}`;
  btn.style.opacity = isOverride ? '1' : '.4';
  btn.onclick = e2 => setKursLt(e2, userId, ltKey, newKurs==='G'?'E':'G', btn, globalKurs);
}

// ── Access Toggle ─────────────────────────────────────────────────────────────
async function toggleAccess(userId, lerntheke, gesperrt, btn) {
  if (!(await sendeOderMelde('/api/admin/access', { userId, lerntheke, gesperrt },
    gesperrt ? 'Das Sperren hat nicht geklappt.' : 'Das Freischalten hat nicht geklappt.'))) return;
  // Auch in den geladenen Daten - sonst zeigt die Suche bis zum nächsten Laden den alten Stand.
  const s = allStudents.find(st => st.id === userId);
  if (s) {
    const acc = (s.access || []).find(a => a.lerntheke === lerntheke);
    if (acc) acc.gesperrt = gesperrt; else (s.access = s.access || []).push({ lerntheke, gesperrt, kurs: null });
  }
  btn.className = `access-btn ${gesperrt?'locked':'open'}`;
  btn.innerHTML = `${gesperrt?'🔒':'🔓'} ${btn.textContent.trim().split(' ').slice(-1)[0]}`;
  btn.onclick = () => toggleAccess(userId, lerntheke, !gesperrt, btn);
}

// ── Ansicht einer Schüler:in ("Ansicht von …") ────────────────────────────────
// Zeigt die zuletzt bearbeitete Lerntheke (oder die in der Auswahl gewählte) so, wie die Person sie sieht: ihr Stand, ihre Kursung, ihre
// Korrektur und LZK. Nur zum Ansehen - das iframe speichert nichts (ansicht in RELOAD_PROGRESS), und
// lernstandMerken() nimmt von Lernbegleitungen nichts an.
let viewingStudent = null;

async function viewStudent(userId, username, ltKey) {
  const s = allStudents.find(st => st.id === userId);
  const lai = s && s.last_active_info;   // zuletzt bearbeitet
  const lt = ltMeta.find(l => l.key === ltKey) || (lai && ltMeta.find(l => lai.key && lai.key.startsWith(l.key.split('_v')[0]))) || ltMeta[0];
  if (!s || !lt) return;
  let progress, korrektur;
  try {
    const [pr, kr] = await Promise.all([fetch('/api/admin/student-progress/' + userId),
      fetch('/api/admin/korrektur/' + userId + '?lerntheke=' + encodeURIComponent(lt.key))]);
    if (!pr.ok || !kr.ok) throw new Error(pr.status + '/' + kr.status);
    progress = (await pr.json()).progress; korrektur = await kr.json();
  } catch (e) {
    console.error('viewStudent error:', e);
    meldung('Der Stand von ' + username + ' ließ sich nicht laden.', 'fehler');
    return;
  }
  viewingStudent = { userId, username };
  const frame = document.getElementById('lerntheke-frame');
  showView('lerntheke');
  showStudentBanner(username);
  document.getElementById('lt-select').value = lt.url;
  frame.onload = async () => {
    await new Promise(res => setTimeout(res, 100));
    if (!frame.contentWindow || !viewingStudent || viewingStudent.userId !== userId) return;
    lernstandSchluessel().forEach(k => localStorage.removeItem(k));
    Object.entries(progress).forEach(([k, v]) => localStorage.setItem(k, v));
    localStorage.setItem('_kurs', (s.access || []).find(a => a.lerntheke === lt.key)?.kurs || s.kurs || 'E');
    frame.contentWindow.postMessage({ type: 'RELOAD_PROGRESS', ansicht: { korrektur, lzk: s.lzk || [] } }, '*');
  };
  frame.src = lt.url + '?v=' + Date.now();
}

function showStudentBanner(username) {
  let banner = document.getElementById('student-view-banner');
  if (!banner) {
    banner = document.createElement('div');
    banner.id = 'student-view-banner';
    banner.style.cssText = 'background:#7c3aed;color:white;padding:8px 20px;font-size:13px;font-weight:600;display:flex;align-items:center;gap:12px;flex-shrink:0;';
    const tabsEl = document.getElementById('app-tabs');
    tabsEl.parentNode.insertBefore(banner, tabsEl.nextSibling);
  }
  banner.innerHTML = '👁 Ansicht von: <strong>' + escHtml(username) + '</strong> &nbsp;–&nbsp; Nur Lesemodus <button onclick="exitStudentView()" style="margin-left:auto;background:rgba(255,255,255,.2);border:none;color:white;padding:4px 10px;border-radius:5px;cursor:pointer;font-weight:600;">✕ Beenden</button>';
  banner.style.display = 'flex';
}

function exitStudentView() {
  viewingStudent = null;
  const banner = document.getElementById('student-view-banner');
  if (banner) banner.style.display = 'none';
  // Nichts von der Person stehen lassen - weder im Speicher noch im iframe.
  lernstandSchluessel().forEach(k => localStorage.removeItem(k));
  localStorage.removeItem('_kurs');
  const frame = document.getElementById('lerntheke-frame');
  frame.onload = null;
  frame.src = 'about:blank';
  showView('admin');
}

function exportCSV() {
  const lt = ltMeta[0];
  if (!lt) return;
  const groups = Object.keys(lt.groups);
  const nonPflicht = groups.filter(g => g !== 'Pflicht');
  const header = ['Name', ...groups, ...nonPflicht.map(g => g+'-Abgabe'), 'Zuletzt aktiv'].join(',') + '\n';
  const rows = allStudents.map(s => {
    const ap = s.all_progress || {};
    const g = parseGroupsForLt(lt, ap[lt.key], ap[lt.abgabeKey], s.korrektur);
    const lai = s.last_active_info;
    const lastDate = lai && lai.updated_at ? new Date(lai.updated_at).toLocaleDateString('de-DE') : '–';
    return [
      s.username,
      ...groups.map(gr => g[gr] ? g[gr].done+'/'+g[gr].req : '0/0'),
      ...nonPflicht.map(gr => g[gr] && g[gr].abgabe ? 'ja' : 'nein'),
      lastDate
    ].join(',');
  }).join('\n');
  const blob = new Blob(['\uFEFF'+header+rows], { type:'text/csv;charset=utf-8;' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `lerntheke_${me.klasse}_${new Date().toISOString().slice(0,10)}.csv`;
  a.click();
}
