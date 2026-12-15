// extension/youtube_sub.js — NullAd MV Subtitles & Synced Lyrics Studio by Tran Thanh Dat
// Zero innerHTML (100% Trusted Types CSP safe) + YouTube 2026 frosted-pill toolbar compatible
(function () {
  if (window.__nulladMvSub) return;
  window.__nulladMvSub = true;

  const PRESETS = {
    mv_glow: {
      label: "Lyric Glow",
      fontFamily: '"Segoe UI", system-ui, -apple-system, sans-serif',
      customFont: "",
      fontSize: 30,
      fontWeight: 700,
      italic: false,
      uppercase: false,
      letterSpacing: 0.015,
      color: "#ffffff",
      bgOpacity: 0,
      bgBlur: 0,
      shadowStyle: "glow",
      animation: "slide_blur",
      showPrevLine: true,
      showNextLine: true,
      bottomPercent: 10,
    },
    cinema: {
      label: "Điện Ảnh",
      fontFamily: 'Georgia, "Times New Roman", serif',
      customFont: "",
      fontSize: 28,
      fontWeight: 500,
      italic: false,
      uppercase: false,
      letterSpacing: 0.035,
      color: "#fdf3d7",
      bgOpacity: 0,
      bgBlur: 0,
      shadowStyle: "cinema",
      animation: "fade",
      showPrevLine: false,
      showNextLine: false,
      bottomPercent: 9,
    },
    glass: {
      label: "Apple Glass",
      fontFamily: '"Segoe UI", system-ui, sans-serif',
      customFont: "",
      fontSize: 25,
      fontWeight: 600,
      italic: false,
      uppercase: false,
      letterSpacing: 0.01,
      color: "#ffffff",
      bgOpacity: 44,
      bgBlur: 16,
      shadowStyle: "soft",
      animation: "slide_blur",
      showPrevLine: true,
      showNextLine: false,
      bottomPercent: 10,
    },
    karaoke: {
      label: "Lyric Đậm",
      fontFamily: '"Segoe UI", "Arial Black", sans-serif',
      customFont: "",
      fontSize: 34,
      fontWeight: 800,
      italic: true,
      uppercase: false,
      letterSpacing: 0.02,
      color: "#fff3b8",
      bgOpacity: 0,
      bgBlur: 0,
      shadowStyle: "outline",
      animation: "pop",
      showPrevLine: true,
      showNextLine: true,
      bottomPercent: 11,
    },
    neon: {
      label: "Neon MV",
      fontFamily: '"Segoe UI", system-ui, sans-serif',
      customFont: "",
      fontSize: 31,
      fontWeight: 800,
      italic: false,
      uppercase: true,
      letterSpacing: 0.06,
      color: "#e0f2fe",
      bgOpacity: 0,
      bgBlur: 0,
      shadowStyle: "neon",
      animation: "slide_blur",
      showPrevLine: true,
      showNextLine: false,
      bottomPercent: 11,
    },
    minimal: {
      label: "Tối Giản",
      fontFamily: '"Segoe UI", system-ui, sans-serif',
      customFont: "",
      fontSize: 24,
      fontWeight: 500,
      italic: false,
      uppercase: false,
      letterSpacing: 0.01,
      color: "#f4f4f5",
      bgOpacity: 0,
      bgBlur: 0,
      shadowStyle: "soft",
      animation: "fade",
      showPrevLine: false,
      showNextLine: false,
      bottomPercent: 8,
    },
  };

  const DEFAULT_SUB_CONFIG = {
    enabled: true,
    preset: "mv_glow",
    ...PRESETS.mv_glow,
  };

  const FONT_CHOICES = [
    { label: "Hiện đại (Segoe UI / System)", value: '"Segoe UI", system-ui, -apple-system, sans-serif' },
    { label: "Điện ảnh Serif (Georgia)", value: 'Georgia, "Times New Roman", serif' },
    { label: "Mềm mại (Trebuchet MS)", value: '"Trebuchet MS", "Segoe UI", sans-serif' },
    { label: "Đậm MV (Arial Black)", value: '"Arial Black", "Segoe UI", sans-serif' },
    { label: "Tối giản Mono (Consolas)", value: 'Consolas, "Cascadia Code", monospace' },
    { label: "Tự nhập tên font trên máy...", value: "__custom__" },
  ];

  const COLOR_SWATCHES = ["#ffffff", "#fdf3d7", "#fde047", "#bae6fd", "#fbcfe8", "#bbf7d0"];

  let cfg = { ...DEFAULT_SUB_CONFIG };
  let stageEl = null;
  let boxEl = null;
  let prevEl = null;
  let currEl = null;
  let nextEl = null;
  let panelEl = null;
  let btnEl = null;
  let refs = {};

  let captionObserver = null;
  let observedContainer = null;

  let currentText = "";
  let prevText = "";
  let nextText = "";
  let showingPreview = false;
  let lastNonEmptyAt = 0;
  let lastUrl = location.href;
  let activePanelTab = "style";

  // Synced LRCLIB lyrics state (per video)
  let syncedLyrics = null; // Array<{ time: number, text: string }>
  let activeTrackMeta = null;
  let lyricOffsetSec = 0;
  let lastSyncedIdx = -2;

  function extAlive() {
    try {
      return typeof chrome !== "undefined" && Boolean(chrome.runtime && chrome.runtime.id);
    } catch (_) {
      return false;
    }
  }

  function safeStorageGet(keys, cb) {
    if (!extAlive()) {
      if (cb) cb(keys);
      return;
    }
    try {
      chrome.storage.local.get(keys, (res) => {
        if (!extAlive()) return;
        try {
          if (chrome.runtime.lastError) return;
          if (cb) cb(res || keys);
        } catch (_) {}
      });
    } catch (_) {
      if (cb) cb(keys);
    }
  }

  function safeStorageSet(obj) {
    if (!extAlive()) return;
    try {
      chrome.storage.local.set(obj, () => {
        try {
          void chrome.runtime.lastError;
        } catch (_) {}
      });
    } catch (_) {}
  }

  function saveConfig() {
    safeStorageSet({ mvSubConfig: cfg });
  }

  function safeSendMessage(msg, cb) {
    if (!extAlive()) {
      if (cb) cb({ ok: false, error: "Extension đã reload — hãy F5 lại tab YouTube." });
      return;
    }
    try {
      chrome.runtime.sendMessage(msg, (res) => {
        if (!extAlive()) return;
        try {
          if (chrome.runtime.lastError) {
            if (cb) cb({ ok: false, error: chrome.runtime.lastError.message });
            return;
          }
          if (cb) cb(res);
        } catch (_) {}
      });
    } catch (err) {
      if (cb) cb({ ok: false, error: String(err) });
    }
  }

  // Pure DOM builder — zero innerHTML (Trusted Types safe on YouTube)
  function h(tag, props, children) {
    const node = document.createElement(tag);
    if (props) {
      for (const [k, v] of Object.entries(props)) {
        if (k === "className") node.className = v;
        else if (k === "text") node.textContent = v;
        else if (k === "style" && typeof v === "object") Object.assign(node.style, v);
        else if (k.startsWith("data-")) node.setAttribute(k, String(v));
        else node[k] = v;
      }
    }
    if (Array.isArray(children)) {
      children.forEach((c) => {
        if (c == null) return;
        if (typeof c === "string") node.appendChild(document.createTextNode(c));
        else node.appendChild(c);
      });
    }
    return node;
  }

  function parseLrc(lrcText) {
    if (!lrcText || typeof lrcText !== "string") return [];
    const lines = [];
    const tagRe = /\[(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?\]/g;
    for (const raw of lrcText.split(/\r?\n/)) {
      const timestamps = [];
      let m;
      tagRe.lastIndex = 0;
      while ((m = tagRe.exec(raw)) !== null) {
        const min = parseInt(m[1], 10);
        const sec = parseInt(m[2], 10);
        const fracRaw = m[3] || "0";
        const frac =
          fracRaw.length === 3
            ? parseInt(fracRaw, 10) / 1000
            : fracRaw.length === 2
              ? parseInt(fracRaw, 10) / 100
              : parseInt(fracRaw, 10) / 10;
        timestamps.push(min * 60 + sec + frac);
      }
      if (!timestamps.length) continue;
      const text = raw.replace(tagRe, "").trim();
      for (const time of timestamps) {
        lines.push({ time, text });
      }
    }
    lines.sort((a, b) => a.time - b.time);
    return lines;
  }

  function cleanYouTubeTitle() {
    const h1 =
      document.querySelector("ytd-watch-metadata h1 yt-formatted-string") ||
      document.querySelector("#title h1") ||
      document.querySelector("h1.ytd-watch-metadata");
    const raw = (h1 && h1.textContent) || document.title.replace(/\s*-\s*YouTube\s*$/i, "");
    return raw
      .replace(/\[[^\]]*\]/g, " ")
      .replace(/\([^)]*(official|mv|music video|lyric|audio|visualizer|live|hd|4k|prod\.?)[^)]*\)/gi, " ")
      .replace(/\b(official\s*(music\s*)?video|official\s*mv|lyric\s*video|lyrics?|mv|audio|4k|hd)\b/gi, " ")
      .replace(/@/g, "")
      .replace(/\b(ft\.?|feat\.?)\b/gi, " ")
      .replace(/[|•·–—]/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function formatDuration(sec) {
    if (!sec || !Number.isFinite(sec)) return "";
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    return `${m}:${String(s).padStart(2, "0")}`;
  }

  function hexToRgba(hex, alpha) {
    if (!hex || typeof hex !== "string") return `rgba(255,255,255,${alpha})`;
    const clean = hex.replace("#", "").trim();
    if (clean.length !== 6) return `rgba(255,255,255,${alpha})`;
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    return `rgba(${r},${g},${b},${alpha})`;
  }

  function computeShadow(style, color) {
    switch (style) {
      case "glow":
        return {
          shadow: `0 0 18px ${hexToRgba(color, 0.48)}, 0 3px 16px rgba(0,0,0,0.92), 0 1px 3px rgba(0,0,0,0.95)`,
          stroke: "0px transparent",
        };
      case "neon":
        return {
          shadow: `0 0 12px ${hexToRgba(color, 0.78)}, 0 0 28px rgba(56,189,248,0.55), 0 3px 12px rgba(0,0,0,0.95)`,
          stroke: "0.6px rgba(0,0,0,0.7)",
        };
      case "cinema":
        return {
          shadow: "0 2px 8px rgba(0,0,0,0.96), 0 4px 26px rgba(0,0,0,0.8)",
          stroke: "0px transparent",
        };
      case "outline":
        return {
          shadow: "0 4px 14px rgba(0,0,0,0.95), 0 0 12px rgba(0,0,0,0.65)",
          stroke: "1.2px rgba(0,0,0,0.82)",
        };
      case "soft":
        return {
          shadow: "0 2px 10px rgba(0,0,0,0.88)",
          stroke: "0px transparent",
        };
      default:
        return { shadow: "none", stroke: "0px transparent" };
    }
  }

  function getPlayer() {
    return document.getElementById("movie_player");
  }

  function applyStyles() {
    const player = getPlayer();
    if (player) {
      player.classList.toggle("nullad-mvsub-on", Boolean(cfg.enabled));
    }
    if (btnEl) {
      btnEl.classList.toggle("na-active", Boolean(cfg.enabled));
    }
    if (!stageEl) return;

    if (!cfg.enabled) {
      stageEl.style.display = "none";
      return;
    }
    stageEl.style.display = "flex";

    const fontVal =
      cfg.fontFamily === "__custom__" && cfg.customFont && cfg.customFont.trim()
        ? `"${cfg.customFont.trim()}", "Segoe UI", sans-serif`
        : cfg.fontFamily === "__custom__"
          ? '"Segoe UI", system-ui, sans-serif'
          : cfg.fontFamily;

    const op = Math.max(0, Math.min(85, Number(cfg.bgOpacity) || 0));
    const blurPx = Math.max(0, Math.min(24, Number(cfg.bgBlur) || 0));
    const hasBg = op > 0 || blurPx > 0;
    const { shadow, stroke } = computeShadow(cfg.shadowStyle, cfg.color);

    stageEl.style.setProperty("--na-sub-bottom", `${cfg.bottomPercent}%`);
    stageEl.style.setProperty("--na-sub-font", fontVal);
    stageEl.style.setProperty("--na-sub-size", `${cfg.fontSize}px`);
    stageEl.style.setProperty("--na-sub-weight", String(cfg.fontWeight));
    stageEl.style.setProperty("--na-sub-italic", cfg.italic ? "italic" : "normal");
    stageEl.style.setProperty("--na-sub-upper", cfg.uppercase ? "uppercase" : "none");
    stageEl.style.setProperty("--na-sub-track", `${cfg.letterSpacing || 0.01}em`);
    stageEl.style.setProperty("--na-sub-color", cfg.color || "#ffffff");
    stageEl.style.setProperty("--na-sub-shadow", shadow);
    stageEl.style.setProperty("--na-sub-stroke", stroke);
    stageEl.style.setProperty(
      "--na-sub-bg",
      op > 0 ? `rgba(10, 10, 14, ${(op / 100).toFixed(2)})` : "transparent"
    );
    stageEl.style.setProperty(
      "--na-sub-blur",
      blurPx > 0 ? `blur(${blurPx}px) saturate(140%)` : "none"
    );
    stageEl.style.setProperty("--na-sub-border", hasBg ? "1px solid rgba(255,255,255,0.14)" : "none");
    stageEl.style.setProperty("--na-sub-pad-y", hasBg ? "9px" : "0px");
    stageEl.style.setProperty("--na-sub-pad-x", hasBg ? "18px" : "0px");

    if (prevEl) prevEl.style.display = cfg.showPrevLine && prevText ? "block" : "none";
    if (nextEl) nextEl.style.display = cfg.showNextLine && nextText ? "block" : "none";
  }

  function triggerAnim() {
    if (!currEl || !cfg.animation || cfg.animation === "none") return;
    currEl.classList.remove("na-anim-slide_blur", "na-anim-fade", "na-anim-pop");
    void currEl.offsetWidth;
    currEl.classList.add(`na-anim-${cfg.animation}`);
  }

  function renderTriplet(prev, curr, next, animate) {
    if (!stageEl || !currEl || !prevEl || !nextEl) return;
    if (!cfg.enabled) {
      stageEl.style.display = "none";
      return;
    }

    if (!curr) {
      // Show live sample preview when Studio panel is open so user sees every slider immediately!
      if (panelEl && panelEl.classList.contains("na-open")) {
        showingPreview = true;
        stageEl.classList.remove("na-hidden");
        prevEl.textContent = "Đêm nay nghe nhạc sạch quảng cáo";
        currEl.textContent = "NullAd MV Subtitles — Chỉnh live theo gu của bạn";
        nextEl.textContent = "Bật CC YouTube hoặc vào tab Lời Bài Hát (Lyrics)";
        prevEl.style.display = cfg.showPrevLine ? "block" : "none";
        nextEl.style.display = cfg.showNextLine ? "block" : "none";
        return;
      }
      if (showingPreview) {
        showingPreview = false;
        prevEl.textContent = "";
        currEl.textContent = "";
        nextEl.textContent = "";
        stageEl.classList.add("na-hidden");
        return;
      }
      if (Date.now() - lastNonEmptyAt > 260) {
        stageEl.classList.add("na-hidden");
      }
      return;
    }

    if (showingPreview) {
      showingPreview = false;
      currentText = "";
      prevText = "";
      nextText = "";
    }

    lastNonEmptyAt = Date.now();
    stageEl.classList.remove("na-hidden");

    const changed = curr !== currentText;
    prevText = prev || "";
    currentText = curr;
    nextText = next || "";

    prevEl.textContent = prevText;
    prevEl.style.display = cfg.showPrevLine && prevText && prevText !== currentText ? "block" : "none";

    nextEl.textContent = nextText;
    nextEl.style.display = cfg.showNextLine && nextText && nextText !== currentText ? "block" : "none";

    if (changed) {
      currEl.textContent = currentText;
      if (animate) triggerAnim();
    }
  }

  function renderFromSyncedLyrics() {
    if (!syncedLyrics || syncedLyrics.length === 0) return false;
    const video = document.querySelector("video.html5-main-video") || document.querySelector("video");
    if (!video) return false;

    const t = (video.currentTime || 0) + lyricOffsetSec;
    let idx = -1;
    for (let i = 0; i < syncedLyrics.length; i++) {
      if (syncedLyrics[i].time <= t) idx = i;
      else break;
    }

    if (idx === lastSyncedIdx && currentText) return true;
    lastSyncedIdx = idx;

    if (idx < 0) {
      renderTriplet("", "", syncedLyrics[0] ? syncedLyrics[0].text : "", false);
      return true;
    }

    const curr = syncedLyrics[idx].text;
    const prev = idx > 0 ? syncedLyrics[idx - 1].text : "";
    const next = idx + 1 < syncedLyrics.length ? syncedLyrics[idx + 1].text : "";
    renderTriplet(prev, curr, next, true);
    return true;
  }

  function readYouTubeCaptions() {
    const player = getPlayer();
    if (!player) return [];
    const container = player.querySelector(".ytp-caption-window-container");
    if (!container) return [];

    const visualLines = container.querySelectorAll(".caption-visual-line");
    if (visualLines.length > 0) {
      const out = [];
      visualLines.forEach((vl) => {
        const segs = vl.querySelectorAll(".ytp-caption-segment");
        const txt = Array.from(segs)
          .map((s) => s.textContent || "")
          .join(" ")
          .replace(/\s+/g, " ")
          .trim();
        if (txt) out.push(txt);
      });
      return out;
    }

    const segs = container.querySelectorAll(".ytp-caption-segment");
    const joined = Array.from(segs)
      .map((s) => s.textContent || "")
      .join(" ")
      .replace(/\s+/g, " ")
      .trim();
    return joined ? [joined] : [];
  }

  function renderFromYouTubeCC(lines) {
    const cleanLines = lines
      .map((l) => l.replace(/\s+/g, " ").trim())
      .filter(Boolean);

    if (cleanLines.length === 0) {
      renderTriplet("", "", "", false);
      return;
    }

    let nextPrev = prevText;
    let nextCurr = "";

    if (cleanLines.length >= 2 && cfg.showPrevLine) {
      nextPrev = cleanLines.slice(0, -1).join(" ");
      nextCurr = cleanLines[cleanLines.length - 1];
    } else {
      nextCurr = cleanLines.join("\n");
      const isIncrementalGrow =
        currentText &&
        (nextCurr.startsWith(currentText) || currentText.startsWith(nextCurr));
      if (currentText && nextCurr !== currentText && !isIncrementalGrow) {
        nextPrev = currentText;
      }
    }

    const isMajorChange =
      nextCurr !== currentText && !(currentText && nextCurr.startsWith(currentText));
    renderTriplet(nextPrev, nextCurr, "", isMajorChange);
  }

  function updateSubtitleTick() {
    if (!cfg.enabled) return;
    if (syncedLyrics && syncedLyrics.length > 0) {
      renderFromSyncedLyrics();
    } else {
      renderFromYouTubeCC(readYouTubeCaptions());
    }
  }

  function ensureCaptionObserver() {
    const player = getPlayer();
    if (!player) return;
    const container = player.querySelector(".ytp-caption-window-container");
    if (!container || container === observedContainer) return;

    if (captionObserver) captionObserver.disconnect();
    observedContainer = container;
    captionObserver = new MutationObserver(() => {
      if (!syncedLyrics) updateSubtitleTick();
    });
    captionObserver.observe(container, {
      childList: true,
      subtree: true,
      characterData: true,
    });
  }

  function buildStage(player) {
    if (stageEl && player.contains(stageEl)) return;
    prevEl = h("div", { className: "nullad-mvsub-prev", style: { display: "none" } });
    currEl = h("div", { className: "nullad-mvsub-curr" });
    nextEl = h("div", { className: "nullad-mvsub-next", style: { display: "none" } });
    boxEl = h("div", { className: "nullad-mvsub-box" }, [prevEl, currEl, nextEl]);
    stageEl = h("div", { className: "nullad-mvsub-stage na-hidden" }, [boxEl]);
    player.appendChild(stageEl);
    applyStyles();
  }

  function buildToolbarButton(player) {
    // Support BOTH YouTube classic toolbar AND 2026 nested frosted-pill controls!
    const ccBtn =
      player.querySelector(".ytp-right-controls .ytp-subtitles-button") ||
      player.querySelector(".ytp-subtitles-button");
    const host =
      (ccBtn && ccBtn.parentElement) ||
      player.querySelector(".ytp-right-controls-left") ||
      player.querySelector(".ytp-right-controls");
    if (!host) return;
    if (btnEl && host.contains(btnEl)) return;

    const badge = h("span", { className: "nullad-sub-ytbtn-badge", text: "MV" });
    btnEl = h(
      "button",
      {
        type: "button",
        className: "ytp-button nullad-sub-ytbtn",
        title: "NullAd MV Subtitles — Tùy chỉnh phụ đề & lời bài hát",
      },
      [badge]
    );
    btnEl.classList.toggle("na-active", Boolean(cfg.enabled));

    btnEl.addEventListener("click", (e) => {
      e.stopPropagation();
      togglePanel();
    });

    try {
      if (ccBtn && ccBtn.parentElement === host) {
        host.insertBefore(btnEl, ccBtn.nextSibling);
      } else {
        host.insertBefore(btnEl, host.firstChild);
      }
    } catch (_) {
      host.appendChild(btnEl);
    }
  }

  function togglePanel(forceOpen) {
    if (!panelEl) return;
    const opening = typeof forceOpen === "boolean" ? forceOpen : !panelEl.classList.contains("na-open");
    panelEl.classList.toggle("na-open", opening);
    if (opening) {
      if (refs.lyricQuery && !refs.lyricQuery.value.trim()) {
        refs.lyricQuery.value = cleanYouTubeTitle();
      }
      syncPanelInputs();
      updateSubtitleTick();
    } else {
      // Clear preview text when closing if no real sub is active
      if (!syncedLyrics && readYouTubeCaptions().length === 0) {
        currentText = "";
        prevText = "";
        nextText = "";
        if (stageEl) stageEl.classList.add("na-hidden");
      }
    }
  }

  function makeToggleRow(labelText, onChange) {
    const input = h("input", { type: "checkbox" });
    input.addEventListener("change", () => onChange(input.checked));
    const row = h("div", { className: "na-toggle-row" }, [
      h("span", { text: labelText }),
      input,
    ]);
    return { row, input };
  }

  function makeRangeSection(labelText, min, max, step, formatVal, onInput) {
    const valSpan = h("span", { className: "na-val", text: "" });
    const range = h("input", {
      type: "range",
      className: "na-range",
      min: String(min),
      max: String(max),
      step: String(step),
    });
    range.addEventListener("input", () => {
      const n = Number(range.value);
      valSpan.textContent = formatVal(n);
      onInput(n);
    });
    const sec = h("div", { className: "na-sec" }, [
      h("div", { className: "na-label-row" }, [h("span", { text: labelText }), valSpan]),
      range,
    ]);
    return { sec, range, valSpan };
  }

  function runLyricsSearch(query) {
    const q = (query || "").trim();
    if (!q) {
      refs.lyricStatus.textContent = "Nhập tên bài hát + ca sĩ rồi bấm Tìm lời.";
      return;
    }
    refs.lyricSearchBtn.disabled = true;
    refs.lyricSearchBtn.textContent = "Đang tìm...";
    refs.lyricStatus.textContent = `Đang tìm lời đồng bộ cho "${q}"...`;
    while (refs.lyricList.firstChild) refs.lyricList.removeChild(refs.lyricList.firstChild);

    safeSendMessage({ type: "NULLAD_SEARCH_LYRICS", query: q }, (res) => {
      refs.lyricSearchBtn.disabled = false;
      refs.lyricSearchBtn.textContent = "Tìm lời";
      if (!res || !res.ok) {
        refs.lyricStatus.textContent = `Lỗi tìm lời: ${(res && res.error) || "Không kết nối được LRCLIB"}`;
        return;
      }
      const results = res.results || [];
      if (results.length === 0) {
        refs.lyricStatus.textContent =
          "Không thấy bài khớp. Thử gõ gọn hơn: chỉ giữ Tên bài + Tên ca sĩ (bỏ chữ MV/ft).";
        return;
      }
      refs.lyricStatus.textContent = `Tìm thấy ${results.length} bản lời — bấm chọn bản [SYNC] để chạy khớp nhịp nhạc:`;
      results.forEach((item) => {
        const hasSync = Boolean(item.syncedLyrics);
        const dur = formatDuration(item.duration);
        const btn = h(
          "button",
          {
            type: "button",
            className: "na-lyric-item",
          },
          [
            h("div", {}, [
              h("div", { className: "na-lyric-title", text: item.trackName || "(Không tên)" }),
              h("div", {
                className: "na-lyric-artist",
                text: `${item.artistName || "Unknown"}${dur ? ` • ${dur}` : ""}`,
              }),
            ]),
            h("span", {
              className: hasSync ? "na-lyric-tag" : "na-lyric-tag na-plain",
              text: hasSync ? "SYNC" : "TEXT",
            }),
          ]
        );
        btn.addEventListener("click", () => {
          if (!hasSync) {
            refs.lyricStatus.textContent =
              "Bản này chỉ có lời tĩnh (TEXT), hãy chọn bản có nhãn SYNC để chạy theo nhịp nhạc.";
            return;
          }
          const parsed = parseLrc(item.syncedLyrics);
          if (parsed.length === 0) {
            refs.lyricStatus.textContent = "File lời đồng bộ rỗng, thử chọn bản khác.";
            return;
          }
          syncedLyrics = parsed;
          activeTrackMeta = item;
          lastSyncedIdx = -2;
          cfg.enabled = true;
          applyStyles();
          saveConfig();
          refs.lyricList.querySelectorAll(".na-lyric-item").forEach((el) => {
            el.classList.toggle("na-active-track", el === btn);
          });
          refs.lyricStatus.textContent = `Đang chạy lời SYNC: ${item.trackName} — ${item.artistName} (${parsed.length} dòng). Nếu lệch nhịp, kéo thanh Độ trễ bên dưới.`;
          updateSubtitleTick();
        });
        refs.lyricList.appendChild(btn);
      });
    });
  }

  function buildPanel(player) {
    if (panelEl && player.contains(panelEl)) return;

    refs = {};
    const closeBtn = h("button", { type: "button", className: "na-close-btn", text: "×" });
    closeBtn.addEventListener("click", () => togglePanel(false));

    const header = h("div", { className: "na-panel-head" }, [
      h("div", {}, [
        h("div", { className: "na-panel-title", text: "NULLAD MV SUBTITLES" }),
        h("div", { className: "na-panel-sub", text: "Phụ đề kiểu Video Nhạc & Synced Lyrics • by Tran Thanh Dat" }),
      ]),
      closeBtn,
    ]);

    // 2 tabs: Giao diện MV | Lời bài hát (Lyrics)
    const tabStyleBtn = h("button", { type: "button", className: "na-tab-btn na-selected", text: "Giao diện MV" });
    const tabLyricsBtn = h("button", { type: "button", className: "na-tab-btn", text: "Lời bài hát (Lyrics)" });
    const styleView = h("div", {});
    const lyricsView = h("div", { style: { display: "none" } });

    function setTab(name) {
      activePanelTab = name;
      tabStyleBtn.classList.toggle("na-selected", name === "style");
      tabLyricsBtn.classList.toggle("na-selected", name === "lyrics");
      styleView.style.display = name === "style" ? "block" : "none";
      lyricsView.style.display = name === "lyrics" ? "block" : "none";
      if (name === "lyrics" && refs.lyricQuery && !refs.lyricQuery.value.trim()) {
        refs.lyricQuery.value = cleanYouTubeTitle();
      }
    }
    tabStyleBtn.addEventListener("click", () => setTab("style"));
    tabLyricsBtn.addEventListener("click", () => setTab("lyrics"));

    // --- TAB 1: STYLE STUDIO ---
    const tEnabled = makeToggleRow("Bật phụ đề kiểu MV (thay sub gốc YTB)", (v) => {
      cfg.enabled = v;
      applyStyles();
      saveConfig();
      updateSubtitleTick();
    });
    const tPrev = makeToggleRow("Hiện dòng trước mờ kiểu Lyric", (v) => {
      cfg.showPrevLine = v;
      applyStyles();
      saveConfig();
      updateSubtitleTick();
    });
    const tNext = makeToggleRow("Hiện dòng kế tiếp mờ (Lyrics)", (v) => {
      cfg.showNextLine = v;
      applyStyles();
      saveConfig();
      updateSubtitleTick();
    });
    const tItalic = makeToggleRow("Chữ in nghiêng (Italic)", (v) => {
      cfg.italic = v;
      applyStyles();
      saveConfig();
    });
    const tUpper = makeToggleRow("CHỮ IN HOA TOÀN BỘ", (v) => {
      cfg.uppercase = v;
      applyStyles();
      saveConfig();
    });
    refs.enabled = tEnabled.input;
    refs.showPrev = tPrev.input;
    refs.showNext = tNext.input;
    refs.italic = tItalic.input;
    refs.upper = tUpper.input;

    const togglesSec = h("div", { className: "na-sec" }, [
      tEnabled.row,
      tPrev.row,
      tNext.row,
      tItalic.row,
      tUpper.row,
    ]);

    // Presets grid
    refs.presetChips = [];
    const presetGrid = h(
      "div",
      { className: "na-presets" },
      Object.entries(PRESETS).map(([key, p]) => {
        const chip = h("button", { type: "button", className: "na-chip", text: p.label, "data-preset": key });
        chip.addEventListener("click", () => {
          cfg = { ...cfg, preset: key, ...PRESETS[key], enabled: true };
          applyStyles();
          syncPanelInputs();
          saveConfig();
          updateSubtitleTick();
        });
        refs.presetChips.push(chip);
        return chip;
      })
    );
    const presetsSec = h("div", { className: "na-sec" }, [
      h("div", { className: "na-label-row" }, [h("span", { text: "KIỂU MẪU MV CÓ SẴN" })]),
      presetGrid,
    ]);

    const rSize = makeRangeSection("Cỡ chữ", 16, 56, 1, (n) => `${n}px`, (n) => {
      cfg.fontSize = n;
      applyStyles();
      saveConfig();
    });
    const rBottom = makeRangeSection("Độ cao từ đáy video", 4, 40, 1, (n) => `${n}%`, (n) => {
      cfg.bottomPercent = n;
      applyStyles();
      saveConfig();
    });
    const rWeight = makeRangeSection("Độ đậm (Weight)", 400, 800, 100, (n) => String(n), (n) => {
      cfg.fontWeight = n;
      applyStyles();
      saveConfig();
    });
    const rBg = makeRangeSection("Độ tối nền kính (0% = trong suốt)", 0, 85, 2, (n) => `${n}%`, (n) => {
      cfg.bgOpacity = n;
      applyStyles();
      saveConfig();
    });
    const rBlur = makeRangeSection("Độ mờ kính (Glass Blur)", 0, 22, 1, (n) => `${n}px`, (n) => {
      cfg.bgBlur = n;
      applyStyles();
      saveConfig();
    });
    refs.size = rSize;
    refs.bottom = rBottom;
    refs.weight = rWeight;
    refs.bg = rBg;
    refs.blur = rBlur;

    // Font selector + custom input
    const fontSelect = h(
      "select",
      { className: "na-select" },
      FONT_CHOICES.map((f) => h("option", { value: f.value, text: f.label }))
    );
    const customFontInput = h("input", {
      type: "text",
      className: "na-input",
      placeholder: "Tên font cài trên Windows (vd: Montserrat, Be Vietnam Pro)...",
      style: { marginTop: "6px", display: "none" },
    });
    fontSelect.addEventListener("change", () => {
      cfg.fontFamily = fontSelect.value;
      customFontInput.style.display = cfg.fontFamily === "__custom__" ? "block" : "none";
      applyStyles();
      saveConfig();
    });
    customFontInput.addEventListener("input", () => {
      cfg.customFont = customFontInput.value;
      applyStyles();
      saveConfig();
    });
    refs.fontSelect = fontSelect;
    refs.customFontInput = customFontInput;
    const fontSec = h("div", { className: "na-sec" }, [
      h("div", { className: "na-label-row" }, [h("span", { text: "Font chữ" })]),
      fontSelect,
      customFontInput,
    ]);

    // Colors
    refs.swatches = [];
    const colorPicker = h("input", {
      type: "color",
      className: "na-color-picker",
      title: "Chọn màu bất kỳ",
    });
    colorPicker.addEventListener("input", () => {
      cfg.color = colorPicker.value;
      syncPanelInputs();
      applyStyles();
      saveConfig();
    });
    refs.colorPicker = colorPicker;

    const colorRow = h(
      "div",
      { className: "na-colors" },
      [
        ...COLOR_SWATCHES.map((hex) => {
          const sw = h("button", {
            type: "button",
            className: "na-swatch",
            "data-color": hex,
            title: hex,
            style: { background: hex },
          });
          sw.addEventListener("click", () => {
            cfg.color = hex;
            syncPanelInputs();
            applyStyles();
            saveConfig();
          });
          refs.swatches.push(sw);
          return sw;
        }),
        colorPicker,
      ]
    );
    const colorSec = h("div", { className: "na-sec" }, [
      h("div", { className: "na-label-row" }, [h("span", { text: "Màu chữ" })]),
      colorRow,
    ]);

    // Shadow / Glow
    const shadowSelect = h("select", { className: "na-select" }, [
      h("option", { value: "glow", text: "Phát sáng MV Glow" }),
      h("option", { value: "neon", text: "Neon Cyan Night" }),
      h("option", { value: "cinema", text: "Bóng sâu Điện Ảnh" }),
      h("option", { value: "outline", text: "Viền đậm sắc nét" }),
      h("option", { value: "soft", text: "Bóng mịn tối giản" }),
      h("option", { value: "none", text: "Không bóng" }),
    ]);
    shadowSelect.addEventListener("change", () => {
      cfg.shadowStyle = shadowSelect.value;
      applyStyles();
      saveConfig();
    });
    refs.shadowSelect = shadowSelect;

    // Animation
    const animSelect = h("select", { className: "na-select" }, [
      h("option", { value: "slide_blur", text: "Trượt lên + Mờ dần (MV)" }),
      h("option", { value: "fade", text: "Fade nhẹ nhàng" }),
      h("option", { value: "pop", text: "Pop nảy theo nhịp" }),
      h("option", { value: "none", text: "Tắt hiệu ứng" }),
    ]);
    animSelect.addEventListener("change", () => {
      cfg.animation = animSelect.value;
      applyStyles();
      saveConfig();
      triggerAnim();
    });
    refs.animSelect = animSelect;

    const btnToggleCC = h("button", { type: "button", className: "na-btn na-primary", text: "Bật / Tắt CC YouTube" });
    btnToggleCC.addEventListener("click", () => {
      const p = getPlayer();
      const cc = p && p.querySelector(".ytp-subtitles-button");
      if (cc) cc.click();
    });
    const btnReset = h("button", { type: "button", className: "na-btn", text: "Mặc định" });
    btnReset.addEventListener("click", () => {
      cfg = { ...DEFAULT_SUB_CONFIG };
      applyStyles();
      syncPanelInputs();
      saveConfig();
      updateSubtitleTick();
    });

    [
      togglesSec,
      presetsSec,
      rSize.sec,
      rBottom.sec,
      fontSec,
      rWeight.sec,
      colorSec,
      rBg.sec,
      rBlur.sec,
      h("div", { className: "na-sec" }, [
        h("div", { className: "na-label-row" }, [h("span", { text: "Hiệu ứng phát sáng / viền" })]),
        shadowSelect,
      ]),
      h("div", { className: "na-sec" }, [
        h("div", { className: "na-label-row" }, [h("span", { text: "Hiệu ứng chuyển dòng" })]),
        animSelect,
      ]),
      h("div", { className: "na-btn-row" }, [btnToggleCC, btnReset]),
    ].forEach((n) => styleView.appendChild(n));

    // --- TAB 2: SYNCED MUSIC LYRICS (LRCLIB) ---
    const lyricQuery = h("input", {
      type: "text",
      className: "na-input",
      placeholder: "Nhập Tên bài + Ca sĩ (vd: Chạy Ngay Đi Sơn Tùng)...",
    });
    const lyricSearchBtn = h("button", { type: "button", className: "na-btn na-primary", text: "Tìm lời" });
    const lyricClearBtn = h("button", { type: "button", className: "na-btn", text: "Dùng lại CC YTB" });
    const lyricStatus = h("div", {
      className: "na-lyric-status",
      text: "Dùng khi MV nhạc không có CC YouTube — tự kéo lời đồng bộ theo giây từ kho LRCLIB miễn phí.",
    });
    const lyricList = h("div", { className: "na-lyric-list" });

    lyricQuery.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        runLyricsSearch(lyricQuery.value);
      }
    });
    lyricSearchBtn.addEventListener("click", () => runLyricsSearch(lyricQuery.value));
    lyricClearBtn.addEventListener("click", () => {
      syncedLyrics = null;
      activeTrackMeta = null;
      lyricOffsetSec = 0;
      lastSyncedIdx = -2;
      syncPanelInputs();
      refs.lyricStatus.textContent = "Đã tắt lời LRCLIB — đang đọc lại phụ đề CC gốc của YouTube.";
      updateSubtitleTick();
    });

    const rOffset = makeRangeSection("Độ trễ lời so với MV (giây)", -15, 15, 0.2, (n) => `${n >= 0 ? "+" : ""}${n.toFixed(1)}s`, (n) => {
      lyricOffsetSec = n;
      lastSyncedIdx = -2;
      updateSubtitleTick();
    });
    const btnBack05 = h("button", { type: "button", className: "na-btn", text: "-0.5s" });
    const btnZero = h("button", { type: "button", className: "na-btn", text: "0.0s" });
    const btnFwd05 = h("button", { type: "button", className: "na-btn", text: "+0.5s" });
    btnBack05.addEventListener("click", () => {
      lyricOffsetSec = Math.max(-15, Math.round((lyricOffsetSec - 0.5) * 10) / 10);
      lastSyncedIdx = -2;
      syncPanelInputs();
      updateSubtitleTick();
    });
    btnZero.addEventListener("click", () => {
      lyricOffsetSec = 0;
      lastSyncedIdx = -2;
      syncPanelInputs();
      updateSubtitleTick();
    });
    btnFwd05.addEventListener("click", () => {
      lyricOffsetSec = Math.min(15, Math.round((lyricOffsetSec + 0.5) * 10) / 10);
      lastSyncedIdx = -2;
      syncPanelInputs();
      updateSubtitleTick();
    });

    refs.lyricQuery = lyricQuery;
    refs.lyricSearchBtn = lyricSearchBtn;
    refs.lyricStatus = lyricStatus;
    refs.lyricList = lyricList;
    refs.offset = rOffset;

    [
      h("div", { className: "na-sec" }, [
        h("div", { className: "na-label-row" }, [h("span", { text: "TÌM LỜI BÀI HÁT ĐỒNG BỘ (.LRC)" })]),
        lyricQuery,
        h("div", { className: "na-btn-row" }, [lyricSearchBtn, lyricClearBtn]),
        lyricStatus,
        lyricList,
      ]),
      rOffset.sec,
      h("div", { className: "na-btn-row" }, [btnBack05, btnZero, btnFwd05]),
    ].forEach((n) => lyricsView.appendChild(n));

    panelEl = h("div", { id: "nullad-sub-panel" }, [
      header,
      h("div", { className: "na-tabs" }, [tabStyleBtn, tabLyricsBtn]),
      styleView,
      lyricsView,
    ]);

    // Block clicks & hotkeys from leaking into YouTube player while adjusting settings
    ["click", "mousedown", "mouseup", "dblclick", "keydown", "keyup", "keypress", "wheel"].forEach(
      (evName) => {
        panelEl.addEventListener(evName, (e) => e.stopPropagation());
      }
    );

    player.appendChild(panelEl);
    setTab(activePanelTab);
    syncPanelInputs();
  }

  function syncPanelInputs() {
    if (!panelEl || !refs.enabled) return;
    refs.enabled.checked = Boolean(cfg.enabled);
    refs.showPrev.checked = Boolean(cfg.showPrevLine);
    refs.showNext.checked = Boolean(cfg.showNextLine);
    refs.italic.checked = Boolean(cfg.italic);
    refs.upper.checked = Boolean(cfg.uppercase);

    refs.size.range.value = String(cfg.fontSize);
    refs.size.valSpan.textContent = `${cfg.fontSize}px`;
    refs.bottom.range.value = String(cfg.bottomPercent);
    refs.bottom.valSpan.textContent = `${cfg.bottomPercent}%`;
    refs.weight.range.value = String(cfg.fontWeight);
    refs.weight.valSpan.textContent = String(cfg.fontWeight);
    refs.bg.range.value = String(cfg.bgOpacity);
    refs.bg.valSpan.textContent = `${cfg.bgOpacity}%`;
    refs.blur.range.value = String(cfg.bgBlur);
    refs.blur.valSpan.textContent = `${cfg.bgBlur}px`;

    refs.shadowSelect.value = cfg.shadowStyle || "glow";
    refs.animSelect.value = cfg.animation || "slide_blur";
    refs.colorPicker.value = cfg.color || "#ffffff";

    const knownFont = FONT_CHOICES.some((f) => f.value === cfg.fontFamily);
    refs.fontSelect.value = knownFont ? cfg.fontFamily : "__custom__";
    refs.customFontInput.value = cfg.customFont || "";
    refs.customFontInput.style.display = refs.fontSelect.value === "__custom__" ? "block" : "none";

    refs.presetChips.forEach((chip) => {
      chip.classList.toggle("na-selected", chip.getAttribute("data-preset") === cfg.preset);
    });
    refs.swatches.forEach((sw) => {
      sw.classList.toggle(
        "na-selected",
        (sw.getAttribute("data-color") || "").toLowerCase() === (cfg.color || "").toLowerCase()
      );
    });

    if (refs.offset) {
      refs.offset.range.value = String(lyricOffsetSec);
      refs.offset.valSpan.textContent = `${lyricOffsetSec >= 0 ? "+" : ""}${lyricOffsetSec.toFixed(1)}s`;
    }
  }

  function mountIfReady() {
    if (location.href !== lastUrl) {
      lastUrl = location.href;
      currentText = "";
      prevText = "";
      nextText = "";
      syncedLyrics = null;
      activeTrackMeta = null;
      lyricOffsetSec = 0;
      lastSyncedIdx = -2;
      if (refs.lyricQuery) refs.lyricQuery.value = "";
      if (refs.lyricList) {
        while (refs.lyricList.firstChild) refs.lyricList.removeChild(refs.lyricList.firstChild);
      }
      if (stageEl) stageEl.classList.add("na-hidden");
    }

    const player = getPlayer();
    if (!player) return;

    try { buildStage(player); } catch (_) {}
    try { buildPanel(player); } catch (_) {}
    try { buildToolbarButton(player); } catch (_) {}
    try { ensureCaptionObserver(); } catch (_) {}
    try { applyStyles(); } catch (_) {}
  }

  document.addEventListener("click", (e) => {
    if (
      panelEl &&
      panelEl.classList.contains("na-open") &&
      !panelEl.contains(e.target) &&
      (!btnEl || !btnEl.contains(e.target))
    ) {
      togglePanel(false);
    }
  });

  if (extAlive() && chrome.storage && chrome.storage.onChanged) {
    try {
      chrome.storage.onChanged.addListener((changes, area) => {
        if (area !== "local" || !extAlive()) return;
        if (changes.mvSubConfig) {
          cfg = { ...DEFAULT_SUB_CONFIG, ...(changes.mvSubConfig.newValue || {}) };
          applyStyles();
          syncPanelInputs();
          updateSubtitleTick();
        }
        if (changes.openMvPanelToken && !document.hidden) {
          mountIfReady();
          togglePanel(true);
        }
      });
    } catch (_) {}
  }

  safeStorageGet({ mvSubConfig: DEFAULT_SUB_CONFIG }, (res) => {
    cfg = { ...DEFAULT_SUB_CONFIG, ...(res.mvSubConfig || {}) };
    mountIfReady();
    setInterval(() => {
      mountIfReady();
      updateSubtitleTick();
    }, 140);
  });
})();
