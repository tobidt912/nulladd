// ios/NullAdSafariExtension/Resources/bridge.js
(function () {
  const ext = typeof browser !== "undefined" ? browser : chrome;
  const DEFAULTS = {
    enabled: true,
    youtubeEnabled: true,
    bgPlayEnabled: true,
    spotifyEnabled: true,
    blockedCount: 0,
  };

  function pushConfig(cfg) {
    window.postMessage({ type: "NULLAD_CONFIG", payload: cfg }, "*");
  }

  ext.storage.local.get(DEFAULTS, (res) => {
    pushConfig(res || DEFAULTS);
  });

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
