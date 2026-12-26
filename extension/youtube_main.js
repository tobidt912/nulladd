// extension/youtube_main.js (MAIN world, document_start)
// Safe ad scrubbing + playback-preserving watchdog — by Tran Thanh Dat
(function () {
  if (window.__nulladYtExt) return;
  window.__nulladYtExt = true;

  let active = true;
  // uAssets' current YouTube fix targets the callback registering this exact event.
  // Keep ordinary promise fulfillment/rejection and disabled mode unchanged.
  const originalThen = Promise.prototype.then;
  const originalFunctionToString = Function.prototype.toString;
  const maskedFnStrings = new WeakMap();
  function maskNative(fn, origFn) {
    if (typeof fn === "function" && typeof origFn === "function") {
      try {
        maskedFnStrings.set(fn, originalFunctionToString.call(origFn));
      } catch (_) {}
    }
    return fn;
  }
  const proxiedToString = new Proxy(originalFunctionToString, {
    apply(target, receiver, args) {
      if (maskedFnStrings.has(receiver)) return maskedFnStrings.get(receiver);
      return Reflect.apply(target, receiver, args);
    },
  });
  maskedFnStrings.set(proxiedToString, originalFunctionToString.call(originalFunctionToString));
  Function.prototype.toString = proxiedToString;

  Promise.prototype.then = maskNative(new Proxy(originalThen, {
    apply(target, receiver, args) {
      if (active && typeof args[0] === "function") {
        const source = originalFunctionToString.call(args[0]);
        if (source.includes("onAbnormalityDetected")) args[0] = () => undefined;
      }
      return Reflect.apply(target, receiver, args);
    },
  }), originalThen);
  // Deflate YouTube's 17s anti-adblock throttle timer (uAssets nano-stb).
  if (typeof window.setTimeout === "function") {
    const origSetTimeout = window.setTimeout;
    window.setTimeout = maskNative(new Proxy(origSetTimeout, {
      apply(target, receiver, args) {
        if (active && Number(args[1]) === 17000 && typeof args[0] === "function") {
          try {
            if (originalFunctionToString.call(args[0]).includes("[native code]")) {
              args[1] = 17;
            }
          } catch (_) {}
        }
        return Reflect.apply(target, receiver, args);
      },
    }), origSetTimeout);
  }
  let stallSignalPending = false;
  function isPlayerStalled(player) {
    if (!player) return false;
    try {
      const buffering = Boolean(player.getPlayerStateObject?.()?.isBuffering);
      if (!buffering) return false;
      const stats = player.getStatsForNerds?.();
      return stats?.buffer_health_seconds === "0.00 s" && stats?.resolution === "0x0";
    } catch (_) {
      return false;
    }
  }
  function noteAbnormalitySignal() {
    if (!active || stallSignalPending) return;
    try {
      const player = document.getElementById("movie_player");
      if (player && isPlayerStalled(player)) {
        stallSignalPending = true;
      }
    } catch (_) {}
  }
  if (typeof Map !== "undefined" && typeof Map.prototype.has === "function") {
    const origMapHas = Map.prototype.has;
    Map.prototype.has = maskNative(new Proxy(origMapHas, {
      apply(target, receiver, args) {
        if (active && args[0] === "onSnackbarMessage") noteAbnormalitySignal();
        return Reflect.apply(target, receiver, args);
      },
    }), origMapHas);
  }
  if (typeof Array !== "undefined" && typeof Array.prototype.push === "function") {
    const origArrayPush = Array.prototype.push;
    Array.prototype.push = maskNative(new Proxy(origArrayPush, {
      apply(target, receiver, args) {
        if (active) {
          const item = args[0];
          if (
            item &&
            typeof item === "object" &&
            item.constructor &&
            item.constructor.name === "Uint8Array" &&
            item.buffer &&
            item.buffer.byteLength === item.length &&
            (item.length === 104 || item.length === 105)
          ) {
            noteAbnormalitySignal();
          }
        }
        return Reflect.apply(target, receiver, args);
      },
    }), origArrayPush);
  }
  const origJsonParse = JSON.parse;
  const origJsonStringify = JSON.stringify;
  const PROTECTED_KEYS = new Set(["playabilityStatus", "errorScreen", "playerErrorMessageRenderer",
    "enforcementMessageViewModel", "enforcementMessageRenderer", "adBlockerDetectedRenderer"]);
  const PLAYBACK_METADATA_KEYS = new Set(["adBreakHeartbeatParams", "adBreakParams",
    "adNextParams", "adThrottlingParams", "adLoggingData"]);
  const isPlaybackProbe = (url) =>
    /^https?:\/\/(?:static\.doubleclick\.net\/instream\/ad_status\.js|(?:www\.)?googleadservices\.com\/pagead\/id|googleads\.g\.doubleclick\.net\/pagead\/id|(?:www\.|m\.|music\.)?youtube\.com\/pagead\/(?:id|lvz))(?:[?#]|$)/i.test(String(url));
  let adUrlPatterns = [
    "/pagead/",
    "/ptracking",
    "/api/stats/ads",
    "/get_midroll_info",
    "/pcs/activeview",
  ];
  let scrubEndpoints = [
    "/youtubei/v1/player",
    "/youtubei/v1/player/ad_break",
    "/youtubei/v1/next",
    "/youtubei/v1/browse",
    "/youtubei/v1/search",
    "/youtubei/v1/get_watch",
    "/youtubei/v1/navigation/resolve_url",
    "/youtubei/v1/reel/reel_item_watch",
    "/playlist?",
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
            if (EMPTY_ARRAY_KEYS.has(k) || PROTECTED_KEYS.has(k)) return;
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
            (x) => typeof x === "string" && !/enforcement|playability|error|dialog|popup/i.test(x) && x !== "#player-ads" && x !== "#masthead-ad"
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

  function scrubObject(node, preservePlaybackMetadata = false) {
    if (!node || typeof node !== "object") return 0;
    let removed = 0;

    if (Array.isArray(node)) {
      for (let i = node.length - 1; i >= 0; i--) {
        if (isPureAdArrayItem(node[i])) {
          node.splice(i, 1);
          removed += 1;
        } else {
          removed += scrubObject(node[i], preservePlaybackMetadata);
        }
      }
      return removed;
    }

    for (const key of Object.keys(node)) {
      if (PROTECTED_KEYS.has(key)) continue;
      if (PLAYBACK_METADATA_KEYS.has(key) || (preservePlaybackMetadata && key === "playerAds")) continue;
      if (EMPTY_ARRAY_KEYS.has(key)) {
        const val = node[key];
        if (Array.isArray(val) && val.length > 0) {
          removed += val.length;
          node[key] = [];
        } else if (val && !Array.isArray(val)) {
          removed += 1;
          node[key] = [];
        }
      } else if (AD_RENDERER_KEYS.has(key) || AD_PROP_KEYS.has(key) || key === "legacyImportant") {
        const val = node[key];
        removed += Array.isArray(val) ? Math.max(val.length, 1) : 1;
        delete node[key];
      } else if (key === "adClientParams" && node[key] && typeof node[key] === "object" && node[key].isAd) {
        delete node[key].isAd;
        removed += 1;
      } else {
        removed += scrubObject(node[key], preservePlaybackMetadata);
      }
    }
    return removed;
  }

  function hookGlobalProperty(propName) {
    let internalVal;
    try {
      const existing = window[propName];
      if (existing) {
        if (active) notifyHit(scrubObject(existing, true));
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
            notifyHit(scrubObject(val, true));
          }
          internalVal = val;
        },
      });
    } catch (_) {}
  }

  hookGlobalProperty("ytInitialPlayerResponse");
  hookGlobalProperty("ytInitialData");

  // Current YouTube filtering preserves playback bookkeeping and limits pruning to ad slots.
  // Playback-context alternatives follow uAssets' YouTube quick fixes. Each result must
  // come from the server; never turn an error into OK or fabricate a stream URL.
  // Reference: https://github.com/uBlockOrigin/uAssets/blob/master/filters/quick-fixes.txt
  const recoveryStates = new Map();
  const recoveryModes = ["channel", "oaeb", "eafg"];
  const isPlayerEndpoint = url => /\/youtubei\/v1\/player(?:[?#]|$)/.test(String(url));
  function playerRecoveryState(videoId) {
    let state = recoveryStates.get(videoId);
    if (!state) {
      state = { next: 0, preferred: null, lastReloadAt: 0 };
      recoveryStates.set(videoId, state);
      if (recoveryStates.size > 50) recoveryStates.delete(recoveryStates.keys().next().value);
    }
    return state;
  }
  function isAdblockWall(data) {
    const ps = data && data.playabilityStatus;
    if (!ps || !["ERROR", "UNPLAYABLE"].includes(ps.status)) return false;
    if (ps.errorScreen?.playerErrorMessageRenderer?.playerCaptchaViewModel) return false;
    const text = JSON.stringify(ps).toLowerCase();
    return /ad[ -]?block|chặn quảng cáo|cho phép quảng cáo|allow youtube ads|youtube\/answer\/3037019|enforcementmessageviewmodel|adblockerdetectedrenderer/.test(text);
  }
  function isPlayableResponse(data) {
    if (data?.playabilityStatus?.status !== "OK") return false;
    const sd = data.streamingData;
    return Boolean(sd && (sd.hlsManifestUrl || sd.dashManifestUrl ||
      [...(sd.formats || []), ...(sd.adaptiveFormats || [])].some(f => f.url || f.signatureCipher || f.cipher)));
  }
  function decodeBodyToString(body) {
    if (typeof body === "string") return body;
    if (typeof TextDecoder !== "undefined") {
      try {
        if (body instanceof ArrayBuffer) return new TextDecoder().decode(body);
        if (ArrayBuffer.isView(body)) return new TextDecoder().decode(body);
      } catch (_) {}
    }
    return null;
  }
  function parsePlayerBody(body) {
    const str = decodeBodyToString(body);
    if (typeof str !== "string") return null;
    try {
      const data = origJsonParse(str);
      const clientName = data.context?.client?.clientName;
      if (typeof data.videoId !== "string" || !data.videoId ||
          (clientName !== "WEB" && clientName !== "WEB_EMBEDDED_PLAYER")) return null;
      return data;
    } catch (_) { return null; }
  }
  function applyModeToPlayerObject(data, mode) {
    const next = {
      ...data,
      context: data.context ? { ...data.context, client: data.context.client ? { ...data.context.client } : undefined } : undefined,
    };
    if (mode === "channel" && next.context?.client) next.context.client.clientScreen = "CHANNEL";
    else if (mode === "oaeb") next.params = "oAEBogYBLg";
    else if (mode === "eafg") next.params = "eAFgAQ";
    const cpc = data.playbackContext?.contentPlaybackContext;
    if (cpc && typeof cpc.referer === "string" && !cpc.referer.endsWith("#reloadxhr")) {
      next.playbackContext = {
        ...data.playbackContext,
        contentPlaybackContext: { ...cpc, referer: `${cpc.referer}#reloadxhr` },
      };
    }
    return next;
  }
  function playerBodyForMode(body, mode) {
    const data = parsePlayerBody(body);
    if (!data) return body;
    return origJsonStringify(applyModeToPlayerObject(data, mode));
  }
  // Intercept outbound player request serialization (handles Network Machine / Uint8Array / Blob bodies too).
  JSON.stringify = maskNative(function (value, replacer, space) {
    if (active && value && typeof value === "object" && !Array.isArray(value) && typeof value.videoId === "string" && value.videoId) {
      const clientName = value.context?.client?.clientName;
      if (clientName === "WEB" || clientName === "WEB_EMBEDDED_PLAYER") {
        const state = recoveryStates.get(value.videoId);
        if (state && state.preferred !== null) {
          const mode = recoveryModes[state.preferred];
          if (mode) {
            return origJsonStringify.call(this, applyModeToPlayerObject(value, mode), replacer, space);
          }
        }
      }
    }
    return origJsonStringify.apply(this, arguments);
  }, origJsonStringify);
  function findBalancedJsonEnd(text, start) {
    if (text[start] !== "{") return -1;
    let depth = 0, inStr = false, escaped = false;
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
    let out = "", pos = 0, total = 0;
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
        const count = scrubObject(parsed, true);
        if (count > 0) {
          out += JSON.stringify(parsed);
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
  const EMBED_FALLBACK_ID = "nullad-embed-fallback";
  function removeEmbedFallback() {
    try {
      const existing = document.getElementById(EMBED_FALLBACK_ID);
      if (existing) existing.remove();
    } catch (_) {}
  }
  function findVisibleWallElement() {
    try {
      const nodes = document.querySelectorAll(
        "#error-screen, yt-playability-error-supported-renderers, #player-error-message-container, ytd-enforcement-message-view-model"
      );
      for (const el of nodes) {
        if (!el || !(el.offsetWidth > 0 || el.offsetHeight > 0)) continue;
        // Skip soft dismissable modal inside tp-yt-paper-dialog when it has its own dismiss button
        if (el.closest && el.closest("tp-yt-paper-dialog")) continue;
        if (/ad[ -]?block|chặn quảng cáo|cho phép quảng cáo|allow youtube ads/i.test(el.textContent || "")) {
          return el;
        }
      }
    } catch (_) {}
    return null;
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
  function findFallbackHost(wallEl) {
    const candidates = [
      wallEl && wallEl.closest ? wallEl.closest("#error-screen") : null,
      wallEl,
      document.getElementById("error-screen"),
      document.querySelector("ytd-watch-flexy #player"),
      document.getElementById("player"),
    ];
    for (const el of candidates) {
      if (el && el.offsetWidth >= 200 && el.offsetHeight >= 120) return el;
    }
    return (
      document.getElementById("error-screen") ||
      document.getElementById("player") ||
      document.getElementById("ytd-player") ||
      document.getElementById("player-container-outer") ||
      document.getElementById("movie_player")
    );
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
      const host = findFallbackHost(wallEl);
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
      // Pause underlying video element if any so audio never doubles
      const v = document.querySelector("video.html5-main-video");
      if (v && !v.paused) { try { v.pause(); } catch (_) {} }
      notifyHit(1);
      return true;
    } catch (_) {
      return false;
    }
  }
  function clearPlayerUnavailableIfPlayable(data) {
    if (!isPlayableResponse(data)) return;
    removeEmbedFallback();
    try {
      const flexy = document.querySelector("ytd-watch-flexy[player-unavailable]");
      if (flexy && typeof flexy.removeAttribute === "function") {
        flexy.removeAttribute("player-unavailable");
      }
    } catch (_) {}
  }
  function retryInitialPlayer(player, video) {
    if (!active) {
      removeEmbedFallback();
      return;
    }
    if (!player || typeof player.loadVideoById !== "function") return;
    try {
      const data = player.getPlayerResponse?.();
      clearPlayerUnavailableIfPlayable(data);
      const urlId = typeof location !== "undefined" && location.href
        ? (() => { try { return new URL(location.href).searchParams.get("v"); } catch (_) { return null; } })()
        : null;
      const existingFallback = document.getElementById(EMBED_FALLBACK_ID);
      if (existingFallback && urlId && existingFallback.dataset?.videoId && existingFallback.dataset.videoId !== urlId) {
        existingFallback.remove();
      }
      const wallEl = findVisibleWallElement();
      const visibleWall = Boolean(wallEl);
      const stalled = stallSignalPending && isPlayerStalled(player);
      if (!isAdblockWall(data) && !visibleWall && !stalled) return;
      const id = data?.videoDetails?.videoId || player.getVideoData?.()?.video_id || urlId;
      if (!id) return;
      const state = playerRecoveryState(id);
      const now = Date.now();
      const isLive = Boolean(data?.videoDetails?.isLive);
      const time = isLive ? 0 : (Number(player.getCurrentTime?.() ?? video?.currentTime) || 0);
      if (state.next >= recoveryModes.length) {
        // All native WEB recovery modes exhausted on a hard server wall: use cookieless embed player.
        if ((isAdblockWall(data) || visibleWall) && (!state.lastReloadAt || now - state.lastReloadAt >= 800)) {
          mountEmbedFallback(id, time, wallEl);
        }
        return;
      }
      if (state.lastReloadAt && now - state.lastReloadAt < 900) return;
      state.lastReloadAt = now;
      state.preferred = state.next++;
      stallSignalPending = false;
      const playlist = player.getPlaylist?.();
      const index = player.getPlaylistIndex?.();
      if (Array.isArray(playlist) && Number.isInteger(index) && playlist[index] === id &&
          typeof player.loadPlaylist === "function") {
        player.loadPlaylist(playlist, index, Math.max(0, time));
      } else {
        player.loadVideoById(id, Math.max(0, time));
      }
    } catch (_) {}
  }

  const origFetch = window.fetch;
  if (typeof origFetch === "function") {
    window.fetch = maskNative(async function (input, init) {
      if (!active) return origFetch.apply(this, arguments);
      const url = typeof input === "string" ? input : (input && input.url) || "";

      if (isPlaybackProbe(url)) return origFetch.apply(this, arguments);
      if (adUrlPatterns.some((p) => url.includes(p))) {
        notifyHit(1);
        const low = url.toLowerCase();
        if (low.includes("/pagead/") || low.includes("/get_midroll_info") || low.includes("get_ad_break")) {
          return new Response("{}", {
            status: 200,
            headers: { "content-type": "application/json; charset=utf-8" },
          });
        }
        return new Response(null, { status: 204 });
      }

      let replay = null;
      if (isPlayerEndpoint(url)) {
        try {
          const template = typeof Request !== "undefined" && input instanceof Request ? input.clone() : null;
          const body = typeof init?.body === "string" ? init.body : template ? await template.clone().text() : null;
          const parsed = parsePlayerBody(body);
          const method = String(init?.method || template?.method || "GET").toUpperCase();
          if (parsed && method === "POST") {
            const state = playerRecoveryState(parsed.videoId);
            replay = { state, send: (mode) => {
              const options = { ...init, body: playerBodyForMode(body, mode) };
              return template
                ? origFetch.call(this, new Request(template.clone(), options))
                : origFetch.call(this, input, options);
            } };
          }
        } catch (_) {}
      }
      let resp = replay && replay.state.preferred !== null
        ? await replay.send(recoveryModes[replay.state.preferred])
        : await origFetch.apply(this, arguments);
      if (replay) {
        let data;
        try { data = await resp.clone().json(); } catch (_) {}
        while (active && isAdblockWall(data) && replay.state.next < recoveryModes.length) {
          const index = replay.state.next++;
          try { resp = await replay.send(recoveryModes[index]); }
          catch (err) {
            if (err?.name === "AbortError") throw err;
            break;
          }
          try { data = await resp.clone().json(); } catch (_) { break; }
          if (isPlayableResponse(data)) {
            replay.state.preferred = index;
            clearPlayerUnavailableIfPlayable(data);
          }
        }
      }
      if (scrubEndpoints.some((p) => url.includes(p))) {
        try {
          const ct = (resp.headers.get("content-type") || "").toLowerCase();
          if (ct.includes("json")) {
            const data = await resp.clone().json();
            const count = scrubObject(data, true);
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
      }
      return resp;
    }, origFetch);
  }

  if (typeof navigator !== "undefined" && typeof navigator.sendBeacon === "function") {
    const origBeacon = navigator.sendBeacon.bind(navigator);
    navigator.sendBeacon = maskNative(function (url, data) {
      if (active && typeof url === "string" && adUrlPatterns.some((p) => url.includes(p))) {
        notifyHit(1);
        return true;
      }
      return origBeacon(url, data);
    }, navigator.sendBeacon);
  }

  const origXhrOpen = XMLHttpRequest.prototype.open;
  const origXhrSend = XMLHttpRequest.prototype.send;
  const origXhrAbort = XMLHttpRequest.prototype.abort;
  const xhrStates = new WeakMap();

  function resetXhr(xhr) {
    const previous = xhrStates.get(xhr);
    if (!previous) return;
    clearTimeout(previous.timer);
    xhr.removeEventListener("readystatechange", previous.handle, true);
    xhr.removeEventListener("load", previous.handle, true);
    for (const key of previous.overrides) delete xhr[key];
    xhrStates.delete(xhr);
  }

  function overrideXhr(xhr, state, key, descriptor) {
    Object.defineProperty(xhr, key, { configurable: true, ...descriptor });
    state.overrides.add(key);
  }

  XMLHttpRequest.prototype.open = maskNative(function (method, url, async) {
    resetXhr(this);
    const xhr = this;
    const state = { url: String(url || ""), async: async !== false, overrides: new Set(), timer: null, scrubbed: false };
    state.handle = () => {
      if (!active || xhr.readyState !== 4 || state.scrubbed || !scrubEndpoints.some(p => state.url.includes(p))) return;
      try {
        if (!(xhr.getResponseHeader("content-type") || "").toLowerCase().includes("json")) return;
        const rt = xhr.responseType;
        if (rt && rt !== "text" && rt !== "json") return;
        // Use the saved parser: the public JSON.parse hook already scrubs and would hide the change count.
        const data = rt === "json" ? xhr.response : origJsonParse(xhr.responseText);
        if (!data || typeof data !== "object") return;
        state.scrubbed = true;
        const count = scrubObject(data, true);
        if (count > 0) {
          if (rt !== "json") {
            const cleaned = JSON.stringify(data);
            overrideXhr(xhr, state, "responseText", { get: () => cleaned });
            overrideXhr(xhr, state, "response", { get: () => cleaned });
          } else {
            overrideXhr(xhr, state, "response", { get: () => data });
          }
          notifyHit(count);
        }
      } catch (_) {}
    };
    xhrStates.set(xhr, state);
    // Capture phase runs before normal page listeners, including consumers of readyState DONE.
    this.addEventListener("readystatechange", state.handle, true);
    this.addEventListener("load", state.handle, true);
    return origXhrOpen.apply(this, arguments);
  }, origXhrOpen);
  XMLHttpRequest.prototype.send = maskNative(function () {
    const state = xhrStates.get(this);
    const rt = this.responseType;
    if (active && state && isPlayerEndpoint(state.url)) {
      const data = parsePlayerBody(arguments[0]);
      const recovery = data && recoveryStates.get(data.videoId);
      if (recovery && recovery.preferred !== null) {
        const args = Array.from(arguments);
        args[0] = playerBodyForMode(args[0], recoveryModes[recovery.preferred]);
        return origXhrSend.apply(this, args);
      }
    }
    if (!active || !state || isPlaybackProbe(state.url) ||
        !adUrlPatterns.some(p => state.url.includes(p)) || (rt && rt !== "text" && rt !== "json")) {
      return origXhrSend.apply(this, arguments);
    }
    const xhr = this;
    const complete = () => {
      if (xhrStates.get(xhr) !== state) return;
      const json = {};
      overrideXhr(xhr, state, "status", { value: 200 });
      overrideXhr(xhr, state, "statusText", { value: "OK" });
      overrideXhr(xhr, state, "readyState", { value: 4 });
      overrideXhr(xhr, state, "response", { get: () => xhr.responseType === "json" ? json : "{}" });
      overrideXhr(xhr, state, "responseText", { get: () => {
        if (xhr.responseType && xhr.responseType !== "text") throw new DOMException("responseText requires a text response", "InvalidStateError");
        return "{}";
      } });
      overrideXhr(xhr, state, "responseURL", { value: state.url });
      overrideXhr(xhr, state, "getResponseHeader", { value: name => String(name).toLowerCase() === "content-type" ? "application/json; charset=utf-8" : null });
      overrideXhr(xhr, state, "getAllResponseHeaders", { value: () => "content-type: application/json; charset=utf-8\r\n" });
      notifyHit(1);
      for (const type of ["readystatechange", "load", "loadend"]) {
        if (xhrStates.get(xhr) !== state) break;
        xhr.dispatchEvent(new Event(type));
      }
    };
    if (state.async) state.timer = setTimeout(complete, 0);
    else complete();
  }, origXhrSend);
  XMLHttpRequest.prototype.abort = maskNative(function () {
    resetXhr(this);
    return origXhrAbort.apply(this, arguments);
  }, origXhrAbort);

  JSON.parse = maskNative(function () {
    const parsed = origJsonParse.apply(this, arguments);
    if (active && parsed && typeof parsed === "object") {
      const shouldScrub =
        (Array.isArray(parsed.adPlacements) && parsed.adPlacements.length > 0) ||
        (Array.isArray(parsed.playerAds) && parsed.playerAds.length > 0) ||
        (Array.isArray(parsed.adSlots) && parsed.adSlots.length > 0) ||
        Array.isArray(parsed.engagementPanels) ||
        Boolean(parsed.playabilityStatus) ||
        Boolean(parsed.adBreakHeartbeatParams) ||
        Boolean(parsed.playerResponse && parsed.playerResponse.playabilityStatus);
      if (shouldScrub) {
        const removed = scrubObject(parsed, true);
        if (removed > 0) notifyHit(removed);
      }
    }
    return parsed;
  }, origJsonParse);

  // Prevent YouTube's inline iframe trick from grabbing an unhooked contentWindow.fetch.
  if (typeof Node !== "undefined" && Node.prototype) {
    const patchIframeWindow = (node) => {
      if (!active || !node || node.tagName !== "IFRAME") return;
      try {
        const cw = node.contentWindow;
        if (cw && cw !== window && typeof cw.fetch === "function" && cw.fetch !== window.fetch) {
          cw.fetch = window.fetch;
        }
      } catch (_) {}
    };
    for (const method of ["appendChild", "insertBefore"]) {
      const orig = Node.prototype[method];
      if (typeof orig !== "function") continue;
      Node.prototype[method] = maskNative(function (child) {
        const res = orig.apply(this, arguments);
        patchIframeWindow(child);
        return res;
      }, orig);
    }
  }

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
    if (!active) {
      removeEmbedFallback();
      return;
    }

    const player = document.getElementById("movie_player");
    const video = document.querySelector("video.html5-main-video");
    handleSoftEnforcementDialog(player, video);
    retryInitialPlayer(player, video);
    // Skip Server-Side Ad Insertion (SSAP, AD) segments directly when active.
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
    // Enforcement/error UI must remain intact: removing it cannot supply missing media URLs.
    if (adDomSelector) {
      try {
        document.querySelectorAll(adDomSelector).forEach((el) => {
          if (el.closest("tp-yt-paper-dialog") || /enforcement|playability|error/i.test(el.tagName || "")) return;
          if (el.dataset && el.dataset.nulladRemoved) return;
          if (el.dataset) el.dataset.nulladRemoved = "1";
          el.remove();
          notifyHit(1);
        });
      } catch (_) {}
    }

    // Complete pending auto-resume window if YouTube's delayed pause fired right after popup/ad cleared
    if (autoResumeUntil > Date.now() && video && video.paused && !video.ended) {
      resumeVideoCleanly(player, video);
    }
  }, 350);
})();
