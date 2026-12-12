// Lerntheken: Metadaten, Stand je Gruppe, Kursung, Auswahl und Start im iframe.

// Lerntheke metadata – loaded dynamically from /api/lerntheken-meta
let ltMeta = [];
let adminViewMode = 'groups'; // 'groups' | 'matrix'
let accessData = {}; // filled in loadPickerData(); used globally for effectiveKurs
function effectiveKurs(ltKey) {
  return accessData['_kurs_' + ltKey] || accessData['_kursDefault'] || me?.kurs || 'E';
}

async function syncStations() {
  if (!ltMeta.length) return;
  const btn = document.getElementById('btn-sync');
  const orig = btn.textContent;
  btn.disabled = true; btn.textContent = '⟳ Synchronisiere…';
  const results = [];
  for (const lt of ltMeta) {
    const r = await fetch(`/api/admin/sync-stations/${lt.id}`, { method: 'POST' });
    const d = await r.json();
    results.push(r.ok ? `${lt.title}: ${d.stations} Stationen ✓` : `${lt.title}: ${d.error}`);
  }
  btn.disabled = false; btn.textContent = orig;
  Object.keys(ltMetaCache || {}).forEach(k => delete ltMetaCache[k]);
  ltMeta = []; // force reload on next admin open
  meldung('Sync abgeschlossen:\n' + results.join('\n'));
}

function toggleAdminView() {
  adminViewMode = adminViewMode === 'groups' ? 'matrix' : 'groups';
  const btn = document.getElementById('btn-view-toggle');
  if (btn) btn.textContent = adminViewMode === 'groups' ? '📊 Baustein-Übersicht' : '📋 Gruppen-Detail';
  renderTable(allStudents);
}

function buildAp(s, lt) {
  const ap = Object.assign({}, s.all_progress || {});
  if (!s.all_progress && lt) {
    if (s.prog   != null) ap[lt.key]       = typeof s.prog   === 'string' ? s.prog   : JSON.stringify(s.prog);
    if (s.abgabe != null) ap[lt.abgabeKey] = typeof s.abgabe === 'string' ? s.abgabe : JSON.stringify(s.abgabe);
  }
  return ap;
}

function computeLtStats(lt, progVal, abgabeVal, kor, lzkRows, kurs) {
  if (!lt || !lt.groups) return { groups: {}, pct: 0, steps: 0, total: 0 };
  kurs = kurs || 'E';
  const groups = parseGroupsForLt(lt, progVal, abgabeVal, kor || {});
  let steps = 0, total = 0;
  Object.entries(lt.groups).forEach(([g, grp]) => {
    if (kurs === 'G' && g === 'Aufbau') return;
    const st = groups[g] || {};
    steps += Math.min(st.done || 0, grp.required); total += grp.required;
    if (g !== 'Pflicht') {
      if (st.abgabe) { steps++; total++; }
      if (st.korOk && st.abgabe) { steps++; total++; }
      const lzk = (lzkRows||[]).find(l => l.lerntheke === lt.key && l.typ === g);
      if (lzk) { total++; if (lzk.status === 'bestanden') steps++; }
    }
  });
  return { groups, pct: total ? Math.round(steps / total * 100) : 0, steps, total };
}

// Compute per-lerntheke stats for one student
function studentLtStats(s, lt) {
  const ap = buildAp(s, lt);
  const kurs = (s.access||[]).find(a => a.lerntheke === lt.key)?.kurs || s.kurs || 'E';
  return computeLtStats(lt, ap[lt.key], ap[lt.abgabeKey], s.korrektur, s.lzk || [], kurs);
}

function korForLt(korrekturRaw, ltKey) {
  if (!korrekturRaw) return {};
  // korrekturRaw may be an array [{gruppe,status,notiz,lerntheke}] or a plain object {gruppe:{status,notiz}}
  if (Array.isArray(korrekturRaw)) {
    const out = {};
    korrekturRaw.forEach(row => {
      if (row.lerntheke === ltKey || row.lerntheke === '') out[row.gruppe] = { status: row.status, notiz: row.notiz };
    });
    return out;
  }
  // Legacy plain object: filter by lerntheke field on each value if present
  const out = {};
  Object.entries(korrekturRaw).forEach(([g, v]) => {
    if (!v) return;
    if (!v.lerntheke || v.lerntheke === ltKey || v.lerntheke === '') out[g] = v;
  });
  return out;
}

function parseGroupsForLt(lt, progVal, abgabeVal, korrekturRaw) {
  if (!lt || !lt.groups) return {};
  const prog = safeJSON(progVal);
  const abg  = safeJSON(abgabeVal);
  const kor  = korForLt(korrekturRaw, lt.key);
  const done = new Set();
  if (Array.isArray(prog)) prog.forEach(id => done.add(Number(id)));
  else if (typeof prog === 'object' && prog !== null)
    Object.keys(prog).forEach(k => { if (prog[k]) done.add(Number(k)); });
  const result = {};
  Object.keys(lt.groups).forEach(g => {
    const grp = lt.groups[g];
    const cnt = lt.stations.filter(s => s.group === g && done.has(s.id)).length;
    const mandatory = lt.stations.filter(s => s.group === g && s.mandatory);
    const mandatoryDone = mandatory.filter(s => done.has(s.id)).length;
    const abgabe = !!(abg && abg[g]);
    const korStatus = (kor[g] && kor[g].status) || 'ausstehend';
    const korOk = korStatus === 'bestanden';
    const stationsOk = cnt >= grp.required && mandatoryDone >= mandatory.length;
    result[g] = {
      done: cnt, req: grp.required, total: grp.total,
      stationsOk, abgabe, korStatus, korOk,
      mandatoryDone, mandatoryTotal: mandatory.length,
      complete: stationsOk && (g === 'Pflicht' || (abgabe && korOk))
    };
  });
  return result;
}

// backward-compat wrapper (uses first lerntheke)
function parseGroups(progStr, abgabeStr, korrekturObj) {
  if (!ltMeta.length) return {};
  return parseGroupsForLt(ltMeta[0], progStr, abgabeStr, korrekturObj);
}

async function loadLerntheken() {
  try {
    const r = await fetch('/api/lerntheken');
    const list = await r.json();
    const picker = document.getElementById('lt-picker');
    const sel = document.getElementById('lt-select');
    const frame = document.getElementById('lerntheke-frame');

    if (list.length === 0) {
      frame.src = '/lerntheken/kreise-und-zylinder.html?v=' + Date.now();
      return;
    }

    // Populate dropdown
    sel.innerHTML = list.map(l =>
      `<option value="${l.url}">${l.title}</option>`
    ).join('');

    // Show picker only if multiple lerntheken exist
    if (list.length > 1) picker.style.display = 'flex';

    // Load first (or restore last used)
    const lastUrl = localStorage.getItem('lastLerntheke') || list[0].url;
    const validUrl = list.find(l => l.url === lastUrl) ? lastUrl : list[0].url;
    sel.value = validUrl;
    if (me && me.role !== 'admin') frame.onload = syncProgressToFrame;
    frame.src = validUrl + '?v=' + Date.now();
  } catch(e) {
    // Fallback
    const frame = document.getElementById('lerntheke-frame');
    if (me && me.role !== 'admin') frame.onload = syncProgressToFrame;
    frame.src = '/lerntheken/kreise-und-zylinder.html';
  }
}

function switchLerntheke(url) {
  const frame = document.getElementById('lerntheke-frame');
  frame.src = url + '?v=' + Date.now();
  localStorage.setItem('lastLerntheke', url);
}

async function showLerntheken() {
  await loadPickerData();
  if (ltMeta.length <= 1) { await startLerntheke(ltMeta[0] ? ltMeta[0].url : null); return; }
  showView('picker');
}

async function startLerntheke(url) {
  if (!url) { await loadLerntheken(); return; }
  showView('lerntheke');
  const _ltForUrl = ltMeta.find(l => l.url === url);
  if (_ltForUrl) localStorage.setItem('_lastLt', _ltForUrl.key);
  const frame = document.getElementById('lerntheke-frame');
  // Fetch progress in parallel with iframe load
  const progressPromise = fetch('/api/progress').then(r => r.ok ? r.json() : {}).catch(() => ({}));
  frame.onload = async () => {
    await new Promise(r => setTimeout(r, 100));
    try {
      const data = await progressPromise;
      if (!frame.contentWindow) return;
      Object.entries(data).forEach(([k, v]) => {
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
        if (!isEmpty || existingEmpty) frame.contentWindow.localStorage.setItem(k, v);
      });
      frame.contentWindow.localStorage.setItem('_kurs', _ltForUrl ? effectiveKurs(_ltForUrl.key) : (me?.kurs || 'E'));
      frame.contentWindow.postMessage({ type: 'RELOAD_PROGRESS' }, '*');
    } catch(e) { console.warn('[Sync] Progress sync failed:', e); }
  };
  frame.src = url + '?v=' + Date.now();
  localStorage.setItem('lastLerntheke', url);

  // Update back-bar lerntheke name
  const activeLtMeta = ltMeta.find(l => l.url === url.replace(/\?.*$/, ''));
  const ltNameEl = document.getElementById('picker-back-lt-name');
  if (ltNameEl && activeLtMeta) ltNameEl.textContent = activeLtMeta.title;

  // Show/update the dropdown for students when multiple lerntheken exist
  if (ltMeta.length > 1 && me && me.role !== 'admin') {
    const picker = document.getElementById('lt-picker');
    const sel    = document.getElementById('lt-select');
    sel.innerHTML = ltMeta.map(l =>
      `<option value="${l.url}"${l.url === url ? ' selected' : ''}>${l.title}</option>`
    ).join('');
    sel.onchange = () => startLerntheke(sel.value);
    picker.style.display = 'none'; // back-bar replaces dropdown
  }
}
