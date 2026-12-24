// Lerntheken-Übersicht der Lernbegleitung: eine Zeile je Schüler:in mit Filtern, Korrektur mit einem
// Tipp, Baustein-Übersicht, "Ansicht von …", CSV-Export. Alles zu einer Person und das Freischalten
// stehen in lerntheken-person.js.

// ══ Laden ═════════════════════════════════════════════════════════════════════
let adminRefreshTimer = null;
let _ueLauf = 0;   // nur die jüngste Antwort gilt - sonst überschreibt ein alter Stand eine frische Korrektur
async function loadStudents() {
  const lauf = ++_ueLauf;
  try {
    if (!ltMeta.length) {
      const mr = await fetch('/api/lerntheken-meta');
      if (mr.ok) ltMeta = await mr.json();
    }
    const r = await fetch('/api/admin/students');
    if (!r.ok) { console.error('loadStudents failed:', r.status); return; }
    const schueler = await r.json();
    if (lauf !== _ueLauf) return;
    // Ansehen schreibt nie. Hier lief frueher autoMigrateLzk() - bei jedem Laden (alle 30 s)
    // legte es fuer "verwaiste" LZK eine Lerntheken-LZK an und kopierte so auch freie LZK
    // (Fehler bis 7ba7a50). Die Altdaten, fuer die es gedacht war, gibt es nicht mehr.
    allStudents = schueler;
    ueNeuZeichnen();
  } catch(e) { console.error('loadStudents error:', e); }
}
// Liste und, falls offen, das Fenster der Person - nach jeder Änderung.
function ueNeuZeichnen() {
  filterTable();
  ltPersonZeichnen();
}

// ══ Stand einer Person ════════════════════════════════════════════════════════
const LZK_TYPEN = ['Basis', 'Aufbau'];
const ueTitel = lt => lt.title.replace(/^Baustein\s+/, '');
// Ein Wert als Argument in einem onclick="…".
const ueArg = v => escHtml(JSON.stringify(v));
// Woran sie zuletzt gearbeitet hat (null = noch nirgends).
function ltAktuell(s) {
  const lai = s.last_active_info;
  return (lai && lai.key && ltMeta.find(l => lai.key.startsWith(l.key.split('_v')[0]))) || null;
}
// Alles zu einer Person in einer Lerntheke.
//  zaehlt(g): Aufbau entfällt im G-Kurs
//  pruefen: Gruppen, deren Abgabe auf eine Korrektur wartet;  geplant: LZK mit Termin, noch ohne Ergebnis
function ltStand(s, lt) {
  const kurs = kursInLt(s, lt), { groups, pct, steps } = studentLtStats(s, lt);
  const lzk = {};
  LZK_TYPEN.filter(typ => lt.groups[typ]).forEach(typ => {
    const e = lzkEintrag(s.lzk, lt.key, typ);
    if (e && (!e.verwaist || lt === ltAktuell(s))) lzk[typ] = e;   // Altfälle nur einmal zeigen
  });
  const zaehlt = g => !(g === 'Aufbau' && kurs === 'G');
  return { lt, kurs, groups, pct, steps, lzk, zaehlt,
    pruefen: Object.keys(lt.groups).filter(g => g !== 'Pflicht' && zaehlt(g) && groups[g].abgabe && groups[g].korStatus === 'ausstehend'),
    geplant: Object.keys(lzk).filter(t => lzk[t].status === 'ausstehend' && lzk[t].datum && lzk[t].anfrage !== 'abgelehnt' && !lzk[t].verwaist) };
}
// Ganze Tage seit der letzten Arbeit in einer Lerntheke (Infinity = noch nie).
function ueTage(s) {
  const u = s.last_active_info && s.last_active_info.updated_at;
  if (!u) return Infinity;
  const tag = d => { const t = new Date(d); t.setHours(12, 0, 0, 0); return t; };
  return Math.max(0, Math.round((tag(new Date()) - tag(u)) / 864e5));
}
function ueWann(s) {
  const n = ueTage(s);
  return n === Infinity ? 'noch nie' : n === 0 ? 'heute' : n === 1 ? 'gestern' : `vor ${n} Tagen`;
}

// ══ Liste mit Filtern ═════════════════════════════════════════════════════════
// "Zu prüfen" und "LZK geplant" schauen in ALLE Lerntheken einer Person: wer in einer abgibt und die
// nächste anfängt, fiel sonst heraus. Dort kann eine Person deshalb mehrere Zeilen haben.
const UE_LANGE_TAGE = 7;
const UE_FILTER = {
  alle:    { passt: () => true, leer: 'Noch keine Schüler:innen angelegt.' },
  pruefen: { passt: x => x.stand.pruefen.length > 0, jeLt: true, leer: '✓ Nichts zu prüfen.' },
  lzk:     { passt: x => x.stand.geplant.length > 0, jeLt: true, leer: 'Keine LZK geplant.' },
  lange:   { passt: x => ueTage(x.s) > UE_LANGE_TAGE, leer: `Alle haben in den letzten ${UE_LANGE_TAGE} Tagen gearbeitet.` },
};
let ueFilter = { art: 'alle', lt: '' };
// Gerade Geprüftes bleibt unter "Zu prüfen" stehen, bis man den Filter wechselt: verschwände die Zeile
// sofort, träfe ein zweites Tippen das ✓ der nächsten Person.
const ueGeprueft = new Set();   // 'userId|lerntheke'

function ueZeilen(art, mitGeprueften) {
  const f = UE_FILTER[art];
  return allStudents.filter(s => s.aktiv !== false)   // Passive stehen nur in der Tandem-Übersicht
    .flatMap(s => (f.jeLt ? ltMeta : [ltAktuell(s)]).map(lt => ({ s, lt, stand: lt && ltStand(s, lt) })))
    .filter(x => !ueFilter.lt || (x.lt && x.lt.key === ueFilter.lt))
    .filter(x => f.passt(x) || (mitGeprueften && art === 'pruefen' && ueGeprueft.has(x.s.id + '|' + x.lt.key)));
}
function ueFilterSetzen(neu) {
  Object.assign(ueFilter, neu);
  ueGeprueft.clear();
  filterTable();
}
// Zeichnet die Liste mit Suche und Filter, die gerade eingestellt sind. Alles, was neu zeichnet, geht hier
// durch - die Übersicht lädt alle 30 s neu, und dabei sprang sie bis 2026-12-23 auf alle zurück.
function filterTable() {
  const feld = document.getElementById('search-inp');
  const gesucht = String((feld && feld.value) || '').trim().toLowerCase();
  const passt = s => String(s.username || '').toLowerCase().includes(gesucht);
  const matrix = adminViewMode === 'matrix';
  document.getElementById('admin-title').textContent = `Tandem ${me.klasse} – Fortschritt`;
  document.getElementById('ue-filter').hidden = matrix;
  document.getElementById('ue-zurueck').hidden = !matrix;
  if (matrix) { matrixZeichnen(allStudents.filter(s => s.aktiv !== false && passt(s)), gesucht); return; }
  ueFilterZeichnen();
  listeZeichnen(ueZeilen(ueFilter.art, true).filter(x => passt(x.s)), gesucht);
}
function ueFilterZeichnen() {
  Object.keys(UE_FILTER).forEach(art => {
    document.getElementById('ue-n-' + art).textContent = ueZeilen(art).length;
    const k = document.getElementById('ue-f-' + art), an = art === ueFilter.art;
    k.classList.toggle('an', an);
    k.setAttribute('aria-pressed', String(an));
  });
  const wahl = document.getElementById('ue-lt');
  if (wahl.options.length !== ltMeta.length + 1) {   // nur einmal: ein Neuzeichnen schlösse die offene Auswahl
    wahl.innerHTML = '<option value="">Alle Lerntheken</option>'
      + ltMeta.map(l => `<option value="${escHtml(l.key)}">${escHtml(ueTitel(l))}</option>`).join('');
    wahl.value = ueFilter.lt;
  }
}
function tabelleZeichnen(art, kopf, zeilen, leer) {
  document.getElementById('ue-tabelle').className = art;
  document.getElementById('ue-kopf').innerHTML = kopf;
  document.getElementById('stbl').innerHTML = zeilen || `<tr><td class="ue-leer" colspan="20">${escHtml(leer)}</td></tr>`;
}
function listeZeichnen(zeilen, gesucht) {
  const gruppen = [...new Set(ltMeta.flatMap(l => Object.keys(l.groups)))];
  const emoji = g => (ltMeta.find(l => l.groups[g]).groups[g].emoji || '');
  const lt = ltMeta.find(l => l.key === ueFilter.lt);
  tabelleZeichnen('ue-liste',
    `<th>Name</th><th class="ue-s-lt">${UE_FILTER[ueFilter.art].jeLt ? 'Lerntheke' : 'Arbeitet an'}</th>`
      + gruppen.map(g => `<th class="ue-s-${g === 'Pflicht' ? 'pflicht' : 'gruppe'}">${emoji(g)} ${escHtml(g)}</th>`).join('')
      + '<th class="ue-s-lzk">LZK</th><th class="ue-s-wann">Zuletzt aktiv</th><th class="ue-s-auge"></th>',
    zeilen.map(x => ueZeileHtml(x, gruppen)).join(''),
    gesucht ? `Niemand gefunden für „${gesucht}“.`
      : lt && ueFilter.art === 'alle' ? `Gerade arbeitet niemand an „${ueTitel(lt)}“.` : UE_FILTER[ueFilter.art].leer);
}
function ueZeileHtml({ s, lt, stand }, gruppen) {
  const kurs = lt ? stand.kurs : (s.kurs || 'E');
  // Was in anderen Lerntheken wartet, steht klein darunter.
  const auch = UE_FILTER[ueFilter.art].jeLt ? [] : ltMeta.filter(l => l !== lt).map(l => ltStand(s, l))
    .filter(x => x.pruefen.length || x.geplant.length).map(x => `${x.pruefen.length ? '📋' : '📝'} ${escHtml(ueTitel(x.lt))}`);
  const lzk = !lt ? '' : Object.entries(stand.lzk).map(([typ, e]) => `<div>${typ} ${lzkKurzHtml(e)}</div>`).join('');
  return `<tr>
    <td><button type="button" class="ue-name" onclick="ltPersonOeffnen(${s.id})"><span>${escHtml(s.username)}</span>${kurs === 'G' ? '<b title="G-Kurs">G</b>' : ''}</button></td>
    <td>${lt ? escHtml(ueTitel(lt)) : UE_NICHTS}${auch.length ? `<div class="ue-auch">auch ${auch.join(', ')}</div>` : ''}</td>
    ${gruppen.map(g => `<td>${lt ? ueGruppeHtml(s, stand, g) : UE_NICHTS}</td>`).join('')}
    <td class="ue-lzk">${lzk || UE_NICHTS}</td>
    <td class="${ueTage(s) > UE_LANGE_TAGE ? 'ue-lange' : 'ue-leise'}">${ueWann(s)}</td>
    <td>${lt ? `<button type="button" class="btn-icon ue-auge" title="So sieht ${escHtml(s.username)} die Lerntheke" aria-label="Ansicht von ${escHtml(s.username)}" onclick="viewStudent(${s.id}, ${ueArg(s.username)}, ${ueArg(lt.key)})">👁</button>` : ''}</td>
  </tr>`;
}
const UE_NICHTS = '<span class="ue-leise">–</span>';
// Eine Gruppe in der Liste: wie weit, und was mit der Abgabe ist.
function ueGruppeHtml(s, stand, g) {
  const st = stand.groups[g];
  if (!st || !stand.zaehlt(g)) return UE_NICHTS;
  if (st.complete) return '<span class="ue-ok" title="fertig und bestanden">✓</span>';
  if (stand.pruefen.includes(g)) return korrekturKnoepfe(s, stand.lt, g, '📋');
  if (st.korStatus === 'nicht_bestanden') return '<span class="ue-nein">✗ überarbeiten</span>';
  if (st.korOk) return `<span class="ue-ok">✓</span> ${st.done}/${st.req}`;
  if (st.stationsOk) return '<span title="Stationen fertig, noch nicht abgegeben">fertig</span>';
  if (!st.done) return `<span class="ue-leise">0/${st.req}</span>`;
  return `<span class="ue-weit"><span>${st.done}/${st.req}</span><span class="ue-balken"><i style="width:${Math.min(100, Math.round(st.done / st.req * 100))}%"></i></span></span>`;
}

// ══ Korrektur ═════════════════════════════════════════════════════════════════
const KORREKTUR_TEXT = { bestanden: '✓ bestanden', nicht_bestanden: '✗ überarbeiten', ausstehend: 'wieder offen' };
function korrekturKnoepfe(s, lt, g, davor) {
  const k = (status, zeichen, wort) => `<button type="button" class="${status === 'bestanden' ? 'ja' : 'nein'}" aria-label="${escHtml(`${s.username}, ${g}: ${wort}`)}" title="${wort}"
    onclick="setKorrektur(${s.id}, ${ueArg(g)}, '${status}', ${ueArg(lt.key)})">${zeichen}</button>`;
  return `<span class="ue-pruefen"><span class="ue-davor">${davor}</span>${k('bestanden', '✓', 'bestanden')}${k('nicht_bestanden', '✗', 'überarbeiten')}</span>`;
}
const _korLaeuft = new Set();
async function setKorrektur(userId, gruppe, status, ltKey, zurueck) {
  const person = () => allStudents.find(x => x.id === userId), lt = ltMeta.find(l => l.key === ltKey), s = person();
  if (!s || !lt) return;
  const vorher = ltStand(s, lt).groups[gruppe].korStatus, marke = [userId, ltKey, gruppe].join('|');
  if (vorher === status || _korLaeuft.has(marke)) return;
  _korLaeuft.add(marke);
  const ok = await sendeOderMelde('/api/admin/korrektur', { userId, gruppe, status, lerntheke: ltKey },
    'Die Korrektur ließ sich nicht speichern.');
  _korLaeuft.delete(marke);
  if (!ok) return;
  const p = person();   // inzwischen kann neu geladen worden sein
  if (p) p.korrektur = (p.korrektur || []).filter(k => !(k.gruppe === gruppe && k.lerntheke === ltKey))
    .concat({ gruppe, status, notiz: '', lerntheke: ltKey });
  ueGeprueft.add(userId + '|' + ltKey);
  ueNeuZeichnen();
  if (!zurueck) hinweisMitKnopf(`${s.username} · ${gruppe}: ${KORREKTUR_TEXT[status]}`, '↩ Rückgängig',
    () => setKorrektur(userId, gruppe, vorher, ltKey, true));
  loadStudents();
}

// ══ Baustein-Übersicht: alle Lerntheken nebeneinander ═════════════════════════
function matrixZeichnen(students, gesucht) {
  const farbe = (fertig, begonnen) => fertig ? 'background:#f0fdf4;color:#15803d;' : begonnen ? 'background:#fffbeb;color:#92400e;' : 'background:#f8fafc;color:#64748b;';
  tabelleZeichnen('', '<th>Name</th>' + ltMeta.map(l => `<th class="ue-umbruch">${escHtml(ueTitel(l))}</th>`).join('') + '<th>Zuletzt aktiv</th>',
    students.map(s => `<tr>
      <td><button type="button" class="ue-name" onclick="ltPersonOeffnen(${s.id})"><span>${escHtml(s.username)}</span></button></td>
      ${ltMeta.map(lt => {
        const { groups, pct } = studentLtStats(s, lt);
        return `<td><div class="lt-pct-cell">
          <span class="lt-pct-pill" style="${farbe(pct === 100, pct > 0)}">${pct === 100 ? '✓ ' : ''}${pct} %</span>
          <div class="lt-pct-groups">${Object.keys(lt.groups).map(g => {
            const st = groups[g];
            return `<span class="lt-pct-g" style="${farbe(st.stationsOk, st.done > 0)}">${g.slice(0, 2)}:${st.stationsOk ? '✓' : st.done + '/' + st.req}</span>`;
          }).join('')}</div>
        </div></td>`;
      }).join('')}
      <td class="ue-leise">${ueWann(s)}</td>
    </tr>`).join(''),
    gesucht ? `Niemand gefunden für „${gesucht}“.` : UE_FILTER.alle.leer);
}

// Je Gruppe einer Lerntheke eine Pille (Stationen, 📋 Abgabe, ✓ Bestanden) - im Personen-Fenster
// (personen-fenster.js).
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

// ── Ansicht einer Schüler:in ("Ansicht von …") ────────────────────────────────
// Zeigt die zuletzt bearbeitete Lerntheke (oder die in der Auswahl gewählte) so, wie die Person sie sieht: ihr Stand, ihre Kursung, ihre
// Korrektur und LZK. Nur zum Ansehen - das iframe speichert nichts (ansicht in RELOAD_PROGRESS), und
// lernstandMerken() nimmt von Lernbegleitungen nichts an.
let viewingStudent = null;

async function viewStudent(userId, username, ltKey) {
  const s = allStudents.find(st => st.id === userId);
  const lt = ltMeta.find(l => l.key === ltKey) || (s && ltAktuell(s)) || ltMeta[0];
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
    localStorage.setItem('_kurs', kursInLt(s, lt));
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
