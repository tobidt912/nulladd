// extension/youtube_main.js (MAIN world, document_start)
// Safe ad scrubbing + playback-preserving watchdog — by Tran Thanh Dat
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

  // Keys that should be replaced with [] instead of deleted so YouTube's player never throws TypeError
  const EMPTY_ARRAY_KEYS = new Set(["adPlacements", "playerAds", "adSlots"]);

  // Pure ad renderer wrapper keys — safe to splice whole item when present as direct child in a list
  const AD_RENDERER_KEYS = new Set([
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
  ]);

  // Property-only ad metadata keys — delete key from object, NEVER splice the enclosing array object!
  const AD_PROP_KEYS = new Set([
    "adBreakHeartbeatParams",
    "adBreakParams",
    "adNextParams",
    "adThrottlingParams",
    "adLoggingData",
  ]);

  window.addEventListener("message", (ev) => {
    if (ev.source === window && ev.data && ev.data.type === "NULLAD_CONFIG") {
      const p = ev.data.payload || {};
      active = Boolean(p.enabled !== false && p.youtubeEnabled !== false);
      const yt = p.otaConfig && p.otaConfig.youtube;
      if (yt) {
        if (Array.isArray(yt.adKeys)) {
          yt.adKeys.forEach((k) => {
            if (typeof k !== "string" || !k) return;
            if (EMPTY_ARRAY_KEYS.has(k)) return;
            if (/Renderer$/i.test(k)) AD_RENDERER_KEYS.add(k);
            else if (k !== "fulfillmentContent" && k !== "slotEntryTriggerData") AD_PROP_KEYS.add(k);
          });
        }
        if (Array.isArray(yt.adUrlPatterns) && yt.adUrlPatterns.length) {
          adUrlPatterns = yt.adUrlPatterns.filter((x) => typeof x === "string");
        }
        if (Array.isArray(yt.scrubEndpoints) && yt.scrubEndpoints.length) {
          scrubEndpoints = yt.scrubEndpoints.filter((x) => typeof x === "string");
        }
        if (Array.isArray(yt.adDomSelectors) && yt.adDomSelectors.length) {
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

  function isPureAdArrayItem(obj) {
    if (!obj || typeof obj !== "object" || Array.isArray(obj)) return false;
    // Never splice real player / watch / playlist containers even if they carry nested ad fields
    if (obj.playerResponse || obj.watchNextResponse || obj.videoDetails || obj.streamingData) {
      return false;
    }
    for (const k of Object.keys(obj)) {
      if (AD_RENDERER_KEYS.has(k)) return true;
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
        if (AD_RENDERER_KEYS.has(k)) return true;
      }
    }
    return false;
  }

  function scrubObject(node) {
    if (!node || typeof node !== "object") return 0;
    let removed = 0;

    if (Array.isArray(node)) {
      for (let i = node.length - 1; i >= 0; i--) {
        if (isPureAdArrayItem(node[i])) {
          node.splice(i, 1);
          removed += 1;
        } else {
          removed += scrubObject(node[i]);
        }
      }
      return removed;
    }

    for (const key of Object.keys(node)) {
      if (EMPTY_ARRAY_KEYS.has(key)) {
        const val = node[key];
        if (Array.isArray(val) && val.length > 0) {
          removed += val.length;
          node[key] = [];
        } else if (val && !Array.isArray(val)) {
          removed += 1;
          node[key] = [];
        }
      } else if (AD_RENDERER_KEYS.has(key) || AD_PROP_KEYS.has(key)) {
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

  if (typeof navigator !== "undefined" && typeof navigator.sendBeacon === "function") {
    const origBeacon = navigator.sendBeacon.bind(navigator);
    navigator.sendBeacon = function (url, data) {
      if (active && typeof url === "string" && adUrlPatterns.some((p) => url.includes(p))) {
        notifyHit(1);
        return true;
      }
      return origBeacon(url, data);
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
        Object.defineProperty(this, "status", { configurable: true, value: 204 });
        Object.defineProperty(this, "readyState", { configurable: true, value: 4 });
        Object.defineProperty(this, "responseText", { configurable: true, value: "" });
        if (typeof this.onload === "function") this.onload();
      } catch (_) {}
      return;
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
      ((Array.isArray(parsed.adPlacements) && parsed.adPlacements.length > 0) ||
        (Array.isArray(parsed.playerAds) && parsed.playerAds.length > 0) ||
        (Array.isArray(parsed.adSlots) && parsed.adSlots.length > 0) ||
        Array.isArray(parsed.engagementPanels))
    ) {
      const removed = scrubObject(parsed);
      if (removed > 0) notifyHit(removed);
    }
    return parsed;
  };

  // --- Playback-safe Watchdog: track user intent, prevent false seeks, auto-dismiss "Continue watching?" & enforcement pauses ---
  let savedMuted = null;
  let lastAdSkipAt = 0;
  let lastSeekedAdKey = "";
  let userPausedAt = 0;
  let autoResumeUntil = 0;

  function markUserInteraction() {
    userPausedAt = Date.now();
    autoResumeUntil = 0;
  }

  document.addEventListener(
    "pointerdown",
    (e) => {
      const target = e.target;
      if (!target || typeof target.closest !== "function") return;
      if (
        target.closest(".ytp-play-button") ||
        target.closest("video.html5-main-video") ||
        target.closest(".html5-video-container")
      ) {
        markUserInteraction();
      }
    },
    true
  );

  document.addEventListener(
    "keydown",
    (e) => {
      if (e.key === " " || e.key === "k" || e.key === "K" || e.key === "MediaPlayPause") {
        markUserInteraction();
      }
    },
    true
  );

  function resumeVideoCleanly(player, video) {
    if (!video || !video.paused) return;
    if (Date.now() - userPausedAt < 2000) return;
    try {
      if (player && typeof player.playVideo === "function") {
        player.playVideo();
      }
    } catch (_) {}
    try {
      const p = video.play();
      if (p && typeof p.catch === "function") p.catch(() => {});
    } catch (_) {}
  }

  function hasVisibleAdOverlay(player) {
    if (!player) return false;
    const adIndicators = player.querySelectorAll(
      ".ytp-ad-player-overlay, .ytp-ad-player-overlay-layout, .ytp-ad-text, .ytp-ad-preview-container, .ytp-ad-simple-ad-badge, .ytp-skip-ad-button, .ytp-ad-skip-button-modern"
    );
    for (const el of adIndicators) {
      if (el && (el.offsetWidth > 0 || el.offsetHeight > 0)) return true;
    }
    return false;
  }

  function handleContinueWatchingDialog(player, video) {
    const dialogs = document.querySelectorAll("tp-yt-paper-dialog yt-confirm-dialog-renderer");
    for (const dlg of dialogs) {
      const paper = dlg.closest("tp-yt-paper-dialog");
      if (!paper) continue;
      if (paper.style && paper.style.display === "none") continue;
      if (paper.getAttribute && paper.getAttribute("aria-hidden") === "true") continue;

      const txt = (dlg.textContent || "").toLowerCase();
      const isIdlePausePrompt =
        txt.includes("continue watching") ||
        txt.includes("tiếp tục xem") ||
        txt.includes("video paused") ||
        txt.includes("video đã tạm dừng");
      if (!isIdlePausePrompt) continue;

      const confirmBtn =
        dlg.querySelector("#confirm-button button") ||
        dlg.querySelector("yt-button-renderer#confirm-button");
      if (confirmBtn) {
        confirmBtn.click();
        autoResumeUntil = Date.now() + 2500;
        resumeVideoCleanly(player, video);
      }
    }
  }

  setInterval(() => {
    if (!active) return;

    const player = document.getElementById("movie_player");
    const video = document.querySelector("video.html5-main-video");
    const hasAdClass = Boolean(
      player &&
        (player.classList.contains("ad-showing") ||
          player.classList.contains("ad-interrupting"))
    );
    const isConfirmedAd = hasAdClass && hasVisibleAdOverlay(player);

    if (isConfirmedAd && video) {
      if (savedMuted === null) savedMuted = video.muted;
      video.muted = true;
      try {
        if (video.playbackRate < 8) video.playbackRate = 8;
      } catch (_) {}

      // Only seek once per unique short ad so we NEVER seek the main song during transition!
      if (Number.isFinite(video.duration) && video.duration > 0 && video.duration <= 180) {
        const adKey = `${video.currentSrc || video.src || ""}|${Math.round(video.duration)}`;
        if (adKey !== lastSeekedAdKey && video.currentTime < video.duration - 0.35) {
          lastSeekedAdKey = adKey;
          try {
            video.currentTime = Math.max(0, video.duration - 0.15);
          } catch (_) {}
        }
      }

      document
        .querySelectorAll(
          ".ytp-skip-ad-button, .ytp-ad-skip-button, .ytp-ad-skip-button-modern, .ytp-skip-ad-button__text, .ytp-ad-skip-button-slot button, button[id^='skip-button']"
        )
        .forEach((btn) => {
          if (btn.offsetWidth > 0 || btn.offsetHeight > 0) {
            btn.click();
            if (Date.now() - lastAdSkipAt > 2000) {
              lastAdSkipAt = Date.now();
              notifyHit(1);
            }
          }
        });
    } else if (savedMuted !== null && video) {
      video.muted = savedMuted;
      try {
        if (video.playbackRate > 2) video.playbackRate = 1;
      } catch (_) {}
      savedMuted = null;
      lastSeekedAdKey = "";
      autoResumeUntil = Date.now() + 2000;
      resumeVideoCleanly(player, video);
    }

    // Dismiss YouTube's "Video paused. Continue watching?" inactivity popup automatically
    handleContinueWatchingDialog(player, video);

    // Dismiss ad DOM & enforcement popups cleanly without leaving playback paused
    if (adDomSelector) {
      try {
        document.querySelectorAll(adDomSelector).forEach((el) => {
          if (el.dataset && el.dataset.nulladRemoved) return;
          const isEnforcement =
            el.tagName && el.tagName.toLowerCase() === "ytd-enforcement-message-view-model";
          const hasRealContent =
            el.childElementCount > 0 || (el.textContent && el.textContent.trim().length > 0);
          const dialog = el.closest("tp-yt-paper-dialog");
          if (dialog) {
            if (isEnforcement) {
              const dismissBtn =
                dialog.querySelector("#dismiss-button button") ||
                dialog.querySelector('button[aria-label="Close"]') ||
                dialog.querySelector('button[aria-label="Đóng"]');
              if (dismissBtn) {
                try { dismissBtn.click(); } catch (_) {}
              }
            }
            dialog.remove();
            const backdrop = document.querySelector("tp-yt-iron-overlay-backdrop");
            if (backdrop) backdrop.remove();
            autoResumeUntil = Date.now() + 2500;
            resumeVideoCleanly(player, video);
            notifyHit(1);
          } else {
            el.remove();
            if (isEnforcement) {
              autoResumeUntil = Date.now() + 2500;
              resumeVideoCleanly(player, video);
            }
            if (hasRealContent) notifyHit(1);
          }
        });
      } catch (_) {}
    }

    // Complete pending auto-resume window if YouTube's delayed pause fired right after popup/ad cleared
    if (autoResumeUntil > Date.now() && video && video.paused && !video.ended) {
      resumeVideoCleanly(player, video);
    }
  }, 350);
})();
