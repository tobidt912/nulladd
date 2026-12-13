// extension/bridge.js (ISOLATED world)
(function () {
  const DEFAULTS = {
    enabled: true,
    youtubeEnabled: true,
    spotifyEnabled: true,
    blockedCount: 0,
  };

  function pushConfig(cfg) {
    window.postMessage({ type: "NULLAD_CONFIG", payload: cfg }, "*");
  }

  chrome.storage.local.get(DEFAULTS, (res) => {
    pushConfig(res);
  });

  chrome.storage.onChanged.addListener((changes, area) => {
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
