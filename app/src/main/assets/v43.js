'use strict';

/**
 * Slapshot Pines Next 4.3+ Feature Expansion Module.
 * Offline, single-device, fair 3.16.2 physics.
 * Provides: Locker kit presets, Squads player profiles & Captain pick,
 * Frozen League crown/GB/recaps/off-season Training Camp, Gauntlet Run,
 * Sniper Targets mini-drill, Rival Rematch, Broadcast Highlight Replay Bar,
 * Shot-Speed Radar callout, Club-color Goal Confetti, and Expanded Box Score.
 */
(function initSlapshotV43(global) {
  const DATA_KEY = 'slapshot.v43.data';
  const STAT_NAMES = ['Speed', 'Shot', 'Defence', 'Power'];
  const DIFF_NAMES = ['Casual', 'Normal', 'Competitive', 'Expert'];

  function loadJson(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? Object.assign({}, fallback, JSON.parse(raw)) : Object.assign({}, fallback);
    } catch (_e) {
      return Object.assign({}, fallback);
    }
  }

  function saveJson(key, obj) {
    try { localStorage.setItem(key, JSON.stringify(obj)); } catch (_e) {}
  }

  function defaultData() {
    return {
      presets: [null, null, null],
      gauntlet: {
        active: false,
        stage: 0,
        wins: 0,
        bestStreak: 0,
        curStreak: 0,
        totalRuns: 0,
        bestGoalDiff: 0,
        opponents: [],
        diff: 1,
        club0: 0,
        runDiff: 0
      },
      sniper: { bestScore: 0, bestMedal: 0, played: 0 },
      recaps: [],
      trainingCamp: { lastToken: '', boosts: {} },
      captains: {},
      graphicsMode: 'auto', // 'auto' | 'low' | 'high'
      autoCalibrated: { done: false, low: false }
    };
  }

  const data = loadJson(DATA_KEY, defaultData());
  if (!Array.isArray(data.presets) || data.presets.length !== 3) data.presets = [null, null, null];
  if (!data.gauntlet || typeof data.gauntlet !== 'object') data.gauntlet = defaultData().gauntlet;
  if (!data.sniper || typeof data.sniper !== 'object') data.sniper = defaultData().sniper;
  if (!Array.isArray(data.recaps)) data.recaps = [];
  if (!data.trainingCamp || typeof data.trainingCamp !== 'object') data.trainingCamp = { lastToken: '', boosts: {} };
  if (!data.trainingCamp.boosts) data.trainingCamp.boosts = {};
  if (!data.captains || typeof data.captains !== 'object') data.captains = {};
  if (!['auto', 'low', 'high'].includes(data.graphicsMode)) data.graphicsMode = 'auto';
  if (!data.autoCalibrated || typeof data.autoCalibrated !== 'object') {
    data.autoCalibrated = { done: false, low: false };
  }

  function persist() { saveJson(DATA_KEY, data); }

  // --- Older Android Device Profiling & Adaptive Performance Mode ---
  let autoSlowSamples = 0;
  let autoLowDetected = false;
  let benchScheduled = false;

  function detectOlderHardware() {
    try {
      const host = global.PocketPuckHost;
      if (host && typeof host.getDeviceProfile === 'function') {
        const prof = JSON.parse(host.getDeviceProfile());
        if (prof.lowRam || (prof.ramMb > 0 && prof.ramMb <= 3200) || (prof.cores > 0 && prof.cores <= 4) || (prof.sdk > 0 && prof.sdk < 29)) {
          return true;
        }
      }
    } catch (_e) {}
    const cores = navigator.hardwareConcurrency || 0;
    const mem = navigator.deviceMemory || 0;
    if ((cores > 0 && cores <= 4) || (mem > 0 && mem <= 3)) return true;
    return false;
  }

  // Older auto profiles included throttled menu frames. Recheck once without touching manual choices.
  if(data.autoCalibrated.revision!==2) data.autoCalibrated={done:false,low:false,revision:2};
  const hardwareIsOlder = detectOlderHardware();
  autoLowDetected = hardwareIsOlder || !!(data.autoCalibrated.done && data.autoCalibrated.low);

  function effectiveLowPerf() {
    if (data.graphicsMode === 'low') return true;
    if (data.graphicsMode === 'high') return false;
    return autoLowDetected;
  }

  function applyGraphicsMode() {
    const low = effectiveLowPerf();
    document.body.classList.toggle('v43-low-perf', low);
    global.PocketPuckRenderer?.setPerfMode?.(low);
    const btn = document.getElementById('v43GraphicsBtn');
    if (btn) {
      btn.textContent = data.graphicsMode === 'low' ? 'Battery Saver' : data.graphicsMode === 'high' ? 'Standard' : (low ? 'Auto (Saver)' : 'Auto (High)');
      btn.classList.toggle('active', data.graphicsMode === 'low' || (data.graphicsMode === 'auto' && low));
    }
    const note = document.getElementById('v43GraphicsNote');
    if (note) {
      if (data.graphicsMode === 'auto') {
        note.textContent = low
          ? 'Auto selected Battery Saver to limit rendering to 30 fps.'
          : 'Auto selected Standard quality for this device.';
      } else {
        note.textContent = low ? 'Up to 30 fps with lighter effects.' : 'Up to 60 fps with full effects.';
      }
    }
  }

  function runFirstLoadBench(force) {
    if (data.graphicsMode !== 'auto') return;
    if (hardwareIsOlder) {
      if (!data.autoCalibrated.done || !data.autoCalibrated.low) {
        data.autoCalibrated = { revision:2, done: true, low: true };
        persist();
      }
      return;
    }
    if (!force && data.autoCalibrated.done) return;
    try {
      const c = document.createElement('canvas');
      c.width = 360;
      c.height = 208;
      const ctx = c.getContext('2d', { alpha: false }) || c.getContext('2d');
      if (!ctx) return;

      const sprite = document.createElement('canvas');
      sprite.width = 48;
      sprite.height = 48;
      const sctx = sprite.getContext('2d');
      if (sctx) {
        const g = sctx.createRadialGradient(24, 24, 2, 24, 24, 24);
        g.addColorStop(0, 'rgba(255, 223, 127, 0.85)');
        g.addColorStop(1, 'rgba(255, 223, 127, 0)');
        sctx.fillStyle = g;
        sctx.fillRect(0, 0, 48, 48);
      }

      // Warm up pipeline once before timing
      ctx.fillStyle = '#0d2430';
      ctx.fillRect(0, 0, 360, 208);
      ctx.drawImage(sprite, 40, 40);
      ctx.getImageData(0, 0, 1, 1);

      const t0 = performance.now();
      for (let i = 0; i < 24; i++) {
        ctx.fillStyle = i & 1 ? '#123648' : '#0f2b3a';
        ctx.fillRect(0, 0, 360, 208);
        ctx.drawImage(sprite, (i * 19) % 300, (i * 13) % 150);
        ctx.drawImage(sprite, (i * 29) % 300, (i * 17) % 150);
        ctx.drawImage(sprite, (i * 37) % 300, (i * 23) % 150);
        ctx.beginPath();
        ctx.ellipse(180, 104, 42, 20, 0, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(180, 232, 248, 0.28)';
        ctx.fill();
      }
      ctx.getImageData(0, 0, 1, 1); // Flush GPU/raster command buffer
      const elapsed = performance.now() - t0;

      const isSlow = elapsed > 24;
      data.autoCalibrated = { revision:2, done: true, low: isSlow };
      persist();
      autoLowDetected = isSlow;
      applyGraphicsMode();
    } catch (_e) {}
  }

  function scheduleFirstLoadBench() {
    if (benchScheduled || data.graphicsMode !== 'auto' || data.autoCalibrated.done || hardwareIsOlder) return;
    benchScheduled = true;
    const kick = () => setTimeout(() => runFirstLoadBench(false), 160);
    if (typeof global.requestAnimationFrame === 'function') {
      global.requestAnimationFrame(kick);
    } else {
      kick();
    }
  }

  function injectGraphicsSetting() {
    const motionBtn = document.getElementById('motionToggle');
    const motionRow = motionBtn ? motionBtn.closest('.setting-row') : null;
    if (!motionRow || document.getElementById('v43GraphicsBtn')) return;
    const row = document.createElement('div');
    row.className = 'setting-row';
    const label = document.createElement('span');
    label.textContent = 'Performance';
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.id = 'v43GraphicsBtn';
    btn.className = 'setting-btn';
    btn.onclick = () => {
      const order = ['auto', 'low', 'high'];
      data.graphicsMode = order[(order.indexOf(data.graphicsMode) + 1) % order.length];
      if (data.graphicsMode === 'auto' && !hardwareIsOlder) {
        data.autoCalibrated.done = false;
        runFirstLoadBench(true);
      }
      persist();
      applyGraphicsMode();
      global.PocketPuckAudio?.cue?.('click');
    };
    row.appendChild(label);
    row.appendChild(btn);
    const note = document.createElement('small');
    note.id = 'v43GraphicsNote';
    note.textContent = 'Auto calibrates resolution and effects on first load to suit this device.';
    const nextEl = motionRow.nextElementSibling && motionRow.nextElementSibling.tagName === 'SMALL'
      ? motionRow.nextElementSibling.nextSibling
      : motionRow.nextSibling;
    motionRow.parentElement.insertBefore(row, nextEl);
    motionRow.parentElement.insertBefore(note, row.nextSibling);
    applyGraphicsMode();
  }

  function comfort() {
    try {
      const raw = localStorage.getItem('pocketpuck.comfort.v1');
      return raw ? JSON.parse(raw) : {};
    } catch (_e) { return {}; }
  }

  // --- Match Telemetry & Goal Confetti ---
  let matchTel = resetTelemetry();
  let confetti = [];
  let gauntletPlaying = false;
  let replayBarEl = null;
  let radarEl = null;
  let activePresetSlot = 0;

  function resetTelemetry() {
    return {
      topMph: 0,
      oneTimersAttempted: 0,
      oneTimersOnTarget: 0,
      foWins: 0,
      foTotal: 0,
      attackTime: 0,
      totalLiveTime: 0
    };
  }

  function spawnConfettiBurst(x, y, kit) {
    const c = comfort();
    if (c.flashes) return;
    const cols = [kit?.[0] || '#52ead3', kit?.[1] || '#ffe653', '#ffffff'];
    const count = c.motion ? 18 : 42;
    for (let i = 0; i < count; i++) {
      if (confetti.length >= 60) confetti.shift();
      const ang = Math.random() * Math.PI * 2;
      const spd = 45 + Math.random() * 140;
      const maxLife = 1.1 + Math.random() * 0.9;
      confetti.push({
        x: x + (Math.random() - 0.5) * 24,
        y: y + (Math.random() - 0.5) * 32,
        z: 18 + Math.random() * 26,
        vx: Math.cos(ang) * spd * 0.55,
        vy: Math.sin(ang) * spd * 0.55,
        vz: 35 + Math.random() * 80,
        w: 3 + (i % 2),
        h: 2 + ((i + 1) % 2),
        life: maxLife,
        maxLife,
        color: cols[i % cols.length]
      });
    }
  }

  function stepConfetti(dt) {
    if (!confetti.length) return;
    const step = Math.min(0.05, Math.max(0, dt || 0.016));
    for (let i = confetti.length - 1; i >= 0; i--) {
      const p = confetti[i];
      p.life -= step;
      if (p.life <= 0) { confetti.splice(i, 1); continue; }
      p.x += p.vx * step;
      p.y += p.vy * step;
      p.vz -= 120 * step;
      p.z = Math.max(0, p.z + p.vz * step);
      p.vx *= 0.97;
      p.vy *= 0.97;
    }
  }

  function ensureRadarEl() {
    if (radarEl) return radarEl;
    const stage = document.querySelector('.stage');
    if (!stage) return null;
    radarEl = document.createElement('div');
    radarEl.id = 'v43RadarPill';
    radarEl.setAttribute('aria-live', 'polite');
    stage.appendChild(radarEl);
    return radarEl;
  }

  function flashRadar(mph, isOneTimer) {
    const el = ensureRadarEl();
    if (!el) return;
    el.textContent = (isOneTimer ? '1T ' : 'RADAR ') + mph + ' MPH';
    el.classList.add('show');
    clearTimeout(el._t);
    el._t = setTimeout(() => el.classList.remove('show'), 1450);
  }

  // --- Broadcast Highlight Replay Control Bar ---
  function ensureReplayBar() {
    if (replayBarEl) return replayBarEl;
    const stage = document.querySelector('.stage');
    if (!stage) return null;
    const bar = document.createElement('div');
    bar.id = 'v43ReplayBar';
    bar.className = 'hidden';
    bar.setAttribute('role', 'toolbar');
    bar.setAttribute('aria-label', 'Highlight replay controls');
    bar.innerHTML = `
      <input id="v43Seek" type="range" min="0" max="1000" value="0" aria-label="Replay position">
      <button type="button" id="v43PrevHl" aria-label="Previous goal">◀</button>
      <button type="button" data-spd="0.25" aria-pressed="false">¼×</button>
      <button type="button" data-spd="0.5" aria-pressed="true">½×</button>
      <button type="button" data-spd="1" aria-pressed="false">1×</button>
      <button type="button" id="v43PauseHl" aria-label="Pause replay">❚❚</button>
      <button type="button" id="v43NextHl" aria-label="Next goal">▶</button>
      <span id="v43ReplayMeta">1/1</span>
      <button type="button" class="v43-exit" id="v43ExitHl">EXIT</button>
    `;
    stage.appendChild(bar);
    const seek=bar.querySelector('#v43Seek');
    seek.oninput=()=>global.SlapshotV4?.seekHighlight?.(+seek.value/1000);
    seek.onpointerdown=()=>{if(!global.SlapshotV4.getHighlightState()?.paused)bar.querySelector('#v43PauseHl').click()};
    bar.querySelector('#v43PrevHl').onclick = () => global.SlapshotV4?.jumpHighlight?.(-1);
    bar.querySelector('#v43NextHl').onclick = () => global.SlapshotV4?.jumpHighlight?.(1);
    bar.querySelector('#v43ExitHl').onclick = () => global.SlapshotV4?.stopHighlightPlayback?.();
    bar.querySelector('#v43PauseHl').onclick = (e) => {
      const paused = !!global.SlapshotV4?.toggleHighlightPause?.();
      e.currentTarget.textContent = paused ? '▶' : '❚❚';
      e.currentTarget.setAttribute('aria-label', paused ? 'Play replay' : 'Pause replay');
    };
    bar.querySelectorAll('button[data-spd]').forEach(btn => {
      btn.onclick = () => {
        const s = Number(btn.dataset.spd);
        global.SlapshotV4?.setHighlightSpeed?.(s);
        bar.querySelectorAll('button[data-spd]').forEach(b => b.setAttribute('aria-pressed', String(Number(b.dataset.spd) === s)));
      };
    });
    replayBarEl = bar;
    return bar;
  }

  function syncReplayBar(index, count, state) {
    const bar = ensureReplayBar();
    if (!bar) return;
    bar.classList.remove('hidden');
    const spd = state?.speed || 0.5;
    bar.querySelectorAll('button[data-spd]').forEach(b => b.setAttribute('aria-pressed', String(Number(b.dataset.spd) === spd)));
    const pauseBtn = bar.querySelector('#v43PauseHl');
    if(pauseBtn)pauseBtn.setAttribute('aria-label',state?.paused?'Play replay':'Pause replay');
    if (pauseBtn) pauseBtn.textContent = state?.paused ? '▶' : '❚❚';
    const meta = bar.querySelector('#v43ReplayMeta');
    if (meta) meta.textContent = `${(index | 0) + 1}/${Math.max(1, count | 0)}`;
    const prevBtn = bar.querySelector('#v43PrevHl');
    const nextBtn = bar.querySelector('#v43NextHl');
    if (prevBtn) prevBtn.disabled = count < 2;
    if (nextBtn) nextBtn.disabled = count < 2;
  }

  // --- Locker Kit Presets Bar ---
  function injectLockerPresets() {
    const footer = document.querySelector('#lockerOverlay footer');
    if (!footer || document.getElementById('v43PresetBar')) return;
    const bar = document.createElement('div');
    bar.id = 'v43PresetBar';
    footer.parentElement.insertBefore(bar, footer);
    renderLockerPresets();
  }

  function renderLockerPresets() {
    const bar = document.getElementById('v43PresetBar');
    if (!bar) return;
    bar.innerHTML = '';
    for (let i = 0; i < 3; i++) {
      const p = data.presets[i];
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'v43-preset-chip' + (p ? ' saved' : '');
      const dots = document.createElement('span');
      dots.className = 'v43-dots';
      const worn = p && Array.isArray(p.worn) ? p.worn : [0, 0, 0, 0];
      for (let s = 0; s < 3; s++) {
        const dot = document.createElement('i');
        const col = global.Locker?.colors?.(s, worn[s])?.[4] || global.League?.kit?.(0)?.[0] || '#52ead3';
        dot.style.background = p ? col : 'transparent';
        dots.appendChild(dot);
      }
      const lbl = document.createElement('span');
      lbl.textContent = p ? `Kit ${i + 1}` : `Empty ${i + 1}`;
      chip.appendChild(dots);
      chip.appendChild(lbl);
      chip.onclick = () => {
        activePresetSlot = i;
        if (p && Array.isArray(p.worn)) {
          global.Locker?.applyWorn?.(p.worn);
          global.PocketPuckAudio?.cue?.('click');
          renderLockerPresets();
        } else {
          savePreset(i);
        }
      };
      bar.appendChild(chip);
    }
    const saveBtn = document.createElement('button');
    saveBtn.type = 'button';
    saveBtn.className = 'v43-preset-save';
    saveBtn.textContent = `Save Kit ${activePresetSlot + 1}`;
    saveBtn.onclick = () => savePreset(activePresetSlot);
    bar.appendChild(saveBtn);
  }

  function savePreset(slot) {
    const worn = global.Locker?.getWorn?.();
    if (!Array.isArray(worn)) return;
    data.presets[slot] = { worn: worn.slice() };
    persist();
    global.PocketPuckAudio?.cue?.('success');
    renderLockerPresets();
  }

  // --- Rich Squads Player Profile Extras ---
  function onSquadPaint(clubId, focusIdx, player, rec) {
    const pod = document.querySelector('#squadOverlay .playerPod');
    if (!pod || !player) return;
    let box = document.getElementById('v43SquadProfile');
    if (!box) {
      box = document.createElement('div');
      box.id = 'v43SquadProfile';
      pod.appendChild(box);
    }
    const gp = rec?.[0] || 0;
    const g = rec?.[1] || 0;
    const a = rec?.[2] || 0;
    const pts = g + a;
    const pct = gp >= 15 ? 100 : Math.round(((gp % 5) / 5) * 100);
    const isCap = data.captains[clubId] === player.uid;
    const mvpCount = (global.SlapshotV42?.getStats?.()?.scorers?.[player.uid]?.mvp) || 0;

    box.innerHTML = '';
    const r1 = document.createElement('div');
    r1.className = 'v43-prof-row';
    const left = document.createElement('span');
    left.textContent = focusIdx === 4 ? `SV ${rec?.[3] || 0}` : `PTS ${pts} · ${g}G ${a}A`;
    const right = document.createElement('span');
    right.textContent = mvpCount ? `★ ${mvpCount} MVP` : (gp >= 15 ? 'MAX' : `${gp % 5}/5 GP`);
    r1.appendChild(left);
    r1.appendChild(right);
    box.appendChild(r1);

    if (focusIdx !== 4) {
      const track = document.createElement('div');
      track.className = 'v43-xp-track';
      const fill = document.createElement('div');
      fill.className = 'v43-xp-fill';
      fill.style.width = pct + '%';
      track.appendChild(fill);
      box.appendChild(track);

      const capBtn = document.createElement('button');
      capBtn.type = 'button';
      capBtn.className = 'v43-cap-btn';
      capBtn.setAttribute('aria-pressed', String(isCap));
      capBtn.textContent = isCap ? 'C · Club Captain' : 'Name Captain';
      capBtn.onclick = () => {
        data.captains[clubId] = player.uid;
        persist();
        global.PocketPuckAudio?.cue?.('click');
        onSquadPaint(clubId, focusIdx, player, rec);
      };
      box.appendChild(capBtn);
    }
  }

  // --- Expanded Match Results Box Score ---
  function syncAdvVisibility() {
    const adv = document.getElementById('v43AdvStats');
    const ms = document.getElementById('matchSummary');
    if (adv && ms) adv.hidden = ms.hidden;
  }

  function injectAdvancedStats(passStats) {
    const passBox = document.getElementById('passStatsBox');
    if (!passBox) return;
    let adv = document.getElementById('v43AdvStats');
    if (!adv) {
      adv = document.createElement('div');
      adv.id = 'v43AdvStats';
      adv.className = 'goalie-stats-box';
      adv.innerHTML = '<div class="gk-stats-header"><span>ADVANCED</span><span>YOU</span><span></span></div><div id="v43AdvRows" class="gk-stats-rows"></div>';
      passBox.parentElement.insertBefore(adv, passBox.nextSibling);
      const tabs = document.getElementById('reportTabs');
      if (tabs && !tabs.dataset.v43TabBound) {
        tabs.dataset.v43TabBound = '1';
        tabs.addEventListener('click', () => setTimeout(syncAdvVisibility, 0));
      }
    }
    const rows = document.getElementById('v43AdvRows');
    if (!rows) return;
    const otGoals = passStats?.teams?.[0]?.oneTimerGoals ?? matchTel.oneTimerGoals ?? 0;
    if (passStats?.teams?.[0]) matchTel.oneTimerGoals = otGoals;
    const otPct = matchTel.oneTimersAttempted
      ? `${otGoals}/${matchTel.oneTimersAttempted} (${Math.round((otGoals / matchTel.oneTimersAttempted) * 100)}%)`
      : '0';
    const foPct = matchTel.foTotal ? Math.round((matchTel.foWins / matchTel.foTotal) * 100) + '%' : '—';
    const atkPct = matchTel.totalLiveTime > 1 ? Math.round((matchTel.attackTime / matchTel.totalLiveTime) * 100) + '%' : '—';
    const topStr = matchTel.topMph ? `${matchTel.topMph} MPH` : '—';
    rows.innerHTML = [
      ['Top Shot Speed', topStr],
      ['One-Timers (G/Att)', otPct],
      ['Face-off Wins', matchTel.foTotal ? `${matchTel.foWins}/${matchTel.foTotal} (${foPct})` : '—'],
      ['Attack Zone Time', atkPct]
    ].map(([k, v]) => `<div class="gk-stat-row"><span>${k}</span><b>${v}</b><span></span></div>`).join('');
    syncAdvVisibility();
  }

  // --- Deeper Frozen League (Crown, Points Behind, Recaps, Off-Season Training Camp) ---
  function readCurrentSeason() {
    try {
      const raw = localStorage.getItem('pocketpuck.seasonCareer.v1');
      return raw ? JSON.parse(raw)?.season : null;
    } catch (_e) { return null; }
  }

  function enhanceLeaguePanel() {
    const body = document.getElementById('seasonBody');
    if (!body) return;
    // 1. Crown + Points Behind Leader on Standings Table
    const table = body.querySelector('table.standings tbody');
    if (table && !table.dataset.v43Enhanced) {
      table.dataset.v43Enhanced = '1';
      const trs = Array.from(table.querySelectorAll('tr'));
      let topPts = 0;
      trs.forEach((tr, i) => {
        const ptsCell = tr.lastElementChild;
        const pts = Number(ptsCell?.textContent || 0);
        if (i === 0) topPts = pts;
        const clubCell = tr.children[1];
        if (i === 0 && clubCell && !clubCell.querySelector('.v43-crown')) {
          const cr = document.createElement('span');
          cr.className = 'v43-crown';
          cr.textContent = '♛';
          cr.setAttribute('aria-label', 'League leader');
          clubCell.insertBefore(cr, clubCell.firstChild);
        } else if (i > 0 && ptsCell && topPts > pts) {
          const gb = document.createElement('span');
          gb.className = 'v43-gb';
          gb.textContent = `−${topPts - pts}`;
          ptsCell.appendChild(gb);
        }
      });
    }

    // 2. Off-Season Training Camp + Captain Pick + Season Recap Archive in Awards tab
    const offBox = body.querySelector('.offSeason');
    if (offBox && !document.getElementById('v43CampBox')) {
      const season = readCurrentSeason();
      if (!season) return;
      const token = String(season.token || '');
      const clubId = season.team | 0;
      // Archive recap once per completed season
      if (season.round === 14 && token && !data.recaps.some(r => r.token === token)) {
        const stand = global.Season?.standings?.(season) || [];
        const champId = stand[0]?.id ?? 0;
        const myRow = stand.find(t => t.id === clubId);
        const myRank = stand.findIndex(t => t.id === clubId) + 1;
        data.recaps.unshift({
          token,
          champ: global.League?.clubs?.[champId]?.name || 'Club',
          club: global.League?.clubs?.[clubId]?.name || 'Club',
          rank: myRank || 1,
          pts: myRow?.pts || 0,
          w: myRow?.w || 0,
          l: myRow?.l || 0
        });
        if (data.recaps.length > 12) data.recaps.length = 12;
        persist();
      }

      const camp = document.createElement('div');
      camp.id = 'v43CampBox';
      camp.className = 'v43-camp-box';
      const used = data.trainingCamp.lastToken === token;
      const skaters = (global.Squad?.getClubRoster?.(clubId) || []).filter(p => p.i !== 4);

      if (used) {
        camp.innerHTML = '<h3>Off-Season Training Camp</h3><p>Training camp complete · +1 boost saved permanently across all modes.</p>';
      } else {
        camp.innerHTML = '<h3>Off-Season Training Camp</h3><p>Grant one skater a permanent +1 stat boost (max 5) before next season.</p>';
        const row = document.createElement('div');
        row.className = 'v43-camp-row';
        const pSel = document.createElement('select');
        pSel.setAttribute('aria-label', 'Select skater');
        skaters.forEach(p => {
          const opt = document.createElement('option');
          opt.value = String(p.uid);
          opt.textContent = `#${p.no} ${p.name} (${p.role})`;
          pSel.appendChild(opt);
        });
        const sSel = document.createElement('select');
        sSel.setAttribute('aria-label', 'Select stat');
        STAT_NAMES.forEach((n, i) => {
          const opt = document.createElement('option');
          opt.value = String(i);
          opt.textContent = n + ' +1';
          sSel.appendChild(opt);
        });
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.textContent = 'Train +1';
        btn.onclick = () => {
          const uid = Number(pSel.value);
          const si = Number(sSel.value);
          const sk = skaters.find(x => x.uid === uid);
          if (!sk) return;
          if (sk.skills[si] >= 5) {
            btn.textContent = 'Already 5';
            setTimeout(() => { btn.textContent = 'Train +1'; }, 1100);
            return;
          }
          const arr = data.trainingCamp.boosts[uid] || [0, 0, 0, 0];
          arr[si] = (arr[si] | 0) + 1;
          data.trainingCamp.boosts[uid] = arr;
          data.trainingCamp.lastToken = token;
          persist();
          global.Squad?.refreshDevelop?.();
          global.PocketPuckAudio?.cue?.('camp');
          camp.innerHTML = `<h3>Off-Season Training Camp</h3><p>Upgraded ${sk.name} · ${STAT_NAMES[si]} +1 saved!</p>`;
        };
        row.appendChild(pSel);
        row.appendChild(sSel);
        row.appendChild(btn);
        camp.appendChild(row);
      }

      // Captain pick inside Awards
      if (skaters.length) {
        const capRow = document.createElement('div');
        capRow.className = 'v43-camp-row';
        const cSel = document.createElement('select');
        cSel.setAttribute('aria-label', 'Club captain');
        skaters.forEach(p => {
          const opt = document.createElement('option');
          opt.value = String(p.uid);
          opt.textContent = `C · #${p.no} ${p.name}`;
          if (data.captains[clubId] === p.uid) opt.selected = true;
          cSel.appendChild(opt);
        });
        cSel.onchange = () => {
          data.captains[clubId] = Number(cSel.value);
          persist();
          global.PocketPuckAudio?.cue?.('click');
        };
        capRow.appendChild(cSel);
        camp.appendChild(capRow);
      }

      // Season Recap Archive
      if (data.recaps.length) {
        const rh = document.createElement('h3');
        rh.textContent = 'Season Recaps';
        camp.appendChild(rh);
        const list = document.createElement('div');
        list.className = 'v43-recap-list';
        data.recaps.slice(0, 5).forEach((r, idx) => {
          const item = document.createElement('div');
          item.className = 'v43-recap-row';
          item.innerHTML = `<span>#${data.recaps.length - idx} · ${r.club} (${r.rank}/8 · ${r.w}W-${r.l}L)</span><b>♛ ${r.champ}</b>`;
          list.appendChild(item);
        });
        camp.appendChild(list);
      }

      offBox.appendChild(camp);
    }
  }

  // --- More Modes Challenges: Gauntlet Run, Sniper Targets, Rival Rematch ---
  function enhanceMoreModes(grid, modal) {
    if (!grid || !modal) return;
    const g = data.gauntlet;
    const extras = [
      {
        id: 'mmGauntlet',
        title: g.active ? `Resume Gauntlet (${g.stage + 1}/3)` : 'Gauntlet Run',
        desc: `3-match escalator: Normal → Comp → Expert · Wins ${g.wins}`,
        accent: g.active,
        onClick: () => { modal.classList.add('hidden'); openGauntletModal(); }
      },
      {
        id: 'mmSniper',
        title: 'Sniper Targets',
        desc: `Hit corner targets vs blocker · Best ${data.sniper.bestScore} pts`,
        accent: false,
        onClick: () => { modal.classList.add('hidden'); openSniperModal(); }
      },
      {
        id: 'mmRival',
        title: 'Rival Rematch',
        desc: 'High-stakes rivalry clash with double goal horn',
        accent: false,
        onClick: () => { modal.classList.add('hidden'); launchRivalRematch(); }
      }
    ];
    extras.forEach(item => {
      const card = document.createElement('button');
      card.type = 'button';
      card.id = item.id;
      card.className = 'v42-mode-card' + (item.accent ? ' accent' : '');
      const st = document.createElement('strong');
      st.textContent = item.title;
      const sm = document.createElement('small');
      sm.textContent = item.desc;
      card.appendChild(st);
      card.appendChild(sm);
      card.onclick = item.onClick;
      grid.appendChild(card);
    });
  }

  function launchRivalRematch() {
    const clubs = global.League?.clubs || [];
    const c0 = Math.max(0, clubs.indexOf(global.League?.club?.(0)));
    const c1 = global.SlapshotV4.rivalFor(c0);
    const diff = Number(document.getElementById('setupDifficulty')?.value ?? 1);
    const venue = c0;
    gauntletPlaying = false;
    global.launchExternalFixture?.(c0, Math.min(clubs.length - 1, Math.max(0, c1)), venue, diff, {});
  }

  function openGauntletModal() {
    let modal = document.getElementById('v43GauntletModal');
    if (!modal) {
      modal = document.createElement('div');
      modal.id = 'v43GauntletModal';
      modal.className = 'overlay hidden';
      modal.setAttribute('role', 'dialog');
      modal.setAttribute('aria-modal', 'true');
      modal.setAttribute('aria-label', 'Gauntlet Run');
      document.querySelector('.stage')?.appendChild(modal);
    }
    const g = data.gauntlet;
    const clubs = global.League?.clubs || [];
    const diffSeq = [1, 2, 3];
    if (!g.active || !Array.isArray(g.opponents) || g.opponents.length !== 3) {
      const c0 = Math.max(0, clubs.indexOf(global.League?.club?.(0)));
      const pool = clubs.map((_, i) => i).filter(i => i !== c0);
      for (let i = pool.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [pool[i], pool[j]] = [pool[j], pool[i]];
      }
      g.club0 = c0;
      g.opponents = pool.slice(0, 3);
      g.stage = 0;
      g.runDiff = 0;
    }

    modal.innerHTML = '';
    const box = document.createElement('div');
    box.className = 'modal';
    box.innerHTML = `
      <h2>Gauntlet Run</h2>
      <p style="margin:0;font-size:12px;color:#b7d7dc;text-align:center;">Win 3 straight escalating matches to unlock the Gauntlet aurora trail.</p>
      <div class="v43-stats-strip">
        <div><b>${g.wins}</b>Wins</div>
        <div><b>${g.bestStreak}</b>Best Streak</div>
        <div><b>${g.bestGoalDiff >= 0 ? '+' + g.bestGoalDiff : g.bestGoalDiff}</b>Best GD</div>
      </div>
      <div class="v43-gauntlet-steps">
        ${g.opponents.map((opp, i) => {
          const cls = i < g.stage ? 'won' : (i === g.stage ? 'current' : '');
          const name = clubs[opp]?.name || 'Rival';
          return `<div class="v43-g-step ${cls}"><b>Match ${i + 1}</b>${name}<br><small>${DIFF_NAMES[diffSeq[i]]}</small></div>`;
        }).join('')}
      </div>
      <div class="settings-actions">
        <button type="button" class="setting-btn secondary-action" id="v43GauntletBack">Back</button>
        ${g.active ? '<button type="button" class="setting-btn" id="v43GauntletReset">Reset</button>' : ''}
        <button type="button" class="setting-btn primary-action" id="v43GauntletPlay">${g.active ? 'Play Match ' + (g.stage + 1) : 'Start Run'}</button>
      </div>
    `;
    modal.appendChild(box);
    modal.classList.remove('hidden');

    box.querySelector('#v43GauntletBack').onclick = () => modal.classList.add('hidden');
    const rst = box.querySelector('#v43GauntletReset');
    if (rst) rst.onclick = () => {
      g.active = false; g.stage = 0; g.runDiff = 0; persist(); openGauntletModal();
    };
    box.querySelector('#v43GauntletPlay').onclick = () => {
      if (!g.active) { g.active = true; g.totalRuns++; g.stage = 0; g.runDiff = 0; persist(); }
      const opp = g.opponents[g.stage] ?? 1;
      const venue = g.stage === 2 ? opp : g.club0;
      gauntletPlaying = true;
      modal.classList.add('hidden');
      global.launchExternalFixture?.(g.club0, opp, venue, diffSeq[g.stage], {});
    };
  }

  // --- Sniper Targets Interactive Mini-Drill ---
  let sniperRaf = 0;
  function openSniperModal() {
    let modal = document.getElementById('v43SniperModal');
    if (!modal) {
      modal = document.createElement('div');
      modal.id = 'v43SniperModal';
      modal.className = 'overlay hidden';
      modal.setAttribute('role', 'dialog');
      modal.setAttribute('aria-modal', 'true');
      modal.setAttribute('aria-label', 'Sniper Targets Drill');
      document.querySelector('.stage')?.appendChild(modal);
    }
    modal.innerHTML = `
      <div class="modal" style="max-width:580px;">
        <h2>Sniper Targets</h2>
        <div class="v43-sniper-hud">
          <span id="v43SnScore">Score: 0</span>
          <span id="v43SnCombo">Combo: ×1</span>
          <span id="v43SnTime">45s</span>
        </div>
        <canvas id="v43SniperCanvas" width="520" height="292" aria-label="Tap targets inside the goal"></canvas>
        <p id="v43SnNote" style="margin:4px 0;font-size:12px;color:#b7d7dc;text-align:center;">Tap the 4 glowing corners! Dodge the sliding pad blocker.</p>
        <div class="settings-actions">
          <button type="button" class="setting-btn secondary-action" id="v43SnBack">Back</button>
          <button type="button" class="setting-btn primary-action" id="v43SnRestart">Restart</button>
        </div>
      </div>
    `;
    modal.classList.remove('hidden');

    const canvas = modal.querySelector('#v43SniperCanvas');
    const ctx = canvas.getContext('2d');
    const scoreEl = modal.querySelector('#v43SnScore');
    const comboEl = modal.querySelector('#v43SnCombo');
    const timeEl = modal.querySelector('#v43SnTime');
    const noteEl = modal.querySelector('#v43SnNote');

    const reduceMotion = !!comfort().motion;
    const net = { x: 86, y: 54, w: 348, h: 196 };
    let score = 0, combo = 1, timeLeft = 45, done = false, lastT = performance.now();
    let blockerX = 260, blockerDir = 1, blockerW = 68;
    let puckAnim = null;
    let puffs = [];
    const targets = [
      { x: 130, y: 98, r: 24, pts: 40, hit: 0 },
      { x: 390, y: 98, r: 24, pts: 40, hit: 0 },
      { x: 130, y: 208, r: 24, pts: 30, hit: 0 },
      { x: 390, y: 208, r: 24, pts: 30, hit: 0 }
    ];
    let activeIdx = Math.floor(Math.random() * 4);

    function pickNextTarget() {
      const others = [0, 1, 2, 3].filter(i => i !== activeIdx);
      activeIdx = others[Math.floor(Math.random() * others.length)];
    }

    function stop() {
      if (sniperRaf) { cancelAnimationFrame(sniperRaf); sniperRaf = 0; }
    }

    function finishDrill() {
      if (done) return;
      done = true;
      data.sniper.played++;
      if (score > data.sniper.bestScore) data.sniper.bestScore = score;
      const medal = score >= 320 ? 3 : score >= 200 ? 2 : score >= 100 ? 1 : 0;
      if (medal > data.sniper.bestMedal) data.sniper.bestMedal = medal;
      persist();
      const label = medal === 3 ? 'GOLD!' : medal === 2 ? 'SILVER' : medal === 1 ? 'BRONZE' : 'Try Again';
      noteEl.textContent = `Finished · ${score} pts · ${label} (Best ${data.sniper.bestScore})`;
      global.PocketPuckAudio?.cue?.(medal >= 1 ? 'badge' : 'whistle');
    }

    function fireAt(cx, cy) {
      if (done) return;
      global.PocketPuckAudio?.unlock?.();
      puckAnim = { x: 260, y: 280, tx: cx, ty: cy, life: 0.14 };
      const insideBlocker = Math.abs(cx - blockerX) < blockerW * 0.5 && cy > 140 && cy < 252;
      const tg = targets[activeIdx];
      const dist = Math.hypot(cx - tg.x, cy - tg.y);
      if (insideBlocker) {
        combo = 1;
        global.PocketPuckAudio?.playPadSave?.(0.7, 'pad');
        puffs.push({ x: cx, y: cy, col: '#ff8a8a', life: 0.35 });
        noteEl.textContent = 'Blocked! Combo reset.';
      } else if (dist <= tg.r + 14) {
        const gained = tg.pts * Math.min(3, combo);
        score += gained;
        combo = Math.min(3, combo + 1);
        tg.hit = 0.25;
        global.PocketPuckAudio?.playPostPing?.(0.65);
        puffs.push({ x: tg.x, y: tg.y, col: '#ffe653', life: 0.4 });
        noteEl.textContent = `Ping! +${gained} pts`;
        pickNextTarget();
      } else {
        combo = 1;
        global.PocketPuckAudio?.playBoardHit?.(0.45);
        puffs.push({ x: cx, y: cy, col: '#a8e0ec', life: 0.28 });
        noteEl.textContent = 'Wide! Aim for the lit corner.';
      }
      scoreEl.textContent = `Score: ${score}`;
      comboEl.textContent = `Combo: ×${combo}`;
    }

    canvas.onpointerdown = (e) => {
      const rect = canvas.getBoundingClientRect();
      const sx = canvas.width / rect.width;
      const sy = canvas.height / rect.height;
      fireAt((e.clientX - rect.left) * sx, (e.clientY - rect.top) * sy);
    };

    function loop(now) {
      const dt = Math.min(0.05, Math.max(0, (now - lastT) / 1000));
      lastT = now;
      if (!done) {
        timeLeft = Math.max(0, timeLeft - dt);
        timeEl.textContent = Math.ceil(timeLeft) + 's';
        const spd = reduceMotion ? 60 : 120 + Math.min(110, score * 0.25);
        blockerX += blockerDir * spd * dt;
        if (blockerX < net.x + 56) { blockerX = net.x + 56; blockerDir = 1; }
        if (blockerX > net.x + net.w - 56) { blockerX = net.x + net.w - 56; blockerDir = -1; }
        if (timeLeft <= 0) finishDrill();
      }
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      // Ice backdrop
      ctx.fillStyle = '#d9f0f7';
      ctx.fillRect(0, 232, 520, 60);
      ctx.fillStyle = '#113044';
      ctx.fillRect(0, 0, 520, 232);
      // Net mesh
      ctx.fillStyle = '#193b52';
      ctx.fillRect(net.x, net.y, net.w, net.h);
      ctx.strokeStyle = 'rgba(220,242,250,0.22)';
      ctx.lineWidth = 1;
      for (let gx = net.x; gx <= net.x + net.w; gx += 24) {
        ctx.beginPath(); ctx.moveTo(gx, net.y); ctx.lineTo(gx, net.y + net.h); ctx.stroke();
      }
      for (let gy = net.y; gy <= net.y + net.h; gy += 24) {
        ctx.beginPath(); ctx.moveTo(net.x, gy); ctx.lineTo(net.x + net.w, gy); ctx.stroke();
      }
      // Red frame posts
      ctx.strokeStyle = '#ff544b';
      ctx.lineWidth = 7;
      ctx.strokeRect(net.x, net.y, net.w, net.h);

      // 4 targets
      targets.forEach((tg, i) => {
        if (tg.hit > 0) tg.hit -= dt;
        const lit = i === activeIdx && !done;
        ctx.beginPath();
        ctx.arc(tg.x, tg.y, lit ? tg.r + (reduceMotion ? 0 : Math.sin(now * 0.01) * 2.5) : tg.r - 4, 0, Math.PI * 2);
        ctx.fillStyle = lit ? '#ffe653' : 'rgba(130, 175, 195, 0.25)';
        ctx.fill();
        ctx.lineWidth = lit ? 4 : 2;
        ctx.strokeStyle = lit ? '#ff7a33' : 'rgba(255,255,255,0.25)';
        ctx.stroke();
        if (lit) {
          ctx.beginPath();
          ctx.arc(tg.x, tg.y, 9, 0, Math.PI * 2);
          ctx.fillStyle = '#ff423a';
          ctx.fill();
        }
      });

      // Sliding pad blocker
      ctx.fillStyle = '#eef5f8';
      ctx.fillRect(blockerX - blockerW * 0.5, 152, blockerW, 96);
      ctx.strokeStyle = '#0d2638';
      ctx.lineWidth = 3;
      ctx.strokeRect(blockerX - blockerW * 0.5, 152, blockerW, 96);
      ctx.fillStyle = '#387699';
      ctx.fillRect(blockerX - blockerW * 0.5 + 8, 166, blockerW - 16, 18);

      // Puck trace
      if (puckAnim) {
        puckAnim.life -= dt;
        const u = 1 - Math.max(0, puckAnim.life / 0.14);
        const px = puckAnim.x + (puckAnim.tx - puckAnim.x) * u;
        const py = puckAnim.y + (puckAnim.ty - puckAnim.y) * u;
        ctx.beginPath();
        ctx.arc(px, py, 7, 0, Math.PI * 2);
        ctx.fillStyle = '#091627';
        ctx.fill();
        if (puckAnim.life <= 0) puckAnim = null;
      }

      // Puffs
      for (let i = puffs.length - 1; i >= 0; i--) {
        const pf = puffs[i];
        pf.life -= dt;
        if (pf.life <= 0) { puffs.splice(i, 1); continue; }
        ctx.globalAlpha = Math.min(1, pf.life * 2.5);
        ctx.beginPath();
        ctx.arc(pf.x, pf.y, 18 * (1 - pf.life), 0, Math.PI * 2);
        ctx.strokeStyle = pf.col;
        ctx.lineWidth = 3;
        ctx.stroke();
      }
      ctx.globalAlpha = 1;

      if (!modal.classList.contains('hidden')) {
        sniperRaf = requestAnimationFrame(loop);
      } else {
        stop();
      }
    }

    stop();
    sniperRaf = requestAnimationFrame(loop);
    modal.querySelector('#v43SnBack').onclick = () => { stop(); modal.classList.add('hidden'); };
    modal.querySelector('#v43SnRestart').onclick = () => { stop(); openSniperModal(); };
  }

  // --- Public SlapshotV43 API ---
  global.SlapshotV43 = {
    getExtraStats() {
      return { gauntletWins: data.gauntlet.wins || 0 };
    },
    getCampBoost(uid) {
      return data.trainingCamp.boosts[uid] || null;
    },
    getCaptainUid(clubId) {
      return data.captains[clubId] ?? null;
    },
    isCaptain(p) {
      if (!p || p.role !== 'skater' || !p.person) return false;
      const cid = p.person.club;
      const chosen = data.captains[cid];
      if (chosen !== undefined && chosen !== null) return p.person.uid === chosen;
      return p.id === 0 || p.id === 3;
    },
    getConfetti() {
      return confetti.length ? confetti : null;
    },
    isGauntletPlaying() {
      return !!gauntletPlaying;
    },
    stepConfetti,
    enhanceMoreModes,
    onSquadPaint,
    onHighlightOpen(index, count, state) {
      syncReplayBar(index, count, state);
    },
    onHighlightClose() {
      if (replayBarEl) replayBarEl.classList.add('hidden');
    },
    onMatchStart() {
      matchTel = resetTelemetry();
      confetti = [];
    },
    onTick(dt, puck, rinkW) {
      if (!puck || !rinkW) return;
      matchTel.totalLiveTime += dt;
      if (puck.x > rinkW * 0.52) matchTel.attackTime += dt;
    },
    onFaceoff(won) {
      matchTel.foTotal++;
      if (won) matchTel.foWins++;
    },
    onShot(p, speed, isOneTimer) {
      const team = p && (p.teamId !== undefined ? p.teamId : p.team);
      if (team !== 0) return;
      const mph = Math.max(25, Math.min(108, Math.round(speed * 0.088)));
      if (mph > matchTel.topMph) matchTel.topMph = mph;
      if (isOneTimer) {
        matchTel.oneTimersAttempted++;
        matchTel.oneTimersOnTarget++;
      }
      if (mph >= 74 || isOneTimer) flashRadar(mph, isOneTimer);
    },
    onGoal(_team, hitX, hitY, kit) {
      spawnConfettiBurst(hitX, hitY, kit);
    },
    onMatchFinish(score, _ot, _c0, _c1, _players, _goalieStats, passStats) {
      injectAdvancedStats(passStats);
      if (gauntletPlaying && Array.isArray(score)) {
        gauntletPlaying = false;
        const g = data.gauntlet;
        const won = score[0] > score[1];
        g.runDiff += (score[0] - score[1]);
        if (won) {
          g.curStreak++;
          if (g.curStreak > g.bestStreak) g.bestStreak = g.curStreak;
          if (g.stage >= 2) {
            g.wins++;
            g.active = false;
            g.stage = 0;
            g.bestGoalDiff = Math.max(g.bestGoalDiff, g.runDiff);
            global.PocketPuckAudio?.cue?.('hattrick');
            global.Locker?.update?.(null, false);
          } else {
            g.stage++;
          }
        } else {
          g.curStreak = 0;
          g.active = false;
          g.stage = 0;
        }
        persist();
      }
    },
    reportFrameMs(avgMs) {
      if (data.graphicsMode !== 'auto' || autoLowDetected) return;
      if (avgMs > 26) {
        autoSlowSamples++;
        if (autoSlowSamples >= 90) {
          autoLowDetected = true;
          data.autoCalibrated = { revision:2, done: true, low: true };
          persist();
          applyGraphicsMode();
        }
      } else {
        autoSlowSamples = Math.max(0, autoSlowSamples - 1);
      }
    }
  };

  function boot() {
    global.Squad?.refreshDevelop?.();
    global.Locker?.update?.(null, false);
    injectGraphicsSetting();
    applyGraphicsMode();
    scheduleFirstLoadBench();

    // Observe only specific overlay roots (subtree: false) so gameplay HUD changes incur zero observer cost
    const locker = document.getElementById('lockerOverlay');
    if (locker) {
      new MutationObserver(() => {
        if (!locker.classList.contains('hidden')) {
          injectLockerPresets();
          renderLockerPresets();
        }
      }).observe(locker, { attributes: true, attributeFilter: ['class'] });
    }

    const fin = document.getElementById('finishedOverlay');
    if (fin) {
      new MutationObserver(() => {
        if (!fin.classList.contains('hidden')) {
          injectAdvancedStats();
          syncAdvVisibility();
        }
      }).observe(fin, { attributes: true, attributeFilter: ['class'] });
    }

    const seasonOverlay = document.getElementById('seasonOverlay');
    if (seasonOverlay) {
      new MutationObserver(() => {
        if (!seasonOverlay.classList.contains('hidden')) enhanceLeaguePanel();
      }).observe(seasonOverlay, { attributes: true, attributeFilter: ['class'] });
    }

    const sBody = document.getElementById('seasonBody');
    if (sBody) {
      new MutationObserver(() => enhanceLeaguePanel()).observe(sBody, { childList: true });
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})(window);
