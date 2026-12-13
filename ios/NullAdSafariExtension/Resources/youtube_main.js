// ios/NullAdSafariExtension/Resources/youtube_main.js (iOS Safari MAIN world + Silent OTA)
(function () {
  if (window.__nulladIosYt) return;
  window.__nulladIosYt = true;

  let active = true;
  let bgPlay = true;

  const AD_KEYS = new Set([
    "adPlacements",
    "playerAds",
    "adSlots",
    "adBreakHeartbeatParams",
    "adBreakParams",
    "adNextParams",
    "adThrottlingParams",
    "adLoggingData",
    "adPlacementRenderer",
    "adSlotRenderer",
    "adInfoRenderer",
    "adMessageRenderer",
    "adVideoEndRenderer",
    "adHoverTextButtonRenderer",
    "adBreakServiceRenderer",
    "aboutThisAdRenderer",
    "playerOverlayAdRenderer",
    "instreamAdPlayerOverlayRenderer",
    "adsEngagementPanelContentRenderer",
    "promotedSparklesWebRenderer",
    "promotedSparklesTextSearchRenderer",
    "promotedVideoRenderer",
    "compactPromotedVideoRenderer",
    "bannerPromoRenderer",
    "statementBannerRenderer",
    "mealbarPromoRenderer",
    "inFeedAdLayoutRenderer",
    "actionCompanionAdRenderer",
    "displayAdRenderer",
    "brandVideoSingletonRenderer",
    "videoMastheadAdRenderer",
    "primetimePromoRenderer",
    "linearAdSequenceRenderer",
    "instreamVideoAdRenderer",
    "playerLegacyDesktopWatchAdsRenderer",
    "fulfillmentContent",
    "slotEntryTriggerData",
  ]);

  let adUrlPatterns = [
    "/pagead/",
    "/ptracking",
    "/api/stats/ads",
    "/get_midroll_info",
    "/pcs/activeview",
  ];

  let scrubEndpoints = [
    "/youtubei/v1/player",
    "/youtubei/v1/next",
    "/youtubei/v1/browse",
    "/youtubei/v1/search",
    "/youtubei/v1/get_watch",
    "/youtubei/v1/reel/reel_item_watch",
  ];

  let adDomSelector = [
    "ytd-ad-slot-renderer",
    "ytm-ad-slot-renderer",
    "ytm-promoted-sparkles-web-renderer",
    "ytm-promoted-sparkles-text-search-renderer",
    "ytm-companion-ad-renderer",
    "ytm-promoted-video-renderer",
    "ytd-in-feed-ad-layout-renderer",
    "ytd-companion-slot-renderer",
    "ytd-ads-engagement-panel-content-renderer",
    'ytd-engagement-panel-section-list-renderer[target-id="engagement-panel-ads"]',
    "#player-ads",
    "#masthead-ad",
    "ytd-enforcement-message-view-model",
  ].join(",");

  function applyOta(otaConfig) {
    if (!otaConfig || !otaConfig.youtube) return;
    const yt = otaConfig.youtube;
    if (Array.isArray(yt.adKeys)) {
      yt.adKeys.forEach((k) => {
        if (typeof k === "string" && k) AD_KEYS.add(k);
      });
    }
    if (Array.isArray(yt.adUrlPatterns) && yt.adUrlPatterns.length > 0) {
      adUrlPatterns = yt.adUrlPatterns.filter((x) => typeof x === "string");
    }
    if (Array.isArray(yt.scrubEndpoints) && yt.scrubEndpoints.length > 0) {
      scrubEndpoints = yt.scrubEndpoints.filter((x) => typeof x === "string");
    }
    if (Array.isArray(yt.adDomSelectors) && yt.adDomSelectors.length > 0) {
      adDomSelector = yt.adDomSelectors.filter((x) => typeof x === "string").join(",");
    }
  }

  window.addEventListener("message", (ev) => {
    if (ev.source === window && ev.data && ev.data.type === "NULLAD_CONFIG") {
      const p = ev.data.payload || {};
      active = Boolean(p.enabled !== false && p.youtubeEnabled !== false);
      bgPlay = Boolean(p.enabled !== false && p.bgPlayEnabled !== false);
      if (p.otaConfig) applyOta(p.otaConfig);
    }
  });

  // Enable YouTube Background Play on iOS Safari (prevents auto-pause when switching tabs/locking)
  try {
    const origHidden = Object.getOwnPropertyDescriptor(Document.prototype, "hidden")?.get;
    const origVis = Object.getOwnPropertyDescriptor(Document.prototype, "visibilityState")?.get;
    Object.defineProperty(document, "hidden", {
      configurable: true,
      get() {
        return bgPlay ? false : origHidden ? origHidden.call(document) : false;
      },
    });
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      get() {
        return bgPlay ? "visible" : origVis ? origVis.call(document) : "visible";
      },
    });
    window.addEventListener(
      "visibilitychange",
      (ev) => {
        if (bgPlay) ev.stopImmediatePropagation();
      },
      true
    );
    document.addEventListener(
      "visibilitychange",
      (ev) => {
        if (bgPlay) ev.stopImmediatePropagation();
      },
      true
    );
  } catch (_) {}

  function notifyHit(count) {
    if (count > 0) {
      window.postMessage({ type: "NULLAD_HIT", count }, "*");
    }
  }

  function hasAdKey(obj) {
    if (!obj || typeof obj !== "object") return false;
    for (const k of Object.keys(obj)) {
      if (AD_KEYS.has(k)) return true;
    }
    const ep = obj.engagementPanelSectionListRenderer;
    if (ep && typeof ep === "object") {
      if (
        ep.targetId === "engagement-panel-ads" ||
        (typeof ep.targetId === "string" && ep.targetId.includes("ads")) ||
        (ep.content && ep.content.adsEngagementPanelContentRenderer)
      ) {
        return true;
      }
    }
    if (obj.richItemRenderer && obj.richItemRenderer.content) {
      for (const k of Object.keys(obj.richItemRenderer.content)) {
        if (AD_KEYS.has(k)) return true;
      }
    }
    return false;
  }

  function scrubObject(node) {
    if (!node || typeof node !== "object") return 0;
    let removed = 0;

    if (Array.isArray(node)) {
      for (let i = node.length - 1; i >= 0; i--) {
        if (hasAdKey(node[i])) {
          node.splice(i, 1);
          removed += 1;
        } else {
          removed += scrubObject(node[i]);
        }
      }
      return removed;
    }

    for (const key of Object.keys(node)) {
      if (AD_KEYS.has(key)) {
        const val = node[key];
        removed += Array.isArray(val) ? Math.max(val.length, 1) : 1;
        delete node[key];
      } else {
        removed += scrubObject(node[key]);
      }
    }
    return removed;
  }

  function hookGlobalProperty(propName) {
    let internalVal;
    try {
      const existing = window[propName];
      if (existing) {
        if (active) notifyHit(scrubObject(existing));
        internalVal = existing;
      }
      Object.defineProperty(window, propName, {
        configurable: true,
        enumerable: true,
        get() {
          return internalVal;
        },
        set(val) {
          if (active && val && typeof val === "object") {
            notifyHit(scrubObject(val));
          }
          internalVal = val;
        },
      });
    } catch (_) {}
  }

  hookGlobalProperty("ytInitialPlayerResponse");
  hookGlobalProperty("ytInitialData");

  const origFetch = window.fetch;
  if (typeof origFetch === "function") {
    window.fetch = async function (input, init) {
      if (!active) return origFetch.apply(this, arguments);
      const url = typeof input === "string" ? input : (input && input.url) || "";

      if (adUrlPatterns.some((p) => url.includes(p))) {
        notifyHit(1);
        return new Response("", { status: 204 });
      }

      const resp = await origFetch.apply(this, arguments);
      if (scrubEndpoints.some((p) => url.includes(p))) {
        try {
          const ct = (resp.headers.get("content-type") || "").toLowerCase();
          if (ct.includes("json")) {
            const data = await resp.clone().json();
            const count = scrubObject(data);
            if (count > 0) {
              notifyHit(count);
              const headers = new Headers(resp.headers);
              headers.delete("content-length");
              return new Response(JSON.stringify(data), {
                status: resp.status,
                statusText: resp.statusText,
                headers,
              });
            }
          }
        } catch (_) {}
      }
      return resp;
    };
  }

  const origJsonParse = JSON.parse;
  JSON.parse = function () {
    const parsed = origJsonParse.apply(this, arguments);
    if (
      active &&
      parsed &&
      typeof parsed === "object" &&
      (parsed.adPlacements ||
        parsed.playerAds ||
        parsed.adSlots ||
        parsed.engagementPanels)
    ) {
      notifyHit(scrubObject(parsed));
    }
    return parsed;
  };

  let savedMuted = null;
  setInterval(() => {
    if (!active) return;

    const player =
      document.getElementById("movie_player") ||
      document.querySelector(".html5-video-player");
    const video =
      document.querySelector("video.html5-main-video") ||
      document.querySelector("video");
    const isAd =
      player &&
      (player.classList.contains("ad-showing") ||
        player.classList.contains("ad-interrupting"));

    if (isAd && video) {
      if (savedMuted === null) savedMuted = video.muted;
      video.muted = true;
      try {
        video.playbackRate = 16;
      } catch (_) {}
      if (Number.isFinite(video.duration) && video.duration > 0) {
        video.currentTime = Math.max(0, video.duration - 0.05);
      }
      document
        .querySelectorAll(
          ".ytp-skip-ad-button, .ytp-ad-skip-button, .ytp-ad-skip-button-modern, .ytp-skip-ad-button__text, button[id^='skip-button']"
        )
        .forEach((btn) => {
          btn.click();
          notifyHit(1);
        });
    } else if (savedMuted !== null && video) {
      video.muted = savedMuted;
      try {
        if (video.playbackRate > 2) video.playbackRate = 1;
      } catch (_) {}
      savedMuted = null;
    }

    if (adDomSelector) {
      try {
        document.querySelectorAll(adDomSelector).forEach((el) => {
          el.remove();
          notifyHit(1);
        });
      } catch (_) {}
    }
  }, 300);
})();
