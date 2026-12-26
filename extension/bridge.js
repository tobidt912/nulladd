// extension/bridge.js (ISOLATED world + Safe context guard + Silent OTA CSS/config relay)
(function () {
  if (window.__nulladBridgeLoaded) return;
  window.__nulladBridgeLoaded = true;

  const DEFAULTS = {
    enabled: true,
    youtubeEnabled: true,
    spotifyEnabled: true,
    blockedCount: 0,
    otaConfig: null,
  };

  function extAlive() {
    try {
      return typeof chrome !== "undefined" && Boolean(chrome.runtime && chrome.runtime.id);
    } catch (_) {
      return false;
    }
  }

  function safeStorageGet(keys, cb) {
    if (!extAlive()) return;
    try {
      chrome.storage.local.get(keys, (res) => {
        if (!extAlive()) return;
        try {
          if (chrome.runtime.lastError) return;
          cb(res || keys);
        } catch (_) {}
      });
    } catch (_) {}
  }

  function safeStorageSet(obj) {
    if (!extAlive()) return;
    try {
      chrome.storage.local.set(obj, () => {
        try {
          void chrome.runtime.lastError;
        } catch (_) {}
      });
    } catch (_) {}
  }

  function injectOtaCss(cssText) {
    if (!cssText || typeof cssText !== "string") return;
    // Strip honeypot selectors (#player-ads, #masthead-ad) even from cached OTA payloads.
    const safeCss = cssText.replace(/(^|,)\s*#(?:player-ads|masthead-ad)\b(?=\s*,|\s*\{)/gi, "");
    const apply = () => {
      if (document.documentElement?.getAttribute("data-nullad-enabled") !== "true") return;
      let el = document.getElementById("nullad-ota-css");
      if (!el) {
        el = document.createElement("style");
        el.id = "nullad-ota-css";
        (document.head || document.documentElement).appendChild(el);
      }
      if (el.textContent !== safeCss) el.textContent = safeCss;
    };
    if (document.documentElement) apply();
    else document.addEventListener("DOMContentLoaded", apply, { once: true });
  }

  function pushConfig(cfg) {
    const payload = cfg || DEFAULTS;
    const pageEnabled = payload.enabled !== false &&
      (location.hostname === "open.spotify.com" ? payload.spotifyEnabled !== false : payload.youtubeEnabled !== false);
    const applyAppearance = () => {
      document.documentElement.setAttribute("data-nullad-enabled", String(pageEnabled));
      if (pageEnabled && payload.otaConfig && payload.otaConfig.cosmeticCss) {
        injectOtaCss(payload.otaConfig.cosmeticCss);
      } else {
        document.getElementById("nullad-ota-css")?.remove();
      }
    };
    if (document.documentElement) applyAppearance();
    else document.addEventListener("DOMContentLoaded", applyAppearance, { once: true });
    window.postMessage({ type: "NULLAD_CONFIG", payload }, "*");
  }

  safeStorageGet(DEFAULTS, (res) => {
    pushConfig(res);
  });

  if (extAlive()) {
    try {
      chrome.runtime.sendMessage({ type: "NULLAD_MAYBE_SYNC_OTA" }, () => {
        try {
          void chrome.runtime.lastError;
        } catch (_) {}
      });
    } catch (_) {}
  }

  if (extAlive() && chrome.storage && chrome.storage.onChanged) {
    try {
      chrome.storage.onChanged.addListener((_, area) => {
        if (area !== "local" || !extAlive()) return;
        safeStorageGet(DEFAULTS, (res) => {
          pushConfig(res);
        });
      });
    } catch (_) {}
  }

  // Batch hit counter increments safely to avoid storage spam and never throw on reload
  let pendingHits = 0;
  let flushTimer = null;

  function flushHits() {
    flushTimer = null;
    if (pendingHits <= 0 || !extAlive()) {
      pendingHits = 0;
      return;
    }
    const delta = pendingHits;
    pendingHits = 0;
    safeStorageGet({ blockedCount: 0 }, (res) => {
      safeStorageSet({ blockedCount: (res.blockedCount || 0) + delta });
    });
  }

  window.addEventListener("message", (ev) => {
    if (ev.source !== window || !ev.data || ev.data.type !== "NULLAD_HIT") return;
    if (!extAlive()) return;
    const inc = Number(ev.data.count) || 1;
    if (inc <= 0) return;
    pendingHits += inc;
    if (!flushTimer) {
      flushTimer = setTimeout(flushHits, 800);
    }
  });
})();
