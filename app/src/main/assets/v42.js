'use strict';
/**
 * Slapshot Pines Next 4.2 — Focused Upgrade Pass (offline, single-device).
 * Modular layer providing:
 *  - Overtime Sudden Death quick mode & All-Star Pond Showdown draft mode
 *  - Momentum Surge (2+ unanswered goals) & One-Timer streak tracking
 *  - Mid-match Fatigue Shift Hint pill
 *  - Final-30s & Final-10s countdown cues & crowd tension
 *  - Capped procedural crease snow & board scuff wear marks
 *  - Match MVP star, All-Time Milestone Badges & League Scorers Leaderboard
 *  - Configurable Commentary Ticker style (Rich / Minimal) in Settings
 *  - Durable offline persistence under 'slapshot.v4.stats' (mirrored + SAF backed up)
 */
(function initSlapshotV42(global) {
  const STATS_KEY = 'slapshot.v4.stats';
  const MAX_WEAR = 28;

  const BADGE_DEFS = [
    { id: 'hattrick',   label: 'Hat-Trick',        desc: 'Score 3 goals with one skater in a match' },
    { id: 'ot_hero',    label: 'OT Hero',          desc: 'Win a match in Sudden Death Overtime' },
    { id: 'comeback',   label: 'Comeback Win',     desc: 'Win after trailing by 2 or more goals' },
    { id: 'shutout',    label: 'Clean Sheet',      desc: 'Keep an opponent scoreless' },
    { id: 'onetimer',   label: 'One-Timer Artist', desc: 'Hit 3 one-timers in one match' },
    { id: 'ironman',    label: 'Ironman',          desc: 'Complete 10 matches in Slapshot Pines Next' }
  ];

  function defaultStats() {
    return {
      otWins: 0,
      otLosses: 0,
      allStarPlayed: 0,
      allStarWins: 0,
      totalMatches: 0,
      mvpCount: 0,
      recentMvps: [], // [{ name, club, line, fixture }]
      scorers: {},    // uid -> { name, club, g, a, mvp }
      badges: {},     // id -> ISO timestamp
      records: { bestOneTimerStreak: 0, fastestOtSec: null },
      prefs: { tickerMode: 'rich' }
    };
  }

  function loadStats() {
    try {
      const raw = JSON.parse(global.localStorage.getItem(STATS_KEY) || 'null');
      if (!raw || typeof raw !== 'object') return defaultStats();
      const d = defaultStats();
      return {
        otWins: Math.max(0, Number(raw.otWins) || 0),
        otLosses: Math.max(0, Number(raw.otLosses) || 0),
        allStarPlayed: Math.max(0, Number(raw.allStarPlayed) || 0),
        allStarWins: Math.max(0, Number(raw.allStarWins) || 0),
        totalMatches: Math.max(0, Number(raw.totalMatches) || 0),
        mvpCount: Math.max(0, Number(raw.mvpCount) || 0),
        recentMvps: Array.isArray(raw.recentMvps) ? raw.recentMvps.slice(0, 6) : [],
        scorers: (raw.scorers && typeof raw.scorers === 'object') ? raw.scorers : {},
        badges: (raw.badges && typeof raw.badges === 'object') ? raw.badges : {},
        records: {
          bestOneTimerStreak: Math.max(0, Number(raw.records?.bestOneTimerStreak) || 0),
          fastestOtSec: typeof raw.records?.fastestOtSec === 'number' ? raw.records.fastestOtSec : null
        },
        prefs: {
          tickerMode: raw.prefs?.tickerMode === 'minimal' ? 'minimal' : 'rich'
        }
      };
    } catch (_e) {
      return defaultStats();
    }
  }

  let stats = loadStats();
  function saveStats() {
    try { global.localStorage.setItem(STATS_KEY, JSON.stringify(stats)); } catch (_e) {}
  }

  // --- Transient Per-Match State ---
  let matchActive = false;
  let isAllStarMatch = false;
  let lastGoalTeam = -1;
  let unanswered = 0;
  let surgeTeam = -1;
  let maxDeficit = 0;
  let oneTimerStreak = 0;
  let matchOneTimers = 0;
  let saveStreak = 0;
  let lastSaveTeam = -1;
  let warned30 = false;
  let lastTickSec = 999;
  let skaterGoals = {};   // uid -> goals in current match
  let mvpScores = {};     // uid -> { person, pts, g, a, sv, hits }
  let newBadgesThisMatch = [];
  let lastMvp = null;
  let wearEvents = [];    // capped at MAX_WEAR
  let otElapsed = 0;
  let lastClockSeen = 120;
  let allStarDraft = [];

  function resetMatchState() {
    matchActive = true;
    lastGoalTeam = -1;
    unanswered = 0;
    surgeTeam = -1;
    maxDeficit = 0;
    oneTimerStreak = 0;
    matchOneTimers = 0;
    saveStreak = 0;
    lastSaveTeam = -1;
    warned30 = false;
    lastTickSec = 999;
    skaterGoals = {};
    mvpScores = {};
    newBadgesThisMatch = [];
    lastMvp = null;
    wearEvents = [];
    otElapsed = 0;
    lastClockSeen = 120;
    updateSurgePill();
    hideFatigueHint();
  }

  function pushWear(kind, x, y, r) {
    if (wearEvents.length >= MAX_WEAR) wearEvents.shift();
    wearEvents.push({ kind, x, y, r });
  }

  function ensureMvpEntry(person) {
    if (!person || person.uid == null) return null;
    const key = String(person.uid);
    if (!mvpScores[key]) {
      mvpScores[key] = { person, pts: 0, g: 0, a: 0, sv: 0, hits: 0 };
    }
    return mvpScores[key];
  }

  function richTicker(richText, minText, tone) {
    const el = document.getElementById('v4Ticker');
    if (!el) return;
    const msg = stats.prefs.tickerMode === 'minimal' ? (minText || richText) : richText;
    el.textContent = msg;
    el.className = 'show' + (tone ? ' tone-' + tone : '');
    clearTimeout(el._t);
    el._t = setTimeout(() => { el.classList.remove('show'); }, 1950);
  }

  function unlockBadge(id) {
    if (stats.badges[id]) return false;
    stats.badges[id] = new Date().toISOString();
    newBadgesThisMatch.push(id);
    const def = BADGE_DEFS.find(b => b.id === id);
    if (def) {
      richTicker('BADGE · ' + def.label.toUpperCase() + '!', def.label, 'goal');
      global.PocketPuckAudio?.cue?.('badge');
    }
    return true;
  }

  function updateSurgePill() {
    let pill = document.getElementById('v42SurgePill');
    if (!pill) {
      const stage = document.querySelector('.stage');
      if (!stage) return;
      pill = document.createElement('div');
      pill.id = 'v42SurgePill';
      stage.appendChild(pill);
    }
    if (surgeTeam === 0 || surgeTeam === 1) {
      const club = global.League?.club?.(surgeTeam);
      pill.textContent = (club ? club.name.toUpperCase() : 'TEAM') + ' ON FIRE · ' + unanswered + ' STRAIGHT';
      pill.classList.add('show');
    } else {
      pill.classList.remove('show');
    }
  }

  function hideFatigueHint() {
    const btn = document.getElementById('v42FatigueBtn');
    if (btn) btn.classList.remove('show');
  }

  function ensureFatigueHint() {
    let btn = document.getElementById('v42FatigueBtn');
    if (!btn) {
      const stage = document.querySelector('.stage');
      if (!stage) return null;
      btn = document.createElement('button');
      btn.id = 'v42FatigueBtn';
      btn.type = 'button';
      btn.textContent = 'Fresh legs ready · Line change';
      btn.onclick = () => {
        hideFatigueHint();
        global.openLineChange?.();
      };
      stage.appendChild(btn);
    }
    return btn;
  }

  // --- Match Result MVP & Badges UI ---
  function renderMvpIntoResults() {
    const pane = document.getElementById('scorePanel') || document.querySelector('.scorePanel');
    if (!pane) return;
    let card = document.getElementById('v42MvpCard');
    if (!lastMvp) {
      if (card) card.remove();
      return;
    }
    if (!card) {
      card = document.createElement('div');
      card.id = 'v42MvpCard';
      const anchor = document.getElementById('earned') || pane.querySelector('.stack-buttons');
      if (anchor) pane.insertBefore(card, anchor);
      else pane.appendChild(card);
    }
    const badgeHtml = newBadgesThisMatch.map(id => {
      const d = BADGE_DEFS.find(b => b.id === id);
      return d ? `<span class="v42-badge-chip gold">${d.label}</span>` : '';
    }).join('');
    card.className = 'v42-mvp-card';
    card.innerHTML = '';
    const left = document.createElement('div');
    const title = document.createElement('strong');
    title.textContent = '★ Match MVP · ' + lastMvp.name;
    const sub = document.createElement('small');
    sub.textContent = lastMvp.club + ' · ' + lastMvp.line;
    left.appendChild(title);
    left.appendChild(sub);
    if (badgeHtml) {
      const bw = document.createElement('div');
      bw.className = 'v42-new-badges';
      bw.innerHTML = badgeHtml;
      left.appendChild(bw);
    }
    card.appendChild(left);
  }

  // --- Mode Hub: clean single 'More Modes' button keeping Main Menu scroll-free ---
  function openMoreModesModal() {
    let modal = document.getElementById('v42MoreModesModal');
    if (!modal) {
      modal = document.createElement('div');
      modal.id = 'v42MoreModesModal';
      modal.className = 'overlay hidden';
      modal.setAttribute('role', 'dialog');
      modal.setAttribute('aria-modal', 'true');
      modal.setAttribute('aria-label', 'More Modes');
      document.querySelector('.stage')?.appendChild(modal);
    }
    const classicResume = !!global.SlapshotV4?.isClassicActive?.();
    modal.innerHTML = '';
    const box = document.createElement('div');
    box.className = 'modal';

    const h = document.createElement('h2');
    h.textContent = 'More Modes';
    box.appendChild(h);

    const grid = document.createElement('div');
    grid.className = 'v42-modes-grid';

    const items = [
      {
        id: 'mmClassic',
        title: classicResume ? 'Resume Classic' : 'Pond Classic',
        desc: classicResume ? 'Continue your 4-team knockout bracket' : '4-team single-night knockout tournament',
        accent: classicResume,
        onClick: () => { modal.classList.add('hidden'); global.SlapshotV4?.openClassic?.(); }
      },
      {
        id: 'mmShootout',
        title: 'Shootout Duel',
        desc: 'Best-of-5 sudden-death breakaways against the keeper',
        accent: false,
        onClick: () => { modal.classList.add('hidden'); global.SlapshotV4?.openShootout?.(); }
      },
      {
        id: 'mmOt',
        title: 'Sudden Death OT',
        desc: 'Jump straight into golden-goal overtime — next goal wins',
        accent: false,
        onClick: () => {
          modal.classList.add('hidden');
          const clubs = global.League?.clubs || [];
          const c0 = clubs.indexOf(global.League?.club?.(0)) ?? 0;
          let c1 = (Math.max(0, c0) + 1) % Math.max(1, clubs.length);
          if (c1 === c0) c1 = 0;
          const venue = global.League?.venue?.() ?? Math.max(0, c0);
          const diff = Number(document.getElementById('setupDifficulty')?.value ?? 1);
          isAllStarMatch = false;
          global.launchExternalFixture?.(Math.max(0, c0), c1, venue, diff, { startOvertime: true });
        }
      },
      {
        id: 'mmAllStar',
        title: 'All-Star Showdown',
        desc: 'Draft a dream duo from league rosters vs rival All-Stars',
        accent: false,
        onClick: () => { modal.classList.add('hidden'); openAllStarModal(); }
      },
      {
        id: 'mmTraining',
        title: 'Training',
        desc: 'Face-offs, breakaway shots & one-timer drills',
        accent: false,
        onClick: () => { modal.classList.add('hidden'); document.getElementById('schoolBtn')?.click(); }
      }
    ];

    items.forEach(item => {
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
    global.SlapshotV43?.enhanceMoreModes?.(grid, modal);
    global.SlapshotV44?.enhanceMoreModes?.(grid, modal);
    box.appendChild(grid);

    const actions = document.createElement('div');
    actions.className = 'settings-actions';
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'setting-btn secondary-action';
    closeBtn.textContent = 'Back';
    closeBtn.onclick = () => modal.classList.add('hidden');
    actions.appendChild(closeBtn);
    box.appendChild(actions);

    modal.appendChild(box);
    modal.classList.remove('hidden');
  }

  function injectModeButtons() {
    const panel = document.querySelector('#mainMenuOverlay .modePanel');
    if (!panel) return;
    // Keep #schoolBtn in DOM for listeners, tucked cleanly inside More Modes
    const schoolBtn = document.getElementById('schoolBtn');
    if (schoolBtn) schoolBtn.style.display = 'none';
    // Remove legacy standalone mode buttons if present
    ['v4ClassicBtn', 'v4ShootoutBtn', 'v42OtBtn', 'v42AllStarBtn'].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.remove();
    });

    const moreBtn = document.getElementById('v42MoreModesBtn');
    const classicResume = !!global.SlapshotV4?.isClassicActive?.();
    if (!moreBtn) {
      const btn = document.createElement('button');
      btn.id = 'v42MoreModesBtn';
      btn.className = 'menu-btn';
      btn.type = 'button';
      btn.textContent = classicResume ? 'More Modes ●' : 'More Modes';
      btn.onclick = openMoreModesModal;
      const cupBtn = document.getElementById('menuCupBtn');
      if (cupBtn && cupBtn.nextSibling) panel.insertBefore(btn, cupBtn.nextSibling);
      else panel.appendChild(btn);
    } else {
      moreBtn.textContent = classicResume ? 'More Modes ●' : 'More Modes';
    }
  }

  // --- All-Star Pond Showdown Draft Modal ---
  function openAllStarModal() {
    let modal = document.getElementById('v42AllStarModal');
    if (!modal) {
      modal = document.createElement('div');
      modal.id = 'v42AllStarModal';
      modal.className = 'overlay';
      modal.setAttribute('role', 'dialog');
      modal.setAttribute('aria-modal', 'true');
      modal.setAttribute('aria-label', 'All-Star Pond Showdown');
      document.querySelector('.stage')?.appendChild(modal);
    }
    const roster = (global.Squad?.allPlayers?.() || []).filter(p => p.i < 4);
    const clubs = global.League?.clubs || [];
    // Sort by combined career goals+assists from both Squad totals and v4.2 leaderboard
    roster.sort((a, b) => {
      const sa = (stats.scorers[a.uid]?.g || 0) + a.g + a.a;
      const sb = (stats.scorers[b.uid]?.g || 0) + b.g + b.a;
      return sb - sa || (b.skills[1] + b.skills[0]) - (a.skills[1] + a.skills[0]);
    });
    if (allStarDraft.length !== 2 && roster.length >= 2) {
      allStarDraft = [roster[0].uid, roster[1].uid];
    }

    function paint() {
      const p0 = roster.find(p => p.uid === allStarDraft[0]) || roster[0];
      const p1 = roster.find(p => p.uid === allStarDraft[1]) || roster[1];
      modal.innerHTML = '';
      const box = document.createElement('div');
      box.className = 'modal';

      const h = document.createElement('h2');
      h.textContent = 'All-Star Pond Showdown';
      box.appendChild(h);

      const picks = document.createElement('div');
      picks.className = 'v42-as-picks';
      [p0, p1].forEach((p, idx) => {
        const slot = document.createElement('div');
        slot.className = 'v42-as-slot';
        const sm = document.createElement('small');
        sm.textContent = idx === 0 ? 'Centre' : 'Wing';
        slot.appendChild(sm);
        const nm = document.createElement('strong');
        nm.textContent = p ? ('#' + p.no + ' ' + p.name) : 'Pick skater';
        slot.appendChild(nm);
        picks.appendChild(slot);
      });
      box.appendChild(picks);

      const list = document.createElement('div');
      list.className = 'v42-as-list';
      roster.slice(0, 24).forEach(p => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'v42-as-player';
        btn.setAttribute('aria-pressed', allStarDraft.includes(p.uid) ? 'true' : 'false');
        const cName = clubs[p.club]?.name || '';
        const totG = (stats.scorers[p.uid]?.g || 0) + p.g;
        const line1 = document.createElement('strong');
        line1.textContent = p.name;
        const line2 = document.createElement('small');
        line2.textContent = cName + ' · ' + p.role + (totG > 0 ? ' · ' + totG + 'G' : '');
        btn.appendChild(line1);
        btn.appendChild(line2);
        btn.onclick = () => {
          if (allStarDraft.includes(p.uid)) return;
          allStarDraft = [allStarDraft[1], p.uid];
          paint();
        };
        list.appendChild(btn);
      });
      box.appendChild(list);

      const actions = document.createElement('div');
      actions.className = 'settings-actions';
      const back = document.createElement('button');
      back.type = 'button';
      back.className = 'setting-btn secondary-action';
      back.textContent = 'Back';
      back.onclick = () => modal.classList.add('hidden');
      const go = document.createElement('button');
      go.type = 'button';
      go.className = 'setting-btn primary-action';
      go.textContent = 'Face Off';
      go.onclick = () => {
        const rivals = roster.filter(p => !allStarDraft.includes(p.uid)).slice(0, 2).map(p => p.uid);
        if (rivals.length < 2) return;
        const homeClub = p0 ? p0.club : 0;
        let awayClub = (homeClub + 3) % Math.max(1, clubs.length);
        if (awayClub === homeClub) awayClub = (homeClub + 1) % clubs.length;
        const diff = Number(document.getElementById('setupDifficulty')?.value ?? 1);
        modal.classList.add('hidden');
        isAllStarMatch = true;
        global.launchExternalFixture?.(homeClub, awayClub, homeClub, diff, {
          customPairs: [allStarDraft.slice(0, 2), rivals]
        });
      };
      actions.appendChild(back);
      actions.appendChild(go);
      box.appendChild(actions);
      modal.appendChild(box);
    }

    paint();
    modal.classList.remove('hidden');
  }

  // --- Settings: Ticker Style Toggle (Rich / Minimal) ---
  function injectSettingsToggle() {
    const card = document.querySelector('#settingsOverlay .settings-card');
    if (!card || document.getElementById('v42TickerRow')) return;
    const row = document.createElement('div');
    row.id = 'v42TickerRow';
    row.className = 'setting-row';
    const lbl = document.createElement('span');
    lbl.textContent = 'Commentary ticker';
    const btn = document.createElement('button');
    btn.id = 'v42TickerToggle';
    btn.type = 'button';
    btn.className = 'setting-btn';
    const paint = () => {
      const rich = stats.prefs.tickerMode === 'rich';
      btn.textContent = rich ? 'Rich' : 'Minimal';
      btn.classList.toggle('active', rich);
    };
    paint();
    btn.onclick = () => {
      stats.prefs.tickerMode = stats.prefs.tickerMode === 'rich' ? 'minimal' : 'rich';
      saveStats();
      paint();
    };
    row.appendChild(lbl);
    row.appendChild(btn);
    const anchor = card.querySelector('#privacy') || card.querySelector('.settings-actions');
    if (anchor) card.insertBefore(row, anchor);
    else card.appendChild(row);
  }

  // --- Career & Trophy Cabinet Injection (Milestones, Scorers Leaderboard, OT/All-Star records) ---
  function injectCareerExtras() {
    const body = document.getElementById('seasonBody');
    const title = document.getElementById('seasonTitle')?.textContent || '';
    if (!body) return;

    if (title.includes('Career') && !body.querySelector('#v42CareerCard')) {
      const card = document.createElement('div');
      card.id = 'v42CareerCard';
      card.className = 'v42-career-card';

      const hdr = document.createElement('h4');
      hdr.innerHTML = '<span>4.2 Milestones &amp; Records</span><span></span>';
      hdr.lastChild.textContent = stats.mvpCount + ' MVPs';
      card.appendChild(hdr);

      const mini = document.createElement('div');
      mini.className = 'v42-mini-stats';
      [
        ['OT W–L', stats.otWins + '–' + stats.otLosses],
        ['All-Star W', stats.allStarWins + ' / ' + stats.allStarPlayed],
        ['1-Timer Best', String(stats.records.bestOneTimerStreak)]
      ].forEach(([l, v]) => {
        const d = document.createElement('div');
        const s = document.createElement('strong');
        s.textContent = v;
        d.appendChild(s);
        d.appendChild(document.createTextNode(l));
        mini.appendChild(d);
      });
      card.appendChild(mini);

      // Badges strip
      const bw = document.createElement('div');
      bw.className = 'v42-new-badges';
      BADGE_DEFS.forEach(def => {
        const chip = document.createElement('span');
        const unlocked = !!stats.badges[def.id];
        chip.className = 'v42-badge-chip' + (unlocked ? ' gold' : ' locked');
        chip.title = def.desc;
        chip.textContent = (unlocked ? '★ ' : '○ ') + def.label;
        bw.appendChild(chip);
      });
      card.appendChild(bw);

      // Top League Scorers Leaderboard
      const top = Object.values(stats.scorers)
        .filter(s => (s.g || 0) + (s.a || 0) > 0)
        .sort((a, b) => (b.g * 2 + b.a) - (a.g * 2 + a.a) || b.g - a.g)
        .slice(0, 5);
      if (top.length) {
        const lh = document.createElement('h4');
        lh.style.marginTop = '10px';
        lh.textContent = 'Top Scorers';
        card.appendChild(lh);
        top.forEach((s, i) => {
          const row = document.createElement('div');
          row.className = 'v42-lb-row';
          const sp = document.createElement('span');
          sp.textContent = (i + 1) + '. ' + s.name + ' (' + s.club + ')';
          const b = document.createElement('b');
          b.textContent = s.g + 'G · ' + s.a + 'A' + (s.mvp ? ' · ' + s.mvp + '★' : '');
          row.appendChild(sp);
          row.appendChild(b);
          card.appendChild(row);
        });
      }
      body.appendChild(card);
    } else if (title.includes('Trophy cabinet') && !body.querySelector('#v42CabinetBadges')) {
      const card = document.createElement('div');
      card.id = 'v42CabinetBadges';
      card.className = 'v42-career-card';
      const hdr = document.createElement('h4');
      const unlockedCount = BADGE_DEFS.filter(d => !!stats.badges[d.id]).length;
      hdr.innerHTML = '<span>Milestone Badges</span><span></span>';
      hdr.lastChild.textContent = unlockedCount + ' / ' + BADGE_DEFS.length;
      card.appendChild(hdr);
      const bw = document.createElement('div');
      bw.className = 'v42-new-badges';
      BADGE_DEFS.forEach(def => {
        const chip = document.createElement('span');
        const unlocked = !!stats.badges[def.id];
        chip.className = 'v42-badge-chip' + (unlocked ? ' gold' : ' locked');
        chip.title = def.desc;
        chip.textContent = (unlocked ? '★ ' : '○ ') + def.label;
        bw.appendChild(chip);
      });
      card.appendChild(bw);
      body.appendChild(card);
    }
  }

  // --- Public Engine Hooks ---
  global.SlapshotV42 = {
    onMatchStart(_isOT) {
      resetMatchState();
    },
    onTick(clockRemaining, isOT, score, _players, selected) {
      if (!matchActive) return;
      if (isOT && clockRemaining < lastClockSeen) {
        otElapsed += Math.max(0, lastClockSeen - clockRemaining);
      }
      lastClockSeen = clockRemaining;

      if (score && Array.isArray(score)) {
        const def = score[1] - score[0];
        if (def > maxDeficit) maxDeficit = def;
      }

      // Final 30s & final 10s tension cues (one-shot latches)
      if (!isOT) {
        const sec = Math.ceil(clockRemaining);
        if (!warned30 && sec <= 30 && sec > 10) {
          warned30 = true;
          global.PocketPuckAudio?.cue?.('tick30');
          richTicker('FINAL 30 SECONDS · CROWD ON ITS FEET', '30 SECONDS', 'hit');
        }
        if (sec <= 10 && sec > 0 && sec < lastTickSec) {
          lastTickSec = sec;
          global.PocketPuckAudio?.cue?.('tick10');
        }
      }

      // Non-blocking Fatigue Shift Hint when active skater dips low
      if (selected && selected.role === 'skater' && selected.stamina < 28 && clockRemaining > 12) {
        const f = global.Squad?.getFatigue?.(selected.person) || 0;
        const btn = ensureFatigueHint();
        if (btn && f > 0.25) btn.classList.add('show');
      } else {
        hideFatigueHint();
      }
    },
    onOneTimer(p) {
      if (!matchActive || !p || p.team !== 0) return;
      oneTimerStreak++;
      matchOneTimers++;
      if (oneTimerStreak > stats.records.bestOneTimerStreak) {
        stats.records.bestOneTimerStreak = oneTimerStreak;
      }
      if (oneTimerStreak >= 2) {
        richTicker('ONE-TIMER STREAK ×' + oneTimerStreak + '!', '1-TIMER ×' + oneTimerStreak, 'save');
      }
      if (matchOneTimers >= 3) {
        unlockBadge('onetimer');
      }
    },
    onSave(g, _spd) {
      if (!matchActive || !g) return;
      if (g.person) {
        const e = ensureMvpEntry(g.person);
        if (e) { e.sv++; e.pts += 1.5; }
      }
      if (g.team === lastSaveTeam) saveStreak++;
      else { lastSaveTeam = g.team; saveStreak = 1; }
      pushWear('crease', g.x, g.y, 16 + Math.random() * 10);
      if (saveStreak >= 3) {
        richTicker((global.League?.club?.(g.team)?.name || 'KEEPER').toUpperCase() + ' · ' + saveStreak + ' SAVES IN A ROW!', saveStreak + ' SAVES', 'save');
      }
    },
    onHit(attacker, victim) {
      if (!matchActive) return;
      if (attacker?.person) {
        const e = ensureMvpEntry(attacker.person);
        if (e) { e.hits++; e.pts += 1.0; }
      }
      if (victim) {
        pushWear('board', victim.x, victim.y, 12 + Math.random() * 8);
      }
    },
    onGoal(team, scorer, helper, isOneTimer, isOT, _clockRem, score) {
      if (!matchActive) return;
      saveStreak = 0;
      if (team === lastGoalTeam) unanswered++;
      else { lastGoalTeam = team; unanswered = 1; }
      surgeTeam = unanswered >= 2 ? team : -1;
      updateSurgePill();

      if (scorer) {
        const e = ensureMvpEntry(scorer);
        if (e) { e.g++; e.pts += (isOT ? 6 : 4) + (isOneTimer ? 1 : 0); }
        const sk = String(scorer.uid);
        skaterGoals[sk] = (skaterGoals[sk] || 0) + 1;
        const cName = global.League?.clubs?.[scorer.club]?.name || '';
        const sc = stats.scorers[sk] || (stats.scorers[sk] = { name: scorer.name, club: cName, g: 0, a: 0, mvp: 0 });
        sc.g++;
        if (skaterGoals[sk] === 3) {
          global.PocketPuckAudio?.cue?.('hattrick');
          richTicker('HAT-TRICK! ' + scorer.name.toUpperCase() + '!', 'HAT-TRICK', 'goal');
          if (team === 0) unlockBadge('hattrick');
        }
      }
      if (helper) {
        const e = ensureMvpEntry(helper);
        if (e) { e.a++; e.pts += 2.2; }
        const hk = String(helper.uid);
        const cName = global.League?.clubs?.[helper.club]?.name || '';
        const hc = stats.scorers[hk] || (stats.scorers[hk] = { name: helper.name, club: cName, g: 0, a: 0, mvp: 0 });
        hc.a++;
      }
      if (isOT && team === 0) {
        richTicker('SUDDEN DEATH WINNER!', 'OT WINNER', 'goal');
      } else if (score && score[0] === score[1] && maxDeficit >= 2) {
        richTicker('COMEBACK LEVELLED!', 'TIED!', 'goal');
      } else if (surgeTeam === team) {
        richTicker((global.League?.club?.(team)?.name || 'TEAM').toUpperCase() + ' ON FIRE · ' + unanswered + ' STRAIGHT!', 'ON FIRE', 'goal');
      }
    },
    onMatchFinish(score, isOT, _c0, _c1, _players, _gkStats, _passStats, _goalLog, fixtureLabel) {
      matchActive = false;
      hideFatigueHint();
      surgeTeam = -1;
      updateSurgePill();

      const won = score && score[0] > score[1];
      const lost = score && score[0] < score[1];
      stats.totalMatches++;
      if (isOT) {
        if (won) {
          stats.otWins++;
          unlockBadge('ot_hero');
          if (otElapsed > 0 && (stats.records.fastestOtSec === null || otElapsed < stats.records.fastestOtSec)) {
            stats.records.fastestOtSec = Math.round(otElapsed * 10) / 10;
          }
        } else if (lost) {
          stats.otLosses++;
        }
      }
      if (isAllStarMatch) {
        stats.allStarPlayed++;
        if (won) stats.allStarWins++;
        isAllStarMatch = false;
      }
      if (won && maxDeficit >= 2) unlockBadge('comeback');
      if (won && score && score[1] === 0) unlockBadge('shutout');
      if (stats.totalMatches >= 10) unlockBadge('ironman');

      // Pick Match MVP
      const list = Object.values(mvpScores).sort((a, b) => b.pts - a.pts);
      if (list.length) {
        const best = list[0];
        const parts = [];
        if (best.g) parts.push(best.g + 'G');
        if (best.a) parts.push(best.a + 'A');
        if (best.sv) parts.push(best.sv + 'SV');
        if (best.hits) parts.push(best.hits + 'H');
        const cName = global.League?.clubs?.[best.person.club]?.name || '';
        lastMvp = {
          name: best.person.name,
          club: cName,
          line: parts.join(' · ') || 'Clutch effort',
          fixture: fixtureLabel || 'Pond match'
        };
        stats.mvpCount++;
        const mk = String(best.person.uid);
        const winner = stats.scorers[mk] || (stats.scorers[mk] = {name:best.person.name,club:cName,g:0,a:0,mvp:0});
        winner.mvp = (winner.mvp || 0) + 1;
        stats.recentMvps.unshift(lastMvp);
        stats.recentMvps = stats.recentMvps.slice(0, 6);
      }
      saveStats();
    },
    onResultsOpen() {
      renderMvpIntoResults();
    },
    getSurgeTeam() { return surgeTeam; },
    getWearEvents() { return wearEvents; },
    getStats() { return stats; }
  };

  function boot() {
    injectModeButtons();
    injectSettingsToggle();
    updateSurgePill();
    ensureFatigueHint();

    const seasonBody = document.getElementById('seasonBody');
    if (seasonBody) {
      const sob = new MutationObserver(() => injectCareerExtras());
      sob.observe(seasonBody, { childList: true });
    }
    const mo = new MutationObserver(() => {
      if (document.body.classList.contains('state-match-finished')) {
        renderMvpIntoResults();
      } else if (document.body.classList.contains('state-main-menu')) {
        injectModeButtons();
        hideFatigueHint();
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
