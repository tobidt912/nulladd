// extension/background.js (Chrome / Edge MV3 Service Worker — Silent GitHub OTA + Smart LRCLIB)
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

async function fetchLrclibQuery(q) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 9000);
  try {
    const resp = await fetch(`https://lrclib.net/api/search?q=${encodeURIComponent(q)}`, {
      signal: controller.signal,
      headers: { "Lrclib-Client": "NullAd/1.6 (by Tran Thanh Dat)" },
    });
    if (!resp.ok) return { ok: false, status: resp.status, items: [] };
    const items = await resp.json();
    return { ok: true, status: 200, items: Array.isArray(items) ? items : [] };
  } finally {
    clearTimeout(timer);
  }
}

function scoreLyricCandidate(it, artistHint, targetDuration) {
  let score = 0;
  if (it.syncedLyrics) score += 100;
  const dur = Number(it.duration) || 0;
  if (targetDuration > 15 && dur > 15) {
    const diff = Math.abs(dur - targetDuration);
    if (diff <= 6) score += 55;
    else if (diff <= 15) score += 35;
    else if (diff <= 35) score += 10;
    else if (diff > 75) score -= 45;
  }
  const aHint = (artistHint || "").toLowerCase().trim();
  const aName = (it.artistName || "").toLowerCase();
  if (aHint && aName && (aName.includes(aHint) || aHint.includes(aName))) {
    score += 40;
  }
  return score;
}

async function searchLrclibLyrics(query, artistHint, targetDuration) {
  const q = String(query || "").trim();
  if (!q) return { ok: false, error: "Chưa có tên bài hát để tìm." };

  try {
    const first = await fetchLrclibQuery(q);
    if (!first.ok) {
      return { ok: false, error: `LRCLIB HTTP ${first.status}` };
    }
    let items = first.items;

    // Fallback: if query had channel/artist appended and returned 0 results, retry without artist
    const aClean = String(artistHint || "").trim();
    if (items.length === 0 && aClean && q.toLowerCase().endsWith(aClean.toLowerCase())) {
      const stripped = q.slice(0, q.length - aClean.length).trim();
      if (stripped.length >= 2) {
        const second = await fetchLrclibQuery(stripped);
        if (second.ok) items = second.items;
      }
    }

    if (items.length === 0) {
      return { ok: true, results: [] };
    }

    const durNum = Number(targetDuration) || 0;
    const mapped = items
      .filter((it) => it && (it.syncedLyrics || it.plainLyrics))
      .map((it) => ({
        item: it,
        score: scoreLyricCandidate(it, aClean, durNum),
      }))
      .sort((a, b) => b.score - a.score)
      .slice(0, 8)
      .map(({ item: it, score }) => ({
        id: it.id,
        trackName: it.trackName || "",
        artistName: it.artistName || "",
        albumName: it.albumName || "",
        duration: Number(it.duration) || 0,
        syncedLyrics: it.syncedLyrics || "",
        plainLyrics: it.plainLyrics || "",
        durationMatch:
          durNum > 15 && it.duration > 15 ? Math.abs(Number(it.duration) - durNum) <= 15 : false,
        score,
      }));

    return { ok: true, results: mapped };
  } catch (err) {
    return { ok: false, error: String(err) };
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
  if (msg.type === "NULLAD_SEARCH_LYRICS") {
    searchLrclibLyrics(msg.query, msg.artist, msg.duration).then((res) => sendResponse(res));
    return true;
  }
  return false;
});
