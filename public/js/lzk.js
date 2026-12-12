// LZK: Eintrag je Person (Lerntheken-Übersicht), LZK im Kalender, Reiter "LZK" der Lernbegleitung.

// ── LZK (per-user) ───────────────────────────────────────────────────────────
async function loadLzkPanel() { /* lzk shown inline in student table rows */ }

// Build LZK cell HTML for admin table — only for the student's active lerntheke
function lzkCellHtml(studentLzk, s, lt) {
  if (!lt) return '–';
  const typen = ['Basis','Aufbau'].filter(typ => lt.groups && lt.groups[typ]);
  return typen.map(typ => {
    const entry = (studentLzk||[]).find(l => l.lerntheke === lt.key && l.typ === typ);
    // Fallback: only for truly orphaned records (lerntheke key matches no current lerntheke).
    // A record belonging to a different, still-existing lerntheke must NOT be shown here -
    // that would recreate the cross-lerntheke mixup (another lerntheke's LZK shown here and
    // copied onto this one when edited).
    // Freie LZK (ohne Lerntheke) gehoeren nie in diese Zelle.
    const fallback = !entry ? (studentLzk||[]).find(l => l.typ === typ && l.lerntheke && !ltMeta.some(m => m.key === l.lerntheke)) : null;
    if (!entry && !fallback) {
      return `<div class="lzk-admin-row">
        <span class="lzk-admin-typ">${typ}</span>
        <button class="lzk-admin-btn" onclick="openLzkModal(${s.id},'${s.username}','${lt.key}','${typ}')">+ Eintragen</button>
      </div>`;
    }
    const e = entry || fallback;
    const d = e.datum ? new Date(e.datum).toLocaleDateString('de-DE',{day:'2-digit',month:'2-digit'}) : '–';
    const pk = e.pokale || 0;
    const pokalStr = e.status==='bestanden' ? [1,2,3].map(i=>`<span style="opacity:${i<=pk?1:.15}">🔥</span>`).join('') : '';
    const stCls = e.status==='bestanden'?'lzk-st-ok':e.status==='nicht_bestanden'?'lzk-st-err':'lzk-st-pending';
    const stTxt = e.status==='bestanden'?'✓':e.status==='nicht_bestanden'?'✗':'⏳';
    const warning = fallback ? `<span title="Unter anderer Mathe-Lerntheke gespeichert – beim Bearbeiten wird korrigiert" style="color:#d97706;font-size:10px;">⚠</span>` : '';
    // Ein Wunschtermin der Schueler:in ist noch nicht bestaetigt.
    const anfrage = e.anfrage === 'offen'
      ? `<span class="pill pill-yellow" style="font-size:10px;" title="Wunschtermin – beim Speichern mit Datum bestätigt">angefragt</span>`
      : e.anfrage === 'abgelehnt' ? '<span class="pill" style="font-size:10px;">abgelehnt</span>' : '';
    return `<div class="lzk-admin-row">
      <span class="lzk-admin-typ">${typ}</span>
      <span class="lzk-admin-date">${d}</span>
      <span class="lzk-st ${stCls}">${stTxt}</span>
      ${anfrage}${warning}
      <span style="font-size:11px;">${pokalStr}</span>
      <button class="lzk-admin-btn" onclick="openLzkModal(${s.id},'${s.username}','${lt.key}','${typ}')">✎</button>
    </div>`;
  }).join('');
}

let _lzkModal = {};
function openLzkModal(userId, username, lerntheke, typ) {
  _lzkModal = { userId, username, lerntheke, typ };
  const s = allStudents.find(s => s.id === userId);
  // Rueckfall nur auf verwaiste Eintraege (unbekannter Lerntheken-Schluessel), wie in
  // lzkCellHtml. Eine freie LZK oder die einer anderen Lerntheke vorzubelegen hiesse, sie
  // beim Speichern als diese Lerntheken-LZK zu kopieren - oder ihre Anfrage anzunehmen.
  const existing = s && s.lzk ? (
    s.lzk.find(l => l.lerntheke===lerntheke && l.typ===typ) ||
    s.lzk.find(l => l.typ===typ && l.lerntheke && !ltMeta.some(m => m.key === l.lerntheke)) || {}
  ) : {};
  _lzkModal.id = existing.id || null;
  _lzkModal.anfrage = existing.anfrage || null;
  document.getElementById('lzk-modal-title').textContent = `${typ}-LZK · ${username}`
    + (existing.anfrage === 'offen' ? ' · Wunschtermin' : '');
  document.getElementById('lzk-modal-datum').value = existing.datum ? existing.datum.slice(0,10) : '';
  document.getElementById('lzk-modal-status').value = existing.status || 'ausstehend';
  const pk = existing.pokale || 0;
  document.querySelectorAll('.lzk-pokal-btn').forEach(b => {
    const v = parseInt(b.dataset.v);
    b.classList.toggle('active', v === pk);
  });
  _lzkModal.pokale = pk;
  openModal('modal-lzk');
}

function selectLzkPokal(v) {
  _lzkModal.pokale = v;
  document.querySelectorAll('.lzk-pokal-btn').forEach(b => {
    b.classList.toggle('active', parseInt(b.dataset.v) === v);
  });
}

async function saveLzkModal() {
  const datum  = document.getElementById('lzk-modal-datum').value;
  const status = document.getElementById('lzk-modal-status').value;
  const pokale = _lzkModal.pokale || 0;
  // Ein Wunschtermin wird mit dem Speichern angenommen - die Lernbegleitung hat den
  // Termin damit festgelegt. Sonst wie bisher.
  const r = (_lzkModal.anfrage === 'offen' && _lzkModal.id && datum)
    ? await fetch(`/api/admin/lzk/${_lzkModal.id}`, {
        method:'PATCH', headers:{'Content-Type':'application/json'},
        body: JSON.stringify({ anfrage:'annehmen', datum, status, pokale })
      })
    : await fetch('/api/admin/lzk', {
        method:'POST', headers:{'Content-Type':'application/json'},
        body: JSON.stringify({ userId:_lzkModal.userId, lerntheke:_lzkModal.lerntheke, typ:_lzkModal.typ, datum:datum||null, status, pokale })
      });
  if (!r.ok) { const d = await r.json().catch(() => ({})); meldung(d.error || 'Fehler beim Speichern.', 'fehler'); return; }
  closeModal('modal-lzk');
  loadStudents();
}

// ── LZK im Kalender ─────────────────────────────────────────────────────────
// LZK sind ganztaegige, personengebundene Termine. Der Server liefert Schueler:innen
// nur die eigenen; Lernbegleitungen sehen die ihres Standard-Fachs (ohne Standard-
// Fach alle). Abgelehnte Anfragen sind erledigt, ohne Datum steht nichts im Kalender.
function calLzkZeigen(l) {
  if (!l || !l.datumIso || l.anfrage === 'abgelehnt') return false;
  if (me && me.role === 'admin' && me.defaultSubjectId != null) return l.subjectId === me.defaultSubjectId;
  return true;
}
// Lerntheken-LZK tragen Typ + Lerntheke, freie LZK ihr Thema.
function lzkTitel(l) {
  if (l.lerntheke) return `${l.typ}-LZK · ${hjLtTitle(l.lerntheke)}`;
  // Freie Mathe-LZK tragen Basis/Aufbau - daran haengt die Zuordnung im Python-Tool.
  const teil = (l.typ === 'Basis' || l.typ === 'Aufbau') ? l.typ + '-LZK' : '';
  if (!l.thema) return teil || 'LZK';
  return teil ? `${teil} · ${l.thema}` : l.thema;
}
function lzkErgebnisPill(l) {
  if (l.anfrage === 'offen') return '<span class="pill pill-yellow" style="font-size:10px;">⏳ angefragt</span>';
  if (l.status === 'bestanden')
    return `<span class="pill pill-green" style="font-size:10px;">${l.pokale ? '🔥'.repeat(l.pokale) + ' ' : ''}bestanden</span>`;
  if (l.status === 'nicht_bestanden') return '<span class="pill pill-red" style="font-size:10px;">✗ nicht bestanden</span>';
  return '<span class="pill pill-blue" style="font-size:10px;">📝 steht an</span>';
}
// Kachel im Monatsraster. Mehrere LZK an einem Tag werden zu EINER Kachel - sonst
// schoeben fuenf LZK die eigenen Termine der Lernbegleitung ins "+ mehr".
function calLzkChip(lzks, isAdminView) {
  const faecher = [...new Set(lzks.map(l => l.subjectId))];
  const subj = faecher.length === 1 ? subjectById(faecher[0]) : null;
  const farbe = subj ? subj.color : 'var(--md-on-surface-variant)';
  const text = lzks.length > 1 ? `${lzks.length} LZK`
    : (isAdminView ? (lzks[0].username || 'LZK') : `${subj ? subj.name : ''}-LZK`);
  const titel = lzks.map(l => (isAdminView ? (l.username || '') + ': ' : '')
    + subjectById(l.subjectId).name + '-LZK · ' + lzkTitel(l)).join(' | ');
  return `<div class="cal-ev" style="background:#fff;color:${farbe};border-color:${farbe};border-style:dashed;" title="${escHtml(titel)}">📝 ${escHtml(text)}</div>`;
}
// Bewerten: auf dem Server steht nur das Ergebnis - Flammen heissen bestanden.
// Ein Klick auf das schon gesetzte Ergebnis nimmt es wieder zurueck.
function lzkBewertenKnoepfe(l) {
  const an = n => n === -1 ? l.status === 'nicht_bestanden' : (l.status === 'bestanden' && l.pokale === n);
  const k = (n, text, titel) => `<button type="button" class="lzk-pokal-btn${an(n) ? ' active' : ''}" title="${titel}" aria-label="${titel}" onclick="lzkBewerten(${l.id}, ${n})">${text}</button>`;
  return k(-1, '✗', 'nicht bestanden') + k(1, '🔥', 'bestanden – 1 Flamme')
    + k(2, '🔥🔥', 'bestanden – 2 Flammen') + k(3, '🔥🔥🔥', 'bestanden – 3 Flammen');
}
function calLzkZeile(l, isAdmin) {
  const subj = subjectById(l.subjectId);
  const heute = calDateStr(new Date());
  const wer = isAdmin ? `${personKnopf(l.userId, l.username, subj.key, true)} · ` : '';
  let knoepfe = '';
  if (isAdmin) {
    if (l.anfrage === 'offen') {
      knoepfe = `<button class="btn-act btn-green" onclick="openLzkEintragModal(null, ${l.id}, 'annehmen')">Annehmen</button>
                 <button class="btn-cancel" onclick="lzkAnfrage(${l.id}, 'ablehnen')">Ablehnen</button>`;
    } else if (l.datumIso <= heute) {
      // Wie bei der Anwesenheit: bewertet wird ab dem Termintag.
      knoepfe = lzkBewertenKnoepfe(l);
    }
    // Verschieben geht bei jeder LZK - bei einer Lerntheken-LZK nur das Datum,
    // bei einer freien auch Thema und (Mathe) Basis/Aufbau.
    knoepfe += ` <button class="btn-cancel" onclick="openLzkEintragModal(null, ${l.id})">Verschieben</button>`;
    knoepfe += ` <button class="btn-icon red" onclick="lzkLoeschen(${l.id})" title="LZK löschen" aria-label="LZK löschen">🗑</button>`;
  } else if (!l.lerntheke && l.herkunft === 'selbst' && l.status === 'ausstehend' && l.anfrage === 'offen') {
    // Eine eigene Anfrage laesst sich zurueckziehen; einen bestaetigten Termin verlegt
    // oder streicht die Lernbegleitung.
    knoepfe = `<button class="btn-cancel" onclick="lzkZurueck(${l.id})">Anfrage zurückziehen</button>`;
  }
  const zusatz = (!isAdmin && l.herkunft === 'lernbegleitung') ? ' · von der Lernbegleitung eingetragen' : '';
  return `<div class="stat-card" style="margin-bottom:8px;border-left:3px dashed ${subj.color};">
    <div style="display:flex;justify-content:space-between;align-items:start;gap:8px;flex-wrap:wrap;">
      <div>
        <div>📝 ${wer}<strong>${escHtml(subj.name)}-LZK</strong> ${lzkErgebnisPill(l)}</div>
        <div style="color:var(--md-on-surface-variant);font-size:12px;">${escHtml(lzkTitel(l))}${zusatz} · ganztägig</div>
      </div>
      <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;">${knoepfe}</div>
    </div></div>`;
}

// Aktionen. Nach jeder Aenderung frischt die gerade sichtbare Ansicht auf.
async function lzkPatch(id, body) {
  const r = await fetch(`/api/admin/lzk/${id}`, {
    method: 'PATCH', headers: {'Content-Type':'application/json'}, body: JSON.stringify(body)
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) { meldung(d.error || 'Fehler.', 'fehler'); return false; }
  calReload();
  return true;
}
function lzkBewerten(id, n) {
  const l = (calData.lzk || []).find(x => x.id === id);
  const schonSo = l && (n === -1 ? l.status === 'nicht_bestanden' : (l.status === 'bestanden' && l.pokale === n));
  return lzkPatch(id, schonSo ? { status: 'ausstehend' }
    : (n === -1 ? { status: 'nicht_bestanden' } : { pokale: n }));
}
function lzkAnfrage(id, entscheidung) {
  return lzkPatch(id, { anfrage: entscheidung });
}
async function lzkLoeschen(id) {
  if (!(await rueckfrage('Diese LZK wirklich löschen?', { ja: 'Löschen', gefahr: true }))) return;
  const r = await fetch(`/api/admin/lzk/${id}`, { method: 'DELETE' });
  if (!r.ok) { const d = await r.json().catch(() => ({})); meldung(d.error || 'Fehler beim Löschen.', 'fehler'); return; }
  calReload();
}
async function lzkZurueck(id) {
  if (!(await rueckfrage('Diesen LZK-Termin zurücknehmen?', { ja: 'Zurücknehmen', gefahr: true }))) return;
  const r = await fetch(`/api/lzk/${id}`, { method: 'DELETE' });
  if (!r.ok) { const d = await r.json().catch(() => ({})); meldung(d.error || 'Fehler.', 'fehler'); return; }
  calReload();
}

// Dialog zum Eintragen/Aendern/Annehmen einer LZK - fuer beide Rollen.
//   'neu'      - Schueler:in (direkt oder als Anfrage) bzw. Lernbegleitung fuer eine Person
//   'aendern'  - Lernbegleitung: Datum/Thema einer freien LZK
//   'annehmen' - Lernbegleitung: Anfrage annehmen, Datum festlegen
let _lzkeModus = 'neu', _lzkeId = null;
// Ausgewaehlte Personen (Lernbegleitung, neu). Als Menge statt aus dem DOM gelesen:
// die Suche blendet Zeilen aus, eine ausgeblendete Auswahl bleibt trotzdem bestehen.
let _lzkePersonen = new Set();
function lzkePersonUmschalten(id, an) {
  if (an) _lzkePersonen.add(id); else _lzkePersonen.delete(id);
  lzkePersonenZahl();
}
function lzkePersonenZahl() {
  const n = _lzkePersonen.size;
  const el = document.getElementById('lzke-person-zahl');
  if (el) el.textContent = n ? `· ${n} ausgewählt` : '';
  lzkeAnfrageGewechselt();
}
function lzkePersonenFiltern(text) {
  const t = String(text || '').trim().toLowerCase();
  document.querySelectorAll('#lzke-personen label[data-name]').forEach(l => {
    l.hidden = !!t && !l.dataset.name.includes(t);
  });
}
function lzkFaecher() { return (subjectsMeta || []).filter(x => !x.nurZugewiesen); }
function openLzkEintragModal(datum, id, modus) {
  const isAdmin = !!(me && me.role === 'admin');
  const l = id ? (calData.lzk || []).find(x => x.id === id) : null;
  _lzkeModus = modus || (id ? 'aendern' : 'neu');
  _lzkeId = id || null;
  const neu = _lzkeModus === 'neu';
  const zeige = (elId, an) => { const e = document.getElementById(elId); if (e) e.style.display = an ? '' : 'none'; };
  document.getElementById('lzke-title').textContent = neu ? (isAdmin ? '📝 LZK-Termin eintragen' : '📝 LZK-Termin anfragen')
    : _lzkeModus === 'annehmen' ? `📝 LZK-Anfrage von ${l ? l.username || '' : ''} annehmen` : '📝 LZK verschieben';
  zeige('lzke-person-gruppe', isAdmin && neu);
  _lzkePersonen = new Set();
  if (isAdmin && neu) {
    document.getElementById('lzke-person-suche').value = '';
    document.getElementById('lzke-personen').innerHTML = (calClassmates || []).map(c =>
      `<label data-name="${escHtml((c.username || '').toLowerCase())}" style="display:flex;align-items:center;gap:6px;padding:3px 0;cursor:pointer;">
        <input type="checkbox" onchange="lzkePersonUmschalten(${c.id}, this.checked)"> ${escHtml(c.username)}
      </label>`).join('')
      || '<span style="color:var(--md-on-surface-variant);font-size:13px;">In dieser Lerngruppe gibt es keine Schüler:innen.</span>';
    document.getElementById('lzke-person-zahl').textContent = '';
  }
  zeige('lzke-fach-gruppe', neu);
  if (neu) {
    const faecher = lzkFaecher();
    const sel = document.getElementById('lzke-fach');
    sel.innerHTML = faecher.map(x => `<option value="${x.id}">${escHtml(x.name)}</option>`).join('');
    // Mathe-LZK zu einer Lerntheke laufen ueber die Lerntheke - vorgewaehlt ist deshalb
    // das Standard-Fach der Lernbegleitung bzw. das erste Fach ohne Lerntheken.
    const vorwahl = (isAdmin && me.defaultSubjectId) || (faecher.find(x => x.key !== 'mathe') || faecher[0] || {}).id;
    if (vorwahl) sel.value = String(vorwahl);
  }
  const datumEl = document.getElementById('lzke-datum');
  datumEl.value = (l && l.datumIso) || datum || '';
  datumEl.min = isAdmin ? '' : calDateStr(new Date());
  zeige('lzke-thema-gruppe', _lzkeModus !== 'annehmen' && !(l && l.lerntheke));
  document.getElementById('lzke-thema').value = l ? (l.thema || '') : '';
  document.getElementById('lzke-typ').value = (l && l.typ === 'Aufbau') ? 'Aufbau' : 'Basis';
  document.getElementById('lzke-error').style.display = 'none';
  lzkeFachGewechselt();
  openModal('modal-lzk-eintrag');
}
// Fach-Modus "anfrage": Schueler:innen koennen dort nur anfragen.
// Fach der LZK im Dialog: beim Anlegen die Auswahl, sonst das der LZK selbst.
function lzkeFach() {
  if (_lzkeModus === 'neu') return subjectById(parseInt(document.getElementById('lzke-fach').value));
  const l = (calData.lzk || []).find(x => x.id === _lzkeId);
  return l ? subjectById(l.subjectId) : null;
}
function lzkeFachGewechselt() {
  const isAdmin = !!(me && me.role === 'admin');
  const hinweis = document.getElementById('lzke-hinweis');
  const subj = lzkeFach();
  const l = _lzkeId ? (calData.lzk || []).find(x => x.id === _lzkeId) : null;
  const istMathe = !!(subj && subj.key === 'mathe');
  // Basis/Aufbau gibt es nur in Mathe - und nur bei freien LZK (bei einer Lerntheken-
  // LZK steht es fest). Daran erkennt das Python-Tool den LZK-Platz im Baustein.
  const typGruppe = document.getElementById('lzke-typ-gruppe');
  if (typGruppe) typGruppe.style.display = (istMathe && _lzkeModus !== 'annehmen' && !(l && l.lerntheke)) ? '' : 'none';
  // Themen-Vorschlaege: was in diesem Fach schon benutzt wurde - so bleiben die Titel
  // einheitlich (wichtig fuer die Zuordnung zu Bausteinen im Python-Tool).
  const liste = document.getElementById('lzke-themen');
  if (liste) {
    const themen = [...new Set((calData.lzk || [])
      .filter(x => subj && x.subjectId === subj.id && !x.lerntheke && x.thema)
      .map(x => x.thema.trim()))].sort((a, b) => a.localeCompare(b, 'de'));
    liste.innerHTML = themen.map(t => `<option value="${escHtml(t)}"></option>`).join('');
  }
  const texte = [];
  if (isAdmin && istMathe && _lzkeModus !== 'annehmen' && !(l && l.lerntheke))
    texte.push('Tipp: Heißt das Thema wie der Baustein im Python-Tool, ordnet das Tool die LZK dort zu (LZK 1 oder 2).');
  if (!isAdmin && _lzkeModus === 'neu') {
    // Schueler:innen legen LZK-Termine nie selbst fest - sie fragen an (Nutzervorgabe).
    texte.push('Das ist eine Anfrage: die Lernbegleitung bestätigt den Termin oder schlägt einen anderen vor.');
    if (subj && subj.key === 'mathe')
      texte.push('Eine Mathe-LZK zu einer Lerntheke trägst du in der Lerntheke ein – hier nur LZK ohne Lerntheke.');
  }
  if (_lzkeModus === 'annehmen') texte.push('Mit dem Annehmen steht die LZK an diesem Tag fest.');
  hinweis.innerHTML = texte.join('<br>');
  lzkeAnfrageGewechselt();
}
function lzkeAnfrageGewechselt() {
  // Schueler:innen fragen immer an; die Lernbegleitung legt fest.
  const anfrage = _lzkeModus === 'neu' && !(me && me.role === 'admin');
  document.getElementById('lzke-datum-lbl').textContent = anfrage ? 'Wunschtermin (optional)' : 'Datum';
  const viele = _lzkeModus === 'neu' && me && me.role === 'admin' && _lzkePersonen.size > 1;
  document.getElementById('lzke-ok').textContent = anfrage ? 'Anfragen'
    : _lzkeModus === 'annehmen' ? 'Annehmen'
    : viele ? `${_lzkePersonen.size} LZK anlegen` : 'Speichern';
}
// Typ fuer den Server: Basis/Aufbau nur in Mathe, sonst die allgemeine "LZK".
function lzkeTyp() {
  const subj = lzkeFach();
  return (subj && subj.key === 'mathe') ? (document.getElementById('lzke-typ').value || 'Basis') : 'LZK';
}
async function submitLzkEintrag() {
  const errEl = document.getElementById('lzke-error');
  errEl.style.display = 'none';
  const fehler = t => { errEl.textContent = t; errEl.style.display = 'block'; };
  const isAdmin = !!(me && me.role === 'admin');
  const datum = document.getElementById('lzke-datum').value;
  const thema = document.getElementById('lzke-thema').value.trim();
  let url, methode = 'POST', body;
  if (_lzkeModus === 'neu' && !isAdmin) {
    // Immer eine Anfrage - der Wunschtermin ist freiwillig.
    url = '/api/lzk';
    body = { subjectId: parseInt(document.getElementById('lzke-fach').value), datum: datum || null, thema,
             typ: lzkeTyp() };
  } else if (_lzkeModus === 'neu') {
    const userIds = [..._lzkePersonen];
    if (!userIds.length) return fehler('Bitte mindestens eine Person auswählen.');
    if (!datum) return fehler('Bitte ein Datum wählen.');
    url = '/api/admin/lzk/eintrag';
    body = { userIds, subjectId: parseInt(document.getElementById('lzke-fach').value), datum, thema, typ: lzkeTyp() };
  } else if (_lzkeModus === 'annehmen') {
    if (!datum) return fehler('Zum Annehmen bitte ein Datum festlegen.');
    url = `/api/admin/lzk/${_lzkeId}`; methode = 'PATCH'; body = { anfrage: 'annehmen', datum };
  } else {
    const l = (calData.lzk || []).find(x => x.id === _lzkeId);
    url = `/api/admin/lzk/${_lzkeId}`; methode = 'PATCH';
    body = l && l.lerntheke ? { datum } : { datum, thema, typ: lzkeTyp() };
  }
  // Solange die Anfrage laeuft, geht kein zweiter Klick hinaus. Der Server faengt eine
  // doppelte LZK zwar ab (lzkUnterSperre), so bleibt es aber bei einer Rueckmeldung.
  const ok = document.getElementById('lzke-ok');
  if (ok) ok.disabled = true;
  let r, d;
  try {
    r = await fetch(url, { method: methode, headers: {'Content-Type':'application/json'}, body: JSON.stringify(body) });
    d = await r.json().catch(() => ({}));
  } catch (e) {
    if (ok) ok.disabled = false;
    return fehler('Keine Verbindung – bitte noch einmal versuchen.');
  }
  if (ok) ok.disabled = false;
  if (!r.ok) return fehler(d.error || 'Fehler beim Speichern.');
  closeModal('modal-lzk-eintrag');
  calReload();
}

// ── LZK-Uebersicht (Reiter "LZK", nur Lernbegleitungen) ───────────────────────
// Alle LZK der Lerngruppe an einem Ort. Dieselben Daten wie der Kalender
// (/api/calendar liefert Lernbegleitungen alle LZK der aktiven Schueler:innen) und
// dieselben Zeilen und Aktionen (calLzkZeile, lzkBewerten, openLzkEintragModal ...) -
// die lesen calData.lzk, und calReload() frischt diese Ansicht auf, wenn sie offen ist.
// Fach-Auswahl: das Standard-Fach der Lernbegleitung - bei jedem Oeffnen des Reiters und
// wenn sie es oben umstellt, wie bei Halbjahr-Uebersicht und Talks. Eine Auswahl von Hand
// gilt, bis der Reiter wieder geoeffnet wird (Aktionen und "Laden" behalten sie).
let _lzkUeFach = null;   // null = das Standard-Fach nehmen
let _lzkUeSuche = '';
// Offene Anfragen und LZK zum Bewerten (Termintag erreicht) - dieselbe Regel fuer den LZK-Reiter,
// "Zu erledigen" ueber der Woche und die Zahl am Reiter. fach = Fach-ID oder null (alle).
function lzkOffeneAufgaben(lzk, fach, heuteIso) {
  const imFach = (lzk || []).filter(l => fach == null || l.subjectId === fach);
  return {
    anfragen: imFach.filter(l => l.anfrage === 'offen'),
    zuBewerten: imFach.filter(l => !l.anfrage && l.status === 'ausstehend' && l.datumIso && l.datumIso <= heuteIso),
  };
}
// Fach, mit dem der LZK-Reiter öffnet: das Standard-Fach, wenn es LZK hat, sonst alle (null).
function lzkStandardFach() {
  return me && lzkFaecher().some(x => x.id === me.defaultSubjectId) ? me.defaultSubjectId : null;
}
function lzkUeOeffnen() {
  _lzkUeFach = null;
  loadLzkUebersicht();
}
function lzkUeFachAuswahl() {
  const sel = document.getElementById('lzk-ue-fach');
  if (!sel) return;
  if (_lzkUeFach === null) _lzkUeFach = (me && me.defaultSubjectId != null) ? String(me.defaultSubjectId) : '';
  sel.innerHTML = '<option value="">Alle Fächer</option>'
    + lzkFaecher().map(x => `<option value="${x.id}">${escHtml(x.name)}</option>`).join('');
  sel.value = _lzkUeFach;
  _lzkUeFach = sel.value;   // ein Standard-Fach ohne LZK (z.B. Lernberatung) -> alle
}
async function loadLzkUebersicht() {
  const ziel = document.getElementById('lzk-ue-liste');
  if (ziel) ziel.innerHTML = '<div class="lzk-ue-leer">Lade …</div>';
  await loadSubjectsMeta();
  try {
    const [cr, cmr] = await Promise.all([fetch('/api/calendar'), fetch('/api/classmates')]);
    calData = cr.ok ? await cr.json() : { slots: [], deadlines: [] };
    calClassmates = (cmr && cmr.ok) ? await cmr.json() : [];
  } catch (e) { calData = { slots: [], deadlines: [] }; }
  lzkUeFachAuswahl();
  renderLzkUebersicht();
  reiterZahlenSetzen(calData);
}
function lzkUeTag(iso) {
  return iso ? new Date(iso + 'T00:00:00').toLocaleDateString('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric' })
             : 'ohne Datum';
}
function renderLzkUebersicht() {
  const ziel = document.getElementById('lzk-ue-liste');
  if (!ziel) return;
  const heute = calDateStr(new Date());
  const halbjahr = halbjahrForDateClient(new Date());
  const fach = _lzkUeFach ? parseInt(_lzkUeFach) : null;
  const suche = String(_lzkUeSuche || '').trim().toLowerCase();
  // Abgelehnte Anfragen sind erledigt - wie im Kalender.
  const alle = (calData.lzk || []).filter(l => l.anfrage !== 'abgelehnt');
  // Zwei LZK derselben Person im selben Fach am selben Tag sind meist eine doppelt
  // eingetragene - etwa eine freie LZK und ihre Lerntheken-Kopie (Fehler bis 7ba7a50).
  const amTag = {};
  alle.forEach(l => {
    if (!l.datumIso) return;
    const k = `${l.userId}|${l.subjectId}|${l.datumIso}`;
    (amTag[k] = amTag[k] || []).push(l);
  });
  const liste = alle.filter(l => (fach == null || l.subjectId === fach)
    && (!suche || (l.username || '').toLowerCase().includes(suche) || lzkTitel(l).toLowerCase().includes(suche)));
  const frueher = (a, b) => (a.datumIso || '9999').localeCompare(b.datumIso || '9999')
    || (a.username || '').localeCompare(b.username || '', 'de');
  const offen = lzkOffeneAufgaben(liste, null, heute);
  const anfragen = offen.anfragen.sort(frueher);
  const fest = liste.filter(l => !l.anfrage);
  const zuBewerten = offen.zuBewerten.sort(frueher);
  const anstehend = fest.filter(l => l.status === 'ausstehend' && !(l.datumIso && l.datumIso <= heute)).sort(frueher);
  const bewertet = fest.filter(l => l.status !== 'ausstehend' && halbjahrForDateClient(l.datumIso) === halbjahr)
    .sort((a, b) => frueher(b, a));

  const zeile = l => {
    const andere = l.datumIso ? (amTag[`${l.userId}|${l.subjectId}|${l.datumIso}`] || []).filter(x => x.id !== l.id) : [];
    const warnung = andere.length
      ? `<div class="lzk-ue-doppelt">⚠ Am selben Tag noch: ${andere.map(x => escHtml(lzkTitel(x))).join(', ')} – doppelt eingetragen?</div>`
      : '';
    return warnung + calLzkZeile(l, true);
  };
  // Nach Tag gruppiert - so steht das Datum ueber den Zeilen (die Kalender-Zeile selbst
  // zeigt keins, im Tagesdetail waere es doppelt).
  const nachTag = ls => {
    let html = '', tag;
    ls.forEach((l, i) => {
      if (i === 0 || l.datumIso !== tag) {
        tag = l.datumIso;
        const n = ls.filter(x => x.datumIso === tag).length;
        html += `<h4 class="lzk-ue-tag">${escHtml(lzkUeTag(tag))}${n > 1 ? ` · ${n} LZK` : ''}</h4>`;
      }
      html += zeile(l);
    });
    return html;
  };
  const abschnitt = (titel, ls, erklaerung, leer) =>
    `<h3 class="lzk-ue-kopf">${titel} <span class="pill">${ls.length}</span></h3>`
    + `<div class="lzk-ue-erkl">${erklaerung}</div>`
    + (ls.length ? nachTag(ls) : `<div class="lzk-ue-leer">${leer}</div>`);

  const faecherText = fach == null ? '' : ` im Fach ${escHtml(subjectById(fach).name)}`;
  ziel.innerHTML =
    abschnitt('⏳ Offene Anfragen', anfragen,
      'Schüler:innen fragen LZK an – mit „Annehmen“ legst du den Tag fest.', `Keine offenen Anfragen${faecherText}.`)
    + abschnitt('✍️ Zu bewerten', zuBewerten,
      'Ab dem Termintag: ✗ nicht bestanden · 🔥 bis 🔥🔥🔥 bestanden mit Flammen.', `Nichts zu bewerten${faecherText}.`)
    + abschnitt('📅 Anstehend', anstehend, 'Feste Termine ab morgen.', `Keine anstehenden LZK${faecherText}.`)
    + (bewertet.length
      ? `<details class="lzk-ue-bewertet"><summary>✅ Bewertet in diesem Halbjahr <span class="pill">${bewertet.length}</span></summary>`
        + nachTag(bewertet) + '</details>'
      : '');
}
