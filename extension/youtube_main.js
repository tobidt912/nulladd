// extension/youtube_main.js (MAIN world, document_start)
// BotGuard-safe YouTube ad scrubbing + playback-preserving watchdog — by Tran Thanh Dat
(function () {
  if (window.__nulladYtExt) return;
  window.__nulladYtExt = true;

  let active = true;
  const origJsonParse = JSON.parse;
  const origJsonStringify = JSON.stringify;

  const PROTECTED_KEYS = new Set([
    "playabilityStatus",
    "errorScreen",
    "playerErrorMessageRenderer",
    "enforcementMessageViewModel",
    "enforcementMessageRenderer",
    "adBlockerDetectedRenderer",
    "streamingData",
    "videoDetails",
  ]);

  // Preserve YouTube's internal playback & heartbeat bookkeeping keys so player integrity never breaks
  const PLAYBACK_METADATA_KEYS = new Set([
    "playerAds",
    "adBreakHeartbeatParams",
    "adBreakParams",
    "adNextParams",
    "adThrottlingParams",
    "adLoggingData",
  ]);

  let scrubEndpoints = [
    "/youtubei/v1/player",
    "/youtubei/v1/player/ad_break",
    "/youtubei/v1/next",
    "/youtubei/v1/browse",
    "/youtubei/v1/search",
    "/youtubei/v1/get_watch",
    "/youtubei/v1/navigation/resolve_url",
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
  ].join(",");

  // Replace ad placement arrays with [] instead of deleting to avoid TypeError inside YouTube's player
  const EMPTY_ARRAY_KEYS = new Set(["adPlacements", "adSlots"]);

  // Pure ad renderer wrappers safe to remove from feed/sidebar lists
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

  window.addEventListener("message", (ev) => {
    if (ev.source === window && ev.data && ev.data.type === "NULLAD_CONFIG") {
      const p = ev.data.payload || {};
      active = Boolean(p.enabled !== false && p.youtubeEnabled !== false);
      const yt = p.otaConfig && p.otaConfig.youtube;
      if (yt) {
        if (Array.isArray(yt.adKeys)) {
          yt.adKeys.forEach((k) => {
            if (typeof k !== "string" || !k) return;
            if (EMPTY_ARRAY_KEYS.has(k) || PROTECTED_KEYS.has(k) || PLAYBACK_METADATA_KEYS.has(k)) return;
            if (/Renderer$/i.test(k)) AD_RENDERER_KEYS.add(k);
          });
        }
        if (Array.isArray(yt.scrubEndpoints) && yt.scrubEndpoints.length) {
          scrubEndpoints = yt.scrubEndpoints.filter((x) => typeof x === "string" && x);
        }
        if (Array.isArray(yt.adDomSelectors) && yt.adDomSelectors.length) {
          const filtered = yt.adDomSelectors.filter(
            (x) =>
              typeof x === "string" &&
              !/enforcement|playability|error|dialog|popup/i.test(x) &&
              x !== "#player-ads" &&
              x !== "#masthead-ad"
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
      if (PROTECTED_KEYS.has(key) || PLAYBACK_METADATA_KEYS.has(key)) continue;
      if (EMPTY_ARRAY_KEYS.has(key)) {
        const val = node[key];
        if (Array.isArray(val) && val.length > 0) {
          removed += val.length;
          node[key] = [];
        } else if (val && !Array.isArray(val)) {
          removed += 1;
          node[key] = [];
        }
      } else if (AD_RENDERER_KEYS.has(key)) {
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

  function findBalancedJsonEnd(text, start) {
    if (text[start] !== "{") return -1;
    let depth = 0,
      inStr = false,
      escaped = false;
    for (let i = start; i < text.length; i++) {
      const ch = text[i];
      if (inStr) {
        if (escaped) escaped = false;
        else if (ch === "\\") escaped = true;
        else if (ch === '"') inStr = false;
        continue;
      }
      if (ch === '"') inStr = true;
      else if (ch === "{") depth++;
      else if (ch === "}") {
        depth--;
        if (depth === 0) return i + 1;
      }
    }
    return -1;
  }

  function scrubMultipartText(text) {
    if (typeof text !== "string" || !text.includes("\r\n\r\n{")) return null;
    let out = "",
      pos = 0,
      total = 0;
    while (pos < text.length) {
      const idx = text.indexOf("\r\n\r\n{", pos);
      if (idx === -1) {
        out += text.slice(pos);
        break;
      }
      const jsonStart = idx + 4;
      out += text.slice(pos, jsonStart);
      const jsonEnd = findBalancedJsonEnd(text, jsonStart);
      if (jsonEnd === -1) {
        out += text.slice(jsonStart);
        break;
      }
      const slice = text.slice(jsonStart, jsonEnd);
      try {
        const parsed = origJsonParse(slice);
        const count = scrubObject(parsed);
        if (count > 0) {
          out += origJsonStringify(parsed);
          total += count;
          pos = jsonEnd;
          continue;
        }
      } catch (_) {}
      out += slice;
      pos = jsonEnd;
    }
    return total > 0 ? { text: out, count: total } : null;
  }

  // Clean response-only fetch scrubbing: NEVER modifies outbound requests, NEVER fakes 200/204 on YouTube probes
  const origFetch = window.fetch;
  if (typeof origFetch === "function") {
    window.fetch = async function (input, init) {
      const resp = await origFetch.apply(this, arguments);
      if (!active) return resp;
      const url = typeof input === "string" ? input : (input && input.url) || "";
      if (!scrubEndpoints.some((p) => url.includes(p))) return resp;

      try {
        const ct = (resp.headers.get("content-type") || "").toLowerCase();
        if (ct.includes("json")) {
          const data = await resp.clone().json();
          const count = scrubObject(data);
          if (count > 0) {
            notifyHit(count);
            const headers = new Headers(resp.headers);
            headers.delete("content-length");
            return new Response(origJsonStringify(data), {
              status: resp.status,
              statusText: resp.statusText,
              headers,
            });
          }
        } else if (ct.includes("multipart")) {
          const cleaned = scrubMultipartText(await resp.clone().text());
          if (cleaned) {
            notifyHit(cleaned.count);
            const headers = new Headers(resp.headers);
            headers.delete("content-length");
            return new Response(cleaned.text, {
              status: resp.status,
              statusText: resp.statusText,
              headers,
            });
          }
        }
      } catch (_) {}
      return resp;
    };
  }

  // --- Playback-safe Watchdog: skips ads cleanly, respects user pause, handles idle & hard adblock walls ---
  const EMBED_FALLBACK_ID = "nullad-embed-fallback";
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
      const paper = dlg.closest ? dlg.closest("tp-yt-paper-dialog") : null;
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

  function handleSoftEnforcementDialog(player, video) {
    try {
      const modals = document.querySelectorAll("tp-yt-paper-dialog ytd-enforcement-message-view-model");
      for (const modal of modals) {
        const paper = modal.closest ? modal.closest("tp-yt-paper-dialog") : null;
        if (!paper) continue;
        if (paper.style && paper.style.display === "none") continue;
        if (paper.getAttribute && paper.getAttribute("aria-hidden") === "true") continue;
        const dismissBtn =
          paper.querySelector("#dismiss-button button") ||
          paper.querySelector('button[aria-label="Close"]') ||
          paper.querySelector('button[aria-label="Đóng"]');
        if (dismissBtn && (dismissBtn.offsetWidth > 0 || dismissBtn.offsetHeight > 0)) {
          dismissBtn.click();
          autoResumeUntil = Date.now() + 2500;
          resumeVideoCleanly(player, video);
          notifyHit(1);
        }
      }
    } catch (_) {}
  }

  function removeEmbedFallback() {
    try {
      const existing = document.getElementById(EMBED_FALLBACK_ID);
      if (existing) existing.remove();
    } catch (_) {}
  }

  function isHardAdblockWall(data) {
    const ps = data && data.playabilityStatus;
    if (!ps || !["ERROR", "UNPLAYABLE"].includes(ps.status)) return false;
    if (ps.errorScreen?.playerErrorMessageRenderer?.playerCaptchaViewModel) return false;
    const text = origJsonStringify(ps).toLowerCase();
    return /ad[ -]?block|chặn quảng cáo|cho phép quảng cáo|allow youtube ads|youtube\/answer\/3037019|enforcementmessageviewmodel|adblockerdetectedrenderer/.test(text);
  }

  function findVisibleHardWall() {
    try {
      const nodes = document.querySelectorAll(
        "#error-screen, yt-playability-error-supported-renderers, #player-error-message-container, ytd-enforcement-message-view-model"
      );
      for (const el of nodes) {
        if (!el || !(el.offsetWidth > 0 || el.offsetHeight > 0)) continue;
        if (el.closest && el.closest("tp-yt-paper-dialog")) continue;
        if (/ad[ -]?block|chặn quảng cáo|cho phép quảng cáo|allow youtube ads/i.test(el.textContent || "")) {
          return el;
        }
      }
    } catch (_) {}
    return null;
  }

  function mountEmbedFallback(videoId, startSeconds, wallEl) {
    if (!active || !videoId) return false;
    if (typeof location !== "undefined" && /\/embed\//i.test(String(location.pathname || ""))) return false;
    try {
      const existing = document.getElementById(EMBED_FALLBACK_ID);
      if (existing) {
        if (existing.dataset && existing.dataset.videoId === videoId) return true;
        existing.remove();
      }
      const candidates = [
        wallEl && wallEl.closest ? wallEl.closest("#error-screen") : null,
        wallEl,
        document.getElementById("error-screen"),
        document.querySelector("ytd-watch-flexy #player"),
        document.getElementById("player"),
        document.getElementById("ytd-player"),
      ];
      let host = null;
      for (const el of candidates) {
        if (el && (el.offsetWidth >= 200 || el.id === "ytd-player")) {
          host = el;
          break;
        }
      }
      if (!host || typeof document.createElement !== "function") return false;
      const wrap = document.createElement("div");
      wrap.id = EMBED_FALLBACK_ID;
      if (wrap.dataset) wrap.dataset.videoId = videoId;
      wrap.style.cssText =
        "position:absolute!important;inset:0!important;width:100%!important;height:100%!important;min-height:360px!important;z-index:2147483000!important;background:#000!important;border-radius:12px!important;overflow:hidden!important;display:block!important;visibility:visible!important;";
      const iframe = document.createElement("iframe");
      const startParam = startSeconds > 0 ? `&start=${Math.floor(startSeconds)}` : "";
      iframe.src = `https://www.youtube-nocookie.com/embed/${encodeURIComponent(videoId)}?autoplay=1&rel=0&modestbranding=1${startParam}`;
      iframe.referrerPolicy = "strict-origin-when-cross-origin";
      iframe.style.cssText = "width:100%!important;height:100%!important;border:0!important;display:block!important;visibility:visible!important;";
      iframe.setAttribute("allow", "autoplay; encrypted-media; picture-in-picture; fullscreen");
      iframe.setAttribute("allowfullscreen", "true");
      wrap.appendChild(iframe);
      if (host.style && (!host.style.position || host.style.position === "static")) {
        host.style.position = "relative";
      }
      host.appendChild(wrap);
      const v = document.querySelector("video.html5-main-video");
      if (v && !v.paused) {
        try { v.pause(); } catch (_) {}
      }
      notifyHit(1);
      return true;
    } catch (_) {
      return false;
    }
  }

  setInterval(() => {
    if (!active) {
      removeEmbedFallback();
      return;
    }

    const player = document.getElementById("movie_player");
    const video = document.querySelector("video.html5-main-video");

    // 1. Clean up embed fallback if user navigated to another video or normal player recovered
    const urlId =
      typeof location !== "undefined" && location.href
        ? (() => { try { return new URL(location.href).searchParams.get("v"); } catch (_) { return null; } })()
        : null;
    const existingFallback = document.getElementById(EMBED_FALLBACK_ID);
    if (existingFallback && urlId && existingFallback.dataset?.videoId && existingFallback.dataset.videoId !== urlId) {
      existingFallback.remove();
    }

    // 2. Soft dismissable enforcement modal -> click dismiss & resume
    handleSoftEnforcementDialog(player, video);

    // 3. Hard adblock wall -> mount cookieless embed player
    try {
      const data = player?.getPlayerResponse?.();
      if (data?.playabilityStatus?.status === "OK") {
        removeEmbedFallback();
      } else {
        const wallEl = findVisibleHardWall();
        if (isHardAdblockWall(data) || wallEl) {
          const id = data?.videoDetails?.videoId || player?.getVideoData?.()?.video_id || urlId;
          const time = data?.videoDetails?.isLive ? 0 : (Number(player?.getCurrentTime?.() ?? video?.currentTime) || 0);
          if (id) mountEmbedFallback(id, time, wallEl);
        }
      }
    } catch (_) {}

    // 4. Skip Server-Side Ad Insertion (SSAP, AD) segments directly when active
    try {
      const stats = player?.getStatsForNerds?.();
      const progress = player?.getProgressState?.();
      if (
        stats &&
        typeof stats.debug_info === "string" &&
        stats.debug_info.startsWith("SSAP, AD") &&
        progress &&
        progress.duration > 0 &&
        typeof player.seekTo === "function"
      ) {
        player.seekTo(progress.duration);
        notifyHit(1);
      }
    } catch (_) {}

    // 5. Fallback skip for any visible pre-roll/mid-roll ad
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

    // 6. Auto-dismiss YouTube's "Video paused. Continue watching?" inactivity popup
    handleContinueWatchingDialog(player, video);

    // 7. Clean non-dialog feed/sidebar ad DOM elements
    if (adDomSelector) {
      try {
        document.querySelectorAll(adDomSelector).forEach((el) => {
          if (el.closest && el.closest("tp-yt-paper-dialog")) return;
          if (/enforcement|playability|error/i.test(el.tagName || "")) return;
          if (el.dataset && el.dataset.nulladRemoved) return;
          if (el.dataset) el.dataset.nulladRemoved = "1";
          el.remove();
          notifyHit(1);
        });
      } catch (_) {}
    }

    if (autoResumeUntil > Date.now() && video && video.paused && !video.ended) {
      resumeVideoCleanly(player, video);
    }
  }, 350);
})();
