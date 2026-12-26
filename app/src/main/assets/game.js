'use strict';

/**
 * Pocket Puck v2.6.5 Core Engine
 *  - Responsive analogue joystick (+30% base, +25% knob, 180% activation zone, Hybrid/Floating/Fixed modes, continuous pointer capture)
 *  - Smooth 4%–75% piecewise sensitivity curve with zero smoothing delay & joystick preview
 *  - Preserves v2.6.4 dedicated sprint + difficulty tuning, v2.6.3 auto stick tackle + magnetism, v2.6.1 ownership isolation
 */
const CFG = window.GAME_CONFIG;
const REND = window.PocketPuckRenderer;
const GOALIE = window.PocketPuckGoalie;
const PASSING = window.PocketPuckPassing;
const AI = window.PocketPuckAI;
const AUDIO = window.PocketPuckAudio || {
  unlock() {}, setVolume() {}, getVolume() { return 0.75; },
  playWindUp() {}, playShot() {}, playPass() {}, playOneTimer() {},
  playBoardHit() {}, playPostPing() {},
  playPadSave() {}, playNetImpact() {}, playCheckImpact() {},
  playPickup() {}, playPokeSuccess() {}, playPokeFail() {}, playLosePossession() {},
};
const W = CFG.rink.width, H = CFG.rink.height, GW = CFG.rink.goalWidth;
const C = REND.C, S = REND.S, K = REND.K;

const STATES = Object.freeze({
  MAIN_MENU: 'MAIN_MENU',
  CUP: 'CUP',
  LOCKER: 'LOCKER',
  SEASON: 'SEASON',
  MATCH_SETUP: 'MATCH_SETUP',
  ARENA_INTRO: 'ARENA_INTRO',
  TEAM_INTRO: 'TEAM_INTRO',
  OPENING_FACE_OFF: 'OPENING_FACE_OFF',
  PLAYING: 'PLAYING',
  GOAL_CELEBRATION: 'GOAL_CELEBRATION',
  GOAL_REPLAY: 'GOAL_REPLAY',
  RESTART_FACE_OFF: 'RESTART_FACE_OFF',
  REGULATION_END: 'REGULATION_END',
  OVERTIME_INTRO: 'OVERTIME_INTRO',
  OVERTIME: 'OVERTIME',
  SHOOTOUT_INTRO: 'SHOOTOUT_INTRO',
  SHOOTOUT_ATTEMPT: 'SHOOTOUT_ATTEMPT',
  SHOOTOUT_RESULT: 'SHOOTOUT_RESULT',
  MATCH_COMPLETE: 'MATCH_COMPLETE',
  VICTORY_CELEBRATION: 'VICTORY_CELEBRATION',
  MATCH_RESULTS: 'MATCH_RESULTS',
  PAUSED: 'PAUSED',
  SETTINGS: 'SETTINGS',
  HOW_TO_PLAY: 'HOW_TO_PLAY',
  EXIT_CONFIRMATION: 'EXIT_CONFIRMATION',
});
const PUCK_STATES = Object.freeze({
  OWNED: 'OWNED',
  LOOSE: 'LOOSE',
  PASS_IN_TRANSIT: 'PASS_IN_TRANSIT',
  SHOT_IN_TRANSIT: 'SHOT_IN_TRANSIT',
  DEFLECTED: 'DEFLECTED',
  GOALKEEPER_CONTROLLED: 'GOALKEEPER_CONTROLLED',
  DEAD_PUCK: 'DEAD_PUCK',
});
const DIFF_LABELS = ['Casual', 'Normal', 'Competitive', 'Expert'];

const $ = s => document.querySelector(s);
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const len = Math.hypot;

const keys = new Set();
const joy = { x: 0, y: 0 };

const PRIMARY_CIRCUMFERENCE = 282.74;
const SPRINT_CIRCUMFERENCE = 251.33;
const PASS_RING_CIRCUMFERENCE = 245.04;
const ICON_SHOOT = 'M4 18l9-9m0 0-3-3m3 3 3-3m1 1 3 3-8 8-4-4zM17 5l2-2m1 4h2M17 11l1.5 1.5';
const ICON_CHECK = 'M12 3l7 3v5c0 4.5-3 8.2-7 10-4-1.8-7-5.5-7-10V6l7-3z';
const ICON_PASS = 'M4 15c2-5 6-7 12-7h3m0 0-3-3m3 3-3 3';
const ICON_SWITCH = 'M7 7h11l-3-3m3 3-3 3M17 17H6l3-3m-3 3 3 3';
const PAUSE_SVG = '<rect x="6" y="5" width="4" height="14" rx="1" fill="currentColor"/><rect x="14" y="5" width="4" height="14" rx="1" fill="currentColor"/>';
const PLAY_SVG = '<path d="M8 5l11 7-11 7V5z" fill="currentColor"/>';

// Authoritative, immutable team ownership identities for the entire match
const HUMAN_TEAM_ID = 0;
const OPPONENT_TEAM_ID = 1;
const ownershipAssertViolations = [];

function devAssert(condition, message) {
  if (condition) return true;
  ownershipAssertViolations.push(message);
  if (ownershipAssertViolations.length > 50) ownershipAssertViolations.shift();
  try { console.error('[PocketPuck Ownership Assert]', message); } catch (_) {}
  return false;
}

function isHumanTeamPlayer(p) {
  return !!(p && p.teamId === HUMAN_TEAM_ID && p.team === HUMAN_TEAM_ID);
}

function isEligibleHumanControlPlayer(p) {
  return !!(isHumanTeamPlayer(p) && p.role !== 'goalie' && p.status !== 'knockdown');
}

function isHumanControlledSkater(p) {
  return !!(isHumanTeamPlayer(p) && p.role !== 'goalie' && p === selected);
}

const players = [];
let puck = null;
let selected = null;
let nextSwitchCandidate = null;
let score = [0, 0];
let time = CFG.match.durationSec;
let state = STATES.MAIN_MENU;
let prevState = STATES.MAIN_MENU;
let freeze = 0;
let noticeTimer = 0;
let last = 0, skateDelay=0, idleFrame=-Infinity;
let difficulty = 1;
const difficultyKey = 'pocketpuck.quickDifficulty';
try {
  const saved = localStorage.getItem(difficultyKey);
  if (saved !== null && /^[0-3]$/.test(saved)) difficulty = Number(saved);
} catch {}
function chooseDifficulty(level) {
  difficulty = level;
  if (!FrozenCup.playing() && !Season.playing()) {
    try { localStorage.setItem(difficultyKey, String(level)); } catch {}
  }
  syncDifficultyLabels();
}
let switchMode = 'auto'; // 'auto' | 'semi' | 'manual'
let hapticsEnabled = true;
let cameraShakeEnabled = true;
let closeUp = false;
// Sample blade contact independently of the simulation and particle RNG.
const marks=[],bladeSamples=[];
function cutIce(p,t){
  if(p.role!=='skater'||p.status==='knockdown'){bladeSamples[p.id]=null;return}
  const prev=bladeSamples[p.id],speed=len(p.vx,p.vy);
  const next={x:p.x,y:p.y,vx:p.vx,vy:p.vy,speed,t};
  bladeSamples[p.id]=next;
  if(!prev||prev.speed<48||t-prev.t>.16)return;
  const distance=len(next.x-prev.x,next.y-prev.y);
  if(distance<1||distance>36)return;
  const ux=prev.vx/prev.speed,uy=prev.vy/prev.speed;
  const brake=Math.max(0,prev.speed-speed);
  const cut=ux*p.vy-uy*p.vx;
  const power=clamp((brake+Math.abs(cut)*1.2-13)/63,0,1);
  // Outside edge throws shavings away from the centre of the turn.
  const edge=Math.abs(cut)>9?-Math.sign(cut):Math.sin(p.phase)>0?1:-1;
  const lateral=edge*(.42+.57*Math.min(1,Math.abs(cut)/50));
  const x=next.x-uy*edge*6,y=next.y+ux*edge*6;
  marks.push({t,x,y,ax:prev.x,ay:prev.y,bx:p.x,by:p.y,
    nx:-uy*6,ny:ux*6,power,sx:ux*.46-uy*lateral,sy:uy*.46+ux*lateral});
  if(marks.length>720)marks.shift();
}
const particlePool = Array.from({ length: CFG.shot.particlePoolSize }, () => ({
  x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, life: 0, size: 2, color: '#f4fbff',
}));
let particleCursor = 0;
let shakeMag = 0;
let shakeX = 0;
let shakeY = 0;
let shakeDirX = 0;
let shakeDirY = 0;
let shakePhase = 0;
let hitStopTimer = 0;
let markClock = 0;
let chargeIceClock = 0;
let trailClock = 0;
let staminaBarAlpha = 0;
let staminaFullClock = 0;
let lastPrimaryMode = null;

const effects = {
  boardVib: { top: 0, bottom: 0, left: 0, right: 0 },
  netRecoil: [0, 0],
  postFlashes: [],
  possessionPulse: { timer: 0, max: CFG.puckVisual.pulseDurationSec, team: -1, x: W * 0.5, y: H * 0.5 },
};

// Switching state
let autoSwitchCooldown = 0;
let manualSwitchLockTimer = 0;
let selectPulseTimer = 0;
let manualCycleIdx = 0;
const possessionViolations = [];
let goalieStats = GOALIE ? GOALIE.createMatchStats() : null;
let passStats = PASSING ? PASSING.createMatchStats() : null;

const charge = {
  active: false, mode: null, time: 0, source: null, pointerId: null,
  cancelled: false, maxChargeNotified: false, isPreparing: false, consumedOnContact: false,
};
const passCharge = {
  active: false, time: 0, source: null, pointerId: null, cancelled: false, previewPlan: null,
};
const oneTimerBuffer = {
  active: false, timer: 0, charging: false, chargeTime: 0,
  source: null, pointerId: null, targetPlayer: null, queuedTap: false,
};
const returnPassQueued = {
  active: false, timer: 0, target: null,
};
const sprintInput = {
  active: false, pointerId: null, slidToPrimary: false, insidePrimary: false,
};
const stickInput = {
  pointerId: null,
  active: false,
  captured: false,
  mode: CFG.controls.defaultJoyMode,
  restX: 0,
  restY: 0,
  centerX: 0,
  centerY: 0,
  touchX: 0,
  touchY: 0,
  visibleRadius: CFG.controls.joyBasePx * 0.5,
  activationRadius: CFG.controls.joyBasePx * 0.5 * CFG.controls.defaultJoyActivation,
  rawDist: 0,
  rawNorm: 0,
  strength: 0,
  lastAngleRad: 0,
};

const CONTROL_PRESETS = Object.freeze({
  default: { scale: 1.0, opacity: 0.94, offsetX: 0, offsetY: 0, leftHanded: false },
  compact: { scale: 0.85, opacity: 0.90, offsetX: 0, offsetY: 0, leftHanded: false },
  large: { scale: 1.15, opacity: 0.96, offsetX: -4, offsetY: 4, leftHanded: false },
  edge: { scale: 1.0, opacity: 0.90, offsetX: 12, offsetY: -8, leftHanded: false },
});

const JOY_DEFAULT_PREFS = Object.freeze({
  joyMode: CFG.controls.defaultJoyMode,
  joySize: CFG.controls.defaultJoySize,
  joySensitivity: CFG.controls.defaultJoySensitivity,
  joyDeadZone: CFG.controls.defaultJoyDeadZone,
  joyActivation: CFG.controls.defaultJoyActivation,
  joyOpacity: CFG.controls.defaultJoyOpacity,
});

const controlPrefs = {
  preset: 'default',
  scale: CFG.controls.defaultScale,
  opacity: CFG.controls.defaultOpacity,
  offsetX: CFG.controls.defaultOffsetX,
  offsetY: CFG.controls.defaultOffsetY,
  leftHanded: CFG.controls.defaultLeftHanded,
  joyMode: JOY_DEFAULT_PREFS.joyMode,
  joySize: JOY_DEFAULT_PREFS.joySize,
  joySensitivity: JOY_DEFAULT_PREFS.joySensitivity,
  joyDeadZone: JOY_DEFAULT_PREFS.joyDeadZone,
  joyActivation: JOY_DEFAULT_PREFS.joyActivation,
  joyOpacity: JOY_DEFAULT_PREFS.joyOpacity,
  btnSpacing: 'normal',
};

function sanitizeControlPrefs(raw) {
  const modeRaw = typeof raw?.joyMode === 'string' ? raw.joyMode.toLowerCase() : '';
  const validMode = (modeRaw === 'fixed' || modeRaw === 'floating' || modeRaw === 'hybrid')
    ? modeRaw
    : JOY_DEFAULT_PREFS.joyMode;
  const dzRaw = raw?.joyDeadZone !== undefined ? Number(raw.joyDeadZone) : JOY_DEFAULT_PREFS.joyDeadZone;
  return {
    preset: typeof raw?.preset === 'string' && CONTROL_PRESETS[raw.preset] ? raw.preset : 'default',
    scale: clamp(Number(raw?.scale ?? raw?.buttonScale ?? CFG.controls.defaultScale) || 1.0, 0.75, 1.30),
    opacity: clamp(Number(raw?.opacity ?? raw?.transparency ?? CFG.controls.defaultOpacity) || 0.94, 0.45, 1.0),
    offsetX: clamp(Number(raw?.offsetX ?? raw?.x ?? 0) || 0, -40, 40),
    offsetY: clamp(Number(raw?.offsetY ?? raw?.y ?? 0) || 0, -40, 40),
    leftHanded: Boolean(raw?.leftHanded ?? raw?.mirror ?? false),
    joyMode: validMode,
    joySize: clamp(Number(raw?.joySize ?? JOY_DEFAULT_PREFS.joySize) || 1.0, 0.75, 1.75),
    joySensitivity: clamp(Number(raw?.joySensitivity ?? JOY_DEFAULT_PREFS.joySensitivity) || 1.0, 0.50, 1.50),
    joyDeadZone: clamp(Number.isFinite(dzRaw) ? dzRaw : JOY_DEFAULT_PREFS.joyDeadZone, 0.0, 0.20),
    joyActivation: clamp(Number(raw?.joyActivation ?? JOY_DEFAULT_PREFS.joyActivation) || 1.8, 1.0, 2.5),
    joyOpacity: clamp(Number(raw?.joyOpacity ?? JOY_DEFAULT_PREFS.joyOpacity) || 0.94, 0.35, 1.0),
    btnSpacing: raw?.btnSpacing === 'wide' ? 'wide' : 'normal',
  };
}

function loadControlPrefs() {
  try {
    const saved = localStorage.getItem(CFG.controls.storageKey);
    if (saved) {
      Object.assign(controlPrefs, sanitizeControlPrefs(JSON.parse(saved)));
      return;
    }
    // Safe migration from any previous control preferences key (retaining button layout while enabling v2.6.5 joystick upgrades)
    for (const legacyKey of CFG.controls.legacyStorageKeys) {
      const legacy = localStorage.getItem(legacyKey);
      if (legacy) {
        const migrated = sanitizeControlPrefs(JSON.parse(legacy));
        Object.assign(controlPrefs, migrated);
        saveControlPrefs();
        return;
      }
    }
  } catch (_) {}
}

function saveControlPrefs() {
  try { localStorage.setItem(CFG.controls.storageKey, JSON.stringify(controlPrefs)); } catch (_) {}
}

function applyControlPrefs() {
  const mc = $('#mobileControls');
  if (mc && mc.style && typeof mc.style.setProperty === 'function') {
    mc.style.setProperty('--ctrl-scale', String(controlPrefs.scale.toFixed(2)));
    mc.style.setProperty('--ctrl-opacity', String(controlPrefs.opacity.toFixed(2)));
    mc.style.setProperty('--ctrl-offset-x', controlPrefs.offsetX + 'px');
    mc.style.setProperty('--ctrl-offset-y', controlPrefs.offsetY + 'px');
    mc.style.setProperty('--joy-size', String(controlPrefs.joySize.toFixed(2)));
    mc.style.setProperty('--joy-opacity', String(controlPrefs.joyOpacity.toFixed(2)));
    mc.style.setProperty('--joy-activation', String(controlPrefs.joyActivation.toFixed(2)));
  }
  if (document.body && document.body.classList) {
    document.body.classList.toggle('left-handed', !!controlPrefs.leftHanded);
    document.body.classList.toggle('v44-wide-buttons', controlPrefs.btnSpacing === 'wide');
    document.body.classList.toggle('joy-mode-fixed', controlPrefs.joyMode === 'fixed');
    document.body.classList.toggle('joy-mode-floating', controlPrefs.joyMode === 'floating');
    document.body.classList.toggle('joy-mode-hybrid', controlPrefs.joyMode === 'hybrid');
  }
  const stickEl = $('#stick');
  if (stickEl && stickEl.classList) {
    stickEl.classList.toggle('is-floating-idle', controlPrefs.joyMode === 'floating');
  }
  const pSel = $('#ctrlPresetSelect'); if (pSel) pSel.value = controlPrefs.preset;
  const lhBtn = $('#leftHandedToggle');
  if (lhBtn) { lhBtn.textContent = controlPrefs.leftHanded ? 'On' : 'Off'; lhBtn.classList.toggle('active', !!controlPrefs.leftHanded); }
  const sc = $('#ctrlScaleSlider'); if (sc) sc.value = String(Math.round(controlPrefs.scale * 100));
  const scV = $('#ctrlScaleVal'); if (scV) scV.textContent = Math.round(controlPrefs.scale * 100) + '%';
  const op = $('#ctrlOpacitySlider'); if (op) op.value = String(Math.round(controlPrefs.opacity * 100));
  const opV = $('#ctrlOpacityVal'); if (opV) opV.textContent = Math.round(controlPrefs.opacity * 100) + '%';
  const ox = $('#ctrlOffsetXSlider'); if (ox) ox.value = String(Math.round(controlPrefs.offsetX));
  const oxV = $('#ctrlOffsetXVal'); if (oxV) oxV.textContent = String(Math.round(controlPrefs.offsetX));
  const oy = $('#ctrlOffsetYSlider'); if (oy) oy.value = String(Math.round(controlPrefs.offsetY));
  const oyV = $('#ctrlOffsetYVal'); if (oyV) oyV.textContent = String(Math.round(controlPrefs.offsetY));

  const jmSel = $('#joyModeSelect'); if (jmSel) jmSel.value = controlPrefs.joyMode;
  const js = $('#joySizeSlider'); if (js) js.value = String(Math.round(controlPrefs.joySize * 100));
  const jsV = $('#joySizeVal'); if (jsV) jsV.textContent = Math.round(controlPrefs.joySize * 100) + '%';
  const jsn = $('#joySensitivitySlider'); if (jsn) jsn.value = String(Math.round(controlPrefs.joySensitivity * 100));
  const jsnV = $('#joySensitivityVal'); if (jsnV) jsnV.textContent = Math.round(controlPrefs.joySensitivity * 100) + '%';
  const jdz = $('#joyDeadZoneSlider'); if (jdz) jdz.value = String(Math.round(controlPrefs.joyDeadZone * 100));
  const jdzV = $('#joyDeadZoneVal'); if (jdzV) jdzV.textContent = Math.round(controlPrefs.joyDeadZone * 100) + '%';
  const ja = $('#joyActivationSlider'); if (ja) ja.value = String(Math.round(controlPrefs.joyActivation * 100));
  const jaV = $('#joyActivationVal'); if (jaV) jaV.textContent = Math.round(controlPrefs.joyActivation * 100) + '%';
  const jo = $('#joyOpacitySlider'); if (jo) jo.value = String(Math.round(controlPrefs.joyOpacity * 100));
  const joV = $('#joyOpacityVal'); if (joV) joV.textContent = Math.round(controlPrefs.joyOpacity * 100) + '%';

  positionPad();
  if (typeof syncJoyPreview === 'function') syncJoyPreview();
  window.SlapshotV44?.syncSettingsUi?.();
}

function resetControlPrefs() {
  comfort.layout=null;saveComfort();
  Object.assign(controlPrefs, CONTROL_PRESETS.default, { preset: 'default', btnSpacing: 'normal' });
  saveControlPrefs();
  applyControlPrefs();
}

function resetJoystickPrefs() {
  Object.assign(controlPrefs, JOY_DEFAULT_PREFS);
  saveControlPrefs();
  applyControlPrefs();
}

const passPrefs = {
  passAssist: (CFG.passing && CFG.passing.assistance && CFG.passing.assistance.defaultLevel) || 'assisted',
  bankPassAssist: CFG.passing && CFG.passing.assistance ? CFG.passing.assistance.defaultBankAssist : true,
  passGuide: CFG.passing && CFG.passing.assistance ? CFG.passing.assistance.defaultPassGuide : false,
};

function sanitizePassPrefs(raw) {
  const lvl = typeof raw?.passAssist === 'string' ? raw.passAssist.toLowerCase() : '';
  return {
    passAssist: (lvl === 'assisted' || lvl === 'semi' || lvl === 'manual') ? lvl : 'assisted',
    bankPassAssist: raw?.bankPassAssist !== undefined ? Boolean(raw.bankPassAssist) : true,
    passGuide: raw?.passGuide !== undefined ? Boolean(raw.passGuide) : false,
  };
}

function loadPassPrefs() {
  try {
    const key = CFG.passing && CFG.passing.assistance ? CFG.passing.assistance.storageKey : 'pocket_puck_passing_v28';
    const saved = localStorage.getItem(key);
    if (saved) Object.assign(passPrefs, sanitizePassPrefs(JSON.parse(saved)));
  } catch (_) {}
}

function savePassPrefs() {
  try {
    const key = CFG.passing && CFG.passing.assistance ? CFG.passing.assistance.storageKey : 'pocket_puck_passing_v28';
    localStorage.setItem(key, JSON.stringify(passPrefs));
  } catch (_) {}
}

function applyPassPrefs() {
  const paSel = $('#passAssistSelect');
  if (paSel) paSel.value = passPrefs.passAssist;
  const bpBtn = $('#bankPassToggle');
  if (bpBtn) {
    bpBtn.textContent = passPrefs.bankPassAssist ? 'On' : 'Off';
    bpBtn.classList.toggle('active', !!passPrefs.bankPassAssist);
  }
  const pgBtn = $('#passGuideToggle');
  if (pgBtn) {
    pgBtn.textContent = passPrefs.passGuide ? 'On' : 'Off';
    pgBtn.classList.toggle('active', !!passPrefs.passGuide);
  }
}

function haptic(ms, amp) {
  if (!hapticsEnabled) return;
  amp*=comfort.strength/100;ms*=Math.sqrt(comfort.strength/100);
  try {
    if (window.PocketPuckHaptics && typeof window.PocketPuckHaptics.vibrate === 'function') {
      window.PocketPuckHaptics.vibrate(Math.round(ms), Math.round(amp));
      return;
    }
    if (navigator.vibrate) navigator.vibrate(Math.round(ms));
  } catch (_) {}
}

function addShake(amount, dirX = 0, dirY = 0) {
  if (!cameraShakeEnabled||comfort.motion) return;
  const clamped = Math.min(CFG.camera.maxShakeOffset, amount);
  if (clamped >= shakeMag * 0.75) {
    shakeMag = Math.min(CFG.camera.maxShakeOffset, Math.max(shakeMag, clamped));
    const dl = len(dirX, dirY);
    if (dl > 0.05) { shakeDirX = dirX / dl; shakeDirY = dirY / dl; }
    else { shakeDirX = 0; shakeDirY = 0; }
    shakePhase = 0;
  }
}

function updateShake(dt) {
  if (shakeMag > 0) {
    shakeMag = Math.max(0, shakeMag - CFG.camera.shakeDecay * dt);
    shakePhase += dt * 78;
    const osc = Math.cos(shakePhase);
    if (Math.abs(shakeDirX) > 0.01 || Math.abs(shakeDirY) > 0.01) {
      const perpX = -shakeDirY, perpY = shakeDirX;
      const jitter = Math.sin(shakePhase * 1.43) * 0.32;
      shakeX = (shakeDirX * osc + perpX * jitter) * shakeMag;
      shakeY = (shakeDirY * osc + perpY * jitter) * shakeMag;
    } else {
      shakeX = Math.sin(shakePhase * 1.1) * shakeMag;
      shakeY = Math.cos(shakePhase * 1.7) * shakeMag;
    }
  } else {
    shakeX = 0;
    shakeY = 0;
  }
}

function updateEffects(dt) {
  const bv = effects.boardVib;
  const vibDecay = dt / Math.max(0.05, CFG.boards.vibrationSec);
  bv.top = Math.max(0, bv.top - vibDecay);
  bv.bottom = Math.max(0, bv.bottom - vibDecay);
  bv.left = Math.max(0, bv.left - vibDecay);
  bv.right = Math.max(0, bv.right - vibDecay);
  effects.netRecoil[0] = Math.max(0, effects.netRecoil[0] - dt * 2.2);
  effects.netRecoil[1] = Math.max(0, effects.netRecoil[1] - dt * 2.2);
  for (let i = effects.postFlashes.length - 1; i >= 0; i--) {
    effects.postFlashes[i].t -= dt * 4.5;
    if (effects.postFlashes[i].t <= 0) effects.postFlashes.splice(i, 1);
  }
  if (effects.possessionPulse.timer > 0) {
    effects.possessionPulse.timer = Math.max(0, effects.possessionPulse.timer - dt);
  }
}

function spawnParticle(x, y, z, vx, vy, vz, life, size, color) {
  const pt = particlePool[particleCursor];
  particleCursor = (particleCursor + 1) % particlePool.length;
  pt.x = x; pt.y = y; pt.z = z;
  pt.vx = vx; pt.vy = vy; pt.vz = vz;
  pt.life = life; pt.size = size; pt.color = color;
}

function clearParticlePool() {
  for (let i = 0; i < particlePool.length; i++) particlePool[i].life = 0;
}

function spawnSnow(x, y, count, spread = 90, zVel = 28, color = '#f4fbff') {
  for (let i = 0; i < count; i++) {
    const ang = Math.random() * Math.PI * 2;
    const spd = (0.3 + Math.random() * 0.85) * spread;
    spawnParticle(
      x + (Math.random() - 0.5) * 10,
      y + (Math.random() - 0.5) * 10,
      2 + Math.random() * 6,
      Math.cos(ang) * spd,
      Math.sin(ang) * spd,
      zVel * (0.6 + Math.random() * 0.7),
      0.28 + Math.random() * 0.26,
      Math.random() < 0.35 ? 3 : 2,
      i % 3 === 0 ? '#d8f1fa' : color
    );
  }
}

function spawnDirectionalBurst(x, y, dirX, dirY, count, speed, color = '#f4fbff') {
  const baseAng = Math.atan2(dirY, dirX);
  for (let i = 0; i < count; i++) {
    const ang = baseAng + (Math.random() - 0.5) * 1.15;
    const spd = speed * (0.45 + Math.random() * 0.75);
    spawnParticle(
      x + (Math.random() - 0.5) * 6,
      y + (Math.random() - 0.5) * 6,
      2 + Math.random() * 5,
      Math.cos(ang) * spd,
      Math.sin(ang) * spd,
      22 + Math.random() * 28,
      0.22 + Math.random() * 0.24,
      i % 3 === 0 ? 3 : 2,
      i % 4 === 0 ? '#c8f4ff' : color
    );
  }
}

function createPlayer(team, role, x, y, keepStamina) {
  return {
    id: team * 10 + (role === 'goalie' ? 2 : 0),
    team, teamId: team, role, x, y, vx: 0, vy: 0, fx: team === HUMAN_TEAM_ID ? 1 : -1, fy: 0,
    angle: team === HUMAN_TEAM_ID ? 0.42 : 2.56, phase: Math.random() * 6, cool: 0,
    stamina: keepStamina !== undefined ? keepStamina : CFG.stamina.max,
    staminaDelay: 0, sprintLocked: false, sprinting: false,
    status: 'normal', statusTimer: 0, protectTimer: 0, tumbleSpin: 0,
    lungeTimer: 0, lungeTier: 0, lungeHit: false, lungeImpactDirX: 0, lungeImpactDirY: 0,
    pokeTimer: 0, pokeCooldown: 0, pokeDirX: team === HUMAN_TEAM_ID ? 1 : -1, pokeDirY: 0, pokeSucceeded: false,
    autoPokeRearmTimer: 0, lastPokeCarrierId: -1, lastPokeExposed: false, pokeReactionTimer: 0,
    lastHitBy: null, lastHitTimer: 0, reclaimCooldown: 0,
    chargeRatio: 0, chargeMode: null,
    followThroughTimer: 0, maxChargeFlashTimer: 0,
    diveTimer: 0, diveDirY: 0,
    aiChargeTimer: 0, aiChargeGoal: 0, aiCheckCooldown: 0.4, fatiguePuffClock: 0,
    ax: 0, ay: 0, passSwingTimer: 0, oneTimerSwingTimer: 0, aiOneTimerCheckedId: -1,
    receptionGraceTimer: 0,
    gk: null,
  };
}

/**
 * SINGLE CENTRALIZED, VALIDATED HUMAN SELECTION FUNCTION.
 * Rejects any attempt to select an opposition player, goalkeeper, or knocked-down skater.
 */
function setActivePlayer(p, withFeedback = false) {
  if (!p) return false;
  if (!isEligibleHumanControlPlayer(p)) {
    devAssert(false, `Rejected invalid selection: teamId=${p.teamId}, role=${p.role}, status=${p.status}`);
    return false;
  }
  if (p === selected) return true;

  const prev = selected;
  // Clear stale human action/charge inputs on outgoing player before switching
  cancelCharge(true);
  if (prev) {
    prev.chargeRatio = 0;
    prev.chargeMode = null;
    prev.aiChargeTimer = 0;
    prev.aiChargeGoal = 0;
  }

  // Assign new validated human-team skater (preserving physical vx/vy momentum)
  selected = p;
  selected.chargeRatio = 0;
  selected.chargeMode = null;
  selected.aiChargeTimer = 0;
  selected.aiChargeGoal = 0;

  selectPulseTimer = CFG.switching.selectPulseSec;
  staminaBarAlpha = p.stamina < CFG.stamina.max - 0.1 ? 1 : 0;
  staminaFullClock = p.stamina >= CFG.stamina.max - 0.1 ? CFG.stamina.fadeDelayFullSec : 0;
  if (withFeedback) haptic(14, 70);
  if (AI) AI.notifySelectionChange(p, prev);
  nextSwitchCandidate = computeNextSwitchCandidate();
  syncContextualControls();
  return true;
}

function clearAllInputs(keepStick=false) {
  if(!keepStick){
  keys.clear();
  joy.x = 0; joy.y = 0;
  stickInput.pointerId = null;
  stickInput.active = false;
  stickInput.captured = false;
  stickInput.rawDist = 0;
  stickInput.rawNorm = 0;
  stickInput.strength = 0;
  }
  sprintInput.active = false;
  sprintInput.pointerId = null;
  sprintInput.slidToPrimary = false;
  sprintInput.insidePrimary = false;
  const stickEl = $('#stick');
  if (!keepStick && stickEl) {
    stickEl.classList.remove('is-active');
    if (stickEl.style) {
      stickEl.style.setProperty('--joy-shift-x', '0px');
      stickEl.style.setProperty('--joy-shift-y', '0px');
      stickEl.style.setProperty('--joy-dir-alpha', '0');
    }
  }
  const knob = $('#knob');
  if (!keepStick && knob) knob.style.transform = '';
  const sBtn = $('#actionSprint');
  if (sBtn) sBtn.classList.remove('is-sprinting');
  cancelCharge(false);
  clearPassCharge(false);
  clearOneTimerBuffer();
  returnPassQueued.active = false;
  returnPassQueued.timer = 0;
  returnPassQueued.target = null;
}

function resetPositions(resetStamina = false) {
  if(resetStamina)LivingRink.reset({},false);
  if(!resetStamina) Squad.stop(players);
  const prevStamina = !resetStamina && players.length === 6 ? players.map(p => p.stamina) : null;
  players.length = 0;
  players.push(
    createPlayer(HUMAN_TEAM_ID, 'skater', W * 0.39, H * 0.5, prevStamina ? prevStamina[0] : CFG.stamina.max),
    createPlayer(HUMAN_TEAM_ID, 'skater', W * 0.22, H * 0.72, prevStamina ? prevStamina[1] : CFG.stamina.max),
    createPlayer(HUMAN_TEAM_ID, 'goalie', 24, H * 0.5, CFG.stamina.max),
    createPlayer(OPPONENT_TEAM_ID, 'skater', W * 0.61, H * 0.5, prevStamina ? prevStamina[3] : CFG.stamina.max),
    createPlayer(OPPONENT_TEAM_ID, 'skater', W * 0.78, H * 0.28, prevStamina ? prevStamina[4] : CFG.stamina.max),
    createPlayer(OPPONENT_TEAM_ID, 'goalie', W - 24, H * 0.5, CFG.stamina.max)
  );
  players.forEach((p, idx) => { p.id = idx; Squad.bind(p,idx%3); });
  if (prevStamina) players.forEach(p => { if (p.role === 'skater' && p.stamina <= 0) p.sprintLocked = true; });
  puck = {
    state: PUCK_STATES.LOOSE,
    x: W * 0.5, y: H * 0.5, vx: 0, vy: 0, owner: null,
    lock: 0.3, stealProtectTimer: 0, passTarget: null, transferredThisTick: false,
    touches:[null,null],lastShooter: null, shooterGraceTimer: 0, lastChangeReason: 'faceoff',
    magnetTarget: null, magnetTimer: 0, magnetRadius: 0,
    shieldSide: 1,
    impactId: 0,
    isReboundShot: false,
    goaliePassTeam: -1,
    passTeam: -1,
    lastPasser: null,
    passElapsedSec: 0,
    passSpeedNorm: 0,
    isBankPass: false,
    passFromBankHit: false,
    isOneTimerShot: false,
    assistChain: null,
    trail: [],
  };
  netHit=null;
  if(resetStamina)marks.length=0;
  bladeSamples.length=0;markClock=0;
  clearParticlePool();
  shakeMag = 0; shakeX = 0; shakeY = 0; hitStopTimer = 0;
  effects.boardVib.top = 0; effects.boardVib.bottom = 0; effects.boardVib.left = 0; effects.boardVib.right = 0;
  effects.netRecoil[0] = 0; effects.netRecoil[1] = 0; effects.postFlashes.length = 0;
  effects.possessionPulse.timer = 0; effects.possessionPulse.team = -1;
  autoSwitchCooldown = 0;
  manualSwitchLockTimer = 0;
  selectPulseTimer = 0;
  if (GOALIE) GOALIE.resetAll(players, HUMAN_TEAM_ID);
  if (PASSING) PASSING.resetAll();
  if (AI) {
    AI.reset(players, HUMAN_TEAM_ID);
    if (typeof AI.setTeamTactics === 'function' && CFG.tactics && CFG.tactics.clubs && typeof League === 'object') {
      for (const ti of [0, 1]) {
        const style = League.club(ti)?.style;
        AI.setTeamTactics(ti, window.SlapshotV44?.getClubTactics(style,ti) || CFG.tactics.clubs[style] || CFG.tactics.neutral);
      }
    }
  }
  selected = null;
  setActivePlayer(players[0], false);
  nextSwitchCandidate = computeNextSwitchCandidate();
  cancelCharge(false);
  clearPassCharge(false);
  clearOneTimerBuffer();
  returnPassQueued.active = false;
  returnPassQueued.timer = 0;
  returnPassQueued.target = null;
  if (resetStamina) { staminaBarAlpha = 0; staminaFullClock = CFG.stamina.fadeDelayFullSec; }
  syncContextualControls();
}

function recordPossessionViolation(msg) {
  possessionViolations.push(msg);
  if (possessionViolations.length > 40) possessionViolations.shift();
  try { console.error('[PocketPuck Possession]', msg); } catch (_) {}
}

function isEligibleForPossession(p) {
  return !!(p && p.status !== 'knockdown' && p.reclaimCooldown <= 0 && p.cool <= 0 && p.diveTimer <= 0);
}

function distPointToSegment(px, py, ax, ay, bx, by) {
  const abx = bx - ax, aby = by - ay;
  const ab2 = abx * abx + aby * aby;
  if (ab2 < 0.0001) return len(px - ax, py - ay);
  const t = clamp(((px - ax) * abx + (py - ay) * aby) / ab2, 0, 1);
  return len(px - (ax + abx * t), py - (ay + aby * t));
}

function pointProjParam(px, py, ax, ay, bx, by) {
  const abx = bx - ax, aby = by - ay;
  const ab2 = abx * abx + aby * aby;
  if (ab2 < 0.0001) return 0;
  return ((px - ax) * abx + (py - ay) * aby) / ab2;
}

function computeDesiredAttachment(p) {
  if (p.role === 'goalie') {
    const a = p.angle != null ? p.angle : (p.team === 0 ? 0 : Math.PI);
    const fu = Math.cos(a), fv = Math.sin(a);
    const lu = -fv, lv = fu;
    return {
      x: clamp(p.x + fu * 13 - lu * 7, 4, W - 4),
      y: clamp(p.y + fv * 13 - lv * 7, 4, H - 4),
      side: -1,
      shielding: false,
    };
  }
  const fx = p.fx, fy = p.fy;
  const fl = len(fx, fy) || 1;
  const ux = fx / fl, uy = fy / fl;
  const rx = -uy, ry = ux;

  // Passive puck shielding: smoothly tuck puck to opposite lateral side of nearest approaching opponent
  let side = 1;
  let shielding = false;
  if (p.role === 'skater') {
    let closest = null, bestD = 96;
    for (let i = 0; i < players.length; i++) {
      const o = players[i];
      if (o.teamId === p.teamId || o.role === 'goalie' || o.status === 'knockdown') continue;
      const d = len(o.x - p.x, o.y - p.y);
      if (d < bestD) { bestD = d; closest = o; }
    }
    if (closest) {
      const toOppX = (closest.x - p.x) / (bestD || 1);
      const toOppY = (closest.y - p.y) / (bestD || 1);
      const sideDot = toOppX * rx + toOppY * ry;
      // Tuck puck away from opponent's side
      side = sideDot >= 0 ? -1 : 1;
      shielding = Math.abs(sideDot) > 0.22 || (toOppX * ux + toOppY * uy) < -CFG.poke.shieldAngleDot;
    }
  }

  const fwd = shielding ? CFG.possession.shieldForwardOffset : CFG.possession.normalForwardOffset;
  const lat = shielding ? CFG.possession.shieldSideOffset * side : CFG.possession.normalSideOffset * side;
  const tx = clamp(p.x + ux * fwd + rx * lat, 4, W - 4);
  const ty = clamp(p.y + uy * fwd + ry * lat, 4, H - 4);
  return { x: tx, y: ty, side, shielding };
}

function updatePuckAttachment(dt = 0, snap = false) {
  if (!puck || !puck.owner) return;
  const p = puck.owner;
  const target = computeDesiredAttachment(p);
  puck.shieldSide = target.side;

  if (snap || dt <= 0) {
    puck.x = target.x;
    puck.y = target.y;
  } else {
    const k = 1 - Math.exp(-CFG.possession.stickAttachLerp * dt);
    puck.x += (target.x - puck.x) * k;
    puck.y += (target.y - puck.y) * k;
    // Keep strictly within reachable stick distance around owner & out of skate center
    const dx = puck.x - p.x, dy = puck.y - p.y;
    const d = len(dx, dy);
    if (d > CFG.possession.maxStickDist && d > 0.001) {
      puck.x = p.x + (dx / d) * CFG.possession.maxStickDist;
      puck.y = p.y + (dy / d) * CFG.possession.maxStickDist;
    } else if (d < 11 && d > 0.001) {
      puck.x = target.x;
      puck.y = target.y;
    }
    puck.x = clamp(puck.x, 4, W - 4);
    puck.y = clamp(puck.y, 4, H - 4);
  }
  puck.vx = 0;
  puck.vy = 0;
  if (puck.trail && puck.trail.length) puck.trail.length = 0;
}

// Keep alias for any internal references
function attachPuckToOwner(p) {
  updatePuckAttachment(0, true);
}

/**
 * Geometric shielding check: returns true if the line from challenging defender's stick origin
 * to the puck passes through the puck carrier's torso or carrier has their back turned to block.
 */
function isPuckShieldedFrom(defender, carrier) {
  if (!defender || !carrier || puck.owner !== carrier) return false;
  const defX = defender.x, defY = defender.y;
  const pkX = puck.x, pkY = puck.y;
  const tProj = pointProjParam(carrier.x, carrier.y, defX, defY, pkX, pkY);
  if (tProj > 0.12 && tProj < 0.96) {
    const bodyDist = distPointToSegment(carrier.x, carrier.y, defX, defY, pkX, pkY);
    if (bodyDist < CFG.poke.shieldBlockRadius) return true;
  }
  // Also check orientation: if carrier's body sits clearly between defender and puck angle
  const dToDef = len(defX - carrier.x, defY - carrier.y) || 1;
  const toDefX = (defX - carrier.x) / dToDef, toDefY = (defY - carrier.y) / dToDef;
  const dToPk = len(pkX - carrier.x, pkY - carrier.y) || 1;
  const toPkX = (pkX - carrier.x) / dToPk, toPkY = (pkY - carrier.y) / dToPk;
  const oppositeDot = toDefX * toPkX + toDefY * toPkY;
  return oppositeDot < -CFG.poke.shieldAngleDot;
}

/**
 * SINGLE AUTHORITATIVE POSSESSION TRANSFER SYSTEM.
 * Accepts either transferPossession(newOwner, reason) or transferPossession(newOwner, oldOwner, reason).
 */
function transferPossession(newOwner, oldOwnerOrReason, maybeReason = 'pickup') {
  let oldOwner = null;
  let reason = maybeReason;
  if (typeof oldOwnerOrReason === 'string') {
    reason = oldOwnerOrReason;
  } else {
    oldOwner = oldOwnerOrReason || null;
  }

  if (!newOwner || newOwner.status === 'knockdown') return false;
  if (puck.transferredThisTick && puck.owner && puck.owner !== newOwner) {
    recordPossessionViolation(`Blocked double transfer in same tick: ${puck.owner.id} -> ${newOwner.id} (${reason})`);
    return false;
  }

  const prev = oldOwner || puck.owner;
  if (prev && prev.role === 'goalie' && prev !== newOwner) {
    // Protected goalkeeper hold cannot be stolen via poke/check
    return false;
  }
  const prevTeam = prev ? prev.teamId : null;
  const humanLost = prev && prev === selected && prev.teamId === HUMAN_TEAM_ID && newOwner.teamId !== HUMAN_TEAM_ID;

  // Record successful pass / bank pass / assist chain & clear one-timer buffer cleanly
  const wasPassTransit = puck.state === PUCK_STATES.PASS_IN_TRANSIT;
  const passTeamId = puck.passTeam;
  const passOriginator = puck.lastPasser;
  const wasBankSuccess = !!(puck.isBankPass && puck.passFromBankHit);
  const completedOwnPass = newOwner.role === 'skater' && wasPassTransit && passTeamId === newOwner.teamId && passOriginator && passOriginator !== newOwner;
  if(!completedOwnPass) returnPassQueued.active=false;
  if (completedOwnPass) {
    newOwner.receptionGraceTimer = (CFG.passing && CFG.passing.oneTimer && CFG.passing.oneTimer.receptionGraceSec) || 0.15;
  }
  if (completedOwnPass && passStats && passStats.teams[newOwner.teamId]) {
    passStats.teams[newOwner.teamId].passesCompleted++;
    if (wasBankSuccess) passStats.teams[newOwner.teamId].bankPassesSuccessful++;
    puck.assistChain = {
      team: newOwner.teamId,
      passerId: passOriginator.id,
      receiverId: newOwner.id,
      shotTimer: 2.6,
    };
  } else if (newOwner.role === 'goalie' || (puck.assistChain && puck.assistChain.team !== newOwner.teamId)) {
    puck.assistChain = null;
  }

  // Cancel any stale one-timer buffer or pass charge on possession transition
  clearOneTimerBuffer();
  clearPassCharge(true);

  // Record successful goalkeeper distribution when teammate collects goalie pass
  if (goalieStats && puck.goaliePassTeam === newOwner.teamId && newOwner.role === 'skater') {
    goalieStats.teams[newOwner.teamId].successfulDistributions++;
    goalieStats.pendingDist[newOwner.teamId] = null;
    puck.goaliePassTeam = -1;
  } else if (newOwner.role === 'skater' && newOwner.teamId !== puck.goaliePassTeam) {
    if (goalieStats && puck.goaliePassTeam >= 0) goalieStats.pendingDist[puck.goaliePassTeam] = null;
    puck.goaliePassTeam = -1;
  }

  // 1-2. Remove possession & cancel any active shot/pass/charge on previous owner
  if (prev) {
    if (prev === selected && charge.active) cancelCharge(true);
    prev.aiChargeTimer = 0;
    prev.chargeMode = null;
    prev.chargeRatio = 0;
    prev.pokeTimer = 0;
    if (reason === 'poke') {
      prev.reclaimCooldown = CFG.possession.dispossessedPokeSec;
    } else if (reason === 'check' || reason === 'steal') {
      prev.reclaimCooldown = CFG.possession.dispossessedBodyCheckSec;
    }
  }

  // 3-5. Assign authoritative owner & state, clear conflicting loose-puck states
  if(awaitingDraw&&newOwner){figures.draws[newOwner.team]++;awaitingDraw=false}
  puck.duelTime=0;puck.shotActor=null;
  puck.owner = newOwner;
  puck.touches[newOwner.team]=newOwner;
  puck.state = newOwner.role === 'goalie' ? PUCK_STATES.GOALKEEPER_CONTROLLED : PUCK_STATES.OWNED;
  puck.vx = 0;
  puck.vy = 0;
  puck.lock = 0;
  puck.passTarget = null;
  puck.passTeam = -1;
  puck.lastPasser = null;
  puck.passElapsedSec = 0;
  puck.passSpeedNorm = 0;
  puck.isBankPass = false;
  puck.passFromBankHit = false;
  puck.isOneTimerShot = false;
  puck.lastShooter = null;
  puck.shooterGraceTimer = 0;
  puck.isReboundShot = false;
  puck.magnetTarget = null;
  puck.magnetTimer = 0;
  puck.magnetRadius = 0;
  puck.lastChangeReason = reason;
  puck.transferredThisTick = true;
  if (puck.trail) puck.trail.length = 0;

  // Permit immediate voluntary shooting and passing after winning possession
  newOwner.cool = 0;
  newOwner.reclaimCooldown = 0;
  newOwner.aiChargeTimer = 0;
  newOwner.chargeMode = null;
  newOwner.chargeRatio = 0;

  if (reason === 'check') {
    newOwner.lungeTimer = 0;
    newOwner.lungeHit = true;
    puck.stealProtectTimer = CFG.possession.bodyCheckProtectSec;
  } else if (reason === 'poke') {
    puck.stealProtectTimer = CFG.possession.pokeStealProtectSec;
    newOwner.pokeCooldown = CFG.poke.cooldownSuccessSec;
  } else if (reason === 'pass_receive') {
    puck.stealProtectTimer = CFG.possession.passReceiveProtectSec;
  } else {
    puck.stealProtectTimer = CFG.possession.loosePickupProtectSec;
  }

  // 6. Attach puck smoothly to new owner's stick immediately
  updatePuckAttachment(0, true);

  // Trigger brief 150ms expanding possession halo pulse & stick-contact puff
  effects.possessionPulse.timer = CFG.puckVisual.pulseDurationSec;
  effects.possessionPulse.max = CFG.puckVisual.pulseDurationSec;
  effects.possessionPulse.team = newOwner.teamId;
  effects.possessionPulse.x = puck.x;
  effects.possessionPulse.y = puck.y;
  spawnSnow(puck.x, puck.y, reason === 'poke' ? 6 : 3, 55, 16, newOwner.teamId === HUMAN_TEAM_ID ? '#c4fbff' : '#ffd8cf');

  // Subtle audio & haptic feedback (fires only on real ownership transition)
  if (prev !== newOwner) {
    if (reason === 'poke') {
      AUDIO.playPokeSuccess();
      if (newOwner.teamId === HUMAN_TEAM_ID) haptic(CFG.haptics.pokeSuccessMs, CFG.haptics.pokeSuccessAmp);
      else if (humanLost) haptic(CFG.haptics.losePuckMs, CFG.haptics.losePuckAmp);
    } else if (reason === 'pass_receive') {
      AUDIO.playPickup(true);
      if (newOwner.teamId === HUMAN_TEAM_ID) haptic(CFG.haptics.pickupMs, CFG.haptics.pickupAmp);
    } else if (reason === 'pickup' || reason === 'pass_intercept') {
      AUDIO.playPickup(false);
      if (newOwner.teamId === HUMAN_TEAM_ID) haptic(CFG.haptics.pickupMs, CFG.haptics.pickupAmp);
    } else if (humanLost) {
      AUDIO.playLosePossession();
      haptic(CFG.haptics.losePuckMs, CFG.haptics.losePuckAmp);
    }
  }

  // 7. Handle player selection independently of puck ownership (STRICT team validation!)
  const teamFlipped = prevTeam !== newOwner.teamId;
  if (isEligibleHumanControlPlayer(newOwner)) {
    manualSwitchLockTimer = 0;
    setActivePlayer(newOwner, reason === 'check' || reason === 'poke' || teamFlipped);
  } else if (newOwner.teamId === OPPONENT_TEAM_ID && (prevTeam === HUMAN_TEAM_ID || teamFlipped || reason === 'pass_intercept')) {
    manualSwitchLockTimer = 0;
    autoSwitchCheck(0, true);
  } else if (isHumanTeamPlayer(newOwner) && newOwner.role === 'goalie') {
    if (!isEligibleHumanControlPlayer(selected)) {
      manualSwitchLockTimer = 0;
      autoSwitchCheck(0, true);
    }
  }

  // 8. Notify AI & update contextual buttons immediately (preventing stale held shoot trigger)
  if (AI) AI.notifyPossessionChange(newOwner, prev, reason);
  if (PASSING && completedOwnPass && wasBankSuccess && newOwner.teamId === HUMAN_TEAM_ID) {
    setNotice('BANK PASS!', 0.42);
  }
  // Execute buffered return pass cleanly upon reception without pause
  if (
    completedOwnPass
    && returnPassQueued.active
    && newOwner === selected
    && isEligibleHumanControlPlayer(newOwner)
  ) {
    returnPassQueued.active = false;
    returnPassQueued.timer = 0;
    const retTarget = returnPassQueued.target && returnPassQueued.target !== newOwner && isEligibleHumanControlPlayer(returnPassQueued.target)
      ? returnPassQueued.target
      : passOriginator;
    returnPassQueued.target = null;
    if (retTarget && retTarget !== newOwner && isEligibleHumanControlPlayer(retTarget)) {
      executeHumanPass(newOwner, 0, retTarget);
    }
  }
  syncContextualControls();
  return true;
}

function attemptPickup(p) {
  if (!p || puck.owner || puck.transferredThisTick || !isEligibleForPossession(p)) return false;
  if (puck.state === PUCK_STATES.DEAD_PUCK || puck.lock > 0) return false;
  if (p === puck.lastShooter && puck.shooterGraceTimer > 0) return false;
  const reason = p === puck.passTarget
    ? 'pass_receive'
    : (puck.passTarget && p.teamId !== puck.passTarget.teamId ? 'pass_intercept' : 'pickup');
  return transferPossession(p, null, reason);
}

/**
 * POKE CHECK / AUTOMATIC STICK TACKLE:
 * Zero movement penalty, no vulnerable state on miss, ±65° directional forgiveness,
 * minimal stamina cost (1). Uses real stick-vs-puck geometry & respects passive body shielding.
 * Never launches or knocks down opponents.
 */
function attemptPokeCheck(p, isAuto = false) {
  if (!p || p.role !== 'skater' || p.status !== 'normal') return false;
  if (p.pokeCooldown > 0 || p.pokeTimer > 0 || p.lungeTimer > 0 || p.chargeMode === 'check' || p.cool > 0) return false;
  if (puck.owner === p) return false;
  if (p.stamina < CFG.poke.staminaCost) {
    if (!isAuto && p === selected) setNotice('LOW STAMINA', 0.45);
    return false;
  }

  spendStamina(p, CFG.poke.staminaCost);

  // Direction with ±65° directional forgiveness toward the puck
  let dx = p.fx, dy = p.fy;
  if (p === selected && !isAuto) {
    const aim = control();
    if (len(aim[0], aim[1]) > 0.1) { dx = aim[0]; dy = aim[1]; }
  }
  const dl = len(dx, dy) || 1; dx /= dl; dy /= dl;

  const toPkX = puck.x - p.x, toPkY = puck.y - p.y;
  const distPk = len(toPkX, toPkY);
  if (distPk > 0.1) {
    const px = toPkX / distPk, py = toPkY / distPk;
    const dot = clamp(dx * px + dy * py, -1, 1);
    const angleDeg = Math.acos(dot) * (180 / Math.PI);
    if (angleDeg <= CFG.poke.maxAssistDeg) {
      dx = px; dy = py;
    }
  }
  if (!isAuto) { p.fx = dx; p.fy = dy; }
  p.pokeDirX = dx; p.pokeDirY = dy;
  p.pokeTimer = CFG.poke.durationSec;
  p.pokeSucceeded = false;

  // Evaluate stick-segment to puck contact using actual reach (49px ≈ +36% over 36px body contact)
  const tipX = p.x + dx * (CFG.poke.reach*League.mod(p.team,2)*Squad.mod(p,2));
  const tipY = p.y + dy * (CFG.poke.reach*League.mod(p.team,2)*Squad.mod(p,2));
  const puckDistToStick = distPointToSegment(puck.x, puck.y, p.x, p.y, tipX, tipY);
  const puckProj = pointProjParam(puck.x, puck.y, p.x, p.y, tipX, tipY);
  // Inside the skates use body contact. Farther out only the forward blade can win.
  const reachable = puckProj>=0 && puckProj<=1.10 &&
    puckDistToStick<=CFG.poke.hitRadiusPuck && !isMagnetPathBlocked(p);

  let won = false;
  if (reachable && puck.state !== PUCK_STATES.DEAD_PUCK) {
    if (puck.owner) {
      const carrier = puck.owner;
      const canSteal = carrier.teamId !== p.teamId
        && carrier.role !== 'goalie'
        && puck.stealProtectTimer <= 0
        && !isPuckShieldedFrom(p, carrier);
      if (canSteal) {
        p.pokeSucceeded = true;
        won = transferPossession(p, carrier, 'poke');if(won)figures.checks[p.team]++;
        if (won && p === selected) setNotice('POKE STEAL!', 0.40);
      }
    } else if (puck.lock <= 0 && !(p === puck.lastShooter && puck.shooterGraceTimer > 0)) {
      p.pokeSucceeded = true;
      won = transferPossession(p, null, 'poke');
      if (won && p === selected) setNotice('POKE!', 0.36);
    }
  }

  if (!won) {
    // v2.6.3: Failed ordinary poke produces stick-action cooldown ONLY (NO vulnerable state, NO slowdown!)
    p.pokeCooldown = CFG.poke.cooldownFailSec;
    p.autoPokeRearmTimer = CFG.poke.cooldownFailSec + 0.14;
    if (puck.owner) {
      p.lastPokeCarrierId = puck.owner.id;
      p.lastPokeExposed = !isPuckShieldedFrom(p, puck.owner);
    }
    if (!isAuto) AUDIO.playPokeFail();
    if (!isAuto && p === selected) haptic(CFG.haptics.pokeFailMs, CFG.haptics.pokeFailAmp);
    spawnSnow(tipX, tipY, 2, 32, 10, '#e8f6ff');
  } else {
    p.lastPokeCarrierId = -1;
    p.autoPokeRearmTimer = 0;
    spawnSnow(puck.x, puck.y, 7, 70, 20, '#d6fbff');
  }
  return won;
}

function getAIPokeDecisionDelay(p) {
  // Human-team AI teammate uses consistent baseline; opponents use difficulty-dependent decision interval
  const profile = (p && p.teamId === HUMAN_TEAM_ID && CFG.ai.humanTeamBaseline)
    ? CFG.ai.humanTeamBaseline
    : (CFG.ai.difficulties[clamp(difficulty | 0, 0, CFG.ai.difficulties.length - 1)] || CFG.ai.difficulties[1]);
  const lo = profile.aiPokeDecisionMinSec != null ? profile.aiPokeDecisionMinSec : 0.26;
  const hi = profile.aiPokeDecisionMaxSec != null ? profile.aiPokeDecisionMaxSec : lo;
  return hi > lo ? lo + Math.random() * (hi - lo) : lo;
}

/**
 * Automatic stick tackling (poke check) for BOTH human and AI defending skaters.
 * AI decision intervals are difficulty-scaled and separate from physical action cooldowns
 * so AI never spam-pokes on every eligible frame, while preserving Casual's existing feel.
 */
function tryAutoPokeChecks(dt) {
  if (!puck || !puck.owner || puck.owner.role === 'goalie' || puck.state === PUCK_STATES.DEAD_PUCK) {
    return;
  }
  if (puck.transferredThisTick || puck.stealProtectTimer > 0) return;

  const carrier = puck.owner;
  const minCos = Math.cos(CFG.poke.maxAssistDeg * (Math.PI / 180));

  const candidates = [];
  for (let i = 0; i < players.length; i++) {
    const p = players[i];
    if (p.teamId === carrier.teamId || p.role !== 'skater' || p.status !== 'normal') continue;
    if (p.pokeCooldown > 0 || p.pokeTimer > 0 || p.lungeTimer > 0 || p.chargeMode === 'check' || p.cool > 0) continue;
    if (p.stamina < CFG.poke.staminaCost) continue;

    const toPkX = puck.x - p.x, toPkY = puck.y - p.y;
    const dist = len(toPkX, toPkY);
    if (dist > (CFG.poke.reach*League.mod(p.team,2)*Squad.mod(p,2)) + 4 || dist < 4) {
      if (!isHumanControlledSkater(p) && (p.pokeReactionTimer || 0) <= 0) {
        p.pokeReactionTimer = getAIPokeDecisionDelay(p);
      }
      continue;
    }

    const ux = toPkX / dist, uy = toPkY / dist;
    const facingDot = p.fx * ux + p.fy * uy;
    if (facingDot < minCos) {
      if (!isHumanControlledSkater(p) && (p.pokeReactionTimer || 0) <= 0) {
        p.pokeReactionTimer = getAIPokeDecisionDelay(p);
      }
      continue;
    }

    // Must be actively moving toward or intercepting the puck (prevents stationary side-by-side swaps)
    const selfApproach = p.vx * ux + p.vy * uy;
    const relApproach = (p.vx - carrier.vx) * ux + (p.vy - carrier.vy) * uy;
    if (Math.max(selfApproach, relApproach) < CFG.poke.minApproachSpeed) {
      continue;
    }

    const shielded = isPuckShieldedFrom(p, carrier);
    if (shielded) {
      p.lastPokeExposed = false;
      if (!isHumanControlledSkater(p)) p.pokeReactionTimer = getAIPokeDecisionDelay(p);
      continue;
    }

    // Gate repeated failed attempts against same carrier until re-arm expires or exposure freshly changes
    const freshExposure = p.lastPokeCarrierId === carrier.id && !p.lastPokeExposed;
    if (p.lastPokeCarrierId === carrier.id && p.autoPokeRearmTimer > 0 && !freshExposure) {
      continue;
    }

    // Human-controlled defenders react instantaneously; AI uses separate difficulty decision intervals
    if (!isHumanControlledSkater(p)) {
      p.pokeReactionTimer = Math.max(0, (p.pokeReactionTimer || 0) - dt);
      if (p.pokeReactionTimer > 0) continue;
    }

    candidates.push({ p, dist });
  }

  if (!candidates.length) return;
  candidates.sort((a, b) => {
    const d = a.dist - b.dist;
    if (Math.abs(d) > 0.01) return d;
    return ((a.p.id + simTickCounter) & 1) - ((b.p.id + simTickCounter) & 1);
  });

  // Evaluate best eligible defender (at most one transfer per tick enforced by transferPossession)
  const best = candidates[0].p;
  const attempted = attemptPokeCheck(best, true);
  if (!isHumanControlledSkater(best)) {
    best.pokeReactionTimer = getAIPokeDecisionDelay(best);
  }
  return attempted;
}

function attemptBodyCheck(p, tier) {
  return startCheckLunge(p, tier);
}

function getEligibleHumanSkaters() {
  // Always filter strictly by human team & non-goalie role BEFORE scoring candidates
  return players.filter(p => isEligibleHumanControlPlayer(p));
}

function scoreInterceptionCandidate(p, tx, ty) {
  const dx = tx - p.x, dy = ty - p.y;
  const dist = len(dx, dy);
  const nx = dx / (dist || 1), ny = dy / (dist || 1);
  const spd = len(p.vx, p.vy);
  const alignVel = (p.vx * nx + p.vy * ny) / 180; // bonus if skating toward target
  const alignFace = p.fx * nx + p.fy * ny;
  const effectiveSpeed = Math.max(95, CFG.skating.selectedBaseSpeed + Math.max(0, spd * 0.35 * alignVel));
  const predTime = dist / effectiveSpeed;
  return predTime - alignFace * 0.08;
}

function getSwitchTargetPoint() {
  if (!puck.owner) {
    return [
      clamp(puck.x + puck.vx * CFG.switching.predictLooseSec, 12, W - 12),
      clamp(puck.y + puck.vy * CFG.switching.predictLooseSec, 12, H - 12),
    ];
  }
  return [puck.owner.x, puck.owner.y];
}

function findBestCandidate(eligible, tx, ty) {
  if (!eligible.length) return null;
  let best = eligible[0];
  let bestScore = scoreInterceptionCandidate(best, tx, ty);
  for (let i = 1; i < eligible.length; i++) {
    const s = scoreInterceptionCandidate(eligible[i], tx, ty);
    if (s < bestScore) { bestScore = s; best = eligible[i]; }
  }
  return { player: best, score: bestScore };
}

function computeNextSwitchCandidate() {
  const eligible = getEligibleHumanSkaters().filter(p => p !== selected);
  if (!eligible.length) return null;
  const [tx, ty] = getSwitchTargetPoint();
  const res = findBestCandidate(eligible, tx, ty);
  return res ? res.player : null;
}

function autoSwitchCheck(dt, forceOverride = false) {
  if (!isLive() || freeze > 0) return;

  // Always keep eligible human-team puck carrier selected (never opposition, never goalie)
  if (puck.owner && isEligibleHumanControlPlayer(puck.owner)) {
    if (selected !== puck.owner) setActivePlayer(puck.owner, false);
    return;
  }

  // Respect active pass target ONLY when receiving player belongs to the human team and is eligible!
  // ROOT CAUSE FIX (v2.6.1): Previously lacked team ownership check, causing opposition passes
  // and opposition goalie clears to hijack human control.
  if (!puck.owner && puck.passTarget && isEligibleHumanControlPlayer(puck.passTarget)) {
    if (selected !== puck.passTarget) setActivePlayer(puck.passTarget, false);
    return;
  }

  const eligible = getEligibleHumanSkaters();
  if (!eligible.length) return;

  const selectedInvalid = !isEligibleHumanControlPlayer(selected);
  if (selectedInvalid) {
    const [tx, ty] = getSwitchTargetPoint();
    const res = findBestCandidate(eligible, tx, ty);
    if (res) { manualSwitchLockTimer = 0; autoSwitchCooldown = CFG.switching.minAutoIntervalSec; setActivePlayer(res.player, true); }
    return;
  }

  // Respect switching mode & manual override; never yank control while charging a body check
  if (switchMode === 'manual') return;
  if (switchMode === 'semi' && !forceOverride) return;
  if (charge.active && charge.mode === 'check' && !charge.cancelled && selected.status === 'normal') return;
  if (!forceOverride && (manualSwitchLockTimer > 0 || autoSwitchCooldown > 0)) return;

  const [tx, ty] = getSwitchTargetPoint();
  const best = findBestCandidate(eligible, tx, ty);
  if (!best || best.player === selected) return;

  if (forceOverride) {
    autoSwitchCooldown = CFG.switching.minAutoIntervalSec;
    setActivePlayer(best.player, true);
    return;
  }

  // Hysteresis: candidate must be >=20% better positioned than current player
  const curScore = scoreInterceptionCandidate(selected, tx, ty);
  if (best.score < curScore * CFG.switching.hysteresisRatio) {
    autoSwitchCooldown = CFG.switching.minAutoIntervalSec;
    setActivePlayer(best.player, true);
  }
}

function manualSwitchPlayer() {
  if(Training.active())return;
  const eligible = getEligibleHumanSkaters();
  if (eligible.length <= 1) return;
  const others = eligible.filter(p => p !== selected);
  const [joyDx, joyDy] = control();

  let chosen = null;
  if (len(joyDx, joyDy) > 0.25) {
    // Directional joystick input biases manual switching toward intended teammate
    let bestAlign = -Infinity;
    for (const p of others) {
      const dx = p.x - selected.x, dy = p.y - selected.y, d = len(dx, dy) || 1;
      const align = (dx / d) * joyDx + (dy / d) * joyDy;
      if (align > bestAlign) { bestAlign = align; chosen = p; }
    }
  } else {
    const [tx, ty] = getSwitchTargetPoint();
    others.sort((a, b) => scoreInterceptionCandidate(a, tx, ty) - scoreInterceptionCandidate(b, tx, ty));
    chosen = others[manualCycleIdx % others.length];
    manualCycleIdx++;
  }

  if (chosen) {
    manualSwitchLockTimer = CFG.switching.manualOverrideSec;
    setActivePlayer(chosen, true);
  }
}

function setNotice(s, sec = 1.2) {
  const el = $('#notice');
  if (!el) return;
  el.textContent = s;
  el.style.display = 'block';
  noticeTimer = sec;
}

function syncDifficultyLabels() {
  const lbl = $('#menuDiffLabel');
  if (lbl) lbl.textContent = DIFF_LABELS[difficulty] || 'Normal';
  const s1 = $('#setupDifficulty'); if (s1) s1.value = String(difficulty);
  const s2 = $('#settingsDifficulty'); if (s2) s2.value = String(difficulty);
}

const isLive=()=>state===STATES.PLAYING || state===STATES.OVERTIME;
let suspendedPhase=null, overtime=false, otClock=30, phaseLeft=0, initialized=false;
const currentClock=()=>overtime?otClock:time;

let crowdTime=0,hitAge=1,hitAt=0;
function crowdState(){
 const celebrating=state===STATES.GOAL_CELEBRATION;
 return {...LivingRink.crowd,time:crowdTime,hit:hitAge,hitX:hitAt,goal:celebrating?scoringSide:-1,
   age:celebrating?CFG.match.goalFreezeSec-phaseLeft:0};
}
const tape=[],traceTouches=[];
let traceOn=false;
if(window.keeperQA){
 const btn=document.createElement('button');
 btn.id='traceBtn';btn.hidden=true;btn.textContent='Show contacts';
 $('#skipGoal').after(btn);
 btn.onclick=()=>{traceOn=!traceOn;btn.textContent=traceOn?'Hide contacts':'Show contacts'};
}
let netHit=null;
const replayTail=.68;
// Only move the displayed disc. Scoring still happens at the goal line.
function goalView(age,hit=netHit,disc=puck){
 if(!hit||age<0)return {};
 const {side,y,power}=hit;
 const travel=.058-.028*power;
 const t=Math.max(0,age-travel);
 const rise=Math.min(1,t/.105);
 const decay=Math.max(0,t-.105);
 const depth=(19+21*power)*Math.sin(rise*Math.PI/2)*Math.exp(-4.3*decay)*
     (.68+.32*Math.cos(23*decay));
 const reach=age<travel?21*age/travel:21+.80*depth-9*Math.min(1,decay*4);
 return {impact:{side,y,depth},puck:{...disc,owner:null,trail:[],x:side?W+reach:-reach,y}};
}
let tapeTime=0, replayLength=0, scoringSide=0, awaitingDraw=false;
const matchFigures=()=>({hits:[0,0],checks:[0,0],draws:[0,0],held:[0,0]});
let figures=matchFigures();
function recordPlay(final=false){
 const interval=REND.isLowPerf?.()?.050:.032;
 if(!final && tape.length && tapeTime-tape[tape.length-1].t<interval)return;
 // A goal can land in the same physics tick as a regular sample.
 if(final && tape.length && tape[tape.length-1].t===tapeTime)tape.pop();
 const roster=players.map(p=>({...p,gk:p.gk?{...p.gk,pose:{...p.gk.pose}}:null}));
 const trailCopy=puck.trail.length?puck.trail.map(pt=>({...pt})):[];
 const disc={...puck,shotActor:roster[puck.shotActor?.id]||null,owner:roster[puck.owner?.id]||null,trail:trailCopy};
 tape.push({t:tapeTime,crowd:crowdState(),players:roster,puck:disc,official:official()});
 while(tape.length>1 && tapeTime-tape[0].t>3)tape.shift();
}
// Complete a late effort after the puck passes the keeper, then settle into the slump.
function keeperFollowThrough(p,age,hit=netHit){
 if(!p.gk || !hit || p.team!==hit.side || age<0)return p;
 const ease=x=>{x=clamp(x,0,1);return x*x*(3-2*x)};
 const rise=ease(age/.14),settle=1-ease((age-.20)/.40);
 const start=hit.reach,side=clamp((hit.y-p.y)/38,-1,1);
 const reach=(start+(side-start)*rise)*settle;
 const brace=(hit.brace+(1-hit.brace)*rise)*settle;
 return {...p,gk:{...p.gk,reach,brace,lookBack:side*ease((age-.16)/.18)*(1-ease((age-.48)/.4))}};
}
function playback(){
 const span=tapeTime-tape[0].t, slow=Math.min(.75,span);
 const elapsed=replayLength-phaseLeft;
 const at=tape[0].t+Math.min(span,elapsed<=span-slow?elapsed:span-slow+(elapsed-span+slow)*.5);
 return sampleReplay(tape,at,(replayTail-phaseLeft)*.5,netHit,traceTouches);
}

// Both replay modes use simulation time. All interpolated objects belong to the view.
function sampleReplay(frames,at,tail,hit,touches){
 let lo=0,hi=frames.length-1;
 while(lo<hi){
   const m=(lo+hi+1)>>1;
   if(frames[m].t<=at)lo=m;else hi=m-1;
 }
 const a=frames[lo],b=frames[lo+1]||a;
 const u=clamp((at-a.t)/(b.t-a.t||1),0,1);
 const lerp=(x,y)=>x+(y-x)*u;
 function mix(p,q,keys){
   if(!p||!q)return p;
   const r={...p};
   for(const k of keys)if(Number.isFinite(p[k])&&Number.isFinite(q[k]))r[k]=lerp(p[k],q[k]);
   return r;
 }
 const roster=a.players.map((p,j)=>{
   const q=b.players[j],r=mix(p,q,['x','y','vx','vy','drive','phase','chargeRatio','releaseLoad','tumbleSpin']);
   const turn=q.angle-p.angle;
   if(Number.isFinite(turn))r.angle=p.angle+Math.atan2(Math.sin(turn),Math.cos(turn))*u;
   for(const k of ['reactionLeft','scrum','strikeLeft','followThroughTimer','passSwingTimer','oneTimerSwingTimer','pokeTimer','lungeTimer','statusTimer']){
     if(p[k]>0 && q[k]>=0 && q[k]<p[k])r[k]=lerp(p[k],q[k]);
   }
   if(!p.gk)return r;
   r.gk=mix(p.gk,q.gk,['reach','brace','stateTimer','lookBack']);
   r.gk.pose=mix(p.gk.pose,q.gk.pose,Object.keys(p.gk.pose).filter(k=>k!=='visualSide'&&k!=='diveDir'));
   return keeperFollowThrough(r,tail,hit);
 });
 const disc=mix(a.puck,b.puck,['x','y','vx','vy']);
 for(const k of ['owner','passTarget','lastShooter','lastPasser','shotActor'])disc[k]=roster[a.puck[k]?.id]||null;
 if(disc.trail?.length && !disc.owner)disc.trail=disc.trail.concat({x:disc.x,y:disc.y,speed:len(disc.vx,disc.vy),tier:disc.visualTier});
 let diagnostics=null;
 if(traceOn && hit){
   const idx=roster.findIndex(p=>p.role==='goalie'&&p.team===hit.side);
   const left=GOALIE.getEquipmentRegions(a.players[idx]),right=GOALIE.getEquipmentRegions(b.players[idx]);
   diagnostics={regions:left.map((r,k)=>GOALIE.between(r,right[k],u)),
     path:frames.filter(f=>f.t<=at&&f.t>at-.8).map(f=>f.puck).concat(disc),
     touches:touches.filter(f=>f.t<=at+.001 && f.t>at-.8 && f.team===hit.side)};
 }
 const crowd=mix(a.crowd,b.crowd,['time','age','hit','eventAge','heat']);
 if(crowd){crowd.time+=Math.max(0,tail);crowd.eventAge+=Math.max(0,tail)}
 return {diagnostics,players:roster,puck:disc,selected:null,official:mix(a.official,b.official,['x','y','duck','fade']),
   crowd,particles:[],marks,replay:true,...goalView(tail,hit,disc)};
}
window.sampleGoalReplay=sampleReplay;
// Pose only copies of the scoring pair. The replay and the next face-off
// always start from simulation data, even if the celebration is skipped.
function celebrate(){
 const t=Math.max(0,CFG.match.goalFreezeSec-phaseLeft);
 const pair=players.filter(p=>p.team===scoringSide&&p.role==='skater');
 const lead=pair.includes(puck.touches[scoringSide])?puck.touches[scoringSide]:pair[0];
 const ease=x=>{x=clamp(x,0,1);return x*x*(3-2*x)};
 const mate=pair.find(p=>p!==lead);
 const dx=mate.x-lead.x,dy=mate.y-lead.y;
 const distance=len(dx,dy);
 const ux=distance>1?dx/distance:(scoringSide?1:-1),uy=distance>1?dy/distance:0;
 const roster=players.map(p=>{
  if(!pair.includes(p))return keeperFollowThrough(p,t);
  const star=p===lead;
  const age=Math.max(0,t-(star?0:.21));
  const style=star?Number(p.person?.no||p.id)%3:3;
  const lift=ease(age/.34);
  const pump=style===1?Math.sin(Math.PI*clamp((age-.32)/.46,0,1))**2:0;
  const jump=style===0?clamp((age-.16)/.49,0,1):0;
  const hop=4*jump*(1-jump)*13;
  const crouch=style===0?Math.sin(Math.PI*clamp(age/.16,0,1))**2+
    .65*Math.sin(Math.PI*clamp((age-.65)/.19,0,1))**2:0;
  // Approach along the line joining both players, then ease into a stop.
  const run=Math.min(184,Math.max(0,distance-38));
  const duration=.42+.73*run/184;
  const travel=star?7*ease(t/.58):run*ease(t/duration);
  const skating=star?0:Math.min(1,run/95)*Math.sin(Math.PI*clamp(t/duration,0,1));
  const turn=Math.atan2(star?uy:-uy,star?ux:-ux);
  const angle=p.angle+Math.atan2(Math.sin(turn-p.angle),Math.cos(turn-p.angle))*ease(t/.56);
  return {...p,status:'normal',celebrating:true,style,lift,pump,hop,crouch,angle,
    chargeMode:null,chargeRatio:0,oneTimerSwingTimer:0,passSwingTimer:0,followThroughTimer:0,
    pokeTimer:0,lungeTimer:0,sprinting:false,phase:p.phase+Math.abs(travel)*.07,
    drive:1,vx:-ux*skating*160,vy:-uy*skating*160,x:clamp(p.x-ux*travel,20,W-20),y:clamp(p.y-uy*travel,20,H-20)};
 });
 return {players:roster,selected:null,...goalView(t)};
}
function skipGoal(){
 if(state===STATES.GOAL_CELEBRATION||state===STATES.GOAL_REPLAY)
  setState(overtime?STATES.MATCH_COMPLETE:STATES.RESTART_FACE_OFF);
}
$('#skipGoal').addEventListener('click',skipGoal);
$('#game').addEventListener('click',skipGoal);
const sequences={
 ARENA_INTRO:[0,()=>setState(STATES.TEAM_INTRO)],
 TEAM_INTRO:[0,()=>setState(STATES.OPENING_FACE_OFF)],
 OPENING_FACE_OFF:[1.5,()=>setState(STATES.PLAYING)],
 GOAL_CELEBRATION:[CFG.match.goalFreezeSec,()=>setState(STATES.GOAL_REPLAY)],
 GOAL_REPLAY:[1,()=>setState(overtime?STATES.MATCH_COMPLETE:STATES.RESTART_FACE_OFF)],
 RESTART_FACE_OFF:[.8,()=>setState(overtime?STATES.OVERTIME:STATES.PLAYING)],
 REGULATION_END:[0,()=>setState(score[0]===score[1]?STATES.OVERTIME_INTRO:STATES.MATCH_COMPLETE)],
 OVERTIME_INTRO:[1.4,()=>setState(STATES.RESTART_FACE_OFF)],
 MATCH_COMPLETE:[0,()=>setState(STATES.VICTORY_CELEBRATION)],
 VICTORY_CELEBRATION:[0,finishMatch]
};
const inMatch=()=>isLive()||!!sequences[state];
function leavePhase(next){
 if(inMatch() && !isLive()) $('#notice').style.display='none';
 if(isLive() || next===STATES.MAIN_MENU) clearAllInputs(next===STATES.GOAL_CELEBRATION || next===STATES.REGULATION_END);
}

let drawTap=null, exitAge=2, drawDuration=0;
function facingOff(){return state===STATES.OPENING_FACE_OFF||state===STATES.RESTART_FACE_OFF}
function tapDraw(){
 if(!facingOff())return false;
 if(drawTap===null)drawTap=phaseLeft-.22;
 return true;
}
function drawCue(){
 const ready=phaseLeft<=.33;
 $('#secondarySub').textContent=drawTap!==null?'SET':ready?'NOW':'DRAW';
 $('#actionSecondary').classList.toggle('drawReady',ready&&drawTap===null);
 setNotice(drawTap!==null?'SET':ready?'TAP PASS!':'PASS ON DROP',.1);
}
function settleDraw(){
 exitAge=0;
 $('#actionSecondary').classList.remove('drawReady');
 if(Training.active()){Training.draw(drawTap);return}
 if(drawTap===null)return;
 const perfect=Math.abs(drawTap)<=.07, good=Math.abs(drawTap)<=.145;
 const mate=players[good?1:4], [dx,dy]=control();
 const angle=Math.atan2(mate.y-puck.y,mate.x-puck.x)+(good?-.32*dy-.12*dx:0);
 const speed=perfect?410:good?235:drawTap>0?95:180;
 puck.vx=Math.cos(angle)*speed;puck.vy=Math.sin(angle)*speed;
 puck.lock=perfect?.25:good?.13:.08;
 window.SlapshotV43?.onFaceoff?.(perfect||good);
 setNotice(perfect?'PERFECT DRAW!':good?'GOOD DRAW':drawTap>0?'TOO EARLY':'TOO LATE',.65);
}
function official(){
 const x=W/2,y=H/2-31;
 if(facingOff()){
  const approach=Math.max(0,1-(drawDuration-phaseLeft)/(drawDuration*.48));
  const fall=clamp((.46-phaseLeft)/.24,0,1);
  return {x:x-60*approach,y:y-100*approach,reach:clamp((phaseLeft-.46)/.19,0,1),drop:(34-10*approach)*(1-fall*fall),lift:1-approach,duck:fall};
 }
 if(state===STATES.GOAL_CELEBRATION)return {x,y:22,signal:true};
 if(isLive()){
  const t=Math.min(1,exitAge/.85);
  return {x:x-75*t+Math.sin(exitAge*2)*12*t,y:y+(16-y)*t,duck:1-t,fade:1-.55*t};
 }
}
function enterPhase(resuming){
 last=0;
 if(resuming)return;
 if(state===STATES.OVERTIME_INTRO){overtime=true;otClock=30;updateHud()}
 if(state===STATES.RESTART_FACE_OFF){resetPositions(false);freeze=0}
 if(isLive()){setNotice(overtime?'SUDDEN DEATH':'PLAY!',.45);updateHud()}
 const seq=sequences[state];
 if(seq){
  phaseLeft=state===STATES.GOAL_REPLAY?replayLength:seq[0];
  if(facingOff()){
   traceTouches.length=0;tape.length=0;tapeTime=0;hitAge=1;awaitingDraw=true;
   drawDuration=phaseLeft=overtime?1.5:phaseLeft;
   players[0].x=W/2-34;players[3].x=W/2+34;
   drawTap=null;drawCue();
  }
  if(!phaseLeft)seq[1]();
 }
}
function present(dt){
 const seq=sequences[state];
 if(!seq)return;
 if(state===STATES.GOAL_CELEBRATION){
   if(GOALIE)GOALIE.updateGoalFreezeAnimations(players,dt);
   setNotice((scoreNotice)+(overtime?' · OT WINNER':''),.1);
 }else if(state===STATES.GOAL_REPLAY)setNotice(phaseLeft<1.7?'REPLAY · ½ SPEED':'REPLAY',.1);
 else if(state===STATES.OVERTIME_INTRO)setNotice('OVERTIME · NEXT GOAL WINS',.1);
 else drawCue();
 if(state===STATES.OPENING_FACE_OFF&&phaseLeft<=.45)$('#matchRibbon').hidden=true;
 if(facingOff()&&phaseLeft>.22&&phaseLeft-dt<=.22)AUDIO.cue("drop");
 phaseLeft=Math.max(0,phaseLeft-dt);
 if(!phaseLeft){noticeTimer=0;$('#notice').style.display='none';const draw=facingOff();seq[1]();if(draw)settleDraw()}
}
let scoreNotice='';
function setState(nextState,resuming=false){
 if(!Object.values(STATES).includes(nextState))throw Error('Unknown match phase '+nextState);
 if(initialized && state===nextState)return;
 initialized=true;
 if([STATES.SETTINGS,STATES.HOW_TO_PLAY,STATES.EXIT_CONFIRMATION,STATES.MATCH_SETUP].includes(nextState))prevState=state;
 leavePhase(nextState);
 state=nextState;
 $('#matchRibbon').hidden=state!==STATES.OPENING_FACE_OFF||Training.active()||(resuming&&phaseLeft<=.45);
 if(window.keeperQA)$('#traceBtn').hidden=state!==STATES.GOAL_REPLAY;
 $('#skipGoal').hidden=state!==STATES.GOAL_REPLAY&&state!==STATES.GOAL_CELEBRATION;
 document.body.classList.toggle('goalScene',!$('#skipGoal').hidden);
  const b = document.body;
  const clsMap = {
    [STATES.MAIN_MENU]: 'state-main-menu',
    [STATES.LOCKER]: 'state-locker',
    [STATES.SEASON]: 'state-season',
    [STATES.CUP]: 'state-cup',
    [STATES.MATCH_SETUP]: 'state-match-setup',
    [STATES.ARENA_INTRO]: 'state-playing',
    [STATES.TEAM_INTRO]: 'state-playing',
    [STATES.OPENING_FACE_OFF]: 'state-playing',
    [STATES.PLAYING]: 'state-playing',
    [STATES.GOAL_CELEBRATION]: 'state-playing',
    [STATES.GOAL_REPLAY]: 'state-playing',
    [STATES.RESTART_FACE_OFF]: 'state-playing',
    [STATES.REGULATION_END]: 'state-playing',
    [STATES.OVERTIME_INTRO]: 'state-playing',
    [STATES.OVERTIME]: 'state-playing',
    [STATES.SHOOTOUT_INTRO]: 'state-playing',
    [STATES.SHOOTOUT_ATTEMPT]: 'state-playing',
    [STATES.SHOOTOUT_RESULT]: 'state-playing',
    [STATES.MATCH_COMPLETE]: 'state-match-finished',
    [STATES.VICTORY_CELEBRATION]: 'state-match-finished',
    [STATES.MATCH_RESULTS]: 'state-match-finished',
    [STATES.PAUSED]: 'state-paused',
    [STATES.SETTINGS]: 'state-settings',
    [STATES.HOW_TO_PLAY]: 'state-how-to-play',
    [STATES.EXIT_CONFIRMATION]: 'state-exit-confirmation',
  };
  Object.values(clsMap).forEach(c => b.classList.remove(c));
  AUDIO.scene(inMatch()?'play':(state===STATES.PAUSED||([STATES.SETTINGS,STATES.HOW_TO_PLAY,STATES.EXIT_CONFIRMATION].includes(state)&&prevState===STATES.PAUSED))?'pause':'menu');
  b.classList.add(clsMap[state] || 'state-main-menu');

  const show = (id, vis) => { const el = $(id); if (el) el.classList.toggle('hidden', !vis); };
  const isFinishedView = state === STATES.MATCH_COMPLETE || state === STATES.VICTORY_CELEBRATION || state === STATES.MATCH_RESULTS;
  show('#lockerOverlay',state===STATES.LOCKER);
  show('#seasonOverlay',state===STATES.SEASON);
  show('#cupOverlay',state===STATES.CUP);
  show('#mainMenuOverlay', state === STATES.MAIN_MENU);
  show('#matchSetupOverlay', state === STATES.MATCH_SETUP);
  show('#pauseOverlay', state === STATES.PAUSED);
  show('#settingsOverlay', state === STATES.SETTINGS);
  show('#howToOverlay', state === STATES.HOW_TO_PLAY);
  show('#finishedOverlay', isFinishedView);
  show('#exitOverlay', state === STATES.EXIT_CONFIRMATION);

  const pIcon = $('#pauseIcon');
  if (pIcon) pIcon.innerHTML = state === STATES.PAUSED ? PLAY_SVG : PAUSE_SVG;
  syncDifficultyLabels();
  syncContextualControls();
  enterPhase(resuming);
}

const competitive=()=>FrozenCup.playing()||Season.playing();
'use strict';
const Training=(()=>{
 const get=id=>document.getElementById(id);
 const drills=[
  ['Face-off timing','Tap Pass as the puck drops. Good and perfect draws count.','Good draws'],
  ['Breakaway','Beat the keeper. Skate in, aim up or down and release Shoot.','Goals'],
  ['One-timers','Hold Shoot while the pass travels. Strike it first time, even if saved.','Clean strikes'],
  ['Give-and-go','Tap Pass, then tap Pass again before it arrives. Collect the return.','Combinations']
 ];
 const screen=get('school'), strip=get('drillStrip'), key='pocketpuck.drills.v1';
 let run=null, best=[0,0,0,0];
 try{const saved=JSON.parse(localStorage.getItem(key));best=best.map((_,i)=>[1,2,3,4,5].includes(saved?.[i])?saved[i]:0)}catch{}
 function open(result=null){
  screen.classList.remove('hidden');
  get('schoolTitle').textContent=result?drills[result.id][0]:'Pond school';
  get('schoolNote').textContent=result?result.note:'Five attempts per drill · Practice stays separate from career stats';
  get('drills').innerHTML=drills.map(([name,tip],i)=>'<button><b>'+name+'</b><span>'+tip+'</span><strong>Best '+best[i]+' / 5</strong></button>').join('');
  get('drills').querySelectorAll('button').forEach((b,i)=>b.onclick=()=>start(i));
  get('schoolResult').hidden=!result;
  if(result){
   get('medal').textContent=result.hits===5?'GOLD':result.hits>=4?'SILVER':result.hits>=3?'BRONZE':'KEEP GOING';
   get('tryAgain').onclick=()=>start(result.id);
  }
 }
 function close(){screen.classList.add('hidden')}
 function start(id){
  close();AUDIO.unlock();run={id};startMatch();
 }
 function restart(){
  const id=run.id;run={id,hits:0,count:0,wait:0,history:[]};
  get('lineBtn').disabled=true;
  strip.hidden=false;document.body.classList.add('practice');
  attempt();
 }
 function attempt(){
  clearAllInputs();resetPositions(true);freeze=0;noticeTimer=0;hitStopTimer=0;
  run.wait=0;run.elapsed=0;run.sent=false;run.returning=false;run.fired=false;run.count++;
  time=run.id===1?6:3;
  get('drillTime').textContent=run.id===1?'6s':'';
  if(!run.id){
   setState(STATES.OPENING_FACE_OFF);
  }else{
   setState(STATES.PLAYING);awaitingDraw=false;exitAge=2;
   const p=players[0],mate=players[1],side=run.count%2?1:-1;
   players[3].x=100;players[4].x=140;
   p.x=W*(run.id===1?.55:.71);p.y=H/2+side*(run.id===1?42:74);
   mate.x=W*.61;mate.y=H/2-side*104;
   if(run.id===3){
    p.x=260;p.y=H/2+side*70;mate.x=390;mate.y=H/2-side*65;
    mate.vx=60;mate.vy=0;p.fx=mate.fx=1;p.fy=mate.fy=0;
    time=5;
   }
   puck.lock=0;transferPossession(run.id===2?mate:p,'pickup');
   setActivePlayer(p,false);
   if(run.id===2){
    executeAIPass(mate,p,245,p.x,p.y);setActivePlayer(p,false);
   }
   setNotice(run.id===3?'PASS TWICE':run.id===1?'BEAT THE KEEPER':'HOLD SHOOT NOW',run.id===1?.65:.5);
  }
  updateHud();paint();
 }
 function paint(){
  get('drillTitle').textContent=drills[run.id][0];
  get('drillDots').innerHTML=Array.from({length:5},(_,i)=>'<i class="'+(i<run.history.length?run.history[i]?'hit':'miss':i===run.count-1?'now':'')+'"></i>').join('');
  get('drillCount').textContent=run.hits+' / 5';
 }
 function judge(hit,msg){
  if(run.wait)return;
  run.history.push(hit);if(hit)run.hits++;
  run.wait=.96;paint();setNotice(msg,1);
  AUDIO.cue(hit?'success':'miss');
 }
 function draw(t){
  const gap=t===null?Infinity:Math.abs(t);
  judge(gap<=.145,t===null?'NO TAP':gap<=.07?'PERFECT!':gap<=.145?'GOOD DRAW':t>0?'TOO EARLY':'TOO LATE');
 }
 function step(dt){
  if(run.wait){
   run.wait=Math.max(0,run.wait-dt);
   if(!run.wait){
    if(run.count<5)attempt();
    else{
     const {id,hits}=run;
     let note=drills[id][2]+' · '+hits+' / 5'+(hits>best[id]?' · New best!':'');
     best[id]=Math.max(hits,best[id]);
     try{localStorage.setItem(key,JSON.stringify(best))}catch{note+=' · Session only'}
     window.SlapshotV4?.onDrillComplete?.(id,hits,run.history);
     returnToMainMenu();open({id,hits,note});
    }
   }
   return true;
  }
  run.elapsed+=dt;
  if(run.id===3){
   if(puck.lastPasser===players[0])run.sent=true;
   if(puck.lastPasser===players[1])run.returning=true;
   if(run.returning&&puck.owner===players[0])judge(true,'GIVE-AND-GO!');
   else if(run.sent&&puck.owner===players[1])judge(false,'TAP PASS SOONER');
   else if(time<=dt||puck.owner?.team===1)judge(false,'TRY AGAIN');
   return !!run.wait;
  }
  if(run.id===1&&Math.ceil(time-dt)!==Math.ceil(time))get('drillTime').textContent=Math.ceil(time-dt)+'s';
  if(run.id===2&&run.fired&&run.elapsed-run.fired>.32)judge(true,'ONE-TIMER!');
  else if(run.id===2&&!run.fired&&puck.owner)judge(false,'SHOOT BEFORE CONTACT');
  else if(run.id===1&&puck.owner?.team===1)judge(false,'SAVED!');
  else if(time<=dt)judge(!!run.fired,run.fired?'ONE-TIMER!':'TIME UP');
  return !!run.wait;
 }
 function exit(){run=null;strip.hidden=true;get('lineBtn').disabled=false;document.body.classList.remove('practice')}
 get('schoolBtn').onclick=()=>open();get('schoolBack').onclick=close;
 return {reactionAge:()=>run?.wait && netHit ? .96-run.wait : -1,passing:()=>run?.id===3,active:()=>!!run,waiting:()=>!!run?.wait,visible:()=>!screen.classList.contains('hidden'),exit,close,step,restart,draw,
  strike(){if(run?.id===2)run.fired=run.elapsed||.001},
  goal(team){const ok=team===0&&(run.id===1||!!run.fired);judge(ok,ok?'GOAL!':'FIRST TOUCH ONLY')}};
})();

// Presentation is driven by the match clock. No timers can outlive a fixture.
let fixtureLabel='',goalLog=[];
const reducedMotion=window.matchMedia?.('(prefers-reduced-motion: reduce)');
function clubTile(i){
 const club=League.club(i);
 return '<div class="tileClub" style="--shirt:'+League.kit(i)[0]+'">'+League.badge(club)+'<strong>'+club.name+'</strong></div>';
}
function prepareRibbon(){
 goalLog=[];
 fixtureLabel=Season.playing()?'Frozen League · '+Season.roundLabel():
   FrozenCup.playing()?'Frozen Cup · '+FrozenCup.roundLabel():'Quick match';
 const ribbon=$('#matchRibbon');
 ribbon.innerHTML='<div>'+fixtureLabel+' · '+League.places[League.venue()]+'</div><section>'+
   clubTile(0)+'<b>VS</b>'+clubTile(1)+'</section>';
}
function reportPage(page){
 for(const btn of document.querySelectorAll('#reportTabs button'))
   btn.setAttribute('aria-pressed',String(btn.dataset.report===page));
 for(const [id,tab] of Object.entries({honoursPane:'honours',matchSummary:'stats',
    goalieStatsBox:'stats',passStatsBox:'stats',skaterReport:'squad',goalHistory:'goals'})){
   $('#'+id).hidden=tab!==page;
 }
 $('#reportBody').scrollTop=0;
}
for(const btn of document.querySelectorAll('#reportTabs button'))btn.onclick=()=>reportPage(btn.dataset.report);
function renderResult(){
 const title=competitive()&&!$('#cupAward').hidden;
 $('#resultStage').textContent=fixtureLabel+' · '+(overtime?'OT':'Final');
 $('#finishVenue').textContent=League.places[League.venue()];
 $('#resultBoard').innerHTML=clubTile(0)+'<b>'+score[0]+'<i>:</i>'+score[1]+'</b>'+clubTile(1);
 $('#viewBracket').hidden=!competitive();
 $('#finishPlayAgainBtn').hidden=competitive();
 $('#goalHistory').innerHTML=goalLog.map(g=>'<div class="goalLine">'+League.badge(League.club(g.team))+
   '<span><strong>'+g.name+'</strong><small>'+g.note+'</small></span><b>'+g.score+'</b><time title="Time remaining">'+g.clock+'</time></div>').join('')||
   '<p>No goals scored</p>';
 $('[data-report="honours"]').hidden=!title;
 if(title){
   const club=League.club(0);
   $('#honoursPane').style.setProperty('--ribbon',club.kits[0][0]);
   $('#titleBanner').textContent=Season.playing()?'Frozen League champions':'Frozen Cup champions';
   $('#championClub').textContent=club.town+' '+club.name;
 }
 reportPage(title?'honours':'stats');
 window.SlapshotV4?.onResultsOpen?.();
}
function isUntimedOT() {
  return competitive() || (!Training.active() && !!window.SlapshotV44?.getActiveMutators?.()?.goldenGoal);
}
function applyMatchTactics() {
  if (!AI?.setTeamTactics || Training.active()) return;
  for (const t of [0, 1]) {
    const clubStyle = League.club(t)?.style || 'Balanced';
    const prof = window.SlapshotV44?.getClubTactics?.(clubStyle, t) || CFG.tactics?.clubs?.[clubStyle] || CFG.tactics?.neutral;
    if (prof) AI.setTeamTactics(t, prof);
  }
}
function startMatch() {
  Squad.begin();
  if(!competitive())League.remember();
  if (competitive() || Training.active()) window.SlapshotV44?.clearMutators?.();
  const muts = Training.active() ? null : window.SlapshotV44?.getActiveMutators?.();
  leaveConfirmAt = 0;
  $('#viewBracket').textContent='View bracket';
  $('#settingsDifficulty').disabled=competitive();
  $('#pauseMainMenuBtn').classList.remove('v44-confirm-leave');
  $('#pauseMainMenuBtn').textContent=competitive()?'Leave fixture':'Main Menu';
  $('#cupReport').hidden=true;$('#cupAward').hidden=true;
  crowdTime=0;
  figures=matchFigures();
  overtime=!!window._v42StartOT; otClock=window._v42StartOT?60:30;
  window._v42StartOT=false;
  phaseLeft=0; suspendedPhase=null; hitStopTimer=0; noticeTimer=0; $("#notice").style.display="none";
  score = [0, 0];
  time = muts?.shortClock ? 90 : CFG.match.durationSec;
  freeze = 0;
  if (GOALIE) goalieStats = GOALIE.createMatchStats();
  if (PASSING) passStats = PASSING.createMatchStats();
  clearAllInputs();
  resetPositions(true);
  applyMatchTactics();
  if(Training.active()){Training.restart();return}
  prepareRibbon();
  LivingRink.reset(window.SlapshotV4?.getMatchStakes());
  window.SlapshotV4?.onMatchStart?.();
  window.SlapshotV42?.onMatchStart?.(overtime);
  window.SlapshotV43?.onMatchStart?.(overtime);
  window.SlapshotV44?.onMatchStart?.();
  setState(overtime?STATES.OVERTIME_INTRO:STATES.ARENA_INTRO);
  updateHud();
}

let otherLevel=1;
function returnToMainMenu() {
  Training.exit();
  if(competitive()){
    difficulty=otherLevel;FrozenCup.leave();Season.leave();
    $('#settingsDifficulty').disabled=false;
  }
  overtime=false; otClock=30; phaseLeft=0; suspendedPhase=null; hitStopTimer=0; noticeTimer=0; $("#notice").style.display="none";
  score = [0, 0];
  time = CFG.match.durationSec;
  freeze = 0;
  noticeTimer = 0;
  if (GOALIE) goalieStats = GOALIE.createMatchStats();
  if (PASSING) passStats = PASSING.createMatchStats();
  const n = $('#notice'); if (n) n.style.display = 'none';
  clearAllInputs();
  resetPositions(true);
  setState(STATES.MAIN_MENU);
  updateHud();
}

function pauseMatch(){
 if(!inMatch())return;
 leaveConfirmAt = 0;
 const pm = $('#pauseMainMenuBtn');
 if (pm) { pm.classList.remove('v44-confirm-leave'); pm.textContent = competitive() ? 'Leave fixture' : 'Main Menu'; }
 suspendedPhase=state;clearAllInputs();setState(STATES.PAUSED);
}
function resumeMatch(){
 if(state!==STATES.PAUSED||!suspendedPhase)return;
 let restore=suspendedPhase;suspendedPhase=null;setState(restore,true);
}
function openSubMenu(target){
 if(inMatch())pauseMatch();
 setState(target);
}
function closeSubMenu(){setState(prevState||STATES.MAIN_MENU)}
function exitGame() {
  try {
    if (window.PocketPuckHost && typeof window.PocketPuckHost.exitApp === 'function') {
      window.PocketPuckHost.exitApp();
      return;
    }
  } catch (_) {}
  returnToMainMenu();
}

function handleAndroidBack() {
  const restoreBox=document.getElementById('restoreBox');
  if(restoreBox?.open){restoreBox.close();return}
  if(draft){closePad();return}
  if(!$("#welcome").classList.contains("hidden")){dismissGuide();return}
  const sniperModal = document.getElementById('v43SniperModal');
  if (sniperModal && !sniperModal.classList.contains('hidden')) { document.getElementById('v43SnBack')?.click(); return; }
  for (const id of ['v44MutatorModal', 'v44RecordsModal', 'v43GauntletModal', 'v42AllStarModal', 'v4ClassicModal', 'v4ShootoutModal', 'v42MoreModesModal']) {
    const m = document.getElementById(id);
    if (m && !m.classList.contains('hidden')) { m.classList.add('hidden'); return; }
  }
  if (window.SlapshotV4?.isHighlightPlaying?.()) { window.SlapshotV4.stopHighlightPlayback?.(); return; }
  if(Training.visible()){Training.close();return}
  if(Squad.active()){Squad.close();return}
  if(state===STATES.LOCKER){setState(STATES.MAIN_MENU);return}
  if(state===STATES.SEASON){Season.back();return}
  if(state===STATES.CUP){FrozenCup.back();return}
  if (inMatch()) pauseMatch();
  else if (state === STATES.PAUSED) resumeMatch();
  else if (state === STATES.SETTINGS || state === STATES.HOW_TO_PLAY || state === STATES.MATCH_SETUP || state === STATES.EXIT_CONFIRMATION) closeSubMenu();
  else if (state === STATES.MATCH_RESULTS) returnToMainMenu();
  else if (state === STATES.MAIN_MENU) openSubMenu(STATES.EXIT_CONFIRMATION);
}

function handleAppPause() {
  clearAllInputs();
  if (inMatch()) pauseMatch();
}

function spendStamina(p, amount) {
  if (p.role !== 'skater' || amount <= 0) return;
  if (!Training.active() && !competitive() && window.SlapshotV44?.getActiveMutators?.()?.turboShift) amount *= 0.72;
  p.stamina = Math.max(0, p.stamina - amount);
  p.staminaDelay = Math.max(p.staminaDelay, CFG.stamina.recoveryDelaySec);
  if (p.stamina <= 0) { p.sprintLocked = true; p.sprinting = false; }
  if (p === selected) { staminaBarAlpha = 1; staminaFullClock = 0; }
}

function getShotLevelFromRatio(ratio) {
  if (ratio >= CFG.charge.shotPowerMaxRatio) return 3;     // 85–100%: Full slap shot
  if (ratio >= CFG.charge.shotStandardMaxRatio) return 2;  // 50–85%: Power shot
  if (ratio >= CFG.charge.shotWristMaxRatio) return 1;     // 20–50%: Standard shot
  return 0;                                                // 0–20%: Wrist shot
}

function computeShotSpeed(ratio) {
  const r = clamp(ratio, 0, 1);
  const maxSpeed = CFG.shot.standardSpeed * CFG.shot.powerMaxMultiplier; // ~1100 px/s (220% standard)
  // Nonlinear curve: final portion delivers a dramatic slap-shot power boost
  const curved = Math.pow(r, 1.85);
  return CFG.shot.wristSpeed + (maxSpeed - CFG.shot.wristSpeed) * curved;
}

function getTierFromDuration(dur) {
  if (dur >= CFG.charge.fullThresholdSec) return 2;
  if (dur >= CFG.charge.mediumThresholdSec) return 1;
  return 0;
}

function getPossessionContext() {
  if (!puck) return 'LOOSE_PUCK';
  if (puck.owner) {
    if (puck.owner.role === 'goalie' && isHumanTeamPlayer(puck.owner)) return 'GOALKEEPER_CONTROLLED';
    if (isHumanControlledSkater(puck.owner)) return 'HUMAN_CARRYING';
    if (puck.owner.teamId === OPPONENT_TEAM_ID) return 'OPPOSITION_CARRYING';
    return 'LOOSE_PUCK';
  }
  if (puck.state === PUCK_STATES.PASS_IN_TRANSIT && puck.passTarget && isEligibleHumanControlPlayer(puck.passTarget)) {
    return 'HUMAN_RECEIVING_PASS';
  }
  return 'LOOSE_PUCK';
}

function clearOneTimerBuffer() {
  oneTimerBuffer.active = false;
  oneTimerBuffer.timer = 0;
  oneTimerBuffer.charging = false;
  oneTimerBuffer.chargeTime = 0;
  oneTimerBuffer.pointerId = null;
  oneTimerBuffer.source = null;
  oneTimerBuffer.targetPlayer = null;
  oneTimerBuffer.queuedTap = false;
  if (selected && !charge.active) {
    selected.chargeMode = null;
    selected.chargeRatio = 0;
  }
}

function updatePassChargeUI() {
  const ring = $('#passRing'), arc = $('#passArc');
  if (!ring || !arc) return;
  if (!passCharge.active || passCharge.cancelled) {
    ring.classList.remove('active', 'tier-driven', 'tier-max');
    arc.setAttribute('stroke-dashoffset', String(PASS_RING_CIRCUMFERENCE));
    return;
  }
  const maxDur = (CFG.passing && CFG.passing.chargeMaxDurationSec) || 0.50;
  const tapThresh = (CFG.passing && CFG.passing.quickTapThresholdSec) || 0.145;
  const ratio = passCharge.time <= tapThresh
    ? clamp(passCharge.time / Math.max(0.01, maxDur), 0, 1)
    : clamp(passCharge.time / maxDur, 0, 1);
  ring.classList.add('active');
  ring.classList.toggle('tier-driven', ratio >= 0.35 && ratio < 0.85);
  ring.classList.toggle('tier-max', ratio >= 0.85);
  arc.setAttribute('stroke-dashoffset', (PASS_RING_CIRCUMFERENCE * (1 - ratio)).toFixed(2));
}

function clearPassCharge(keepCancelled = false) {
  const wasActive = passCharge.active;
  passCharge.active = false;
  passCharge.time = 0;
  passCharge.previewPlan = null;
  if (keepCancelled && wasActive) passCharge.cancelled = true;
  else if (!keepCancelled) {
    passCharge.cancelled = false;
    passCharge.pointerId = null;
    passCharge.source = null;
  }
  updatePassChargeUI();
}

function updateChargeUI() {
  const ring = $('#chargeRing'), arc = $('#chargeArc'), primaryBtn = $('#actionPrimary');
  if (!ring || !arc || !primaryBtn) return;
  const activeOTCharge = oneTimerBuffer.active && oneTimerBuffer.charging;
  const showRing = (charge.active && !charge.cancelled) || activeOTCharge;
  primaryBtn.classList.toggle('is-preparing', !!(charge.active && !charge.cancelled && charge.isPreparing));
  if (!showRing) {
    ring.classList.remove('active', 'tier-white', 'tier-yellow', 'tier-orange', 'tier-red');
    primaryBtn.classList.remove('is-charging');
    arc.setAttribute('stroke-dashoffset', String(PRIMARY_CIRCUMFERENCE));
    return;
  }
  const tVal = activeOTCharge ? oneTimerBuffer.chargeTime : charge.time;
  const ratio = clamp(tVal / CFG.charge.maxDurationSec, 0, 1);
  ring.classList.add('active');
  ring.classList.toggle('tier-white', ratio < 0.40);
  ring.classList.toggle('tier-yellow', ratio >= 0.40 && ratio < 0.70);
  ring.classList.toggle('tier-orange', ratio >= 0.70 && ratio < 0.90);
  ring.classList.toggle('tier-red', ratio >= 0.90);
  primaryBtn.classList.add('is-charging');
  arc.setAttribute('stroke-dashoffset', (PRIMARY_CIRCUMFERENCE * (1 - ratio)).toFixed(2));
}

function cancelCharge(keepCancelledFlag = false) {
  const wasActive = charge.active;
  charge.active = false; charge.mode = null; charge.time = 0; charge.maxChargeNotified = false; charge.isPreparing = false;
  if (keepCancelledFlag && wasActive) charge.cancelled = true;
  else if (!keepCancelledFlag) { charge.cancelled = false; charge.source = null; charge.pointerId = null; charge.consumedOnContact = false; }
  if (selected && !oneTimerBuffer.charging) { selected.chargeRatio = 0; selected.chargeMode = null; }
  updateChargeUI();
}

function syncContextualControls() {
  if (!selected) return;
  const ctx = getPossessionContext();
  const hasPossession = ctx === 'HUMAN_CARRYING';
  const receivingPass = ctx === 'HUMAN_RECEIVING_PASS';
  const humanGoalieHolds = ctx === 'GOALKEEPER_CONTROLLED';
  const showShootMode = hasPossession || receivingPass;
  const desiredMode = hasPossession
    ? 'shoot'
    : (receivingPass ? (oneTimerBuffer.active ? 'onetimer_queued' : 'onetimer') : (humanGoalieHolds ? 'gk_pass' : 'check'));

  const chargeMatches = (hasPossession && charge.mode === 'shoot') || (!showShootMode && charge.mode === 'check');
  if (charge.active && !chargeMatches) cancelCharge(true);
  if (!hasPossession && passCharge.active) clearPassCharge(true);

  const pBtn = $('#actionPrimary'), sBtn = $('#actionSecondary'), spBtn = $('#actionSprint');
  if (!pBtn || !sBtn) return;

  sBtn.classList.toggle('drawReady',facingOff()&&phaseLeft<=.33&&drawTap===null);
  if(facingOff()){
    lastPrimaryMode=null;
    sBtn.classList.remove('mode-switch');sBtn.classList.add('mode-pass');
    $('#secondaryLabel').textContent='PASS';
    $('#secondaryIconPath').setAttribute('d',ICON_PASS);
    sBtn.setAttribute('aria-label','Tap on puck drop');
    return;
  }
  if (lastPrimaryMode !== desiredMode) {
    lastPrimaryMode = desiredMode;
    pBtn.classList.toggle('mode-shoot', showShootMode);
    pBtn.classList.toggle('mode-check', !showShootMode);
    pBtn.classList.toggle('is-onetimer-ready', receivingPass);
    pBtn.classList.toggle('is-queued', receivingPass && oneTimerBuffer.active);
    const showPassBtn = hasPossession || humanGoalieHolds || receivingPass;
    sBtn.classList.toggle('mode-pass', showPassBtn);
    sBtn.classList.toggle('mode-switch', !showPassBtn);
    $('#primaryLabel').textContent = showShootMode ? 'SHOOT' : 'BASH';
    $('#primarySub').textContent = receivingPass ? (oneTimerBuffer.active ? 'QUEUED!' : '1-TIMER') : 'HOLD';
    pBtn.setAttribute('aria-label', receivingPass ? 'Tap or hold to fire one-timer shot' : (hasPossession ? 'Shoot puck (hold to charge)' : 'Tap to bash, hold to charge body check'));
    $('#primaryIconPath').setAttribute('d', showShootMode ? ICON_SHOOT : ICON_CHECK);
    $('#secondaryLabel').textContent = showPassBtn ? 'PASS' : 'SWITCH';
    $('#secondarySub').textContent = receivingPass ? 'RETURN' : (hasPossession ? 'HOLD PWR' : (humanGoalieHolds ? 'GOALIE' : 'PLAYER'));
    sBtn.setAttribute('aria-label', receivingPass ? 'Queue return pass on reception' : (hasPossession ? 'Tap to pass, hold for driven pass' : (humanGoalieHolds ? 'Pass from goalkeeper' : 'Switch controlled player')));
    $('#secondaryIconPath').setAttribute('d', showPassBtn ? ICON_PASS : ICON_SWITCH);
  } else {
    pBtn.classList.toggle('is-onetimer-ready', receivingPass);
    pBtn.classList.toggle('is-queued', receivingPass && oneTimerBuffer.active);
  }

  const low = selected.stamina < CFG.stamina.lowThreshold;
  const exhausted = !!selected.sprintLocked || selected.stamina <= 0.1;
  pBtn.classList.toggle('low-stamina', low);
  pBtn.classList.toggle('no-stamina', selected.stamina < (showShootMode ? CFG.shot.staminaCostStandard : CFG.check.staminaLight));

  // Permanent dedicated Sprint button feedback (position unchanged regardless of possession)
  if (spBtn) {
    const sprintActiveVisual = !!(selected.sprinting || (sprintInput.active && !sprintInput.slidToPrimary && !exhausted && selected.status === 'normal'));
    spBtn.classList.toggle('is-sprinting', sprintActiveVisual);
    spBtn.classList.toggle('low-stamina', low && !exhausted);
    spBtn.classList.toggle('exhausted', exhausted);
    const spSub = $('#sprintSub');
    if (spSub) spSub.textContent = exhausted ? 'TIRED' : (sprintActiveVisual ? 'ON' : 'HOLD');
  }
  const spRing = $('#sprintRing'), spArc = $('#sprintArc');
  if (spRing && spArc) {
    const pct = clamp(selected.stamina / CFG.stamina.max, 0, 1);
    spArc.setAttribute('stroke-dashoffset', (SPRINT_CIRCUMFERENCE * (1 - pct)).toFixed(2));
    spRing.classList.toggle('active', !!selected.sprinting);
    spRing.classList.toggle('low', low && !exhausted);
    spRing.classList.toggle('exhausted', exhausted);
  }

  const stickEl = $('#stick');
  if (stickEl) { stickEl.classList.toggle('sprinting', !!selected.sprinting); stickEl.classList.toggle('tired', low); }
}

let hudStamp=null;
function updateHud() {
  const t = Math.ceil(currentClock());
  const untimed = isUntimedOT();
  const stamp=[score[0],score[1],t,overtime,untimed].join('/');
  if(stamp!==hudStamp){
  hudStamp=stamp;
  $('#home').textContent = score[0];
  $('#away').textContent = score[1];
  $('#clock').classList.toggle('urgent',t<=10);$('#clock').textContent = (overtime?'OT  ':'')+Math.floor(t / 60) + ':' + String(t % 60).padStart(2, '0');
  if(overtime&&untimed)$('#clock').textContent='OT · NEXT GOAL';
  }
  syncContextualControls();
}

function renderGoalieStatsSummary() {
  const rowsEl = $('#goalieStatsRows');
  if (rowsEl && goalieStats) {
    const s0 = goalieStats.teams[0], s1 = goalieStats.teams[1];
    const total=figures.held[0]+figures.held[1], home=Math.round(100*figures.held[0]/(total||1));
    const overview=[['Shots on target',s1.shotsFaced,s0.shotsFaced],['Saves',s0.totalSaves,s1.totalSaves],
      ['Possession',total?home+'%':'··',total?(100-home)+'%':'··'],['Successful checks',...figures.checks],['Face-offs won',...figures.draws]];
    $('#overview').innerHTML=overview.map(row=>'<div class="gk-stats-row">'+row.map(x=>'<span>'+x+'</span>').join('')+'</div>').join('');
    const pct = s => (s.shotsFaced > 0 ? Math.round((s.totalSaves / s.shotsFaced) * 100) + '%' : '—');
    const rows = [
      { label: 'Shots Faced', a: s0.shotsFaced, b: s1.shotsFaced, hi: false },
      { label: 'Total Saves', a: s0.totalSaves, b: s1.totalSaves, hi: true },
      { label: 'Save %', a: pct(s0), b: pct(s1), hi: true },
      { label: 'Catches / Reb / Dive', a: `${s0.catches}/${s0.reboundSaves}/${s0.divingSaves}`, b: `${s1.catches}/${s1.reboundSaves}/${s1.divingSaves}`, hi: false },
      { label: 'Distributions', a: s0.successfulDistributions, b: s1.successfulDistributions, hi: false },
      { label: 'Shutout', a: s0.goalsConceded === 0 ? 'YES' : '—', b: s1.goalsConceded === 0 ? 'YES' : '—', hi: s0.goalsConceded === 0 || s1.goalsConceded === 0 },
    ];
    rowsEl.innerHTML = rows.map(r =>
      `<div class="gk-stats-row${r.hi ? ' highlight' : ''}"><span>${r.label}</span><span>${r.a}</span><span>${r.b}</span></div>`
    ).join('');
  }
  const passRowsEl = $('#passStatsRows');
  if (passRowsEl && passStats) {
    const p0 = passStats.teams[0], p1 = passStats.teams[1];
    const pctP = s => (s.passesAttempted > 0 ? Math.round((s.passesCompleted / s.passesAttempted) * 100) + '%' : '—');
    const pRows = [
      { label: 'Passes (Comp / Att)', a: `${p0.passesCompleted}/${p0.passesAttempted}`, b: `${p1.passesCompleted}/${p1.passesAttempted}`, hi: false },
      { label: 'Pass Accuracy', a: pctP(p0), b: pctP(p1), hi: true },
      { label: 'Assists / Interceptions', a: `${p0.assists} / ${p0.interceptions}`, b: `${p1.assists} / ${p1.interceptions}`, hi: true },
      { label: 'One-Timers (G / Att)', a: `${p0.oneTimerGoals} / ${p0.oneTimersAttempted}`, b: `${p1.oneTimerGoals} / ${p1.oneTimersAttempted}`, hi: p0.oneTimerGoals > 0 || p1.oneTimerGoals > 0 },
      { label: 'Bank Passes', a: p0.bankPassesSuccessful, b: p1.bankPassesSuccessful, hi: false },
    ];
    passRowsEl.innerHTML = pRows.map(r =>
      `<div class="gk-stats-row${r.hi ? ' highlight' : ''}"><span>${r.label}</span><span>${r.a}</span><span>${r.b}</span></div>`
    ).join('');
  }
}

function finishMatch() {
  const priorUnlocks=Locker.prizes();
  clearAllInputs();
  $('#finishTitle').textContent = score[0] > score[1] ? League.club(0).name+' win!' : score[0] < score[1] ? League.club(1).name+' win!' : 'It’s a draw!';
  $('#finishScore').textContent = 'Final score: '+League.club(0).name+' ' + score[0] + ' · ' + score[1] + ' '+League.club(1).name;
  if(overtime)$('#finishScore').textContent+=' (OT)';
  Squad.finish(players,goalieStats);
  const cupWon=FrozenCup.complete(score,overtime);
  Season.complete(score,overtime,figures.hits,passStats?.teams[0]?.assists||0,cupWon);
  const leagueWon=Season.playing()&&!$('#cupAward').hidden;
  const c0Idx=League.clubs.indexOf(League.club(0));
  const c1Idx=League.clubs.indexOf(League.club(1));
  window.SlapshotV4?.onMatchFinish?.(score,overtime,c0Idx,c1Idx,!!cupWon,leagueWon);
  window.SlapshotV42?.onMatchFinish?.(score,overtime,c0Idx,c1Idx,players,goalieStats,passStats,goalLog,fixtureLabel);
  window.SlapshotV43?.onMatchFinish?.(score,overtime,c0Idx,c1Idx,players,goalieStats,passStats,goalLog,fixtureLabel);
  window.SlapshotV44?.onMatchFinish?.(score,overtime,c0Idx,c1Idx,players,goalieStats,figures);
  Locker.update(null,false,priorUnlocks);
  $('.finish-card').scrollTop=0;
  $('.scorePanel').scrollTop=0;
  $('#finishPlayAgainBtn').textContent=Season.playing()?'League hub':FrozenCup.playing()?'View bracket':'Play Again';
  renderGoalieStatsSummary();
  renderResult();
  const n = $('#notice'); if (n) n.style.display = 'none';
  setState(STATES.MATCH_RESULTS);
}

function goal(team) {
  if(!isLive())return;
  const netSide = team === 0 ? 1 : 0;
  const beaten=players.find(p=>p.role==='goalie'&&p.team===netSide)?.gk;
  netHit={side:netSide,y:puck.y,reach:beaten?.reach||0,brace:beaten?.brace||0,power:clamp(len(puck.vx,puck.vy)/1000,0,1)};
  if(Training.active()){Training.goal(team);return}

  recordPlay(true);scoringSide=team;
  const span=tapeTime-tape[0].t;
  replayLength=span<.25?0:span+Math.min(.75,span)+replayTail;
  const badge=$(team?'#away':'#home').parentElement;
  badge.classList.remove('scored');void badge.offsetWidth;badge.classList.add('scored');
  const {scorer,helper}=Squad.credit(team,puck,players);
  score[team]++;
  const remaining=Math.ceil(currentClock());
  const clock=overtime&&isUntimedOT()?'OT':(overtime?'OT ':'')+Math.floor(remaining/60)+':'+String(remaining%60).padStart(2,'0');
  goalLog.push({team,clock,score:score.join(' : '),name:scorer?.person?.name||League.club(team).name,
    note:[puck.isOneTimerShot?'One-timer':'',helper?.person?'Assist · '+helper.person.name:''].filter(Boolean).join(' · ')||League.club(team).name});
  cancelCharge(true);
  clearPassCharge(true);
  clearOneTimerBuffer();
  freeze = CFG.match.goalFreezeSec;
  if (passStats && passStats.teams[team]) {
    if (puck.isOneTimerShot && scorer) {
      passStats.teams[team].oneTimerGoals++;
    }
    if (helper) {
      passStats.teams[team].assists++;
    }
  }
  puck.assistChain = null;
  if (goalieStats) goalieStats.pendingDist[0] = goalieStats.pendingDist[1] = null;
  if (GOALIE) GOALIE.onGoalScored(team, players, goalieStats);
  const hitX = netSide === 1 ? W - 4 : 4;
  const hitSpeed = clamp(len(puck.vx, puck.vy) / 900, 0.35, 1);
  spawnSnow(hitX, puck.y, 20, 155, 50, '#ffffff');
  spawnDirectionalBurst(hitX, puck.y, netSide === 1 ? -1 : 1, 0, 12, 130, '#ffe653');
  AUDIO.playNetImpact(hitSpeed);
  const firstTimeGoal=!!puck.isOneTimerShot;
  puck.owner = null; puck.state = PUCK_STATES.DEAD_PUCK; puck.vx = 0; puck.vy = 0; puck.passTarget = null;
  puck.isOneTimerShot = false;
  puck.magnetTarget = null; puck.lastChangeReason = 'goal';
  if (puck.trail) puck.trail.length = 0;
  addShake(CFG.camera.shakeGoal, netSide === 1 ? 1 : -1, 0);
  haptic(CFG.haptics.goalMs, CFG.haptics.goalAmp);
  updateHud();
  const _lastGoal=goalLog[goalLog.length-1];
  window.SlapshotV4?.onGoal?.(team,(_lastGoal?.name||League.club(team).name)+' · '+clock,clock,_lastGoal?.name||League.club(team).name,tape.slice(),{...netHit},traceTouches.slice());
  window.SlapshotV42?.onGoal?.(team,scorer?.person,helper?.person,firstTimeGoal,overtime,remaining,score.slice());
  window.SlapshotV43?.onGoal?.(team,hitX,puck.y,League.kit(team));
  scoreNotice=League.club(team).name.toUpperCase()+' SCORE!'+(scorer?' · '+scorer.person.name:'');setState(STATES.GOAL_CELEBRATION);
}

function evalStickCurve(rawNorm, deadZone = controlPrefs.joyDeadZone, sensitivity = controlPrefs.joySensitivity) {
  const r = Math.max(0, rawNorm);
  const d = clamp(deadZone, 0, 0.20);
  if (r <= d) return 0;
  const knots = CFG.controls.joyCurveKnots;
  const fullPos = knots[knots.length - 1][0]; // 0.75
  const baseDead = knots[0][0];             // 0.04
  let val = 1.0;
  if (r < fullPos) {
    const u = d === baseDead
      ? r
      : baseDead + ((r - d) / Math.max(0.05, fullPos - d)) * (fullPos - baseDead);
    val = knots[knots.length - 1][1];
    for (let i = 0; i < knots.length - 1; i++) {
      const [x0, y0] = knots[i];
      const [x1, y1] = knots[i + 1];
      if (u <= x1) {
        const t = clamp((u - x0) / Math.max(0.0001, x1 - x0), 0, 1);
        val = y0 + (y1 - y0) * t;
        break;
      }
    }
  }
  const sens = clamp(sensitivity, 0.50, 1.50);
  if (sens !== 1.0 && val > 0 && val < 1) {
    val = Math.pow(val, 1 / sens);
  }
  return clamp(val, 0, 1);
}

const lastStickAim = { x: 0, y: 0, at: 0 };
function control() {
  const sx = joy.x + (keys.has('arrowright') || keys.has('d') ? 1 : 0) - (keys.has('arrowleft') || keys.has('a') ? 1 : 0);
  const sy = joy.y + (keys.has('arrowdown') || keys.has('s') ? 1 : 0) - (keys.has('arrowup') || keys.has('w') ? 1 : 0);
  const rawMag = len(sx, sy);
  // Dead zone already applied by evalStickCurve() (default 4%); preserve every fine tilt above dead zone
  if (rawMag < 0.005) return [0, 0];
  const mag = clamp(rawMag, 0, 1);
  const x = C * K * sx + S * sy, y = -S * K * sx + C * sy, l = len(x, y) || 1;
  return [(x / l) * mag, (y / l) * mag];
}
function passAimControl() {
  const cur = control();
  if (len(cur[0], cur[1]) > 0.14) return cur;
  if (performance.now() - lastStickAim.at <= 180) {
    const sx = lastStickAim.x, sy = lastStickAim.y;
    const rawMag = len(sx, sy);
    if (rawMag > 0.15) {
      const mag = clamp(rawMag, 0, 1);
      const x = C * K * sx + S * sy, y = -S * K * sx + C * sy, l = len(x, y) || 1;
      return [(x / l) * mag, (y / l) * mag];
    }
  }
  return cur;
}

function releasePuck(p, tx, ty, speed, passTarget = null, reason = null, isBankPass = false) {
  const inferredReason = reason || (passTarget ? 'pass' : 'shot');
  const strike=p.role==='skater'&&(inferredReason==='shot'||inferredReason==='pass');
  const contact=strike&&(puck.owner===p||puck.state===PUCK_STATES.PASS_IN_TRANSIT)&&
    len(puck.x-p.x,puck.y-p.y)<=CFG.passing.oneTimer.contactRadius+1;
  const dx=tx-(contact?puck.x:p.x),dy=ty-(contact?puck.y:p.y),l=len(dx,dy)||1;
  const nx=dx/l,ny=dy/l;
  if(inferredReason==="shot")speed*=League.mod(p.team,1)*Squad.mod(p,1);
  const isPass = inferredReason === 'pass' || !!passTarget;
  puck.owner = null;
  puck.state = isPass ? PUCK_STATES.PASS_IN_TRANSIT : (speed >= CFG.shot.saveSpeedThreshold ? PUCK_STATES.SHOT_IN_TRANSIT : PUCK_STATES.LOOSE);
  if(!contact){puck.x=p.x+nx*16;puck.y=p.y+ny*16}
  if(strike){
    p.releaseLoad=0;
    p.contactX=puck.x-p.x;p.contactY=puck.y-p.y;
    p.strikeX=nx;p.strikeY=ny;p.strikePass=isPass;
    p.strikePower=clamp(speed/950,0,1);
    p.strikeLeft=p.strikeDuration=isPass?CFG.passing.reception.passSwingDurationSec:CFG.shot.followThroughSec;
  }
  puck.vx = nx * speed; puck.vy = ny * speed;
  puck.lock = CFG.possession.loosePickupLockSec;
  puck.stealProtectTimer = 0;
  puck.brushed=null;
  puck.passTarget = passTarget;
  puck.receivePlan=null;
  if(passTarget && isEligibleHumanControlPlayer(passTarget) && (Training.passing()||passPrefs.passAssist!=='manual')){
    const [ix,iy]=control();
    puck.receivePlan={x:tx,y:ty,ix,iy,svx:passTarget.vx,svy:passTarget.vy};
  }
  if(strike)LivingRink.observe(p,isPass,H);
  puck.shotActor=strike&&!isPass?p:null;
  puck.duelTime=0;
  puck.passTeam = isPass ? p.team : -1;
  puck.lastPasser = isPass ? p : null;
  puck.passElapsedSec = 0;
  puck.passSpeedNorm = isPass
    ? clamp((speed - CFG.passing.baseSpeed) / Math.max(1, CFG.passing.maxSpeed - CFG.passing.baseSpeed), 0, 1)
    : 0;
  puck.isBankPass = isPass && !!isBankPass;
  puck.passFromBankHit = false;
  puck.lastShooter = p;
  puck.touches[p.team]=p;
  puck.shooterGraceTimer = CFG.shot.shooterGraceSec;
  puck.magnetTarget = null;
  puck.magnetTimer = 0;
  puck.magnetRadius = 0;
  puck.lastChangeReason = inferredReason;
  puck.transferredThisTick = true;
  if (puck.trail) puck.trail.length = 0;
  puck.visualTier=null;
  puck.trail.push({ x: puck.x, y: puck.y, speed });
  p.reclaimCooldown = 0.28;
  p.cool = 0.34;
  effects.possessionPulse.timer = CFG.puckVisual.pulseDurationSec;
  effects.possessionPulse.max = CFG.puckVisual.pulseDurationSec;
  effects.possessionPulse.team = -1;
  effects.possessionPulse.x = puck.x;
  effects.possessionPulse.y = puck.y;
  syncContextualControls();
  return [nx, ny];
}

function release(p, tx, ty, speed, passTarget = null, isBankPass = false) {
  return releasePuck(p, tx, ty, speed, passTarget, passTarget ? 'pass' : 'shot', isBankPass);
}

// Presentation only. Store the actual tier after stamina limits, never the requested charge.
function showStrike(p,level){
  p.shotTier=level;
  p.impactX=puck.x;p.impactY=puck.y;
  puck.visualTier=level;
  puck.trail[0].tier=level;
}
function executeShot(p, rawRatio, aimYOverride, fromCharge=false) {
  if (p && p.receptionGraceTimer > 0 && puck.owner === p) {
    p.receptionGraceTimer = 0;
    // Possession already settled. The in-flight one-timer path no longer applies.
  }
  let ratio = clamp(rawRatio, 0, 1);
  let level = getShotLevelFromRatio(ratio);

  // Gracefully cap power if stamina is insufficient for top tiers
  if (level === 3 && p.stamina < CFG.shot.staminaCostSlap) { ratio = 0.84; level = 2; }
  if (level === 2 && p.stamina < CFG.shot.staminaCostPower) { ratio = 0.49; level = 1; }
  if (level === 1 && p.stamina < CFG.shot.staminaCostStandard) { ratio = 0.19; level = 0; }

  const targetX = p.team === 0 ? W + 10 : -10;
  const keeper = players.find(q => q.team !== p.team && q.role === 'goalie');
  let ty = H / 2 + (keeper && keeper.y > H / 2 ? -1 : 1) * 40;
  if (typeof aimYOverride === 'number') {
    ty = aimYOverride;
  } else if (p === selected) {
    const aim = control();
    if (Math.abs(aim[1]) > 0.32) ty = H / 2 + aim[1] * 49;
  } else {
    ty = H / 2 + (p.y < H / 2 ? GW * 0.3 : -GW * 0.3);
  }

  let speed = computeShotSpeed(ratio);
  if (!Training.active() && !competitive() && window.SlapshotV44?.getActiveMutators?.()?.livelyPuck) speed *= 1.15;
  let jitter = CFG.shot.wristAccuracyJitter;
  let cost = CFG.shot.staminaCostWrist;
  let label = 'WRIST SHOT';
  if (level === 3) {
    jitter = CFG.shot.slapAccuracyJitter; cost = CFG.shot.staminaCostSlap; label = 'SLAP SHOT!';
  } else if (level === 2) {
    jitter = CFG.shot.powerAccuracyJitter; cost = CFG.shot.staminaCostPower; label = 'POWER SHOT!';
  } else if (level === 1) {
    jitter = CFG.shot.standardAccuracyJitter; cost = CFG.shot.staminaCostStandard; label = 'SHOT!';
  }
  ty += (Math.random() - 0.5) * 2 * jitter;

  spendStamina(p, cost);
  puck.isOneTimerShot = false;
  const [nx, ny] = release(p, targetX, ty, speed, null);
  showStrike(p,level);
  p.releaseLoad=fromCharge&&level>=2?ratio*.82:0;
  if (GOALIE) GOALIE.notifyShotReleased(p, puck, players, difficulty);
  if (AI) AI.notifyShot(p, targetX, ty, speed);

  // Follow-through animation & physical shooter recoil
  p.followThroughTimer = CFG.shot.followThroughSec;
  p.maxChargeFlashTimer = 0;
  const recoil = CFG.shot.recoilImpulseMax * Math.pow(ratio, 1.35);
  p.vx -= nx * recoil;
  p.vy -= ny * recoil;

  // Impact juice scaled by shot level
  AUDIO.playShot(level, ratio);
  if (level === 3) {
    hitStopTimer = CFG.shot.hitStopSlapSec; // 42ms impact freeze on max slap shot
    addShake(CFG.camera.shakeShotSlap*(1+.30*ratio), -nx, -ny);
    haptic(62+12*ratio, 235+20*ratio);
    spawnDirectionalBurst(p.x + nx * 18, p.y + ny * 18, nx, ny, 15, 165, '#f5fbff');
  } else if (level === 2) {
    hitStopTimer = CFG.shot.hitStopPowerSec;
    addShake(CFG.camera.shakeShotPower*(1+.4*ratio), -nx, -ny);
    haptic(23+13*ratio, 120+65*ratio);
    spawnDirectionalBurst(p.x + nx * 16, p.y + ny * 16, nx, ny, 9, 120, '#f4fbff');
  } else if (level === 1) {
    addShake(CFG.camera.shakeShotStandard, -nx, -ny);
    spawnDirectionalBurst(p.x + nx * 14, p.y + ny * 14, nx, ny, 5, 85, '#f4fbff');
  } else {
    spawnDirectionalBurst(p.x + nx * 12, p.y + ny * 12, nx, ny, 3, 60, '#f4fbff');
  }

  if (p === selected) setNotice(label, level >= 2 ? 0.62 : 0.45);
  window.SlapshotV43?.onShot?.(p, speed, false);
  window.SlapshotV44?.onShot?.(p, speed);
  return { speed, level, ratio };
}

function resolveEffectiveCheckTier(p, requestedTier) {
  let tier = requestedTier;
  if (p.stamina < CFG.check.staminaLight) return -1;
  if (tier === 2 && p.stamina < CFG.check.staminaHeavy) tier = 1;
  if (tier === 1 && p.stamina < CFG.check.staminaMedium) tier = 0;
  return tier;
}

function startCheckLunge(p, requestedTier) {
  if (p.cool > 0 || p.status === 'knockdown') return false;
  const tier = resolveEffectiveCheckTier(p, requestedTier);
  if (tier < 0) { if (p === selected) setNotice('LOW STAMINA', 0.5); return false; }

  const cost = tier === 2 ? CFG.check.staminaHeavy : tier === 1 ? CFG.check.staminaMedium : CFG.check.staminaLight;
  const lungeSpeed = tier === 2 ? CFG.check.lungeSpeedHeavy : tier === 1 ? CFG.check.lungeSpeedMedium : CFG.check.lungeSpeedLight;
  const lungeDur = tier === 2 ? CFG.check.lungeDurationHeavy : tier === 1 ? CFG.check.lungeDurationMedium : CFG.check.lungeDurationLight;
  const coolDur = tier === 2 ? CFG.check.cooldownHeavy : tier === 1 ? CFG.check.cooldownMedium : CFG.check.cooldownLight;
  const fatigueScale = p.stamina < CFG.stamina.lowThreshold ? CFG.stamina.lowTacklePowerPenalty : 1;
  spendStamina(p, cost);

  let dx = p.fx, dy = p.fy;
  if (p === selected) { const aim = control(); if (len(aim[0], aim[1]) > 0.1) { dx = aim[0]; dy = aim[1]; p.fx = dx; p.fy = dy; } }
  const d = len(dx, dy) || 1; dx /= d; dy /= d;

  p.vx += dx * lungeSpeed * fatigueScale; p.vy += dy * lungeSpeed * fatigueScale;
  p.lungeTimer = lungeDur; p.lungeTier = tier; p.lungeHit = false;
  p.lungeImpactDirX = dx; p.lungeImpactDirY = dy;
  p.cool = coolDur;
  spawnSnow(p.x - dx * 6, p.y - dy * 6, 4 + tier * 3, 60 + tier * 20, 18);
  return true;
}

function startFall(p,duration,x,y){
  p.status='knockdown';
  p.statusTimer=p.fallDuration=duration;
  p.fallAngle=Math.atan2(y,x);
}
function applyCheckImpact(attacker, victim) {
  const tier = attacker.lungeTier;
  const dx = victim.x - attacker.x, dy = victim.y - attacker.y, dist = len(dx, dy) || 1;
  const nx = dx / dist, ny = dy / dist;

  const atkDot = attacker.vx * nx + attacker.vy * ny;
  const relDot = Math.max(0, (attacker.vx - victim.vx) * nx + (attacker.vy - victim.vy) * ny);
  const headingDot = attacker.lungeImpactDirX * nx + attacker.lungeImpactDirY * ny;
  const angleFactor = clamp(0.68 + Math.max(0, headingDot) * 0.5, 0.72, 1.18);
  const fatigueScale = attacker.stamina < CFG.stamina.lowThreshold ? CFG.stamina.lowTacklePowerPenalty : 1;
  const baseKnock = tier === 2 ? CFG.check.knockbackHeavy : tier === 1 ? CFG.check.knockbackMedium : CFG.check.knockbackLight;
  const checkMut = (!Training.active() && !competitive() && window.SlapshotV44?.getActiveMutators?.()?.heavyChecks) ? 1.35 : 1;
  const impactForce = (baseKnock + Math.max(0, atkDot) * CFG.check.velocityTransferFactor + relDot * 0.35) * angleFactor * fatigueScale * League.mod(attacker.team,3)*Squad.mod(attacker,3) * checkMut;

  // Interrupt victim charge immediately
  if (victim === selected && charge.active) cancelCharge(true);
  victim.chargeRatio = 0; victim.chargeMode = null;

  // Respect authoritative protection timer so steals never ping-pong instantaneously
  const stolePuck = puck.owner === victim && puck.stealProtectTimer <= 0 && victim.role !== 'goalie';
  if (stolePuck) {
    transferPossession(attacker, victim, 'check');
  }

  // Goalies cannot be repeatedly knocked out of play
  if (victim.role === 'goalie') {
    victim.vx += nx * impactForce * CFG.check.goalieKnockbackScale;
    victim.vy += ny * impactForce * CFG.check.goalieKnockbackScale;
    if (victim.protectTimer <= 0) { victim.status = 'stumble'; victim.statusTimer = CFG.check.goalieStaggerSec; victim.protectTimer = CFG.check.goalieProtectionSec; }
    spawnSnow(victim.x, victim.y, 7, 85, 24);
    addShake(CFG.camera.shakeCheckLight);
    if (attacker === selected || victim === selected) haptic(CFG.haptics.checkLightMs, CFG.haptics.checkLightAmp);
    return;
  }

  if(stolePuck||victim.protectTimer<=0){figures.checks[attacker.team]++;figures.hits[attacker.team]++}
  victim.vx = victim.vx * 0.35 + nx * impactForce;
  victim.vy = victim.vy * 0.35 + ny * impactForce;
  victim.lastHitBy = attacker.team;
  victim.lastHitTimer = 1.1;

  if (victim.protectTimer <= 0) {
    if (impactForce >= CFG.check.tumbleImpactThreshold || tier === 2) {
      startFall(victim, CFG.check.knockdownDurationSec, nx, ny);
      hitAge=0;hitAt=victim.x;
      LivingRink.react('hit',attacker.team,players,attacker);
      if(attacker===selected||victim===selected)window.SlapshotV4?.onHit?.();
      window.SlapshotV42?.onHit?.(attacker,victim);
      AUDIO.playCheckImpact(true);
      addShake(CFG.camera.shakeCheckHeavy, nx, ny); spawnSnow(victim.x, victim.y, 18, 135, 42);
      if (attacker === selected || victim === selected) {
        haptic(CFG.haptics.checkHeavyMs, CFG.haptics.checkHeavyAmp);
        setNotice(stolePuck ? 'BIG STEAL!' : attacker === selected ? 'BIG HIT!' : 'CRUSHED!', 0.75);
      }
      if (victim === selected) autoSwitchCheck(0, true);
    } else if (impactForce >= CFG.check.stumbleImpactThreshold || tier === 1) {
      victim.status = 'stumble'; victim.statusTimer = CFG.check.stumbleDurationSec;
      AUDIO.playCheckImpact(false);
      addShake(CFG.camera.shakeCheckMedium, nx, ny); spawnSnow(victim.x, victim.y, 11, 105, 30);
      if (attacker === selected || victim === selected) {
        haptic(CFG.haptics.checkMediumMs, CFG.haptics.checkMediumAmp);
        setNotice(stolePuck ? 'CHECK & STEAL!' : attacker === selected ? 'BODY CHECK!' : 'BUMPED!', 0.6);
      }
    } else {
      victim.status = 'stumble'; victim.statusTimer = 0.28;
      AUDIO.playCheckImpact(false);
      addShake(CFG.camera.shakeCheckLight, nx, ny); spawnSnow(victim.x, victim.y, 6, 80, 22);
      if (attacker === selected || victim === selected) {
        haptic(CFG.haptics.checkLightMs, CFG.haptics.checkLightAmp);
        setNotice(stolePuck ? 'POKE STEAL!' : 'POKE CHECK', 0.48);
      }
    }
  } else {
    AUDIO.playCheckImpact(false);
    spawnSnow(victim.x, victim.y, 6, 80, 20);
    addShake(CFG.camera.shakeCheckLight, nx, ny);
  }
}

function executeOneTimerShot(p, rawRatio = 0.45, aimYOverride) {
  if (!p || !puck || puck.owner || puck.state !== PUCK_STATES.PASS_IN_TRANSIT || p.status !== 'normal') return null;
  const ot = CFG.passing.oneTimer;
  const ratio = clamp(Math.max(0.32, rawRatio), 0, 1);
  let level = Math.max(1, getShotLevelFromRatio(ratio));
  if (level === 3 && p.stamina < CFG.shot.staminaCostSlap) { level = 2; }
  if (level === 2 && p.stamina < CFG.shot.staminaCostPower) { level = 1; }

  const targetX = p.team === 0 ? W + 10 : -10;
  const keeper = players.find(q => q.team !== p.team && q.role === 'goalie');
  let ty = H / 2 + (keeper && keeper.y > H / 2 ? -1 : 1) * 42;
  if (typeof aimYOverride === 'number') {
    ty = aimYOverride;
  } else if (p === selected) {
    const aim = control();
    if (Math.abs(aim[1]) > 0.24) ty = H / 2 + aim[1] * 50;
  } else {
    ty = H / 2 + (p.y < H / 2 ? GW * 0.34 : -GW * 0.34);
  }

  const jitterBase = level === 3 ? CFG.shot.slapAccuracyJitter : level === 2 ? CFG.shot.powerAccuracyJitter : CFG.shot.standardAccuracyJitter;
  const jitter = jitterBase * ot.accuracyJitterBonus;
  ty += (Math.random() - 0.5) * 2 * jitter;

  const baseSpeed = computeShotSpeed(ratio);
  const livelyShotMult = (!Training.active() && !competitive() && window.SlapshotV44?.getActiveMutators?.()?.livelyPuck) ? 1.15 : 1;
  const speed = Math.min(ot.maxShotSpeed * livelyShotMult, baseSpeed * ot.velocityBonus * livelyShotMult);
  const cost = level === 3 ? CFG.shot.staminaCostSlap : level === 2 ? CFG.shot.staminaCostPower : CFG.shot.staminaCostStandard;
  spendStamina(p, cost);

  // Record pass reception completion as well as one-timer attempt without resetting skating momentum
  const passTeamId = puck.passTeam;
  const passOrig = puck.lastPasser;
  if (passStats && passStats.teams[p.team]) {
    if (passTeamId === p.team && passOrig && passOrig !== p) {
      passStats.teams[p.team].passesCompleted++;
      if (puck.isBankPass && puck.passFromBankHit) passStats.teams[p.team].bankPassesSuccessful++;
      puck.assistChain = { team: p.team, passerId: passOrig.id, receiverId: p.id, shotTimer: 2.6 };
    }
    passStats.teams[p.team].oneTimersAttempted++;
  }

  // Face target smoothly toward shot while preserving existing skating momentum
  const aimDx = targetX - p.x, aimDy = ty - p.y;
  const aimLen = len(aimDx, aimDy) || 1;
  p.fx = aimDx / aimLen;
  p.fy = aimDy / aimLen;

  puck.isOneTimerShot = true;
  const [nx, ny] = release(p, targetX, ty, speed, null);
  showStrike(p,level);
  if (GOALIE) GOALIE.notifyShotReleased(p, puck, players, difficulty);
  if (AI) AI.notifyShot(p, targetX, ty, speed);
  if (PASSING) PASSING.clearTeamGiveAndGo(p.team);

  p.oneTimerSwingTimer = ot.swingDurationSec;
  p.followThroughTimer = CFG.shot.followThroughSec;
  p.maxChargeFlashTimer = 0.14;
  p.chargeMode = null;
  p.chargeRatio = 0;

  // Preserve skating momentum (only minimal follow-through stability damping)
  p.vx = p.vx * 0.92 - nx * 16;
  p.vy = p.vy * 0.92 - ny * 16;

  clearOneTimerBuffer();
  if(p.team===0)Training.strike();
  AUDIO.playOneTimer(clamp(ratio + 0.15, 0.35, 1));
  hitStopTimer = CFG.shot.hitStopPowerSec;
  addShake(CFG.camera.shakeShotSlap * 0.95, -nx, -ny);
  haptic(ot.hapticMs, ot.hapticAmp);
  spawnDirectionalBurst(p.x + nx * 18, p.y + ny * 18, nx, ny, 14, 175, '#7efaff');
  if (p === selected) setNotice('ONE-TIMER!', 0.68);
  window.SlapshotV42?.onOneTimer?.(p);
  window.SlapshotV43?.onShot?.(p, speed, true);
  window.SlapshotV44?.onShot?.(p, speed);
  return { speed, level, ratio, isOneTimer: true };
}

function beginPrimaryAction(source, pointerId) {
  if(Training.waiting())return;
  AUDIO.unlock();
  if (!isLive() || freeze > 0 || !isEligibleHumanControlPlayer(selected)) {
    // 4.2 Input buffering: remember brief early tap during hit-stun / face-off recovery
    if (inMatch() && !Training.active()) window.SlapshotV4?.bufferAction?.('primary');
    return;
  }
  const ctx = getPossessionContext();

  // Context 2: Human team receiving incoming pass -> queue or charge One-Timer (NEVER BASH)
  if (ctx === 'HUMAN_RECEIVING_PASS') {
    if (oneTimerBuffer.charging) return;
    charge.consumedOnContact = false;
    oneTimerBuffer.active = true;
    returnPassQueued.active=false;
    oneTimerBuffer.timer = CFG.passing.oneTimer.bufferWindowSec;
    oneTimerBuffer.charging = true;
    oneTimerBuffer.chargeTime = 0;
    oneTimerBuffer.source = source;
    oneTimerBuffer.pointerId = pointerId;
    oneTimerBuffer.targetPlayer = puck.passTarget || selected;
    oneTimerBuffer.queuedTap = false;

    // Immediate contact strike if pass already reached stick radius
    const otR = CFG.passing.oneTimer.contactRadius;
    const target = puck.passTarget || selected;
    if (selected === target && len(puck.x - selected.x, puck.y - selected.y) <= otR && selected.status === 'normal') {
      charge.consumedOnContact = true;
      executeOneTimerShot(selected, 0.42);
      updateChargeUI();
      syncContextualControls();
      return;
    }
    selected.chargeMode = 'shoot';
    selected.chargeRatio = 0;
    updateChargeUI();
    syncContextualControls();
    return;
  }

  if (charge.active) return;
  const hasPoss = puck.owner === selected;
  charge.active = true;
  charge.consumedOnContact = false;
  charge.mode = hasPoss ? 'shoot' : 'check';
  charge.isPreparing = false;
  charge.time = 0;
  charge.maxChargeNotified = false;
  charge.source = source;
  charge.pointerId = pointerId;
  charge.cancelled = false;
  selected.chargeMode = charge.mode;
  selected.chargeRatio = 0;
  updateChargeUI();
}

function releasePrimaryAction(source, pointerId) {
  if (charge.consumedOnContact && (!oneTimerBuffer.charging || (source === 'key' || pointerId === oneTimerBuffer.pointerId))) {
    charge.consumedOnContact = false;
    oneTimerBuffer.charging = false;
    oneTimerBuffer.pointerId = null;
    oneTimerBuffer.source = null;
    if (selected) { selected.chargeMode = null; selected.chargeRatio = 0; }
    updateChargeUI();
    syncContextualControls();
    return;
  }

  if (oneTimerBuffer.active && oneTimerBuffer.charging && (source !== 'touch' || pointerId === oneTimerBuffer.pointerId)) {
    // Quick tap released before arrival: preserve buffered one-timer until contact/timeout! NEVER convert to BASH!
    oneTimerBuffer.charging = false;
    oneTimerBuffer.queuedTap = true;
    oneTimerBuffer.pointerId = null;
    oneTimerBuffer.source = null;
    if (selected) { selected.chargeMode = null; selected.chargeRatio = 0; }
    updateChargeUI();
    syncContextualControls();
    return;
  }

  if (source === 'touch' && charge.pointerId !== null && pointerId !== charge.pointerId) return;
  if (!charge.active || charge.cancelled) {
    charge.cancelled = false; charge.pointerId = null; charge.source = null; charge.maxChargeNotified = false; charge.isPreparing = false;
    updateChargeUI();
    return;
  }
  const mode = charge.mode;
  const heldTime = charge.time;
  const ratio = clamp(heldTime / CFG.charge.maxDurationSec, 0, 1);
  const checkTier = getTierFromDuration(heldTime);
  charge.active = false; charge.mode = null; charge.time = 0; charge.source = null; charge.pointerId = null; charge.maxChargeNotified = false; charge.isPreparing = false;
  if (selected) { selected.chargeMode = null; selected.chargeRatio = 0; }
  updateChargeUI();

  if (!isLive() || freeze > 0 || !isEligibleHumanControlPlayer(selected)) return;
  if (mode === 'shoot' && puck.owner === selected) {
    executeShot(selected, ratio, undefined, true);
  } else if (mode === 'check' && puck.owner !== selected && getPossessionContext() !== 'HUMAN_RECEIVING_PASS') {
    // Immediate standard body check on quick tap; progressively stronger check when held
    attemptBodyCheck(selected, checkTier);
  }
}

function executeAIPass(passer, mate, speed, txOverride, tyOverride, isBank = false) {
  if (!mate) return;
  let leadX = txOverride;
  let leadY = tyOverride;
  if (typeof leadX !== 'number' || typeof leadY !== 'number') {
    if (PASSING) {
      const predScale = (CFG.ai.difficulties[difficulty] || CFG.ai.difficulties[1]).predictionFactor;
      const pred = PASSING.computePredictiveLeadPoint(passer, mate, speed, players, 0.55 + 0.45 * predScale);
      leadX = pred.x; leadY = pred.y;
    } else {
      const dist = len(mate.x - passer.x, mate.y - passer.y);
      const travelT = dist / Math.max(100, speed);
      const predScale = (CFG.ai.difficulties[difficulty] || CFG.ai.difficulties[1]).predictionFactor;
      leadX = clamp(mate.x + mate.vx * travelT * (0.45 + 0.55 * predScale), 24, W - 24);
      leadY = clamp(mate.y + mate.vy * travelT * (0.45 + 0.55 * predScale), 24, H - 24);
    }
  }
  const dirDx = leadX - passer.x, dirDy = leadY - passer.y, dl = len(dirDx, dirDy) || 1;
  passer.fx = dirDx / dl; passer.fy = dirDy / dl;
  passer.passSwingTimer = CFG.passing.reception.passSwingDurationSec;

  if (passStats && passStats.teams[passer.team]) {
    passStats.teams[passer.team].passesAttempted++;
  }
  releasePuck(passer, leadX, leadY, speed, mate, 'pass', !!isBank);
  if (passer.role === 'goalie') {
    puck.goaliePassTeam = passer.team;
    window.SlapshotV44?.onGoalieDistribute?.(passer, mate, 'outlet');
  }
  AUDIO.playPass(puck.passSpeedNorm, !!isBank);
  if (PASSING) PASSING.registerPassEvent(passer, mate);
  if (AI) AI.notifyPass(passer, mate);
}

function executeGoalieClear(goalie, tx, ty, speed) {
  release(goalie, tx, ty, speed, null);
  window.SlapshotV44?.onGoalieDistribute?.(goalie, null, 'clear');
  if (goalieStats) {
    goalieStats.pendingDist[goalie.team] = { timer: 0.75 };
  }
}

function executeHumanPass(passer, chargeRatio = 0, explicitTarget = null) {
  if (!passer || puck.owner !== passer || !isEligibleHumanControlPlayer(passer)) return false;
  cancelCharge(true);
  const rawControl = passAimControl();
  let plan = PASSING
    ? PASSING.buildHumanPassPlan(passer, players, rawControl, Training.passing()?{passAssist:'assisted',bankPassAssist:false}:passPrefs, chargeRatio)
    : null;
  if (explicitTarget && explicitTarget !== passer && isEligibleHumanControlPlayer(explicitTarget)) {
    const returnSpeed=clamp(355+len(explicitTarget.x-passer.x,explicitTarget.y-passer.y)*.34,365,475);
    const pred = PASSING
      ? PASSING.computePredictiveLeadPoint(passer, explicitTarget, returnSpeed, players, 1.0)
      : { x: explicitTarget.x + explicitTarget.vx * 0.18, y: explicitTarget.y + explicitTarget.vy * 0.18 };
    plan = {
      target: explicitTarget, tx: pred.x, ty: pred.y,
      speed:returnSpeed,
      isBank: false,
    };
  }
  if (!plan) return false;

  const dx = plan.tx - passer.x, dy = plan.ty - passer.y, dl = len(dx, dy) || 1;
  passer.fx = dx / dl; passer.fy = dy / dl;
  passer.passSwingTimer = CFG.passing.reception.passSwingDurationSec;

  if (passStats && passStats.teams[passer.team]) {
    passStats.teams[passer.team].passesAttempted++;
  }
  releasePuck(passer, plan.tx, plan.ty, plan.speed, plan.target || null, 'pass', !!plan.isBank);
  if(puck.receivePlan && plan.isBank){
    puck.receivePlan.x=plan.finalTx; puck.receivePlan.y=plan.finalTy;
  }
  AUDIO.playPass(puck.passSpeedNorm, !!plan.isBank);
  haptic(CFG.passing.reception.hapticMs, CFG.passing.reception.hapticAmp);

  if (plan.target) {
    if (PASSING) PASSING.registerPassEvent(passer, plan.target);
    if (AI) AI.notifyPass(passer, plan.target);
    if (isEligibleHumanControlPlayer(plan.target)) {
      manualSwitchLockTimer = 0;
      setActivePlayer(plan.target, false);
    }
  }
  return true;
}

function beginSecondaryAction(source, pointerId) {
  if(Training.waiting() || (Training.active()&&!Training.passing()))return;
  AUDIO.unlock();
  if (!isLive() || freeze > 0 || !isEligibleHumanControlPlayer(selected)) return;
  const ctx = getPossessionContext();

  if (ctx === 'HUMAN_CARRYING') {
    if (passCharge.active) return;
    passCharge.active = true;
    passCharge.time = 0;
    passCharge.source = source;
    passCharge.pointerId = pointerId;
    passCharge.cancelled = false;
    passCharge.previewPlan = PASSING
      ? PASSING.buildHumanPassPlan(selected, players, passAimControl(), passPrefs, 0)
      : null;
    updatePassChargeUI();
    return;
  }

  if (ctx === 'HUMAN_RECEIVING_PASS') {
    const retTarget = puck.lastPasser && puck.lastPasser !== selected && isEligibleHumanControlPlayer(puck.lastPasser)
      ? puck.lastPasser
      : getEligibleHumanSkaters().find(q => q !== selected);
    if (retTarget) {
      returnPassQueued.active = true;
      clearOneTimerBuffer();
      returnPassQueued.timer = .92;
      returnPassQueued.target = retTarget;
      setNotice('RETURN QUEUED', 0.35);
    }
    return;
  }

  if (ctx === 'GOALKEEPER_CONTROLLED' && GOALIE) {
    GOALIE.requestHumanPass(puck.owner, passAimControl(), players);
    setNotice('PASSING OUT...', 0.35);
    return;
  }

  manualSwitchPlayer();
}

function releaseSecondaryAction(source, pointerId) {
  if (!passCharge.active) return;
  if (source === 'touch' && passCharge.pointerId !== null && pointerId !== passCharge.pointerId) return;
  const heldTime = passCharge.time;
  const wasCancelled = passCharge.cancelled;
  clearPassCharge(false);
  if (wasCancelled || !isLive() || freeze > 0 || !isEligibleHumanControlPlayer(selected)) return;
  if (puck.owner !== selected) return;

  const tapThresh = (CFG.passing && CFG.passing.quickTapThresholdSec) || 0.145;
  const maxDur = (CFG.passing && CFG.passing.chargeMaxDurationSec) || 0.50;
  const ratio = heldTime < tapThresh
    ? 0
    : clamp((heldTime - tapThresh) / Math.max(0.05, maxDur - tapThresh), 0, 1);
  executeHumanPass(selected, ratio);
}

function secondaryAction() {
  if (!isLive() || freeze > 0 || !isEligibleHumanControlPlayer(selected)) return;
  if (puck.owner === selected) {
    executeHumanPass(selected, 0);
  } else if (getPossessionContext() === 'HUMAN_RECEIVING_PASS') {
    beginSecondaryAction('key', null);
  } else if (GOALIE && puck.owner && puck.owner.role === 'goalie' && isHumanTeamPlayer(puck.owner)) {
    GOALIE.requestHumanPass(puck.owner, control(), players);
    setNotice('PASSING OUT...', 0.35);
  } else {
    manualSwitchPlayer();
  }
}

function handleBoardCollision(p) {
  const m = CFG.rink.playerMargin;
  let hit = false, impactSpeed = 0, nx = 0, ny = 0;
  if (p.x <= m) { impactSpeed = Math.max(impactSpeed, -p.vx); p.x = m; nx = 1; p.vx = Math.abs(p.vx) * CFG.boards.bounceFactor; effects.boardVib.left = 0.65; hit = true; }
  else if (p.x >= W - m) { impactSpeed = Math.max(impactSpeed, p.vx); p.x = W - m; nx = -1; p.vx = -Math.abs(p.vx) * CFG.boards.bounceFactor; effects.boardVib.right = 0.65; hit = true; }
  if (p.y <= m) { impactSpeed = Math.max(impactSpeed, -p.vy); p.y = m; ny = 1; p.vy = Math.abs(p.vy) * CFG.boards.bounceFactor; effects.boardVib.top = 0.65; hit = true; }
  else if (p.y >= H - m) { impactSpeed = Math.max(impactSpeed, p.vy); p.y = H - m; ny = -1; p.vy = -Math.abs(p.vy) * CFG.boards.bounceFactor; effects.boardVib.bottom = 0.65; hit = true; }
  if (!hit || p.role !== 'skater') return;

  const missedHeavy = p.lungeTimer > 0 && p.lungeTier >= 2 && !p.lungeHit;
  if (impactSpeed >= CFG.boards.highSpeedThreshold || missedHeavy) {
    const heavyBoard = impactSpeed >= CFG.boards.tumbleSpeedThreshold || missedHeavy;
    AUDIO.playBoardHit(clamp(impactSpeed / 320, 0.35, 1));
    spawnSnow(p.x + nx * 3, p.y + ny * 3, heavyBoard ? CFG.boards.snowBurstHeavy : CFG.boards.snowBurstLight, 115, 34);
    addShake(CFG.camera.shakeBoard * (heavyBoard ? 1 : 0.6), -nx, -ny);
    if (p.protectTimer <= 0 && p.status !== 'knockdown') {
      if (heavyBoard) {
        startFall(p, CFG.boards.knockdownDurationSec, nx, ny); p.lungeTimer = 0;
        if (p === selected) cancelCharge(true);
        if (puck.owner === p) releasePuck(p, p.x + nx * 60, p.y + ny * 60, 140, null, 'board_drop');
        if (p === selected) autoSwitchCheck(0, true);
      } else { p.status = 'stumble'; p.statusTimer = CFG.boards.stumbleDurationSec; }
      if (p === selected || p.lastHitBy === 0) {
        haptic(CFG.haptics.boardImpactMs, CFG.haptics.boardImpactAmp);
        if (p.lastHitBy !== null && p.lastHitTimer > 0) setNotice('BOARDED!', 0.75);
        else if (heavyBoard && p === selected) setNotice('OUCH! BOARDS', 0.65);
      }
    }
  }
}

function handleGoalpostCollision(px, py) {
  const rPost = CFG.rink.postRadius;
  const minDist = rPost + 4.5;
  const posts = [
    { x: 0, y: H / 2 - GW / 2, side: 0 },
    { x: 0, y: H / 2 + GW / 2, side: 0 },
    { x: W, y: H / 2 - GW / 2, side: 1 },
    { x: W, y: H / 2 + GW / 2, side: 1 },
  ];
  for (const post of posts) {
    const dx = px - post.x, dy = py - post.y;
    const d = len(dx, dy);
    if (d <= minDist+1e-6 && d > 0.0001) {
      const nx = dx / d, ny = dy / d;
      const vn = puck.vx * nx + puck.vy * ny;
      if (vn < 0) {
        const hitSpd = Math.abs(vn);
        const postB = (!Training.active() && !competitive() && window.SlapshotV44?.getActiveMutators?.()?.livelyPuck) ? 0.95 : CFG.shot.postBounce;
        puck.vx -= (1 + postB) * vn * nx;
        puck.vy -= (1 + postB) * vn * ny;
        puck.x = post.x + nx * minDist;
        puck.y = post.y + ny * minDist;
        puck.passTarget = null;
        if (puck.state !== PUCK_STATES.DEAD_PUCK) puck.state = PUCK_STATES.DEFLECTED;
        effects.postFlashes.push({ x: post.x, y: post.y, side: post.side, t: 1.0 });
        effects.netRecoil[post.side] = Math.max(effects.netRecoil[post.side], 0.45);
        const normSpd = clamp(hitSpd / 900, 0.3, 1);
        AUDIO.playPostPing(normSpd);
        LivingRink.react('post',post.side,players,puck.shotActor);
        puck.shotActor=null;
        window.SlapshotV4?.onPostHit?.();
        spawnDirectionalBurst(post.x + nx * rPost, post.y + ny * rPost, nx, ny, 9, 130, '#ffe873');
        addShake(CFG.camera.shakePost * (0.65 + 0.35 * normSpd), -nx, -ny);
        haptic(CFG.haptics.postPingMs, CFG.haptics.postPingAmp);
        setNotice('CLANG! POST', 0.65);
        return true;
      }
    }
  }
  return false;
}

let simTickCounter = 0;

function getMagneticMultiplier(p, puckSpeed) {
  if (!p || !puck || puck.owner || puck.state === PUCK_STATES.DEAD_PUCK) return { mult: 1.0, active: false };
  // Intended pass receiver receives 1.30x magnetism (even for normal pass speed)
  if (puck.state === PUCK_STATES.PASS_IN_TRANSIT && puck.passTarget === p) {
    return { mult: CFG.magnetism.multPassReceiver, active: true };
  }
  // Fast shots receive ZERO magnetic attraction (1.00x)
  if (puck.state === PUCK_STATES.SHOT_IN_TRANSIT || puckSpeed > CFG.magnetism.slowReboundMaxSpeed) {
    return { mult: CFG.magnetism.multFastShot, active: false };
  }
  // Single best multiplier only (never stacked)
  if (puck.state === PUCK_STATES.DEFLECTED) {
    return { mult: CFG.magnetism.multSlowRebound, active: true };
  }
  if (puckSpeed <= CFG.magnetism.stationarySpeedThreshold) {
    return { mult: CFG.magnetism.multStationary, active: true };
  }
  return { mult: CFG.magnetism.multLoose, active: true };
}

function isMagnetPathBlocked(p, fromX = p.x, fromY = p.y) {
  const posts = [
    { x: 0, y: H / 2 - GW / 2 },
    { x: 0, y: H / 2 + GW / 2 },
    { x: W, y: H / 2 - GW / 2 },
    { x: W, y: H / 2 + GW / 2 },
  ];
  for (let i = 0; i < posts.length; i++) {
    const post = posts[i];
    const d = distPointToSegment(post.x, post.y, puck.x, puck.y, fromX, fromY);
    const t = pointProjParam(post.x, post.y, puck.x, puck.y, fromX, fromY);
    if (t > 0.05 && t < 0.95 && d < CFG.magnetism.postClearance) return true;
  }
  for (let i = 0; i < players.length; i++) {
    const other = players[i];
    if (other === p || other.status === 'knockdown') continue;
    const t = pointProjParam(other.x, other.y, puck.x, puck.y, fromX, fromY);
    if (t > 0.08 && t < 0.92) {
      const d = distPointToSegment(other.x, other.y, puck.x, puck.y, fromX, fromY);
      if (d < CFG.magnetism.blockerRadius) return true;
    }
  }
  return false;
}

/**
 * Evaluates BOTH skater center and actual stick blade position, returning the nearest
 * valid unblocked collection point for forgiving, natural pickup & magnetism.
 */
function getNearestCollectionPoint(p) {
  const centerDist = len(puck.x - p.x, puck.y - p.y);
  const centerBlocked = isMagnetPathBlocked(p, p.x, p.y);
  if (p.role === 'goalie') {
    return { dist: centerDist, x: p.x, y: p.y, blocked: centerBlocked };
  }
  const bladeX = clamp(p.x + p.fx * CFG.poke.stickLeadOffset, 4, W - 4);
  const bladeY = clamp(p.y + p.fy * CFG.poke.stickLeadOffset, 4, H - 4);
  const bladeDist = len(puck.x - bladeX, puck.y - bladeY);
  const bladeBlocked = isMagnetPathBlocked(p, bladeX, bladeY);

  if (!bladeBlocked && !centerBlocked) {
    return bladeDist < centerDist
      ? { dist: bladeDist, x: bladeX, y: bladeY, blocked: false }
      : { dist: centerDist, x: p.x, y: p.y, blocked: false };
  }
  if (!bladeBlocked) return { dist: bladeDist, x: bladeX, y: bladeY, blocked: false };
  if (!centerBlocked) return { dist: centerDist, x: p.x, y: p.y, blocked: false };
  return { dist: Math.min(centerDist, bladeDist), x: bladeX, y: bladeY, blocked: true };
}

/**
 * Unbiased simultaneous contested loose-puck evaluation & smooth blade magnetism.
 * Evaluates both stick blade & skater center (zero array-order bias) and awards possession at most once per tick.
 */
function resolvePossessionConflict(dt) {
  if (!puck || puck.owner || puck.transferredThisTick || puck.state === PUCK_STATES.DEAD_PUCK || puck.lock > 0) {
    if (puck) { puck.magnetTarget = null; puck.magnetRadius = 0; }
    return false;
  }

  const puckSpeed = len(puck.vx, puck.vy);
  puck.magnetTimer = Math.max(0, (puck.magnetTimer || 0) - dt);

  const pickupCandidates = [];
  const magnetCandidates = [];

  for (let i = 0; i < players.length; i++) {
    const p = players[i];
    if (!isEligibleForPossession(p)) continue;
    if (p === puck.lastShooter && puck.shooterGraceTimer > 0) continue;

    const isGoalie = p.role === 'goalie';
    // When PocketPuckGoalie is active, all goalie catches/smothers run through equipment regions in updatePuckSwept
    if (isGoalie && GOALIE) continue;
    const isPassRecv = p === puck.passTarget && puck.state === PUCK_STATES.PASS_IN_TRANSIT;
    // Fast shots are handled by swept deflections/saves, never loose pickup or magnetism
    if (!isPassRecv && (puckSpeed > CFG.magnetism.slowReboundMaxSpeed || puck.state === PUCK_STATES.SHOT_IN_TRANSIT)) {
      continue;
    }

    const baseR = isGoalie ? 20 : CFG.magnetism.basePickupRadius;
    const magInfo = getMagneticMultiplier(p, puckSpeed);
    const effectiveR = baseR * magInfo.mult;
    const col = getNearestCollectionPoint(p);
    const d = col.dist;
    const centerDist = len(puck.x - p.x, puck.y - p.y);

    // Direct contact pickup window (scales slightly on hard driven passes requiring cleaner reception)
    const hardPassScale = isPassRecv && puckSpeed > CFG.passing.reception.hardPassSpeedThreshold
      ? CFG.passing.reception.hardPassSnapScale
      : 1.0;
    const snapDist = isGoalie
      ? 20
      : (isPassRecv ? Math.max(CFG.magnetism.closeSnapDist, baseR * 1.15) * hardPassScale : CFG.magnetism.closeSnapDist);
    if (!col.blocked && (d <= snapDist || centerDist <= baseR * hardPassScale)) {
      let score = Math.min(d, centerDist);
      if (isPassRecv) score -= 5.0;
      const toPuckX = (puck.x - p.x) / (centerDist || 1), toPuckY = (puck.y - p.y) / (centerDist || 1);
      score -= (p.fx * toPuckX + p.fy * toPuckY) * 2.2;
      pickupCandidates.push({ p, score, d: Math.min(d, centerDist) });
    }

    // Smooth magnetic collection zone (disabled on fast shots)
    if (magInfo.active && !isGoalie && !col.blocked && d <= effectiveR) {
      let mScore = d / Math.max(1, effectiveR);
      if (isPassRecv) mScore -= 0.25;
      if (p === puck.magnetTarget && puck.magnetTimer > 0) mScore -= 0.12; // 100ms hysteresis prevents oscillation
      magnetCandidates.push({ p, score: mScore, d, radius: effectiveR, pullX: col.x, pullY: col.y });
    }
  }

  // Award possession at most once per tick to the single best simultaneous candidate
  if (pickupCandidates.length > 0) {
    pickupCandidates.sort((a, b) => {
      const diff = a.score - b.score;
      if (Math.abs(diff) > 0.01) return diff;
      return ((a.p.id + simTickCounter) & 1) - ((b.p.id + simTickCounter) & 1);
    });
    const entering=!puck.duelTime;
    if(LivingRink.duel(puck,pickupCandidates,dt,W,H,GW)){
      if(entering){spawnSnow(puck.x,puck.y,5,60,15);setNotice('BOARD BATTLE',.29)}
      return false;
    }
    return attemptPickup(pickupCandidates[0].p);
  }

  puck.duelTime=0;
  // Otherwise apply smooth distance-based magnetic pull toward nearest blade/collection point
  if (magnetCandidates.length > 0) {
    magnetCandidates.sort((a, b) => {
      const diff = a.score - b.score;
      if (Math.abs(diff) > 0.005) return diff;
      return ((a.p.id + simTickCounter) & 1) - ((b.p.id + simTickCounter) & 1);
    });
    const best = magnetCandidates[0];
    if (puck.magnetTarget !== best.p) {
      puck.magnetTarget = best.p;
      puck.magnetTimer = CFG.magnetism.targetHysteresisSec;
    }
    puck.magnetRadius = best.radius;

    const bladeX = clamp(best.p.x + best.p.fx * 16, 4, W - 4);
    const bladeY = clamp(best.p.y + best.p.fy * 16, 4, H - 4);
    const bx = bladeX - puck.x, by = bladeY - puck.y;
    const bd = len(bx, by) || 1;
    const normDist = clamp(best.d / Math.max(1, best.radius), 0, 1);
    const pullMag = normDist <= 0.5
      ? CFG.magnetism.strengthMid + (1 - normDist * 2) * 105
      : CFG.magnetism.strengthOuter + (1 - (normDist - 0.5) * 2) * (CFG.magnetism.strengthMid - CFG.magnetism.strengthOuter);
    const dv = Math.min(CFG.magnetism.maxPullSpeed * dt * 2.5, pullMag * dt);
    puck.vx += (bx / bd) * dv;
    puck.vy += (by / bd) * dv;
    const ns = len(puck.vx, puck.vy);
    const maxMagSpd = Math.max(puckSpeed, CFG.magnetism.maxPullSpeed);
    if (ns > maxMagSpd && ns > 0.01) {
      puck.vx = (puck.vx / ns) * maxMagSpd;
      puck.vy = (puck.vy / ns) * maxMagSpd;
    }
  } else if (puck.magnetTimer <= 0) {
    puck.magnetTarget = null;
    puck.magnetRadius = 0;
  }
  return false;
}

const goalieHooks = {
  onBrush(g,equip,spd){
    AUDIO.playPadSave(.32,equip);
    spawnSnow(puck.x,puck.y,3,42,12,'#e0ffff');
    setNotice('GOT A PIECE!',.32);
  },
  onCatch(g, kind, spd, isDiving, isRebound) {
    if (goalieStats && goalieStats.teams[g.team]) {
      const st = goalieStats.teams[g.team];
      if (spd > 180 || isRebound) {st.shotsFaced++;st.totalSaves++;}
      st.catches++;
      if (isRebound) st.reboundSaves++;
      if (isDiving) st.divingSaves++;
      goalieStats.pendingDist[g.team] = null;
    }
    if(spd>220)LivingRink.react('save',g.team,players,puck.shotActor);
    transferPossession(g, null, kind === 'smother' ? 'goalie_smother' : 'goalie_catch');
    AUDIO.playPadSave(clamp(spd / 950, 0.3, 0.9), 'glove');
    if(spd>220){window.SlapshotV4?.onSave?.();window.SlapshotV42?.onSave?.(g,spd);window.SlapshotV44?.onGoalieEvent?.(g,isDiving?'diving':'save',spd);}
    spawnSnow(g.x, g.y, 6, 65, 18);
    setNotice(isDiving ? 'DIVING CATCH!' : kind === 'smother' ? 'SMOTHERED!' : kind==='chest'?'CHEST SAVE!':'GLOVE CATCH!', 0.48);
  },
  onDeflect(g, equip, spd, isDiving, isRebound, saveLabel, hitX, hitY) {
    const awayX = g.team === 0 ? 1 : -1;
    if (goalieStats && goalieStats.teams[g.team]) {
      const st = goalieStats.teams[g.team];
      st.shotsFaced++;
      st.totalSaves++;
      if (isRebound) st.reboundSaves++;
      if (isDiving) st.divingSaves++;
      goalieStats.pendingDist[g.team] = null;
    }
    const normSpd = clamp(spd / 1020, 0.35, 1);
    if(spd>220)LivingRink.react('save',g.team,players,puck.shotActor);
    puck.shotActor=null;
    AUDIO.playPadSave(normSpd, equip);
    if(spd>220){window.SlapshotV4?.onSave?.();window.SlapshotV42?.onSave?.(g,spd);window.SlapshotV44?.onGoalieEvent?.(g,isDiving?'diving':'save',spd);}
    if (AI && typeof AI.notifyGoalieSave === 'function') AI.notifyGoalieSave(g, puck);
    const isPower = spd >= CFG.goalie.save.powerShotUncontrolledSpeed;
    spawnSnow(hitX, hitY, isPower ? 14 : 7, isPower ? 130 : 85, isPower ? 32 : 20);
    if (isPower || isDiving) {
      addShake(CFG.camera.shakeShotPower * (isDiving ? 1.15 : 0.95), -awayX, 0);
      haptic(CFG.haptics.shotPowerMs, CFG.haptics.shotPowerAmp);
    } else if (spd >= CFG.shot.powerSaveThreshold) {
      addShake(CFG.camera.shakeShotStandard * 1.05, -awayX, 0);
    }
    setNotice(saveLabel, 0.52);
  },
};

// Only the keeper within reach of this tick needs two sets of equipment positions.
function nearKeeper(dt){
  if(!GOALIE || puck.owner)return null;
  const margin=84+len(puck.vx,puck.vy)*dt;
  for(const g of players)if(g.role==='goalie' && Math.abs(puck.x-g.x)<margin &&
      Math.abs(puck.y-g.y)<margin)return {g,start:GOALIE.getEquipmentRegions(g)};
  return null;
}

const posts456=[0,W].flatMap(x=>[-1,1].map(side=>({x,y:H/2+side*GW/2})));
function sweepCrease(motion,t0,t1,dt){
  // A brush or post bounce may be followed by a second event in the same slice.
  for(let n=0;n<5 && dt>0;n++){
    const x=puck.x,y=puck.y,dx=puck.vx*dt,dy=puck.vy*dt;
    let t=Infinity,kind='',hit=null;
    if(dx && (x+dx<=0||x+dx>=W)){
      const line=((dx<0?0:W)-x)/dx;
      if(line>=0 && Math.abs(y+dy*line-H/2)<GW/2-CFG.rink.postRadius){t=line;kind='goal'}
    }
    if(x<11+Math.abs(dx)||x>W-11-Math.abs(dx)){
      for(const post of posts456){
        const rx=x-post.x,ry=y-post.y;
        if(rx*dx+ry*dy>=0)continue;
        const u=GOALIE.entry(rx,ry,dx,dy,CFG.rink.postRadius+4.5);
        if(Number.isFinite(u)&&u<=t){kind='post';t=u}
      }
    }
    if(motion){
      const {g,start,end}=motion;
      if(!(g===puck.lastShooter&&puck.shooterGraceTimer>0)){
        hit=GOALIE.sweep(start,end,x,y,dx,dy,t0,t1,puck.brushedTeam===g.team?puck.brushed:null);
        if(hit && hit.t<t){t=hit.t;kind='gear'}
      }
    }
    if(!kind){puck.x=x+dx;puck.y=y+dy;return false}
    puck.x=x+dx*t;puck.y=y+dy*t;
    if(kind==='goal'){puck.x=dx<0?0:W;goal(dx<0?1:0);return true}
    if(kind==='post'){
      if(!handleGoalpostCollision(puck.x,puck.y)){puck.x=x+dx;puck.y=y+dy;return false}
      puck.brushed=null;
    }else{
      const touch={x:puck.x,y:puck.y,id:hit.reg.id};
      const prior=puck.brushed;
      if(!GOALIE.resolvePuckCollision(motion.g,puck,difficulty,goalieHooks,hit)){
        motion=null;continue;
      }
      if(window.keeperQA){traceTouches.push({...touch,t:tapeTime,team:motion.g.team});if(traceTouches.length>24)traceTouches.shift()}
      if(puck.owner||prior===puck.brushed)return true;
    }
    t0+=(t1-t0)*t;dt*=1-t;
  }
  return false;
}

function updatePuckSwept(dt,motion=nearKeeper(dt)) {
  if(motion)motion.end=GOALIE.getEquipmentRegions(motion.g);

  puck.shooterGraceTimer = Math.max(0, (puck.shooterGraceTimer || 0) - dt);
  if (puck.shooterGraceTimer <= 0) puck.lastShooter = null;
  if (puck.state === PUCK_STATES.PASS_IN_TRANSIT) {
    puck.passElapsedSec = (puck.passElapsedSec || 0) + dt;
  }

  const stepDist = len(puck.vx * dt, puck.vy * dt);
  const substeps = Math.max(1, Math.ceil(stepDist / CFG.shot.maxSubstepDist));
  const subDt = dt / substeps;
  let scored = false;

  for (let s = 0; s < substeps; s++) {
    let hitHandled = false;
    const prevX = puck.x, prevY = puck.y;
    if(sweepCrease(motion,s/substeps,(s+1)/substeps,subDt)){
      if(!isLive() || Training.waiting() || puck.owner)return;
      break;
    }

    // 2. Left/right goal line & end boards
    if (puck.x <= 0 || puck.x >= W) {
      const boundary = puck.x <= 0 ? 0 : W;
      if (Math.abs(puck.y - H / 2) < GW / 2 - CFG.rink.postRadius) {
        goal(boundary === W ? 0 : 1);
        scored = true;
        break;
      }
      if(puck.shotActor&&puck.state===PUCK_STATES.SHOT_IN_TRANSIT&&Math.abs(puck.y-H/2)<GW/2+34){
        LivingRink.react('wide',boundary===0?0:1,players,puck.shotActor);
      }
      puck.shotActor=null;
      const nx = boundary === 0 ? 1 : -1;
      const spd = Math.abs(puck.vx);
      const boardB = (!Training.active() && !competitive() && window.SlapshotV44?.getActiveMutators?.()?.livelyPuck) ? 0.90 : CFG.shot.boardBounce;
      puck.x = clamp(puck.x, CFG.rink.puckMargin, W - CFG.rink.puckMargin);
      puck.vx = nx * spd * boardB;
      if (puck.state === PUCK_STATES.PASS_IN_TRANSIT) puck.passFromBankHit = true;
      if (spd > 110) {
        if (boundary === 0) effects.boardVib.left = clamp(spd / 700, 0.35, 1);
        else effects.boardVib.right = clamp(spd / 700, 0.35, 1);
        AUDIO.playBoardHit(clamp(spd / 850, 0.25, 1));
        spawnDirectionalBurst(puck.x, puck.y, nx, 0, Math.min(12, 3 + Math.floor(spd / 130)), 95);
        if (spd > 620) addShake(CFG.camera.shakeShotStandard * 1.1, -nx, 0);
      }
    }

    // 3. Top/bottom boards (preserves deliberate PASS_IN_TRANSIT for bank passes!)
    if (puck.y <= CFG.rink.puckMargin || puck.y >= H - CFG.rink.puckMargin) {
      const isTop = puck.y <= CFG.rink.puckMargin;
      const ny = isTop ? 1 : -1;
      const spd = Math.abs(puck.vy);
      const boardB = (!Training.active() && !competitive() && window.SlapshotV44?.getActiveMutators?.()?.livelyPuck) ? 0.90 : CFG.shot.boardBounce;
      puck.y = clamp(puck.y, CFG.rink.puckMargin, H - CFG.rink.puckMargin);
      puck.vy = ny * spd * boardB;
      if (puck.state === PUCK_STATES.PASS_IN_TRANSIT) puck.passFromBankHit = true;
      if (spd > 110) {
        if (isTop) effects.boardVib.top = clamp(spd / 700, 0.35, 1);
        else effects.boardVib.bottom = clamp(spd / 700, 0.35, 1);
        AUDIO.playBoardHit(clamp(spd / 850, 0.25, 1));
        spawnDirectionalBurst(puck.x, puck.y, 0, ny, Math.min(12, 3 + Math.floor(spd / 130)), 95);
        if (spd > 620) addShake(CFG.camera.shakeShotStandard * 1.1, 0, -ny);
      }
    }

    // 3.5 Physical swept pass interception check (stick blade + orientation + reaction + no wall-through)
    if (
      PASSING
      && puck.state === PUCK_STATES.PASS_IN_TRANSIT
      && !puck.owner
      && !puck.transferredThisTick
      && PASSING.trySweptPassInterception(puck, prevX, prevY, players, transferPossession, def => {
        if (passStats && passStats.teams[def.team]) {
          passStats.teams[def.team].interceptions++;
        }
        clearOneTimerBuffer();
        if (def === selected) setNotice('INTERCEPT!', 0.48);
      })
    ) {
      hitHandled = true;
      break;
    }

    // 3.6 Queued human one-timer execution right at stick-contact arrival during substep
    if (
      oneTimerBuffer.active
      && !puck.owner
      && puck.state === PUCK_STATES.PASS_IN_TRANSIT
      && puck.passTarget === selected
      && isEligibleHumanControlPlayer(selected)
      && selected.status === 'normal'
    ) {
      const ot = CFG.passing.oneTimer;
      const bladeX = clamp(selected.x + selected.fx * 18, 4, W - 4);
      const bladeY = clamp(selected.y + selected.fy * 18, 4, H - 4);
      const distBody = len(puck.x - selected.x, puck.y - selected.y);
      const distBlade = len(puck.x - bladeX, puck.y - bladeY);
      if (distBody <= ot.contactRadius || distBlade <= ot.bladeContactRadius) {
        const otRatio = oneTimerBuffer.charging
          ? clamp(oneTimerBuffer.chargeTime / CFG.charge.maxDurationSec, 0.35, 1.0)
          : clamp(0.38 + (puck.passSpeedNorm || 0.25) * 0.26, 0.36, 0.72);
        if (oneTimerBuffer.charging) charge.consumedOnContact = true;
        executeOneTimerShot(selected, otRatio);
        hitHandled = true;
        break;
      }
    }

    // 4. Player / goalkeeper swept collision checks
    const speed = len(puck.vx, puck.vy);
    for (const p of players) {
      if (p === puck.lastShooter && puck.shooterGraceTimer > 0) continue;
      if (p.role === 'goalie') {
        if (GOALIE) {
          continue; // Handled in time order before the goal line.
        }
        const hitR = p.diveTimer > 0 ? 27 : 20;
        const d = len(puck.x - p.x, puck.y - p.y);
        if (d < hitR) {
          if (speed > CFG.shot.saveSpeedThreshold) {
            const awayX = p.team === 0 ? 1 : -1;
            const normSpd = clamp(speed / 1050, 0.35, 1);
            const dy = puck.y - p.y;
            let label = 'SAVE!';
            let deflectSpd = CFG.shot.saveDeflectSpeed;

            if (speed >= CFG.shot.slapSaveThreshold) {
              deflectSpd = 390 + (speed - CFG.shot.slapSaveThreshold) * 0.25;
              p.vx -= awayX * 145;
              p.vy += (dy >= 0 ? 1 : -1) * 45;
              if (Math.random() < CFG.shot.divingSaveChance && p.diveTimer <= 0) {
                p.diveTimer = 0.36;
                p.diveDirY = dy >= 0 ? 1 : -1;
                label = 'DIVING SAVE!';
              } else {
                p.status = 'stumble';
                p.statusTimer = 0.34;
                label = 'BIG SAVE!';
              }
              addShake(CFG.camera.shakeShotPower * 1.15, -awayX, 0);
              haptic(CFG.haptics.shotPowerMs, CFG.haptics.shotPowerAmp);
              spawnSnow(p.x + awayX * 8, p.y, 14, 130, 34);
            } else if (speed >= CFG.shot.powerSaveThreshold) {
              deflectSpd = 315;
              p.vx -= awayX * 85;
              p.status = 'stumble';
              p.statusTimer = 0.18;
              addShake(CFG.camera.shakeShotStandard * 1.1, -awayX, 0);
              spawnSnow(p.x + awayX * 6, p.y, 9, 98, 26);
            } else {
              spawnSnow(p.x + awayX * 5, p.y, 6, 80, 20);
            }

            AUDIO.playPadSave(normSpd);
            window.SlapshotV4?.onSave?.();
            puck.x = p.x + awayX * (hitR + 2);
            puck.vx = awayX * deflectSpd;
            puck.vy = clamp(dy * 14 + (Math.random() - 0.5) * 90, -290, 290);
            puck.lock = 0.26;
            puck.state = PUCK_STATES.DEFLECTED;
            puck.passTarget = null;
            puck.lastShooter = p;
            puck.touches[p.team]=p;
            puck.shooterGraceTimer = 0.12;
            p.cool = 0.32;
            setNotice(label, 0.55);
            hitHandled = true;
            break;
          }
        }
      } else {
        // Outfield skater
        if (p.status === 'knockdown') continue;
        const d = len(puck.x - p.x, puck.y - p.y);
        if (d < 17) {
          if (speed > 260 && p !== puck.passTarget) {
            // Fast shot strikes outfield player -> deflection, knockback, possible knockdown
            const nx = (puck.x - p.x) / (d || 1), ny = (puck.y - p.y) / (d || 1);
            const inNx = puck.vx / (speed || 1), inNy = puck.vy / (speed || 1);
            puck.x = p.x + nx * 19;
            puck.y = p.y + ny * 19;
            const refl = Math.max(210, speed * 0.52);
            puck.vx = (nx * 0.72 + inNx * 0.28) * refl;
            puck.vy = (ny * 0.72 + inNy * 0.28) * refl;
            puck.lock = 0.20;
            puck.state = PUCK_STATES.DEFLECTED;
            puck.passTarget = null;
            puck.lastShooter = p;
            puck.touches[p.team]=p;
            puck.shooterGraceTimer = 0.11;

            p.vx += inNx * clamp(speed * 0.24, 65, 240);
            p.vy += inNy * clamp(speed * 0.24, 65, 240);
            spawnSnow(p.x, p.y, speed >= CFG.shot.playerHitKnockdownSpeed ? 14 : 7, 105, 28);
            AUDIO.playPadSave(clamp(speed / 950, 0.3, 0.9));

            if (speed >= CFG.shot.playerHitKnockdownSpeed && p.protectTimer <= 0) {
              startFall(p, CFG.check.knockdownDurationSec * 0.85, inNx, inNy);
              if (p === selected) { cancelCharge(true); autoSwitchCheck(0, true); }
              addShake(CFG.camera.shakeCheckMedium, inNx, inNy);
              haptic(CFG.haptics.checkMediumMs, CFG.haptics.checkMediumAmp);
              setNotice('SHOT DOWN!', 0.65);
            } else if (speed >= CFG.shot.playerHitStumbleSpeed && p.protectTimer <= 0) {
              p.status = 'stumble'; p.statusTimer = 0.32;
              if (p === selected) cancelCharge(true);
              addShake(CFG.camera.shakeShotStandard, inNx, inNy);
            }
            hitHandled = true;
            break;
          }
        }
      }
    }
    if (hitHandled || puck.owner || scored) break;
  }

  if (scored || puck.owner) return;

  // Resolve unbiased simultaneous loose-puck pickup & magnetic blade pull once per tick
  if (!puck.transferredThisTick && resolvePossessionConflict(dt)) return;

  // Apply ice friction once per physics step
  const friction = Math.exp(-CFG.shot.puckFriction * dt);
  puck.vx *= friction;
  puck.vy *= friction;

  // Record velocity-dependent trail points & subtle ice spray on high-speed shots
  const postSpd = len(puck.vx, puck.vy);
  // Transition fast shot / slow pass / rebound cleanly into LOOSE once slowed
  if (puck.state === PUCK_STATES.SHOT_IN_TRANSIT && postSpd <= CFG.magnetism.slowReboundMaxSpeed) {
    puck.state = PUCK_STATES.LOOSE;
  } else if (puck.state === PUCK_STATES.DEFLECTED && postSpd <= CFG.magnetism.stationarySpeedThreshold) {
    puck.state = PUCK_STATES.LOOSE;
  } else if (puck.state === PUCK_STATES.PASS_IN_TRANSIT && postSpd < 90) {
    puck.state = PUCK_STATES.LOOSE;
    puck.passTarget = null;
  }
  trailClock += dt;
  if (postSpd > 105 && trailClock >= 0.014) {
    trailClock = 0;
    puck.trail.push({ x: puck.x, y: puck.y, speed: postSpd, tier:puck.state===PUCK_STATES.SHOT_IN_TRANSIT?puck.visualTier:null });
    if (puck.trail.length > CFG.shot.maxTrailPoints) puck.trail.shift();
    if (postSpd >= 640 && Math.random() < (postSpd >= 880 ? 0.72 : 0.35)) {
      spawnParticle(
        puck.x + (Math.random() - 0.5) * 4,
        puck.y + (Math.random() - 0.5) * 4,
        1.5,
        -puck.vx * 0.08 + (Math.random() - 0.5) * 28,
        -puck.vy * 0.08 + (Math.random() - 0.5) * 28,
        14 + Math.random() * 14,
        0.18 + Math.random() * 0.14,
        2,
        postSpd >= 880 ? '#c8f6ff' : '#f4fbff'
      );
    }
  } else if (postSpd <= 105 && puck.trail.length > 0) {
    puck.trail.shift();
  }
}

function update(dt) {
  if(!inMatch())return;
  crowdTime+=dt;hitAge=Math.min(1,hitAge+dt);
  if (noticeTimer > 0) { noticeTimer -= dt; if (noticeTimer <= 0) { const n = $('#notice'); if (n) n.style.display = 'none'; } }
  updateShake(dt);
  updateEffects(dt);
  if (selectPulseTimer > 0) selectPulseTimer = Math.max(0, selectPulseTimer - dt);

  window.SlapshotV43?.stepConfetti?.(dt);
  if(!isLive()){present(dt);return}
  if(Training.active()&&Training.step(dt))return;
  LivingRink.tick(dt,overtime,currentClock(),Math.abs(score[0]-score[1]),players);
  exitAge+=dt;
  skateDelay-=dt;
  if(selected?.sprinting&&skateDelay<=0){skateDelay=.39;AUDIO.cue('skate')}
  // Sharp skate-stop ice spray & shave audio (cosmetic feel only, zero physics change)
  if(selected && selected.status==='normal' && !Training.active()){
    const spd=len(selected.vx,selected.vy);
    const [ix,iy]=control();
    const il=len(ix,iy);
    window._v43StopCd=Math.max(0,(window._v43StopCd||0)-dt);
    if(spd>125 && il>0.55 && window._v43StopCd<=0){
      const dot=(selected.vx*ix+selected.vy*iy)/(spd*il);
      if(dot<-0.45){
        window._v43StopCd=0.38;
        AUDIO.cue('skatestop');
        spawnSnow(selected.x,selected.y,6,85,18,'#e9faff');
      }
    }
  }

  // Hit-stop freezes simulation briefly for slap-shot impact punch while shake/flash stay alive
  if (hitStopTimer > 0) {
    hitStopTimer = Math.max(0, hitStopTimer - dt);
    for(const p of players)if(p.releaseLoad>0)
      p.releaseLoad=Math.max(0,p.releaseLoad-dt/(p.shotTier===3?.038:.021));
    return;
  }

  if(overtime)otClock=isUntimedOT()?otClock:Math.max(0,otClock-dt);
  else time=Math.max(0,time-dt);
  if(currentClock()<=0){AUDIO.cue("whistle");updateHud();setState(overtime?STATES.MATCH_COMPLETE:STATES.REGULATION_END);return}
  if(!Training.active()){
    tapeTime+=dt;recordPlay();
    window.SlapshotV42?.onTick?.(currentClock(),overtime,score,players,selected,puck);
    window.SlapshotV43?.onTick?.(dt,puck,W);
    // Execute buffered early primary tap cleanly on the first legal frame
    if(freeze<=0 && selected && isEligibleHumanControlPlayer(selected) && selected.status==='normal' && !charge.active && !oneTimerBuffer.charging){
      const buf=window.SlapshotV4?.consumeBufferedAction?.();
      if(buf==='primary'){
        AUDIO.cue('buffer');
        if(puck.owner===selected){executeShot(selected,0.22);haptic(14,75);}
        else if(puck.state===PUCK_STATES.PASS_IN_TRANSIT && puck.passTarget===selected){beginPrimaryAction('key',null);releasePrimaryAction('key',null);}
      }
    }
  }
  if(puck.owner)figures.held[puck.owner.team]+=dt;
  simTickCounter++;
  autoSwitchCooldown = Math.max(0, autoSwitchCooldown - dt);
  manualSwitchLockTimer = Math.max(0, manualSwitchLockTimer - dt);
  puck.lock = Math.max(0, puck.lock - dt);
  puck.stealProtectTimer = Math.max(0, puck.stealProtectTimer - dt);
  puck.transferredThisTick = false;
  for (let i = 0; i < players.length; i++) {
    if (players[i].receptionGraceTimer > 0) {
      players[i].receptionGraceTimer = Math.max(0, players[i].receptionGraceTimer - dt);
    }
  }
  if (puck.assistChain) {
    puck.assistChain.shotTimer -= dt;
    if (puck.assistChain.shotTimer <= 0) puck.assistChain = null;
  }
  if (PASSING) PASSING.updateKinematics(players, dt);

  if (returnPassQueued.active) {
    returnPassQueued.timer -= dt;
    if (returnPassQueued.timer <= 0 || puck.state !== PUCK_STATES.PASS_IN_TRANSIT) {
      returnPassQueued.active = false;
      returnPassQueued.target = null;
    }
  }

  // Update Pass charge timer & projected passing guide while Secondary (PASS) is held
  if (passCharge.active && !passCharge.cancelled && selected && puck.owner === selected && isEligibleHumanControlPlayer(selected)) {
    const maxP = (CFG.passing && CFG.passing.chargeMaxDurationSec) || 0.50;
    passCharge.time = Math.min(maxP, passCharge.time + dt);
    const pRatio = clamp((passCharge.time - CFG.passing.quickTapThresholdSec) / Math.max(0.05, maxP - CFG.passing.quickTapThresholdSec), 0, 1);
    passCharge.previewPlan = PASSING ? PASSING.buildHumanPassPlan(selected, players, passAimControl(), passPrefs, pRatio) : null;
    updatePassChargeUI();
  } else if (passCharge.active) {
    clearPassCharge(true);
  }

  // Update One-Timer input buffer (never converts into BASH on timeout or interception)
  if (oneTimerBuffer.active) {
    const validOT = !puck.owner
      && puck.state === PUCK_STATES.PASS_IN_TRANSIT
      && puck.passTarget
      && isEligibleHumanControlPlayer(puck.passTarget)
      && puck.passTarget.status === 'normal'
      && selected === puck.passTarget;
    if (!validOT) {
      if (oneTimerBuffer.charging) charge.consumedOnContact = true;
      clearOneTimerBuffer();
    } else if (oneTimerBuffer.charging) {
      oneTimerBuffer.chargeTime = Math.min(CFG.charge.maxDurationSec, oneTimerBuffer.chargeTime + dt);
      oneTimerBuffer.timer = Math.max(oneTimerBuffer.timer, 0.16);
      selected.chargeMode = 'shoot';
      selected.chargeRatio = oneTimerBuffer.chargeTime / CFG.charge.maxDurationSec;
      updateChargeUI();
    } else {
      oneTimerBuffer.timer -= dt;
      if (oneTimerBuffer.timer <= 0) {
        clearOneTimerBuffer();
        syncContextualControls();
      }
    }
  }

  if (charge.active && !charge.cancelled && selected) {
    const valid = (charge.mode === 'shoot' && puck.owner === selected) || (charge.mode === 'check' && puck.owner !== selected && getPossessionContext() !== 'HUMAN_RECEIVING_PASS');
    if (!valid || selected.status === 'knockdown') cancelCharge(true);
    else {
      charge.time = Math.min(CFG.charge.maxDurationSec, charge.time + dt);
      const ratio = charge.time / CFG.charge.maxDurationSec;
      selected.chargeMode = charge.mode;
      selected.chargeRatio = ratio;

      // Subtle skate ice shavings while winding up a shot
      if (charge.mode === 'shoot') {
        chargeIceClock += dt;
        if (chargeIceClock > 0.075) {
          chargeIceClock = 0;
          spawnSnow(selected.x - selected.fx * 6, selected.y - selected.fy * 6, 1 + (ratio > 0.65 ? 1 : 0), 42, 14, '#e6f8ff');
        }
        if (!charge.maxChargeNotified && ratio >= CFG.charge.shotPowerMaxRatio) {
          charge.maxChargeNotified = true;
          selected.maxChargeFlashTimer = 0.16;
          haptic(CFG.haptics.maxChargeTickMs, CFG.haptics.maxChargeTickAmp);
          AUDIO.playWindUp(1.0);
        }
      }
      updateChargeUI();
    }
  }

  markClock += dt;
  const addMark = markClock > 0.065;
  if (addMark) markClock = 0;

  // Guarantee selected player ownership invariant before any AI or physics step
  if (selected && !isHumanTeamPlayer(selected)) {
    devAssert(false, `Corrupted selection detected in update(): teamId=${selected.teamId}`);
    selected = null;
    autoSwitchCheck(0, true);
  } else if (selected && selected.role === 'goalie') {
    devAssert(false, 'Goalkeeper cannot be human-selected');
    selected = null;
    autoSwitchCheck(0, true);
  }

  // Strategic team AI evaluation (~10 Hz internal clock, zero human override)
  const aiCtx = {
    players, puck, selected, score, time:currentClock(), difficulty,
    humanTeamId: HUMAN_TEAM_ID,
    opponentTeamId: OPPONENT_TEAM_ID,
    executeShotFn: (shooter, ratio) => {
      if (isHumanControlledSkater(shooter)) {
        devAssert(false, 'AI attempted to shoot for selected human skater');
        return;
      }
      const br = AI ? AI.getPlayerBrain(shooter) : null;
      executeShot(shooter, ratio, br ? br.shotTargetY : undefined);
    },
    executeOneTimerFn: (shooter, ratio, aimY) => {
      if (isHumanControlledSkater(shooter)) {
        devAssert(false, 'AI attempted to one-timer for selected human skater');
        return;
      }
      executeOneTimerShot(shooter, ratio, aimY);
    },
    executePassFn: (passer, mate, spd, tx, ty, isBank) => {
      if (isHumanControlledSkater(passer) && passer.role !== 'goalie') {
        devAssert(false, 'AI attempted to pass for selected human skater');
        return;
      }
      executeAIPass(passer, mate, spd, tx, ty, !!isBank);
    },
    executeClearFn: (goalie, tx, ty, spd) => {
      executeGoalieClear(goalie, tx, ty, spd);
    },
    onDistributeFn: () => {},
    startCheckFn: (checker, tier) => {
      if (isHumanControlledSkater(checker)) {
        devAssert(false, 'AI attempted to check for selected human skater');
        return;
      }
      attemptBodyCheck(checker, tier);
    },
    pokeCheckFn: (poker) => {
      if (isHumanControlledSkater(poker)) {
        devAssert(false, 'AI attempted to poke check for selected human skater');
        return false;
      }
      return attemptPokeCheck(poker);
    },
    isPuckShieldedFn: isPuckShieldedFrom,
  };
  if (AI&&!Training.active()) AI.updateTeamDecisions(aiCtx, dt);

  if (goalieStats) {
    for (let t = 0; t < 2; t++) {
      const pd = goalieStats.pendingDist[t];
      if (pd) {
        pd.timer -= dt;
        if (pd.timer <= 0) {
          goalieStats.teams[t].successfulDistributions++;
          goalieStats.pendingDist[t] = null;
        }
      }
    }
  }

  const keeperMotion=nearKeeper(dt);
  for (const p of players) {
    if(Training.active()&&p.role==="skater"&&p.id!==0&&!(Training.passing()&&p===players[1]))continue;
    p.cool = Math.max(0, p.cool - dt);
    p.protectTimer = Math.max(0, p.protectTimer - dt);
    p.reclaimCooldown = Math.max(0, p.reclaimCooldown - dt);
    p.pokeTimer = Math.max(0, (p.pokeTimer || 0) - dt);
    p.pokeCooldown = Math.max(0, (p.pokeCooldown || 0) - dt);
    p.autoPokeRearmTimer = Math.max(0, (p.autoPokeRearmTimer || 0) - dt);
    p.staminaDelay = Math.max(0, p.staminaDelay - dt);
    if(p.strikeLeft>0)p.strikeLeft=Math.max(0,p.strikeLeft-dt);
    p.followThroughTimer = Math.max(0, p.followThroughTimer - dt);
    p.maxChargeFlashTimer = Math.max(0, p.maxChargeFlashTimer - dt);
    p.diveTimer = Math.max(0, p.diveTimer - dt);
    if (p.lastHitTimer > 0) { p.lastHitTimer -= dt; if (p.lastHitTimer <= 0) p.lastHitBy = null; }

    if (p.status !== 'normal') {
      p.statusTimer -= dt;
      if(p.status==='knockdown' && p.statusTimer<=p.fallDuration*.70 && p.statusTimer+dt>p.fallDuration*.70)spawnSnow(p.x,p.y,9,71,22);
      if (p.statusTimer <= 0) {
        const wasDown = p.status === 'knockdown';
        p.status = 'normal'; p.tumbleSpin = 0;
        if (wasDown) p.protectTimer = Math.max(p.protectTimer, CFG.check.protectionDurationSec);
      }
    }

    if (p.lungeTimer > 0) {
      p.lungeTimer -= dt;
      if (p.lungeTimer <= 0 && !p.lungeHit && p.lungeTier >= 2 && p.status === 'normal') {
        p.status = 'vulnerable'; p.statusTimer = CFG.check.missVulnerableDurationSec;
        if (p === selected) setNotice('MISSED!', 0.48);
      }
    }

    let dx = 0, dy = 0, top = 0, wantSprint = false;
    const isGoalieSprawled = p.role === 'goalie' && p.gk && (p.gk.state === 'SPRAWLED' || p.gk.state === 'DIVE_LEFT' || p.gk.state === 'DIVE_RIGHT');
    if (p.status === 'knockdown' || p.diveTimer > 0 || isGoalieSprawled) {
      if (p.role === 'goalie' && AI) AI.steerPlayer(p, aiCtx, dt);
      const slide = Math.exp(-3.1 * dt);
      p.vx *= slide; p.vy *= slide; p.sprinting = false;
    } else {
      const humanControlled = isHumanControlledSkater(p);
      let drainingSprint = false;
      let goalieAngleOverride = null;
      if (humanControlled) {
        // Apply human input EXCLUSIVELY (analogue skating speed; NO joystick sprint triggers)
        [dx, dy] = control();
        // Keep the planned run through the control switch. A new stick direction takes priority.
        const run=puck.receivePlan;
        if(run && puck.passTarget===p && puck.state===PUCK_STATES.PASS_IN_TRANSIT){
          const input=len(dx,dy);
          if(input>.22 && len(dx-run.ix,dy-run.iy)>.46 && !oneTimerBuffer.active) puck.receivePlan=null;
          else {
            const rx=run.x-p.x,ry=run.y-p.y;
            const remaining=len(puck.x-run.x,puck.y-run.y);
            const eta=clamp(remaining/Math.max(120,len(puck.vx,puck.vy)),.09,.85);
            const cap=CFG.skating.selectedBaseSpeed;
            let vx=rx/eta*.79+run.svx*.21,vy=ry/eta*.79+run.svy*.21;
            const scale=Math.max(cap,len(vx,vy));
            const blend=passPrefs.passAssist==='semi'?.55:(input<.2||oneTimerBuffer.active?.99:.88);
            dx+=(vx/scale-dx)*blend;dy+=(vy/scale-dy)*blend;
          }
        }
        const joyMag = len(dx, dy);

        // Dedicated SPRINT button (or desktop Shift); persists across possession & player switches
        const touchSprintHeld = sprintInput.active && !sprintInput.slidToPrimary;
        const shiftSprint = keys.has('shift');
        const sprintIntent = (touchSprintHeld || shiftSprint) && !(puck.receivePlan && puck.passTarget===p);
        const canSprintNow = p.status === 'normal' && p.lungeTimer <= 0 && joyMag > 0.01;
        wantSprint = sprintIntent && canSprintNow;
        drainingSprint = wantSprint;
        top = CFG.skating.selectedBaseSpeed * (puck.owner === p ? CFG.skating.puckCarrierSpeedFactor : 1);
      } else {
        // Apply AI instructions EXCLUSIVELY (all opponents, teammates, and goalkeepers)
        const ai = Training.passing()&&p.role==='skater'
          ? {tx:Math.min(p.x+95,520),ty:p.y,mult:.45,wantSprint:false}
          : AI ? AI.steerPlayer(p, aiCtx, dt) : { tx: p.x, ty: p.y, mult: 0, wantSprint: false };
        if (ai && typeof ai.angleOverride === 'number') goalieAngleOverride = ai.angleOverride;
        const ax = ai.tx - p.x, ay = ai.ty - p.y, al = len(ax, ay);
        dx = al > 3 ? ax / al : 0; dy = al > 3 ? ay / al : 0;
        wantSprint = ai.wantSprint && len(dx, dy) > 0.1 && !p.chargeMode && p.lungeTimer <= 0 && p.status === 'normal';
        drainingSprint = wantSprint;
        const base = p.role === 'goalie'
          ? (p.team === OPPONENT_TEAM_ID ? CFG.skating.goalieEnemyBaseSpeed : CFG.skating.goalieAllySpeed)
          : (p.team === HUMAN_TEAM_ID ? CFG.skating.aiAllyBaseSpeed : CFG.skating.aiEnemyBaseSpeed);
        top = base * ai.mult * (puck.owner === p && p.role === 'skater' ? CFG.skating.puckCarrierSpeedFactor : 1);
      }

      if(p.role==="skater")top*=Squad.shift(p,dt)*League.mod(p.team,0)*Squad.mod(p,0);
      // Progressive movement slowdown while charging (up to -25% at max charge)
      if (p.chargeMode) {
        const slowdown = 1 - clamp(p.chargeRatio || 0, 0, 1) * (1 - CFG.skating.chargeMinSpeedFactor);
        top *= slowdown;
      }
      // Zero movement penalty during automatic poke checks (speedFactor = 1.00)
      if (p.pokeTimer > 0) top *= CFG.poke.speedFactor;
      if (p.status === 'stumble') top *= 0.55;
      if (p.status === 'vulnerable') top *= 0.62;

      const canSprint = p.role === 'skater' && !p.sprintLocked && p.stamina > 0;
      p.sprinting = wantSprint && canSprint;
      if (p.sprinting) {
        // Single 1.35x speed cap (never stacks bonuses)
        top *= CFG.skating.sprintMultiplier * (p.stamina < CFG.stamina.lowThreshold ? CFG.stamina.lowSprintSpeedPenalty : 1);
        if (drainingSprint) spendStamina(p, CFG.stamina.drainSprintPerSec * dt);
      } else if (p.role === 'skater' && p.staminaDelay <= 0 && p.stamina < CFG.stamina.max) {
        const rate = len(p.vx, p.vy) < CFG.stamina.stationarySpeedThreshold ? CFG.stamina.recoverStationaryPerSec : CFG.stamina.recoverSkatingPerSec;
        p.stamina = Math.min(CFG.stamina.max, p.stamina + rate * dt);
        if (p.sprintLocked && p.stamina >= CFG.stamina.sprintRestoreThreshold) p.sprintLocked = false;
      }

      const baseAccel = p.role === 'goalie'
        ? CFG.goalie.skating.lateralAccel
        : (humanControlled ? CFG.skating.accelSelected : CFG.skating.accelAI);
      const accel = baseAccel * (p.sprinting ? CFG.skating.sprintAccelMultiplier : 1);
      const smooth = 1 - Math.exp(-accel * dt);
      p.vx += (dx * top - p.vx) * smooth; p.vy += (dy * top - p.vy) * smooth;
      const dl = len(dx, dy);
      if (dl > 0.1) { p.fx = dx / dl; p.fy = dy / dl; }
      const targetAngle = p.role === 'goalie'
        ? (goalieAngleOverride !== null ? goalieAngleOverride : (p.team === OPPONENT_TEAM_ID ? Math.PI : 0))
        : Math.atan2(p.fy, p.fx);
      const turnRate = p.role === 'goalie' ? 12 : CFG.skating.turnRate * (p.sprinting ? CFG.skating.sprintTurnFactor : 1);
      p.angle += Math.atan2(Math.sin(targetAngle - p.angle), Math.cos(targetAngle - p.angle)) * Math.min(1, dt * turnRate);
    }

    p.x += p.vx * dt; p.y += p.vy * dt;
    handleBoardCollision(p);
    // Animation envelope only. Release pressure without snapping the legs closed.
    if(p.role==='skater'){
      const drive=p.status==='normal'?clamp(len(dx,dy)*top/105,0,1):0;
      const old=p.drive||0;
      p.drive=old+(drive-old)*(1-Math.exp(-dt*(drive>old?18:10)));
    }
    // Slightly faster stride frequency while sprinting
    p.phase += dt * len(p.vx, p.vy) * (p.sprinting ? 0.088 : 0.07);

    if(addMark)cutIce(p,crowdTime);
    if (addMark && len(p.vx, p.vy) > 60) {
      if (p === selected || p.sprinting) {
        const count = p.sprinting ? 2 : 1;
        for (let sp = 0; sp < count; sp++) {
          spawnParticle(
            p.x + (Math.random() - 0.5) * 14, p.y + (Math.random() - 0.5) * 14, 1,
            -p.vx * (p.sprinting ? 0.14 : 0.08), -p.vy * (p.sprinting ? 0.14 : 0.08),
            p.sprinting ? 22 : 16, p.sprinting ? 0.34 : 0.28, 2, p.sprinting ? '#dcffeb' : '#f1fbf9'
          );
        }
      }
    }

    if (p.role === 'skater' && p.stamina < CFG.stamina.lowThreshold && p.status === 'normal') {
      p.fatiguePuffClock += dt;
      if (p.fatiguePuffClock > 0.65) {
        p.fatiguePuffClock = 0;
        spawnParticle(p.x + p.fx * 6, p.y + p.fy * 6, 32, p.fx * 12, p.fy * 12, 14, 0.45, 2, '#ffffffaa');
      }
    }
  }

  // Active check lunge collisions & regular skater separation
  for (let i = 0; i < players.length; i++) {
    for (let j = i + 1; j < players.length; j++) {
      const a = players[i], b = players[j];
      const dx = b.x - a.x, dy = b.y - a.y, l = len(dx, dy) || 0.1;

      if (a.team !== b.team) {
        const hitRadA = a.lungeTier >= 2 ? CFG.check.hitRadiusHeavy : CFG.check.hitRadiusBase;
        const hitRadB = b.lungeTier >= 2 ? CFG.check.hitRadiusHeavy : CFG.check.hitRadiusBase;
        if (a.lungeTimer > 0 && !a.lungeHit && l < hitRadA) { a.lungeHit = true; applyCheckImpact(a, b); }
        if (b.lungeTimer > 0 && !b.lungeHit && l < hitRadB) { b.lungeHit = true; applyCheckImpact(b, a); }
      }

      if (l < CFG.rink.playerCollisionRadius) {
        const r = (CFG.rink.playerCollisionRadius - l) * 0.5, ux = dx / l, uy = dy / l;
        a.x -= ux * r; a.y -= uy * r; b.x += ux * r; b.y += uy * r;
        // v2.6.2: Ordinary skater overlap ONLY separates bodies — NO proximity auto-steal ping-pong!
      }
    }
  }

  // Automatic stick tackling (poke check) for eligible approaching defenders (human & AI)
  tryAutoPokeChecks(dt);

  // Authoritative puck update (never overwrites a transfer from the same tick)
  if (puck.owner) {
    if (puck.owner.status === 'knockdown') {
      releasePuck(puck.owner, puck.owner.x + puck.owner.fx * 28, puck.owner.y + puck.owner.fy * 28, 70, null, 'knockdown_drop');
    } else {
      updatePuckAttachment(dt, false);
    }
  } else if (!puck.transferredThisTick) {
    updatePuckSwept(dt,keeperMotion);
  }

  // Intelligent automatic player switching & next-switch indicator
  if(!Training.active())autoSwitchCheck(dt, false);
  nextSwitchCandidate = computeNextSwitchCandidate();

  if (selected && selected.stamina >= CFG.stamina.max - 0.1) {
    staminaFullClock += dt;
    if (staminaFullClock >= CFG.stamina.fadeDelayFullSec) staminaBarAlpha = Math.max(0, staminaBarAlpha - dt * 2.8);
  } else { staminaFullClock = 0; staminaBarAlpha = 1; }

  while(marks.length && crowdTime-marks[0].t>18)marks.shift();
  for (let i = 0; i < particlePool.length; i++) {
    const pt = particlePool[i];
    if (pt.life <= 0) continue;
    pt.x += pt.vx * dt; pt.y += pt.vy * dt;
    pt.z = Math.max(0, pt.z + pt.vz * dt);
    pt.vz -= 95 * dt;
    pt.life -= dt;
  }
  updateHud();
}

let pageSuspended=false, pausedDrawn=false, nextDraw=0, renderStep=0;
window.addEventListener('resize',()=>{pausedDrawn=false;nextDraw=0});

function frame(t) {
  if(pageSuspended){last=0;requestAnimationFrame(frame);return}
  let dt = last ? Math.min((t - last) / 1000, 0.2) : 0;
  last = t;
  while (dt > 0) { const step = Math.min(dt, 1 / 60); update(step); dt -= step; }
  const isMenuIdle = state === STATES.LOCKER || state === STATES.SEASON || state === STATES.CUP || state === STATES.MAIN_MENU || state === STATES.MATCH_SETUP || (state === STATES.SETTINGS && prevState === STATES.MAIN_MENU) || (state === STATES.HOW_TO_PLAY && prevState === STATES.MAIN_MENU) || (state === STATES.EXIT_CONFIRMATION && prevState === STATES.MAIN_MENU);
  const lowPerf=!!REND.isLowPerf?.();
  // Sample actual gameplay callbacks, never the deliberately throttled menu or drawing rate.
  const live=inMatch(), highlights=!!window.SlapshotV4?.isHighlightPlaying?.();
  if(live && !highlights && !lowPerf){
    const elapsed=t-window._v4PrevT;
    window._v4PrevT=t;
    if(elapsed>2 && elapsed<120){
      window._v4AvgMs=(window._v4AvgMs||16.67)*.92+elapsed*.08;
      window.SlapshotV43?.reportFrameMs?.(window._v4AvgMs);
    }
  }else {window._v4PrevT=undefined;window._v4AvgMs=16.67}
  const freeze=state===STATES.PAUSED&&!highlights&&!Squad.active();
  if(freeze&&pausedDrawn){requestAnimationFrame(frame);return}
  pausedDrawn=freeze;
  if(live||highlights){
    const step=1000/(lowPerf?30:60);
    if(step!==renderStep || t-nextDraw>step){nextDraw=t;renderStep=step}
    if(t+1<nextDraw){requestAnimationFrame(frame);return}
    nextDraw+=step;
  }else{
    renderStep=0;
  }
  if(!live&&!highlights&&!freeze){
    const limit=state===STATES.MAIN_MENU||state===STATES.MATCH_SETUP||state===STATES.LOCKER||Squad.active()||
      (state===STATES.MATCH_RESULTS&&!$('#honoursPane').hidden)?(lowPerf?48:32):(lowPerf?125:86);
    if(t-idleFrame<limit){requestAnimationFrame(frame);return}
    idleFrame=t;
  }else idleFrame=-Infinity;
  const showHudIndicators = isLive() || state === STATES.PAUSED;
  if(showHudIndicators)window.SlapshotV4?.syncChargePill?.(true);
  else window.SlapshotV4?.syncChargePill?.(false);
  const passGuide = (passPrefs.passGuide && passCharge.active && !passCharge.cancelled && passCharge.previewPlan && passCharge.previewPlan.previewPoints)
    ? { points: passCharge.previewPlan.previewPoints, isBank: !!passCharge.previewPlan.isBank }
    : null;
  const animTime=comfort.motion&&!inMatch()?0:t/1000;
  const hlFrame = window.SlapshotV4?.getHighlightFrame?.(t);
  if (hlFrame) {
    const disc = hlFrame.puck;
    REND.renderFrame({
      highlightFocus:hlFrame.focus,impact:hlFrame.impact,diagnostics:hlFrame.diagnostics,
      official: hlFrame.official || official(),
      crowd: hlFrame.crowd || crowdState(),
      players: hlFrame.players,
      puck: disc,
      selected: null,
      nextSwitchCandidate: null,
      marks,
      particles: [],
      closeUp: false,
      shakeMag: 0, shakeX: 0, shakeY: 0,
      effects,
      cameraShakeEnabled: false,
      comfort,
      staminaBarAlpha: 0,
      selectPulseRatio: 0,
      showHudIndicators: false,
      isMenuIdle: false,
      passGuide: null,
      humanTeamId: HUMAN_TEAM_ID,
      replay: true
    }, hlFrame.clock);
  } else {
  const snowBudget = window._v4AvgMs > 28 ? 0.45 : window._v4AvgMs > 22 ? 0.72 : 1.0;
  const goalLamp = state === STATES.GOAL_CELEBRATION ? (scoringSide === 0 ? 1 : 0) : -1;
  REND.renderFrame({ official:official(),crowd:isMenuIdle?{time:animTime,goal:-1,age:0,hit:1,hitX:0}:crowdState(),
    players, puck, selected, nextSwitchCandidate, marks, particles: particlePool,
    closeUp, shakeMag, shakeX, shakeY, effects, cameraShakeEnabled:cameraShakeEnabled&&!comfort.motion,comfort,
    staminaBarAlpha, selectPulseRatio: selectPulseTimer / CFG.switching.selectPulseSec,
    showHudIndicators, isMenuIdle, passGuide, passPreview:passCharge.active?passCharge.previewPlan:null,
    humanTeamId: HUMAN_TEAM_ID,
    snowBudget, goalLamp,
    overtime: !!overtime,
    surgeTeam: window.SlapshotV42?.getSurgeTeam?.() ?? -1,
    wearEvents: window.SlapshotV42?.getWearEvents?.() || null,
    confetti: window.SlapshotV43?.getConfetti?.() || null,
    ...(state===STATES.GOAL_REPLAY?playback():state===STATES.GOAL_CELEBRATION?celebrate():
       Training.reactionAge()>=0?{players:players.map(p=>keeperFollowThrough(p,Training.reactionAge())),...goalView(Training.reactionAge())}:{})
  }, animTime);
  }
  if(state===STATES.LOCKER)REND.preview($('#gearModel'),players[0],animTime,Locker.preview());
  if(state===STATES.MATCH_SETUP){
    for(const i of [0,1])REND.preview($('#club'+i+' canvas'),Squad.starter(players[i*3]),animTime);
  }
  if(state===STATES.MATCH_RESULTS&&!$('#honoursPane').hidden&&!$('#cupAward').hidden){
    const beat=comfort.motion||reducedMotion?.matches?0:Math.sin(t/260);
    REND.preview($('#winnerA'),players[0],.72+.12*beat,Locker.look(players[0]),.9+.1*beat);
    REND.preview($('#winnerB'),players[1],2.8-.12*beat,Locker.look(players[1]),.9-.1*beat);
  }
  if(Squad.active())REND.preview($('#playerModel'),Squad.preview(players[0],players[2]),animTime,Locker.look(players[0]));
  requestAnimationFrame(frame);
}

// Menu & HUD Wiring
AUDIO.controls();
AUDIO.unlock();
Squad.init();
function showCup(){
  if(FrozenCup.playing())returnToMainMenu();
  FrozenCup.open(difficulty);setState(STATES.CUP);
}
FrozenCup.init({play:level=>{otherLevel=difficulty;difficulty=level;startMatch()},home:returnToMainMenu});
$('#menuCupBtn').onclick=showCup;
function showSeason(profile=false){
 const finished=Season.playing();
 if(finished)returnToMainMenu();
 Season.open(difficulty,profile,finished);setState(STATES.SEASON);
}
Season.init({play:level=>{otherLevel=difficulty;difficulty=level;startMatch()},home:returnToMainMenu});
$('#seasonBtn').onclick=()=>showSeason();
$('#lockerBtn').onclick=()=>{Locker.open();setState(STATES.LOCKER)};
$('#gearBack').onclick=()=>setState(STATES.MAIN_MENU);
$('#careerBtn').onclick=()=>showSeason(true);
$('#viewBracket').onclick=()=>Season.playing()?showSeason():showCup();
$('#menuPlayBtn').onclick = () => openSubMenu(STATES.MATCH_SETUP);
$('#menuDiffBtn').onclick = () => { chooseDifficulty((difficulty + 1) % DIFF_LABELS.length); };
$('#menuSettingsBtn').onclick = () => openSubMenu(STATES.SETTINGS);
$('#menuHowToBtn').onclick = () => openSubMenu(STATES.HOW_TO_PLAY);
$('#menuExitBtn').onclick = () => openSubMenu(STATES.EXIT_CONFIRMATION);

$('#setupDifficulty').onchange = e => { chooseDifficulty(Number(e.target.value)); };
$('#setupBackBtn').onclick = closeSubMenu;
$('#setupStartBtn').onclick = () => {League.chooseVenue();startMatch()};

$('#settingsBtn').onclick = () => openSubMenu(STATES.SETTINGS);
let leaveConfirmAt = 0;
function isLeaveGuarded() {
  return competitive() || !!window.SlapshotV43?.isGauntletPlaying?.();
}
$('#pauseBtn').onclick = () => (state === STATES.PAUSED ? resumeMatch() : pauseMatch());
$('#pauseResumeBtn').onclick = resumeMatch;
$('#lineBtn').onclick=()=>Squad.bench();
$('#pauseRestartBtn').onclick = () => startMatch();
$('#pauseSettingsBtn').onclick = () => openSubMenu(STATES.SETTINGS);
$('#pauseHowToBtn').onclick = () => openSubMenu(STATES.HOW_TO_PLAY);
$('#pauseMainMenuBtn').onclick = () => {
  if (isLeaveGuarded()) {
    const now = performance.now();
    const btn = $('#pauseMainMenuBtn');
    if (now - leaveConfirmAt > 2600) {
      leaveConfirmAt = now;
      if (btn) {
        btn.textContent = 'Tap again to leave';
        btn.classList.add('v44-confirm-leave');
        setTimeout(() => {
          if (performance.now() - leaveConfirmAt >= 2500) {
            leaveConfirmAt = 0;
            btn.classList.remove('v44-confirm-leave');
            btn.textContent = competitive() ? 'Leave fixture' : 'Main Menu';
          }
        }, 2600);
      }
      return;
    }
  }
  leaveConfirmAt = 0;
  returnToMainMenu();
};
$('#pauseExitBtn').onclick = () => openSubMenu(STATES.EXIT_CONFIRMATION);

// Store feedback separately so upgrades retain existing controller and passing profiles.
const comfortKey='pocketpuck.comfort.v1';
const comfort={strength:100,contrast:false,motion:false,flashes:false,legibility:false,layout:null};
const slots=['primary','secondary','sprint'];
const editBox=$('#editBox');
let draft=null,chosenSlot=0,drag=null;
function saveComfort(){
 try{localStorage.setItem(comfortKey,JSON.stringify({...comfort,switchMode,cameraShakeEnabled,hapticsEnabled,closeUp}))}
 catch{$('#saveWarning').hidden=false}
}
function refreshComfort(){
 $('#switchModeSelect').value=switchMode;
 $('#camToggle').textContent=closeUp?'Full rink':'Close up';
 for(const [id,on] of Object.entries({shakeToggle:cameraShakeEnabled,hapticsToggle:hapticsEnabled,
  contrastToggle:comfort.contrast,motionToggle:comfort.motion,flashesToggle:comfort.flashes})){
  const btn=$('#'+id);btn.textContent=on?'On':'Off';btn.classList.toggle('active',on);
  btn.setAttribute('aria-pressed',String(on));
 }
 $('#strength').value=comfort.strength;
 $('#strengthValue').textContent=comfort.strength+'%';
 $('#strength').disabled=!hapticsEnabled;
 document.body.classList.toggle('lowMotion',comfort.motion);
 document.body.classList.toggle('lowFlash',comfort.flashes);
 document.body.classList.toggle('v44-high-legibility',!!comfort.legibility);
 window.SlapshotV44?.syncSettingsUi?.();
 if(!cameraShakeEnabled||comfort.motion){shakeMag=shakeX=shakeY=0}
}
function loadComfort(){
 try{
  const data=JSON.parse(localStorage.getItem(comfortKey)||'{}');
  for(const k of ['contrast','motion','flashes','legibility'])comfort[k]=data[k]===true;
  if(Number.isFinite(data.strength))comfort.strength=clamp(data.strength,10,100);
  if(['auto','semi','manual'].includes(data.switchMode))switchMode=data.switchMode;
  cameraShakeEnabled=data.cameraShakeEnabled!==false;
  hapticsEnabled=data.hapticsEnabled!==false;
  closeUp=data.closeUp===true;
  if(Array.isArray(data.layout)&&data.layout.length===3&&data.layout.every(p=>p&&
    [p.x,p.y,p.size].every(Number.isFinite)&&p.size>=.75&&p.size<=1.3))
    comfort.layout=data.layout;
 }catch{}
 refreshComfort();
}
for(const name of ['contrast','motion','flashes']){
 $('#'+name+'Toggle').onclick=()=>{comfort[name]=!comfort[name];refreshComfort();saveComfort()};
}
$('#strength').oninput=e=>{comfort.strength=Number(e.target.value);refreshComfort();saveComfort()};
$('#strength').onchange=()=>haptic(55,240);
$('#camToggle').onclick=()=>{closeUp=!closeUp;refreshComfort();saveComfort()};
$('#switchModeSelect').onchange=e=>{switchMode=e.target.value;manualSwitchLockTimer=0;saveComfort()};
$('#shakeToggle').onclick=()=>{cameraShakeEnabled=!cameraShakeEnabled;refreshComfort();saveComfort()};
$('#hapticsToggle').onclick=()=>{hapticsEnabled=!hapticsEnabled;refreshComfort();saveComfort();haptic(20,120)};

// Coordinates are fractions of the screen measured from the action-side edge and bottom.
function padView(){
 const w=window.innerWidth,h=window.innerHeight;
 const mirror=controlPrefs.leftHanded;
 const inset=getComputedStyle(document.documentElement);
 const edge=Math.max(18,parseFloat(inset.getPropertyValue(mirror?'--safeL':'--safeR'))||0);
 const bottom=Math.max(16,parseFloat(inset.getPropertyValue('--safeB'))||0);
 const scale=controlPrefs.scale*((w<=600||h<=430)?.88:1);
 return {w,h,mirror,edge,bottom,scale,ox:controlPrefs.offsetX*(mirror?1:-1),oy:controlPrefs.offsetY};
}
function originalLayout(v){
 return [[50,50],[81,139],[146,52]].map(([x,y])=>({x:(v.edge+x*v.scale)/v.w,y:(v.bottom+y*v.scale)/v.h,size:1}));
}
function padGeometry(layout,v){
 const {w,h,edge,bottom,scale,ox,oy}=v;
 // Keep the full hit area on screen. Search outward if a resize or rotated phone
 // puts two targets on top of one another.
 for(let factor=1;factor>.39;factor-=.06){
  const out=[];
  for(let i=0;i<3;i++){
   const p=layout[i],base=i===0?90:76;
   const diameter=Math.max(44,base*p.size*scale*factor),r=diameter/2;
   const minX=edge-10+r,maxX=w*.49-r,minY=bottom-8+r,maxY=h-63-r;
   if(minX>maxX||minY>maxY)break;
   const x=clamp(p.x*w+ox,minX,maxX),y=clamp(p.y*h+oy,minY,maxY);
   const free=(a,b)=>out.every(q=>Math.hypot(q.x-a,q.y-b)>=q.r+r+6);
   let best=null;
   if(free(x,y))best={x,y};
   else{
    let dist=Infinity;
    for(let a=minX;a<=maxX;a+=5)for(let b=minY;b<=maxY;b+=5){
     const d=(a-x)**2+(b-y)**2;
     if(d<dist&&free(a,b)){best={x:a,y:b};dist=d}
    }
   }
   if(!best)break;
   out.push({...best,r,scale:diameter/base});
  }
  if(out.length===3)return out;
 }
 return null;
}
function positionPad(){
 const layout=draft||comfort.layout,v=padView(),points=layout&&padGeometry(layout,v);
 $('#touchActions').classList.toggle('customPad',!!points);
 slots.forEach((id,i)=>{
  const el=draft?$('#edit'+i):$('.'+id+'-slot');
  if(!points){el.style.cssText='';return}
  const q=points[i];
  el.style.left=(v.mirror?q.x:v.w-q.x)+'px';
  el.style.bottom=q.y+'px';
  el.style.transform='translate(-50%,50%) scale('+q.scale+')';
 });
 if(draft){
  $('#keepPad').disabled=!points;
  $('#padStatus').textContent=points?'Drag each button. Select one to resize.':'Turn your phone to landscape';
 }
}
function selectPad(i){
 chosenSlot=i;
 slots.forEach((_,k)=>$('#edit'+k).setAttribute('aria-pressed',String(k===i)));
 $('#sizePad').value=Math.round(draft[i].size*100);
 $('#sizeLabel').textContent=['Shoot','Pass','Sprint'][i]+' '+$('#sizePad').value+'%';
}
function closePad(save=false){
 if(save){comfort.layout=draft;saveComfort()}
 draft=drag=null;editBox.hidden=true;$('#settingsOverlay').inert=false;
 positionPad();$('#editPad').focus({preventScroll:true});
}
$('#editPad').onclick=()=>{
 draft=comfort.layout?comfort.layout.map(p=>({...p})):originalLayout(padView());
 editBox.hidden=false;$('#settingsOverlay').inert=true;selectPad(0);positionPad();$('#edit0').focus();
};
$('#keepPad').onclick=()=>closePad(true);
$('#cancelPad').onclick=()=>closePad();
$('#defaultPad').onclick=()=>{draft=originalLayout(padView());selectPad(0);positionPad()};
$('#sizePad').oninput=e=>{draft[chosenSlot].size=Number(e.target.value)/100;selectPad(chosenSlot);positionPad()};
slots.forEach((_,i)=>{
 const el=$('#edit'+i);
 el.onclick=()=>selectPad(i);
 el.onpointerdown=e=>{
  if(drag)return;
  selectPad(i);const box=el.getBoundingClientRect();
  drag={id:e.pointerId,x:box.left+box.width/2-e.clientX,y:box.top+box.height/2-e.clientY};
  el.setPointerCapture(e.pointerId);
 };
 el.onpointermove=e=>{
  if(drag?.id!==e.pointerId)return;
  const v=padView(),x=e.clientX+drag.x;
  draft[i].x=clamp(((v.mirror?x:v.w-x)-v.ox)/v.w,0,.5);
  draft[i].y=clamp((v.h-e.clientY-drag.y-v.oy)/v.h,0,1);
  positionPad();
 };
 el.onlostpointercapture=el.onpointercancel=el.onpointerup=e=>{if(drag?.id===e.pointerId)drag=null};
 el.onkeydown=e=>{
  if(!e.key.startsWith('Arrow'))return;
  e.preventDefault();selectPad(i);
  const v=padView();
  draft[i].x+=((e.key==='ArrowLeft')-(e.key==='ArrowRight'))*(v.mirror?-4:4)/v.w;
  draft[i].y+=((e.key==='ArrowUp')-(e.key==='ArrowDown'))*4/v.h;
  positionPad();
 };
});
window.addEventListener('resize',positionPad);
const passAssistSel = $('#passAssistSelect');
if (passAssistSel) {
  passAssistSel.onchange = e => {
    passPrefs.passAssist = e.target.value;
    savePassPrefs(); applyPassPrefs();
  };
}
const bankPassBtn = $('#bankPassToggle');
if (bankPassBtn) {
  bankPassBtn.onclick = () => {
    passPrefs.bankPassAssist = !passPrefs.bankPassAssist;
    savePassPrefs(); applyPassPrefs();
  };
}
const passGuideBtn = $('#passGuideToggle');
if (passGuideBtn) {
  passGuideBtn.onclick = () => {
    passPrefs.passGuide = !passPrefs.passGuide;
    savePassPrefs(); applyPassPrefs();
  };
}
const joyModeSel = $('#joyModeSelect');
if (joyModeSel) {
  joyModeSel.onchange = e => { controlPrefs.joyMode = e.target.value; saveControlPrefs(); applyControlPrefs(); };
}
const joySizeSl = $('#joySizeSlider');
if (joySizeSl) {
  joySizeSl.oninput = e => { controlPrefs.joySize = Number(e.target.value) / 100; saveControlPrefs(); applyControlPrefs(); };
}
const joySensSl = $('#joySensitivitySlider');
if (joySensSl) {
  joySensSl.oninput = e => { controlPrefs.joySensitivity = Number(e.target.value) / 100; saveControlPrefs(); applyControlPrefs(); };
}
const joyDzSl = $('#joyDeadZoneSlider');
if (joyDzSl) {
  joyDzSl.oninput = e => { controlPrefs.joyDeadZone = Number(e.target.value) / 100; saveControlPrefs(); applyControlPrefs(); };
}
const joyActSl = $('#joyActivationSlider');
if (joyActSl) {
  joyActSl.oninput = e => { controlPrefs.joyActivation = Number(e.target.value) / 100; saveControlPrefs(); applyControlPrefs(); };
}
const joyOpSl = $('#joyOpacitySlider');
if (joyOpSl) {
  joyOpSl.oninput = e => { controlPrefs.joyOpacity = Number(e.target.value) / 100; saveControlPrefs(); applyControlPrefs(); };
}
const resetJoyBtn = $('#resetJoystickBtn');
if (resetJoyBtn) {
  resetJoyBtn.onclick = () => resetJoystickPrefs();
}
const ctrlPresetSel = $('#ctrlPresetSelect');
if (ctrlPresetSel) {
  ctrlPresetSel.onchange = e => {
    const key = e.target.value;
    const p = CONTROL_PRESETS[key] || CONTROL_PRESETS.default;
    comfort.layout=null;saveComfort();
    Object.assign(controlPrefs, p, { preset: key, leftHanded: controlPrefs.leftHanded });
    saveControlPrefs(); applyControlPrefs();
  };
}
const lhToggle = $('#leftHandedToggle');
if (lhToggle) {
  lhToggle.onclick = () => {
    controlPrefs.leftHanded = !controlPrefs.leftHanded;
    saveControlPrefs(); applyControlPrefs();
  };
}
const scSlider = $('#ctrlScaleSlider');
if (scSlider) {
  scSlider.oninput = e => { controlPrefs.scale = Number(e.target.value) / 100; saveControlPrefs(); applyControlPrefs(); };
}
const opSlider = $('#ctrlOpacitySlider');
if (opSlider) {
  opSlider.oninput = e => { controlPrefs.opacity = Number(e.target.value) / 100; saveControlPrefs(); applyControlPrefs(); };
}
const oxSlider = $('#ctrlOffsetXSlider');
if (oxSlider) {
  oxSlider.oninput = e => { controlPrefs.offsetX = Number(e.target.value); saveControlPrefs(); applyControlPrefs(); };
}
const oySlider = $('#ctrlOffsetYSlider');
if (oySlider) {
  oySlider.oninput = e => { controlPrefs.offsetY = Number(e.target.value); saveControlPrefs(); applyControlPrefs(); };
}
const resetCtrlBtn = $('#resetControlsBtn');
if (resetCtrlBtn) {
  resetCtrlBtn.onclick = () => resetControlPrefs();
}
const sfxSlider = $('#sfxVolumeSlider');
if (sfxSlider) {
  let initVol = Math.round(CFG.audio.defaultSfxVolume * 100);
  try{const old=localStorage.getItem('pocketpuck.sfx');if(old!==null&&Number.isFinite(+old))initVol=clamp(+old,0,100)}catch{}
  $('#sfxVolumeVal').textContent=initVol+'%';
  sfxSlider.value = String(initVol);
  AUDIO.setVolume(initVol/100);
  sfxSlider.oninput = e => {
    const v = Number(e.target.value);
    AUDIO.unlock();
    AUDIO.setVolume(v / 100);
    try{localStorage.setItem('pocketpuck.sfx',String(v))}catch{}
    const valEl = $('#sfxVolumeVal');
    if (valEl) valEl.textContent = v + '%';
  };
}
$('#settingsDifficulty').onchange = e => { chooseDifficulty(Number(e.target.value)); };
$('#settingsBackBtn').onclick = closeSubMenu;
$('#howToBackBtn').onclick = closeSubMenu;

$('#finishPlayAgainBtn').onclick = () => Season.playing()?showSeason():FrozenCup.playing()?showCup():startMatch();
$('#finishMainMenuBtn').onclick = returnToMainMenu;
$('#finishExitBtn').onclick = () => openSubMenu(STATES.EXIT_CONFIRMATION);

$('#exitCancelBtn').onclick = closeSubMenu;
$('#exitConfirmBtn').onclick = exitGame;

// Prevent context menu / long-press popup interfering during touch gameplay
document.addEventListener('contextmenu', e => {
  if (isLive()) e.preventDefault();
});

// Keyboard Input
window.addEventListener('keydown', e => {
  AUDIO.unlock();
  const k = e.key.toLowerCase();
  if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' ', 'w', 'a', 's', 'd', 'e', 'shift', 'escape'].includes(k)) {
    if(k!=='escape'&&(draft||['SELECT','INPUT'].includes(e.target?.tagName)))return;
    e.preventDefault();
    keys.add(k);
    if (!e.repeat) {
      if (k === ' ' && isLive()) beginPrimaryAction('key', null);
      if (k === 'e' && !tapDraw() && isLive()) beginSecondaryAction('key', null);
      if (k === 'escape') handleAndroidBack();
    }
  }
});
window.addEventListener('keyup', e => {
  const k = e.key.toLowerCase();
  keys.delete(k);
  if (k === ' ') releasePrimaryAction('key', null);
  if (k === 'e') releaseSecondaryAction('key', null);
});
window.addEventListener('blur', () => handleAppPause());
document.addEventListener('visibilitychange', () => { last = 0; pageSuspended=document.hidden; if (document.hidden) handleAppPause(); });

// Interactive Live Preview Pad inside Settings
const joyPreview = {
  pointerId: null,
  active: false,
  centerX: 0,
  centerY: 0,
  restX: 0,
  restY: 0,
  visibleRadius: 28,
  activationRadius: 50,
};

function syncJoyPreview() {
  const pad = $('#joyPreviewPad'), base = $('#joyPreviewBase'), act = $('#joyPreviewActRing'),
    dead = $('#joyPreviewDeadRing'), knobEl = $('#joyPreviewKnob'), readout = $('#joyPreviewReadout');
  if (!pad || !base || !act || !knobEl) return;
  const baseDia = clamp(44 * controlPrefs.joySize, 32, 74);
  const knobDia = clamp(20 * controlPrefs.joySize, 15, 34);
  const actDia = clamp(baseDia * controlPrefs.joyActivation, baseDia, 126);
  const deadDia = Math.max(0, baseDia * controlPrefs.joyDeadZone);
  joyPreview.visibleRadius = baseDia * 0.5;
  joyPreview.activationRadius = actDia * 0.5;

  base.style.width = baseDia.toFixed(1) + 'px';
  base.style.height = baseDia.toFixed(1) + 'px';
  base.style.opacity = String(controlPrefs.joyOpacity.toFixed(2));
  act.style.width = actDia.toFixed(1) + 'px';
  act.style.height = actDia.toFixed(1) + 'px';
  if (dead) {
    dead.style.width = deadDia.toFixed(1) + 'px';
    dead.style.height = deadDia.toFixed(1) + 'px';
    dead.style.display = deadDia >= 2 ? 'block' : 'none';
  }
  knobEl.style.width = knobDia.toFixed(1) + 'px';
  knobEl.style.height = knobDia.toFixed(1) + 'px';
  if (!joyPreview.active) {
    base.style.left = '50%';
    base.style.top = '50%';
    base.classList.remove('active');
    knobEl.style.transform = '';
    if (readout) readout.textContent = 'Speed 0%';
  }
}

(function wireJoyPreviewPad() {
  const pad = $('#joyPreviewPad'), base = $('#joyPreviewBase'), knobEl = $('#joyPreviewKnob'), readout = $('#joyPreviewReadout');
  if (!pad || !base || !knobEl) return;
  function updatePreview(cx, cy) {
    const padRect = pad.getBoundingClientRect();
    let dx = cx - joyPreview.centerX, dy = cy - joyPreview.centerY;
    let dist = len(dx, dy);
    const visR = joyPreview.visibleRadius || 28;
    if (controlPrefs.joyMode === 'floating' && dist > visR && dist > 0.001) {
      joyPreview.centerX = clamp(cx - (dx / dist) * visR, padRect.left + 12, padRect.right - 12);
      joyPreview.centerY = clamp(cy - (dy / dist) * visR, padRect.top + 12, padRect.bottom - 12);
      dx = cx - joyPreview.centerX; dy = cy - joyPreview.centerY; dist = len(dx, dy);
      base.style.left = (joyPreview.centerX - padRect.left).toFixed(1) + 'px';
      base.style.top = (joyPreview.centerY - padRect.top).toFixed(1) + 'px';
    }
    const rawNorm = dist / visR;
    const strength = evalStickCurve(rawNorm);
    const knobMax = Math.max(8, visR * 0.88);
    const sc = dist > knobMax && dist > 0.001 ? knobMax / dist : 1;
    knobEl.style.transform = 'translate(' + (dx * sc).toFixed(1) + 'px,' + (dy * sc).toFixed(1) + 'px)';
    if (readout) readout.textContent = 'Speed ' + Math.round(strength * 100) + '%';
  }
  pad.addEventListener('pointerdown', e => {
    e.preventDefault();
    if (joyPreview.pointerId !== null) return;
    syncJoyPreview();
    const padRect = pad.getBoundingClientRect();
    const rx = padRect.left + padRect.width * 0.5;
    const ry = padRect.top + padRect.height * 0.5;
    const dRest = len(e.clientX - rx, e.clientY - ry);
    if (controlPrefs.joyMode !== 'floating' && dRest > joyPreview.activationRadius) return;
    joyPreview.pointerId = e.pointerId;
    joyPreview.active = true;
    joyPreview.restX = rx;
    joyPreview.restY = ry;
    if (controlPrefs.joyMode === 'floating') {
      joyPreview.centerX = e.clientX;
      joyPreview.centerY = e.clientY;
    } else if (controlPrefs.joyMode === 'hybrid' && dRest > joyPreview.visibleRadius && dRest > 0.001) {
      const off = joyPreview.visibleRadius * CFG.controls.hybridCenterOffsetRatio;
      joyPreview.centerX = e.clientX - ((e.clientX - rx) / dRest) * off;
      joyPreview.centerY = e.clientY - ((e.clientY - ry) / dRest) * off;
    } else {
      joyPreview.centerX = rx;
      joyPreview.centerY = ry;
    }
    base.style.left = (joyPreview.centerX - padRect.left).toFixed(1) + 'px';
    base.style.top = (joyPreview.centerY - padRect.top).toFixed(1) + 'px';
    base.classList.add('active');
    try { pad.setPointerCapture(e.pointerId); } catch (_) {}
    updatePreview(e.clientX, e.clientY);
  });
  pad.addEventListener('pointermove', e => {
    if (joyPreview.active && e.pointerId === joyPreview.pointerId) updatePreview(e.clientX, e.clientY);
  });
  const endPreview = e => {
    if (!joyPreview.active || e.pointerId !== joyPreview.pointerId) return;
    joyPreview.pointerId = null;
    joyPreview.active = false;
    syncJoyPreview();
  };
  pad.addEventListener('pointerup', endPreview);
  pad.addEventListener('pointercancel', endPreview);
  pad.addEventListener('lostpointercapture', endPreview);
})();

// Responsive Analogue Joystick (stationary capture zone + continuous global tracking + Fixed/Floating/Hybrid)
const stickZone = $('#stickZone'), stickZoneHit = $('#stickZoneHit'), stick = $('#stick'), knob = $('#knob');
const primaryBtn = $('#actionPrimary'), secondaryBtn = $('#actionSecondary'), sprintBtn = $('#actionSprint');

function isPointInsideRect(x, y, rect, pad = 0) {
  return x >= rect.left - pad && x <= rect.right + pad && y >= rect.top - pad && y <= rect.bottom + pad;
}

function isProtectedUITouch(e) {
  if (e.target && typeof e.target.closest === 'function') {
    if (e.target.closest('.touch, .hud-icon, .overlay, button, select, input')) return true;
  }
  const checkEls = [primaryBtn, secondaryBtn, sprintBtn, $('#settingsBtn'), $('#pauseBtn')];
  for (let i = 0; i < checkEls.length; i++) {
    const el = checkEls[i];
    if (!el) continue;
    const r = el.getBoundingClientRect();
    if (r.width > 0 && r.height > 0 && isPointInsideRect(e.clientX, e.clientY, r, i < 3 ? 10 : 4)) {
      return true;
    }
  }
  return false;
}

function updateStickVisuals(dx, dy, dist, visR, strength) {
  const knobMax = Math.max(12, visR * 0.88);
  const sc = dist > knobMax && dist > 0.001 ? knobMax / dist : 1;
  if (knob) {
    knob.style.transform = 'translate3d(' + (dx * sc).toFixed(1) + 'px,' + (dy * sc).toFixed(1) + 'px,0)';
  }
  if (stick && stick.style) {
    if (dist > 0.5) {
      const angDeg = Math.atan2(dy, dx) * (180 / Math.PI);
      stick.style.setProperty('--joy-dir-angle', angDeg.toFixed(1) + 'deg');
      stick.style.setProperty('--joy-dir-alpha', strength > 0.01 ? (0.35 + 0.65 * strength).toFixed(2) : '0.18');
    } else {
      stick.style.setProperty('--joy-dir-alpha', '0');
    }
  }
}

function updateStickFromPoint(clientX, clientY) {
  if (!stickInput.active) return;
  stickInput.touchX = clientX;
  stickInput.touchY = clientY;
  const visR = stickInput.visibleRadius || 68;
  let dx = clientX - stickInput.centerX;
  let dy = clientY - stickInput.centerY;
  let dist = len(dx, dy);

  // In Floating mode, pull center along when thumb moves beyond outer base radius so rapid reversal stays instant
  if (stickInput.mode === 'floating' && dist > visR && dist > 0.001) {
    const nextCx = clientX - (dx / dist) * visR;
    const nextCy = clientY - (dy / dist) * visR;
    const vw = window.innerWidth || 720;
    const vh = window.innerHeight || 416;
    const margin = 16;
    const minX = controlPrefs.leftHanded ? vw * 0.52 : margin;
    const maxX = controlPrefs.leftHanded ? vw - margin : vw * 0.48;
    stickInput.centerX = clamp(nextCx, minX, maxX);
    stickInput.centerY = clamp(nextCy, 70, vh - margin);
    dx = clientX - stickInput.centerX;
    dy = clientY - stickInput.centerY;
    dist = len(dx, dy);
    if (stick && stick.style) {
      stick.style.setProperty('--joy-shift-x', (stickInput.centerX - stickInput.restX).toFixed(1) + 'px');
      stick.style.setProperty('--joy-shift-y', (stickInput.centerY - stickInput.restY).toFixed(1) + 'px');
    }
  }

  const rawNorm = dist / visR;
  const strength = evalStickCurve(rawNorm);
  stickInput.rawDist = dist;
  stickInput.rawNorm = rawNorm;
  stickInput.strength = strength;

  if (strength > 0 && dist > 0.001) {
    const nx = dx / dist, ny = dy / dist;
    joy.x = nx * strength;
    joy.y = ny * strength;
    stickInput.lastAngleRad = Math.atan2(ny, nx);
    lastStickAim.x = joy.x;
    lastStickAim.y = joy.y;
    lastStickAim.at = performance.now();
  } else {
    joy.x = 0;
    joy.y = 0;
  }

  updateStickVisuals(dx, dy, dist, visR, strength);
}

function activateStick(e) {
  AUDIO.unlock();
  // Accept steering during restarts. Physics stays frozen until the puck drops.
  if (!isLive() && ![STATES.OPENING_FACE_OFF, STATES.RESTART_FACE_OFF, STATES.GOAL_CELEBRATION, STATES.GOAL_REPLAY, STATES.OVERTIME_INTRO].includes(state)) return;
  if (e.pointerType === 'mouse' && e.button !== 0) return;
  if (stickInput.pointerId !== null || stickInput.active) return;
  if (isProtectedUITouch(e)) return;
  e.preventDefault();

  // Measure true resting center accurately (without residual transform shift)
  if (stick && stick.style) {
    stick.style.setProperty('--joy-shift-x', '0px');
    stick.style.setProperty('--joy-shift-y', '0px');
  }
  const refEl = (controlPrefs.joyMode === 'floating' ? stick : stickZone) || stick;
  const r = refEl ? refEl.getBoundingClientRect() : { left: 18, top: 240, width: CFG.controls.joyBasePx, height: CFG.controls.joyBasePx };
  const visR = Math.max(24, (r.width || CFG.controls.joyBasePx) * 0.5);
  const restX = r.left + visR;
  const restY = r.top + (r.height || visR * 2) * 0.5;
  const actR = visR * controlPrefs.joyActivation;
  const dRest = len(e.clientX - restX, e.clientY - restY);

  if (controlPrefs.joyMode !== 'floating' && dRest > actR) return;

  let cx = restX, cy = restY;
  if (controlPrefs.joyMode === 'floating') {
    cx = e.clientX;
    cy = e.clientY;
  } else if (controlPrefs.joyMode === 'hybrid' && dRest > visR && dRest > 0.001) {
    // Reposition center near thumb with small offset back toward resting center so directional intent registers immediately
    const off = visR * CFG.controls.hybridCenterOffsetRatio;
    cx = e.clientX - ((e.clientX - restX) / dRest) * off;
    cy = e.clientY - ((e.clientY - restY) / dRest) * off;
  }

  stickInput.pointerId = e.pointerId;
  stickInput.active = true;
  stickInput.mode = controlPrefs.joyMode;
  stickInput.restX = restX;
  stickInput.restY = restY;
  stickInput.centerX = cx;
  stickInput.centerY = cy;
  stickInput.visibleRadius = visR;
  stickInput.activationRadius = actR;

  if (stick) {
    stick.classList.add('is-active');
    if (stick.style) {
      stick.style.setProperty('--joy-shift-x', (cx - restX).toFixed(1) + 'px');
      stick.style.setProperty('--joy-shift-y', (cy - restY).toFixed(1) + 'px');
    }
  }

  try {
    const capEl = stickZoneHit || stick;
    if (capEl && typeof capEl.setPointerCapture === 'function') {
      capEl.setPointerCapture(e.pointerId);
      stickInput.captured = true;
    } else {
      stickInput.captured = false;
    }
  } catch (_) {
    stickInput.captured = false;
  }

  updateStickFromPoint(e.clientX, e.clientY);
  syncContextualControls();
}

function releaseStick(pointerId) {
  if (!stickInput.active || pointerId !== stickInput.pointerId) return;
  try {
    const capEl = stickZoneHit || stick;
    if (capEl && typeof capEl.hasPointerCapture === 'function' && capEl.hasPointerCapture(pointerId)) {
      capEl.releasePointerCapture(pointerId);
    }
  } catch (_) {}
  stickInput.pointerId = null;
  stickInput.active = false;
  stickInput.captured = false;
  stickInput.rawDist = 0;
  stickInput.rawNorm = 0;
  stickInput.strength = 0;
  joy.x = 0;
  joy.y = 0;
  if (stick) {
    stick.classList.remove('is-active');
    if (stick.style) {
      stick.style.setProperty('--joy-shift-x', '0px');
      stick.style.setProperty('--joy-shift-y', '0px');
      stick.style.setProperty('--joy-dir-alpha', '0');
    }
  }
  if (knob) knob.style.transform = '';
  syncContextualControls();
}

const stickTarget = stickZoneHit || stick;
if (stickTarget) {
  stickTarget.addEventListener('pointerdown', activateStick);
  stickTarget.addEventListener('lostpointercapture', e => {
    // Only release on genuine OS capture loss if this pointer is still active
    if (stickInput.active && stickInput.captured && e.pointerId === stickInput.pointerId) {
      releaseStick(e.pointerId);
    }
  });
}

// Ergonomic Three-Button Multi-Touch + Seamless Thumb Slide (Sprint → Shoot/Bash)
if (sprintBtn) {
  sprintBtn.addEventListener('pointerdown', e => {
    AUDIO.unlock();
    e.preventDefault();
    if (!isLive() || sprintInput.pointerId !== null) return;
    sprintInput.pointerId = e.pointerId;
    sprintInput.active = true;
    sprintInput.slidToPrimary = false;
    sprintInput.insidePrimary = false;
    syncContextualControls();
  });
}

primaryBtn.addEventListener('pointerdown', e => {
  e.preventDefault();
  beginPrimaryAction('touch', e.pointerId);
});

secondaryBtn.addEventListener('pointerdown', e => {
  AUDIO.unlock();
  e.preventDefault();
  if(!tapDraw())beginSecondaryAction('touch', e.pointerId);
});

// Track pointer moves/releases globally so both joystick continuous tracking and Sprint->Primary slides stay uninterrupted
window.addEventListener('pointermove', e => {
  if (stickInput.active && e.pointerId === stickInput.pointerId) {
    updateStickFromPoint(e.clientX, e.clientY);
    return;
  }
  if (!sprintInput.active || e.pointerId !== sprintInput.pointerId || !primaryBtn) return;
  const r = primaryBtn.getBoundingClientRect();
  const hyst = CFG.controls.slideHysteresisPx;
  const inPrimary = sprintInput.insidePrimary
    ? isPointInsideRect(e.clientX, e.clientY, r, hyst)   // larger exit zone prevents chatter
    : isPointInsideRect(e.clientX, e.clientY, r, 0);     // deliberate entry into Primary

  if (inPrimary && !sprintInput.slidToPrimary && !charge.active) {
    // Transfer intent cleanly from Sprint -> Shoot/Bash; preserve skating momentum; start charge now
    sprintInput.insidePrimary = true;
    sprintInput.slidToPrimary = true;
    beginPrimaryAction('touch', e.pointerId);
    syncContextualControls();
  } else if (!inPrimary && sprintInput.insidePrimary) {
    sprintInput.insidePrimary = false;
    // Stay in transferred primary mode if currently charging to prevent accidental double-fire
  }
});

function handleGlobalPointerEnd(e, isCancel) {
  if (stickInput.active && e.pointerId === stickInput.pointerId) {
    releaseStick(e.pointerId);
    return;
  }
  if (sprintInput.pointerId !== null && e.pointerId === sprintInput.pointerId) {
    const wasSlid = sprintInput.slidToPrimary;
    sprintInput.active = false;
    sprintInput.pointerId = null;
    sprintInput.slidToPrimary = false;
    sprintInput.insidePrimary = false;
    if (wasSlid) {
      // Single pointer release executes ONLY the transferred primary action (never both)
      if (isCancel) { if (e.pointerId === charge.pointerId) cancelCharge(true); }
      else releasePrimaryAction('touch', e.pointerId);
    }
    syncContextualControls();
    return;
  }
  if (charge.pointerId !== null && e.pointerId === charge.pointerId) {
    if (isCancel) cancelCharge(true);
    else releasePrimaryAction('touch', e.pointerId);
  }
  if (oneTimerBuffer.charging && oneTimerBuffer.pointerId !== null && e.pointerId === oneTimerBuffer.pointerId) {
    if (isCancel) clearOneTimerBuffer();
    else releasePrimaryAction('touch', e.pointerId);
  }
  if (passCharge.pointerId !== null && e.pointerId === passCharge.pointerId) {
    if (isCancel) clearPassCharge(true);
    else releaseSecondaryAction('touch', e.pointerId);
  }
}

window.addEventListener('pointerup', e => handleGlobalPointerEnd(e, false));
window.addEventListener('pointercancel', e => handleGlobalPointerEnd(e, true));

// Android Lifecycle & Back-Button Hooks
window.cancelCharge = cancelCharge;
window.handleAppPause = handleAppPause;
window.handleAndroidBack = handleAndroidBack;
// Slapshot Pines 4.1 Gamepad & HUD hooks
window.joy = joy;
window.charge = charge;
window.CFG = CFG;
window.controlPrefs = controlPrefs;
window.isOvertime = () => !!overtime;
window.getFixtureLabel = () => fixtureLabel || '';
window.beginPrimaryAction = beginPrimaryAction;
window.releasePrimaryAction = releasePrimaryAction;
window.beginSecondaryAction = beginSecondaryAction;
window.releaseSecondaryAction = releaseSecondaryAction;
window.switchToBestCandidate = manualSwitchPlayer;
window.launchExternalFixture = (team0, team1, venueId, diffLevel, opts) => {
  otherLevel = difficulty;
  difficulty = diffLevel;
  window._v42StartOT = !!(opts && opts.startOvertime);
  if (opts && opts.customPairs && window.Squad?.setCustomMatchPair) {
    window.Squad.setCustomMatchPair(opts.customPairs[0], opts.customPairs[1]);
  } else {
    window.Squad?.clearCustomMatchPair?.();
  }
  League.cupMatch(team0, team1, venueId, false);
  startMatch();
};
window.getMatchClock = () => currentClock();
window.isMatchLive = () => isLive();
window.openLineChange = () => { if (inMatch() && !Training.active()) { Squad.bench(); } };
window.setHudNotice = (s, sec) => { if (isLive()) setNotice(s, sec); };
window.onTacticPostureChanged = () => applyMatchTactics();
window.toggleHighLegibility = () => { comfort.legibility = !comfort.legibility; refreshComfort(); saveComfort(); AUDIO.cue?.('click'); };
window.toggleButtonSpacing = () => { controlPrefs.btnSpacing = controlPrefs.btnSpacing === 'wide' ? 'normal' : 'wide'; saveControlPrefs(); applyControlPrefs(); AUDIO.cue?.('click'); };
// Boot directly into MAIN_MENU (timer stopped, live animated pond background)
loadControlPrefs();
loadComfort();
applyControlPrefs();
loadPassPrefs();
applyPassPrefs();
syncDifficultyLabels();
passStats = PASSING ? PASSING.createMatchStats() : null;
resetPositions(true);
setState(STATES.MAIN_MENU);
updateHud();
requestAnimationFrame(frame);

function dismissGuide(){
 $('#welcome').classList.add('hidden');
 try{localStorage.setItem('pocketpuck.welcome','1')}catch{}
}
$('#skipWelcome').onclick=dismissGuide;
$('#learn').onclick=()=>{dismissGuide();$('#schoolBtn').click()};
requestAnimationFrame(()=>{
 $('#splash').remove();
 try{if(state===STATES.MAIN_MENU&&!['pocketpuck.welcome','pocketpuck.favourite','pocketpuck.seasonCareer.v1','pocketpuck.drills.v1'].some(k=>localStorage.getItem(k)!==null))$('#welcome').classList.remove('hidden')}catch{}
});
