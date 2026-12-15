// extension/youtube_main.js (MAIN world, document_start)
(function () {
  if (window.__nulladYtExt) return;
  window.__nulladYtExt = true;

  let active = true;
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
    "ytd-in-feed-ad-layout-renderer",
    "ytd-promoted-sparkles-web-renderer",
    "ytd-promoted-sparkles-text-search-renderer",
    "ytd-promoted-video-renderer",
    "ytd-compact-promoted-video-renderer",
    "ytd-companion-slot-renderer",
    "ytd-action-companion-ad-renderer",
    "ytd-player-legacy-desktop-watch-ads-renderer",
    "ytd-ads-engagement-panel-content-renderer",
    'ytd-engagement-panel-section-list-renderer[target-id="engagement-panel-ads"]',
    "ytd-enforcement-message-view-model",
  ].join(",");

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

  window.addEventListener("message", (ev) => {
    if (ev.source === window && ev.data && ev.data.type === "NULLAD_CONFIG") {
      const p = ev.data.payload || {};
      active = Boolean(p.enabled !== false && p.youtubeEnabled !== false);
      const yt = p.otaConfig && p.otaConfig.youtube;
      if (yt) {
        if (Array.isArray(yt.adKeys)) {
          yt.adKeys.forEach((k) => {
            if (typeof k === "string" && k) AD_KEYS.add(k);
          });
        }
        if (Array.isArray(yt.adUrlPatterns) && yt.adUrlPatterns.length) {
          adUrlPatterns = yt.adUrlPatterns.filter((x) => typeof x === "string");
        }
        if (Array.isArray(yt.scrubEndpoints) && yt.scrubEndpoints.length) {
          scrubEndpoints = yt.scrubEndpoints.filter((x) => typeof x === "string");
        }
        if (Array.isArray(yt.adDomSelectors) && yt.adDomSelectors.length) {
          // Never repeatedly strip static empty wrapper IDs like #player-ads (cosmetic.css hides them)
          const filtered = yt.adDomSelectors.filter(
            (x) => typeof x === "string" && x !== "#player-ads" && x !== "#masthead-ad"
          );
          if (filtered.length) adDomSelector = filtered.join(",");
        }
      }
    }
  });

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

  const origXhrOpen = XMLHttpRequest.prototype.open;
  const origXhrSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (method, url) {
    this.__nulladUrl = typeof url === "string" ? url : "";
    return origXhrOpen.apply(this, arguments);
  };
  XMLHttpRequest.prototype.send = function () {
    if (active && this.__nulladUrl && adUrlPatterns.some((p) => this.__nulladUrl.includes(p))) {
      notifyHit(1);
      try {
        Object.defineProperty(this, "status", { value: 204 });
        Object.defineProperty(this, "readyState", { value: 4 });
        Object.defineProperty(this, "responseText", { value: "" });
        if (typeof this.onload === "function") this.onload();
      } catch (_) {}
      return;
    }
    if (active && this.__nulladUrl && scrubEndpoints.some((p) => this.__nulladUrl.includes(p))) {
      this.addEventListener("readystatechange", function () {
        if (this.readyState === 4 && this.status === 200 && typeof this.responseText === "string") {
          try {
            const parsed = origJsonParse(this.responseText);
            const count = scrubObject(parsed);
            if (count > 0) {
              notifyHit(count);
              const cleanStr = JSON.stringify(parsed);
              Object.defineProperty(this, "responseText", { value: cleanStr });
              Object.defineProperty(this, "response", { value: cleanStr });
            }
          } catch (_) {}
        }
      });
    }
    return origXhrSend.apply(this, arguments);
  };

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
      const removed = scrubObject(parsed);
      if (removed > 0) notifyHit(removed);
    }
    return parsed;
  };

  // Fallback watchdog: auto-skip any server-side inserted ad & dismiss enforcement popups
  let savedMuted = null;
  let lastAdSkipAt = 0;

  setInterval(() => {
    if (!active) return;

    const player = document.getElementById("movie_player");
    const video = document.querySelector("video.html5-main-video");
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
          ".ytp-skip-ad-button, .ytp-ad-skip-button, .ytp-ad-skip-button-modern, .ytp-skip-ad-button__text, .ytp-ad-skip-button-slot button, button[id^='skip-button']"
        )
        .forEach((btn) => {
          btn.click();
          if (Date.now() - lastAdSkipAt > 2000) {
            lastAdSkipAt = Date.now();
            notifyHit(1);
          }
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
          if (el.dataset && el.dataset.nulladRemoved) return;
          const hasRealContent =
            el.childElementCount > 0 || (el.textContent && el.textContent.trim().length > 0);
          const dialog = el.closest("tp-yt-paper-dialog");
          if (dialog) {
            dialog.remove();
            const backdrop = document.querySelector("tp-yt-iron-overlay-backdrop");
            if (backdrop) backdrop.remove();
            if (video && video.paused) video.play().catch(() => {});
            notifyHit(1);
          } else {
            el.remove();
            if (hasRealContent) notifyHit(1);
          }
        });
      } catch (_) {}
    }
  }, 350);
})();
