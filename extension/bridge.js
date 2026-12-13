// extension/bridge.js (ISOLATED world + Silent OTA CSS/config relay)
(function () {
  const DEFAULTS = {
    enabled: true,
    youtubeEnabled: true,
    spotifyEnabled: true,
    blockedCount: 0,
    otaConfig: null,
  };

  function injectOtaCss(cssText) {
    if (!cssText || typeof cssText !== "string") return;
    const apply = () => {
      let el = document.getElementById("nullad-ota-css");
      if (!el) {
        el = document.createElement("style");
        el.id = "nullad-ota-css";
        (document.head || document.documentElement).appendChild(el);
      }
      if (el.textContent !== cssText) el.textContent = cssText;
    };
    if (document.documentElement) apply();
    else document.addEventListener("DOMContentLoaded", apply, { once: true });
  }

  function pushConfig(cfg) {
    const payload = cfg || DEFAULTS;
    window.postMessage({ type: "NULLAD_CONFIG", payload }, "*");
    if (payload.enabled !== false && payload.otaConfig && payload.otaConfig.cosmeticCss) {
      injectOtaCss(payload.otaConfig.cosmeticCss);
    }
  }

  chrome.storage.local.get(DEFAULTS, (res) => {
    pushConfig(res);
  });

  try {
    chrome.runtime.sendMessage({ type: "NULLAD_MAYBE_SYNC_OTA" }, () => {
      void chrome.runtime.lastError;
    });
  } catch (_) {}

  chrome.storage.onChanged.addListener((_, area) => {
    if (area !== "local") return;
    chrome.storage.local.get(DEFAULTS, (res) => {
      pushConfig(res);
    });
  });

  window.addEventListener("message", (ev) => {
    if (ev.source !== window || !ev.data || ev.data.type !== "NULLAD_HIT") return;
    const inc = Number(ev.data.count) || 1;
    chrome.storage.local.get({ blockedCount: 0 }, (res) => {
      chrome.storage.local.set({ blockedCount: (res.blockedCount || 0) + inc });
    });
  });
})();
