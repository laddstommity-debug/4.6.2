'use strict';
/**
 * Slapshot Pines 4.0 Feature & Polish Layer.
 * Enhances the authentic 3.16.2 engine WITHOUT replacing its isometric style,
 * physics tuning, or save compatibility:
 *  - Shot-tier segmented pill, live event ticker & venue-tinted scoreboard
 *  - Rivalry / Derby pre-match ribbon flavor
 *  - Match Highlight Reel (replay any goal from the last match)
 *  - Hardware Bluetooth Gamepad input router (auto-fades touch controls)
 *  - Shootout Duel mode (best-of-5 sudden-death breakaways with records)
 *  - Multi-Season Frozen League Dynasty archive & rollover
 *  - Venue-distinct goal horn chord tuning & audio polish
 *  - Android SAF Backup Export/Import UI inside Settings & Career
 */
(function initSlapshotV4(global) {
  const DYNASTY_KEY = 'slapshot.v4.dynasty';
  const SHOOTOUT_KEY = 'slapshot.v4.shootout';
  const CLASSIC_KEY = 'slapshot.v4.classic';
  const H2H_KEY = 'slapshot.v4.h2h';
  const PAD_KEY = 'slapshot.v4.pad';
  const TIER_NAMES = ['WRIST', 'SNAP', 'HEAVY', 'SLAP!'];
  const VENUE_ACCENTS = [
    '#52ead3', '#f79460', '#79d6ff', '#ffd453',
    '#b8ecff', '#f0a868', '#a8b7ff', '#ff8e72'
  ];
  const RIVAL_PAIRS = new Set(['0-3', '3-0', '1-5', '5-1', '2-6', '6-2', '4-7', '7-4']);

  let matchHighlights = [];
  let hlPlayback = null;
  let tickerEl = null;
  let tierPillEl = null;
  let padActiveTimer = null;
  let inputBuffer = { action: null, expiresAt: 0 };
  let lastShootoutSnap = loadShootout();
  let shootoutSession = null;
  let padPrefs = loadPadPrefs();
  let padLive = { connected: false, x: 0, y: 0, buttons: {} };
  let classicPlaying = false;
  let lastClassicFinished = false;
  let classicData = loadClassic();
  let h2hData = loadH2H();
  let adaptiveSnowTick = 0;

  function loadJson(key, fallback) {
    try {
      const raw = global.localStorage.getItem(key);
      if (!raw) return fallback;
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? parsed : fallback;
    } catch (_e) { return fallback; }
  }

  function saveJson(key, val) {
    try { global.localStorage.setItem(key, JSON.stringify(val)); } catch (_e) {}
  }

  function loadDynasty() {
    const d = loadJson(DYNASTY_KEY, []);
    return Array.isArray(d) ? d : [];
  }

  function saveDynasty(list) {
    saveJson(DYNASTY_KEY, list.slice(-16));
  }

  function loadShootout() {
    const s = loadJson(SHOOTOUT_KEY, {});
    return {
      played: Number(s.played) || 0,
      wins: Number(s.wins) || 0,
      goals: Number(s.goals) || 0,
      bestStreak: Number(s.bestStreak) || 0,
      curStreak: Number(s.curStreak) || 0
    };
  }

  function saveShootout(s) {
    lastShootoutSnap = s;
    saveJson(SHOOTOUT_KEY, s);
  }

  function loadClassic() {
    const c = loadJson(CLASSIC_KEY, {});
    return {
      titles: Number(c.titles) || 0,
      played: Number(c.played) || 0,
      bracket: c.bracket && Array.isArray(c.bracket.semis) ? c.bracket : null
    };
  }

  function saveClassic() {
    saveJson(CLASSIC_KEY, classicData);
  }

  function loadH2H() {
    const h = loadJson(H2H_KEY, {});
    const rivals = Array.isArray(h.rivals) && h.rivals.length === 8
      ? h.rivals
      : Array.from({ length: 8 }, () => ({ w: 0, l: 0, gf: 0, ga: 0 }));
    return {
      curStreak: Number(h.curStreak) || 0,
      bestStreak: Number(h.bestStreak) || 0,
      rivals
    };
  }

  function saveH2H() {
    saveJson(H2H_KEY, h2hData);
  }

  function loadPadPrefs() {
    const p = loadJson(PAD_KEY, {});
    return { layout: p.layout === 'swap' ? 'swap' : 'standard' };
  }

  function savePadPrefs() {
    saveJson(PAD_KEY, padPrefs);
  }

  // --- HUD Polish: Event Ticker & Shot-Tier Pill ---

  function ensureHudElements() {
    const stage = document.querySelector('.stage');
    if (stage && !tickerEl) {
      tickerEl = document.createElement('div');
      tickerEl.id = 'v4Ticker';
      tickerEl.setAttribute('aria-live', 'polite');
      stage.appendChild(tickerEl);
    }
    const primarySlot = document.querySelector('.primary-slot');
    if (primarySlot && !tierPillEl) {
      tierPillEl = document.createElement('div');
      tierPillEl.id = 'v4TierPill';
      primarySlot.appendChild(tierPillEl);
    }
  }

  function showTicker(text, tone = '') {
    ensureHudElements();
    if (!tickerEl) return;
    let display = text;
    if (global.SlapshotV42?.getStats?.()?.prefs?.tickerMode === 'minimal') {
      if (tone === 'goal' && String(text).startsWith('GOAL')) display = 'GOAL';
      else if (tone === 'save' && text === 'BIG SAVE!') display = 'SAVE';
      else if (tone === 'hit' && text === 'BODY CHECK!') display = 'HIT';
      else if (tone === 'post') display = 'POST';
    }
    tickerEl.textContent = display;
    tickerEl.className = 'show' + (tone ? ' tone-' + tone : '');
    clearTimeout(tickerEl._t);
    tickerEl._t = setTimeout(() => { tickerEl.classList.remove('show'); }, 1850);
  }

  function applyVenueAccent() {
    try {
      if (global.League && typeof global.League.venue === 'function') {
        const vid = global.League.venue();
        const accent = VENUE_ACCENTS[vid % VENUE_ACCENTS.length] || '#52ead3';
        document.documentElement.style.setProperty('--v4-venue-accent', accent);
      }
    } catch (_e) {}
  }

  function isCurrentRivalry() {
    try {
      if (!global.League) return false;
      const c0 = global.League.clubs.indexOf(global.League.club(0));
      const c1 = global.League.clubs.indexOf(global.League.club(1));
      return RIVAL_PAIRS.has(c0 + '-' + c1);
    } catch (_e) { return false; }
  }

  function enhancePreMatchRibbon() {
    try {
      const rib = document.getElementById('matchRibbon');
      if (!rib || !global.League) return;
      if (classicPlaying && !rib.textContent.includes('Pond Classic')) {
        const stageLabel = classicData.bracket?.stage === 1 ? 'Pond Classic · Final' : 'Pond Classic · Semi-final';
        const firstDiv = rib.querySelector('div');
        if (firstDiv) firstDiv.textContent = stageLabel + ' · ' + (global.League.places[global.League.venue()] || '');
      }
      if (isCurrentRivalry() && !rib.textContent.includes('Rivalry')) {
        const firstDiv = rib.querySelector('div');
        if (firstDiv) firstDiv.textContent = '★ Rivalry Night · ' + firstDiv.textContent;
      }
    } catch (_e) {}
  }

  // --- Match Stakes & Venue-Distinct Goal Horn ---

  function getMatchStakes() {
    const label = typeof global.getFixtureLabel === 'function' ? global.getFixtureLabel() : '';
    const ot = typeof global.isOvertime === 'function' ? global.isOvertime() : false;
    const isFinal = /(?:^|·\s*)final$/i.test(label) || (classicPlaying && classicData.bracket?.stage === 1);
    return { overtime: ot, isFinal, isRivalry: isCurrentRivalry() };
  }

  function patchAudioHorn() {
    const a = global.PocketPuckAudio;
    if (!a || typeof a.cue !== 'function' || a._v4Patched) return;
    const origCue = a.cue.bind(a);
    a._v4Patched = true;
    a.cue = function v4Cue(kind) {
      if (kind === 'horn') {
        const vol = typeof a.getVolume === 'function' ? a.getVolume() : 0.75;
        if (vol > 0.01 && global.League) {
          showTicker('GOAL HORN · ' + (global.League.places[global.League.venue()] || 'POND'), 'goal');
        }
      }
      return origCue(kind);
    };
  }

  // --- Match Highlight Reel ---

  function captureGoalHighlight(teamSide, label, clockText, scorerName, framesCopy, hit, touches=[]) {
    if (!framesCopy || framesCopy.length < 2) return;
    // Symmetric time-weighted camera path. Seeking and slow motion use the same framing.
    const camera=framesCopy.map(f=>{
      let x=0,y=0,total=0;
      for(const q of framesCopy){
        const w=Math.max(0,1-Math.abs(q.t-f.t)/.19);
        x+=q.puck.x*w;y+=q.puck.y*w;total+=w;
      }
      return {x:x/total,y:y/total};
    });
    matchHighlights.push({
      hit,touches,camera,
      team: teamSide,
      label: label || (scorerName + ' · ' + clockText),
      clock: clockText,
      frames: framesCopy
    });
    if (matchHighlights.length > 10) matchHighlights.shift();
  }

  function startHighlightPlayback(index, keepSpeed = null) {
    const hl = matchHighlights[index];
    if (!hl || !hl.frames || !hl.frames.length) return;
    const prevSpeed = (hlPlayback && typeof hlPlayback.speed === 'number') ? hlPlayback.speed : 0.5;
    const speed = keepSpeed !== null ? keepSpeed : prevSpeed;
    const t0 = typeof hl.frames[0].t === 'number' ? hl.frames[0].t : 0;
    const tEnd = typeof hl.frames[hl.frames.length - 1].t === 'number' ? hl.frames[hl.frames.length - 1].t : t0 + 2.0;
    hlPlayback = {
      index,
      frames: hl.frames,clip:hl,
      t0,
      tEnd,
      span: Math.max(0, tEnd - t0),
      elapsed: 0,
      lastNow: performance.now(),
      speed,
      paused: false,
      label: hl.label
    };
    const fin = document.getElementById('finishedOverlay');
    if (fin) fin.classList.add('hidden');
    showTicker(`HIGHLIGHT · ${hl.label}`, 'goal');
    document.body.classList.add('watchingHighlight');
    const trace=document.getElementById('traceBtn');
    if(trace)trace.hidden=false;
    global.SlapshotV43?.onHighlightOpen?.(index, matchHighlights.length, hlPlayback);
  }

  function stopHighlightPlayback() {
    if (!hlPlayback) return;
    hlPlayback = null;
    document.body.classList.remove('watchingHighlight');
    const trace=document.getElementById('traceBtn');
    if(trace)trace.hidden=true;
    global.SlapshotV43?.onHighlightClose?.();
    const fin = document.getElementById('finishedOverlay');
    if (fin) fin.classList.remove('hidden');
  }

  function injectHighlightsTab() {
    const tabs = document.getElementById('reportTabs');
    const goalHist = document.getElementById('goalHistory');
    if (!tabs || !goalHist || tabs.querySelector('[data-report="highlights"]')) return;

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.dataset.report = 'highlights';
    btn.textContent = 'Highlights';
    tabs.appendChild(btn);

    const pane = document.createElement('div');
    pane.id = 'v4Highlights';
    pane.hidden = true;
    goalHist.parentElement.insertBefore(pane, goalHist.nextSibling);

    btn.addEventListener('click', () => {
      tabs.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', String(b === btn)));
      ['matchSummary', 'goalHistory', 'skaterReport', 'honoursPane', 'goalieStatsBox', 'passStatsBox'].forEach(id => {
        const node = document.getElementById(id);
        if (node) node.hidden = true;
      });
      pane.hidden = false;
      renderHighlightsList(pane);
    });

    tabs.querySelectorAll('button:not([data-report="highlights"])').forEach(other => {
      other.addEventListener('click', () => { pane.hidden = true; });
    });
  }

  function renderHighlightsList(pane) {
    if (!matchHighlights.length) {
      pane.innerHTML = '<div class="v4-hl-row"><span>No goal highlights recorded this match.</span></div>';
      return;
    }
    pane.innerHTML = matchHighlights.map((hl, i) =>
      `<div class="v4-hl-row"><span>${hl.label}</span><button type="button" data-hl="${i}">Replay</button></div>`
    ).join('');
    pane.querySelectorAll('button[data-hl]').forEach(b => {
      b.onclick = () => startHighlightPlayback(Number(b.dataset.hl));
    });
  }

  // --- Backup Export / Import & Controller Calibration inside Settings ---

  function injectBackupUi() {
    const actions = document.querySelector('#settingsOverlay .settings-actions');
    if (!actions || document.getElementById('v4BackupBar')) return;
    const bar = document.createElement('div');
    bar.id = 'v4BackupBar';
    bar.className = 'v4-backup-bar';
    bar.innerHTML = `
      <small>${global.SlapshotBackup?.hasNativeStorage ? 'Android save mirror active' : 'Browser local saves'}</small>
      <div class="v4-backup-btns">
        <button type="button" class="primary" id="v4ExportBtn">Export Backup</button>
        <button type="button" id="v4ImportBtn">Import Backup</button>
      </div>
    `;
    actions.parentElement.insertBefore(bar, actions);
    bar.querySelector('#v4ExportBtn').onclick = () => global.SlapshotBackup?.exportBackup();
    bar.querySelector('#v4ImportBtn').onclick = () => global.SlapshotBackup?.importBackup();
  }

  function injectControllerUi() {
    const backupBar = document.getElementById('v4BackupBar');
    if (!backupBar || document.getElementById('v4PadPanel')) return;
    const panel = document.createElement('div');
    panel.id = 'v4PadPanel';
    panel.className = 'v4-pad-panel';
    panel.innerHTML = `
      <div class="v4-pad-head">
        <span>Controller <span class="v4-pad-chip" id="v4PadStatus">Standby</span></span>
        <button type="button" class="setting-btn" id="v4PadSwapBtn">${padPrefs.layout === 'swap' ? 'Swap A/X' : 'Standard'}</button>
      </div>
      <small style="color:#b7d7dc;font-size:11px;">Shares your Dead Zone &amp; Sensitivity sliders above. Press any controller button to test.</small>
      <div class="v4-pad-test">
        <div class="v4-pad-stick"><div class="v4-pad-dot" id="v4PadDot"></div></div>
        <div class="v4-pad-pills">
          <span class="v4-pad-pill" data-btn="shoot">SHOOT</span>
          <span class="v4-pad-pill" data-btn="pass">PASS</span>
          <span class="v4-pad-pill" data-btn="sprint">SPRINT</span>
          <span class="v4-pad-pill" data-btn="switch">SWITCH</span>
        </div>
      </div>
    `;
    backupBar.parentElement.insertBefore(panel, backupBar);
    const swapBtn = panel.querySelector('#v4PadSwapBtn');
    swapBtn.onclick = () => {
      padPrefs.layout = padPrefs.layout === 'swap' ? 'standard' : 'swap';
      savePadPrefs();
      swapBtn.textContent = padPrefs.layout === 'swap' ? 'Swap A/X' : 'Standard';
      global.SlapshotBackup?.toast('Controller layout: ' + swapBtn.textContent);
    };
  }

  function updatePadTestUi() {
    const status = document.getElementById('v4PadStatus');
    if (status) status.textContent = padLive.connected ? 'Active' : 'Standby';
    const dot = document.getElementById('v4PadDot');
    if (dot) dot.style.transform = `translate(${(padLive.x * 14).toFixed(1)}px, ${(padLive.y * 14).toFixed(1)}px)`;
    document.querySelectorAll('#v4PadPanel .v4-pad-pill').forEach(pill => {
      pill.classList.toggle('on', !!padLive.buttons[pill.dataset.btn]);
    });
  }

  // --- Pond Classic (4-Team Single-Night Knockout) ---

  function injectModeButtons() {
    // Extra modes live inside the clean 'More Modes' hub (managed by v42.js) so the Main Menu never scrolls.
  }

  function syncClassicButton() {
    const btn = document.getElementById('v4ClassicBtn');
    if (btn) btn.textContent = classicData.bracket && !classicData.bracket.done ? 'Resume Classic' : 'Pond Classic';
  }

  function ensureClassicModal() {
    let modal = document.getElementById('v4ClassicModal');
    if (modal) return modal;
    modal = document.createElement('div');
    modal.id = 'v4ClassicModal';
    modal.className = 'overlay hidden';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.innerHTML = `
      <div class="modal">
        <header><h2>Pond Classic</h2><button type="button" id="v4ClClose">Back</button></header>
        <div id="v4ClBody"></div>
        <footer style="display:flex;justify-content:space-between;gap:8px;margin-top:10px;align-items:center;">
          <button type="button" class="menu-btn" id="v4ClReset" style="padding:8px 12px;font-size:12px;">New Classic</button>
          <span id="v4ClInfo" style="font-size:11px;color:#b7d7dc;"></span>
          <button type="button" class="menu-btn primary-action" id="v4ClAction" style="padding:8px 14px;font-size:12px;">Start</button>
        </footer>
      </div>
    `;
    document.querySelector('.stage')?.appendChild(modal);
    modal.querySelector('#v4ClClose').onclick = () => modal.classList.add('hidden');
    modal.querySelector('#v4ClReset').onclick = () => {
      classicData.bracket = null;
      saveClassic();
      syncClassicButton();
      renderClassicBody();
    };
    return modal;
  }

  let classicPick = 0;
  function renderClassicBody() {
    const body = document.getElementById('v4ClBody');
    const info = document.getElementById('v4ClInfo');
    const action = document.getElementById('v4ClAction');
    const reset = document.getElementById('v4ClReset');
    if (!body || !global.League) return;

    const b = classicData.bracket;
    if (!b) {
      reset.hidden = true;
      info.textContent = `Titles: ${classicData.titles} · 4-team knockout`;
      body.innerHTML = `<p style="font-size:12px;color:#cde4e8;margin:2px 0 8px;">Win a Semi-Final and Final in one night to claim the Pond Classic crown.</p><div class="v4-classic-grid">` +
        global.League.clubs.map((c, i) =>
          `<button type="button" class="v4-classic-club" data-cl="${i}" aria-pressed="${i === classicPick}">${global.League.badge(c)}<span>${c.name}</span></button>`
        ).join('') + `</div>`;
      body.querySelectorAll('button[data-cl]').forEach(btn => {
        btn.onclick = () => {
          classicPick = Number(btn.dataset.cl);
          renderClassicBody();
        };
      });
      action.textContent = 'Draw 4 Teams';
      action.onclick = () => {
        const pool = global.League.clubs.map((_, i) => i).filter(i => i !== classicPick);
        for (let i = pool.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          [pool[i], pool[j]] = [pool[j], pool[i]];
        }
        const level = Number(document.getElementById('settingsDifficulty')?.value || 1);
        classicData.bracket = {
          myTeam: classicPick,
          level,
          venue: classicPick,
          stage: 0,
          done: false,
          champion: null,
          semis: [
            { teams: [classicPick, pool[0]], score: null },
            { teams: [pool[1], pool[2]], score: null }
          ],
          final: { teams: [null, null], score: null }
        };
        saveClassic();
        syncClassicButton();
        renderClassicBody();
      };
      return;
    }

    reset.hidden = false;
    const clubName = id => id === null || id === undefined ? 'TBD' : global.League.clubs[id].name;
    const tieHtml = (m, mine) => {
      const s0 = m.score ? m.score[0] : '';
      const s1 = m.score ? m.score[1] : '';
      const w0 = m.score && m.score[0] > m.score[1];
      const w1 = m.score && m.score[1] > m.score[0];
      return `<div class="v4-classic-tie ${mine ? 'mine' : ''}">
        <div class="${w0 ? 'win' : ''}"><span>${clubName(m.teams[0])}</span><b>${s0}</b></div>
        <div class="${w1 ? 'win' : ''}"><span>${clubName(m.teams[1])}</span><b>${s1}</b></div>
      </div>`;
    };
    body.innerHTML = `<div class="v4-classic-bracket">
      <div class="v4-classic-col"><strong>Semi-finals</strong>${tieHtml(b.semis[0], true)}${tieHtml(b.semis[1], false)}</div>
      <div class="v4-classic-col"><strong>Final</strong>${tieHtml(b.final, b.stage === 1 || b.done)}</div>
    </div>`;

    if (b.done) {
      const won = b.champion === b.myTeam;
      info.textContent = won ? `Champions! · Titles: ${classicData.titles}` : `Winner: ${clubName(b.champion)}`;
      action.textContent = 'Play Again';
      action.onclick = () => {
        classicData.bracket = null;
        saveClassic();
        syncClassicButton();
        renderClassicBody();
      };
    } else {
      const match = b.stage === 0 ? b.semis[0] : b.final;
      const opp = match.teams[0] === b.myTeam ? match.teams[1] : match.teams[0];
      info.textContent = `${b.stage === 0 ? 'Semi-final' : 'Final'} v ${clubName(opp)}`;
      action.textContent = b.stage === 0 ? 'Play Semi-final' : 'Play Final';
      action.onclick = () => {
        const m = ensureClassicModal();
        m.classList.add('hidden');
        classicPlaying = true;
        const venue = b.stage === 1 ? 3 : b.myTeam;
        if (typeof global.launchExternalFixture === 'function') {
          global.launchExternalFixture(b.myTeam, opp, venue, b.level);
        }
      };
    }
  }

  function openClassicModal() {
    classicPick = global.League ? global.League.clubs.indexOf(global.League.club(0)) : 0;
    const m = ensureClassicModal();
    renderClassicBody();
    m.classList.remove('hidden');
  }

  function completeClassicMatch(score) {
    if (!classicPlaying || !classicData.bracket || classicData.bracket.done) return false;
    classicPlaying = false;
    lastClassicFinished = true;
    const b = classicData.bracket;
    const s0 = score[0], s1 = score[1];
    const adj = s0 === s1 ? [s0 + 1, s1] : [s0, s1];
    const won = adj[0] > adj[1];
    let titleWon = false;

    if (b.stage === 0) {
      b.semis[0].score = adj.slice();
      // Simulate other semi-final
      const o = b.semis[1];
      let a = Math.floor(Math.random() * 5), c = Math.floor(Math.random() * 5);
      if (a === c) a++;
      o.score = [a, c];
      const w1 = a > c ? o.teams[0] : o.teams[1];
      b.final.teams = [won ? b.myTeam : b.semis[0].teams[1], w1];
      if (won) {
        b.stage = 1;
        showTicker('THROUGH TO CLASSIC FINAL!', 'goal');
      } else {
        b.done = true;
        b.champion = w1;
        classicData.played++;
        showTicker('CLASSIC SEMI-FINAL EXIT', 'hit');
      }
    } else {
      b.final.score = adj.slice();
      b.done = true;
      classicData.played++;
      if (won) {
        b.champion = b.myTeam;
        classicData.titles++;
        titleWon = true;
        showTicker('POND CLASSIC CHAMPIONS!', 'goal');
      } else {
        b.champion = b.final.teams[1];
        showTicker('CLASSIC RUNNERS-UP', 'save');
      }
    }
    saveClassic();
    syncClassicButton();
    return titleWon;
  }

  // --- Shootout Duel (Mode) ---

  function ensureShootoutModal() {
    let modal = document.getElementById('v4ShootoutModal');
    if (modal) return modal;
    modal = document.createElement('div');
    modal.id = 'v4ShootoutModal';
    modal.className = 'overlay hidden';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.innerHTML = `
      <div class="modal">
        <header><h2>Shootout Duel</h2><button type="button" id="v4SoClose">Back</button></header>
        <p style="font-size:12px;color:#cde4e8;margin:4px 0 8px;">Best-of-5 sudden-death breakaways against the keeper on any rink.</p>
        <div class="v4-so-dots" id="v4SoDots"></div>
        <div class="v4-so-stats" id="v4SoStats"></div>
        <div class="menu-grid">
          <button type="button" class="menu-btn primary-action" id="v4SoStart">Start Shootout</button>
        </div>
      </div>
    `;
    document.querySelector('.stage')?.appendChild(modal);
    modal.querySelector('#v4SoClose').onclick = () => modal.classList.add('hidden');
    modal.querySelector('#v4SoStart').onclick = launchShootoutBreakaway;
    return modal;
  }

  function openShootoutModal() {
    const m = ensureShootoutModal();
    refreshShootoutModal();
    m.classList.remove('hidden');
  }

  function refreshShootoutModal() {
    const stats = lastShootoutSnap;
    const statsEl = document.getElementById('v4SoStats');
    if (statsEl) {
      statsEl.innerHTML = `
        <div><strong>${stats.wins}</strong>Duels Won</div>
        <div><strong>${stats.goals}</strong>Goals</div>
        <div><strong>${stats.bestStreak}</strong>Best Streak</div>
      `;
    }
    const dotsEl = document.getElementById('v4SoDots');
    if (dotsEl) {
      const results = shootoutSession ? shootoutSession.results : [null, null, null, null, null];
      dotsEl.innerHTML = results.map(r =>
        `<span class="v4-so-dot ${r === true ? 'goal' : r === false ? 'miss' : ''}"></span>`
      ).join('');
    }
  }

  function launchShootoutBreakaway() {
    const m = document.getElementById('v4ShootoutModal');
    if (m) m.classList.add('hidden');
    const schoolBtn = document.getElementById('schoolBtn');
    if (schoolBtn) schoolBtn.click();
    setTimeout(() => {
      const drills = document.querySelectorAll('#drills button');
      if (drills[1]) {
        shootoutSession = { results: [null, null, null, null, null], active: true };
        drills[1].click();
        showTicker('SHOOTOUT DUEL · 5 SHOTS', 'goal');
      }
    }, 60);
  }

  // --- Multi-Season Dynasty, Career H2H/Streaks & Trophy Cabinet ---

  function injectDynastyUi() {
    const seasonBody = document.getElementById('seasonBody');
    if (!seasonBody) return;
    const observer = new MutationObserver(() => {
      const titleEl = document.getElementById('seasonTitle');
      const titleTxt = titleEl ? titleEl.textContent || '' : '';

      // Career view: Rival Head-to-Head, Win Streaks, and Backup strip
      if (/career/i.test(titleTxt)) {
        if (!seasonBody.querySelector('#v4H2HCard') && global.League) {
          const card = document.createElement('div');
          card.id = 'v4H2HCard';
          card.className = 'v4-h2h-card';
          const rows = global.League.clubs.map((c, i) => {
            const r = h2hData.rivals[i] || { w: 0, l: 0, gf: 0, ga: 0 };
            return `<div class="v4-h2h-row"><span>${c.name}</span><b>${r.w}–${r.l}</b></div>`;
          }).join('');
          card.innerHTML = `<h4><span>Head-to-Head Rivals</span><span>Streak ${h2hData.curStreak} · Best ${h2hData.bestStreak}</span></h4><div class="v4-h2h-grid">${rows}</div>`;
          seasonBody.appendChild(card);
        }
        if (!seasonBody.querySelector('#v4CareerBackup')) {
          const bar = document.createElement('div');
          bar.id = 'v4CareerBackup';
          bar.className = 'v4-backup-bar';
          bar.innerHTML = `<small>${global.SlapshotBackup?.hasNativeStorage ? 'Android save mirror active' : 'Local saves'}</small><div class="v4-backup-btns"><button type="button" class="primary" id="v4CareerExport">Export Backup</button><button type="button" id="v4CareerImport">Import</button></div>`;
          seasonBody.appendChild(bar);
          bar.querySelector('#v4CareerExport').onclick = () => global.SlapshotBackup?.exportBackup();
          bar.querySelector('#v4CareerImport').onclick = () => global.SlapshotBackup?.importBackup();
        }
      }

      // Trophy Cabinet: append Pond Classic & Shootout shelves
      if (/trophy cabinet/i.test(titleTxt) && !seasonBody.querySelector('#v4ExtraPrizes')) {
        const extra = document.createElement('div');
        extra.id = 'v4ExtraPrizes';
        extra.className = 'shelf';
        extra.style.marginTop = '8px';
        extra.innerHTML = `
          <div class="prize ${classicData.titles > 0 ? 'won' : ''}" style="--ribbon:#52ead3"><b>Pond Classic</b><span>${classicData.titles > 0 ? '× ' + classicData.titles : 'Still to win'}</span></div>
          <div class="prize ${lastShootoutSnap.wins >= 3 ? 'won' : ''}"><b>Shootout Ace</b><span>${lastShootoutSnap.wins} / 3 wins</span></div>
        `;
        seasonBody.appendChild(extra);
      }

      // Frozen League Awards: Dynasty Timeline archive
      const awardsBtn = document.getElementById('seasonAwards');
      if (!awardsBtn || awardsBtn.getAttribute('aria-pressed') !== 'true') return;
      if (seasonBody.querySelector('.v4-dynasty')) return;
      const dynasty = loadDynasty();
      const box = document.createElement('div');
      box.className = 'v4-dynasty';
      const rows = dynasty.length
        ? dynasty.slice().reverse().map(e =>
            `<div class="v4-dynasty-row"><span>Season ${e.season} · ${e.champion}</span><span>You: #${e.pos} (${e.pts} pts)</span></div>`
          ).join('')
        : '<div class="v4-dynasty-row"><span>Complete a league season to start your Dynasty history.</span></div>';
      box.innerHTML = `<h4>Dynasty Timeline</h4><div class="v4-dynasty-list">${rows}</div><div style="margin-top:8px;display:flex;justify-content:flex-end;"><button type="button" id="v4ArchiveSeasonBtn" class="menu-btn" style="padding:6px 12px;font-size:11px;">Save to Dynasty</button></div>`;
      seasonBody.appendChild(box);
      const archBtn = box.querySelector('#v4ArchiveSeasonBtn');
      archBtn.onclick = () => {
        try {
          const table = global.Season?.standings?.() || [];
          const raw = JSON.parse(global.localStorage.getItem('pocketpuck.seasonCareer.v1') || '{}');
          const myId = raw.season?.team ?? 0;
          const myIdx = table.findIndex(r => r.id === myId);
          if (!table.length) {
            global.SlapshotBackup?.toast('No completed standings to archive yet.', true);
            return;
          }
          const list = loadDynasty();
          const champ = global.League?.clubs?.[table[0].id]?.name || 'Unknown';
          list.push({
            season: list.length + 1,
            champion: champ,
            pos: myIdx >= 0 ? myIdx + 1 : 8,
            pts: myIdx >= 0 ? table[myIdx].pts : 0,
            archivedAt: new Date().toISOString().slice(0, 10)
          });
          saveDynasty(list);
          archBtn.disabled = true;
          archBtn.textContent = 'Archived ✓';
          global.Locker?.update?.(null, false);
          global.SlapshotBackup?.toast('Season archived to Dynasty Timeline!');
        } catch (_e) {}
      };
    });
    observer.observe(seasonBody, { childList: true });
  }

  // --- Hardware Bluetooth Gamepad Input Router (shares Settings Dead Zone & Sensitivity) ---

  function markGamepadActive() {
    padLive.connected = true;
    document.body.classList.add('v4-gamepad-active');
    clearTimeout(padActiveTimer);
    padActiveTimer = setTimeout(() => {
      document.body.classList.remove('v4-gamepad-active');
      padLive.connected = false;
      updatePadTestUi();
    }, 6000);
  }

  function applyStickCurve(rawVal) {
    const dz = Math.max(0, Math.min(0.20, global.controlPrefs?.joyDeadZone ?? 0.08));
    const sens = Math.max(0.5, Math.min(1.5, global.controlPrefs?.joySensitivity ?? 1.0));
    const mag = Math.abs(rawVal);
    if (mag <= dz) return 0;
    const norm = Math.min(1, (mag - dz) / Math.max(0.1, 1 - dz));
    const curved = Math.pow(norm, 1 / sens);
    return rawVal < 0 ? -curved : curved;
  }

  function remapButton(name) {
    if (padPrefs.layout === 'swap') {
      if (name === 'shoot') return 'pass';
      if (name === 'pass') return 'shoot';
    }
    return name;
  }

  global.SlapshotGamepad = {
    axis(x, y, r2) {
      markGamepadActive();
      const cx = applyStickCurve(x);
      const cy = applyStickCurve(y);
      padLive.x = cx;
      padLive.y = cy;
      if (typeof global.joy === 'object' && global.joy) {
        global.joy.x = cx;
        global.joy.y = cy;
      }
      const sprintBtn = document.getElementById('actionSprint');
      if (sprintBtn) {
        if (r2 > 0.35 && !sprintBtn._padHeld) {
          sprintBtn._padHeld = true;
          padLive.buttons.sprint = true;
          sprintBtn.dispatchEvent(new Event('pointerdown', { bubbles: true }));
        } else if (r2 <= 0.25 && sprintBtn._padHeld) {
          sprintBtn._padHeld = false;
          padLive.buttons.sprint = false;
          sprintBtn.dispatchEvent(new Event('pointerup', { bubbles: true }));
        }
      }
      updatePadTestUi();
    },
    button(rawName, pressed) {
      markGamepadActive();
      const name = remapButton(rawName);
      padLive.buttons[name] = !!pressed;
      updatePadTestUi();
      if (name === 'pause' && pressed) {
        document.getElementById('pauseBtn')?.click();
        return;
      }
      if (name === 'back' && pressed) {
        if (typeof global.handleAndroidBack === 'function') global.handleAndroidBack();
        return;
      }
      if (name === 'shoot') {
        if (pressed) {
          if (typeof global.beginPrimaryAction === 'function') global.beginPrimaryAction('gamepad', 99);
          else document.getElementById('actionPrimary')?.dispatchEvent(new Event('pointerdown', { bubbles: true }));
        } else {
          if (typeof global.releasePrimaryAction === 'function') global.releasePrimaryAction('gamepad', 99);
          else document.getElementById('actionPrimary')?.dispatchEvent(new Event('pointerup', { bubbles: true }));
        }
      } else if (name === 'pass') {
        if (pressed) {
          if (typeof global.beginSecondaryAction === 'function') global.beginSecondaryAction('gamepad', 99);
          else document.getElementById('actionSecondary')?.dispatchEvent(new Event('pointerdown', { bubbles: true }));
        } else {
          if (typeof global.releaseSecondaryAction === 'function') global.releaseSecondaryAction('gamepad', 99);
          else document.getElementById('actionSecondary')?.dispatchEvent(new Event('pointerup', { bubbles: true }));
        }
      } else if (name === 'sprint') {
        const el = document.getElementById('actionSprint');
        el?.dispatchEvent(new Event(pressed ? 'pointerdown' : 'pointerup', { bubbles: true }));
      } else if (name === 'switch' && pressed) {
        if (typeof global.switchToBestCandidate === 'function') global.switchToBestCandidate();
        else document.getElementById('actionSecondary')?.dispatchEvent(new Event('pointerdown', { bubbles: true }));
      }
    }
  };

  // --- Charge Tier Pill Sync ---

  let lastChargePillShow = false;
  function syncChargePill(isLiveNow = true) {
    if (!isLiveNow) {
      if (lastChargePillShow && tierPillEl) {
        tierPillEl.className = '';
        lastChargePillShow = false;
      }
      return;
    }
    ensureHudElements();
    if (!tierPillEl) return;
    try {
      const ch = global.charge;
      if (ch && ch.active && ch.mode === 'shoot') {
        const maxD = (global.CFG?.charge?.maxDurationSec) || 0.85;
        const r = Math.max(0, Math.min(1, ch.time / maxD));
        const tier = r >= 0.78 ? 3 : r >= 0.50 ? 2 : r >= 0.22 ? 1 : 0;
        const cls = 'show t' + tier;
        const txt = TIER_NAMES[tier];
        if (tierPillEl.textContent !== txt) tierPillEl.textContent = txt;
        if (tierPillEl.className !== cls) tierPillEl.className = cls;
        lastChargePillShow = true;
      } else if (lastChargePillShow) {
        tierPillEl.className = '';
        lastChargePillShow = false;
      }
    } catch (_e) {}
  }

  // --- Public Hooks invoked cleanly from game.js / locker.js / audio.js ---

  global.SlapshotV4 = {
    syncChargePill,
    getExtraStats() {
      return {
        classicTitles: classicData.titles,
        shootoutWins: lastShootoutSnap.wins,
        dynastySeasons: loadDynasty().length,
        bestStreak: h2hData.bestStreak
      };
    },
    getMatchStakes,
    rivalFor(id){for(let i=0;i<8;i++)if(RIVAL_PAIRS.has(id+'-'+i))return i;return (id+1)%8},
    onMatchStart() {
      matchHighlights = [];
      hlPlayback = null;
      applyVenueAccent();
      enhancePreMatchRibbon();
    },
    onMatchFinish(score, _overtime, _club0Id, club1Id) {
      if (score && Array.isArray(score)) {
        const won = score[0] > score[1];
        const lost = score[0] < score[1];
        if (won) {
          h2hData.curStreak++;
          if (h2hData.curStreak > h2hData.bestStreak) h2hData.bestStreak = h2hData.curStreak;
        } else if (lost) {
          h2hData.curStreak = 0;
        }
        if (club1Id >= 0 && club1Id < 8 && h2hData.rivals[club1Id]) {
          const r = h2hData.rivals[club1Id];
          if (won) r.w++;
          else if (lost) r.l++;
          r.gf += score[0];
          r.ga += score[1];
        }
        saveH2H();
        if (classicPlaying) {
          completeClassicMatch(score);
        }
        global.Locker?.update?.(null, false);
      }
    },
    onGoal(teamSide, label, clockText, scorerName, tapeSlice, hit, touches) {
      captureGoalHighlight(teamSide, label, clockText, scorerName, tapeSlice, hit, touches);
      showTicker('GOAL · ' + (scorerName || ''), 'goal');
    },
    onSave() {
      showTicker('BIG SAVE!', 'save');
    },
    onHit() {
      showTicker('BODY CHECK!', 'hit');
    },
    onPostHit() {
      showTicker('CLANG! POST', 'post');
    },
    onResultsOpen() {
      injectHighlightsTab();
      if (lastClassicFinished) {
        lastClassicFinished = false;
        const btn = document.getElementById('finishPlayAgainBtn');
        if (btn) {
          btn.textContent = 'Classic bracket';
          const orig = btn.onclick;
          btn.onclick = () => {
            btn.onclick = orig;
            btn.textContent = 'Play Again';
            global.League?.restoreMatch?.();
            document.getElementById('finishMainMenuBtn')?.click();
            setTimeout(openClassicModal, 40);
          };
        }
      }
    },
    bufferAction(action) {
      inputBuffer = { action, expiresAt: performance.now() + 180 };
    },
    consumeBufferedAction() {
      if (inputBuffer.action && performance.now() <= inputBuffer.expiresAt) {
        const a = inputBuffer.action;
        inputBuffer.action = null;
        return a;
      }
      return null;
    },
    isHighlightPlaying() {
      return !!hlPlayback;
    },
    stopHighlightPlayback,
    setHighlightSpeed(s) {
      if (!hlPlayback) return;
      const allowed = [0.25, 0.5, 1];
      hlPlayback.speed = allowed.includes(s) ? s : 0.5;
      hlPlayback.lastNow = performance.now();
      global.PocketPuckAudio?.cue?.('click');
    },
    toggleHighlightPause() {
      if (!hlPlayback) return false;
      hlPlayback.paused = !hlPlayback.paused;
      hlPlayback.lastNow = performance.now();
      global.PocketPuckAudio?.cue?.('click');
      return hlPlayback.paused;
    },
    jumpHighlight(delta) {
      if (!hlPlayback || matchHighlights.length < 2) return;
      const next = (hlPlayback.index + delta + matchHighlights.length) % matchHighlights.length;
      global.PocketPuckAudio?.cue?.('click');
      startHighlightPlayback(next, hlPlayback.speed);
    },
    getHighlightState() {
      return hlPlayback ? { index: hlPlayback.index, count: matchHighlights.length, speed: hlPlayback.speed, paused: hlPlayback.paused, label: hlPlayback.label } : null;
    },
    seekHighlight(fraction){
      if(!hlPlayback)return;
      hlPlayback.elapsed=(hlPlayback.span+.55)*Math.max(0,Math.min(1,fraction));
      hlPlayback.lastNow=performance.now();
    },
    getHighlightFrame(now=performance.now()){
      const h=hlPlayback;
      if(!h)return null;
      const dt=Math.min(.08,Math.max(0,(now-h.lastNow)/1000));
      h.lastNow=now;
      const duration=h.span+.55;
      if(!h.paused)h.elapsed=(h.elapsed+dt*h.speed)%duration;
      const seek=document.getElementById('v43Seek');
      if(seek && !seek.matches(':active'))seek.value=Math.round(1000*h.elapsed/duration);
      const at=h.t0+Math.min(h.span,h.elapsed);
      const frame=global.sampleGoalReplay(h.frames,at,h.elapsed-h.span,h.clip.hit,h.clip.touches);
      let i=0;
      while(i+1<h.frames.length && h.frames[i+1].t<=at)i++;
      const j=Math.min(i+1,h.frames.length-1),u=(at-h.frames[i].t)/(h.frames[j].t-h.frames[i].t||1);
      const a=h.clip.camera[i],b=h.clip.camera[j];
      frame.focus={x:a.x+(b.x-a.x)*u,y:a.y+(b.y-a.y)*u};
      frame.clock=h.t0+h.elapsed;
      return frame;
    },
    openClassic: openClassicModal,
    openShootout: openShootoutModal,
    isClassicActive() {
      return !!(classicData.bracket && !classicData.bracket.done);
    },
    recordShootoutResult(won, goals, streak) {
      const s = loadShootout();
      s.played++;
      if (won) s.wins++;
      s.goals += goals;
      s.bestStreak = Math.max(s.bestStreak, streak);
      saveShootout(s);
      global.Locker?.update?.(null, false);
    },
    onDrillComplete(drillId, hits, history) {
      if (drillId === 1 && shootoutSession && shootoutSession.active) {
        shootoutSession.active = false;
        shootoutSession.results = Array.isArray(history) ? history.slice(0, 5) : [null, null, null, null, null];
        let bestRun = 0, cur = 0;
        for (const h of shootoutSession.results) {
          if (h) { cur++; if (cur > bestRun) bestRun = cur; } else cur = 0;
        }
        const won = hits >= 3;
        this.recordShootoutResult(won, hits, bestRun);
        showTicker(won ? `SHOOTOUT WIN · ${hits}/5!` : `SHOOTOUT ${hits}/5`, won ? 'goal' : 'save');
      }
    }
  };

  function boot() {
    ensureHudElements();
    injectBackupUi();
    injectControllerUi();
    injectModeButtons();
    injectDynastyUi();
    injectHighlightsTab();
    patchAudioHorn();
    applyVenueAccent();
    global.Locker?.update?.(null, false);

    if (global.SlapshotBackup?.consumeMigrationBanner()) {
      global.SlapshotBackup.toast('Saves synced to durable Android storage.');
    }

    const mo = new MutationObserver(() => {
      if (document.body.classList.contains('state-playing')) {
        applyVenueAccent();
        enhancePreMatchRibbon();
      } else if (document.body.classList.contains('state-match-finished')) {
        injectHighlightsTab();
      } else if (document.body.classList.contains('state-main-menu')) {
        syncClassicButton();
      }
    });
    mo.observe(document.body, { attributes: true, attributeFilter: ['class'] });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})(window);
