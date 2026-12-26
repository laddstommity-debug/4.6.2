'use strict';
/**
 * Slapshot Pines 4.0 Durable Android Storage Mirror & SAF Backup Manager.
 * Runs BEFORE all other scripts so existing modules read hydrated saves seamlessly.
 */
(function initStorage4(global) {
  const SAVE_KEYS = [
    'pocketpuck.seasonCareer.v1',
    'pocketpuck.frozenCup.v1',
    'pocketpuck.locker.v1',
    'pocketpuck.squad.v1',
    'pocketpuck.drills.v1',
    'pocketpuck.comfort.v1',
    'pocket_puck_controls_v265',
    'pocket_puck_controls_v264',
    'pocket_puck_controls',
    'pocket_puck_passing_v28',
    'pocketpuck.quickDifficulty',
    'pocketpuck.sfx',
    'pocketpuck.music',
    'pocketpuck.air',
    'pocketpuck.favourite',
    'pocketpuck.welcome',
    'slapshot.v4.dynasty',
    'slapshot.v4.shootout',
    'slapshot.v4.classic',
    'slapshot.v4.h2h',
    'slapshot.v4.pad',
    'slapshot.v4.stats',
    'slapshot.v43.data',
    'slapshot.v44.data'
  ];

  const SCHEMA_VERSION = 2;
  const native = global.PocketPuckStorage || null;
  let migratedBannerPending = false;
  const MAX_LENGTH = 4 * 1024 * 1024;

  const rawGet = Storage.prototype.getItem;
  const rawSet = Storage.prototype.setItem;
  const rawRemove = Storage.prototype.removeItem;

  // One-time hydration & migration between WebView localStorage and Android SharedPreferences
  function syncOnBoot() {
    if (!native) return;
    try {
      const mirroredRaw = native.getAllJson();
      const mirrored = mirroredRaw ? JSON.parse(mirroredRaw) : {};
      let copiedToNative = 0;
      let restoredFromNative = 0;

      for (const k of SAVE_KEYS) {
        const localVal = rawGet.call(global.localStorage, k);
        const nativeVal = Object.prototype.hasOwnProperty.call(mirrored, k) ? mirrored[k] : null;
        if (nativeVal !== null && localVal === null) {
          rawSet.call(global.localStorage, k, nativeVal);
          restoredFromNative++;
        } else if (localVal !== null && nativeVal === null) {
          native.setItem(k, localVal);
          copiedToNative++;
        }
      }
      if (copiedToNative > 0 || restoredFromNative > 0) {
        migratedBannerPending = true;
      }
    } catch (_err) {
      // Keep running with standard localStorage if bridge call fails
    }
  }

  // Transparently mirror every save write to durable native Android storage
  if (native) {
    syncOnBoot();
    Storage.prototype.setItem = function mirroredSet(key, value) {
      rawSet.call(this, key, value);
      if (this === global.localStorage) {
        try { native.setItem(String(key), String(value)); } catch (_e) {}
      }
    };
    Storage.prototype.removeItem = function mirroredRemove(key) {
      rawRemove.call(this, key);
      if (this === global.localStorage) {
        try { native.removeItem(String(key)); } catch (_e) {}
      }
    };
  }

  function readAllSaves() {
    const data = {};
    for (const k of SAVE_KEYS) {
      try {
        const v = global.localStorage.getItem(k);
        if (v !== null) data[k] = v;
      } catch (_e) {}
    }
    return data;
  }

  function buildBackupEnvelope() {
    const saves = readAllSaves();
    let careerSummary = { played: 0, wins: 0, cups: 0, titles: 0 };
    try {
      const c = JSON.parse(saves['pocketpuck.seasonCareer.v1'] || '{}');
      if (c && c.stats) {
        careerSummary = {
          played: Number(c.stats.played) || 0,
          wins: Number(c.stats.wins) || 0,
          cups: Number(c.stats.cups) || 0,
          titles: Number(c.stats.titles) || 0
        };
      }
    } catch (_e) {}
    return {
      app: 'Slapshot Pines',
      schemaVersion: SCHEMA_VERSION,
      exportedAt: new Date().toISOString(),
      summary: careerSummary,
      saves
    };
  }

  function validateEnvelope(rawText) {
    if (typeof rawText !== 'string' || rawText.length > MAX_LENGTH) return {ok:false,error:'Invalid or oversized file.'};
    let parsed;
    try {
      parsed = JSON.parse(rawText);
    } catch (_e) {
      return { ok: false, error: 'File is not valid JSON.' };
    }
    if (!parsed || parsed.app !== 'Slapshot Pines' || Array.isArray(parsed.saves) || typeof parsed !== 'object' || parsed.schemaVersion !== SCHEMA_VERSION || !parsed.saves || typeof parsed.saves !== 'object') {
      return { ok: false, error: 'Unsupported backup format or schema version.' };
    }
    const allowed = new Set(SAVE_KEYS);
    const clean = {};
    let count = 0;
    for (const [k, v] of Object.entries(parsed.saves)) {
      if (!allowed.has(k)) continue;
      const invalid = { ok:false, error:'Invalid save data in ' + k };
      if (typeof v !== 'string' || v.length > 512000) return invalid;
      if (k.endsWith('.v1') || k.startsWith('slapshot.v4') || k.startsWith('pocket_puck_')) {
        let inner;
        try { inner=JSON.parse(v); } catch { return invalid; }
        if (!inner || typeof inner !== 'object') return invalid;
        if (k === 'pocketpuck.locker.v1' && (!Array.isArray(inner) || inner.length!==4 ||
            !inner.every(n=>Number.isInteger(n)&&n>=0&&n<=5))) return invalid;
        if (k === 'pocketpuck.seasonCareer.v1') {
          if (!inner.stats || ['played','wins','draws','goals','against','assists','cups','titles','hits','clean']
              .some(f=>inner.stats[f]!==undefined && (!Number.isSafeInteger(inner.stats[f]) || inner.stats[f]<0))) return invalid;
        }
      }
      if (['pocketpuck.music','pocketpuck.air','pocketpuck.sfx'].includes(k) &&
          (!v.trim() || !Number.isFinite(+v) || +v<0 || +v>100)) return invalid;
      clean[k]=v;
      count++;
    }
    if (count === 0) return { ok: false, error: 'No recognizable Slapshot Pines saves found in file.' };
    return { ok: true, saves: clean, summary: parsed.summary || {}, count };
  }

  function applyImportedSaves(cleanSaves) {
    const before = new Map();
    const store = global.localStorage;
    try {
      for (const k of Object.keys(cleanSaves)) before.set(k, store.getItem(k));
      for (const [k,v] of Object.entries(cleanSaves)) {
        store.setItem(k,v);
        if (native && native.getItem(k)!==v) throw new Error('Mirror failed');
      }
      return true;
    } catch {
      // Free space used by new keys before putting old values back.
      for (const [k,v] of before) {
        if (v===null) try { store.removeItem(k); } catch {}
      }
      for (const [k,v] of before) {
        if (v!==null) try { store.setItem(k,v); } catch {}
      }
      return false;
    }
  }

  function toast(message, isError = false) {
    let el = document.getElementById('v4Toast');
    if (!el) {
      el = document.createElement('div');
      el.id = 'v4Toast';
      el.setAttribute('role', 'status');
      el.setAttribute('aria-live', 'polite');
      document.body.appendChild(el);
    }
    el.textContent = message;
    el.className = 'v4-toast show' + (isError ? ' err' : '');
    clearTimeout(el._t);
    el._t = setTimeout(() => { el.classList.remove('show'); }, 3600);
  }

  function triggerExport() {
    const payload = JSON.stringify(buildBackupEnvelope(), null, 2);
    if (native && typeof native.exportBackup === 'function') {
      native.exportBackup(payload);
    } else {
      try {
        const blob = new Blob([payload], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = 'slapshot-pines-backup.json';
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);
        toast('Backup downloaded.');
      } catch (_e) {
        toast('Backup export unavailable in this view.', true);
      }
    }
  }

  function triggerImport() {
    if (native && typeof native.importBackup === 'function') {
      native.importBackup();
    } else {
      const inp = document.createElement('input');
      inp.type = 'file';
      inp.accept = 'application/json,.json';
      inp.onchange = () => {
        const f = inp.files && inp.files[0];
        if (!f) return;
        if (f.size > MAX_LENGTH) return toast('Backup exceeds 4 MB.',true);
        const r = new FileReader();
        r.onerror = () => toast('Unable to read backup.',true);
        r.onload = () => global.SlapshotBackup.onNativeImport(String(r.result || ''));
        r.readAsText(f);
      };
      inp.click();
    }
  }

  function onNativeImport(rawText) {
    const check = validateEnvelope(rawText);
    if (!check.ok) {
      toast('Import rejected: ' + check.error, true);
      return;
    }
    const box = document.getElementById('restoreBox');
    if (box.open) return;
    const stats = JSON.parse(check.saves['pocketpuck.seasonCareer.v1'] || '{}').stats;
    document.getElementById('restoreSummary').textContent = check.count + ' saved items' +
      (stats ? ' · ' + (+stats.played || 0) + ' matches · ' + (+stats.wins || 0) + ' wins' : '');
    document.getElementById('restoreCancel').onclick = () => box.close();
    document.getElementById('restoreApply').onclick = () => {
      if (!box.open) return;
      box.close();
      if (applyImportedSaves(check.saves)) global.location.reload();
      else toast('Restore failed. Check storage and retry.',true);
    };
    box.showModal();
  }

  function onNativeStatus(_kind, ok, message) {
    toast(message || (ok ? 'Done.' : 'Operation failed.'), !ok);
  }

  global.SlapshotBackup = {
    SCHEMA_VERSION,
    SAVE_KEYS,
    hasNativeStorage: !!native,
    consumeMigrationBanner() {
      const v = migratedBannerPending;
      migratedBannerPending = false;
      return v;
    },
    exportBackup: triggerExport,
    importBackup: triggerImport,
    onNativeImport,
    onNativeStatus,
    toast,
    buildBackupEnvelope,
    validateEnvelope
  };
})(window);
