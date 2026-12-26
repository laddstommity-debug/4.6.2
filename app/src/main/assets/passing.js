'use strict';

/**
 * Pocket Puck v2.8 — Predictive Lead Passing, Variable Pass Strength, Bank Passes,
 * Three-Tier Pass Assistance, Physical Pass Interceptions & Give-and-Go Engine.
 *
 * Design principles:
 *  - Zero artificial mid-flight homing: once released, passes obey ice friction & board bounce.
 *  - Prediction uses receiver position, velocity, skating direction, acceleration, travel time,
 *    rink bounds, and nearby opposition defenders.
 *  - Interceptions require genuine physical stick reach, orientation, reaction time, and clear path.
 *  - Human control remains strictly on the human team's skaters (never opponents or goalies).
 */
(function initPassingSystem(global) {
  const CFG = global.GAME_CONFIG;
  const W = CFG.rink.width;
  const H = CFG.rink.height;
  const GW = CFG.rink.goalWidth;

  const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
  const len = Math.hypot;
  const lerp = (a, b, t) => a + (b - a) * t;

  // Per-team Give-and-Go tactical context
  const giveAndGo = [
    { active: false, timer: 0, passerId: -1, receiverId: -1, intent: 'diagonal', sideY: 1 },
    { active: false, timer: 0, passerId: -1, receiverId: -1, intent: 'diagonal', sideY: 1 },
  ];

  function distPointToSeg(px, py, ax, ay, bx, by) {
    const abx = bx - ax, aby = by - ay;
    const ab2 = abx * abx + aby * aby;
    if (ab2 < 0.0001) return len(px - ax, py - ay);
    const t = clamp(((px - ax) * abx + (py - ay) * aby) / ab2, 0, 1);
    return len(px - (ax + abx * t), py - (ay + aby * t));
  }

  function pointProjT(px, py, ax, ay, bx, by) {
    const abx = bx - ax, aby = by - ay;
    const ab2 = abx * abx + aby * aby;
    if (ab2 < 0.0001) return 0;
    return ((px - ax) * abx + (py - ay) * aby) / ab2;
  }

  function createEmptyTeamPassStats() {
    return {
      passesAttempted: 0,
      passesCompleted: 0,
      interceptions: 0,
      assists: 0,
      oneTimersAttempted: 0,
      oneTimerGoals: 0,
      bankPassesSuccessful: 0,
    };
  }

  function createMatchStats() {
    return {
      teams: [createEmptyTeamPassStats(), createEmptyTeamPassStats()],
    };
  }

  function resetAll() {
    for (let t = 0; t < 2; t++) {
      giveAndGo[t].active = false;
      giveAndGo[t].timer = 0;
      giveAndGo[t].passerId = -1;
      giveAndGo[t].receiverId = -1;
    }
  }

  /**
   * Smoothly tracks skater acceleration (ax, ay) so lead prediction accounts for
   * skaters accelerating out of turns or sprinting into space.
   */
  function updateKinematics(players, dt) {
    if (!players || dt <= 0.0001) return;
    const alpha = 1 - Math.exp(-10 * dt);
    for (let i = 0; i < players.length; i++) {
      const p = players[i];
      const prevVx = p._prevVx !== undefined ? p._prevVx : p.vx;
      const prevVy = p._prevVy !== undefined ? p._prevVy : p.vy;
      const rawAx = clamp((p.vx - prevVx) / dt, -520, 520);
      const rawAy = clamp((p.vy - prevVy) / dt, -520, 520);
      p.ax = (p.ax || 0) + (rawAx - (p.ax || 0)) * alpha;
      p.ay = (p.ay || 0) + (rawAy - (p.ay || 0)) * alpha;
      p._prevVx = p.vx;
      p._prevVy = p.vy;
      if (p.passSwingTimer > 0) p.passSwingTimer = Math.max(0, p.passSwingTimer - dt);
      if (p.oneTimerSwingTimer > 0) p.oneTimerSwingTimer = Math.max(0, p.oneTimerSwingTimer - dt);
    }

    for (let t = 0; t < 2; t++) {
      if (giveAndGo[t].active) {
        giveAndGo[t].timer -= dt;
        if (giveAndGo[t].timer <= 0) giveAndGo[t].active = false;
      }
    }
  }

  /**
   * Compute variable pass speed from hold ratio (0..1) and distance.
   * Quick taps (< quickTapThresholdSec) deliver immediate 1.00x base pass (or auto-scaled distance speed in Assisted).
   */
  function computePassSpeed(chargeRatio, dist = 160, autoScaleDist = true) {
    const pc = CFG.passing;
    const r = clamp(chargeRatio || 0, 0, 1);
    let mult = pc.powerMultipliers.standard; // 1.00
    if (r > 0.01) {
      // Scale smoothly from 1.00 -> 1.25 (50%) -> 1.50 (100%)
      mult = r <= 0.5
        ? lerp(pc.powerMultipliers.standard, pc.powerMultipliers.driven, r * 2)
        : lerp(pc.powerMultipliers.driven, pc.powerMultipliers.max, (r - 0.5) * 2);
    } else if (autoScaleDist) {
      // Assisted quick pass automatically adapts slightly for long cross-ice feeds (still crisp & controllable)
      const distFactor = clamp((dist - 140) / 260, 0, 1);
      mult = lerp(1.00, 1.18, distFactor);
    }
    return clamp(pc.baseSpeed * mult, pc.baseSpeed, pc.maxSpeed);
  }

  /**
   * Evaluates lane safety from (ax, ay) to (bx, by) against opponent skaters & goalies.
   * Returns 0 (blocked) .. 1 (wide open).
   */
  function evaluateLaneClearance(ax, ay, bx, by, opps, passSpeed) {
    const segLen = len(bx - ax, by - ay);
    if (segLen < 1) return 0;
    const travelT = segLen / Math.max(120, passSpeed || CFG.passing.baseSpeed);
    let worstRisk = 0;

    for (let i = 0; i < opps.length; i++) {
      const o = opps[i];
      if (o.status === 'knockdown') continue;
      const tProj = pointProjT(o.x, o.y, ax, ay, bx, by);
      if (tProj < -0.04 || tProj > 1.05) continue;
      const perp = distPointToSeg(o.x, o.y, ax, ay, bx, by);
      const bodyR = o.role === 'goalie' ? 28 : 22;
      if (perp < bodyR) {
        worstRisk = Math.max(worstRisk, 1 - (perp / (bodyR + 5)) * 0.22);
        continue;
      }
      const reachT = Math.max(0, clamp(tProj, 0, 1) * travelT - CFG.passing.interception.minReactionSec);
      const oppReach = bodyR + reachT * 145;
      if (perp < oppReach) {
        const risk = clamp(1 - (perp - bodyR) / Math.max(1, oppReach - bodyR + 8), 0.10, 0.90);
        if (risk > worstRisk) worstRisk = risk;
      }
    }
    return clamp(1 - worstRisk, 0, 1);
  }

  /**
   * Predictive lead pass point calculation:
   *  - Stationary receiver -> aim straight to their stick blade.
   *  - Moving receiver -> iterative puck travel time estimation accounting for friction,
   *    current velocity, skating direction, acceleration, bounded lead limits, rink bounds,
   *    and gentle open-space bias away from nearest defender.
   */
  function computePredictiveLeadPoint(passer, receiver, passSpeed, players, predScale = 1.0) {
    const pr = CFG.passing.prediction;
    if (!passer || !receiver) return { x: 0, y: 0, travelT: 0, isStationary: true, leadDist: 0 };

    const spd = len(receiver.vx, receiver.vy);
    const bladeX = clamp(receiver.x + receiver.fx * pr.stickBladeLeadPx, pr.boundaryMargin, W - pr.boundaryMargin);
    const bladeY = clamp(receiver.y + receiver.fy * pr.stickBladeLeadPx, pr.boundaryMargin, H - pr.boundaryMargin);

    // If stationary, deliver directly onto receiver's stick blade
    if (spd < pr.stationarySpeedThreshold) {
      const d = len(bladeX - passer.x, bladeY - passer.y);
      return {
        x: bladeX,
        y: bladeY,
        travelT: d / Math.max(120, passSpeed),
        isStationary: true,
        leadDist: 0,
      };
    }

    const k = CFG.shot.puckFriction;
    const effSpd = Math.max(140, passSpeed);
    let t = clamp(len(receiver.x - passer.x, receiver.y - passer.y) / effSpd, 0.06, pr.maxLeadTimeSec);

    // Blend current velocity with skating facing direction so turns carry forward smoothly
    const blendVx = lerp(receiver.fx * spd, receiver.vx, 0.78);
    const blendVy = lerp(receiver.fy * spd, receiver.vy, 0.78);
    const ax = receiver.ax || 0;
    const ay = receiver.ay || 0;

    let tx = receiver.x;
    let ty = receiver.y;

    for (let iter = 0; iter < 3; iter++) {
      const tClamped = Math.min(t, pr.maxLeadTimeSec) * clamp(predScale, 0.35, 1.05);
      // Include bounded acceleration term (0.5 * a * t^2 * accelWeight) + stick-blade bias inside cap
      let leadDx = blendVx * tClamped + 0.5 * ax * tClamped * tClamped * pr.accelWeight + receiver.fx * 6;
      let leadDy = blendVy * tClamped + 0.5 * ay * tClamped * tClamped * pr.accelWeight + receiver.fy * 6;

      const leadMag = len(leadDx, leadDy);
      if (leadMag > pr.maxLeadDistancePx && leadMag > 0.001) {
        const s = pr.maxLeadDistancePx / leadMag;
        leadDx *= s;
        leadDy *= s;
      }

      tx = clamp(receiver.x + leadDx, pr.boundaryMargin, W - pr.boundaryMargin);
      ty = clamp(receiver.y + leadDy, pr.boundaryMargin, H - pr.boundaryMargin);

      // Account for puck friction over path distance: d ≈ v0 * (1 - exp(-k*t)) / k
      const distToPt = len(tx - passer.x, ty - passer.y);
      const arg = clamp(1 - (distToPt * k) / effSpd, 0.25, 0.99);
      t = clamp(-Math.log(arg) / Math.max(0.01, k), 0.05, pr.maxLeadTimeSec);
    }

    // Subtle open-ice nudge away from closest marking defender
    if (players && players.length) {
      let nearestOpp = null, nearestD = 68;
      for (let i = 0; i < players.length; i++) {
        const o = players[i];
        if (o.team === passer.team || o.role === 'goalie' || o.status === 'knockdown') continue;
        const d = len(o.x - tx, o.y - ty);
        if (d < nearestD) { nearestD = d; nearestOpp = o; }
      }
      if (nearestOpp && nearestD > 1) {
        const awayX = (tx - nearestOpp.x) / nearestD;
        const awayY = (ty - nearestOpp.y) / nearestD;
        const nudge = (68 - nearestD) * pr.oppAvoidWeight;
        tx = clamp(tx + awayX * nudge, pr.boundaryMargin, W - pr.boundaryMargin);
        ty = clamp(ty + awayY * nudge, pr.boundaryMargin, H - pr.boundaryMargin);
      }
    }

    // Enforce bounded lead cap strictly after open-ice adjustment
    const finalDx = tx - receiver.x;
    const finalDy = ty - receiver.y;
    const finalDist = len(finalDx, finalDy);
    if (finalDist > pr.maxLeadDistancePx && finalDist > 0.001) {
      const s = pr.maxLeadDistancePx / finalDist;
      tx = clamp(receiver.x + finalDx * s, pr.boundaryMargin, W - pr.boundaryMargin);
      ty = clamp(receiver.y + finalDy * s, pr.boundaryMargin, H - pr.boundaryMargin);
    }

    return {
      x: tx,
      y: ty,
      travelT: t,
      isStationary: false,
      leadDist: len(tx - receiver.x, ty - receiver.y),
    };
  }

  /**
   * Evaluates deliberate single-bounce bank passes off the top (y = minBoard) or bottom (y = maxBoard) rink boards.
   * Uses physical mirror reflection + boardBounce energy loss (0.80) + two-segment defender clearance.
   */
  function evaluateBankPassPlan(passer, receiver, predPt, opps, passSpeed) {
    if (!passer || !receiver || !predPt) return null;
    const bp = CFG.passing.bankPass;
    const wallTop = CFG.rink.puckMargin + 2;
    const wallBot = H - CFG.rink.puckMargin - 2;
    const walls = [
      { y: wallTop, ny: 1, tag: 'top' },
      { y: wallBot, ny: -1, tag: 'bottom' },
    ];

    const directLane = evaluateLaneClearance(passer.x, passer.y, predPt.x, predPt.y, opps, passSpeed);
    let bestPlan = null;
    let bestScore = -999;

    for (let wi = 0; wi < walls.length; wi++) {
      const w = walls[wi];
      // Mirror target across horizontal wall y = w.y
      const yMirror = 2 * w.y - predPt.y;
      const denom = yMirror - passer.y;
      if (Math.abs(denom) < 20) continue;
      const tHit = (w.y - passer.y) / denom;
      if (tHit <= 0.08 || tHit >= 0.92) continue;

      const xHit = passer.x + (predPt.x - passer.x) * tHit;
      if (xHit < bp.minBoardClearance + 22 || xHit > W - bp.minBoardClearance - 22) continue;

      const dx1 = xHit - passer.x, dy1 = w.y - passer.y;
      const d1 = len(dx1, dy1);
      const d2 = len(predPt.x - xHit, predPt.y - w.y);
      if (d1 < 28 || d2 < 24 || d1 + d2 > 540) continue;

      // Angle of incidence relative to wall tangent (horizontal)
      const grazeDeg = Math.abs(Math.atan2(Math.abs(dy1), Math.max(1, Math.abs(dx1)))) * (180 / Math.PI);
      if (grazeDeg < bp.minAngleDeg || grazeDeg > bp.maxAngleDeg) continue;

      // Recompute slight lead adjustment due to longer reflected travel time & 0.80 bounce energy loss
      const postBounceSpeed = Math.max(160, passSpeed * bp.energyRetention);
      const totalTravelT = d1 / Math.max(120, passSpeed) + d2 / postBounceSpeed;
      const rSpd = len(receiver.vx, receiver.vy);
      const adjTx = rSpd > 22
        ? clamp(receiver.x + receiver.vx * Math.min(totalTravelT, 0.72) * 0.78, 28, W - 28)
        : predPt.x;
      const adjTy = rSpd > 22
        ? clamp(receiver.y + receiver.vy * Math.min(totalTravelT, 0.72) * 0.78, 28, H - 28)
        : predPt.y;

      const yMir2 = 2 * w.y - adjTy;
      const xHit2 = clamp(passer.x + (adjTx - passer.x) * ((w.y - passer.y) / (yMir2 - passer.y || 1)), 48, W - 48);

      const lane1 = evaluateLaneClearance(passer.x, passer.y, xHit2, w.y, opps, passSpeed);
      const lane2 = evaluateLaneClearance(xHit2, w.y, adjTx, adjTy, opps, postBounceSpeed);
      const combinedLane = Math.min(lane1, lane2) * 0.7 + (lane1 + lane2) * 0.15;

      // Check how much clearer this bank route is compared to the direct lane
      const clearGain = combinedLane - directLane;
      if (combinedLane < 0.50) continue;

      // Boost bank speed slightly so reflected pass still arrives crisply after 0.80 bounce retention
      const boostedSpeed = clamp(passSpeed * 1.12, CFG.passing.baseSpeed, CFG.passing.maxSpeed);
      const wallDist = len(xHit2 - passer.x, w.y - passer.y) || 1;
      const dirUx = (xHit2 - passer.x) / wallDist;
      const dirUy = (w.y - passer.y) / wallDist;

      const score = combinedLane * 0.85 + clearGain * 0.55 - (d1 + d2) / 900;
      if (score > bestScore) {
        bestScore = score;
        bestPlan = {
          isBank: true,
          wallTag: w.tag,
          wallX: xHit2,
          wallY: w.y,
          tx: xHit2,
          ty: w.y,
          finalTx: adjTx,
          finalTy: adjTy,
          dirUx,
          dirUy,
          lane: combinedLane,
          directLane,
          clearGain,
          speed: boostedSpeed,
          totalTravelT,
        };
      }
    }

    return bestPlan;
  }

  /**
   * Resolves human PASS target & aim respecting Passing Assistance Level:
   *  - ASSISTED: forgiving cone + predictive lead + optional smart bank pass when aimed at wall or clearly blocked.
   *  - SEMI: strong joystick influence; passes into open space if aimed clearly off-teammate.
   *  - MANUAL: follows joystick direction strictly; no target auto-lock, natural physical collection.
   */
  function buildHumanPassPlan(passer, players, joyVec, prefs, chargeRatio) {
    const assistLevel = (prefs && prefs.passAssist) || CFG.passing.assistance.defaultLevel;
    const bankAssist = prefs ? prefs.bankPassAssist !== false : CFG.passing.assistance.defaultBankAssist;
    const pa = CFG.passing.assistance;

    const mates = players.filter(q => q !== passer && q.team === passer.team && q.role === 'skater' && q.status !== 'knockdown');
    const opps = players.filter(q => q.team !== passer.team && q.status !== 'knockdown');

    const rawJx = joyVec ? joyVec[0] : 0;
    const rawJy = joyVec ? joyVec[1] : 0;
    const jMag = len(rawJx, rawJy);
    const hasJoy = jMag > 0.16;
    const aimUx = hasJoy ? rawJx / jMag : passer.fx;
    const aimUy = hasJoy ? rawJy / jMag : passer.fy;

    // Keep distance compensation continuous across the tap/hold boundary.
    const feedSpeed = d => {
      const base=computePassSpeed(chargeRatio,d,false);
      if(assistLevel!=='assisted')return base;
      const floor=clamp(350+(d-80)*.39,350,478);
      return Math.max(base,lerp(floor,CFG.passing.maxSpeed,chargeRatio||0));
    };

    // MANUAL mode: pass directly along joystick direction with minimal directional assistance
    if (assistLevel === 'manual') {
      const distDefault = 195;
      const spd = computePassSpeed(chargeRatio, distDefault, false);
      const tx = clamp(passer.x + aimUx * 220, 12, W - 12);
      const ty = clamp(passer.y + aimUy * 220, 12, H - 12);
      return {
        target: null,
        tx,
        ty,
        finalTx: tx,
        finalTy: ty,
        speed: spd,
        isBank: false,
        assistLevel,
        previewPoints: [[passer.x, passer.y], [tx, ty]],
      };
    }

    // Evaluate best teammate candidate
    let bestMate = null;
    let bestScore = -999;
    let bestPred = null;
    let bestDot = 0;

    const maxConeCos = Math.cos((assistLevel === 'assisted' ? pa.assistedMaxConeDeg : pa.semiMaxConeDeg) * (Math.PI / 180));

    for (let i = 0; i < mates.length; i++) {
      const m = mates[i];
      const baseDist = len(m.x - passer.x, m.y - passer.y);
      const estSpd = feedSpeed(baseDist);
      let pred = computePredictiveLeadPoint(passer, m, estSpd, players, assistLevel === 'assisted' ? 1.0 : 0.85);
      if(assistLevel==='assisted'){
        // Prefer a reachable pocket on the receiver's route over feeding a defender.
        const origin=pred, v=len(m.vx,m.vy);
        const ux=v>22?m.vx/v:aimUx,uy=v>22?m.vy/v:aimUy;
        const lead=hasJoy?clamp(aimUx*ux+aimUy*uy,0,1)*(6+14*chargeRatio):0;
        let best=-Infinity;
        for(const [ahead,side] of [[lead,0],[0,0],[-17,0],[lead,20],[lead,-20]]){
          const x=clamp(origin.x+ux*ahead-uy*side,24,W-24);
          const y=clamp(origin.y+uy*ahead+ux*side,24,H-24);
          const open=evaluateLaneClearance(passer.x,passer.y,x,y,opps,estSpd);
          let space=72;
          for(const o of opps)space=Math.min(space,len(x-o.x-o.vx*.12,y-o.y-o.vy*.12));
          const score=open+space*.006-Math.abs(ahead-lead)*.006-Math.abs(side)*.006;
          if(score>best){best=score;pred={...origin,x,y}}
        }
      }
      const dx = pred.x - passer.x, dy = pred.y - passer.y;
      const dist = len(dx, dy) || 1;
      const dot = (dx / dist) * aimUx + (dy / dist) * aimUy;
      const lane = evaluateLaneClearance(passer.x, passer.y, pred.x, pred.y, opps, estSpd);

      // Score combines joystick alignment (higher weight in Semi) + lane openness + forward position
      const dirWeight = assistLevel === 'semi' ? pa.semiDirWeight : pa.assistedDirWeight;
      const sc = dot * dirWeight * 1.45 + lane * 0.45 - dist / 900;
      if (sc > bestScore) {
        bestScore = sc;
        bestMate = m;
        bestPred = pred;
        bestDot = dot;
      }
    }

    // Semi-Assisted open-space pass: if joystick intentionally steers outside semi cone, pass into open space
    if (assistLevel === 'semi' && hasJoy && (!bestMate || bestDot < maxConeCos)) {
      const spaceDist = 175 * lerp(1.0, 1.35, clamp(chargeRatio || 0, 0, 1));
      const spd = computePassSpeed(chargeRatio, spaceDist, false);
      const tx = clamp(passer.x + aimUx * spaceDist, 20, W - 20);
      const ty = clamp(passer.y + aimUy * spaceDist, 20, H - 20);
      // Slight gentle directional pull only if moderately near a teammate
      const nearMate = bestMate && bestDot > 0.25 ? bestMate : null;
      return {
        target: nearMate,
        tx,
        ty,
        finalTx: tx,
        finalTy: ty,
        speed: spd,
        isBank: false,
        assistLevel,
        previewPoints: [[passer.x, passer.y], [tx, ty]],
      };
    }

    if (!bestMate || !bestPred) {
      const spd = computePassSpeed(chargeRatio, 180, false);
      const tx = clamp(passer.x + aimUx * 180, 20, W - 20);
      const ty = clamp(passer.y + aimUy * 180, 20, H - 20);
      return {
        target: null, tx, ty, finalTx: tx, finalTy: ty, speed: spd, isBank: false, assistLevel,
        previewPoints: [[passer.x, passer.y], [tx, ty]],
      };
    }

    const directDist = len(bestPred.x - passer.x, bestPred.y - passer.y);
    const directSpeed = feedSpeed(directDist);
    const directLane = evaluateLaneClearance(passer.x, passer.y, bestPred.x, bestPred.y, opps, directSpeed);

    // Check bank pass eligibility: ONLY when player clearly aims toward side board wall
    // OR bank assist is enabled & direct lane is obstructed while wall bounce matches directional intent
    if (bankAssist) {
      const bank = evaluateBankPassPlan(passer, bestMate, bestPred, opps, directSpeed);
      if (bank) {
        const wallDot = hasJoy ? (bank.dirUx * aimUx + bank.dirUy * aimUy) : -1;
        const clearlyAimedAtWall = hasJoy && wallDot >= CFG.passing.bankPass.humanWallDotThreshold && wallDot > bestDot + 0.12;
        const smartBlockedBypass = hasJoy && wallDot >= 0.79 && wallDot > bestDot + .05 && directLane < CFG.passing.bankPass.directBlockedThreshold && bank.clearGain >= CFG.passing.bankPass.minClearGain;
        if (clearlyAimedAtWall || smartBlockedBypass) {
          return {
            target: bestMate,
            tx: bank.tx,
            ty: bank.ty,
            finalTx: bank.finalTx,
            finalTy: bank.finalTy,
            speed: bank.speed,
            isBank: true,
            wallTag: bank.wallTag,
            assistLevel,
            previewPoints: [[passer.x, passer.y], [bank.tx, bank.ty], [bank.finalTx, bank.finalTy]],
          };
        }
      }
    }

    // Semi-Assisted blends predicted receiver point slightly toward joystick direction for space leading
    let outX = bestPred.x;
    let outY = bestPred.y;
    if (assistLevel === 'semi' && hasJoy) {
      const steerLead = 26 * clamp(jMag, 0, 1);
      outX = clamp(outX + aimUx * steerLead, 22, W - 22);
      outY = clamp(outY + aimUy * steerLead, 22, H - 22);
    }

    return {
      target: bestMate,
      tx: outX,
      ty: outY,
      finalTx: outX,
      finalTy: outY,
      speed: directSpeed,
      isBank: false,
      assistLevel,
      previewPoints: [[passer.x, passer.y], [outX, outY]],
    };
  }

  /**
   * Swept physical pass interception check called during updatePuckSwept substeps.
   * Requires defender stick blade in physical lane, orientation awareness, reaction window,
   * and unblocked path (cannot intercept straight through another skater's body).
   */
  function trySweptPassInterception(puck, prevX, prevY, players, transferFn, onInterceptFn) {
    if (!puck || puck.owner || puck.transferredThisTick) return false;
    if (puck.state !== 'PASS_IN_TRANSIT') return false;

    const ic = CFG.passing.interception;
    if ((puck.passElapsedSec || 0) < ic.minReactionSec) return false;

    const passSpd = len(puck.vx, puck.vy);
    const pUx = passSpd > 0.01 ? puck.vx / passSpd : 1;
    const pUy = passSpd > 0.01 ? puck.vy / passSpd : 0;

    let bestDef = null;
    let bestScore = Infinity;

    for (let i = 0; i < players.length; i++) {
      const d = players[i];
      if (d.role !== 'skater' || d.status === 'knockdown') continue;
      if (d.reclaimCooldown > 0 || d.cool > 0 || d.diveTimer > 0) continue;
      if (d === puck.lastShooter && puck.shooterGraceTimer > 0) continue;
      // Only opposing team defenders intercept passes (intended team collects normally via resolvePossessionConflict)
      if (puck.passTeam != null && d.team === puck.passTeam) continue;
      if (puck.passTarget && d.team === puck.passTarget.team) continue;

      // Stick blade & body positions
      // Sample heel, centre and toe against this substep's puck path.
      const a=d.angle??Math.atan2(d.fy,d.fx),u=Math.cos(a),v=Math.sin(a);
      const extension=d.pokeTimer>0?Math.sin(Math.PI*d.pokeTimer/CFG.poke.durationSec):0;
      const dx=27*u-12*v,dy=27*v+12*u;
      const bx=dx+((d.pokeDirX??u)*44-dx)*extension;
      const by=dy+((d.pokeDirY??v)*44-dy)*extension;
      const bladeX=clamp(d.x+bx,4,W-4),bladeY=clamp(d.y+by,4,H-4);
      const edge=Math.atan2(by,bx)-.36-.64*extension;
      const ex=Math.cos(edge)*8,ey=Math.sin(edge)*8;
      const distBlade=d.chargeMode==='shoot'||d.strikeLeft>0?Infinity:Math.min(
        distPointToSeg(bladeX,bladeY,prevX,prevY,puck.x,puck.y),
        distPointToSeg(bladeX-ex,bladeY-ey,prevX,prevY,puck.x,puck.y),
        distPointToSeg(bladeX+ex,bladeY+ey,prevX,prevY,puck.x,puck.y));
      const distBody = distPointToSeg(d.x, d.y, prevX, prevY, puck.x, puck.y);

      const minD = Math.min(distBlade+6, distBody * 1.05);
      if (minD > ic.reachRadius) continue;

      // Must be reasonably facing/engaged toward puck (blocks passive stationary back-to-play intercepts)
      const toPuckX = puck.x - d.x, toPuckY = puck.y - d.y;
      const toLen = len(toPuckX, toPuckY) || 1;
      const facingDot = d.fx * (toPuckX / toLen) + d.fy * (toPuckY / toLen);
      const movSpd = len(d.vx, d.vy);
      if (facingDot < ic.minFacingCos && movSpd < 45) continue;

      // Cannot intercept physically through another skater standing directly between puck & defender
      let occluded = false;
      for (let j = 0; j < players.length; j++) {
        const other = players[j];
        if (other === d || other.status === 'knockdown') continue;
        const tB = pointProjT(other.x, other.y, puck.x, puck.y, bladeX, bladeY);
        if (tB > 0.08 && tB < 0.92) {
          const dOcc = distPointToSeg(other.x, other.y, puck.x, puck.y, bladeX, bladeY);
          if (dOcc < ic.blockerBodyRadius) { occluded = true; break; }
        }
      }
      if (occluded) continue;

      // Fast driven/max passes have slightly tighter intercept margin unless defender moves across lane
      const closingBonus = (d.vx * (-pUx) + d.vy * (-pUy)) > 25 ? -3.0 : 0;
      const score = minD + closingBonus;
      if (score < bestScore) {
        bestScore = score;
        bestDef = d;
      }
    }

    if (!bestDef) return false;

    const won = transferFn(bestDef, null, 'pass_intercept');
    if (won && typeof onInterceptFn === 'function') {
      onInterceptFn(bestDef);
    }
    return won;
  }

  /**
   * Registers a Give-and-Go sequence right after a pass is released.
   */
  function registerPassEvent(passer, receiver) {
    if (!passer || !receiver || passer.role !== 'skater' || receiver.role !== 'skater') return;
    if (passer.team !== receiver.team) return;
    const t = passer.team;
    const sign = t === 0 ? 1 : -1;
    const goalX = t === 0 ? W : 0;

    // Decide tactical Give-and-Go intention based on court position
    const receiverAttacking = (receiver.x - passer.x) * sign >= -20;
    const farSideY = receiver.y < H * 0.5 ? 1 : -1;
    let intent = 'diagonal';
    if (Math.abs(goalX - receiver.x) < 235) {
      intent = 'far_post';
    } else if (!receiverAttacking && Math.abs(goalX - passer.x) < 290) {
      intent = 'cover_drop';
    }

    giveAndGo[t].active = true;
    giveAndGo[t].timer = CFG.passing.giveAndGo.windowSec;
    giveAndGo[t].passerId = passer.id;
    giveAndGo[t].receiverId = receiver.id;
    giveAndGo[t].intent = intent;
    giveAndGo[t].sideY = farSideY;
  }

  function clearTeamGiveAndGo(team) {
    if (team !== 0 && team !== 1) return;
    giveAndGo[team].active = false;
    giveAndGo[team].timer = 0;
  }

  /**
   * Evaluates Give-and-Go attacking movement for the original passer right after passing
   * while teammate holds or is receiving the puck.
   */
  function computeGiveAndGoTarget(passer, receiverOrCarrier, opps, goalX, ownGoalX, sign) {
    const t = passer.team;
    const gag = giveAndGo[t];
    if (!gag.active || gag.passerId !== passer.id || !receiverOrCarrier) return null;
    if (receiverOrCarrier.id !== gag.receiverId) return null;

    const gg = CFG.passing.giveAndGo;
    const mate = receiverOrCarrier;

    // Check defensive danger (if both opponents are behind the passer, drop slightly for cover)
    let oppsAheadOfBall = 0;
    let nearestOppAhead = null, minOppD = 999;
    for (let i = 0; i < opps.length; i++) {
      const o = opps[i];
      if (o.role === 'goalie' || o.status === 'knockdown') continue;
      if ((o.x - mate.x) * sign < -24) oppsAheadOfBall++;
      const d = len(o.x - passer.x, o.y - passer.y);
      if (d < minOppD) { minOppD = d; nearestOppAhead = o; }
    }

    let tx, ty, wantSprint = false, mult = 0.98, modeLabel = 'SUPPORT_ATTACK';

    if ((t===0 && global.SlapshotV44?.getPosture()==='protect') || (oppsAheadOfBall >= 2 && Math.abs(ownGoalX - mate.x) < 260)) {
      // Remain behind the puck to provide safe defensive outlet & cover
      tx = clamp(mate.x - sign * 88, 54, W - 54);
      ty = clamp(H * 0.5 + gag.sideY * 62, 40, H - 40);
      modeLabel = 'DEFEND_GOAL';
      mult = 0.92;
    } else if (Math.abs(goalX - mate.x) < 240 || gag.intent === 'far_post') {
      // Cross-goal far-post one-timer run!
      tx = clamp(goalX - sign * 82, 58, W - 58);
      ty = clamp(H * 0.5 + gag.sideY * gg.farPostOffsetY, 44, H - 44);
      wantSprint = passer.stamina > 36 && len(tx - passer.x, ty - passer.y) > 80;
      modeLabel = 'POSITION_FOR_REBOUND';
    } else {
      // Diagonal attacking run into open space (around defender & clear of shooting lane)
      const evadeY = nearestOppAhead && minOppD < 95 ? (nearestOppAhead.y >= passer.y ? -42 : 42) : 0;
      tx = clamp(Math.max(passer.x * sign, mate.x * sign) * sign + sign * gg.diagonalAdvancePx, 58, W - 58);
      ty = clamp(H * 0.5 + gag.sideY * (66 + (mate.y < H * 0.5 ? 18 : 12)) + evadeY, 38, H - 38);
      wantSprint = passer.stamina > 34 && len(tx - passer.x, ty - passer.y) > 85;
      modeLabel = 'SUPPORT_ATTACK';
    }

    // Never occupy the same position as teammate or block teammate's shooting corridor
    const distMate = len(tx - mate.x, ty - mate.y);
    if (distMate < gg.minSepDist && distMate > 0.1) {
      tx = clamp(tx + ((tx - mate.x) / distMate) * (gg.minSepDist - distMate), 48, W - 48);
      ty = clamp(ty + ((ty - mate.y) / distMate) * (gg.minSepDist - distMate), 36, H - 36);
    }
    const projShot = pointProjT(tx, ty, mate.x, mate.y, goalX, H * 0.5);
    if (projShot > 0.05 && projShot < 0.95) {
      const distShot = distPointToSeg(tx, ty, mate.x, mate.y, goalX, H * 0.5);
      if (distShot < 36) {
        ty = clamp(H * 0.5 + gag.sideY * 68, 36, H - 36);
      }
    }

    return { tx, ty, mult, wantSprint, state: modeLabel };
  }

  global.PocketPuckPassing = {
    createMatchStats,
    resetAll,
    updateKinematics,
    computePassSpeed,
    evaluateLaneClearance,
    computePredictiveLeadPoint,
    evaluateBankPassPlan,
    buildHumanPassPlan,
    trySweptPassInterception,
    registerPassEvent,
    clearTeamGiveAndGo,
    computeGiveAndGoTarget,
  };
})(typeof window !== 'undefined' ? window : globalThis);
