// extension/spotify_main.js (MAIN world, document_start)
(function () {
  if (window.__nulladSpotifyExt) return;
  window.__nulladSpotifyExt = true;

  let active = true;
  let extraPatterns = [];
  window.addEventListener("message", (ev) => {
    if (ev.source === window && ev.data && ev.data.type === "NULLAD_CONFIG") {
      const p = ev.data.payload || {};
      active = Boolean(p.enabled !== false && p.spotifyEnabled !== false);
      if (p.otaConfig && p.otaConfig.spotify && Array.isArray(p.otaConfig.spotify.blockPatterns)) {
        extraPatterns = p.otaConfig.spotify.blockPatterns
          .filter((x) => typeof x === "string")
          .map((x) => x.toLowerCase());
      }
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

  function isBlocked(url) {
    if (typeof url !== "string") return false;
    if (BLOCK_RE.some((r) => r.test(url))) return true;
    const low = url.toLowerCase();
    return extraPatterns.some((p) => low.includes(p));
  }

  function notifyHit() {
    window.postMessage({ type: "NULLAD_HIT", count: 1 }, "*");
  }

  const origFetch = window.fetch;
  if (typeof origFetch === "function") {
    window.fetch = function (input, init) {
      if (active) {
        const url = typeof input === "string" ? input : (input && input.url) || "";
        if (isBlocked(url)) {
          notifyHit();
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

  const origOpen = XMLHttpRequest.prototype.open;
  const origSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (method, url) {
    this.__nulladBlock = active && isBlocked(url);
    return origOpen.apply(this, arguments);
  };
  XMLHttpRequest.prototype.send = function () {
    if (this.__nulladBlock) {
      notifyHit();
      try {
        Object.defineProperty(this, "status", { value: 200 });
        Object.defineProperty(this, "readyState", { value: 4 });
        Object.defineProperty(this, "responseText", { value: "{}" });
        if (typeof this.onload === "function") this.onload();
      } catch (_) {}
      return;
    }
    return origSend.apply(this, arguments);
  };

  // Fallback audio watchdog for Spotify Web ads
  setInterval(() => {
    if (!active) return;
    const title = (document.title || "").toLowerCase();
    const adBanner = document.querySelector('[data-testid="ad-slot"], [data-testid="context-item-info-ad-title"]');
    const isAd = adBanner !== null || title.startsWith("advertisement") || title.includes("quảng cáo");
    if (isAd) {
      document.querySelectorAll("audio, video").forEach((el) => {
        el.muted = true;
        if (Number.isFinite(el.duration) && el.duration > 0) {
          el.currentTime = el.duration;
        }
      });
    }
  }, 400);
})();
