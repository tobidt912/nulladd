// ios/NullAdSafariExtension/Resources/spotify_main.js (iOS Safari MAIN world)
(function () {
  if (window.__nulladIosSpotify) return;
  window.__nulladIosSpotify = true;

  let active = true;
  window.addEventListener("message", (ev) => {
    if (ev.source === window && ev.data && ev.data.type === "NULLAD_CONFIG") {
      const p = ev.data.payload || {};
      active = Boolean(p.enabled !== false && p.spotifyEnabled !== false);
    }
  });

  const BLOCK_RE = [
    /\/ads\//i,
    /\/ads\/v\d/i,
    /\/ad-logic\//i,
    /\/gabo-receiver-service/i,
    /adeventtracker\.spotify\.com/i,
    /ads-fa\.spotify\.com/i,
    /\/sponsored/i,
    /\/hpto/i,
    /\/leaderboard/i,
  ];

  const isBlocked = (u) => typeof u === "string" && BLOCK_RE.some((r) => r.test(u));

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
