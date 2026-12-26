'use strict';

/**
 * Slapshot Pines Next 4.4 Expansion Module.
 * Offline, single-device, preserving fair 3.16.2 competitive physics.
 * Features:
 *  - Club tactical profiles & 3 live match postures (Protect Lead / Balanced / Forecheck)
 *  - 1-tap Fresh Pair swap during live line changes & goalie outlet callouts
 *  - Frozen League stakes tags, League Leaders, Record Book & post-match new record callouts
 *  - Optional match mutators in Quick Match & More Modes ONLY (locked out of League/Cup/Training)
 *  - High-Legibility HUD & Wide Button Spacing comfort controls
 */
(function initSlapshotV44(global) {
  const DATA_KEY = 'slapshot.v44.data';
  const POSTURES = [
    { id: 'protect', label: 'Protect Lead', short: 'PROTECT' },
    { id: 'balanced', label: 'Balanced', short: 'BALANCED' },
    { id: 'forecheck', label: 'Forecheck', short: 'FORECHECK' }
  ];

  const MUTATOR_DEFS = [
    { id: 'heavyChecks', name: 'Heavy Pond', desc: '+35% body check impulse for big hits' },
    { id: 'goldenGoal', name: 'Golden Goal OT', desc: 'Untimed sudden-death overtime' },
    { id: 'turboShift', name: 'Turbo Shift', desc: '28% slower stamina drain on shifts' },
    { id: 'livelyPuck', name: 'Glass & Iron', desc: '+15% shot speed & lively board/post bounces' },
    { id: 'shortClock', name: 'Short Clock', desc: 'Fast 90-second regulation period' }
  ];

  function defaultData() {
    return {
      tactic: 'balanced',
      mutators: {
        heavyChecks: false,
        goldenGoal: false,
        turboShift: false,
        livelyPuck: false,
        shortClock: false
      },
      records: {
        topMph: 0,
        topMphBy: '',
        mostGoalsMatch: 0,
        mostGoalsBy: '',
        mostHitsMatch: 0,
        mostSavesMatch: 0,
        bestWinMargin: 0,
        bestWinLabel: '',
        matchesLogged: 0
      }
    };
  }

  function loadData() {
    const def = defaultData();
    try {
      const raw = localStorage.getItem(DATA_KEY);
      if (!raw) return def;
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        if (['protect', 'balanced', 'forecheck'].includes(parsed.tactic)) def.tactic = parsed.tactic;
        if (parsed.mutators && typeof parsed.mutators === 'object') {
          for (const d of MUTATOR_DEFS) def.mutators[d.id] = !!parsed.mutators[d.id];
        }
        if (parsed.records && typeof parsed.records === 'object') {
          Object.assign(def.records, parsed.records);
        }
      }
    } catch (_e) {}
    return def;
  }

  const data = loadData();
  function persist() {
    try { localStorage.setItem(DATA_KEY, JSON.stringify(data)); } catch (_e) {}
  }

  let matchPeakMph = 0;
  let newRecordsThisMatch = [];
  let lastGoalieCallAt = 0;
  let activeLeaderTab = 'points';

  function clamp(x, a, b) {
    return Math.max(a, Math.min(b, x));
  }

  function isCompetitiveMode() {
    return !!(global.Season?.playing?.() || global.FrozenCup?.playing?.());
  }

  function getActiveMutators() {
    if (isCompetitiveMode()) return null;
    const any = MUTATOR_DEFS.some(d => !!data.mutators[d.id]);
    if (!any) return null;
    return {
      heavyChecks: !!data.mutators.heavyChecks,
      goldenGoal: !!data.mutators.goldenGoal,
      turboShift: !!data.mutators.turboShift,
      livelyPuck: !!data.mutators.livelyPuck,
      shortClock: !!data.mutators.shortClock
    };
  }

  function activeMutatorNames() {
    return MUTATOR_DEFS.filter(d => !!data.mutators[d.id]).map(d => d.name);
  }

  function clearMutators() {
    let changed = false;
    for (const d of MUTATOR_DEFS) {
      if (data.mutators[d.id]) {
        data.mutators[d.id] = false;
        changed = true;
      }
    }
    if (changed) {
      persist();
      syncSetupMutatorBtn();
    }
  }

  // --- Club Tactics + Human Posture Blending ---
  function getClubTactics(clubStyle, teamId) {
    const cfg = global.GAME_CONFIG?.tactics;
    const out = {...cfg.neutral, ...cfg.clubs[clubStyle]};
    if(teamId===0){
      const push=data.tactic==='forecheck'?1:data.tactic==='protect'?-1:0;
      out.posture=data.tactic;
      for(const [key,delta] of Object.entries({attackingWidth:.09,defensiveDiscipline:-.15,
        passingPreference:.06,aggression:.11,reboundPositioning:.12,checkingFrequency:.06})){
        out[key]=clamp(out[key]+push*delta,.15,.95);
      }
    }
    return out;
  }

  function syncTacticUi() {
    document.querySelectorAll('.v44-tactic-opt').forEach(btn => {
      btn.setAttribute('aria-pressed', String(btn.dataset.posture === data.tactic));
    });
    const badge = ensureTacticBadge();
    if (badge) {
      const p = POSTURES.find(x => x.id === data.tactic);
      const show = data.tactic !== 'balanced' && !document.body.classList.contains('practice');
      badge.textContent = p ? p.short : '';
      badge.classList.toggle('show', show);
    }
  }

  function setPosture(next) {
    if (!['protect', 'balanced', 'forecheck'].includes(next)) return;
    data.tactic = next;
    persist();
    syncTacticUi();
    global.onTacticPostureChanged?.(next);
    global.PocketPuckAudio?.cue?.('click');
  }

  function ensureTacticBadge() {
    let el = document.getElementById('v44TacticBadge');
    if (!el) {
      const stage = document.querySelector('.stage');
      if (!stage) return null;
      el = document.createElement('div');
      el.id = 'v44TacticBadge';
      stage.appendChild(el);
    }
    return el;
  }

  function syncSetupMutatorBtn() {
    const btn = document.getElementById('v44SetupRulesBtn');
    if (!btn) return;
    const names = activeMutatorNames();
    btn.textContent = names.length ? `Rules: ${names.length} Active` : 'Rules: Standard';
    btn.classList.toggle('has-mutators', names.length > 0);
  }

  function injectSetupBar() {
    const setupModal = document.querySelector('#matchSetupOverlay .modal');
    const actions = setupModal?.querySelector('.settings-actions');
    if (!setupModal || !actions || document.getElementById('v44SetupTacticBar')) return;

    const bar = document.createElement('div');
    bar.id = 'v44SetupTacticBar';
    bar.className = 'v44-tactic-bar';

    const grp = document.createElement('div');
    grp.className = 'v44-tactic-group';
    const lbl = document.createElement('span');
    lbl.className = 'v44-tactic-label';
    lbl.textContent = 'Tactics';
    grp.appendChild(lbl);

    POSTURES.forEach(p => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'v44-seg-btn v44-tactic-opt';
      b.dataset.posture = p.id;
      b.textContent = p.label;
      b.setAttribute('aria-pressed', String(data.tactic === p.id));
      b.onclick = () => setPosture(p.id);
      grp.appendChild(b);
    });

    const rulesBtn = document.createElement('button');
    rulesBtn.type = 'button';
    rulesBtn.id = 'v44SetupRulesBtn';
    rulesBtn.className = 'v44-rules-btn';
    rulesBtn.onclick = openMutatorModal;

    bar.appendChild(grp);
    bar.appendChild(rulesBtn);
    setupModal.insertBefore(bar, actions);
    syncSetupMutatorBtn();
  }

  function injectPauseTactics() {
    const stack = document.querySelector('#pauseOverlay .stack-buttons');
    if (!stack) return;
    if (!document.getElementById('v44PauseTactics')) {
      const row = document.createElement('div');
      row.id = 'v44PauseTactics';
      row.className = 'v44-pause-tactics';
      POSTURES.forEach(p => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'v44-seg-btn v44-tactic-opt';
        b.dataset.posture = p.id;
        b.textContent = p.id === 'protect' ? 'Protect' : p.label;
        b.setAttribute('aria-pressed', String(data.tactic === p.id));
        b.onclick = () => setPosture(p.id);
        row.appendChild(b);
      });
      const anchor = stack.querySelector('.menu-grid');
      if (anchor) stack.insertBefore(row, anchor);
      else stack.appendChild(row);
    }
    const isPractice = document.body.classList.contains('practice');
    document.querySelectorAll('#v44PauseTactics button').forEach(b => {
      b.disabled = isPractice;
    });

    let note = document.getElementById('v44PauseMutatorNote');
    const active = getActiveMutators() ? activeMutatorNames() : [];
    if (active.length) {
      if (!note) {
        note = document.createElement('div');
        note.id = 'v44PauseMutatorNote';
        note.className = 'v44-pause-mutator-note';
        stack.appendChild(note);
      }
      note.textContent = 'Mutators: ' + active.join(' · ');
      note.hidden = false;
    } else if (note) {
      note.hidden = true;
    }
    syncTacticUi();
  }

  // --- Mutator Modal (Quick Match & More Modes ONLY) ---
  function openMutatorModal() {
    let modal = document.getElementById('v44MutatorModal');
    if (!modal) {
      modal = document.createElement('div');
      modal.id = 'v44MutatorModal';
      modal.className = 'overlay hidden';
      modal.setAttribute('role', 'dialog');
      modal.setAttribute('aria-modal', 'true');
      modal.setAttribute('aria-label', 'Match Mutators');
      document.querySelector('.stage')?.appendChild(modal);
    }

    function paint() {
      modal.innerHTML = '';
      const box = document.createElement('div');
      box.className = 'modal';

      const h = document.createElement('h2');
      h.textContent = 'Match Mutators';
      box.appendChild(h);

      const sub = document.createElement('p');
      sub.style.cssText = 'margin:0;font-size:12px;color:#b7d7dc;text-align:center;';
      sub.textContent = 'Optional house rules for Quick Match and More Modes. Never applies to Frozen League or Cup.';
      box.appendChild(sub);

      const list = document.createElement('div');
      list.className = 'v44-mutator-list';
      MUTATOR_DEFS.forEach(def => {
        const card = document.createElement('button');
        card.type = 'button';
        card.className = 'v44-mutator-card';
        card.setAttribute('aria-pressed', String(!!data.mutators[def.id]));
        const st = document.createElement('strong');
        st.textContent = (data.mutators[def.id] ? '✓ ' : '') + def.name;
        const sm = document.createElement('small');
        sm.textContent = def.desc;
        card.appendChild(st);
        card.appendChild(sm);
        card.onclick = () => {
          data.mutators[def.id] = !data.mutators[def.id];
          persist();
          syncSetupMutatorBtn();
          global.PocketPuckAudio?.cue?.('click');
          paint();
        };
        list.appendChild(card);
      });
      box.appendChild(list);

      const actions = document.createElement('div');
      actions.className = 'settings-actions';
      const resetBtn = document.createElement('button');
      resetBtn.type = 'button';
      resetBtn.className = 'setting-btn secondary-action';
      resetBtn.textContent = 'Standard Rules';
      resetBtn.onclick = () => {
        clearMutators();
        global.PocketPuckAudio?.cue?.('click');
        paint();
      };
      const doneBtn = document.createElement('button');
      doneBtn.type = 'button';
      doneBtn.className = 'setting-btn primary-action';
      doneBtn.textContent = 'Done';
      doneBtn.onclick = () => modal.classList.add('hidden');
      actions.appendChild(resetBtn);
      actions.appendChild(doneBtn);
      box.appendChild(actions);

      modal.appendChild(box);
    }

    paint();
    modal.classList.remove('hidden');
  }

  function enhanceMoreModes(grid, parentModal) {
    if (!grid) return;
    const names = activeMutatorNames();
    const card = document.createElement('button');
    card.type = 'button';
    card.id = 'mmMutators';
    card.className = 'v42-mode-card' + (names.length ? ' accent' : '');
    const st = document.createElement('strong');
    st.textContent = names.length ? `Match Mutators (${names.length})` : 'Match Mutators';
    const sm = document.createElement('small');
    sm.textContent = names.length ? names.join(' · ') : 'Optional Quick Match & exhibition house rules';
    card.appendChild(st);
    card.appendChild(sm);
    card.onclick = () => {
      if (parentModal) parentModal.classList.add('hidden');
      openMutatorModal();
    };
    grid.appendChild(card);
  }

  // --- Squads 1-Tap Fresh Pair Button ---
  function onSquadPaint(_club, _focus, picking) {
    const footer = document.querySelector('#squadOverlay footer');
    if (!footer) return;
    let btn = document.getElementById('v44FreshPairBtn');
    if (!btn) {
      btn = document.createElement('button');
      btn.type = 'button';
      btn.id = 'v44FreshPairBtn';
      btn.className = 'v44-fresh-swap-btn';
      btn.textContent = 'Fresh Pair';
      btn.onclick = () => {
        const res = global.Squad?.swapFreshPair?.();
        if (res) {
          global.PocketPuckAudio?.cue?.('click');
          const tip = document.getElementById('squadTip');
          if (tip) tip.textContent = `Fresh legs set: ${res[0]} & ${res[1]} at next face-off`;
        }
      };
      const a0 = document.getElementById('assign0');
      if (a0) footer.insertBefore(btn, a0);
      else footer.appendChild(btn);
    }
    btn.hidden = !picking;
  }

  // --- Frozen League Stakes, League Leaders & Record Book ---
  function getLeagueStakesLabel(c0Id, c1Id) {
    if (!global.Season?.playing?.()) return '';
    try {
      const table = global.Season.standings();
      const raw = JSON.parse(localStorage.getItem('pocketpuck.seasonCareer.v1') || '{}');
      const round = (raw.season?.round ?? 0) + 1;
      const r0 = table.findIndex(r => r.id === c0Id) + 1;
      const r1 = table.findIndex(r => r.id === c1Id) + 1;
      const isRivalry = Math.floor(c0Id / 2) === Math.floor(c1Id / 2);
      if (round >= 14) return r0 <= 2 ? 'Finale · Title Decider' : 'Season Finale';
      if (r0 > 0 && r1 > 0 && r0 <= 2 && r1 <= 2) return 'Top-Two Clash';
      if (isRivalry) return 'Rivalry Night';
      if (r0 > 0 && r1 > 0 && r0 <= 4 && r1 <= 4) return 'Top-Four Battle';
      if (round >= 11 && r0 <= 3) return 'Title Push · Round ' + round;
      return 'League Stake · Round ' + round;
    } catch (_e) {
      return '';
    }
  }

  function openRecordsModal() {
    let modal = document.getElementById('v44RecordsModal');
    if (!modal) {
      modal = document.createElement('div');
      modal.id = 'v44RecordsModal';
      modal.className = 'overlay hidden';
      modal.setAttribute('role', 'dialog');
      modal.setAttribute('aria-modal', 'true');
      modal.setAttribute('aria-label', 'League Leaders and Record Book');
      document.querySelector('.stage')?.appendChild(modal);
    }

    function paint() {
      const players = global.Squad?.allPlayers?.() || [];
      const clubs = global.League?.clubs || [];
      const skaters = players.filter(p => p.i !== 4);
      const keepers = players.filter(p => p.i === 4);

      let list = [];
      if (activeLeaderTab === 'points') {
        list = skaters.slice().sort((a, b) => (b.g + b.a) - (a.g + a.a) || b.g - a.g)
          .slice(0, 6)
          .map(p => ({ left: `#${p.no} ${p.name} · ${clubs[p.club]?.name || ''}`, right: `${p.g + p.a} PTS (${p.g}G ${p.a}A)` }));
      } else if (activeLeaderTab === 'goals') {
        list = skaters.slice().sort((a, b) => b.g - a.g || b.a - a.a)
          .slice(0, 6)
          .map(p => ({ left: `#${p.no} ${p.name} · ${clubs[p.club]?.name || ''}`, right: `${p.g} G` }));
      } else if (activeLeaderTab === 'assists') {
        list = skaters.slice().sort((a, b) => b.a - a.a || b.g - a.g)
          .slice(0, 6)
          .map(p => ({ left: `#${p.no} ${p.name} · ${clubs[p.club]?.name || ''}`, right: `${p.a} A` }));
      } else {
        list = keepers.slice().sort((a, b) => b.sv - a.sv)
          .slice(0, 6)
          .map(p => ({ left: `#${p.no} ${p.name} · ${clubs[p.club]?.name || ''}`, right: `${p.sv} SV` }));
      }

      const r = data.records;
      modal.innerHTML = '';
      const box = document.createElement('div');
      box.className = 'modal';
      box.innerHTML = `
        <h2>Leaders &amp; Record Book</h2>
        <div class="v44-record-grid">
          <div class="v44-record-card"><small>Hardest Shot</small><strong>${r.topMph ? r.topMph + ' MPH' : '—'}</strong><span>${r.topMphBy || 'Play a match'}</span></div>
          <div class="v44-record-card"><small>Match Hat-Trick High</small><strong>${r.mostGoalsMatch ? r.mostGoalsMatch + ' G' : '—'}</strong><span>${r.mostGoalsBy || 'Single skater'}</span></div>
          <div class="v44-record-card"><small>Keeper Wall High</small><strong>${r.mostSavesMatch ? r.mostSavesMatch + ' SV' : '—'}</strong><span>Single match saves</span></div>
          <div class="v44-record-card"><small>Heavy Hits High</small><strong>${r.mostHitsMatch ? r.mostHitsMatch + ' Hits' : '—'}</strong><span>Single match checks</span></div>
          <div class="v44-record-card"><small>Biggest Margin</small><strong>${r.bestWinMargin ? '+' + r.bestWinMargin : '—'}</strong><span>${r.bestWinLabel || 'Victory margin'}</span></div>
        </div>
        <h3 style="margin:6px 0 4px;font-size:13px;color:#bfe7ef;">League Leaders</h3>
        <div class="v44-leader-tabs" id="v44LeaderTabs">
          <button type="button" class="v44-seg-btn" data-tab="points" aria-pressed="${activeLeaderTab === 'points'}">Points</button>
          <button type="button" class="v44-seg-btn" data-tab="goals" aria-pressed="${activeLeaderTab === 'goals'}">Goals</button>
          <button type="button" class="v44-seg-btn" data-tab="assists" aria-pressed="${activeLeaderTab === 'assists'}">Assists</button>
          <button type="button" class="v44-seg-btn" data-tab="saves" aria-pressed="${activeLeaderTab === 'saves'}">Saves</button>
        </div>
        <div id="v44LeaderList">
          ${list.map((row, idx) => `<div class="v44-leader-row"><span>${idx + 1}. ${row.left}</span><b>${row.right}</b></div>`).join('')}
        </div>
        <div class="settings-actions">
          <button type="button" class="setting-btn primary-action" id="v44RecordsBack">Close</button>
        </div>
      `;
      modal.appendChild(box);
      box.querySelectorAll('#v44LeaderTabs button').forEach(b => {
        b.onclick = () => {
          activeLeaderTab = b.dataset.tab;
          paint();
        };
      });
      box.querySelector('#v44RecordsBack').onclick = () => modal.classList.add('hidden');
    }

    paint();
    modal.classList.remove('hidden');
  }

  function enhanceSeasonOverlay() {
    const body = document.getElementById('seasonBody');
    const title = document.getElementById('seasonTitle')?.textContent || '';
    if (!body) return;
    if (!/league|career/i.test(title)) return;
    if (document.getElementById('v44LeagueBar')) return;

    const bar = document.createElement('div');
    bar.id = 'v44LeagueBar';
    bar.className = 'v44-league-bar';

    let stakeText = 'Club & Pond Record Book';
    if (/league/i.test(title)) {
      try {
        const raw = JSON.parse(localStorage.getItem('pocketpuck.seasonCareer.v1') || '{}');
        const s = raw.season;
        if (s && s.round < 14) {
          const day = s.days?.[s.round] || [];
          const fix = day.find(m => Array.isArray(m.teams) && m.teams.includes(s.team));
          if (fix) {
            const opp = fix.teams[0] === s.team ? fix.teams[1] : fix.teams[0];
            stakeText = getLeagueStakesLabel(s.team, opp) || ('Round ' + (s.round + 1) + ' Fixture');
          }
        } else if (s && s.round >= 14) {
          stakeText = 'Season Complete';
        }
      } catch (_e) {}
    }

    const lbl = document.createElement('span');
    lbl.className = 'v44-league-stakes';
    lbl.textContent = stakeText;

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'v44-open-records-btn';
    btn.textContent = 'Leaders & Records';
    btn.onclick = openRecordsModal;

    bar.appendChild(lbl);
    bar.appendChild(btn);
    body.appendChild(bar);
  }

  // --- Accessibility (High-Legibility HUD) & Touch Comfort (Button Spacing) ---
  function injectSettingsControls() {
    const flashesBtn = document.getElementById('flashesToggle');
    const flashesRow = flashesBtn ? flashesBtn.closest('.setting-row') : null;
    if (flashesRow && !document.getElementById('v44LegibilityToggle')) {
      const row = document.createElement('div');
      row.className = 'setting-row';
      const span = document.createElement('span');
      span.textContent = 'High-legibility HUD';
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.id = 'v44LegibilityToggle';
      btn.className = 'setting-btn';
      btn.onclick = () => global.toggleHighLegibility?.();
      row.appendChild(span);
      row.appendChild(btn);
      const small = document.createElement('small');
      small.textContent = 'Stronger scoreboard, button label, and banner contrast.';
      flashesRow.parentElement.insertBefore(row, flashesRow.nextSibling);
      flashesRow.parentElement.insertBefore(small, row.nextSibling);
      syncSettingsUi();
    }

    const editPadBtn = document.getElementById('editPad');
    if (editPadBtn && !document.getElementById('v44BtnSpacingToggle')) {
      const row = document.createElement('div');
      row.className = 'setting-row';
      const span = document.createElement('span');
      span.textContent = 'Button Spacing';
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.id = 'v44BtnSpacingToggle';
      btn.className = 'setting-btn';
      btn.onclick = () => global.toggleButtonSpacing?.();
      row.appendChild(span);
      row.appendChild(btn);
      editPadBtn.parentElement.insertBefore(row, editPadBtn);
      syncSettingsUi();
    }
  }

  function syncSettingsUi() {
    const legBtn = document.getElementById('v44LegibilityToggle');
    if (legBtn) {
      const on = document.body.classList.contains('v44-high-legibility');
      legBtn.textContent = on ? 'On' : 'Off';
      legBtn.classList.toggle('active', on);
      legBtn.setAttribute('aria-pressed', String(on));
    }
    const spBtn = document.getElementById('v44BtnSpacingToggle');
    if (spBtn) {
      const wide = document.body.classList.contains('v44-wide-buttons');
      spBtn.textContent = wide ? 'Wide' : 'Normal';
      spBtn.classList.toggle('active', wide);
      spBtn.setAttribute('aria-pressed', String(wide));
    }
  }

  // --- Pre-Match Ribbon Stakes / Mutator Tags & Post-Match Record Callouts ---
  function enhanceMatchRibbon() {
    const ribbon = document.getElementById('matchRibbon');
    if (!ribbon || ribbon.querySelector('.v44-ribbon-tags')) return;
    const tags = [];
    if (global.Season?.playing?.()) {
      const c0 = global.League?.clubs?.indexOf(global.League.club(0)) ?? -1;
      const c1 = global.League?.clubs?.indexOf(global.League.club(1)) ?? -1;
      const st = getLeagueStakesLabel(c0, c1);
      if (st) tags.push({ text: st, gold: true });
    }
    const muts = getActiveMutators() ? activeMutatorNames() : [];
    if (muts.length) {
      tags.push({ text: 'Mutators: ' + muts.join(', '), gold: true });
    }
    if (data.tactic !== 'balanced') {
      const p = POSTURES.find(x => x.id === data.tactic);
      if (p) tags.push({ text: 'Tactic: ' + p.label, gold: false });
    }
    if (!tags.length) return;
    const wrap = document.createElement('div');
    wrap.className = 'v44-ribbon-tags';
    tags.forEach(t => {
      const chip = document.createElement('span');
      chip.className = 'v44-tag-chip' + (t.gold ? ' gold' : '');
      chip.textContent = t.text;
      wrap.appendChild(chip);
    });
    ribbon.appendChild(wrap);
  }

  function renderRecordCallout() {
    const pane = document.querySelector('#finishedOverlay .scorePanel');
    if (!pane) return;
    let banner = document.getElementById('v44RecordCallout');
    if (!newRecordsThisMatch.length) {
      if (banner) banner.remove();
      return;
    }
    if (!banner) {
      banner = document.createElement('div');
      banner.id = 'v44RecordCallout';
      banner.className = 'v44-record-banner';
      const anchor = document.getElementById('earned') || pane.querySelector('.stack-buttons');
      if (anchor) pane.insertBefore(banner, anchor);
      else pane.appendChild(banner);
    }
    banner.textContent = '★ New Club Record: ' + newRecordsThisMatch.join(' · ');
  }

  // --- Public Hooks ---
  global.SlapshotV44 = {
    getClubTactics,
    getActiveMutators,
    clearMutators,
    getPosture: () => data.tactic,
    enhanceMoreModes,
    onSquadPaint,
    syncSettingsUi,
    onGoalieDistribute(goalie, mate, kind) {
      if (!goalie || goalie.team !== 0) return;
      const now = performance.now();
      if (now - lastGoalieCallAt < 2200) return;
      lastGoalieCallAt = now;
      if (mate && mate.person) {
        const tag = kind === 'clear' ? 'CLEAR OUT' : 'OUTLET → #' + mate.person.no + ' ' + mate.person.name.split(' ')[0].toUpperCase();
        global.setHudNotice?.(tag, 0.55);
      }
    },
    onGoalieEvent(goalie, kind, spd) {
      if (!goalie || goalie.team !== 0 || spd < 560) return;
      const now = performance.now();
      if (now - lastGoalieCallAt < 2600) return;
      lastGoalieCallAt = now;
      if (kind === 'diving') global.setHudNotice?.('STACKED PADS!', 0.58);
    },
    onMatchStart() {
      matchPeakMph = 0;
      newRecordsThisMatch = [];
      lastGoalieCallAt = 0;
      syncTacticUi();
      enhanceMatchRibbon();
    },
    onShot(p, speed) {
      const team = p && (p.teamId !== undefined ? p.teamId : p.team);
      if (team !== 0) return;
      const mph = Math.max(25, Math.min(118, Math.round(speed * 0.088)));
      if (mph > matchPeakMph) matchPeakMph = mph;
    },
    onMatchFinish(score, _ot, c0Idx, c1Idx, _players, goalieStats, figures) {
      const r = data.records;
      r.matchesLogged++;
      newRecordsThisMatch = [];
      const clubs = global.League?.clubs || [];
      const club0Name = clubs[c0Idx]?.name || 'Pines';
      const club1Name = clubs[c1Idx]?.name || 'Rival';

      if (matchPeakMph > r.topMph) {
        r.topMph = matchPeakMph;
        r.topMphBy = club0Name;
        newRecordsThisMatch.push(`Fastest Shot ${matchPeakMph} MPH`);
      }

      const report = global.Squad?.report?.() || [];
      for (const entry of report) {
        if ((entry.g || 0) > r.mostGoalsMatch) {
          r.mostGoalsMatch = entry.g;
          r.mostGoalsBy = entry.name;
          newRecordsThisMatch.push(`${entry.g} Goals (${entry.name})`);
        }
      }

      const hits0 = Array.isArray(figures?.checks) ? (figures.checks[0] || 0) : 0;
      if (hits0 > r.mostHitsMatch) {
        r.mostHitsMatch = hits0;
        newRecordsThisMatch.push(`${hits0} Hits`);
      }

      const sv0 = goalieStats?.teams?.[0]?.totalSaves || 0;
      if (sv0 > r.mostSavesMatch) {
        r.mostSavesMatch = sv0;
        newRecordsThisMatch.push(`${sv0} Saves`);
      }

      if (Array.isArray(score) && score[0] > score[1]) {
        const margin = score[0] - score[1];
        if (margin > r.bestWinMargin) {
          r.bestWinMargin = margin;
          r.bestWinLabel = `${club0Name} ${score[0]}–${score[1]} ${club1Name}`;
          newRecordsThisMatch.push(`Biggest Win (+${margin})`);
        }
      }

      persist();
      renderRecordCallout();
    }
  };

  function boot() {
    injectSettingsControls();
    injectSetupBar();
    ensureTacticBadge();
    syncTacticUi();

    const setupOv = document.getElementById('matchSetupOverlay');
    if (setupOv) {
      new MutationObserver(() => {
        if (!setupOv.classList.contains('hidden')) {
          injectSetupBar();
          syncTacticUi();
          syncSetupMutatorBtn();
        }
      }).observe(setupOv, { attributes: true, attributeFilter: ['class'] });
    }

    const pauseOv = document.getElementById('pauseOverlay');
    if (pauseOv) {
      new MutationObserver(() => {
        if (!pauseOv.classList.contains('hidden')) injectPauseTactics();
      }).observe(pauseOv, { attributes: true, attributeFilter: ['class'] });
    }

    const seasonBody = document.getElementById('seasonBody');
    if (seasonBody) {
      new MutationObserver(() => enhanceSeasonOverlay()).observe(seasonBody, { childList: true });
    }

    const finOv = document.getElementById('finishedOverlay');
    if (finOv) {
      new MutationObserver(() => {
        if (!finOv.classList.contains('hidden')) renderRecordCallout();
      }).observe(finOv, { attributes: true, attributeFilter: ['class'] });
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})(window);
