'use strict';

/**
 * Centralized gameplay balancing & tuning parameters for Pocket Puck v2.6.5.
 * Adjust values here to tune pace, responsive analogue joystick, dedicated sprint, immediate body checks, auto poke checks, magnetism, shielding, stamina, collisions, controls, and AI.
 */
const GAME_CONFIG = Object.freeze({
  rink: {
    width: 760,
    height: 400,
    goalWidth: 116,
    playerMargin: 12,
    puckMargin: 2,
    playerCollisionRadius: 24,
    postRadius: 5.5,
  },

  match: {
    durationSec: 120,
    goalFreezeSec: 1.35,
    faceoffNoticeSec: 0.8,
  },

  skating: {
    selectedBaseSpeed: 180,
    aiAllyBaseSpeed: 180,        // Equal max speed to human player
    aiEnemyBaseSpeed: 180,       // Equal max speed across all difficulties
    aiEnemySpeedPerDiff: 0,      // Difficulty comes from intelligence, not speed cheats
    goalieAllySpeed: 125,
    goalieEnemyBaseSpeed: 125,
    goalieEnemySpeedPerDiff: 0,
    puckCarrierSpeedFactor: 0.94,
    chargeMinSpeedFactor: 0.75,  // Progressive slowdown up to -25% at max charge
    sprintMultiplier: 1.35,      // +35% max speed when sprinting (never stacks)
    sprintAccelMultiplier: 1.40, // +40% acceleration while sprinting
    sprintTurnFactor: 0.85,      // 85% normal turning responsiveness while sprinting
    accelSelected: 10.5,         // Snappy skating acceleration
    accelAI: 10.5,               // Equal physical acceleration to human player
    turnRate: 24,                // Crisp direction changes at normal skating speeds
  },

  controls: {
    primarySize: 90,
    secondarySize: 76,
    sprintSize: 76,
    defaultScale: 1.0,
    defaultOpacity: 0.94,
    defaultOffsetX: 0,
    defaultOffsetY: 0,
    defaultLeftHanded: false,
    slideHysteresisPx: 10,       // Prevents accidental repeated slide transitions
    // v2.6.5 Responsive Analogue Joystick defaults
    joyBasePx: 136,              // +41% over old 96px base (adapts cleanly to display height)
    joyKnobPx: 60,               // +50% over old 40px knob (58-68dp range on phones)
    defaultJoyMode: 'hybrid',    // 'fixed' | 'floating' | 'hybrid'
    defaultJoySize: 1.0,         // 0.75 - 1.75
    defaultJoySensitivity: 1.0,  // 0.50 - 1.50
    defaultJoyDeadZone: 0.04,    // 0.00 - 0.20 (4% initial dead zone)
    defaultJoyActivation: 1.80,  // 1.00 - 2.50 (180% of visible joystick diameter)
    defaultJoyOpacity: 0.94,     // 0.35 - 1.00
    hybridCenterOffsetRatio: 0.24, // Offset toward rest center on outer-zone activation
    joyCurveKnots: [
      [0.04, 0.00],
      [0.15, 0.25],
      [0.30, 0.50],
      [0.50, 0.80],
      [0.75, 1.00],
    ],
    storageKey: 'pocket_puck_controls_v265',
    legacyStorageKeys: ['pocket_puck_controls_v264', 'pocket_puck_controls', 'pocketPuckControls', 'controlsConfig'],
  },

  stamina: {
    max: 100,
    lowThreshold: 25,
    greenThreshold: 60,
    sprintRestoreThreshold: 20,  // Recovery threshold before sprinting re-enables
    recoveryDelaySec: 0.75,
    recoverStationaryPerSec: 20,
    recoverSkatingPerSec: 12,
    stationarySpeedThreshold: 18,
    drainSprintPerSec: 15,       // Dedicated sprint stamina drain (15 pts/sec)
    lowSprintSpeedPenalty: 0.72,
    lowTacklePowerPenalty: 0.62,
    fadeDelayFullSec: 0.45,
  },

  charge: {
    maxDurationSec: 0.85,        // v2.5 max shot/check charge duration
    shotWristMaxRatio: 0.20,     // 0–20%: Wrist shot
    shotStandardMaxRatio: 0.50,  // 20–50%: Standard shot
    shotPowerMaxRatio: 0.85,     // 50–85%: Power shot; 85–100%: Full slap shot
    mediumThresholdSec: 0.30,    // Body check medium threshold
    fullThresholdSec: 0.80,      // Body check heavy threshold
  },

  shot: {
    standardSpeed: 500,          // Baseline 100% standard shot speed
    wristSpeed: 430,             // ~86% standard
    powerMaxMultiplier: 2.20,    // Full slap shot reaches 220% (~1100 px/s)
    wristAccuracyJitter: 3,
    standardAccuracyJitter: 7,
    powerAccuracyJitter: 18,
    slapAccuracyJitter: 32,
    staminaCostWrist: 0,
    staminaCostStandard: 2,
    staminaCostPower: 6,
    staminaCostSlap: 10,
    passSpeed: 345,
    goalieClearSpeed: 300,
    puckFriction: 0.64,
    boardBounce: 0.80,
    postBounce: 0.88,
    saveDeflectSpeed: 235,
    saveSpeedThreshold: 290,
    powerSaveThreshold: 650,
    slapSaveThreshold: 840,
    divingSaveChance: 0.36,      // Exciting diving save probability on slap shots
    recoilImpulseMax: 78,        // Shooter backward recoil at full slap shot
    followThroughSec: 0.24,      // Stick follow-through swing duration
    hitStopSlapSec: 0.042,       // 42ms hit-stop on max power release (35–50ms)
    hitStopPowerSec: 0.018,
    shooterGraceSec: 0.11,       // Ignore self-collision right after release
    playerHitStumbleSpeed: 520,  // Puck velocity needed to interrupt skater
    playerHitKnockdownSpeed: 880,// Max velocity puck can knock skater onto ice
    maxTrailPoints: 18,
    maxSubstepDist: 7.5,         // Swept puck substep size (px)
    particlePoolSize: 160,
  },

  check: {
    staminaLight: 5,
    staminaMedium: 12,
    staminaHeavy: 25,
    lungeSpeedLight: 105,
    lungeSpeedMedium: 195,
    lungeSpeedHeavy: 305,
    lungeDurationLight: 0.16,
    lungeDurationMedium: 0.22,
    lungeDurationHeavy: 0.28,
    cooldownLight: 0.26,
    cooldownMedium: 0.44,
    cooldownHeavy: 0.72,
    hitRadiusBase: 36,
    hitRadiusHeavy: 48,
    knockbackLight: 140,
    knockbackMedium: 245,
    knockbackHeavy: 370,
    velocityTransferFactor: 0.55,
    tumbleImpactThreshold: 245,
    stumbleImpactThreshold: 145,
    stumbleDurationSec: 0.5,
    knockdownDurationSec: 1.0,
    missVulnerableDurationSec: 0.62,
    protectionDurationSec: 1.25,
    goalieKnockbackScale: 0.26,
    goalieStaggerSec: 0.24,
    goalieProtectionSec: 1.8,
  },

  boards: {
    highSpeedThreshold: 175,
    tumbleSpeedThreshold: 245,
    bounceFactor: 0.56,
    stumbleDurationSec: 0.46,
    knockdownDurationSec: 0.9,
    snowBurstLight: 8,
    snowBurstHeavy: 16,
    vibrationSec: 0.18,
  },

  camera: {
    closeUpZoom: 1.62,
    followLerp: 0.12,
    shakeShotStandard: 1.4,
    shakeShotPower: 3.2,
    shakeShotSlap: 7.2,
    shakeCheckLight: 2.0,
    shakeCheckMedium: 4.2,
    shakeCheckHeavy: 7.5,
    shakeBoard: 5.2,
    shakePost: 4.6,
    shakeGoal: 8.5,
    shakeDecay: 19,
    maxShakeOffset: 11,
  },

  haptics: {
    maxChargeTickMs: 14,
    maxChargeTickAmp: 95,
    shotPowerMs: 22,
    shotPowerAmp: 120,
    shotSlapMs: 58,
    shotSlapAmp: 235,
    checkLightMs: 20,
    checkLightAmp: 90,
    checkMediumMs: 40,
    checkMediumAmp: 170,
    checkHeavyMs: 75,
    checkHeavyAmp: 255,
    boardImpactMs: 48,
    boardImpactAmp: 195,
    postPingMs: 36,
    postPingAmp: 185,
    goalMs: 95,
    goalAmp: 220,
    pickupMs: 14,
    pickupAmp: 55,
    pokeSuccessMs: 26,
    pokeSuccessAmp: 120,
    pokeFailMs: 10,
    pokeFailAmp: 40,
    losePuckMs: 18,
    losePuckAmp: 80,
  },

  // v2.6.4 Automatic Poke Check / Stick Tackle (centralized, tunable)
  poke: {
    tapThresholdSec: 0,            // Defensive primary BASH starts body check immediately (no sprint tap window)
    durationSec: 0.120,            // Crisp automatic stick extension animation duration
    baseBodyContactRadius: 36,     // Baseline body-check contact radius
    reach: 49,                     // Effective stick reach (~36% over body contact)
    hitRadiusPuck: 14,             // Stick-blade to puck contact tolerance (px)
    maxAssistDeg: 65,              // Forgiving directional cone (±65° from approach direction)
    staminaCost: 1,                // Minimal stamina cost for automatic stick tackle
    cooldownSuccessSec: 0.400,     // Prevents instant repeat poke after winning puck
    cooldownFailSec: 0.220,        // Stick-action cooldown only (no movement penalty!)
    speedFactor: 1.00,             // ZERO movement penalty during automatic poke
    minApproachSpeed: 22,          // Require moving/intercepting approach (blocks stationary ping-pong)
    protectSuccessSec: 0.300,      // Possession protection awarded to poker
    dispossessedRecoverSec: 0.400, // Dispossessed player pickup lockout after poke
    shieldBlockRadius: 13,         // Puck-carrier body occlusion radius blocking poke through torso
    shieldAngleDot: 0.62,          // Orientation dot threshold (~128° opposite) where carrier shields puck
    exposedBonusDot: 0.20,         // Bonus tolerance when attacking directly on exposed stick side
    stickLeadOffset: 24,           // Stick blade reach offset from skater center
  },

  // v2.6.3 Magnetic Puck Collection (evaluates both stick blade & skater center)
  magnetism: {
    basePickupRadius: 20,          // Forgiving outfield collection radius (world units)
    multLoose: 1.30,               // Loose sliding puck
    multStationary: 1.35,          // Nearly stopped loose puck
    multPassReceiver: 1.40,        // Intended pass receiver
    multSlowRebound: 1.20,         // Slow deflected rebound
    multFastShot: 1.00,            // Fast shot: ZERO magnetic attraction
    stationarySpeedThreshold: 38,  // Below this speed = stationary loose puck
    slowReboundMaxSpeed: 260,      // Above this speed = fast shot (no magnetism)
    strengthOuter: 119,            // +25% outer pull
    strengthMid: 325,              // +25% mid pull
    maxPullSpeed: 295,             // Smooth cap preventing teleport feel
    targetHysteresisSec: 0.10,     // Reduced from 180ms for snappier loose-puck acquisition
    closeSnapDist: 19,             // Natural pickup when skating over loose puck
    blockerRadius: 17,             // Prevents pulling puck through another skater's body
    postClearance: 9,              // Prevents pulling puck through goalposts
  },

  // v2.6.2 Puck Visual Readability & Ownership Halo
  puckVisual: {
    scale: 1.15,                   // ~15% larger rendered puck (collision radius unchanged)
    haloRadiusX: 11.8,
    haloRadiusY: 6.4,
    pulseDurationSec: 0.150,       // Brief expanding pulse on ownership change
    colorHuman: '#38f2ff',         // Cyan continuous halo = human team possession
    colorOpponent: '#ff5c4d',      // Red segmented halo = opposition possession
    colorLoose: '#f5fbff',         // Thin white outline = loose / pass / shot
    dashSegments: 6,               // Segmented ring count for opposition possession
  },

  // Neutral team tactical profile (independent of difficulty; ready for 8 future teams)
  tactics: {
    neutral: {
      id: 'neutral',
      aggression: 0.55,
      passingPreference: 0.52,
      shootingPreference: 0.58,
      defensiveDiscipline: 0.60,
      checkingFrequency: 0.50,
      riskTolerance: 0.50,
      attackingWidth: 0.62,
      pressingIntensity: 0.56,
      reboundPositioning: 0.62,
      counterattackPreference: 0.55,
    },
    clubs: {
      Balanced:      { id: 'balanced',      aggression: 0.55, passingPreference: 0.54, shootingPreference: 0.58, defensiveDiscipline: 0.60, checkingFrequency: 0.50, riskTolerance: 0.50, attackingWidth: 0.62, pressingIntensity: 0.56, reboundPositioning: 0.62, counterattackPreference: 0.56 },
      Counterattack: { id: 'counterattack', aggression: 0.58, passingPreference: 0.50, shootingPreference: 0.66, defensiveDiscipline: 0.66, checkingFrequency: 0.44, riskTolerance: 0.58, attackingWidth: 0.70, pressingIntensity: 0.48, reboundPositioning: 0.60, counterattackPreference: 0.84 },
      Physical:      { id: 'physical',      aggression: 0.74, passingPreference: 0.44, shootingPreference: 0.60, defensiveDiscipline: 0.56, checkingFrequency: 0.84, riskTolerance: 0.52, attackingWidth: 0.52, pressingIntensity: 0.72, reboundPositioning: 0.76, counterattackPreference: 0.46 },
      Aggressive:    { id: 'aggressive',    aggression: 0.82, passingPreference: 0.48, shootingPreference: 0.68, defensiveDiscipline: 0.46, checkingFrequency: 0.74, riskTolerance: 0.70, attackingWidth: 0.60, pressingIntensity: 0.84, reboundPositioning: 0.66, counterattackPreference: 0.66 },
      Defensive:     { id: 'defensive',     aggression: 0.42, passingPreference: 0.56, shootingPreference: 0.48, defensiveDiscipline: 0.84, checkingFrequency: 0.46, riskTolerance: 0.34, attackingWidth: 0.54, pressingIntensity: 0.44, reboundPositioning: 0.58, counterattackPreference: 0.62 },
      Possession:    { id: 'possession',    aggression: 0.50, passingPreference: 0.78, shootingPreference: 0.46, defensiveDiscipline: 0.68, checkingFrequency: 0.40, riskTolerance: 0.42, attackingWidth: 0.76, pressingIntensity: 0.52, reboundPositioning: 0.60, counterattackPreference: 0.42 },
      'Fast breaks': { id: 'fastbreaks',    aggression: 0.64, passingPreference: 0.52, shootingPreference: 0.64, defensiveDiscipline: 0.52, checkingFrequency: 0.38, riskTolerance: 0.66, attackingWidth: 0.82, pressingIntensity: 0.62, reboundPositioning: 0.64, counterattackPreference: 0.88 },
      Technical:     { id: 'technical',     aggression: 0.54, passingPreference: 0.74, shootingPreference: 0.66, defensiveDiscipline: 0.62, checkingFrequency: 0.34, riskTolerance: 0.56, attackingWidth: 0.72, pressingIntensity: 0.50, reboundPositioning: 0.68, counterattackPreference: 0.58 },
    },
  },

  ai: {
    // Backwards-compatible quick refs aligned to 4 difficulties: [Casual, Normal, Competitive, Expert]
    aggression: [0.55, 0.63, 0.72, 0.85],
    shootDistance: 265,
    longShotDistance: 370,
    chargeShotChance: [0.22, 0.29, 0.37, 0.50],
    checkDistance: 72,
    checkChargeChance: [0.20, 0.27, 0.35, 0.48],
    sprintMinStamina: 32,
    sprintChaseDistance: 145,
    checkCooldownBase: [1.5, 1.36, 1.20, 0.95],

    // v2.6 Strategic Evaluation & Coordination Parameters
    decisionIntervalSec: 0.10,   // 10 Hz tactical evaluation (within 8–12 Hz)
    roleCommitSec: 0.55,         // Short commitment to prevent role flip-flopping
    roleHysteresisRatio: 0.82,   // Candidate must be ~18% better to swap role
    targetCommitSec: 0.36,       // Prevents indecisive twitching between support spots
    passMinDist: 62,
    passMaxDist: 430,
    passLaneRadius: 24,
    passLoopCooldownSec: 1.8,    // Prevents back-and-forth passing loops
    shotBlockRadius: 20,
    goalieCreaseClearDist: 56,   // Keep teammates out of own goalie's sight/block box
    teammateSeparationDist: 68,  // Avoid bunching/same lane
    boardAvoidMargin: 28,
    stuckWindowSec: 0.65,
    stuckMoveThreshold: 14,
    unstuckDurationSec: 0.42,
    reboundWindowSec: 0.95,
    lateGameWindowSec: 30,
    checkMaxDist: 88,
    checkMinClosingSpeed: 18,
    checkHeavyMinSpeed: 125,
    recoverStaminaThreshold: 28,

    // Consistent, competent baseline for the human team's AI teammate & goalkeeper
    // (never degrades or scales erratically with opponent difficulty)
    humanTeamBaseline: {
      name: 'HumanTeamBaseline',
      reactionMinSec: 0.24,
      reactionMaxSec: 0.38,
      predictionFactor: 0.52,
      positionErrorPx: 22,
      aimErrorPx: 15,
      passMistakeChance: 0.14,
      checkAggressionScale: 0.72,
      chargeShotChance: 0.38,
      checkChargeChance: 0.34,
      sprintSkill: 0.62,
      interceptSkill: 0.60,
      feintChance: 0.16,
      laneEvalDepth: 0.70,
      riskEvalSkill: 0.62,
      goalieReactDelaySec: 0.24,
      aiPokeDecisionMinSec: 0.300,
      aiPokeDecisionMaxSec: 0.450,
    },

    // Retained internally for future balancing (NOT exposed as a selectable difficulty)
    legacyExpert: {
      name: 'LegacyExpert',
      reactionMinSec: 0.10,
      reactionMaxSec: 0.18,
      predictionFactor: 0.95,
      positionErrorPx: 6,
      aimErrorPx: 4.5,
      passMistakeChance: 0.02,
      checkAggressionScale: 1.08,
      chargeShotChance: 0.76,
      checkChargeChance: 0.72,
      sprintSkill: 0.96,
      interceptSkill: 0.96,
      feintChance: 0.40,
      laneEvalDepth: 0.98,
      riskEvalSkill: 0.96,
      goalieReactDelaySec: 0.09,
      aiPokeDecisionMinSec: 0.050,
      aiPokeDecisionMaxSec: 0.050,
    },

    // Difficulty controls COGNITION & EXECUTION only (no speed/stamina/accuracy/cheat bonuses)
    // Casual preserved from v2.6.3; Normal = 25% Casual→OldComp; Competitive = 55%; Expert = OldComp.
    difficulties: [
      {
        name: 'Casual',
        reactionMinSec: 0.35,
        reactionMaxSec: 0.55,
        predictionFactor: 0.28,
        positionErrorPx: 38,
        aimErrorPx: 26,
        passMistakeChance: 0.28,
        checkAggressionScale: 0.55,
        chargeShotChance: 0.22,
        checkChargeChance: 0.20,
        sprintSkill: 0.42,
        interceptSkill: 0.34,
        feintChance: 0.08,
        laneEvalDepth: 0.48,
        riskEvalSkill: 0.38,
        goalieReactDelaySec: 0.28,
        aiPokeDecisionMinSec: 0.260,
        aiPokeDecisionMaxSec: 0.260,
      },
      {
        name: 'Normal',
        reactionMinSec: 0.31,
        reactionMaxSec: 0.49,
        predictionFactor: 0.38,
        positionErrorPx: 32.8,
        aimErrorPx: 22.5,
        passMistakeChance: 0.235,
        checkAggressionScale: 0.63,
        chargeShotChance: 0.29,
        checkChargeChance: 0.27,
        sprintSkill: 0.50,
        interceptSkill: 0.43,
        feintChance: 0.12,
        laneEvalDepth: 0.56,
        riskEvalSkill: 0.465,
        goalieReactDelaySec: 0.25,
        aiPokeDecisionMinSec: 0.450,
        aiPokeDecisionMaxSec: 0.650,
      },
      {
        name: 'Competitive',
        reactionMinSec: 0.26,
        reactionMaxSec: 0.41,
        predictionFactor: 0.50,
        positionErrorPx: 26.5,
        aimErrorPx: 18.3,
        passMistakeChance: 0.18,
        checkAggressionScale: 0.73,
        chargeShotChance: 0.37,
        checkChargeChance: 0.35,
        sprintSkill: 0.60,
        interceptSkill: 0.54,
        feintChance: 0.17,
        laneEvalDepth: 0.66,
        riskEvalSkill: 0.57,
        goalieReactDelaySec: 0.21,
        aiPokeDecisionMinSec: 0.300,
        aiPokeDecisionMaxSec: 0.500,
      },
      {
        name: 'Expert',
        reactionMinSec: 0.18,
        reactionMaxSec: 0.30,
        predictionFactor: 0.68,
        positionErrorPx: 17,
        aimErrorPx: 12,
        passMistakeChance: 0.10,
        checkAggressionScale: 0.88,
        chargeShotChance: 0.50,
        checkChargeChance: 0.48,
        sprintSkill: 0.74,
        interceptSkill: 0.70,
        feintChance: 0.24,
        laneEvalDepth: 0.80,
        riskEvalSkill: 0.72,
        goalieReactDelaySec: 0.16,
        aiPokeDecisionMinSec: 0.220,
        aiPokeDecisionMaxSec: 0.380,
      },
    ],
  },

  possession: {
    loosePickupProtectSec: 0.150,     // Normal loose-puck collection protection
    passReceiveProtectSec: 0.200,     // Successful pass reception protection
    pokeStealProtectSec: 0.300,       // Successful poke check protection
    bodyCheckProtectSec: 0.550,       // Successful body check protection
    dispossessedPokeSec: 0.400,       // Former owner reclaim lockout after poke
    dispossessedBodyCheckSec: 0.900,  // Former owner reclaim lockout after body check
    stealProtectSec: 0.550,           // Alias for body check protection
    tackledReclaimSec: 0.900,         // Alias for body check dispossession lockout
    loosePickupLockSec: 0.180,        // Brief global release lock on shot/pass
    stickAttachLerp: 18,              // Crisp stick-relative attachment responsiveness
    shieldSideOffset: 9,              // Lateral tuck offset when shielding away from defender
    shieldForwardOffset: 19,          // Reachable forward distance when shielding
    normalForwardOffset: 22,          // Normal stick-carry puck offset
    normalSideOffset: 5,              // Slight natural right/left blade offset
    maxStickDist: 28,                 // Clamp kept strictly reachable during sharp turns
  },

  switching: {
    hysteresisRatio: 0.80,
    minAutoIntervalSec: 0.50,
    manualOverrideSec: 2.50,
    predictLooseSec: 0.28,
    selectPulseSec: 0.34,
  },

  audio: {
    defaultSfxVolume: 0.75,
  },

  // v2.7 Goalkeeper Overhaul, Animation States, Equipment Regions & Rebound Physics
  goalie: {
    modelScale: 1.13,                 // +13% wider visual equipment/torso proportions
    crease: {
      xOffsetMin: 16,
      xOffsetMax: 34,
      yLimit: 44,                     // Protects crease without sealing backdoor corners
      dangerZoneDist: 280,
      idleDist: 375,
      wideAngleRatio: 0.45,
      depthTightness: 0.55,
    },
    collision: {
      torsoRadius: 9.2,
      gloveRadius: 6.2,
      gloveSaveRadius: 8.2,
      blockerRadius: 6.2,
      blockerSaveRadius: 8.0,
      padHalfSpanStanding: 8.0,
      padHalfSpanButterfly: 15.0,
      padRadius: 5.8,
      stickForward: 10,
      stickRadius: 5.8,
      stickSaveSweep: 12,
      diveReachRadius: 21,
      impactDebounceSec: 0.08,
    },
    skating: {
      lateralAccel: 6.5,
      maxSlideSpeed: 132,
      readySpeed: 112,
      shuffleSpeed: 104,
      idleSpeed: 72,
      butterflyMobilityFactor: 0.34,
      recoverMobilityFactor: 0.50,
      crossCreaseImpulse: 44,
    },
    // Difficulty-scaled goalkeeper reaction windows (Casual -> Expert, plus HumanTeamBaseline)
    reactionSec: {
      casual: [0.30, 0.45],
      normal: [0.24, 0.36],
      competitive: [0.18, 0.28],
      expert: [0.13, 0.22],
      humanBaseline: [0.21, 0.31],
    },
    butterfly: {
      dropSec: 0.145,
      holdSec: 0.320,
      recoverSec: 0.360,
      maxSpeedTrigger: 740,
    },
    dive: {
      minOffsetY: 20,                 // Minimum lateral miss distance before committing to desperation dive
      maxReachY: 46,                  // Beyond standing reach
      commitSec: 0.350,
      slideSec: 0.300,
      recoverSec: 0.720,
      pushSpeed: 155,
      cooldownSec: 1.05,
    },
    save: {
      gloveExtendSec: 0.24,
      blockerExtendSec: 0.22,
      padExtendSec: 0.24,
      stickExtendSec: 0.22,
      smotherHoldSec: 0.28,
      catchMaxSpeed: 640,             // Clean glove catch ceiling (adjusted slightly by difficulty)
      smotherMaxSpeed: 310,           // Slow loose crease pucks smothered cleanly
      powerShotUncontrolledSpeed: 780,
      powerRecoilSlide: 115,
      powerRecoverSec: 0.42,
      equipmentRecoilSec: 0.22,
    },
    reboundRetention: {
      stick: [0.45, 0.70],
      pad: [0.35, 0.60],
      blocker: [0.45, 0.65],
      chest: [0.10, 0.30],
      gloveDeflect: [0.20, 0.40],
    },
    control: {
      holdMinSec: 0.45,
      holdNormalMinSec: 0.80,
      holdNormalMaxSec: 1.35,
      holdMaxSec: 2.00,
      passSpeed: 335,
      clearSpeed: 315,
    },
    personality: {
      saveCelebrateSec: 0.55,
      concedeSlumpSec: 1.25,
      teamGoalCelebrateSec: 1.25,
    },
  },

  // v2.8 Advanced Passing, Predictive Lead, Assistance, One-Timers, Bank Passes & Give-and-Go
  passing: {
    baseSpeed: 345,                  // Standard pass velocity (matches CFG.shot.passSpeed)
    maxSpeed: 520,                   // Max cross-rink power pass (~1.50x)
    chargeMaxDurationSec: 0.50,      // Max pass charge duration (500ms)
    quickTapThresholdSec: 0.145,     // Quick tap threshold for instant 1.00x pass (0ms artificial delay)
    powerMultipliers: {
      standard: 1.00,
      driven: 1.25,
      max: 1.50,
    },
    prediction: {
      maxLeadTimeSec: 0.72,          // Bounded lead prediction ceiling
      maxLeadDistancePx: 148,        // Maximum lead offset distance (px)
      stationarySpeedThreshold: 22,  // Below this speed -> deliver directly toward stick blade
      accelWeight: 0.42,             // Acceleration contribution to predicted intercept
      boundaryMargin: 24,            // Keep predicted target safely inside boards
      oppAvoidWeight: 0.35,          // Gentle shift away from nearest marking defender
      stickBladeLeadPx: 18,
    },
    assistance: {
      defaultLevel: 'assisted',      // 'assisted' | 'semi' | 'manual'
      defaultBankAssist: true,
      defaultPassGuide: false,       // Optional projected trajectory guide (OFF by default)
      storageKey: 'pocket_puck_passing_v28',
      assistedMaxConeDeg: 112,
      semiMaxConeDeg: 64,
      assistedDirWeight: 0.42,
      semiDirWeight: 0.82,
      manualSpeed: 365,
      semiOpenSpaceRatio: 0.78,      // Semi-assisted deliberately allows open-space leads when steered
    },
    oneTimer: {
      bufferWindowSec: 0.88,         // 880ms input buffer for one-timers
      receptionGraceSec: 0.15,       // 150ms post-reception grace period
      contactRadius: 34,             // Valid skater-to-puck first-time strike radius
      bladeContactRadius: 27,        // Stick blade to puck strike radius
      velocityBonus: 1.10,           // +10% initial shot velocity bonus
      maxShotSpeed: 1180,            // Safe maximum velocity cap
      swingDurationSec: 0.28,        // Distinctive one-timer shooting animation duration
      accuracyJitterBonus: 1.12,     // Slight timing variance on rapid one-timers (still saveable)
      hapticMs: 36,
      hapticAmp: 175,
    },
    bankPass: {
      minBoardClearance: 26,
      maxAngleDeg: 66,
      minAngleDeg: 10,
      energyRetention: 0.80,         // Mirrors CFG.shot.boardBounce physical reflection
      directBlockedThreshold: 0.56,  // Lane safety below which bank pass becomes attractive
      minClearGain: 0.18,            // Bank route must meaningfully beat direct route
      humanWallDotThreshold: 0.72,   // Joystick aim clearly directed toward wall bounce point
    },
    reception: {
      preserveMomentum: true,
      baseReceivingRadius: 24,
      hardPassSpeedThreshold: 445,   // Driven/max passes require cleaner approach & slightly smaller snap
      hardPassSnapScale: 0.84,
      passSwingDurationSec: 0.18,
      hapticMs: 14,
      hapticAmp: 62,
    },
    interception: {
      reachRadius: 19,               // Defender stick blade physical intercept radius
      stickReachOffset: 24,          // Stick blade position in front of skater
      minFacingCos: -0.15,           // Must be reasonably oriented/engaged toward incoming pass
      minReactionSec: 0.11,          // Realistic reaction threshold for newly released passes
      sweptStepDist: 7.5,
      blockerBodyRadius: 16,         // Cannot intercept cleanly straight through another skater
    },
    giveAndGo: {
      windowSec: 2.35,               // Post-pass attacking run evaluation window
      farPostOffsetY: 54,
      diagonalAdvancePx: 145,
      returnLaneRadius: 290,
      minSepDist: 82,                // Prevent passer & receiver overlapping or blocking shots
    },
    ai: {
      // [Casual, Normal, Competitive, Expert] — cognition & execution only (NO speed/aggression cheats)
      oneTimerChance: [0.10, 0.24, 0.42, 0.62],
      bankPassChance: [0.04, 0.14, 0.34, 0.58],
      drivenPassChance: [0.08, 0.22, 0.40, 0.56],
      giveAndGoChance: [0.16, 0.34, 0.56, 0.78],
      crossGoalChance: [0.12, 0.30, 0.52, 0.74],
      leadPrecision: [0.45, 0.68, 0.86, 0.96],
      inaccuracyPx: [22, 13, 6, 2],
      passHoldMaxSec: [0.16, 0.26, 0.38, 0.46],
    },
  },
});

if (typeof window !== 'undefined') {
  window.GAME_CONFIG = GAME_CONFIG;
} else if (typeof globalThis !== 'undefined') {
  globalThis.GAME_CONFIG = GAME_CONFIG;
}
