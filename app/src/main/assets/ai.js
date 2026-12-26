'use strict';

/**
 * Pocket Puck v2.6 — Intelligent Team AI & Tactical Positioning System.
 *
 * Architecture:
 *  - Strategic evaluation runs at ~10 Hz (CFG.ai.decisionIntervalSec) per team.
 *  - Physical steering & collision-avoidance run smoothly every physics frame.
 *  - Team-level role assignment with hysteresis prevents double-chasing & flip-flopping.
 *  - Tactical team profiles are independent of difficulty (neutral defaults today; ready for 8 teams).
 *  - Difficulty affects cognition & execution ONLY (reaction time, prediction, positioning, decision quality).
 *  - Zero per-frame allocations inside the hot loop via pre-allocated brains and candidate buffers.
 */
(function initAI(global) {
  const CFG = global.GAME_CONFIG;
  const W = CFG.rink.width;
  const H = CFG.rink.height;
  const GW = CFG.rink.goalWidth;

  const AI_STATES = Object.freeze({
    ATTACK_WITH_PUCK: 'ATTACK_WITH_PUCK',
    SUPPORT_ATTACK: 'SUPPORT_ATTACK',
    CREATE_SPACE: 'CREATE_SPACE',
    RECEIVE_PASS: 'RECEIVE_PASS',
    PURSUE_PUCK: 'PURSUE_PUCK',
    INTERCEPT: 'INTERCEPT',
    PRESSURE_CARRIER: 'PRESSURE_CARRIER',
    DEFEND_GOAL: 'DEFEND_GOAL',
    MARK_OPPONENT: 'MARK_OPPONENT',
    COVER_PASSING_LANE: 'COVER_PASSING_LANE',
    POSITION_FOR_REBOUND: 'POSITION_FOR_REBOUND',
    RECOVER_POSITION: 'RECOVER_POSITION',
    RECOVER_STAMINA: 'RECOVER_STAMINA',
    INCAPACITATED: 'INCAPACITATED',
  });

  const AI_ROLES = Object.freeze({
    GOALIE: 'GOALIE',
    PUCK_CARRIER: 'PUCK_CARRIER',
    SUPPORTING_SKATER: 'SUPPORTING_SKATER',
    PRIMARY_DEFENDER: 'PRIMARY_DEFENDER',
    SECONDARY_DEFENDER: 'SECONDARY_DEFENDER',
    LOOSE_CHASER: 'LOOSE_CHASER',
    LOOSE_SUPPORT: 'LOOSE_SUPPORT',
  });

  const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
  const len = Math.hypot;

  function distToSegment(px, py, ax, ay, bx, by) {
    const abx = bx - ax, aby = by - ay;
    const ab2 = abx * abx + aby * aby;
    if (ab2 < 0.0001) return len(px - ax, py - ay);
    const t = clamp(((px - ax) * abx + (py - ay) * aby) / ab2, 0, 1);
    const cx = ax + abx * t, cy = ay + aby * t;
    return len(px - cx, py - cy);
  }

  function pointProjT(px, py, ax, ay, bx, by) {
    const abx = bx - ax, aby = by - ay;
    const ab2 = abx * abx + aby * aby;
    if (ab2 < 0.0001) return 0;
    return ((px - ax) * abx + (py - ay) * aby) / ab2;
  }

  const brains = new WeakMap();
  const brainList = [];
  const teamTactics = [
    Object.assign({}, CFG.tactics.neutral),
    Object.assign({}, CFG.tactics.neutral),
  ];
  const teamState = [
    { decisionTimer: 0, roleLockTimer: 0, primaryId: -1, carrierId: -1, lastMode: 'loose' },
    { decisionTimer: 0.05, roleLockTimer: 0, primaryId: -1, carrierId: -1, lastMode: 'loose' },
  ];
  const reboundCtx = {
    active: false, timer: 0, attackingTeam: -1, targetGoalX: 0, targetGoalY: H / 2, shooter: null,
  };
  const goalieReactTimers = [0, 0];
  const goalieTargetY = [H / 2, H / 2];

  // Reusable candidate support slots (zero GC)
  const supportCandidates = Array.from({ length: 16 }, () => ({ x: 0, y: 0, score: 0 }));

  let globalPlayersRef = [];
  let humanTeamId = 0;
  let opponentTeamId = 1;

  function makeBrain(p, idx) {
    return {
      id: idx,
      player: p,
      team: p.team,
      state: p.role === 'goalie' ? AI_STATES.DEFEND_GOAL : AI_STATES.RECOVER_POSITION,
      role: p.role === 'goalie' ? AI_ROLES.GOALIE : AI_ROLES.LOOSE_SUPPORT,
      targetX: p.x,
      targetY: p.y,
      mult: 1.0,
      wantSprint: false,
      predX: p.x,
      predY: p.y,
      shotTargetX: p.team === 0 ? W : 0,
      shotTargetY: H / 2,
      shotScore: 0,
      passLaneScore: 0,
      passTarget: null,
      reactionTimer: 0,
      pendingAction: null, // null | { type: 'shoot'|'pass'|'check'|'poke', tx, ty, chargeRatio, checkTier, target }
      targetLockTimer: 0,
      targetScore: -999,
      feintDir: Math.random() < 0.5 ? 1 : -1,
      feintTimer: 0,
      passLoopTimer: 0,
      stuckTimer: 0,
      lastCheckX: p.x,
      lastCheckY: p.y,
      unstuckTimer: 0,
      unstuckX: 0,
      unstuckY: 0,
      stuckCount: 0,
      lastDecisionScores: { shoot: 0, pass: 0, drive: 0, evade: 0, check: 0, poke: 0, interceptTime: 0 },
      lastErrorOffsetX: 0,
      lastErrorOffsetY: 0,
      errorRefreshTimer: 0,
    };
  }

  function getBrain(p) {
    return brains.get(p) || null;
  }

  function reset(players, hTeamId = 0) {
    humanTeamId = hTeamId === 1 ? 1 : 0;
    opponentTeamId = 1 - humanTeamId;
    globalPlayersRef = players;
    brainList.length = 0;
    for (let i = 0; i < players.length; i++) {
      const b = makeBrain(players[i], i);
      brains.set(players[i], b);
      brainList.push(b);
    }
    teamState[0].decisionTimer = 0; teamState[0].roleLockTimer = 0; teamState[0].primaryId = -1; teamState[0].carrierId = -1; teamState[0].lastMode = 'loose';
    teamState[1].decisionTimer = 0.04; teamState[1].roleLockTimer = 0; teamState[1].primaryId = -1; teamState[1].carrierId = -1; teamState[1].lastMode = 'loose';
    reboundCtx.active = false; reboundCtx.timer = 0; reboundCtx.attackingTeam = -1; reboundCtx.shooter = null;
    goalieReactTimers[0] = 0; goalieReactTimers[1] = 0;
    goalieTargetY[0] = H / 2; goalieTargetY[1] = H / 2;
  }

  function setTeamTactics(team, profile) {
    if (team !== 0 && team !== 1) return;
    teamTactics[team] = Object.assign({}, CFG.tactics.neutral, profile);
  }

  function getDiffProfile(difficulty, team) {
    if (team === humanTeamId && CFG.ai.humanTeamBaseline) {
      return CFG.ai.humanTeamBaseline;
    }
    const arr = CFG.ai.difficulties;
    return arr[clamp(difficulty | 0, 0, arr.length - 1)] || arr[1];
  }

  function randReaction(diff) {
    return diff.reactionMinSec + Math.random() * (diff.reactionMaxSec - diff.reactionMinSec);
  }

  function notifyShot(shooter, targetX, targetY, speed) {
    if (!shooter || speed < 290) return;
    reboundCtx.active = true;
    reboundCtx.timer = CFG.ai.reboundWindowSec;
    reboundCtx.attackingTeam = shooter.team;
    reboundCtx.targetGoalX = targetX;
    reboundCtx.targetGoalY = targetY;
    reboundCtx.shooter = shooter;
    // Trigger immediate evaluation on next tick so teammates react to the shot
    teamState[0].decisionTimer = Math.min(teamState[0].decisionTimer, 0.02);
    teamState[1].decisionTimer = Math.min(teamState[1].decisionTimer, 0.02);
  }

  function notifyGoalieSave(goalie, puck) {
    if (!goalie || !puck) return;
    reboundCtx.active = true;
    reboundCtx.timer = CFG.ai.reboundWindowSec * 1.15;
    reboundCtx.attackingTeam = 1 - goalie.team;
    reboundCtx.targetGoalX = goalie.team === 0 ? 0 : W;
    reboundCtx.targetGoalY = goalie.y;
    reboundCtx.shooter = null;
    teamState[0].decisionTimer = Math.min(teamState[0].decisionTimer, 0.02);
    teamState[1].decisionTimer = Math.min(teamState[1].decisionTimer, 0.02);
  }

  function notifyPass(passer, receiver) {
    if (!passer || !receiver) return;
    const rb = getBrain(receiver);
    if (rb) rb.passLoopTimer = CFG.ai.passLoopCooldownSec;
    const pb = getBrain(passer);
    if (pb) {
      pb.pendingAction = null;
      pb.reactionTimer = 0;
    }
    if (global.PocketPuckPassing) {
      global.PocketPuckPassing.registerPassEvent(passer, receiver);
    }
    teamState[passer.team].decisionTimer = 0;
  }

  function notifyPossessionChange(newOwner, oldOwner, reason) {
    if (oldOwner) {
      const ob = getBrain(oldOwner);
      if (ob) { ob.pendingAction = null; ob.reactionTimer = 0; }
    }
    if (newOwner) {
      const nb = getBrain(newOwner);
      if (nb) {
        nb.pendingAction = null;
        if (reason === 'pickup' || reason === 'check' || reason === 'pass_receive') {
          nb.passLoopTimer = Math.max(nb.passLoopTimer, 0.25);
        }
      }
      if (global.PocketPuckPassing && newOwner.role === 'skater') {
        global.PocketPuckPassing.clearTeamGiveAndGo(1 - newOwner.team);
        if (reason !== 'pass_receive') {
          global.PocketPuckPassing.clearTeamGiveAndGo(newOwner.team);
        }
      }
      reboundCtx.active = false;
      reboundCtx.timer = 0;
    }
    teamState[0].decisionTimer = 0;
    teamState[1].decisionTimer = 0;
    teamState[0].roleLockTimer = Math.min(teamState[0].roleLockTimer, 0.12);
    teamState[1].roleLockTimer = Math.min(teamState[1].roleLockTimer, 0.12);
  }

  function isHumanSelectedPlayer(p, selected) {
    return !!(p && selected && p === selected && p.teamId === humanTeamId && p.team === humanTeamId && p.role !== 'goalie');
  }

  function clearPlayerAIControl(p) {
    if (!p) return;
    const b = getBrain(p);
    if (b) {
      b.pendingAction = null;
      b.reactionTimer = 0;
      b.targetLockTimer = 0;
      b.unstuckTimer = 0;
      b.stuckTimer = 0;
      b.targetX = p.x;
      b.targetY = p.y;
      b.predX = p.x;
      b.predY = p.y;
      b.wantSprint = false;
      b.mult = 1.0;
    }
    // Clear any in-progress AI charge without disturbing physical velocity (vx/vy)
    p.aiChargeTimer = 0;
    p.aiChargeGoal = 0;
  }

  function notifySelectionChange(newSelected, prevSelected) {
    if (prevSelected && prevSelected !== newSelected) {
      // Immediately hand previous player back to AI control cleanly
      prevSelected.aiChargeTimer = 0;
      prevSelected.aiChargeGoal = 0;
      const pb = getBrain(prevSelected);
      if (pb) {
        pb.pendingAction = null;
        pb.reactionTimer = 0;
        pb.targetLockTimer = 0;
        pb.unstuckTimer = 0;
        pb.stuckTimer = 0;
      }
      if (prevSelected.team === 0 || prevSelected.team === 1) {
        teamState[prevSelected.team].decisionTimer = 0;
      }
    }
    if (!newSelected) return;
    clearPlayerAIControl(newSelected);
    if (newSelected.team === 0 || newSelected.team === 1) {
      teamState[newSelected.team].decisionTimer = 0;
    }
  }

  // Match situation awareness: safe when winning late, urgent when losing late, poised in Sudden Death OT
  function computeSituation(team, score, timeLeft) {
    const diff = score[team] - score[1 - team];
    const inOT = !!(global.isOvertime && global.isOvertime());
    const final30 = timeLeft <= 30;
    const lateFactor = timeLeft <= CFG.ai.lateGameWindowSec
      ? clamp((CFG.ai.lateGameWindowSec - timeLeft) / CFG.ai.lateGameWindowSec, 0.28, 1.0)
      : (Math.abs(diff) >= 2 ? 0.35 : 0.12);
    const crunchBoost = final30 ? 1.18 : 1.0;

    if (diff > 0) {
      return {
        mode: 'winning',
        riskMod: -0.34 * lateFactor * crunchBoost,
        pressMod: -0.24 * lateFactor * crunchBoost,
        shotMod: -0.14 * lateFactor,
        defendBias: 0.34 * lateFactor * crunchBoost,
      };
    }
    if (diff < 0) {
      return {
        mode: 'losing',
        riskMod: 0.36 * lateFactor * crunchBoost,
        pressMod: 0.36 * lateFactor * crunchBoost,
        shotMod: 0.28 * lateFactor * crunchBoost,
        defendBias: -0.24 * lateFactor * crunchBoost,
      };
    }
    if (inOT) {
      return { mode: 'sudden_death', riskMod: 0.10, pressMod: 0.14, shotMod: 0.16, defendBias: 0.12 };
    }
    return { mode: 'level', riskMod: 0, pressMod: 0, shotMod: 0, defendBias: 0 };
  }

  // Predict puck position t seconds ahead accounting for ice friction (closed-form approx)
  function predictPuckPos(puck, t) {
    const k = CFG.shot.puckFriction;
    const factor = (1 - Math.exp(-k * t)) / Math.max(0.001, k);
    let x = puck.x + puck.vx * factor;
    let y = puck.y + puck.vy * factor;
    // Reflect once off boards for clean bank prediction
    if (x < 4) x = 4 + (4 - x) * 0.72;
    else if (x > W - 4) x = (W - 4) - (x - (W - 4)) * 0.72;
    if (y < 4) y = 4 + (4 - y) * 0.72;
    else if (y > H - 4) y = (H - 4) - (y - (H - 4)) * 0.72;
    return [clamp(x, 10, W - 10), clamp(y, 10, H - 10)];
  }

  // Predict interception time for skater p reaching moving puck
  function estimateInterceptTime(p, puck, diff) {
    if (p.status === 'knockdown') return 99;
    const predScale = diff ? diff.predictionFactor : 0.6;
    const spd = len(p.vx, p.vy);
    const maxEff = CFG.skating.aiEnemyBaseSpeed * (p.stamina < CFG.stamina.lowThreshold ? 0.84 : 1.0);
    let bestT = 2.0;
    let bx = puck.x, by = puck.y;

    for (let i = 1; i <= 8; i++) {
      const t = i * 0.16;
      const [px, py] = predictPuckPos(puck, t * predScale);
      const dx = px - p.x, dy = py - p.y;
      const d = len(dx, dy);
      const align = (p.vx * dx + p.vy * dy) / ((spd * d) || 1);
      const effSpeed = clamp(maxEff * (0.85 + Math.max(0, align) * 0.22), 100, maxEff * 1.15);
      const arrive = d / effSpeed;
      if (arrive <= t + 0.08 || i === 8) {
        bestT = arrive + (p.status === 'stumble' ? 0.35 : 0);
        bx = px; by = py;
        break;
      }
    }
    return { time: bestT, x: bx, y: by };
  }

  // Evaluates passing lane safety from (ax, ay) to (bx, by) accounting for opponent intercept speed & reaction
  function evaluatePassingLane(ax, ay, bx, by, opps, diff) {
    const segLen = len(bx - ax, by - ay);
    if (segLen < 1) return 0;
    const travelTime = segLen / Math.max(100, CFG.shot.passSpeed);
    let worstRisk = 0;

    for (let i = 0; i < opps.length; i++) {
      const o = opps[i];
      if (o.status === 'knockdown') continue;
      const tProj = pointProjT(o.x, o.y, ax, ay, bx, by);
      if (tProj < -0.05 || tProj > 1.08) continue;
      const perp = distToSegment(o.x, o.y, ax, ay, bx, by);
      const laneR = o.role === 'goalie' ? 28 : CFG.ai.passLaneRadius;
      if (perp < laneR) {
        worstRisk = Math.max(worstRisk, 1.0 - (perp / (laneR + 4)) * 0.25);
        continue;
      }
      // Interception risk based on travel time, opponent speed, and difficulty lane evaluation depth
      const puckReachT = clamp(tProj, 0, 1) * travelTime;
      const oppCanReachDist = Math.max(0, (puckReachT - 0.10)) * 165 * diff.laneEvalDepth + laneR;
      if (perp < oppCanReachDist) {
        const risk = clamp(1 - (perp - laneR) / Math.max(1, oppCanReachDist - laneR + 10), 0.1, 0.92);
        if (risk > worstRisk) worstRisk = risk;
      }
    }
    return clamp(1 - worstRisk, 0, 1);
  }

  // Evaluates best exposed goal corner & shooting lane quality
  function evaluateShotOpportunity(p, goalX, ownOpps, diff, tactics, sit) {
    const keeper = ownOpps.find(o => o.role === 'goalie');
    const goalDist = len(goalX - p.x, H / 2 - p.y);
    const dx = goalX - p.x;
    const angleRatio = Math.abs(dx) / Math.max(1, goalDist); // 1.0 = straight on, low = sharp angle

    // Pick more exposed corner away from goalkeeper
    let aimY = H / 2;
    if (keeper) {
      // Compare space above and below goalie
      const spaceTop = (keeper.y - 16) - (H / 2 - GW / 2 + 8);
      const spaceBot = (H / 2 + GW / 2 - 8) - (keeper.y + 16);
      aimY = spaceTop >= spaceBot ? (H / 2 - GW * 0.31) : (H / 2 + GW * 0.31);
      // Casual aims more centrally; Expert picks tighter corners
      aimY = H / 2 + (aimY - H / 2) * (0.45 + 0.55 * diff.riskEvalSkill);
    }
    // Add natural human-like aim variance scaled by difficulty (never perfect!)
    aimY += (Math.random() - 0.5) * 2 * diff.aimErrorPx;
    aimY = clamp(aimY, H / 2 - GW / 2 + 9, H / 2 + GW / 2 - 9);

    // Check shooting lane obstruction by outfield defenders
    let laneClear = 1.0;
    for (let i = 0; i < ownOpps.length; i++) {
      const o = ownOpps[i];
      if (o.role === 'goalie' || o.status === 'knockdown') continue;
      const t = pointProjT(o.x, o.y, p.x, p.y, goalX, aimY);
      if (t <= 0.04 || t >= 0.96) continue;
      const d = distToSegment(o.x, o.y, p.x, p.y, goalX, aimY);
      if (d < CFG.ai.shotBlockRadius) {
        laneClear *= 0.25;
      } else if (d < CFG.ai.shotBlockRadius + 16) {
        laneClear *= 0.68;
      }
    }

    // Nearest defender pressure (for deciding wrist vs charged slap shot)
    let nearestOppDist = 999;
    for (let i = 0; i < ownOpps.length; i++) {
      const o = ownOpps[i];
      if (o.role === 'goalie' || o.status === 'knockdown') continue;
      const d = len(o.x - p.x, o.y - p.y);
      if (d < nearestOppDist) nearestOppDist = d;
    }

    const distScore = goalDist < 120 ? 0.92 : goalDist < CFG.ai.shootDistance ? 0.85 - (goalDist - 120) / 360 : goalDist < CFG.ai.longShotDistance ? 0.34 - (goalDist - CFG.ai.shootDistance) / 420 : 0.05;
    const angleScore = clamp((angleRatio - 0.22) / 0.72, 0.05, 1.0);
    const total = clamp(distScore * 0.56 + angleScore * 0.26 + laneClear * 0.30 + (tactics.shootingPreference - 0.5) * 0.22 + sit.shotMod, 0, 1.25);

    // Choose charge duration / shot level respecting stamina and tackle risk
    let desiredRatio = 0.18; // quick wrist
    const timeToCharge = nearestOppDist > 125 && laneClear > 0.65;
    if (timeToCharge && p.stamina >= CFG.shot.staminaCostSlap && Math.random() < diff.chargeShotChance) {
      desiredRatio = goalDist > 195 ? 0.95 : 0.68 + Math.random() * 0.24;
    } else if (nearestOppDist > 85 && p.stamina >= CFG.shot.staminaCostPower && Math.random() < diff.chargeShotChance * 0.85) {
      desiredRatio = 0.52 + Math.random() * 0.26;
    } else if (p.stamina >= CFG.shot.staminaCostStandard && nearestOppDist > 58) {
      desiredRatio = 0.28 + Math.random() * 0.18;
    }

    return {
      score: total,
      targetX: goalX,
      targetY: aimY,
      laneClear,
      goalDist,
      nearestOppDist,
      desiredChargeRatio: clamp(desiredRatio, 0.08, 1.0),
    };
  }

  // Evaluates predictive lead pass, variable velocity, and optional bank pass to teammate
  function evaluatePassOpportunity(carrier, mate, opps, goalX, diff, tactics, sit, carrierBrain, difficulty, players) {
    if (!mate || mate.role !== 'skater' || mate.status === 'knockdown') {
      return { score: 0, lane: 0, tx: carrier.x, ty: carrier.y, dist: 0, speed: CFG.shot.passSpeed, isBank: false };
    }
    const dist = len(mate.x - carrier.x, mate.y - carrier.y);
    if (dist < CFG.ai.passMinDist || dist > CFG.ai.passMaxDist) {
      return { score: 0, lane: 0, tx: mate.x, ty: mate.y, dist, speed: CFG.shot.passSpeed, isBank: false };
    }

    const passSys = global.PocketPuckPassing;
    const pAi = CFG.passing && CFG.passing.ai;
    const dIdx = carrier.team === humanTeamId ? 2 : clamp(difficulty | 0, 0, 3);
    const drivenChance = pAi ? pAi.drivenPassChance[dIdx] : 0.2;
    const bankChance = pAi ? pAi.bankPassChance[dIdx] : 0.15;
    const leadPrec = pAi ? pAi.leadPrecision[dIdx] : (0.5 + 0.5 * diff.predictionFactor);
    const inaccPx = pAi ? pAi.inaccuracyPx[dIdx] : 8;

    const wantDriven = dist > 185 && Math.random() < drivenChance;
    const passSpeed = passSys
      ? passSys.computePassSpeed(wantDriven ? 0.65 : 0, dist, true)
      : CFG.shot.passSpeed;

    let tx, ty;
    let predPt = null;
    if (passSys) {
      predPt = passSys.computePredictiveLeadPoint(carrier, mate, passSpeed, players, leadPrec);
      tx = predPt.x;
      ty = predPt.y;
    } else {
      const travelT = dist / Math.max(100, passSpeed);
      tx = clamp(mate.x + mate.vx * travelT * (0.5 + 0.5 * diff.predictionFactor), 28, W - 28);
      ty = clamp(mate.y + mate.vy * travelT * (0.5 + 0.5 * diff.predictionFactor), 28, H - 28);
    }

    // Subtle natural difficulty-dependent inaccuracy
    if (inaccPx > 2) {
      tx = clamp(tx + (Math.sin(carrier.id * 11 + mate.x * 0.02) * inaccPx * 0.5), 24, W - 24);
      ty = clamp(ty + (Math.cos(carrier.id * 7 + mate.y * 0.02) * inaccPx * 0.5), 24, H - 24);
    }

    let lane = passSys
      ? passSys.evaluateLaneClearance(carrier.x, carrier.y, tx, ty, opps, passSpeed)
      : evaluatePassingLane(carrier.x, carrier.y, tx, ty, opps, diff);
    let isBank = false;
    let chosenSpeed = passSpeed;

    // Evaluate board bank pass if direct lane is obstructed & difficulty supports tactical bank passes
    if (passSys && predPt && lane < CFG.passing.bankPass.directBlockedThreshold) {
      const bank = passSys.evaluateBankPassPlan(carrier, mate, predPt, opps, passSpeed);
      if (bank && bank.clearGain >= CFG.passing.bankPass.minClearGain && Math.random() < bankChance) {
        tx = bank.tx;
        ty = bank.ty;
        lane = bank.lane;
        chosenSpeed = bank.speed;
        isBank = true;
      }
    }

    const finalX = isBank ? mate.x : tx;
    const finalY = isBank ? mate.y : ty;
    const mateGoalDist = len(goalX - finalX, H / 2 - finalY);
    const myGoalDist = len(goalX - carrier.x, H / 2 - carrier.y);
    const progressGain = clamp((myGoalDist - mateGoalDist) / 180, -0.45, 0.72);

    // Check openness & cross-goal one-timer opportunity
    let mateOppDist = 999;
    let myOppDist = 999;
    for (let i = 0; i < opps.length; i++) {
      const o = opps[i];
      if (o.role === 'goalie' || o.status === 'knockdown') continue;
      mateOppDist = Math.min(mateOppDist, len(o.x - finalX, o.y - finalY));
      myOppDist = Math.min(myOppDist, len(o.x - carrier.x, o.y - carrier.y));
    }

    const openBonus = clamp((mateOppDist - 40) / 110, -0.25, 0.45);
    const underPressure = myOppDist < 68 ? clamp((68 - myOppDist) / 60, 0, 0.65) : 0;
    const crossGoalChance = pAi ? pAi.crossGoalChance[dIdx] : 0.35;
    const crossCreaseBonus = (mateGoalDist < 195 && Math.abs(finalY - carrier.y) > 72 && lane > 0.50)
      ? (0.24 + 0.16 * crossGoalChance)
      : 0;
    const backSafeBonus = (sit.mode === 'winning' && underPressure > 0.2 && lane > 0.68) ? 0.22 : 0;
    const loopPenalty = carrierBrain && carrierBrain.passLoopTimer > 0 ? 0.45 : 0;

    let total = lane * 0.62 + progressGain * 0.34 + openBonus * 0.35 + underPressure * 0.38 + crossCreaseBonus + backSafeBonus + (tactics.passingPreference - 0.5) * 0.22 - loopPenalty;
    if (lane < 0.30) total *= 0.25;

    return { score: clamp(total, 0, 1.25), lane, tx, ty, dist, speed: chosenSpeed, isBank };
  }

  // Scores candidate offensive support spots for human teammate or AI supporting skater
  function pickSupportPosition(mate, carrier, opps, goalX, ownGoalX, sign, diff, tactics, sit, brain) {
    const isReboundWindow = reboundCtx.active && reboundCtx.attackingTeam === mate.team;
    const widthSpread = 65 + tactics.attackingWidth * 85;
    const leadX = isReboundWindow ? goalX - sign * 78 : clamp(carrier.x + sign * (105 + sit.riskMod * 45), 65, W - 65);
    const oppSideY = carrier.y < H / 2 ? 1 : -1;

    // Generate 12 diverse tactical candidates across the offensive zone
    const cands = supportCandidates;
    const xs = [
      clamp(leadX + sign * 48, 52, W - 52),
      clamp(leadX, 52, W - 52),
      clamp(leadX - sign * 62, 52, W - 52),
    ];
    const ys = [
      clamp(H / 2 + oppSideY * widthSpread, 34, H - 34),
      clamp(H / 2 + oppSideY * widthSpread * 0.45, 34, H - 34),
      clamp(H / 2 - oppSideY * widthSpread * 0.35, 34, H - 34),
      clamp(H / 2 - oppSideY * widthSpread * 0.85, 34, H - 34),
    ];
    let k = 0;
    for (let xi = 0; xi < 3; xi++) {
      for (let yi = 0; yi < 4; yi++) {
        cands[k].x = xs[xi];
        cands[k].y = ys[yi];
        cands[k].score = 0;
        k++;
      }
    }

    const protect=tactics.posture==='protect', press=tactics.posture==='forecheck';
    const pressure=opps.some(o=>o.role==='skater'&&o.status!=='knockdown'&&len(o.x-carrier.x,o.y-carrier.y)<87);
    const nearNet=Math.abs(goalX-carrier.x)<260;
    // Two trailing outlets, a far-post run and a diagonal cut.
    for(const [x,y] of [[carrier.x-sign*96,carrier.y+oppSideY*105],
        [carrier.x-sign*62,H/2-oppSideY*90],[goalX-sign*78,H/2+oppSideY*54],
        [carrier.x+sign*130,H/2+oppSideY*75]]){
      cands[k].x=clamp(x,50,W-50); cands[k++].y=clamp(y,38,H-38);
    }
    let bestIdx = 0;
    let bestScore = -999;

    for (let i = 0; i < k; i++) {
      const cx = cands[i].x, cy = cands[i].y;
      const distCarrier = len(cx - carrier.x, cy - carrier.y);
      const distGoal = len(goalX - cx, H / 2 - cy);

      // Distance from closest opponent skater
      let minOppDist = 999;
      for (let j = 0; j < opps.length; j++) {
        const o = opps[j];
        if (o.status === 'knockdown') continue;
        const d = len(o.x - cx, o.y - cy);
        if (d < minOppDist) minOppDist = d;
      }

      const lane = evaluatePassingLane(carrier.x, carrier.y, cx, cy, opps, diff);
      const oppScore = clamp(minOppDist / 130, 0, 1.0);
      // Ideal passing separation: 105..215 px
      const sepScore = distCarrier < 75 ? -0.65 : distCarrier > 280 ? -0.35 : 0.42 - Math.abs(distCarrier - 155) / 280;
      const goalScore = clamp(1 - distGoal / 480, 0, 0.72);
      // Avoid standing directly behind carrier or occupying the same horizontal skating lane
      const behindPenalty = (cx - carrier.x) * sign < -40 ? 0.35 : 0;
      const sameLanePenalty = Math.abs(cy - carrier.y) < 38 ? 0.42 : 0;
      // Avoid obstructing carrier's shooting lane to the goal!
      const blockShotDist = distToSegment(cx, cy, carrier.x, carrier.y, goalX, H / 2);
      const blockProj = pointProjT(cx, cy, carrier.x, carrier.y, goalX, H / 2);
      const shotBlockPenalty = (blockProj > 0.05 && blockProj < 0.95 && blockShotDist < 34) ? 0.75 : 0;
      // Defensive risk penalty if losing shape while winning late
      const defRiskPenalty = (sit.defendBias > 0 && Math.abs(cx - ownGoalX) > W * 0.68) ? sit.defendBias * 0.45 : 0;
      // Rebound slot bonus near opposite post
      const reboundBonus = isReboundWindow ? (distGoal < 145 && blockShotDist > 30 ? 0.55 * tactics.reboundPositioning : -0.15) : 0;
      // Reward switching to opposite side of attacking zone for diagonal runs
      const oppSideBonus = ((cy - H / 2) * oppSideY > 15) ? 0.22 : 0;

      const trailing=i===12||i===13;
      const roleBonus=trailing?(protect?1.32:pressure?1.05:.05):
        i===14?(nearNet?(press?1.02:.76):-1.5):i===15&&press?.45:0;
      const travel=len(cx-mate.x,cy-mate.y);
      const arrival=Math.min(.48,travel/185);
      let closing=0;
      for(const o of opps)if(o.role==='skater'&&o.status!=='knockdown')
        closing=Math.max(closing,clamp(1-len(cx-o.x-o.vx*arrival,cy-o.y-o.vy*arrival)/74,0,1));
      // Route preferences stay subordinate to clear lanes and safe spacing.
      const style=mate.person?.type;
      const route=style===0 && pressure && distCarrier<175 ? .20 :
        style===1 && nearNet && distGoal<150 && !trailing ? .28 :
        style===2 && trailing ? .25 :
        style===3 && (isReboundWindow||nearNet) && distGoal<120 ? .26 : 0;
      const s = (roleBonus+route)*lane - closing*.66 - Math.min(.44,travel*.0016) + oppScore * 0.68 + lane * 0.75 + sepScore + goalScore * 0.55 + oppSideBonus + reboundBonus - behindPenalty - sameLanePenalty - shotBlockPenalty - defRiskPenalty;
      cands[i].score = s;
      if (s > bestScore) { bestScore = s; bestIdx = i; }
    }

    const best = cands[bestIdx];
    // Hysteresis: stick with current support target unless new spot is meaningfully better
    if (brain.targetLockTimer > 0 && evaluatePassingLane(carrier.x,carrier.y,brain.targetX,brain.targetY,opps,diff)>.52 && len(brain.targetX - best.x, brain.targetY - best.y) < 115 && bestScore < brain.targetScore + 0.22) {
      return { x: brain.targetX, y: brain.targetY, score: brain.targetScore, lane: brain.passLaneScore, isRebound: isReboundWindow };
    }
    const chosenLane = evaluatePassingLane(carrier.x, carrier.y, best.x, best.y, opps, diff);
    brain.targetLockTimer = CFG.ai.targetCommitSec;
    brain.targetScore = bestScore;
    return { x: best.x, y: best.y, score: bestScore, lane: chosenLane, isRebound: isReboundWindow };
  }

  // Evaluate whether defender should throw a light, medium, or heavy body check
  function evaluateCheckDecision(def, target, ownGoalX, diff, tactics, sit) {
    if (!target || target.status === 'knockdown' || def.cool > 0 || def.status !== 'normal') return null;
    if (def.stamina < CFG.check.staminaLight) return null;
    const dx = target.x - def.x, dy = target.y - def.y;
    const dist = len(dx, dy);
    if (dist > CFG.ai.checkMaxDist || dist < 10) return null;

    const nx = dx / dist, ny = dy / dist;
    const closingVel = (def.vx - target.vx) * nx + (def.vy - target.vy) * ny;
    if (closingVel < CFG.ai.checkMinClosingSpeed && dist > 42) return null;

    const nearBoard = target.x < 65 || target.x > W - 65 || target.y < 55 || target.y > H - 55;
    const distOwnGoal = Math.abs(target.x - ownGoalX);
    const beatRisk = distOwnGoal < 165 ? 0.28 : 0.12;
    const alignHeading = def.fx * nx + def.fy * ny;
    const approachBonus = alignHeading > 0.55 ? 0.25 : alignHeading < 0.0 ? -0.35 : 0;

    const score = (1 - dist / CFG.ai.checkMaxDist) * 0.55
      + clamp(closingVel / 220, 0, 0.35)
      + approachBonus
      + (nearBoard ? 0.22 : 0)
      + (target.role === 'skater' ? 0.10 : -0.45)
      + (tactics.checkingFrequency - 0.5) * 0.32
      + (sit.pressMod * 0.25)
      + (def.person?.type===3?.105:0)
      - beatRisk;

    const threshold = 0.62 / Math.max(0.45, diff.checkAggressionScale);
    if (score < threshold) return { score, execute: false, tier: 0 };

    // Choose check tier sensibly: light in tight quarters, medium normally, heavy on fast clean approach
    let tier = 0;
    if (dist > 34 && closingVel >= CFG.ai.checkHeavyMinSpeed && alignHeading > 0.65 && def.stamina >= CFG.check.staminaHeavy && Math.random() < diff.checkChargeChance) {
      tier = 2;
    } else if (dist > 22 && def.stamina >= CFG.check.staminaMedium && Math.random() < (0.45 + diff.checkChargeChance * 0.45)) {
      tier = 1;
    }
    return { score, execute: true, tier };
  }

  // Evaluate whether defender should attempt a fast, low-stamina poke check (same rules/reach/shielding as human)
  function evaluatePokeDecision(def, carrier, puck, ownGoalX, diff, tactics, sit, isPuckShieldedFn) {
    if (!carrier || carrier.role === 'goalie' || carrier.status === 'knockdown') return null;
    if (def.role !== 'skater' || def.status !== 'normal') return null;
    if (def.cool > 0 || (def.pokeCooldown || 0) > 0 || (def.pokeTimer || 0) > 0 || (def.lungeTimer || 0) > 0) return null;
    if (def.stamina < CFG.poke.staminaCost) return null;
    if (puck.stealProtectTimer > 0) return null;

    const pkDx = puck.x - def.x, pkDy = puck.y - def.y;
    const pkDist = len(pkDx, pkDy);
    if (pkDist > CFG.poke.reach + 6 || pkDist < 6) return null;

    const shielded = typeof isPuckShieldedFn === 'function' ? isPuckShieldedFn(def, carrier) : false;
    if (shielded) return { score: 0.05, execute: false, shielded: true };

    const nx = pkDx / pkDist, ny = pkDy / pkDist;
    const alignHeading = def.fx * nx + def.fy * ny;
    if (alignHeading < Math.cos((CFG.poke.maxAssistDeg + 18) * Math.PI / 180)) {
      return { score: 0.10, execute: false, shielded: false };
    }

    const nearOwnGoal = Math.abs(carrier.x - ownGoalX) < 175;
    const nearBoard = carrier.x < 65 || carrier.x > W - 65 || carrier.y < 55 || carrier.y > H - 55;
    const lowStaminaBonus = def.stamina < 32 ? 0.30 : 0.08;
    const sideApproachBonus = Math.abs(def.fx * carrier.fy - def.fy * carrier.fx) > 0.38 ? 0.18 : 0;

    // Prefer poke check when puck is exposed, near own goal (lower miss risk), low stamina, or approaching from side
    const score = (1 - pkDist / (CFG.poke.reach + 8)) * 0.56
      + Math.max(0, alignHeading) * 0.24
      + (def.person?.type===2?.09:0)
      + lowStaminaBonus
      + sideApproachBonus
      + (nearOwnGoal ? 0.24 : 0)
      + (nearBoard ? -0.14 : 0.08)
      + (tactics.defensiveDiscipline - 0.5) * 0.22
      + sit.defendBias * 0.18;

    const threshold = 0.54 / Math.max(0.50, diff.riskEvalSkill * 0.45 + 0.55);
    return { score, execute: score >= threshold, shielded: false };
  }

  function applyPositionNoise(brain, tx, ty, diff) {
    if (diff.positionErrorPx <= 1) return [tx, ty];
    if (brain.errorRefreshTimer <= 0) {
      brain.errorRefreshTimer = 0.85 + Math.random() * 0.65;
      brain.lastErrorOffsetX = (Math.random() - 0.5) * 2 * diff.positionErrorPx;
      brain.lastErrorOffsetY = (Math.random() - 0.5) * 2 * diff.positionErrorPx;
    }
    return [
      clamp(tx + brain.lastErrorOffsetX, 24, W - 24),
      clamp(ty + brain.lastErrorOffsetY, 24, H - 24),
    ];
  }

  function decideCarrier(b, p, mate, opps, goalX, ownGoalX, sign, diff, tactics, sit, difficulty, players) {
    b.state = AI_STATES.ATTACK_WITH_PUCK;
    b.role = AI_ROLES.PUCK_CARRIER;
    // Clear stale non-carrier pending action (e.g. leftover check/poke from before gaining puck)
    if (b.pendingAction && (b.pendingAction.type === 'check' || b.pendingAction.type === 'poke')) b.pendingAction = null;

    const shot = evaluateShotOpportunity(p, goalX, opps, diff, tactics, sit);
    const pass = evaluatePassOpportunity(p, mate, opps, goalX, diff, tactics, sit, b, difficulty, players);

    // Preferences only affect choices that already have a viable lane.
    if(pass.score>.42 && p.person?.type===0)pass.score+=.105;
    if(shot.score>.44 && p.person?.type===1)shot.score+=.095;
    b.shotTargetX = shot.targetX; b.shotTargetY = shot.targetY; b.shotScore = shot.score;
    b.passLaneScore = pass.lane; b.passTarget = mate;
    b.lastDecisionScores.shoot = shot.score;
    b.lastDecisionScores.pass = pass.score;

    // Detect approaching defender check threat for diagonal skating / evasion / feints
    let closestOpp = null, closestDist = 999;
    for (let i = 0; i < opps.length; i++) {
      const o = opps[i];
      if (o.role === 'goalie' || o.status === 'knockdown') continue;
      const d = len(o.x - p.x, o.y - p.y);
      if (d < closestDist) { closestDist = d; closestOpp = o; }
    }

    const behindDefenders = opps.every(o => o.role === 'goalie' || o.status === 'knockdown' || (o.x - p.x) * sign < -18);
    const driveScore = behindDefenders ? 0.92 : clamp(0.55 + (closestDist - 55) / 220, 0.25, 0.85);
    const evadeScore = closestOpp && closestDist < 95 ? clamp((95 - closestDist) / 85, 0, 0.88) : 0;
    b.lastDecisionScores.drive = driveScore;
    b.lastDecisionScores.evade = evadeScore;

    // Keep an existing valid pending action so reaction timers (100-550ms) finish counting down
    if (b.pendingAction) {
      if (p.cool > 0 || p.chargeMode) {
        b.pendingAction = null;
      } else if (b.pendingAction.type === 'pass') {
        if (!b.pendingAction.target || b.pendingAction.target.status === 'knockdown') {
          b.pendingAction = null;
        } else {
          b.pendingAction.tx = pass.tx;
          b.pendingAction.ty = pass.ty;
          b.pendingAction.speed = pass.speed;
          b.pendingAction.isBank = pass.isBank;
        }
      } else if (b.pendingAction.type === 'shoot') {
        // Refresh aim only slightly if still in reasonable range
        if (shot.goalDist > CFG.ai.longShotDistance + 45) b.pendingAction = null;
        else { b.pendingAction.tx = shot.targetX; b.pendingAction.ty = shot.targetY; }
      }
    }

    // Queue shooting or passing decision respecting human reaction timing!
    if (!b.pendingAction && p.cool <= 0 && !p.chargeMode) {
      // Casual occasional imperfect early/wide pass mistake
      const forceMistakePass = mate && mate.status !== 'knockdown' && Math.random() < diff.passMistakeChance * 0.14 && pass.dist > CFG.ai.passMinDist && pass.dist < 300;
      if (shot.score >= 0.70 && shot.score >= pass.score * 0.92) {
        b.pendingAction = {
          type: 'shoot',
          tx: shot.targetX,
          ty: shot.targetY,
          chargeRatio: shot.desiredChargeRatio,
        };
        b.reactionTimer = randReaction(diff);
      } else if ((pass.score >= 0.64 && pass.score > shot.score + 0.04) || forceMistakePass) {
        b.pendingAction = {
          type: 'pass',
          target: mate,
          tx: pass.tx,
          ty: pass.ty,
          speed: pass.speed,
          isBank: pass.isBank,
        };
        b.reactionTimer = randReaction(diff);
      } else if (shot.score >= 0.46 && shot.goalDist < CFG.ai.longShotDistance && Math.random() < 0.24 + (sit.mode === 'losing' ? 0.18 : 0)) {
        // Opportunistic medium/long-range shot so AI doesn't always shoot from same spot
        b.pendingAction = {
          type: 'shoot',
          tx: shot.targetX,
          ty: shot.targetY,
          chargeRatio: Math.max(0.45, shot.desiredChargeRatio),
        };
        b.reactionTimer = randReaction(diff);
      }
    }

    // Intelligent skating path: avoid predictable straight lines, dodge checks, feint, or drive breakaway
    if (behindDefenders) {
      // Breakaway!
      b.targetX = goalX - sign * 88;
      b.targetY = H / 2 + (p.y < H / 2 ? -24 : 24);
      b.wantSprint = p.stamina > CFG.ai.sprintMinStamina && !p.sprintLocked && Math.random() < (0.45 + diff.sprintSkill * 0.55);
      b.mult = 1.0;
    } else if (closestOpp && closestDist < 92) {
      // Skate diagonally around approaching defender / avoid obvious check
      if (b.feintTimer <= 0) {
        b.feintTimer = 0.55 + Math.random() * 0.45;
        if (Math.random() < diff.feintChance) {
          b.feintDir = -b.feintDir;
        } else {
          // Bias away from defender y-side toward open ice
          b.feintDir = closestOpp.y > p.y ? -1 : 1;
          if (p.y < 75) b.feintDir = 1;
          if (p.y > H - 75) b.feintDir = -1;
        }
      }
      const retreat = sit.mode === 'winning' && Math.abs(goalX - p.x) > 260 && closestDist < 62;
      b.targetX = clamp(p.x + (retreat ? -sign * 65 : sign * 115), 42, W - 42);
      b.targetY = clamp(p.y + b.feintDir * 110, 32, H - 32);
      b.wantSprint = closestDist > 42 && p.stamina > 42 && !p.sprintLocked && Math.random() < diff.sprintSkill;
      b.mult = 0.96;
    } else {
      // Diagonal attack toward better shooting angle in the slot
      if (b.feintTimer <= 0) {
        b.feintTimer = 0.85 + Math.random() * 0.6;
        b.feintDir = p.y < H / 2 ? 1 : -1;
      }
      b.targetX = clamp(goalX - sign * 115, 55, W - 55);
      const slotOffset = b.feintDir * (26 + (1 - tactics.attackingWidth) * 18);
      b.targetY = clamp(H / 2 + slotOffset, 44, H - 44);
      b.wantSprint = Math.abs(goalX - p.x) > 205 && p.stamina > CFG.ai.sprintMinStamina && !p.sprintLocked && Math.random() < diff.sprintSkill;
      b.mult = 1.0;
    }
  }

  function decidePrimaryDefender(b, p, carrier, puck, ownGoalX, sign, diff, tactics, sit, isPuckShieldedFn) {
    b.state = AI_STATES.PRESSURE_CARRIER;
    b.role = AI_ROLES.PRIMARY_DEFENDER;
    b.passTarget = null;

    // Predict carrier skating trajectory and position goal-side to angle attacker wide
    const leadT = 0.14 + 0.24 * diff.predictionFactor;
    const predX = clamp(carrier.x + carrier.vx * leadT, 24, W - 24);
    const predY = clamp(carrier.y + carrier.vy * leadT, 24, H - 24);
    b.predX = predX; b.predY = predY;

    // Goal-side intercept offset: stay between carrier and own goal
    const gx = ownGoalX - predX, gy = H / 2 - predY;
    const gl = len(gx, gy) || 1;
    const read=p.team===1?LivingRink.lanes:0;
    const goalSideGap = 24 - tactics.aggression * 8 + 5*read;
    const tx = predX + (gx / gl) * goalSideGap;
    const ty = predY + (gy / gl) * goalSideGap;
    const [ntx, nty] = applyPositionNoise(b, tx, ty, diff);
    b.targetX = ntx; b.targetY = nty;
    b.mult = 1.0;
    b.wantSprint = len(ntx - p.x, nty - p.y) > 95 && p.stamina > CFG.ai.sprintMinStamina && !p.sprintLocked && Math.random() < diff.sprintSkill;

    // Evaluate poke score for tactical context; actual poke execution is unified
    // via physical tryAutoPokeChecks(dt) in game.js (shared reach, approach speed, re-arm & AI reaction delay).
    const poke = evaluatePokeDecision(p, carrier, puck, ownGoalX, diff, tactics, sit, isPuckShieldedFn);
    const chk = evaluateCheckDecision(p, carrier, ownGoalX, diff, tactics, sit);
    b.lastDecisionScores.poke = poke ? poke.score : 0;
    b.lastDecisionScores.check = chk ? chk.score : 0;

    const preferAutoPoke = !!(poke && poke.execute && (!chk || poke.score >= chk.score * 1.12));
    const wantCheck = !preferAutoPoke && !!(chk && chk.execute);

    if (b.pendingAction && b.pendingAction.type === 'check') {
      if (!wantCheck || p.chargeMode) b.pendingAction = null;
      else b.pendingAction.target = carrier;
    } else if (b.pendingAction) {
      b.pendingAction = null;
    }

    if (!b.pendingAction && !p.chargeMode && wantCheck) {
      b.pendingAction = { type: 'check', target: carrier, checkTier: chk.tier };
      b.reactionTimer = randReaction(diff) * 0.75;
    }
    if (!preferAutoPoke && !wantCheck && p.stamina < CFG.ai.recoverStaminaThreshold && len(carrier.x - p.x, carrier.y - p.y) > 120) {
      b.state = AI_STATES.RECOVER_STAMINA;
      b.wantSprint = false;
      b.mult = 0.72;
    }
  }

  function decideSecondaryDefender(b, p, carrier, puck, otherOpp, ownGoalX, sign, diff, tactics, sit, primaryBypassed, isPuckShieldedFn) {
    b.role = AI_ROLES.SECONDARY_DEFENDER;
    b.passTarget = null;

    if (primaryBypassed || (carrier.role==='skater' && Math.abs(carrier.x-ownGoalX)<145 &&
        len(p.x-carrier.x,p.y-carrier.y)<85 && (!otherOpp || Math.abs(otherOpp.x-ownGoalX)>190))) {
      // Take over pressure immediately when primary is knocked down or beaten
      decidePrimaryDefender(b, p, carrier, puck, ownGoalX, sign, diff, tactics, sit, isPuckShieldedFn);
      b.role = AI_ROLES.SECONDARY_DEFENDER;
      b.state = AI_STATES.PRESSURE_CARRIER;
      return;
    }

    // Protect central shooting lane, cover passing lane, or mark unmarked attacker
    const slotX = ownGoalX + sign * (112 - sit.pressMod * 22 + tactics.defensiveDiscipline * 18);
    const slotY = clamp(H / 2 + (carrier.y - H / 2) * 0.35, 62, H - 62);

    let tx = slotX, ty = slotY;
    if (otherOpp && otherOpp.status !== 'knockdown') {
      const otherDanger = Math.abs(otherOpp.x - ownGoalX) < W * 0.56;
      if (otherDanger) {
        // Blend between passing lane intercept point and goal-side mark on other attacker
        const laneX = carrier.x * 0.36 + otherOpp.x * 0.64;
        const laneY = carrier.y * 0.36 + otherOpp.y * 0.64;
        const gx = ownGoalX - laneX, gy = H / 2 - laneY, gl = len(gx, gy) || 1;
        tx = laneX + (gx / gl) * 28;
        ty = laneY + (gy / gl) * 28;
        const laneBias = Math.abs(otherOpp.y - carrier.y) > 75;
        b.state = laneBias ? AI_STATES.COVER_PASSING_LANE : AI_STATES.MARK_OPPONENT;
      } else {
        b.state = AI_STATES.DEFEND_GOAL;
      }
    } else {
      b.state = AI_STATES.DEFEND_GOAL;
    }

    // Overplaying a familiar route leaves the opposite wing open.
    if(p.team===1){
      const cut=LivingRink.lanes;
      const lane=otherOpp&&otherOpp.status==='normal'&&cut>0;
      const weight=lane?.34*cut:Math.max(0,-cut)*.29;
      tx+=( (lane?(otherOpp.x+carrier.x)*.5:slotX)-tx)*weight;
      ty+=((lane?(otherOpp.y+carrier.y)*.5:slotY)-ty)*weight+LivingRink.wing*14;
    }
    // Never crowd own goalkeeper's crease
    if (len(tx - ownGoalX, ty - H / 2) < CFG.ai.goalieCreaseClearDist + 14) {
      tx = ownGoalX + sign * (CFG.ai.goalieCreaseClearDist + 22);
    }
    const [ntx, nty] = applyPositionNoise(b, tx, ty, diff);
    b.targetX = ntx; b.targetY = nty;
    b.mult = p.stamina < CFG.ai.recoverStaminaThreshold ? 0.72 : 0.92;
    b.wantSprint = Math.abs(p.x - ownGoalX) > Math.abs(carrier.x - ownGoalX) + 75 && p.stamina > CFG.ai.sprintMinStamina && !p.sprintLocked;

    if (b.state === AI_STATES.DEFEND_GOAL && p.stamina < CFG.ai.recoverStaminaThreshold && len(b.targetX - p.x, b.targetY - p.y) < 35) {
      b.state = AI_STATES.RECOVER_STAMINA;
    }
  }

  function updateTeamDecisionsForTeam(team, ctx, dt) {
    const { players, puck, selected, score, time, difficulty } = ctx;
    const ts = teamState[team];
    ts.roleLockTimer = Math.max(0, ts.roleLockTimer - dt);
    ts.decisionTimer -= dt;
    if (ts.decisionTimer > 0) return;
    ts.decisionTimer = CFG.ai.decisionIntervalSec;

    const diff = getDiffProfile(difficulty, team);
    const tactics = teamTactics[team];
    const sit = computeSituation(team, score, time);
    const goalX = team === 0 ? W : 0;
    const ownGoalX = team === 0 ? 0 : W;
    const sign = team === 0 ? 1 : -1;

    const skaters = players.filter(p => p.team === team && p.role === 'skater');
    const opps = players.filter(p => p.team !== team);
    const oppSkaters = opps.filter(o => o.role === 'skater');
    if (skaters.length < 2) return;

    const s0 = skaters[0], s1 = skaters[1];
    const b0 = getBrain(s0), b1 = getBrain(s1);
    if (!b0 || !b1) return;

    const owner = puck.owner;
    const weHavePuck = !!(owner && owner.team === team);
    const theyHavePuck = !!(owner && owner.team !== team);

    if (weHavePuck && owner.role === 'goalie') {
      // Our goalie holds the puck: teammates skate to clean opposite-wing breakout lanes outside the crease
      const bA = b0, bB = b1;
      bA.role = AI_ROLES.SUPPORTING_SKATER;
      bB.role = AI_ROLES.SUPPORTING_SKATER;
      if (!isHumanSelectedPlayer(s0, selected)) {
        bA.state = s0.status === 'knockdown' ? AI_STATES.INCAPACITATED : AI_STATES.SUPPORT_ATTACK;
        bA.targetX = clamp(ownGoalX + sign * 165, 58, W - 58);
        bA.targetY = clamp(H * 0.28, 42, H - 42);
        bA.mult = 0.92;
        bA.wantSprint = false;
      } else {
        clearPlayerAIControl(s0);
      }
      if (!isHumanSelectedPlayer(s1, selected)) {
        bB.state = s1.status === 'knockdown' ? AI_STATES.INCAPACITATED : AI_STATES.CREATE_SPACE;
        bB.targetX = clamp(ownGoalX + sign * 210, 58, W - 58);
        bB.targetY = clamp(H * 0.72, 42, H - 42);
        bB.mult = 0.92;
        bB.wantSprint = false;
      } else {
        clearPlayerAIControl(s1);
      }
      ts.lastMode = 'attack';
      return;
    }

    if (theyHavePuck && owner.role === 'goalie') {
      // Opponent goalie controls the puck: drop out of crease and cover breakout lanes / mark skaters
      b0.role = AI_ROLES.PRIMARY_DEFENDER;
      b1.role = AI_ROLES.SECONDARY_DEFENDER;
      const opp0 = oppSkaters[0], opp1 = oppSkaters[1] || oppSkaters[0];
      if (!isHumanSelectedPlayer(s0, selected) && opp0) {
        b0.state = s0.status === 'knockdown' ? AI_STATES.INCAPACITATED : AI_STATES.COVER_PASSING_LANE;
        b0.targetX = clamp(opp0.x * 0.65 + ownGoalX * 0.35, 65, W - 65);
        b0.targetY = clamp(opp0.y, 44, H - 44);
        b0.mult = 0.90;
        b0.wantSprint = false;
      } else if (isHumanSelectedPlayer(s0, selected)) {
        clearPlayerAIControl(s0);
      }
      if (!isHumanSelectedPlayer(s1, selected) && opp1) {
        b1.state = s1.status === 'knockdown' ? AI_STATES.INCAPACITATED : AI_STATES.MARK_OPPONENT;
        b1.targetX = clamp(opp1.x * 0.55 + ownGoalX * 0.45, 65, W - 65);
        b1.targetY = clamp(opp1.y, 44, H - 44);
        b1.mult = 0.88;
        b1.wantSprint = false;
      } else if (isHumanSelectedPlayer(s1, selected)) {
        clearPlayerAIControl(s1);
      }
      ts.lastMode = 'defend';
      return;
    }

    if (weHavePuck && owner.role === 'skater') {
      const carrier = owner;
      const mate = carrier === s0 ? s1 : s0;
      const cb = getBrain(carrier), mb = getBrain(mate);
      cb.role = AI_ROLES.PUCK_CARRIER;
      cb.state = AI_STATES.ATTACK_WITH_PUCK;
      mb.role = AI_ROLES.SUPPORTING_SKATER;

      if (!isHumanSelectedPlayer(carrier, selected)) {
        decideCarrier(cb, carrier, mate, opps, goalX, ownGoalX, sign, diff, tactics, sit, difficulty, players);
      } else {
        clearPlayerAIControl(carrier);
      }
      if (!isHumanSelectedPlayer(mate, selected)) {
        if (mate.status === 'knockdown') {
          mb.state = AI_STATES.INCAPACITATED;
        } else {
          // Check if original passer should make an intelligent Give-and-Go run
          const pAi = CFG.passing && CFG.passing.ai;
          const dIdx = mate.team === humanTeamId ? 2 : clamp(difficulty | 0, 0, 3);
          const gagChance = pAi ? pAi.giveAndGoChance[dIdx] : 0.45;
          const gagRun = global.PocketPuckPassing
            ? global.PocketPuckPassing.computeGiveAndGoTarget(mate, carrier, opps, goalX, ownGoalX, sign)
            : null;
          if (gagRun && (mate.team === humanTeamId || Math.random() < gagChance + 0.25)) {
            mb.targetX = gagRun.tx; mb.targetY = gagRun.ty;
            mb.state = AI_STATES[gagRun.state] || AI_STATES.SUPPORT_ATTACK;
            mb.mult = gagRun.mult;
            mb.wantSprint = gagRun.wantSprint && !mate.sprintLocked;
          } else {
            const sup = pickSupportPosition(mate, carrier, opps, goalX, ownGoalX, sign, diff, tactics, sit, mb);
            const [ntx, nty] = applyPositionNoise(mb, sup.x, sup.y, diff);
            mb.targetX = ntx; mb.targetY = nty;
            mb.passLaneScore = sup.lane;
            mb.state = sup.isRebound ? AI_STATES.POSITION_FOR_REBOUND : (sup.lane < 0.45 ? AI_STATES.CREATE_SPACE : AI_STATES.SUPPORT_ATTACK);
            mb.mult = mate.stamina < CFG.ai.recoverStaminaThreshold && !sup.isRebound ? 0.78 : 0.96;
            mb.wantSprint = len(ntx - mate.x, nty - mate.y) > 135 && mate.stamina > CFG.ai.sprintMinStamina + 8 && !mate.sprintLocked && Math.random() < diff.sprintSkill;
          }
        }
      } else {
        clearPlayerAIControl(mate);
      }
      ts.lastMode = 'attack';
      return;
    }

    if (theyHavePuck) {
      const carrier = owner;
      const otherOpp = oppSkaters.find(o => o !== carrier) || null;
      // Assign PRIMARY_DEFENDER with hysteresis; exclude knocked-down skaters
      const sc0 = s0.status === 'knockdown' ? 999 : len(s0.x - carrier.x, s0.y - carrier.y) + ((s0.x - ownGoalX) * sign < (carrier.x - ownGoalX) * sign ? -28 : 24);
      const sc1 = s1.status === 'knockdown' ? 999 : len(s1.x - carrier.x, s1.y - carrier.y) + ((s1.x - ownGoalX) * sign < (carrier.x - ownGoalX) * sign ? -28 : 24);

      let primary = sc0 <= sc1 ? s0 : s1;
      if (ts.roleLockTimer > 0 && ts.lastMode === 'defend') {
        if (ts.primaryId === b0.id && s0.status !== 'knockdown' && sc1 >= sc0 * CFG.ai.roleHysteresisRatio) primary = s0;
        else if (ts.primaryId === b1.id && s1.status !== 'knockdown' && sc0 >= sc1 * CFG.ai.roleHysteresisRatio) primary = s1;
      }
      const secondary = primary === s0 ? s1 : s0;
      const pb = getBrain(primary), sb = getBrain(secondary);
      if (ts.primaryId !== pb.id) { ts.primaryId = pb.id; ts.roleLockTimer = CFG.ai.roleCommitSec; }

      const primaryBypassed = primary.status === 'knockdown' || ((primary.x - carrier.x) * sign > 52 && Math.abs(carrier.x - ownGoalX) < Math.abs(primary.x - ownGoalX) - 38);

      if (!isHumanSelectedPlayer(primary, selected)) {
        if (primary.status === 'knockdown') pb.state = AI_STATES.INCAPACITATED;
        else decidePrimaryDefender(pb, primary, carrier, puck, ownGoalX, sign, diff, tactics, sit, ctx.isPuckShieldedFn);
      } else {
        clearPlayerAIControl(primary);
      }
      if (!isHumanSelectedPlayer(secondary, selected)) {
        if (secondary.status === 'knockdown') sb.state = AI_STATES.INCAPACITATED;
        else decideSecondaryDefender(sb, secondary, carrier, puck, otherOpp, ownGoalX, sign, diff, tactics, sit, primaryBypassed, ctx.isPuckShieldedFn);
      } else {
        clearPlayerAIControl(secondary);
      }
      ts.lastMode = 'defend';
      return;
    }

    // LOOSE PUCK (including active pass reception, Give-and-Go runs & AI one-timer opportunity!)
    ts.lastMode = 'loose';
    const passRecv = puck.passTarget && puck.passTarget.team === team ? puck.passTarget : null;
    if (passRecv && passRecv.status !== 'knockdown') {
      const mate = passRecv === s0 ? s1 : s0;
      const rb = getBrain(passRecv), mb = getBrain(mate);
      rb.role = AI_ROLES.LOOSE_CHASER;
      rb.state = AI_STATES.RECEIVE_PASS;
      if (!isHumanSelectedPlayer(passRecv, selected)) {
        const est = estimateInterceptTime(passRecv, puck, diff);
        rb.targetX = est.x; rb.targetY = est.y; rb.predX = est.x; rb.predY = est.y;
        rb.mult = 1.0; rb.wantSprint = false;

        // AI one-timer evaluation when receiving a pass in a clear shooting position
        const pAi = CFG.passing && CFG.passing.ai;
        const dIdx = passRecv.team === humanTeamId ? 2 : clamp(difficulty | 0, 0, 3);
        const otChance = pAi ? pAi.oneTimerChance[dIdx] : 0.25;
        if (
          typeof ctx.executeOneTimerFn === 'function'
          && passRecv.aiOneTimerCheckedId !== puck.impactId
        ) {
          passRecv.aiOneTimerCheckedId = puck.impactId;
          const otShot = evaluateShotOpportunity(passRecv, goalX, opps, diff, tactics, sit);
          if (otShot.score >= 0.66 && otShot.goalDist < CFG.ai.shootDistance + 25 && Math.random() < otChance) {
            rb.pendingAction = {
              type: 'onetimer',
              tx: otShot.targetX,
              ty: otShot.targetY,
              chargeRatio: clamp(otShot.desiredChargeRatio, 0.22, 0.85),
            };
          }
        }
      } else {
        clearPlayerAIControl(passRecv);
      }
      if (!isHumanSelectedPlayer(mate, selected) && mate.status !== 'knockdown') {
        mb.role = AI_ROLES.LOOSE_SUPPORT;
        const gagRun = global.PocketPuckPassing
          ? global.PocketPuckPassing.computeGiveAndGoTarget(mate, passRecv, opps, goalX, ownGoalX, sign)
          : null;
        if (gagRun) {
          mb.targetX = gagRun.tx; mb.targetY = gagRun.ty;
          mb.state = AI_STATES[gagRun.state] || AI_STATES.SUPPORT_ATTACK;
          mb.mult = gagRun.mult; mb.wantSprint = gagRun.wantSprint && !mate.sprintLocked;
        } else {
          const sup = pickSupportPosition(mate, passRecv, opps, goalX, ownGoalX, sign, diff, tactics, sit, mb);
          mb.targetX = sup.x; mb.targetY = sup.y;
          mb.state = sup.isRebound ? AI_STATES.POSITION_FOR_REBOUND : AI_STATES.SUPPORT_ATTACK;
          mb.mult = 0.90; mb.wantSprint = false;
        }
      } else if (isHumanSelectedPlayer(mate, selected)) {
        clearPlayerAIControl(mate);
      }
      return;
    }

    const e0 = estimateInterceptTime(s0, puck, diff);
    const e1 = estimateInterceptTime(s1, puck, diff);
    b0.lastDecisionScores.interceptTime = e0.time;
    b1.lastDecisionScores.interceptTime = e1.time;

    let chaser = e0.time <= e1.time ? s0 : s1;
    if (ts.roleLockTimer > 0 && ts.primaryId !== -1) {
      if (ts.primaryId === b0.id && s0.status !== 'knockdown' && e1.time >= e0.time * CFG.ai.roleHysteresisRatio) chaser = s0;
      else if (ts.primaryId === b1.id && s1.status !== 'knockdown' && e0.time >= e1.time * CFG.ai.roleHysteresisRatio) chaser = s1;
    }
    const support = chaser === s0 ? s1 : s0;
    const chB = getBrain(chaser), suB = getBrain(support);
    const chEst = chaser === s0 ? e0 : e1;
    if (ts.primaryId !== chB.id) { ts.primaryId = chB.id; ts.roleLockTimer = CFG.ai.roleCommitSec * 0.8; }

    chB.role = AI_ROLES.LOOSE_CHASER;
    suB.role = AI_ROLES.LOOSE_SUPPORT;

    const puckSpd = len(puck.vx, puck.vy);
    if (!isHumanSelectedPlayer(chaser, selected)) {
      if (chaser.status === 'knockdown') chB.state = AI_STATES.INCAPACITATED;
      else {
        chB.state = puckSpd > 160 && Math.random() < diff.interceptSkill ? AI_STATES.INTERCEPT : AI_STATES.PURSUE_PUCK;
        chB.predX = chEst.x; chB.predY = chEst.y;
        const [ntx, nty] = applyPositionNoise(chB, chEst.x, chEst.y, diff);
        chB.targetX = ntx; chB.targetY = nty;
        chB.mult = 1.0;
        chB.wantSprint = len(ntx - chaser.x, nty - chaser.y) > CFG.ai.sprintChaseDistance && chaser.stamina > CFG.ai.sprintMinStamina && !chaser.sprintLocked && Math.random() < diff.sprintSkill;
      }
    } else {
      clearPlayerAIControl(chaser);
    }

    if (!isHumanSelectedPlayer(support, selected)) {
      if (support.status === 'knockdown') suB.state = AI_STATES.INCAPACITATED;
      else if (reboundCtx.active) {
        suB.state = AI_STATES.POSITION_FOR_REBOUND;
        const reboundAtk = reboundCtx.attackingTeam === team;
        const rx = reboundAtk ? goalX - sign * 86 : ownGoalX + sign * 82;
        const ry = clamp(H / 2 + (reboundAtk ? (puck.y<H/2?53:-53) : (puck.y-H/2)*.35),48,H-48);
        suB.targetX = rx; suB.targetY = ry;
        suB.mult = 0.94;
        suB.wantSprint = len(rx-support.x,ry-support.y)>135 && support.stamina>38 && !support.sprintLocked;
      } else {
        // Cover defensively or support offensively depending on puck side & match urgency
        const puckOnOurSide = Math.abs(puck.x - ownGoalX) < W * 0.52;
        if (puckOnOurSide || sit.defendBias > 0.15) {
          suB.state = AI_STATES.DEFEND_GOAL;
          suB.targetX = ownGoalX + sign * (108 + tactics.defensiveDiscipline * 18);
          suB.targetY = clamp(H / 2 + (puck.y - H / 2) * 0.35, 62, H - 62);
          suB.mult = 0.88;
        } else {
          suB.state = AI_STATES.RECOVER_POSITION;
          suB.targetX = clamp(puck.x + sign * 65, 58, W - 58);
          suB.targetY = clamp(H / 2 + (puck.y < H / 2 ? 78 : -78), 44, H - 44);
          suB.mult = 0.90;
        }
        suB.wantSprint = false;
        if (support.stamina < CFG.ai.recoverStaminaThreshold && len(suB.targetX - support.x, suB.targetY - support.y) < 42) {
          suB.state = AI_STATES.RECOVER_STAMINA;
          suB.mult = 0.68;
        }
      }
    } else {
      clearPlayerAIControl(support);
    }
  }

  function updateTeamDecisions(ctx, dt) {
    if (reboundCtx.active) {
      reboundCtx.timer -= dt;
      if (reboundCtx.timer <= 0) reboundCtx.active = false;
    }
    for (let i = 0; i < brainList.length; i++) {
      const b = brainList[i];
      if (b.targetLockTimer > 0) b.targetLockTimer -= dt;
      if (b.feintTimer > 0) b.feintTimer -= dt;
      if (b.passLoopTimer > 0) b.passLoopTimer -= dt;
      if (b.errorRefreshTimer > 0) b.errorRefreshTimer -= dt;
    }
    updateTeamDecisionsForTeam(0, ctx, dt);
    updateTeamDecisionsForTeam(1, ctx, dt);
  }

  // Per-frame smooth steering with separation, goalie-crease clearance, board awareness & stuck recovery
  function steerPlayer(p, ctx, dt) {
    const { players, puck, selected, difficulty, executeShotFn, executePassFn, startCheckFn, pokeCheckFn } = ctx;
    const diff = getDiffProfile(difficulty, p.team);

    // Goalkeepers are ALWAYS AI-controlled; never command the currently selected human skater
    if (p.role !== 'goalie' && isHumanSelectedPlayer(p, selected)) {
      clearPlayerAIControl(p);
      return { tx: p.x, ty: p.y, mult: 0, wantSprint: false };
    }

    // Goalkeeper AI: delegates to PocketPuckGoalie state machine & angle-based crease controller
    if (p.role === 'goalie') {
      if (global.PocketPuckGoalie && typeof global.PocketPuckGoalie.decideAndSteer === 'function') {
        return global.PocketPuckGoalie.decideAndSteer(p, ctx, dt);
      }
      const ownGoalX = p.team === 0 ? 0 : W;
      const sign = p.team === 0 ? 1 : -1;
      if (puck.owner === p) {
        const mate = players.find(q => q.team === p.team && q.role === 'skater' && q.status !== 'knockdown')
          || players.find(q => q.team === p.team && q.role === 'skater');
        if (mate) executePassFn(p, mate, CFG.shot.goalieClearSpeed);
      }
      goalieReactTimers[p.team] -= dt;
      if (goalieReactTimers[p.team] <= 0) {
        goalieReactTimers[p.team] = diff.goalieReactDelaySec;
        const py = puck.owner ? puck.owner.y : (puck.y + puck.vy * 0.14 * diff.predictionFactor);
        goalieTargetY[p.team] = clamp(py, H / 2 - GW / 2 + 8, H / 2 + GW / 2 - 8);
      }
      return { tx: ownGoalX + sign * 22, ty: goalieTargetY[p.team], mult: 0.90, wantSprint: false };
    }

    const b = getBrain(p);
    if (!b) return { tx: p.x, ty: p.y, mult: 0, wantSprint: false };

    // Handle active AI charge execution (strictly uses same charge durations & stamina rules as human!)
    if (p.aiChargeTimer > 0) {
      p.aiChargeTimer -= dt;
      p.chargeRatio = clamp(1 - p.aiChargeTimer / Math.max(0.01, p.aiChargeGoal), 0, 1);
      if (p.chargeMode === 'shoot') {
        if (puck.owner !== p) {
          p.aiChargeTimer = 0; p.chargeMode = null; p.chargeRatio = 0;
        } else if (p.aiChargeTimer <= 0) {
          const ratio = clamp(p.aiChargeGoal / CFG.charge.maxDurationSec, 0, 1);
          p.chargeMode = null; p.chargeRatio = 0;
          executeShotFn(p, ratio);
        }
        return { tx: b.shotTargetX, ty: b.shotTargetY, mult: 0.72, wantSprint: false };
      }
      if (p.chargeMode === 'check') {
        if (p.aiChargeTimer <= 0) {
          const tier = p.aiChargeGoal >= CFG.charge.fullThresholdSec ? 2 : p.aiChargeGoal >= CFG.charge.mediumThresholdSec ? 1 : 0;
          p.chargeMode = null; p.chargeRatio = 0;
          startCheckFn(p, tier);
        }
        return { tx: b.predX, ty: b.predY, mult: 0.80, wantSprint: false };
      }
    }

    // AI one-timer execution at physical stick-contact distance when receiving a pass
    if (b.pendingAction && b.pendingAction.type === 'onetimer') {
      if (puck.owner || puck.passTarget !== p || p.status !== 'normal') {
        b.pendingAction = null;
      } else {
        const otR = CFG.passing ? CFG.passing.oneTimer.contactRadius : 34;
        if (len(puck.x - p.x, puck.y - p.y) <= otR && typeof ctx.executeOneTimerFn === 'function') {
          const act = b.pendingAction;
          b.pendingAction = null;
          ctx.executeOneTimerFn(p, act.chargeRatio, act.ty);
          return { tx: p.x + p.fx * 10, ty: p.y + p.fy * 10, mult: 0.9, wantSprint: false };
        }
      }
    }

    // Dispatch queued tactical action once reaction delay expires
    if (b.pendingAction && p.status === 'normal') {
      b.reactionTimer -= dt;
      if (b.reactionTimer <= 0) {
        const act = b.pendingAction;
        b.pendingAction = null;
        if (act.type === 'shoot' && puck.owner === p && p.cool <= 0) {
          if (act.chargeRatio >= 0.32 && p.stamina >= CFG.shot.staminaCostStandard) {
            p.chargeMode = 'shoot';
            p.aiChargeGoal = clamp(act.chargeRatio * CFG.charge.maxDurationSec, 0.22, CFG.charge.maxDurationSec);
            p.aiChargeTimer = p.aiChargeGoal;
            b.shotTargetX = act.tx; b.shotTargetY = act.ty;
          } else {
            executeShotFn(p, act.chargeRatio);
          }
        } else if (act.type === 'pass' && puck.owner === p && act.target && act.target.status !== 'knockdown' && p.cool <= 0) {
          executePassFn(p, act.target, act.speed || CFG.shot.passSpeed, act.tx, act.ty, !!act.isBank);
          notifyPass(p, act.target);
        } else if (act.type === 'poke' && puck.owner !== p && typeof pokeCheckFn === 'function') {
          pokeCheckFn(p);
        } else if (act.type === 'check' && puck.owner !== p && p.cool <= 0 && p.stamina >= CFG.check.staminaLight) {
          if (act.checkTier >= 1 && p.stamina >= (act.checkTier === 2 ? CFG.check.staminaHeavy : CFG.check.staminaMedium)) {
            p.chargeMode = 'check';
            p.aiChargeGoal = act.checkTier === 2 ? 0.78 : 0.34;
            p.aiChargeTimer = p.aiChargeGoal;
            b.predX = act.target ? act.target.x : b.targetX;
            b.predY = act.target ? act.target.y : b.targetY;
          } else {
            startCheckFn(p, 0);
          }
        }
      }
    }

    // Stuck-against-boards detection & automatic recovery steering
    if (p.status === 'normal' && len(b.targetX - p.x, b.targetY - p.y) > 48) {
      b.stuckTimer += dt;
      if (b.stuckTimer >= CFG.ai.stuckWindowSec) {
        const moved = len(p.x - b.lastCheckX, p.y - b.lastCheckY);
        b.lastCheckX = p.x; b.lastCheckY = p.y;
        b.stuckTimer = 0;
        if (moved < CFG.ai.stuckMoveThreshold) {
          b.stuckCount++;
          b.unstuckTimer = CFG.ai.unstuckDurationSec;
          b.unstuckX = W * 0.5;
          b.unstuckY = H * 0.5 + (p.y < H / 2 ? 40 : -40);
        }
      }
    } else {
      b.stuckTimer = 0;
      b.lastCheckX = p.x;
      b.lastCheckY = p.y;
    }

    if (b.unstuckTimer > 0) {
      b.unstuckTimer -= dt;
      return { tx: b.unstuckX, ty: b.unstuckY, mult: 0.95, wantSprint: false };
    }

    // Lightweight steering adjustments: teammate separation, own-goalie crease avoidance, board awareness
    let tx = b.targetX;
    let ty = b.targetY;

    for (let i = 0; i < players.length; i++) {
      const other = players[i];
      if (other === p || other.team !== p.team) continue;
      if (other.role === 'goalie') {
        const dG = len(p.x - other.x, p.y - other.y);
        if (dG < CFG.ai.goalieCreaseClearDist && dG > 0.1) {
          const push = (CFG.ai.goalieCreaseClearDist - dG) * 1.4;
          tx += ((p.x - other.x) / dG) * push;
          ty += ((p.y - other.y) / dG) * push;
        }
      } else if (puck.owner !== other && other.status !== 'knockdown') {
        const dM = len(p.x - other.x, p.y - other.y);
        if (dM < CFG.ai.teammateSeparationDist && dM > 0.1) {
          const push = (CFG.ai.teammateSeparationDist - dM) * 0.95;
          tx += ((p.x - other.x) / dM) * push;
          ty += ((p.y - other.y) / dM) * push;
        }
      }
    }

    // Board margin steering (keep skates off dead corners unless actively chasing loose puck right at rail)
    const bm = b.state === AI_STATES.PURSUE_PUCK ? 14 : CFG.ai.boardAvoidMargin;
    tx = clamp(tx, bm, W - bm);
    ty = clamp(ty, bm, H - bm);

    return {
      tx,
      ty,
      mult: clamp(b.mult, 0.3, 1.0),
      wantSprint: !!b.wantSprint && !p.chargeMode,
    };
  }

  global.PocketPuckAI = {
    AI_STATES,
    AI_ROLES,
    reset,
    setTeamTactics,
    notifyShot,
    notifyGoalieSave,
    notifyPass,
    notifyPossessionChange,
    notifySelectionChange,
    updateTeamDecisions,
    steerPlayer,
    getPlayerBrain: getBrain,
  };
})(window);
