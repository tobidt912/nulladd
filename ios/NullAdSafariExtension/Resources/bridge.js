// ios/NullAdSafariExtension/Resources/bridge.js
(function () {
  const ext = typeof browser !== "undefined" ? browser : chrome;
  const DEFAULTS = {
    enabled: true,
    youtubeEnabled: true,
    bgPlayEnabled: true,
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

  ext.storage.local.get(DEFAULTS, (res) => {
    pushConfig(res || DEFAULTS);
  });

  // Trigger silent background OTA check (throttled to every 6h)
  try {
    ext.runtime.sendMessage({ type: "NULLAD_MAYBE_SYNC_OTA" }, () => {});
  } catch (_) {}

  ext.storage.onChanged.addListener((_, area) => {
    if (area !== "local") return;
    ext.storage.local.get(DEFAULTS, (res) => {
      pushConfig(res || DEFAULTS);
    });
  });

  window.addEventListener("message", (ev) => {
    if (ev.source !== window || !ev.data || ev.data.type !== "NULLAD_HIT") return;
    const inc = Number(ev.data.count) || 1;
    ext.storage.local.get({ blockedCount: 0 }, (res) => {
      const cur = (res && res.blockedCount) || 0;
      ext.storage.local.set({ blockedCount: cur + inc });
    });
  });
})();
