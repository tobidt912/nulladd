// ios/NullAdSafariExtension/Resources/spotify_main.js (iOS Safari MAIN world + Silent OTA)
(function () {
  if (window.__nulladIosSpotify) return;
  window.__nulladIosSpotify = true;

  let active = true;
  let blockPatterns = [
    "/ads/",
    "/ads/v",
    "/ad-logic/",
    "/gabo-receiver-service",
    "adeventtracker.spotify.com",
    "ads-fa.spotify.com",
    "/sponsored",
    "/hpto",
    "/leaderboard",
  ];

  window.addEventListener("message", (ev) => {
    if (ev.source === window && ev.data && ev.data.type === "NULLAD_CONFIG") {
      const p = ev.data.payload || {};
      active = Boolean(p.enabled !== false && p.spotifyEnabled !== false);
      if (p.otaConfig && p.otaConfig.spotify && Array.isArray(p.otaConfig.spotify.blockPatterns)) {
        blockPatterns = p.otaConfig.spotify.blockPatterns.filter((x) => typeof x === "string");
      }
    }
  });

  const isBlocked = (u) => {
    if (typeof u !== "string") return false;
    const low = u.toLowerCase();
    return blockPatterns.some((p) => low.includes(p.toLowerCase()));
  };

  const origFetch = window.fetch;
  if (typeof origFetch === "function") {
    window.fetch = function (input) {
      if (active) {
        const url = typeof input === "string" ? input : (input && input.url) || "";
        if (isBlocked(url)) {
          window.postMessage({ type: "NULLAD_HIT", count: 1 }, "*");
          return Promise.resolve(
            new Response("{}", {
              status: 200,
              headers: { "Content-Type": "application/json" },
            })
          );
        }
      }
      return origFetch.apply(this, arguments);
    };
  }
})();
