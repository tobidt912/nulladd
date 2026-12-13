// extension/background.js (Chrome / Edge MV3 Service Worker — Silent GitHub OTA)
const OTA_BASE = "https://raw.githubusercontent.com/tobidt912/nulladd/main/ota";
const SYNC_INTERVAL_MS = 6 * 60 * 60 * 1000;

function storageGet(defaults) {
  return new Promise((resolve) => {
    chrome.storage.local.get(defaults, (res) => resolve(res || defaults));
  });
}

function storageSet(obj) {
  return new Promise((resolve) => {
    chrome.storage.local.set(obj, () => resolve());
  });
}

async function applyDynamicRules(rulesArray) {
  if (!chrome.declarativeNetRequest || !Array.isArray(rulesArray)) return 0;
  try {
    const existing = await chrome.declarativeNetRequest.getDynamicRules();
    const removeIds = existing.map((r) => r.id);
    const validRules = rulesArray.filter(
      (r) =>
        r &&
        typeof r.id === "number" &&
        r.id >= 1000 &&
        r.action &&
        r.condition &&
        typeof r.condition.urlFilter === "string"
    );
    await chrome.declarativeNetRequest.updateDynamicRules({
      removeRuleIds: removeIds,
      addRules: validRules,
    });
    return validRules.length;
  } catch (_) {
    return 0;
  }
}

async function syncOTA(force = false) {
  const state = await storageGet({
    otaLastSync: 0,
    otaVersion: "builtin",
    otaRuleCount: 0,
  });

  const now = Date.now();
  if (!force && now - (state.otaLastSync || 0) < SYNC_INTERVAL_MS) {
    return { ok: true, skipped: true, version: state.otaVersion, rules: state.otaRuleCount };
  }

  const stamp = Math.floor(now / 60000);
  try {
    const [cfgResp, rulesResp] = await Promise.all([
      fetch(`${OTA_BASE}/config.json?t=${stamp}`, { cache: "no-store" }),
      fetch(`${OTA_BASE}/rules.json?t=${stamp}`, { cache: "no-store" }),
    ]);

    let nextVersion = state.otaVersion;
    let nextRuleCount = state.otaRuleCount;
    const toSave = { otaLastSync: now };

    if (cfgResp.ok) {
      const cfg = await cfgResp.json();
      if (cfg && typeof cfg === "object") {
        toSave.otaConfig = cfg;
        if (cfg.version) nextVersion = String(cfg.version);
      }
    }

    if (rulesResp.ok) {
      const rJson = await rulesResp.json();
      if (rJson && Array.isArray(rJson.rules)) {
        nextRuleCount = await applyDynamicRules(rJson.rules);
        toSave.otaRuleCount = nextRuleCount;
        if (rJson.version && nextVersion === "builtin") {
          nextVersion = String(rJson.version);
        }
      }
    }

    toSave.otaVersion = nextVersion;
    await storageSet(toSave);
    return { ok: true, skipped: false, version: nextVersion, rules: nextRuleCount };
  } catch (err) {
    return { ok: false, error: String(err), version: state.otaVersion, rules: state.otaRuleCount };
  }
}

chrome.runtime.onInstalled.addListener(() => {
  syncOTA(true);
});

chrome.runtime.onStartup.addListener(() => {
  syncOTA(false);
});

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg || !msg.type) return false;
  if (msg.type === "NULLAD_MAYBE_SYNC_OTA") {
    syncOTA(false).then((res) => sendResponse(res));
    return true;
  }
  if (msg.type === "NULLAD_FORCE_SYNC_OTA") {
    syncOTA(true).then((res) => sendResponse(res));
    return true;
  }
  return false;
});
