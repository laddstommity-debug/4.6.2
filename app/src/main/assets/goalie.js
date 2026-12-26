'use strict';

/**
 * Pocket Puck v2.7 — Goalkeeper Overhaul, Animation States, Equipment Regions & Rebound Physics.
 *
 * Design principles:
 *  - Identical baseline physics for both teams' goalkeepers (no invisible force-fields or speed cheats).
 *  - Difficulty scales reaction timing, intercept prediction, save selection & catch certainty ONLY.
 *  - Strict post-release shot reaction (never peeks at shooter's future aim target pre-release).
 *  - Separate local-space equipment collision regions (glove, blocker, stick, left/right pads, chest).
 *  - Momentum-based rebound retention with per-impact debouncing & power-shot recoil/recovery.
 *  - Clean GOALKEEPER_CONTROLLED hold + teammate/safe-board distribution & human Pass influence.
 */
(function initGoalieSystem(global) {
  const CFG = global.GAME_CONFIG;
  const W = CFG.rink.width;
  const H = CFG.rink.height;
  const GW = CFG.rink.goalWidth;

  const GOALIE_STATES = Object.freeze({
    IDLE: 'IDLE',
    READY: 'READY',
    TRACKING: 'TRACKING',
    SHUFFLE_LEFT: 'SHUFFLE_LEFT',
    SHUFFLE_RIGHT: 'SHUFFLE_RIGHT',
    BUTTERFLY: 'BUTTERFLY',
    PAD_SAVE: 'PAD_SAVE',
    GLOVE_SAVE: 'GLOVE_SAVE',
    BLOCKER_SAVE: 'BLOCKER_SAVE',
    STICK_SAVE: 'STICK_SAVE',
    DIVE_LEFT: 'DIVE_LEFT',
    DIVE_RIGHT: 'DIVE_RIGHT',
    SPRAWLED: 'SPRAWLED',
    SMOTHER: 'SMOTHER',
    HOLDING_PUCK: 'HOLDING_PUCK',
    DISTRIBUTING: 'DISTRIBUTING',
    RECOVERING: 'RECOVERING',
    CONCEDED: 'CONCEDED',
    CELEBRATING: 'CELEBRATING',
  });

  const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
  const len = Math.hypot;
  const lerp = (a, b, t) => a + (b - a) * t;

  let nextImpactCounter = 1;
  let humanTeamId = 0;

  // Slapshot Pines 4.2: subtle club-specific keeper style tendencies (never alters reaction time / speed caps)
  const CLUB_KEEPER_STYLES = Object.freeze({
    Balanced:      { label: 'Balanced',      pred: 0,     dive: 0,     bf: 0,     ext: 0,     cat: 0,     reb: 0 },
    Counterattack: { label: 'Aggressive',    pred: 0.03,  dive: 0.08,  bf: -0.05, ext: 0.06,  cat: -0.03, reb: -0.04 },
    Physical:      { label: 'Butterfly',     pred: -0.02, dive: -0.06, bf: 0.11,  ext: -0.02, cat: -0.02, reb: 0.09 },
    Aggressive:    { label: 'Challenger',    pred: 0.04,  dive: 0.10,  bf: -0.04, ext: 0.07,  cat: -0.05, reb: -0.05 },
    Defensive:     { label: 'Rebound Pro',   pred: 0.03,  dive: -0.05, bf: 0.07,  ext: 0.02,  cat: 0.04,  reb: 0.12 },
    Possession:    { label: 'Glove-First',   pred: 0.02,  dive: -0.02, bf: -0.03, ext: 0.04,  cat: 0.10,  reb: 0.04 },
    'Fast breaks': { label: 'Reflex Dive',   pred: 0.02,  dive: 0.09,  bf: -0.03, ext: 0.08,  cat: 0.02,  reb: -0.04 },
    Technical:     { label: 'Butterfly Pro', pred: 0.04,  dive: -0.02, bf: 0.09,  ext: 0.03,  cat: 0.05,  reb: 0.06 },
  });

  function applyClubStyle(base, team) {
    const styleKey = (global.League && typeof global.League.club === 'function' && global.League.club(team)?.style) || 'Balanced';
    const mod = CLUB_KEEPER_STYLES[styleKey] || CLUB_KEEPER_STYLES.Balanced;
    return {
      reactMin: base.reactMin,
      reactMax: base.reactMax,
      predFactor: clamp(base.predFactor + mod.pred, 0.15, 0.92),
      diveWillingness: clamp(base.diveWillingness + mod.dive, 0.08, 0.72),
      butterflySkill: clamp(base.butterflySkill + mod.bf, 0.15, 0.88),
      extendSkill: clamp(base.extendSkill + mod.ext, 0.25, 0.96),
      catchSkill: clamp(base.catchSkill + mod.cat, 0.35, 0.88),
      reboundControl: clamp(base.reboundControl + mod.reb, 0.25, 0.90),
      styleLabel: mod.label,
    };
  }

  // Difficulty skill coefficients for goalkeeper cognition (identical physics for both teams)
  function getGoalieProfile(difficulty, team) {
    const gc = CFG.goalie;
    if (team === humanTeamId) {
      const r = gc.reactionSec.humanBaseline;
      return applyClubStyle({
        reactMin: r[0], reactMax: r[1],
        predFactor: 0.58,
        diveWillingness: 0.34,
        butterflySkill: 0.48,
        extendSkill: 0.62,
        catchSkill: 0.65,
        reboundControl: 0.55,
      }, team);
    }
    const idx = clamp(difficulty | 0, 0, 3);
    if (idx === 0) {
      return applyClubStyle({
        reactMin: gc.reactionSec.casual[0], reactMax: gc.reactionSec.casual[1],
        predFactor: 0.24,
        diveWillingness: 0.14,
        butterflySkill: 0.24,
        extendSkill: 0.36,
        catchSkill: 0.46,
        reboundControl: 0.34,
      }, team);
    }
    if (idx === 1) {
      return applyClubStyle({
        reactMin: gc.reactionSec.normal[0], reactMax: gc.reactionSec.normal[1],
        predFactor: 0.44,
        diveWillingness: 0.28,
        butterflySkill: 0.42,
        extendSkill: 0.56,
        catchSkill: 0.58,
        reboundControl: 0.48,
      }, team);
    }
    if (idx === 2) {
      return applyClubStyle({
        reactMin: gc.reactionSec.competitive[0], reactMax: gc.reactionSec.competitive[1],
        predFactor: 0.66,
        diveWillingness: 0.44,
        butterflySkill: 0.60,
        extendSkill: 0.76,
        catchSkill: 0.70,
        reboundControl: 0.64,
      }, team);
    }
    return applyClubStyle({
      reactMin: gc.reactionSec.expert[0], reactMax: gc.reactionSec.expert[1],
      predFactor: 0.84,
      diveWillingness: 0.60,
      butterflySkill: 0.76,
      extendSkill: 0.90,
      catchSkill: 0.80,
      reboundControl: 0.78,
    }, team);
  }

  function createEmptyTeamStats() {
    return {
      shotsFaced: 0,
      goalsConceded: 0,
      totalSaves: 0,
      catches: 0,
      reboundSaves: 0,
      divingSaves: 0,
      successfulDistributions: 0,
    };
  }

  function createMatchStats() {
    return {
      teams: [createEmptyTeamStats(), createEmptyTeamStats()],
      pendingDist: [null, null], // { team, timer }
    };
  }

  function makePose() {
    return {
      butterfly: 0,
      gloveExtend: 0,
      blockerExtend: 0,
      stickSweep: 0,
      padFlare: 0,
      diveRoll: 0,
      diveDir: 0,
      crouch: 0,
      recoil: 0,
      celebrate: 0,
      slump: 0,
      holdTuck: 0,
      shuffleCycle: 0,
    };
  }

  function initGoalieState(p) {
    if (!p) return null;
    const ownGoalX = p.team === 0 ? 0 : W;
    const sign = p.team === 0 ? 1 : -1;
    p.gk = {
      state: GOALIE_STATES.IDLE,
      stateTimer: 0,
      stateDuration: 0,
      facingAngle: p.team === 0 ? 0 : Math.PI,
      targetX: ownGoalX + sign * 24,
      targetY: H * 0.5,
      predX: ownGoalX + sign * 24,
      predY: H * 0.5,
      interceptX: ownGoalX + sign * 24,
      interceptY: H * 0.5,
      interceptEta: 99,
      shotPredX1: 0,
      shotPredY1: 0,
      shotPredX2: 0,
      shotPredY2: 0,
      hasShotRay: false,
      reactTimer: 0,
      lastShotStamp: 0,
      diveCooldown: 0,
      diveDir: 0,
      saveCooldown: 0,
      saveDirY: 0,
      reboundCooldown: 0,
      lastPuckImpactId: -1,
      impactDebounce: 0,
      lastSaveType: '',
      lastSaveEquip: '',
      lastSaveTimer: 0,
      controlTimer: 0,
      controlTargetDuration: 1.0,
      humanPassRequested: false,
      humanPassAimX: 0,
      humanPassAimY: 0,
      recoilSlideTimer: 0,
      pose: makePose(),
    };
    return p.gk;
  }

  function ensureGK(p) {
    if (!p) return null;
    return p.gk || initGoalieState(p);
  }

  function resetAll(players, hTeamId = 0) {
    humanTeamId = hTeamId === 1 ? 1 : 0;
    nextImpactCounter = 1;
    if (!players) return;
    for (let i = 0; i < players.length; i++) {
      const p = players[i];
      if (p.role === 'goalie') initGoalieState(p);
    }
  }

  function setState(p, nextState, duration = 0) {
    const gk = ensureGK(p);
    if (!gk) return;
    gk.state = nextState;
    gk.stateTimer = duration;
    gk.stateDuration = duration;
  }

  function isCommittedSaveState(st) {
    return st === GOALIE_STATES.DIVE_LEFT
      || st === GOALIE_STATES.DIVE_RIGHT
      || st === GOALIE_STATES.SPRAWLED
      || st === GOALIE_STATES.SMOTHER
      || st === GOALIE_STATES.HOLDING_PUCK
      || st === GOALIE_STATES.DISTRIBUTING
      || st === GOALIE_STATES.CONCEDED
      || st === GOALIE_STATES.CELEBRATING;
  }

  /**
   * Called strictly AFTER a shot is released (`executeShot`).
   * Never reads aim target before release! Sets reaction countdown using difficulty profile.
   */
  function notifyShotReleased(shooter, puck, players, difficulty) {
    if (!shooter || !puck || !players) return;
    const speed = len(puck.vx, puck.vy);
    if (speed < 180) return;
    puck.impactId = nextImpactCounter++;
    puck.isReboundShot = false;

    for (let i = 0; i < players.length; i++) {
      const g = players[i];
      if (g.role !== 'goalie' || g.team === shooter.team) continue;
      const gk = ensureGK(g);
      const prof = getGoalieProfile(difficulty, g.team);
      const dist = len(puck.x - g.x, puck.y - g.y);
      // Close-in shots shorten reaction slightly due to urgent visual cue, still always >= reactMin * 0.72
      const urgencyScale = dist < 130 ? 0.76 : dist > 360 ? 1.05 : 1.0;
      const delay = lerp(prof.reactMin, prof.reactMax, Math.random()) * urgencyScale;
      const reversing=(puck.y-g.y)*g.vy < -480 && Math.abs(g.vy)>48;
      gk.reactTimer = Math.max(.06,delay+(reversing?.038:0));
      gk.diveRoll=Math.random();
      gk.lastShotStamp = puck.impactId;
      gk.hasShotRay = false;
    }
  }

  function computePredictedIntercept(g, puck, prof) {
    const gk = ensureGK(g);
    const ownGoalX = g.team === 0 ? 0 : W;
    const sign = g.team === 0 ? 1 : -1;
    const vx = puck.vx, vy = puck.vy;
    const spd = len(vx, vy);

    if (puck.owner || spd < 45) {
      gk.hasShotRay = false;
      gk.interceptEta = 99;
      return { headingToNet: false, yAtPlane: H * 0.5, eta: 99 };
    }

    const movingTowardGoal = (g.team === 0 && vx < -35) || (g.team === 1 && vx > 35);
    if (!movingTowardGoal) {
      gk.hasShotRay = false;
      gk.interceptEta = 99;
      return { headingToNet: false, yAtPlane: clamp(puck.y, H * 0.5 - 48, H * 0.5 + 48), eta: 99 };
    }

    // Intercept at goalie's x-plane (or crease face)
    const planeX = clamp(g.x, 12, W - 12);
    const dxToPlane = planeX - puck.x;
    if ((dxToPlane * vx) <= 0) {
      gk.hasShotRay = false;
      gk.interceptEta = 99;
      return { headingToNet: false, yAtPlane: clamp(puck.y, H * 0.5 - 48, H * 0.5 + 48), eta: 99 };
    }

    const rawT = dxToPlane / vx;
    // Account lightly for ice drag and difficulty prediction precision
    const effectiveT = rawT * (1 + CFG.shot.puckFriction * rawT * 0.35);
    const rawY = puck.y + vy * rawT;
    const noiseAmp = (1 - prof.predFactor) * clamp(rawT * 38, 2, 22);
    const estY = lerp(puck.y, rawY, 0.35 + 0.65 * prof.predFactor) + (Math.sin(g.id * 7 + puck.x * 0.03) * noiseAmp);

    // Check if shot trajectory intersects goal mouth at goal line
    const lineT = (ownGoalX - puck.x) / vx;
    const yAtGoalLine = puck.y + vy * lineT;
    const onGoalFrame = lineT > 0 && lineT < 1.35 && Math.abs(yAtGoalLine - H * 0.5) <= (GW * 0.5 + 14);

    gk.interceptX = planeX;
    gk.interceptY = clamp(estY, H * 0.5 - 52, H * 0.5 + 52);
    gk.interceptEta = effectiveT;
    gk.shotPredX1 = puck.x;
    gk.shotPredY1 = puck.y;
    gk.shotPredX2 = ownGoalX;
    gk.shotPredY2 = clamp(yAtGoalLine, 20, H - 20);
    gk.hasShotRay = onGoalFrame || spd > 220;

    return {
      headingToNet: onGoalFrame || (spd > 240 && Math.abs(estY - H * 0.5) <= GW * 0.5 + 24),
      yAtPlane: gk.interceptY,
      eta: effectiveT,
      yAtGoalLine,
    };
  }

  /**
   * Computes geometrically honest angle-based crease positioning.
   * Covers near post on wide angles, steps out on central shots, never reads aim pre-release.
   */
  function computeAngleTarget(g, puck, players) {
    const gc = CFG.goalie.crease;
    const ownGoalX = g.team === 0 ? 0 : W;
    const sign = g.team === 0 ? 1 : -1;

    const threatX = puck.owner ? puck.owner.x : puck.x;
    const threatY = puck.owner ? puck.owner.y : puck.y;
    const dx = Math.max(8, (threatX - ownGoalX) * sign);
    const dy = threatY - H * 0.5;
    const dist = len(dx, dy);
    const angle = Math.atan2(dy, dx);
    const absAngle = Math.abs(angle);

    // Shade towards centre only if a visible weak-side attacker threatens a feed.
    const weakSide=dx<240 && Math.abs(dy)>45 && puck.owner?.team===1-g.team &&
      players.some(o=>o.team!==g.team && o!==puck.owner && o.role==='skater' &&
        o.status==='normal' && Math.abs(o.x-ownGoalX)<175 && (o.y-H*.5)*dy<0);
    // Wide-angle attack near goal line/wing -> hug near post tightly (leaving cross-crease far-post realistic)
    if (absAngle > 0.86 || (dx < 82 && Math.abs(dy) > 74)) {
      const postSign = dy >= 0 ? 1 : -1;
      return {
        x: ownGoalX + sign * gc.xOffsetMin,
        y: H * 0.5 + postSign * (weakSide?.86:1) * clamp(Math.abs(dy) * 0.52, 26, gc.yLimit - 8),
        inDanger: dist < gc.dangerZoneDist,
        wideAngle: true,
        facing: Math.atan2(threatY - g.y, threatX - g.x),
      };
    }

    // Standard bisector positioning: cut down angle inside crease depth limits
    const distT = clamp((dist - 70) / 260, 0, 1);
    const angleT = clamp(absAngle / 0.86, 0, 1);
    const depth = clamp(LivingRink.keeper(g).depth + lerp(gc.xOffsetMin + 3, gc.xOffsetMax, clamp((1 - angleT * 0.55) * (0.45 + 0.55 * (1 - distT * 0.65)), 0, 1)),gc.xOffsetMin,gc.xOffsetMax);
    const tx = ownGoalX + sign * clamp(depth, gc.xOffsetMin, gc.xOffsetMax);

    // Goal-line to puck projection scaled within crease yLimit
    const ySpan = (weakSide?.78:1) * (dy / Math.max(24, dx)) * depth;
    const ty = clamp(H * 0.5 + ySpan * 0.92 + clamp(dy * 0.08, -14, 14), H * 0.5 - gc.yLimit, H * 0.5 + gc.yLimit);

    // Determine danger state from puck distance, opponent possession, or visible wind-up posture
    const oppThreat = !!(puck.owner && puck.owner.team !== g.team);
    const windUpThreat = !!(oppThreat && (puck.owner.chargeMode === 'shoot' || (puck.owner.chargeRatio || 0) > 0.15));
    const inDanger = dist < gc.dangerZoneDist || oppThreat || windUpThreat || (!puck.owner && len(puck.vx, puck.vy) > 220 && ((g.team === 0 && puck.vx < 0) || (g.team === 1 && puck.vx > 0)));

    return {
      x: tx,
      y: ty,
      inDanger,
      wideAngle: false,
      facing: Math.atan2(threatY - g.y, threatX - g.x),
    };
  }

  function updatePoseInterpolation(p, dt, isMenuIdle) {
    const gk = ensureGK(p);
    const pose = gk.pose;
    const st = gk.state;
    const nowSec = gk.stateTimer;
    // Blend the dive for both the renderer and the equipment footprints.
    const diving=st===GOALIE_STATES.DIVE_LEFT||st===GOALIE_STATES.DIVE_RIGHT;
    if(diving)pose.visualSide=st===GOALIE_STATES.DIVE_LEFT?-1:1;
    const target=diving||st===GOALIE_STATES.SPRAWLED?1:0;
    pose.visualDive=target+((pose.visualDive||0)-target)*Math.exp(-dt*(diving?10:6.8));
    if(pose.visualDive<.001)pose.visualDive=0;

    let tButterfly = 0;
    let tGlove = 0;
    let tBlocker = 0;
    let tStick = 0;
    let tFlare = 0;
    let tDiveRoll = 0;
    let tCrouch = 0.25;
    let tRecoil = gk.recoilSlideTimer > 0 ? 1 : 0;
    let tCelebrate = 0;
    let tSlump = 0;
    let tHold = 0;

    switch (st) {
      case GOALIE_STATES.IDLE:
        tCrouch = isMenuIdle ? 0.15 : 0.12;
        break;
      case GOALIE_STATES.READY:
      case GOALIE_STATES.TRACKING:
        tCrouch = 0.52;
        break;
      case GOALIE_STATES.SHUFFLE_LEFT:
      case GOALIE_STATES.SHUFFLE_RIGHT:
        tCrouch = 0.58;
        pose.shuffleCycle += dt * 11;
        break;
      case GOALIE_STATES.BUTTERFLY:
        tButterfly = 1;
        tFlare = 1;
        tCrouch = 0.92;
        break;
      case GOALIE_STATES.PAD_SAVE:
        tFlare = 0.88;
        tButterfly = 0.55;
        tCrouch = 0.80;
        break;
      case GOALIE_STATES.GLOVE_SAVE:
        tGlove = 1;
        tCrouch = 0.55;
        break;
      case GOALIE_STATES.BLOCKER_SAVE:
        tBlocker = 1;
        tCrouch = 0.55;
        break;
      case GOALIE_STATES.STICK_SAVE:
        tStick = 1;
        tCrouch = 0.72;
        break;
      case GOALIE_STATES.DIVE_LEFT:
      case GOALIE_STATES.DIVE_RIGHT:
        tDiveRoll = 1;
        tFlare = 0.75;
        tStick = 0.65;
        pose.diveDir = st === GOALIE_STATES.DIVE_LEFT ? -1 : 1;
        break;
      case GOALIE_STATES.SPRAWLED:
        tDiveRoll = 0.72;
        tSlump = 0.45;
        tCrouch = 0.95;
        break;
      case GOALIE_STATES.SMOTHER:
        tButterfly = 0.82;
        tHold = 0.78;
        tCrouch = 0.92;
        break;
      case GOALIE_STATES.HOLDING_PUCK:
        tHold = 1;
        tCrouch = 0.48;
        break;
      case GOALIE_STATES.DISTRIBUTING:
        tStick = 0.85;
        tCrouch = 0.42;
        break;
      case GOALIE_STATES.RECOVERING:
        tCrouch = 0.68;
        tFlare = 0.25;
        break;
      case GOALIE_STATES.CONCEDED:
        tSlump = 1;
        tCrouch = 0.72;
        break;
      case GOALIE_STATES.CELEBRATING:
        tCelebrate = 1;
        tCrouch = 0.1;
        break;
      default:
        break;
    }

    const fastK = 1 - Math.exp(-16 * dt);
    const dropK = 1 - Math.exp(-19 * dt);
    const recK = 1 - Math.exp(-10 * dt);

    pose.butterfly += (tButterfly - pose.butterfly) * (tButterfly > pose.butterfly ? dropK : recK);
    pose.gloveExtend += (tGlove - pose.gloveExtend) * fastK;
    pose.blockerExtend += (tBlocker - pose.blockerExtend) * fastK;
    pose.stickSweep += (tStick - pose.stickSweep) * fastK;
    pose.padFlare += (tFlare - pose.padFlare) * fastK;
    pose.diveRoll += (tDiveRoll - pose.diveRoll) * fastK;
    pose.crouch += (tCrouch - pose.crouch) * fastK;
    pose.recoil += (tRecoil - pose.recoil) * fastK;
    if(p.reactionLeft>0&&p.gesture==='pump'&&st===GOALIE_STATES.HOLDING_PUCK)
      tCelebrate=.48*Math.sin(Math.PI*p.reactionLeft/.68);
    pose.celebrate += (tCelebrate - pose.celebrate) * fastK;
    pose.slump += (tSlump - pose.slump) * recK;
    pose.holdTuck += (tHold - pose.holdTuck) * fastK;
    if (nowSec <= 0 && st === GOALIE_STATES.IDLE) pose.diveDir = 0;
  }

  /**
   * Computes open passing lane & safe board clear target when goalkeeper holds the puck.
   * Respects human PASS request + joystick aim if queued!
   */
  function pickDistributionTarget(g, ctx) {
    const gk = ensureGK(g);
    const { players, difficulty } = ctx;
    const prof = getGoalieProfile(difficulty, g.team);
    const sign = g.team === 0 ? 1 : -1;
    const ownGoalX = g.team === 0 ? 0 : W;

    const mates = players.filter(q => q.team === g.team && q.role === 'skater' && q.status !== 'knockdown');
    const opps = players.filter(q => q.team !== g.team && q.role === 'skater' && q.status !== 'knockdown');

    let bestMate = null, outletX, outletY;
    let bestScore = -999;

    const hasAim = gk.humanPassRequested && len(gk.humanPassAimX, gk.humanPassAimY) > 0.2;
    const aimLen = hasAim ? len(gk.humanPassAimX, gk.humanPassAimY) : 1;
    const aimUx = hasAim ? gk.humanPassAimX / aimLen : 0;
    const aimUy = hasAim ? gk.humanPassAimY / aimLen : 0;

    for (let i = 0; i < mates.length; i++) {
      const m = mates[i];
      const lead=clamp(len(m.x-g.x,m.y-g.y)/CFG.goalie.control.passSpeed,.08,.42);
      const dx = clamp(m.x+m.vx*lead,26,W-26)-g.x, dy = clamp(m.y+m.vy*lead,26,H-26)-g.y;
      const dist = len(dx, dy);
      if (dist < 28) continue;

      // Measure lane clearance from opposing skaters
      let minOppDist = 999;
      for (let j = 0; j < opps.length; j++) {
        const o = opps[j];
        const abx=dx, aby=dy;
        const ab2 = abx * abx + aby * aby || 1;
        const t = clamp(((o.x - g.x) * abx + (o.y - g.y) * aby) / ab2, 0, 1);
        const cx = g.x + abx * t, cy = g.y + aby * t;
        const dLine = Math.min(len(o.x-cx,o.y-cy),len(o.x+o.vx*lead*t-cx,o.y+o.vy*lead*t-cy));
        if (dLine < minOppDist) minOppDist = dLine;
      }

      const laneOpen = minOppDist >= 26;
      let sc = minOppDist * 1.15 - dist * 0.14;
      if ((m.x - ownGoalX) * sign > 85) sc += 26; // Prefer forward outlet
      if (!laneOpen) continue;
      if (hasAim) {
        const align = ((dx / dist) * aimUx + (dy / dist) * aimUy);
        sc += align * 110;
      }
      if (sc > bestScore) {
        bestScore = sc;
        bestMate = m;outletX=g.x+dx;outletY=g.y+dy;
      }
    }

    // If passing lane to teammates is completely clogged, clear safely toward least pressured side board
    if (bestMate && (bestScore > -20 || (gk.humanPassRequested && prof.reboundControl > 0.2))) {
      return { type: 'pass', target: bestMate, tx:outletX, ty:outletY };
    }

    // Safe corner/board clear away from center slot
    const topOppCount = opps.filter(o => o.y < H * 0.5 && Math.abs(o.x - ownGoalX) < 230).length;
    const botOppCount = opps.filter(o => o.y >= H * 0.5 && Math.abs(o.x - ownGoalX) < 230).length;
    let boardSide = topOppCount <= botOppCount ? -1 : 1;
    if (hasAim && Math.abs(aimUy) > 0.3) boardSide = aimUy < 0 ? -1 : 1;
    const clearX = clamp(ownGoalX + sign * 215, 60, W - 60);
    const clearY = boardSide < 0 ? 34 : H - 34;
    return { type: 'clear', target: null, tx: clearX, ty: clearY };
  }

  function requestHumanPass(goalie, aimVec, players) {
    if (!goalie || goalie.role !== 'goalie') return false;
    const gk = ensureGK(goalie);
    gk.humanPassRequested = true;
    if (aimVec && len(aimVec[0], aimVec[1]) > 0.15) {
      gk.humanPassAimX = aimVec[0];
      gk.humanPassAimY = aimVec[1];
    } else {
      gk.humanPassAimX = 0;
      gk.humanPassAimY = 0;
    }
    return true;
  }

  function onGoalScored(scoringTeam, players, matchStats) {
    if (!players) return;
    for (let i = 0; i < players.length; i++) {
      const p = players[i];
      if (p.role !== 'goalie') continue;
      const gk = ensureGK(p);
      p.diveTimer = 0;
      p.status = 'normal';
      p.statusTimer = 0;
      if (p.team !== scoringTeam) {
        setState(p, GOALIE_STATES.CONCEDED, CFG.goalie.personality.concedeSlumpSec);
        gk.concedeTimer = CFG.goalie.personality.concedeSlumpSec;
        if (matchStats && matchStats.teams[p.team]) {
          matchStats.teams[p.team].shotsFaced++;
          matchStats.teams[p.team].goalsConceded++;
        }
      } else {
        setState(p, GOALIE_STATES.CELEBRATING, CFG.goalie.personality.teamGoalCelebrateSec);
        gk.celebrateTimer = CFG.goalie.personality.teamGoalCelebrateSec;
      }
    }
  }

  function updateGoalFreezeAnimations(players, dt) {
    if (!players) return;
    for (let i = 0; i < players.length; i++) {
      const p = players[i];
      if (p.role !== 'goalie') continue;
      const gk = ensureGK(p);
      gk.stateTimer = Math.max(0, gk.stateTimer - dt);
      gk.concedeTimer = Math.max(0, gk.concedeTimer - dt);
      gk.celebrateTimer = Math.max(0, gk.celebrateTimer - dt);
      updatePoseInterpolation(p, dt, false);
    }
  }

  /**
   * Main AI/physics goalkeeper steering hook called from AI.steerPlayer() and game.js update().
   */
  // The renderer and the swept collision model share the same anticipation pose.
  function trackShot(p, puck, dt) {
    const g=p.gk, sign=p.team===0?1:-1;
    const closing=-sign*puck.vx;
    const eta=closing>100 ? (puck.x-p.x)*sign/closing : Infinity;
    let brace=0, reach=0;
    if(!puck.owner && eta>-.055 && eta<.33 && !isCommittedSaveState(g.state)){
      const cross=puck.y+eta*puck.vy;
      const miss=cross-p.y;
      if(Math.abs(cross-H/2)<GW/2+24 && Math.abs(miss)<120){
        brace=clamp((.33-eta)/.16,0,1);
        reach=clamp(miss/44,-1,1)*clamp((.22-eta)/.15,0,1);
      }
    }
    const smooth=(old,val)=> {
      const n=val+((old||0)-val)*Math.exp(-dt*(Math.abs(val)>Math.abs(old||0)?21:9));
      return Math.abs(n)<.002?0:n;
    };
    g.brace=smooth(g.brace,brace);
    g.reach=smooth(g.reach,reach);
  }

  function decideAndSteer(p, ctx, dt) {
    const gk = ensureGK(p);
    const { puck, difficulty, executePassFn, onDistributeFn } = ctx;
    const prof = getGoalieProfile(difficulty, p.team);
    const gc = CFG.goalie;
    const ownGoalX = p.team === 0 ? 0 : W;
    const sign = p.team === 0 ? 1 : -1;

    trackShot(p,puck,dt);
    // Tick timers
    gk.diveCooldown = Math.max(0, gk.diveCooldown - dt);
    gk.saveCooldown = Math.max(0, gk.saveCooldown - dt);
    gk.reboundCooldown = Math.max(0, gk.reboundCooldown - dt);
    gk.impactDebounce = Math.max(0, gk.impactDebounce - dt);
    gk.lastSaveTimer = Math.max(0, gk.lastSaveTimer - dt);
    gk.recoilSlideTimer = Math.max(0, gk.recoilSlideTimer - dt);
    gk.celebrateTimer = Math.max(0, gk.celebrateTimer - dt);
    gk.concedeTimer = Math.max(0, gk.concedeTimer - dt);
    if (gk.impactDebounce <= 0) gk.lastPuckImpactId = -1;

    // Update facing target smoothly toward puck/carrier
    const lookX = puck.owner ? puck.owner.x : puck.x;
    const lookY = puck.owner ? puck.owner.y : puck.y;
    const rawFace = Math.atan2(lookY - p.y, lookX - p.x);
    const baseForward = p.team === 0 ? 0 : Math.PI;
    const relAng = Math.atan2(Math.sin(rawFace - baseForward), Math.cos(rawFace - baseForward));
    gk.facingAngle = baseForward + clamp(relAng, -1.32, 1.32);

    // 1. HOLDING PUCK & DISTRIBUTION LOGIC
    if (puck.owner === p) {
      if (gk.state !== GOALIE_STATES.HOLDING_PUCK && gk.state !== GOALIE_STATES.SMOTHER) {
        setState(p, GOALIE_STATES.HOLDING_PUCK, gc.control.holdMaxSec);
        gk.controlTimer = 0;
        gk.controlTargetDuration = lerp(gc.control.holdNormalMinSec, gc.control.holdNormalMaxSec, Math.random());
      }
      gk.controlTimer += dt;
      const shouldDistribute =
        gk.controlTimer >= gc.control.holdMaxSec
        || (gk.controlTimer >= 0.20 && gk.humanPassRequested)
        || (gk.controlTimer >= gk.controlTargetDuration);

      if (shouldDistribute) {
        const plan = pickDistributionTarget(p, ctx);
        if(plan.type==='clear'&&!gk.humanPassRequested&&gk.controlTimer<gc.control.holdMaxSec-.12){
          gk.controlTargetDuration=Math.min(gc.control.holdMaxSec,gk.controlTimer+.13);
          updatePoseInterpolation(p,dt,false);
          return {tx:p.x,ty:p.y,mult:0,wantSprint:false,angleOverride:gk.facingAngle};
        }
        gk.humanPassRequested = false;
        setState(p, GOALIE_STATES.DISTRIBUTING, 0.24);
        if (plan.type === 'pass' && plan.target) {
          executePassFn(p,plan.target,gc.control.passSpeed,plan.tx,plan.ty);
          if (typeof onDistributeFn === 'function') onDistributeFn(p, plan.target, 'pass');
        } else if (typeof ctx.executeClearFn === 'function') {
          ctx.executeClearFn(p, plan.tx, plan.ty, gc.control.clearSpeed);
          if (typeof onDistributeFn === 'function') onDistributeFn(p, null, 'clear');
        } else {
          // Fallback: pass to nearest skater
          const fallbackMate = ctx.players.find(q => q.team === p.team && q.role === 'skater');
          if (fallbackMate) executePassFn(p, fallbackMate, gc.control.clearSpeed);
        }
        gk.reboundCooldown = 0.25;
      }
      updatePoseInterpolation(p, dt, false);
      return { tx: ownGoalX + sign * 22, ty: clamp(p.y, H * 0.5 - 36, H * 0.5 + 36), mult: 0.35, wantSprint: false, angleOverride: gk.facingAngle };
    }

    // 2. COMMITTED DIVE PROGRESSION -> SPRAWLED -> RECOVERING
    if (gk.state === GOALIE_STATES.DIVE_LEFT || gk.state === GOALIE_STATES.DIVE_RIGHT) {
      gk.stateTimer -= dt;
      if (gk.stateTimer <= 0) {
        p.diveTimer = 0;
        setState(p, GOALIE_STATES.SPRAWLED, gc.dive.slideSec);
      }
      updatePoseInterpolation(p, dt, false);
      return { tx: p.x, ty: p.y, mult: 0, wantSprint: false, angleOverride: gk.facingAngle };
    }
    if (gk.state === GOALIE_STATES.SPRAWLED) {
      gk.stateTimer -= dt;
      if (gk.stateTimer <= 0) {
        setState(p, GOALIE_STATES.RECOVERING, gc.dive.recoverSec);
      }
      updatePoseInterpolation(p, dt, false);
      return { tx: p.x, ty: p.y, mult: 0, wantSprint: false, angleOverride: gk.facingAngle };
    }

    // 3. TIMED ACTION STATES (SMOTHER, DISTRIBUTING, SAVE EXTENSIONS, CELEBRATING, RECOVERING)
    if (gk.stateTimer > 0 && (
      gk.state === GOALIE_STATES.SMOTHER
      || gk.state === GOALIE_STATES.DISTRIBUTING
      || gk.state === GOALIE_STATES.PAD_SAVE
      || gk.state === GOALIE_STATES.GLOVE_SAVE
      || gk.state === GOALIE_STATES.BLOCKER_SAVE
      || gk.state === GOALIE_STATES.STICK_SAVE
      || gk.state === GOALIE_STATES.CELEBRATING
      || gk.state === GOALIE_STATES.CONCEDED
    )) {
      gk.stateTimer -= dt;
      if (gk.stateTimer <= 0) {
        if (gk.state === GOALIE_STATES.GLOVE_SAVE || gk.state === GOALIE_STATES.BLOCKER_SAVE || gk.state === GOALIE_STATES.PAD_SAVE || gk.state === GOALIE_STATES.STICK_SAVE) {
          setState(p, GOALIE_STATES.RECOVERING, 0.22);
        } else {
          setState(p, GOALIE_STATES.READY, 0);
        }
      }
    } else if (gk.state === GOALIE_STATES.BUTTERFLY) {
      gk.stateTimer -= dt;
      if (gk.stateTimer <= 0) {
        setState(p, GOALIE_STATES.RECOVERING, gc.butterfly.recoverSec);
      }
    } else if (gk.state === GOALIE_STATES.RECOVERING) {
      gk.stateTimer -= dt;
      if (gk.stateTimer <= 0) {
        setState(p, GOALIE_STATES.READY, 0);
      }
    }

    // 4. ANGLE-BASED CREASE POSITIONING & POST-RELEASE REACTION
    const anglePos = computeAngleTarget(p, puck, ctx.players);
    gk.reactTimer = Math.max(0, gk.reactTimer - dt);

    // Evaluate incoming shot trajectory strictly after release
    const pred = computePredictedIntercept(p, puck, prof);
    const puckSpd = len(puck.vx, puck.vy);
    const puckInsideCrease = len(puck.x - ownGoalX, puck.y - H * 0.5) < 58;

    // Update perceived crease target when reaction timer allows (no instant teleporting)
    if (gk.reactTimer <= 0) {
      if (pred.headingToNet && !puck.owner && pred.eta < 0.72) {
        gk.targetX = clamp(ownGoalX + sign * clamp(Math.abs(p.x - ownGoalX), gc.crease.xOffsetMin, gc.crease.xOffsetMax), 14, W - 14);
        gk.targetY = clamp(pred.yAtPlane, H * 0.5 - gc.crease.yLimit, H * 0.5 + gc.crease.yLimit);
        gk.predX = gk.targetX;
        gk.predY = gk.targetY;
      } else {
        gk.targetX = anglePos.x;
        gk.targetY = anglePos.y;
        gk.predX = anglePos.x;
        gk.predY = anglePos.y;
      }
    }

    // 5. PRE-IMPACT SAVE COMMITMENT (Butterfly, Glove, Blocker, Stick, Dive, Smother)
    if (
      !puck.owner
      && puck.state !== 'DEAD_PUCK'
      && gk.reactTimer <= 0
      && gk.saveCooldown <= 0
      && !isCommittedSaveState(gk.state)
      && gk.state !== GOALIE_STATES.RECOVERING
      && p.status !== 'knockdown'
    ) {
      if (puckInsideCrease && puckSpd <= gc.save.smotherMaxSpeed && gk.reboundCooldown <= 0 && !puck.lock) {
        // Smother slow loose crease puck
        setState(p, GOALIE_STATES.SMOTHER, gc.save.smotherHoldSec);
      } else if (pred.headingToNet && pred.eta > 0 && pred.eta <= 0.17 && puckSpd >= 260) {
        const dyShot = pred.yAtPlane - p.y;
        const absDy = Math.abs(dyShot);

        // Desperation dive only when shot reaches outside standing equipment reach
        if (absDy >= Math.max(gc.dive.minOffsetY,25+pred.eta*32) && absDy <= gc.dive.maxReachY && puckSpd >= 360 && gk.diveCooldown <= 0 && (gk.diveRoll??1) < clamp(prof.diveWillingness + LivingRink.keeper(p).dive,0,1)) {
          const dDir = dyShot >= 0 ? 1 : -1;
          gk.diveDir = dDir;
          gk.diveCooldown = gc.dive.cooldownSec;
          gk.saveCooldown = 0.25;
          p.diveTimer = gc.dive.commitSec;
          p.diveDirY = dDir;
          p.vy += dDir * gc.dive.pushSpeed;
          p.vx += sign * 12;
          setState(p, dDir < 0 ? GOALIE_STATES.DIVE_LEFT : GOALIE_STATES.DIVE_RIGHT, gc.dive.commitSec);
        } else if (absDy <= 15 && puckSpd >= 360 && puckSpd <= gc.butterfly.maxSpeedTrigger && Math.random() < prof.butterflySkill) {
          // Drop into butterfly for low/central threat
          setState(p, GOALIE_STATES.BUTTERFLY, gc.butterfly.dropSec + gc.butterfly.holdSec);
          gk.saveCooldown = 0.28;
        } else if (pred.eta <= 0.14 && Math.random() < prof.extendSkill) {
          // Directional limb/equipment extension based on shot side relative to goalie facing
          const gloveIsNegY = p.team === 0; // team 0 faces +x -> left hand is -y; team 1 faces -x -> left hand is +y
          const onGloveSide = gloveIsNegY ? (dyShot < -4) : (dyShot > 4);
          if (onGloveSide) {
            setState(p, GOALIE_STATES.GLOVE_SAVE, gc.save.gloveExtendSec);
          } else if (absDy > 8) {
            setState(p, GOALIE_STATES.BLOCKER_SAVE, gc.save.blockerExtendSec);
          } else {
            setState(p, GOALIE_STATES.STICK_SAVE, gc.save.stickExtendSec);
          }
          gk.saveDirY = dyShot >= 0 ? 1 : -1;
          gk.saveCooldown = 0.20;
        } else if (pred.eta <= 0.14) {
          // Reaction triggered too late for proactive extension -> commit cooldown so it doesn't roll every frame
          gk.saveCooldown = 0.18;
        }
      }
    }

    // 6. NON-SAVING LOCOMOTION STATE SELECTION (IDLE / READY / TRACKING / SHUFFLE)
    if (
      gk.state === GOALIE_STATES.IDLE
      || gk.state === GOALIE_STATES.READY
      || gk.state === GOALIE_STATES.TRACKING
      || gk.state === GOALIE_STATES.SHUFFLE_LEFT
      || gk.state === GOALIE_STATES.SHUFFLE_RIGHT
    ) {
      const distY = gk.targetY - p.y;
      if (!anglePos.inDanger && len(lookX - ownGoalX, lookY - H * 0.5) > gc.crease.idleDist) {
        gk.state = GOALIE_STATES.IDLE;
      } else if (Math.abs(distY) > 12) {
        const movingLeft = (p.team === 0 && distY < 0) || (p.team === 1 && distY > 0);
        gk.state = movingLeft ? GOALIE_STATES.SHUFFLE_LEFT : GOALIE_STATES.SHUFFLE_RIGHT;
      } else if (pred.headingToNet || (puck.owner && puck.owner.team !== p.team)) {
        gk.state = GOALIE_STATES.TRACKING;
      } else {
        gk.state = GOALIE_STATES.READY;
      }
    }

    // 7. SPEED & MOBILITY CONSTRAINTS (butterfly cuts lateral mobility!)
    let moveMult = 0.92;
    if (gk.state === GOALIE_STATES.IDLE) moveMult = 0.58;
    else if (gk.state === GOALIE_STATES.BUTTERFLY) moveMult = gc.skating.butterflyMobilityFactor;
    else if (gk.state === GOALIE_STATES.RECOVERING) moveMult = lerp(.85*gc.skating.recoverMobilityFactor,.89,clamp(1-gk.stateTimer/.24,0,1));
    else if (gk.state === GOALIE_STATES.CELEBRATING || gk.state === GOALIE_STATES.CONCEDED) moveMult = 0.2;
    else if (gk.state === GOALIE_STATES.SHUFFLE_LEFT || gk.state === GOALIE_STATES.SHUFFLE_RIGHT) moveMult = 1.06;

    updatePoseInterpolation(p, dt, false);
    return {
      tx: gk.targetX,
      ty: gk.targetY,
      mult: moveMult,
      wantSprint: false,
      angleOverride: gk.facingAngle,
    };
  }

  /**
   * Computes active world-space equipment collision regions for a goalkeeper
   * from their current pose/state (separate torso, glove, blocker, left/right pads, stick).
   */
  function savePose(p,pose){
    const gk=p.gk;
    // Mirror the attempt into local glove/blocker space. Never mutate gk.pose.
    const mirror=p.team===0?1:-1;
    const free=1-clamp((pose.visualDive||0)*3,0,1);
    const reach=(gk?.reach||0)*mirror*free;
    const brace=(gk?.brace||0)*free;
    const turnBack=(gk?.lookBack||0)*mirror*free;
    if(brace || reach){
      const low=brace*(1-Math.abs(reach)*.65);
      pose={...pose,
        butterfly:Math.max(pose.butterfly,low*.82),
        padFlare:Math.max(pose.padFlare,brace*.74),
        crouch:Math.max(pose.crouch,brace*.93),
        gloveExtend:Math.max(pose.gloveExtend,-reach*.96),
        blockerExtend:Math.max(pose.blockerExtend,reach*.96),
        slump:pose.slump*(1-brace)};
    }
    return {reach,brace,turnBack,visual:pose};
  }

  function getEquipmentRegions(g) {
    const gk = ensureGK(g);
    const col = CFG.goalie.collision;
    const {reach,visual:pose}=savePose(g,gk.pose);
    const a = g.angle != null ? g.angle : gk.facingAngle;
    const fu = Math.cos(a), fv = Math.sin(a); // forward unit vector
    const lu = -fv, lv = fu;                  // lateral (+y when facing +x, i.e., blocker/stick side for team 0)

    // Ice-plane footprints. Hands above the ice contribute less than the full sprite silhouette.
    const mirror=g.team===0?1:-1;
    const roll=pose.visualDive||0, side=(pose.visualSide||1)*mirror;
    const slide=roll*side, lean=reach*5+slide*9;
    const span=lerp(col.padHalfSpanStanding,col.padHalfSpanButterfly,Math.max(pose.butterfly,pose.padFlare*.85));
    const region=(id,equip,f,l,r)=>({id,equip,x:g.x+fu*f+lu*l,y:g.y+fv*f+lv*l,r});
    const pad=d=>region(d<0?'padL':'padR','pad',3+pose.butterfly*2,
      d*span + Math.max(0,reach*d)*d*2.5 + (gk.state==='PAD_SAVE'?gk.saveDirY*mirror*3:0)
      -slide*(d===side?4:10),col.padRadius+pose.butterfly*1.2);
    const hand=(d,ext,id)=>region(id,id,5+ext*5,
      d*(9+ext*4.5+pose.padFlare*2.3)+reach*(d*reach>0?2.5:0)+slide*(d===side?19:8),
      lerp(col[id+'Radius'],col[id+'SaveRadius'],ext));
    const blade=4+reach*10+slide*16+pose.stickSweep*(gk.saveDirY||1)*9;
    const chest=region('chest','chest',0,lean,col.torsoRadius+roll*2);
    // A low shot can pass below a raised torso during a partial split.
    // A settled butterfly closes the centre again.
    chest.high=span>11.4 && pose.butterfly<.68 && roll<.25 && Math.abs(blade)>10;
    return [chest,pad(-1),pad(1),hand(-1,pose.gloveExtend,'glove'),
      hand(1,pose.blockerExtend,'blocker'),region('stick','stick',col.stickForward+4+pose.stickSweep*5,
        blade,col.stickRadius+pose.stickSweep*2.2)];
  }

  // Earliest time in [0,1] for a disc relative to a moving, linearly changing circle.
  function entry(x,y,vx,vy,r,dr=0){
    const c=x*x+y*y-r*r, b=x*vx+y*vy-r*dr, a=vx*vx+vy*vy-dr*dr;
    if(c<=0)return 0;
    const disc=b*b-a*c;
    if(disc<0)return Infinity;
    const den=Math.sqrt(disc)-b;
    return den>0 && c<=den ? c/den : Infinity;
  }
  function between(a,b,t){
    return {...b,x:lerp(a.x,b.x,t),y:lerp(a.y,b.y,t),r:lerp(a.r,b.r,t)};
  }
  function sweep(start,end,x,y,dx,dy,t0,t1,ignore){
    let hit=null;
    for(let i=0;i<end.length;i++){
      const a=start[i],b=end[i];
      if(b.id===ignore || (b.high && a.high))continue;
      const rx=x-lerp(a.x,b.x,t0),ry=y-lerp(a.y,b.y,t0);
      const vx=dx-(b.x-a.x)*(t1-t0),vy=dy-(b.y-a.y)*(t1-t0);
      const r=lerp(a.r,b.r,t0)+4.2;
      const t=entry(rx,ry,vx,vy,r,(b.r-a.r)*(t1-t0));
      if(!Number.isFinite(t)|| (hit && hit.t<=t))continue;
      const hx=rx+t*vx,hy=ry+t*vy,d=len(hx,hy);
      const reg=between(a,b,lerp(t0,t1,t));
      hit={t,reg,dx:hx,dy:hy,d,minD:reg.r+4.2,
        approach:-(hx*vx+hy*vy)/Math.max(.00001,d*len(vx,vy))};
    }
    return hit;
  }

  function resolvePuckCollision(g, puck, difficulty, hooks, bestHit) {
    if (!g || !puck || puck.owner || puck.state==='DEAD_PUCK') return false;
    const gk=ensureGK(g),gc=CFG.goalie,prof=getGoalieProfile(difficulty,g.team);
    if ((g.team===0 && puck.x<=0)||(g.team===1 && puck.x>=W))return false;
    if(gk.impactDebounce>0 && puck.impactId!=null && puck.impactId===gk.lastPuckImpactId)return false;
    if(g===puck.lastShooter && puck.shooterGraceTimer>0)return false;
    const speed=len(puck.vx,puck.vy);
    if(!bestHit){
      const regions=getEquipmentRegions(g);
      bestHit=sweep(regions,regions,puck.x,puck.y,0,0,0,1);
    }
    if(!bestHit)return false;
    const awayX = g.team === 0 ? 1 : -1;
    const isReboundShot = !!puck.isReboundShot || puck.state === 'DEFLECTED';
    const isDivingNow = gk.state === GOALIE_STATES.DIVE_LEFT || gk.state === GOALIE_STATES.DIVE_RIGHT || gk.state === GOALIE_STATES.SPRAWLED;
    const isShot = puck.state === 'SHOT_IN_TRANSIT' || speed > CFG.shot.saveSpeedThreshold || !!puck.isReboundShot;

    // 1. Slow loose puck in crease -> SMOTHER / HOLD
    if (!isShot && speed <= gc.save.smotherMaxSpeed) {
      if (gk.reboundCooldown > 0 || puck.lock > 0) return false;
      setState(g, GOALIE_STATES.SMOTHER, gc.save.smotherHoldSec);
      gk.lastSaveType = 'SMOTHER';
      gk.lastSaveEquip = 'glove';
      gk.lastSaveTimer = 1.2;
      gk.controlTimer = 0;
      gk.controlTargetDuration = lerp(gc.control.holdNormalMinSec, gc.control.holdNormalMaxSec, Math.random());
      if (hooks && typeof hooks.onCatch === 'function') {
        hooks.onCatch(g, 'smother', speed, isDivingNow, isReboundShot);
      }
      return true;
    }

    const hitEquip = bestHit.reg.equip || bestHit.reg.id; // 'glove' | 'blocker' | 'stick' | 'pad' | 'chest'

    // A shallow brush can carry on into the net or meet a second piece.
    if(isShot && speed>290 && hitEquip!=='chest' && bestHit.d>=bestHit.minD-.01 &&
       bestHit.approach>0 && bestHit.approach<.42 && !puck.brushed){
      const nx=bestHit.dx/bestHit.d,ny=bestHit.dy/bestHit.d;
      const impulse=Math.max(0,-(puck.vx*nx+puck.vy*ny))*1.23;
      puck.vx=(puck.vx+nx*impulse)*.84;
      puck.vy=(puck.vy+ny*impulse)*.84;
      puck.brushed=bestHit.reg.id;
      puck.brushedTeam=g.team;
      hooks?.onBrush?.(g,hitEquip,speed);
      return true;
    }
    // 2. Clean Glove Catch check (impossible when sprawled or on overwhelming slap-shots >= 780)
    const catchCeiling = gc.save.catchMaxSpeed * (0.82 + 0.24 * prof.catchSkill);
    const canCatch = (hitEquip === 'glove' || (hitEquip==='chest' && speed<420 && bestHit.approach>.78))
      && gk.state !== GOALIE_STATES.SPRAWLED
      && gk.reboundCooldown <= 0
      && speed < gc.save.powerShotUncontrolledSpeed
      && (speed <= catchCeiling && Math.random() < (0.45 + 0.45 * prof.catchSkill));

    if (canCatch) {
      setState(g, GOALIE_STATES.HOLDING_PUCK, gc.control.holdMaxSec);
      gk.pose.gloveExtend = hitEquip==='glove'?.85:0;
      gk.pose.holdTuck = 1.0;
      gk.lastSaveType = hitEquip==='chest'?'CHEST SAVE':isDivingNow?'DIVING CATCH':'GLOVE CATCH';
      gk.lastSaveEquip = hitEquip;
      gk.lastSaveTimer = 1.4;
      gk.controlTimer = 0;
      gk.controlTargetDuration = lerp(gc.control.holdNormalMinSec, gc.control.holdNormalMaxSec, Math.random());
      if (hooks && typeof hooks.onCatch === 'function') {
        hooks.onCatch(g, hitEquip, speed, isDivingNow, isReboundShot);
      }
      return true;
    }

    // 3. Rebound / Deflection Physics with Momentum Retention
    const d = bestHit.d || 0.001;
    let nx = bestHit.dx / d;
    let ny = bestHit.dy / d;
    // Ensure net-facing deflections mostly push outward away from the goal line
    if (nx * awayX < 0.25) {
      nx = awayX * 0.72 + nx * 0.28;
      const nl = len(nx, ny) || 1;
      nx /= nl; ny /= nl;
    }

    const inNx = speed > 0.01 ? puck.vx / speed : -awayX;
    const inNy = speed > 0.01 ? puck.vy / speed : 0;

    // Reflect incoming vector across equipment normal
    const dotIn = inNx * nx + inNy * ny;
    let refX = inNx - 2 * dotIn * nx;
    let refY = inNy - 2 * dotIn * ny;
    // Blend with surface normal & equipment-specific lateral directional tendencies
    if (hitEquip === 'blocker') {
      refX = refX * 0.48 + nx * 0.52;
      refY = refY * 0.65 + Math.sign(bestHit.reg.y - g.y || 1) * 0.35;
    } else if (hitEquip === 'stick') {
      refX = refX * 0.50 + awayX * 0.50;
      refY = refY * 0.68 + (bestHit.reg.y >= g.y ? 0.32 : -0.32);
    } else if (hitEquip === 'pad') {
      refX = refX * 0.42 + nx * 0.58;
      refY = refY * 0.55 + Math.sign(bestHit.reg.y - g.y || (Math.random() < 0.5 ? -1 : 1)) * 0.30;
    } else {
      // Chest / uncontrolled glove absorbs more momentum and drops closer to crease/slot
      refX = awayX * 0.75 + nx * 0.25;
      refY = refY * 0.35 + (Math.random() - 0.5) * 0.40;
    }

    if(hitEquip==='pad'||hitEquip==='blocker'||hitEquip==='stick'){
      const side=Math.sign(bestHit.reg.y-H*.5)||Math.sign(refY)||1;
      refY=lerp(refY,side*.90,prof.reboundControl*.46);
    }
    // Guarantee rebound doesn't accidentally redirect backwards through goalie into own net unless extreme edge graze
    if (refX * awayX < 0.18) refX = awayX * 0.35;
    const rl = len(refX, refY) || 1;
    refX /= rl; refY /= rl;

    // Retention factor by equipment region
    const retKey = hitEquip === 'glove' ? 'gloveDeflect' : hitEquip;
    const range = gc.reboundRetention[retKey] || gc.reboundRetention.pad;
    const retention = lerp(range[0], range[1], 1 - prof.reboundControl * 0.45 + Math.random() * 0.25);

    const baseOutSpeed = clamp(speed * clamp(retention, range[0], range[1]), 115, 560);
    // Add realistic fraction of goalie velocity
    puck.vx = refX * baseOutSpeed + g.vx * 0.32;
    puck.vy = refY * baseOutSpeed + g.vy * 0.38;

    // Push puck cleanly outside colliding equipment region
    puck.x = clamp(bestHit.reg.x + nx * (bestHit.minD + 2.5), 4, W - 4);
    puck.y = clamp(bestHit.reg.y + ny * (bestHit.minD + 2.5), 4, H - 4);

    // Per-shot impact ID & debounce prevents double collision in same shot/substep
    puck.impactId = nextImpactCounter++;
    puck.isReboundShot = true;
    gk.lastPuckImpactId = puck.impactId;
    gk.impactDebounce = gc.collision.impactDebounceSec;
    gk.reboundCooldown = 0.28;

    puck.lock = 0.13;
    puck.state = 'DEFLECTED';
    puck.passTarget = null;
    puck.lastShooter = g;
    puck.shooterGraceTimer = 0.09;

    // Update goalie reaction state & power-shot interactions
    const isPowerShot = speed >= gc.save.powerShotUncontrolledSpeed;
    let saveLabel = 'SAVE!';
    if (isDivingNow) {
      saveLabel = 'DIVING SAVE!';
    } else if (hitEquip === 'blocker') {
      if (!isCommittedSaveState(gk.state)) setState(g, GOALIE_STATES.BLOCKER_SAVE, gc.save.blockerExtendSec);
      saveLabel = 'BLOCKER SAVE!';
    } else if (hitEquip === 'stick') {
      if (!isCommittedSaveState(gk.state)) setState(g, GOALIE_STATES.STICK_SAVE, gc.save.stickExtendSec);
      saveLabel = 'STICK SAVE!';
    } else if (hitEquip === 'pad') {
      if (!isCommittedSaveState(gk.state)) setState(g, GOALIE_STATES.PAD_SAVE, gc.save.padExtendSec);
      saveLabel = gk.pose.butterfly > 0.5 ? 'BUTTERFLY SAVE!' : 'PAD SAVE!';
    } else if (hitEquip === 'glove') {
      if (!isCommittedSaveState(gk.state)) setState(g, GOALIE_STATES.GLOVE_SAVE, gc.save.gloveExtendSec);
      saveLabel = 'GLOVE SAVE!';
    } else {
      saveLabel = isPowerShot ? 'BIG SAVE!' : 'CHEST SAVE!';
    }

    if (isPowerShot) {
      // High-velocity shot knocks goalie backward, sprays snow, and forces short recovery scramble
      g.vx -= awayX * gc.save.powerRecoilSlide;
      g.vy += (bestHit.reg.y - g.y >= 0 ? 1 : -1) * 36;
      gk.recoilSlideTimer = gc.save.equipmentRecoilSec;
      if (!isDivingNow) {
        setState(g, GOALIE_STATES.RECOVERING, gc.save.powerRecoverSec);
      }
      saveLabel = isDivingNow ? 'DESPERATION SAVE!' : 'HEAVY SAVE!';
    }

    gk.lastSaveType = saveLabel;
    gk.lastSaveEquip = hitEquip;
    gk.lastSaveTimer = 1.3;
    gk.saveDirY = bestHit.reg.y >= g.y ? 1 : -1;

    if (hooks && typeof hooks.onDeflect === 'function') {
      hooks.onDeflect(g, hitEquip, speed, isDivingNow, isReboundShot, saveLabel, bestHit.reg.x, bestHit.reg.y);
    }
    return true;
  }

  global.PocketPuckGoalie = {
    GOALIE_STATES,
    createMatchStats,
    initGoalieState,
    resetAll,
    notifyShotReleased,
    requestHumanPass,
    onGoalScored,
    updateGoalFreezeAnimations,
    decideAndSteer,
    entry,sweep,between,savePose,getEquipmentRegions,
    resolvePuckCollision,
    updatePoseInterpolation,
  };
})(typeof window !== 'undefined' ? window : globalThis);
