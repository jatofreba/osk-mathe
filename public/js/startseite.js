// Startseite: Lerntheken-Auswahl mit Stand, Ranglisten und Flammen; showHome lädt alles.

async function loadPickerData() {
  if (!ltMeta.length) {
    try { const mr = await fetch('/api/lerntheken-meta'); if (mr.ok) ltMeta = await mr.json(); } catch {}
  }
  let allProg = {}, korData = {}, lzkRows = [], activeLerntheke = null;
  try { const pr = await fetch('/api/progress');          if (pr.ok) allProg = await pr.json(); } catch {}
  try { const kr = await fetch('/api/korrektur');         if (kr.ok) korData = await kr.json(); } catch {}
  try { const lr = await fetch('/api/lzk');               if (lr.ok) lzkRows = await lr.json(); } catch {}
  try { const ar = await fetch('/api/access');            if (ar.ok) accessData = await ar.json(); } catch {} // writes module-level accessData
  activeLerntheke = localStorage.getItem('_lastLt') || null;

  // "mine" je Fach laden (Mathe/Englisch/Deutsch) - jedes Fach bekommt unten seine eigene Übersichtskarte.
  await loadSubjectsMeta();
  const talkingMineBySubject = {};
  await Promise.all(angebotsFaecher().map(async subj => {
    talkingMineBySubject[subj.key] = { presenting: [], invitations: [], trophies: { earned: 0, max: 0 } };
    try {
      const tr = await fetch('/api/talking-sessions/mine?subject=' + encodeURIComponent(subj.key));
      if (tr.ok) talkingMineBySubject[subj.key] = await tr.json();
    } catch {}
  }));
  const talkingMineData = talkingMineBySubject.mathe || { presenting: [], invitations: [], trophies: { earned: 0, max: 0 } };

  const container = document.getElementById('picker-cards');
  // Trophy helper (mirrors lerntheke.js trophyCount)
  function _tc(done, req, total) {
    if (done < req || total <= 0) return 0;
    const extra = total - req;
    if (extra === 0) return 3;
    const t2 = req + Math.ceil(extra / 3);
    if (done >= total) return 3;
    if (done >= t2)    return 2;
    return 1;
  }

  // Sort and split: active lerntheke first; unlocked vs locked (needed for footer too)
  const sortedMeta = [...ltMeta].sort((a, b) => {
    if (a.key === activeLerntheke) return -1;
    if (b.key === activeLerntheke) return 1;
    return 0;
  });
  const unlockedMeta = sortedMeta.filter(lt => accessData[lt.key] === false);
  const lockedMeta   = sortedMeta.filter(lt => accessData[lt.key] !== false);
  const lockedPanelHtml = lockedMeta.length > 0 ? `
    <div class="trophy-panel">
      <div class="trophy-panel-title">Aktuell nicht freigeschaltet</div>
      <div style="display:flex;flex-direction:column;gap:7px;margin-top:4px;">
        ${lockedMeta.map(lt =>
          `<div class="lt-card-slim"><span class="lt-slim-lock">🔒</span><span class="lt-slim-name">${lt.title}</span></div>`
        ).join('')}
      </div>
    </div>` : '';

  // Compute total trophies — only for unlocked lerntheken, respecting kurs
  // Getrennt nach Quelle (Lerntheken-Stationen / LZK / Mathe-Talks) für die Detailaufschlüsselung.
  let stationsEarned = 0, stationsMax = 0;
  let lzkEarned = 0, lzkMax = 0;
  ltMeta.forEach(lt => {
    if (accessData[lt.key] !== false) return;
    const kurs = effectiveKurs(lt.key);
    const pv = localStorage.getItem(lt.key) || allProg[lt.key];
    const { groups } = computeLtStats(lt, pv, localStorage.getItem(lt.abgabeKey) || allProg[lt.abgabeKey], korData, lzkRows, kurs);
    Object.entries(lt.groups || {}).forEach(([g, grp]) => {
      if (kurs === 'G' && g === 'Aufbau') return;
      if (grp.total <= 0) return;
      stationsEarned += _tc((groups[g] || {done:0}).done, grp.required, grp.total);
      stationsMax += 3;
    });
    ['Basis','Aufbau'].forEach(typ => {
      if (!lt.groups || !lt.groups[typ]) return;
      if (kurs === 'G' && typ === 'Aufbau') return;
      const lzk = lzkRows.find(l => l.lerntheke === lt.key && l.typ === typ);
      if (lzk) { lzkEarned += lzk.pokale || 0; lzkMax += 3; }
    });
  });
  // Freie LZK (ohne Lerntheke, jedes Fach) wie in der Rangliste: ein fester Termin zaehlt
  // 3 Flammen ins Maximum, offene/abgelehnte Anfragen nicht. Vorher fehlten sie hier -
  // "Insgesamt" laege sonst unter der Halbjahreszahl, sobald eine bewertet ist (2026-10-05).
  lzkRows.forEach(l => {
    if (l.lerntheke || l.anfrage) return;
    lzkEarned += l.pokale || 0;
    lzkMax += 3;
  });
  const talkEarned = Object.values(talkingMineBySubject).reduce((sum, d) => sum + (d.trophies?.earned || 0), 0);
  const talkMax = Object.values(talkingMineBySubject).reduce((sum, d) => sum + (d.trophies?.max || 0), 0);
  // Fachbuero-Flammen (2026-12-02): Bonus aus allen Halbjahren, nur an echten Teilnahmen.
  const fabueEarned = Object.values(talkingMineBySubject).reduce((sum, d) => sum
    + (d.fabue || []).filter(f => f.status !== 'nicht_erledigt').reduce((n, f) => n + Math.min(1, f.pokale || 0), 0), 0);
  const totalEarned = stationsEarned + lzkEarned + talkEarned + fabueEarned;
  const totalMax = stationsMax + lzkMax + talkMax;

  // Footer: Meine Pokale + Ranglisten + gesperrte Lerntheken (alle in einer Zeile)
  const trophySummary = document.getElementById('home-trophy-summary');
  if (trophySummary) {
    function tierColor(p) { return p>=75?'#7c3aed':p>=50?'#2563eb':p>=25?'#16a34a':'#9ca3af'; }

    // Die Ranglisten zaehlen Lerntheken absolut, LZK und Talks nur im laufenden Halbjahr,
    // und nur das eigene Tandem (Nutzerwunsch 2026-10-05/06) - "Meine Flammen" gross
    // dieselben Zahlen, klein darunter die Summe ueber alle Halbjahre.
    let lbRows = [], lbHj = '', lbIch = null;
    try {
      const lr = await fetch('/api/leaderboard');
      if (lr.ok) { const d = await lr.json(); lbRows = d.rows || []; lbHj = d.halbjahr || ''; lbIch = d.ich || null; }
    } catch {}
    const mf = meineFlammen(lbIch, { earned: totalEarned, max: totalMax, teile: [
      ['📚', 'Mathe-Lerntheken', stationsEarned, stationsMax],
      ['🎓', 'LZK', lzkEarned, lzkMax],
      ...angebotsFaecher().map(subj => ['🗣️', subj.name + '-Talks', talkingMineBySubject[subj.key]?.trophies?.earned || 0, talkingMineBySubject[subj.key]?.trophies?.max || 0]),
      ...(fabueEarned ? [['📘', 'Fachbüro-Bonus', fabueEarned, 0, true]] : []),
    ] }, angebotsFaecher());
    const pct = mf.max ? Math.round(mf.earned / mf.max * 100) : 0;
    const fillColor = tierColor(pct);
    const pctText = pct >= 100 ? '🔥 Alle Flammen gesammelt!'
      : pct + (mf.imHj ? ' % der für dich erreichbaren Flammen' : ' % aller möglichen Flammen');
    // Was gezaehlt wird - unter beiden Ranglisten-Titeln.
    const lbWas = lbHj ? 'Lerntheken gesamt, LZK, Talks und Fachbüro-🔥 im ' + escHtml(hjText(lbHj)) : '';
    // Balken der Flammen-Rangliste: gemessen an der Spitze der Liste.
    const lbSpitze = Math.max(0, ...lbRows.map(s => s.pokale || 0));


    trophySummary.innerHTML = `<div class="trophy-section">
      <div class="trophy-lb-col tsum-col">
        <div class="trophy-panel">
          <div class="trophy-panel-title">Meine Flammen${mf.imHj && lbHj ? ' – ' + escHtml(hjText(lbHj)) : ''}</div>
          <div style="font-size:22px;font-weight:800;line-height:1;">${mf.earned} <span style="font-size:14px;font-weight:500;color:var(--ink2);">von ${mf.max}</span></div>
          <div class="trophy-track">
            <div class="trophy-fill${pct>=100?' trophy-perfect':''}" style="width:${Math.min(100,pct)}%;background:${fillColor};"></div>
          </div>
          <div class="trophy-milestones">
            <span>0</span><span style="color:#16a34a;">▲ 25%</span><span style="color:#2563eb;">▲ 50%</span><span style="color:#7c3aed;">▲ 75%</span><span>100%</span>
          </div>
          <div style="font-size:11px;color:var(--ink2);margin-top:8px;">${pctText}</div>
          ${mf.imHj ? `<div style="font-size:11px;color:var(--ink2);margin-top:2px;">Insgesamt (alle Halbjahre): ${totalEarned} von ${totalMax} Flammen</div>` : ''}
          <div style="margin-top:12px;padding-top:12px;border-top:1px solid var(--border);display:flex;flex-direction:column;gap:8px;">
            ${mf.teile.map(([icon, label, earned, max, bonus]) => {
              // Bonus (Fachbuero-Flammen): ohne Balken, nur "+n".
              if (bonus) return `
              <div style="display:flex;align-items:center;gap:8px;font-size:12px;">
                <span style="flex:1;">${icon} ${label}</span>
                <span style="color:var(--ink2);flex-shrink:0;white-space:nowrap;"><strong style="color:var(--ink);">+${earned}</strong> 🔥</span>
              </div>`;
              const subPct = max ? Math.round(earned / max * 100) : 0;
              return `
              <div style="display:flex;align-items:center;gap:8px;font-size:12px;">
                <span style="flex-shrink:0;">${icon} ${label}</span>
                <div class="lb-mini-bar" style="width:auto;flex:1;height:4px;"><div class="lb-mini-fill" style="width:${subPct}%;background:${tierColor(subPct)};"></div></div>
                <span style="color:var(--ink2);flex-shrink:0;white-space:nowrap;">${earned}/${max} <strong style="color:var(--ink);">(${subPct} %)</strong></span>
              </div>`;
            }).join('')}
          </div>
        </div>
        ${angebotsFaecher().map(subj => buildTalkingPickerSummaryHtml(talkingMineBySubject[subj.key] || { presenting: [], invitations: [] }, subj)).join('')}
      </div>
      <div class="trophy-lb-col rank-col">
        <div class="trophy-panel">
          <div class="trophy-panel-title">Rangliste – Quote</div>
          <div style="font-size:11px;color:var(--ink2);margin-bottom:10px;">% der für dich erreichbaren Flammen${lbWas ? ' – ' + lbWas : ''}</div>
          ${ranglisteHtml(lbNachQuote(lbRows), {
            wert: s => (lbQuote(s) === null ? '–' : lbQuote(s) + ' %'),
            balken: s => lbQuote(s) || 0,
            schluessel: s => (lbQuote(s) === null ? -1 : lbQuote(s)),
            farbe: tierColor,
          })}
        </div>
        <div class="trophy-panel">
          <div class="trophy-panel-title">Rangliste – Flammen</div>
          ${lbWas ? `<div style="font-size:11px;color:var(--ink2);margin-bottom:10px;">${lbWas}</div>` : ''}
          ${ranglisteHtml(lbRows, {
            wert: s => '🔥 ' + s.pokale,
            balken: s => (lbSpitze ? Math.min(100, Math.round(s.pokale / lbSpitze * 100)) : 0),
            schluessel: s => s.pokale,
            farbe: tierColor,
          })}
        </div>
      </div>
    </div>`;
  }

  // Full cards for unlocked lerntheken only
  const unlockedHtml = unlockedMeta.map(lt => {
    const kurs = effectiveKurs(lt.key);
    const progVal   = localStorage.getItem(lt.key)       || allProg[lt.key];
    const abgabeVal = localStorage.getItem(lt.abgabeKey) || allProg[lt.abgabeKey];
    const { groups } = computeLtStats(lt, progVal, abgabeVal, korData, lzkRows, kurs);
    const hasAny = Object.values(groups).some(st => st.done > 0);
    // Aufbau ausblenden, wenn der Kurs es nicht vorsieht - sonst zählen unerreichbare Stationen mit
    const groupEntries = Object.entries(groups).filter(([g]) => !(kurs === 'G' && g === 'Aufbau'));
    let stationsDone = 0, stationsTotal = 0;
    groupEntries.forEach(([, st]) => { stationsDone += st.done || 0; stationsTotal += st.total || 0; });
    const pct = stationsTotal ? Math.round(stationsDone / stationsTotal * 100) : 0;
    let earnedTrophies = 0, maxTrophies = 0;
    Object.entries(lt.groups || {}).forEach(([g, grp]) => {
      if (kurs === 'G' && g === 'Aufbau') return;
      if (grp.total <= 0) return;
      const st = groups[g] || { done: 0 };
      earnedTrophies += _tc(st.done, grp.required, grp.total);
      maxTrophies += 3;
    });
    const lzkBadges = ['Basis','Aufbau'].map(typ => {
      if (!lt.groups || !lt.groups[typ]) return '';
      if (kurs === 'G' && typ === 'Aufbau') return '';
      const lzk = lzkRows.find(l => l.lerntheke === lt.key && l.typ === typ);
      if (!lzk) return '';
      const pk = lzk.pokale || 0;
      earnedTrophies += pk; maxTrophies += 3;
      const pokalStr = [1,2,3].map(i => `<span style="opacity:${i<=pk?1:.18}">🔥</span>`).join('');
      if (lzk.status === 'bestanden')
        return `<span class="gpill gpill-ok" style="gap:3px;">${typ}-LZK ✓ ${pokalStr}</span>`;
      if (lzk.status === 'nicht_bestanden')
        return `<span class="gpill" style="background:#fef2f2;color:#b3261e;">${typ}-LZK ✗</span>`;
      if (lzk.datum)
        return `<span class="gpill" style="background:#EEF2FF;color:#3730A3;">📅 ${typ}-LZK ${new Date(lzk.datum).toLocaleDateString('de-DE',{day:'2-digit',month:'2-digit'})}</span>`;
      return '';
    }).join('');

    const pflichtDone = groups['Pflicht'] && groups['Pflicht'].stationsOk;
    const basisLzkOk  = lzkRows.find(l => l.lerntheke === lt.key && l.typ === 'Basis'  && l.status === 'bestanden');
    const aufbauLzkOk = lzkRows.find(l => l.lerntheke === lt.key && l.typ === 'Aufbau' && l.status === 'bestanden');
    const abflugDone  = groups['Abflug'] && groups['Abflug'].stationsOk;
    let tier = 0;
    if (pflichtDone)               tier = 1;
    if (basisLzkOk)                tier = 2;
    if (aufbauLzkOk)               tier = 3;
    if (aufbauLzkOk && abflugDone) tier = 4;

    const trophyStr = earnedTrophies > 0
      ? `<span style="font-size:12px;font-weight:500;">🔥 ${earnedTrophies} / ${maxTrophies}</span>`
      : `<span style="font-size:12px;color:#aaa;">🔥 0 / ${maxTrophies}</span>`;

    const badges = groupEntries.map(([g, st]) => {
      const cls = st.stationsOk ? 'gpill-ok' : st.done > 0 ? 'gpill-partial' : 'gpill-none';
      return `<span class="gpill ${cls}">${g}: ${st.stationsOk ? '✓' : st.done+'/'+st.req}</span>`;
    }).join('');

    const tierBannerText = ['','','✓ Basis-LZK','✓ Aufbau-LZK','🎓 Abgeschlossen'];
    const banner   = tier >= 2 ? `<div class="lt-tier-banner t${tier}">${tierBannerText[tier]}</div>` : '';
    const cardClass = 'lt-card' + (tier > 0 ? ' lt-tier-' + tier : '');
    const lastBadge = lt.key === activeLerntheke ? `<span class="lt-last-badge">Zuletzt bearbeitet</span>` : '';
    const btnLabel  = hasAny ? '→ Weiter' : '→ Starten';

    return `<div class="${cardClass}" onclick="startLerntheke('${lt.url}')">
      ${banner}
      <div class="lt-card-title">${lt.title}${lastBadge}</div>
      <div class="lt-card-groups">${badges}${lzkBadges}</div>
      <div>
        <div class="lt-progress-row"><span>${pct} % der Stationen bearbeitet</span><span>${pct} %</span></div>
        <div class="lt-bar"><div class="lt-bar-fill" style="width:${pct}%;background:${pct===100?'#16a34a':'var(--blue)'}"></div></div>
        <div style="margin-top:6px;">${trophyStr}</div>
      </div>
      <button class="btn-primary" onclick="event.stopPropagation();startLerntheke('${lt.url}')">${btnLabel}</button>
    </div>`;
  }).join('');

  container.innerHTML = unlockedHtml;
  const lockedPanelEl = document.getElementById('picker-locked-panel');
  if (lockedPanelEl) lockedPanelEl.innerHTML = lockedPanelHtml;
}

async function showHome() {
  showView('home');
  // Wochenansicht und Pokale-Übersicht laden parallel - die Woche steht oben und
  // soll nicht auf die (langsamere) Lerntheken-/Leaderboard-Auswertung warten.
  await Promise.all([loadMyWeek(), loadPickerData(), loadWuensche(), loadInfos()]);
}
