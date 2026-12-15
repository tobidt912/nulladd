// extension/youtube_sub.js — NullAd MV Subtitles, Synced Lyrics, SRT/VTT/LRC & Gemini Full-Song Synced AI Sub
// Zero innerHTML (Trusted Types CSP safe) + YouTube 2026 frosted-pill toolbar compatible — by Tran Thanh Dat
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

  // Timed subtitles state (LRCLIB / SRT / VTT / Description)
  let timedCues = null; // Array<{ time: number, endTime?: number, text: string }>
  let lyricOffsetSec = 0;
  let lastSyncedIdx = -2;

  // Cloud AI state (Gemini Full-Song 0s Synced LRC + Live Sub fallback)
  let aiActive = false;
  let aiGeneratingFull = false;
  let aiProvider = "gemini";
  let aiLanguage = "auto";
  let aiChunkMs = 4500;
  let hasGeminiKey = false;
  let hasGroqKey = false;
  let aiLrcCache = {};
  let lastGeneratedLrc = "";
  let aiAudioStream = null;
  let aiAudioCtx = null;
  let aiAnalyser = null;
  let aiRecorder = null;
  let aiLoopTimer = null;
  let aiChunkHasSound = false;
  let aiSoundPollTimer = null;
  let aiLastText = "";
  let aiPrevText = "";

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

  // Pure DOM builder — zero .innerHTML (Trusted Types CSP safe on YouTube)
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

  // --- Universal Subtitle Parsers: LRC, SRT, VTT, and YouTube Description ---
  function parseLrc(lrcText) {
    if (!lrcText || typeof lrcText !== "string") return [];
    const normalized = lrcText.replace(
      /\[(\d{1,2}:\d{2}(?::\d{2})?(?:\.\d{1,3})?)\s*(?:[-–—]|-->|->|→)\s*\d{1,2}:\d{2}(?::\d{2})?(?:\.\d{1,3})?\]/g,
      "[$1]"
    );
    const lines = [];
    const tagRe = /\[(?:(\d{1,2}):)?(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?\]/g;
    for (const raw of normalized.split(/\r?\n/)) {
      const timestamps = [];
      let m;
      tagRe.lastIndex = 0;
      while ((m = tagRe.exec(raw)) !== null) {
        const hrs = m[1] ? parseInt(m[1], 10) : 0;
        const min = parseInt(m[2], 10);
        const sec = parseInt(m[3], 10);
        const fracRaw = m[4] || "0";
        const frac =
          fracRaw.length === 3
            ? parseInt(fracRaw, 10) / 1000
            : fracRaw.length === 2
              ? parseInt(fracRaw, 10) / 100
              : parseInt(fracRaw, 10) / 10;
        timestamps.push(hrs * 3600 + min * 60 + sec + frac);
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

  function getYouTubeVideoId() {
    try {
      const u = new URL(location.href);
      const v = u.searchParams.get("v");
      if (v) return v.trim();
      const shortMatch = u.pathname.match(/^\/shorts\/([A-Za-z0-9_-]{6,})/);
      if (shortMatch) return shortMatch[1];
    } catch (_) {}
    return "";
  }

  function getCleanYouTubeWatchUrl() {
    const vid = getYouTubeVideoId();
    return vid ? `https://www.youtube.com/watch?v=${vid}` : "";
  }

  function cuesToLrc(cues) {
    if (!Array.isArray(cues) || cues.length === 0) return "";
    return cues
      .map((c) => {
        const t = Math.max(0, Number(c.time) || 0);
        const m = Math.floor(t / 60);
        const s = Math.floor(t % 60);
        const cs = Math.floor((t - Math.floor(t)) * 100);
        return `[${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}.${String(cs).padStart(2, "0")}] ${c.text || ""}`;
      })
      .join("\n");
  }

  function saveAiLrcToCache(vid, lrcText, model) {
    if (!vid || !lrcText) return;
    aiLrcCache[vid] = { lrc: lrcText, model: model || "gemini", savedAt: Date.now() };
    const entries = Object.entries(aiLrcCache).sort((a, b) => (b[1].savedAt || 0) - (a[1].savedAt || 0));
    if (entries.length > 25) {
      aiLrcCache = Object.fromEntries(entries.slice(0, 25));
    }
    safeStorageSet({ aiLrcCache });
  }

  function tryLoadCachedAiLrc(vid) {
    if (!vid || !aiLrcCache || !aiLrcCache[vid] || !aiLrcCache[vid].lrc) return false;
    const entry = aiLrcCache[vid];
    const cues = parseLrc(entry.lrc);
    if (cues.length === 0) return false;
    lastGeneratedLrc = entry.lrc;
    loadTimedCues(cues, `Đã tự nạp Sub AI đã lưu (${cues.length} dòng — khớp nhịp 0s).`);
    setAiPill(`Đã tự nạp Sub AI từ bộ nhớ đệm (${cues.length} dòng — khớp nhịp 0s, tua thoải mái).`, "live");
    if (refs.aiDownloadLrcBtn) refs.aiDownloadLrcBtn.disabled = false;
    return true;
  }

  function downloadLrcFile() {
    const content = lastGeneratedLrc || cuesToLrc(timedCues);
    if (!content) {
      setAiPill("Chưa có phụ đề nào để tải file .LRC.", "err");
      return;
    }
    try {
      const slug = (cleanYouTubeTitle() || getYouTubeVideoId() || "nullad-lyrics")
        .replace(/[\\/:*?"<>|]+/g, "")
        .trim()
        .slice(0, 64);
      const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${slug || "nullad-sub"}.lrc`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setAiPill(`Đã tải file "${a.download}" xuống máy!`, "live");
    } catch (err) {
      setAiPill(`Không tải được file .LRC: ${err.message}`, "err");
    }
  }

  function generateFullSongLrc() {
    if (aiGeneratingFull) return;
    if (!hasGeminiKey) {
      setAiPill(
        "Cần Google Gemini API Key miễn phí (lấy 1 click tại aistudio.google.com/apikey) rồi bấm Lưu Key.",
        "err"
      );
      return;
    }
    const vid = getYouTubeVideoId();
    const watchUrl = getCleanYouTubeWatchUrl();
    if (!vid || !watchUrl) {
      setAiPill("Hãy mở một video YouTube cụ thể (youtube.com/watch?v=...) rồi bấm lại.", "err");
      return;
    }

    stopAiLiveSub();
    aiGeneratingFull = true;
    if (refs.aiFullLrcBtn) {
      refs.aiFullLrcBtn.disabled = true;
      refs.aiFullLrcBtn.textContent = "Đang tạo Sub cả bài (~10–20s)...";
    }
    setAiPill(
      "Gemini đang nghe cả video & căn mốc giờ [mm:ss] (chỉ chờ ~10–20s một lần, xong tự lưu cache)...",
      "live"
    );

    safeSendMessage(
      {
        type: "NULLAD_GEMINI_FULL_LRC",
        videoUrl: watchUrl,
        language: aiLanguage,
      },
      (res) => {
        aiGeneratingFull = false;
        if (refs.aiFullLrcBtn) {
          refs.aiFullLrcBtn.disabled = false;
          refs.aiFullLrcBtn.textContent = "Tạo Sub Cả Bài (Khớp nhịp 0s — Gemini)";
        }
        if (getYouTubeVideoId() !== vid) return;
        if (!res || !res.ok) {
          setAiPill(`Lỗi tạo Sub cả bài: ${(res && res.error) || "Không kết nối được Gemini"}`, "err");
          return;
        }
        const video = getVideo();
        const dur = video && Number.isFinite(video.duration) ? video.duration : 0;
        let cues = parseLrc(res.lrc);
        if (cues.length === 0) {
          cues = parseAnySubtitle(res.lrc, dur);
        }
        if (cues.length === 0) {
          setAiPill("Gemini không trích xuất được dòng lời nào có mốc giờ — thử lại hoặc dùng Nghe Live.", "err");
          return;
        }
        const canonicalLrc = parseLrc(res.lrc).length > 0 ? res.lrc : cuesToLrc(cues);
        lastGeneratedLrc = canonicalLrc;
        saveAiLrcToCache(vid, canonicalLrc, res.model);
        lyricOffsetSec = 0;
        loadTimedCues(cues, `AI Gemini đã tạo ${cues.length} dòng chuẩn nhịp 0s (${res.model}).`);
        syncPanelInputs();
        if (refs.aiDownloadLrcBtn) refs.aiDownloadLrcBtn.disabled = false;
        setAiPill(
          `Xong! Đã khớp ${cues.length} dòng chuẩn nhịp 0s (${res.model}) — tua thoải mái & đã tự lưu cache.`,
          "live"
        );
      }
    );
  }

  function parseTimestampHMS(ts) {
    const clean = ts.trim().replace(",", ".");
    const parts = clean.split(":").map((p) => parseFloat(p));
    if (parts.some((n) => !Number.isFinite(n))) return NaN;
    if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
    if (parts.length === 2) return parts[0] * 60 + parts[1];
    return NaN;
  }

  function parseSrtOrVtt(rawText) {
    if (!rawText || typeof rawText !== "string") return [];
    const normalized = rawText.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
    const blocks = normalized.split(/\n{2,}/);
    const cues = [];
    const rangeRe = /(\d{1,2}:\d{2}(?::\d{2})?[.,]\d{1,3})\s*-->\s*(\d{1,2}:\d{2}(?::\d{2})?[.,]\d{1,3})/;

    for (const block of blocks) {
      const lines = block.split("\n").map((l) => l.trim()).filter(Boolean);
      if (lines.length === 0) continue;
      const timeIdx = lines.findIndex((l) => rangeRe.test(l));
      if (timeIdx < 0) continue;
      const m = lines[timeIdx].match(rangeRe);
      if (!m) continue;
      const start = parseTimestampHMS(m[1]);
      const end = parseTimestampHMS(m[2]);
      if (!Number.isFinite(start)) continue;
      const text = lines
        .slice(timeIdx + 1)
        .join("\n")
        .replace(/<[^>]+>/g, "")
        .trim();
      if (text) {
        cues.push({ time: start, endTime: Number.isFinite(end) ? end : undefined, text });
      }
    }
    cues.sort((a, b) => a.time - b.time);
    return cues;
  }

  function parseTimestampedText(rawText) {
    const lines = [];
    const re = /^\s*(?:\[)?(\d{1,2}:\d{2}(?::\d{2})?)(?:\])?\s*[-–—|:]?\s*(.+)$/;
    for (const raw of rawText.split(/\r?\n/)) {
      const m = raw.match(re);
      if (!m) continue;
      const t = parseTimestampHMS(m[1]);
      const text = m[2].trim();
      if (Number.isFinite(t) && text) {
        lines.push({ time: t, text });
      }
    }
    lines.sort((a, b) => a.time - b.time);
    return lines;
  }

  function parseAnySubtitle(rawText, fallbackDurationSec) {
    if (!rawText || typeof rawText !== "string") return [];
    const srt = parseSrtOrVtt(rawText);
    if (srt.length > 0) return srt;
    const lrc = parseLrc(rawText);
    if (lrc.length > 0) return lrc;
    const ts = parseTimestampedText(rawText);
    if (ts.length >= 2) return ts;

    // Plain lyrics fallback: distribute evenly across video duration
    const plainLines = rawText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l.length > 0 && !/^https?:\/\//i.test(l) && !/^#/.test(l));
    if (plainLines.length >= 3) {
      const dur = fallbackDurationSec > 20 ? fallbackDurationSec : plainLines.length * 4;
      const startPad = Math.min(8, dur * 0.05);
      const usable = Math.max(10, dur - startPad * 2);
      const step = usable / plainLines.length;
      return plainLines.map((text, idx) => ({
        time: startPad + idx * step,
        text,
      }));
    }
    return [];
  }

  function getChannelName() {
    const el =
      document.querySelector("ytd-watch-metadata ytd-channel-name a") ||
      document.querySelector("#owner #channel-name a") ||
      document.querySelector("ytd-video-owner-renderer #channel-name yt-formatted-string");
    return (el && el.textContent ? el.textContent : "")
      .replace(/\s*-\s*Topic\s*$/i, "")
      .replace(/Official/gi, "")
      .trim();
  }

  function cleanYouTubeTitle() {
    const h1 =
      document.querySelector("ytd-watch-metadata h1 yt-formatted-string") ||
      document.querySelector("#title h1") ||
      document.querySelector("h1.ytd-watch-metadata");
    const raw = (h1 && h1.textContent) || document.title.replace(/\s*-\s*YouTube\s*$/i, "");
    const title = raw
      .replace(/\[[^\]]*\]/g, " ")
      .replace(/\([^)]*(official|mv|music video|lyric|audio|visualizer|live|hd|4k|prod\.?)[^)]*\)/gi, " ")
      .replace(/\b(official\s*(music\s*)?video|official\s*mv|lyric\s*video|lyrics?|mv|audio|4k|hd)\b/gi, " ")
      .replace(/@/g, "")
      .replace(/\b(ft\.?|feat\.?)\b/gi, " ")
      .replace(/[|•·–—]/g, " ")
      .replace(/\s+/g, " ")
      .trim();

    const channel = getChannelName();
    if (channel && !title.toLowerCase().includes(channel.toLowerCase())) {
      return `${title} ${channel}`.trim();
    }
    return title;
  }

  function extractDescriptionLyrics() {
    const expBtn = document.querySelector("ytd-watch-metadata #expand");
    if (expBtn) {
      try { expBtn.click(); } catch (_) {}
    }
    const descNode =
      document.querySelector("ytd-watch-metadata #description-inline-expander yt-attributed-string") ||
      document.querySelector("ytd-watch-metadata #description-inline-expander") ||
      document.querySelector("#description .content");
    const raw = descNode ? descNode.textContent || "" : "";
    if (!raw.trim()) return "";

    // Prefer content after a Lyrics / Lời bài hát header if present
    const marker = raw.match(/(?:lyrics|lời\s*bài\s*hát|lời\s*nhạc)\s*:?\s*\n([\s\S]+)/i);
    return marker ? marker[1].trim() : raw.trim();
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

  function getVideo() {
    return document.querySelector("video.html5-main-video") || document.querySelector("video");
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

    if (prevEl) prevEl.style.display = cfg.showPrevLine && (showingPreview || prevText) ? "block" : "none";
    if (nextEl) nextEl.style.display = cfg.showNextLine && (showingPreview || nextText) ? "block" : "none";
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
      if (panelEl && panelEl.classList.contains("na-open")) {
        showingPreview = true;
        stageEl.classList.remove("na-hidden");
        prevEl.textContent = "Đêm nay nghe nhạc sạch quảng cáo";
        currEl.textContent = "NullAd MV Subtitles — Chỉnh live theo gu của bạn";
        nextEl.textContent = "Hỗ trợ CC YouTube, LRCLIB, .SRT/.LRC & AI Live Sub";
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
      if (Date.now() - lastNonEmptyAt > 300) {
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

  function renderFromTimedCues() {
    if (!timedCues || timedCues.length === 0) return false;
    const video = getVideo();
    if (!video) return false;

    const t = (video.currentTime || 0) + lyricOffsetSec;
    let idx = -1;
    for (let i = 0; i < timedCues.length; i++) {
      if (timedCues[i].time <= t) idx = i;
      else break;
    }

    if (idx >= 0 && timedCues[idx].endTime && t > timedCues[idx].endTime + 0.35) {
      if (lastSyncedIdx !== -3) {
        lastSyncedIdx = -3;
        renderTriplet(timedCues[idx].text, "", "", false);
      }
      return true;
    }

    if (idx === lastSyncedIdx && currentText) return true;
    lastSyncedIdx = idx;

    if (idx < 0) {
      renderTriplet("", "", timedCues[0] ? timedCues[0].text : "", false);
      return true;
    }

    const curr = timedCues[idx].text;
    const prev = idx > 0 ? timedCues[idx - 1].text : "";
    const next = idx + 1 < timedCues.length ? timedCues[idx + 1].text : "";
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
    if (aiActive) {
      if (aiLastText) {
        renderTriplet(aiPrevText, aiLastText, "", false);
      } else {
        renderTriplet("", "", "", false);
      }
      return;
    }
    if (timedCues && timedCues.length > 0) {
      renderFromTimedCues();
    } else {
      renderFromYouTubeCC(readYouTubeCaptions());
    }
  }

  // --- Groq Cloud AI Live Subtitles (0 MB local model — captures <video>.captureStream()) ---
  function setAiPill(text, mode) {
    if (!refs.aiPill) return;
    refs.aiPill.textContent = text;
    refs.aiPill.className = `na-ai-pill${mode === "live" ? " na-live" : mode === "err" ? " na-err" : ""}`;
  }

  function blobToBase64(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = () => {
        const res = String(reader.result || "");
        const comma = res.indexOf(",");
        resolve(comma >= 0 ? res.slice(comma + 1) : "");
      };
      reader.onerror = reject;
      reader.readAsDataURL(blob);
    });
  }

  function stopAiLiveSub(statusText) {
    aiActive = false;
    if (aiLoopTimer) {
      clearTimeout(aiLoopTimer);
      aiLoopTimer = null;
    }
    if (aiSoundPollTimer) {
      clearInterval(aiSoundPollTimer);
      aiSoundPollTimer = null;
    }
    if (aiRecorder) {
      try {
        if (aiRecorder.state !== "inactive") aiRecorder.stop();
      } catch (_) {}
      aiRecorder = null;
    }
    if (aiAudioCtx) {
      try { aiAudioCtx.close(); } catch (_) {}
      aiAudioCtx = null;
      aiAnalyser = null;
    }
    aiAudioStream = null;
    aiLastText = "";
    aiPrevText = "";

    if (refs.aiToggleBtn) {
      refs.aiToggleBtn.textContent = "Bắt đầu Nghe Live (Livestream — trễ ~3–4s)";
    }
    if (statusText) setAiPill(statusText, "idle");
  }

  function pickAudioMimeType() {
    if (typeof MediaRecorder === "undefined") return "";
    const candidates = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"];
    for (const c of candidates) {
      try {
        if (MediaRecorder.isTypeSupported(c)) return c;
      } catch (_) {}
    }
    return "";
  }

  function recordNextAiChunk() {
    if (!aiActive || !aiAudioStream) return;
    const video = getVideo();
    if (!video || video.paused || video.ended) {
      aiLoopTimer = setTimeout(recordNextAiChunk, 600);
      return;
    }

    const mimeType = pickAudioMimeType();
    let rec;
    try {
      rec = mimeType
        ? new MediaRecorder(aiAudioStream, { mimeType, audioBitsPerSecond: 32000 })
        : new MediaRecorder(aiAudioStream);
    } catch (err) {
      stopAiLiveSub(`Lỗi MediaRecorder: ${err.message}`);
      setAiPill(`Lỗi thu âm: ${err.message}`, "err");
      return;
    }

    aiRecorder = rec;
    aiChunkHasSound = false;
    const parts = [];

    rec.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) parts.push(ev.data);
    };

    rec.onstop = async () => {
      if (!aiActive) return;
      // Immediately start the next standalone recording cycle so zero speech is missed
      recordNextAiChunk();

      const analyserActive = Boolean(aiAnalyser && aiAudioCtx && aiAudioCtx.state === "running");
      const hadSound = aiChunkHasSound || !analyserActive;
      if (!hadSound || parts.length === 0) return;

      const blob = new Blob(parts, { type: mimeType || "audio/webm" });
      if (blob.size < 1800) return;

      try {
        const audioBase64 = await blobToBase64(blob);
        safeSendMessage(
          {
            type: "NULLAD_AI_TRANSCRIBE",
            provider: aiProvider,
            audioBase64,
            mimeType: blob.type || "audio/webm",
            language: aiLanguage,
          },
          (res) => {
            if (!aiActive) return;
            if (!res || !res.ok) {
              const errMsg = (res && res.error) || "Lỗi AI API";
              setAiPill(`Lỗi AI: ${errMsg}`, "err");
              if (res && (res.status === 400 || res.status === 401 || res.status === 403)) {
                stopAiLiveSub();
                setAiPill(`API Key lỗi (${res.status}): ${errMsg}`, "err");
              }
              return;
            }
            const label = aiProvider === "gemini" ? "Gemini Flash" : "Groq Whisper";
            setAiPill(`Đang nghe & tạo sub live (${label}${res.language ? ` • ${res.language}` : ""})`, "live");
            if (res.text && res.text !== aiLastText) {
              if (aiLastText) aiPrevText = aiLastText;
              aiLastText = res.text;
              renderTriplet(aiPrevText, aiLastText, "", true);
            }
          }
        );
      } catch (_) {}
    };

    try {
      rec.start();
    } catch (err) {
      stopAiLiveSub();
      setAiPill(`Không khởi động thu âm được: ${err.message}`, "err");
      return;
    }

    aiLoopTimer = setTimeout(() => {
      try {
        if (rec.state !== "inactive") rec.stop();
      } catch (_) {}
    }, aiChunkMs);
  }

  function currentAiHasKey() {
    return aiProvider === "gemini" ? hasGeminiKey : hasGroqKey;
  }

  function startAiLiveSub() {
    if (!currentAiHasKey()) {
      const hint =
        aiProvider === "gemini"
          ? "Hãy lấy Google Gemini Key miễn phí 1 click tại aistudio.google.com/apikey rồi dán vào bấm Lưu Key."
          : "Hãy dán Groq API Key miễn phí (console.groq.com/keys) rồi bấm Lưu Key trước.";
      setAiPill(hint, "err");
      return;
    }
    const video = getVideo();
    if (!video) {
      setAiPill("Chưa thấy trình phát video YouTube.", "err");
      return;
    }
    if (typeof video.captureStream !== "function" && typeof video.mozCaptureStream !== "function") {
      setAiPill("Trình duyệt không hỗ trợ captureStream() trên video.", "err");
      return;
    }

    let rawStream;
    try {
      rawStream = video.captureStream ? video.captureStream() : video.mozCaptureStream();
    } catch (err) {
      setAiPill(`Không thu được âm thanh (video có thể dính DRM): ${err.message}`, "err");
      return;
    }

    const audioTracks = rawStream ? rawStream.getAudioTracks() : [];
    if (audioTracks.length === 0) {
      setAiPill("Video chưa phát hoặc có bảo vệ DRM nên không có luồng âm thanh — hãy bấm Play video trước.", "err");
      return;
    }

    stopAiLiveSub();
    timedCues = null;
    cfg.enabled = true;
    applyStyles();
    saveConfig();

    aiAudioStream = new MediaStream(audioTracks);
    aiActive = true;

    // Lightweight RMS silence detector to avoid wasting free quota during quiet parts
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) {
        aiAudioCtx = new AC();
        if (aiAudioCtx.state === "suspended" && typeof aiAudioCtx.resume === "function") {
          aiAudioCtx.resume().catch(() => {});
        }
        const src = aiAudioCtx.createMediaStreamSource(aiAudioStream);
        aiAnalyser = aiAudioCtx.createAnalyser();
        aiAnalyser.fftSize = 512;
        src.connect(aiAnalyser);
        const buf = new Uint8Array(aiAnalyser.fftSize);
        aiSoundPollTimer = setInterval(() => {
          if (!aiAnalyser || !aiAudioCtx || aiAudioCtx.state !== "running") return;
          aiAnalyser.getByteTimeDomainData(buf);
          let sum = 0;
          for (let i = 0; i < buf.length; i++) {
            const v = (buf[i] - 128) / 128;
            sum += v * v;
          }
          const rms = Math.sqrt(sum / buf.length);
          if (rms > 0.006) aiChunkHasSound = true;
        }, 200);
      }
    } catch (_) {
      aiAnalyser = null;
    }

    if (refs.aiToggleBtn) {
      refs.aiToggleBtn.textContent = "Dừng Nghe Live";
    }
    setAiPill("Đang nghe live từng đoạn (chữ hiện sau ~4 giây)...", "live");
    recordNextAiChunk();
  }

  function ensureCaptionObserver() {
    const player = getPlayer();
    if (!player) return;
    const container = player.querySelector(".ytp-caption-window-container");
    if (!container || container === observedContainer) return;

    if (captionObserver) captionObserver.disconnect();
    observedContainer = container;
    captionObserver = new MutationObserver(() => {
      if (!timedCues && !aiActive) updateSubtitleTick();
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
        title: "NullAd MV Subtitles — Phụ đề MV, Lời bài hát & AI Live Sub",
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
    } else if (showingPreview) {
      showingPreview = false;
      prevEl.textContent = "";
      currEl.textContent = "";
      nextEl.textContent = "";
      if (stageEl) stageEl.classList.add("na-hidden");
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

  function loadTimedCues(cues, label) {
    stopAiLiveSub();
    timedCues = cues;
    lastSyncedIdx = -2;
    cfg.enabled = true;
    applyStyles();
    saveConfig();
    if (refs.lyricStatus) refs.lyricStatus.textContent = label;
    updateSubtitleTick();
  }

  function runLyricsSearch(query) {
    const q = (query || "").trim();
    if (!q) {
      refs.lyricStatus.textContent = "Nhập tên bài hát + ca sĩ rồi bấm Tìm lời.";
      return;
    }
    const video = getVideo();
    const duration = video && Number.isFinite(video.duration) ? Math.round(video.duration) : 0;
    const artist = getChannelName();

    refs.lyricSearchBtn.disabled = true;
    refs.lyricSearchBtn.textContent = "Đang tìm...";
    refs.lyricStatus.textContent = `Đang tìm lời khớp "${q}"${duration ? ` (${formatDuration(duration)})` : ""}...`;
    while (refs.lyricList.firstChild) refs.lyricList.removeChild(refs.lyricList.firstChild);

    safeSendMessage({ type: "NULLAD_SEARCH_LYRICS", query: q, artist, duration }, (res) => {
      refs.lyricSearchBtn.disabled = false;
      refs.lyricSearchBtn.textContent = "Tìm lời";
      if (!res || !res.ok) {
        refs.lyricStatus.textContent = `Lỗi tìm lời: ${(res && res.error) || "Không kết nối được LRCLIB"}`;
        return;
      }
      const results = res.results || [];
      if (results.length === 0) {
        refs.lyricStatus.textContent =
          "Không thấy bài này trên LRCLIB (nhạc underground mới?). Thử bấm 'Quét Mô tả YTB', nạp file .srt/.lrc hoặc dùng tab 'AI Live Sub'!";
        return;
      }
      refs.lyricStatus.textContent = `Tìm thấy ${results.length} bản lời (ưu tiên đúng thời lượng video):`;
      results.forEach((item) => {
        const hasSync = Boolean(item.syncedLyrics);
        const dur = formatDuration(item.duration);
        const tags = [];
        if (item.durationMatch) {
          tags.push(h("span", { className: "na-lyric-tag na-match", text: "KHỚP GIỜ" }));
        }
        tags.push(
          h("span", {
            className: hasSync ? "na-lyric-tag" : "na-lyric-tag na-plain",
            text: hasSync ? "SYNC" : "TEXT",
          })
        );

        const btn = h(
          "button",
          { type: "button", className: "na-lyric-item" },
          [
            h("div", {}, [
              h("div", { className: "na-lyric-title", text: item.trackName || "(Không tên)" }),
              h("div", {
                className: "na-lyric-artist",
                text: `${item.artistName || "Unknown"}${dur ? ` • ${dur}` : ""}`,
              }),
            ]),
            h("div", { className: "na-tag-group" }, tags),
          ]
        );
        btn.addEventListener("click", () => {
          const parsed = hasSync
            ? parseLrc(item.syncedLyrics)
            : parseAnySubtitle(item.plainLyrics, duration);
          if (parsed.length === 0) {
            refs.lyricStatus.textContent = "Bản lời rỗng, thử chọn bản khác.";
            return;
          }
          refs.lyricList.querySelectorAll(".na-lyric-item").forEach((el) => {
            el.classList.toggle("na-active-track", el === btn);
          });
          loadTimedCues(
            parsed,
            `Đang chạy ${hasSync ? "SYNC" : "TEXT ước lượng"}: ${item.trackName} — ${item.artistName} (${parsed.length} dòng).`
          );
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
        h("div", { className: "na-panel-sub", text: "MV Style • Lyrics • SRT/LRC • AI Live • by Tran Thanh Dat" }),
      ]),
      closeBtn,
    ]);

    // 3 tabs: Giao diện | Lời & File | AI Tạo Sub
    const tabStyleBtn = h("button", { type: "button", className: "na-tab-btn na-selected", text: "Giao diện" });
    const tabLyricsBtn = h("button", { type: "button", className: "na-tab-btn", text: "Lời & File" });
    const tabAiBtn = h("button", { type: "button", className: "na-tab-btn", text: "AI Tạo Sub" });

    const styleView = h("div", {});
    const lyricsView = h("div", { style: { display: "none" } });
    const aiView = h("div", { style: { display: "none" } });

    function setTab(name) {
      activePanelTab = name;
      tabStyleBtn.classList.toggle("na-selected", name === "style");
      tabLyricsBtn.classList.toggle("na-selected", name === "lyrics");
      tabAiBtn.classList.toggle("na-selected", name === "ai");
      styleView.style.display = name === "style" ? "block" : "none";
      lyricsView.style.display = name === "lyrics" ? "block" : "none";
      aiView.style.display = name === "ai" ? "block" : "none";
      if (name === "lyrics" && refs.lyricQuery && !refs.lyricQuery.value.trim()) {
        refs.lyricQuery.value = cleanYouTubeTitle();
      }
    }
    tabStyleBtn.addEventListener("click", () => setTab("style"));
    tabLyricsBtn.addEventListener("click", () => setTab("lyrics"));
    tabAiBtn.addEventListener("click", () => setTab("ai"));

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

    const fontSelect = h(
      "select",
      { className: "na-select" },
      FONT_CHOICES.map((f) => h("option", { value: f.value, text: f.label }))
    );
    const customFontInput = h("input", {
      type: "text",
      className: "na-input",
      placeholder: "Tên font Windows (vd: Montserrat, Be Vietnam Pro)...",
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

    refs.swatches = [];
    const colorPicker = h("input", { type: "color", className: "na-color-picker", title: "Chọn màu bất kỳ" });
    colorPicker.addEventListener("input", () => {
      cfg.color = colorPicker.value;
      syncPanelInputs();
      applyStyles();
      saveConfig();
    });
    refs.colorPicker = colorPicker;

    const colorRow = h("div", { className: "na-colors" }, [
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
    ]);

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
      h("div", { className: "na-sec" }, [tEnabled.row, tPrev.row, tNext.row, tItalic.row, tUpper.row]),
      h("div", { className: "na-sec" }, [
        h("div", { className: "na-label-row" }, [h("span", { text: "KIỂU MẪU MV CÓ SẴN" })]),
        presetGrid,
      ]),
      rSize.sec,
      rBottom.sec,
      h("div", { className: "na-sec" }, [
        h("div", { className: "na-label-row" }, [h("span", { text: "Font chữ" })]),
        fontSelect,
        customFontInput,
      ]),
      rWeight.sec,
      h("div", { className: "na-sec" }, [
        h("div", { className: "na-label-row" }, [h("span", { text: "Màu chữ" })]),
        colorRow,
      ]),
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

    // --- TAB 2: LYRICS (SMART LRCLIB + DESCRIPTION + SRT/VTT/LRC FILE) ---
    const lyricQuery = h("input", {
      type: "text",
      className: "na-input",
      placeholder: "Nhập Tên bài + Ca sĩ...",
    });
    const lyricSearchBtn = h("button", { type: "button", className: "na-btn na-primary", text: "Tìm lời" });
    const lyricClearBtn = h("button", { type: "button", className: "na-btn", text: "Dùng CC YTB" });

    const fileInput = h("input", {
      type: "file",
      accept: ".srt,.vtt,.lrc,.txt",
      style: { display: "none" },
    });
    const btnLoadFile = h("button", { type: "button", className: "na-btn", text: "Nạp file .SRT / .LRC" });
    const btnScanDesc = h("button", { type: "button", className: "na-btn", text: "Quét Mô tả YTB" });

    btnLoadFile.addEventListener("click", () => fileInput.click());
    fileInput.addEventListener("change", () => {
      const f = fileInput.files && fileInput.files[0];
      if (!f) return;
      const reader = new FileReader();
      reader.onload = () => {
        const video = getVideo();
        const dur = video && Number.isFinite(video.duration) ? video.duration : 0;
        const cues = parseAnySubtitle(String(reader.result || ""), dur);
        if (cues.length === 0) {
          refs.lyricStatus.textContent = "Không đọc được phụ đề từ file này (.srt / .vtt / .lrc).";
          return;
        }
        loadTimedCues(cues, `Đã nạp file "${f.name}" (${cues.length} dòng phụ đề).`);
      };
      reader.readAsText(f, "utf-8");
      fileInput.value = "";
    });

    btnScanDesc.addEventListener("click", () => {
      const rawDesc = extractDescriptionLyrics();
      if (!rawDesc) {
        refs.lyricStatus.textContent = "Video này không có mô tả hoặc chưa tải xong phần Mô tả.";
        return;
      }
      const video = getVideo();
      const dur = video && Number.isFinite(video.duration) ? video.duration : 0;
      const cues = parseAnySubtitle(rawDesc, dur);
      if (cues.length < 3) {
        refs.lyricStatus.textContent = "Không thấy lời bài hát trong Mô tả YouTube — thử tab AI Live Sub!";
        return;
      }
      loadTimedCues(cues, `Đã đọc ${cues.length} dòng lời từ Mô tả YouTube (kéo Độ trễ nếu cần căn nhịp).`);
    });

    const lyricStatus = h("div", {
      className: "na-lyric-status",
      text: "Tìm lời đồng bộ LRCLIB, quét Mô tả YouTube, hoặc nạp file .srt/.vtt/.lrc từ máy.",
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
      timedCues = null;
      lyricOffsetSec = 0;
      lastSyncedIdx = -2;
      syncPanelInputs();
      refs.lyricStatus.textContent = "Đã quay về phụ đề CC gốc của YouTube.";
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
        h("div", { className: "na-label-row" }, [h("span", { text: "TÌM LỜI ĐỒNG BỘ HOẶC NẠP FILE" })]),
        lyricQuery,
        h("div", { className: "na-btn-row" }, [lyricSearchBtn, lyricClearBtn]),
        h("div", { className: "na-btn-row" }, [btnLoadFile, btnScanDesc, fileInput]),
        lyricStatus,
        lyricList,
      ]),
      rOffset.sec,
      h("div", { className: "na-btn-row" }, [btnBack05, btnZero, btnFwd05]),
    ].forEach((n) => lyricsView.appendChild(n));

    // --- TAB 3: CLOUD AI LIVE SUB (GOOGLE GEMINI FREE / GROQ WHISPER FREE — 0 MB DOWNLOAD) ---
    const aiProviderSelect = h("select", { className: "na-select" }, [
      h("option", { value: "gemini", text: "Google Gemini Flash (Miễn phí — aistudio.google.com)" }),
      h("option", { value: "groq", text: "Groq Whisper Turbo (Miễn phí — console.groq.com)" }),
    ]);
    const aiKeyHint = h("div", {
      className: "na-lyric-status",
      style: { marginTop: "4px", marginBottom: "6px" },
      text: "Lấy key miễn phí 1 click bằng Gmail tại aistudio.google.com/apikey → dán vào đây (chỉ lưu cục bộ trên máy bạn).",
    });
    const aiKeyInput = h("input", {
      type: "password",
      className: "na-input",
      placeholder: "Dán Google Gemini API Key (AIza...)...",
    });

    function refreshAiProviderUI() {
      const isGem = aiProvider === "gemini";
      if (currentAiHasKey()) {
        aiKeyHint.textContent = isGem
          ? "Đã lưu Gemini Key cục bộ (tự dò & chạy model Flash mới nhất)."
          : "Đã lưu Groq API Key cục bộ (Whisper Large v3 Turbo).";
        aiKeyInput.placeholder = isGem
          ? "Đã lưu Google Gemini Key (bảo mật cục bộ)"
          : "Đã lưu Groq API Key (bảo mật cục bộ)";
      } else {
        aiKeyHint.textContent = isGem
          ? "Khuyên dùng ở VN: lấy key miễn phí 1 click bằng Gmail tại aistudio.google.com/apikey."
          : "Lấy key miễn phí tại console.groq.com/keys (chạy Whisper Turbo).";
        aiKeyInput.placeholder = isGem
          ? "Dán Google Gemini API Key (AIza...)..."
          : "Dán Groq API Key (gsk_...)...";
      }
    }

    aiProviderSelect.addEventListener("change", () => {
      stopAiLiveSub();
      aiProvider = aiProviderSelect.value;
      safeStorageSet({ aiProvider });
      aiKeyInput.value = "";
      refreshAiProviderUI();
    });

    const btnSaveKey = h("button", { type: "button", className: "na-btn na-primary", text: "Lưu Key" });
    const btnClearKey = h("button", { type: "button", className: "na-btn", text: "Xóa Key" });
    btnSaveKey.addEventListener("click", () => {
      const k = aiKeyInput.value.trim();
      if (!k) {
        setAiPill("Key đang trống — dán API Key vào ô trên rồi bấm Lưu Key.", "err");
        return;
      }
      if (aiProvider === "gemini") {
        hasGeminiKey = true;
        safeStorageSet({ geminiApiKey: k });
      } else {
        hasGroqKey = true;
        safeStorageSet({ groqApiKey: k });
      }
      aiKeyInput.value = "";
      refreshAiProviderUI();
      setAiPill("Đã lưu API Key! Bấm nút bên dưới để AI tự nghe video & tạo sub.", "idle");
    });
    btnClearKey.addEventListener("click", () => {
      stopAiLiveSub();
      if (aiProvider === "gemini") {
        hasGeminiKey = false;
        safeStorageSet({ geminiApiKey: "" });
      } else {
        hasGroqKey = false;
        safeStorageSet({ groqApiKey: "" });
      }
      aiKeyInput.value = "";
      refreshAiProviderUI();
      setAiPill("Đã xóa API Key.", "idle");
    });

    const aiLangSelect = h("select", { className: "na-select" }, [
      h("option", { value: "auto", text: "Tự nhận diện ngôn ngữ (Auto)" }),
      h("option", { value: "vi", text: "Tiếng Việt (vi)" }),
      h("option", { value: "en", text: "Tiếng Anh (en)" }),
      h("option", { value: "ja", text: "Tiếng Nhật (ja)" }),
      h("option", { value: "ko", text: "Tiếng Hàn (ko)" }),
      h("option", { value: "zh", text: "Tiếng Trung (zh)" }),
    ]);
    aiLangSelect.addEventListener("change", () => {
      aiLanguage = aiLangSelect.value;
      safeStorageSet({ groqAiLang: aiLanguage });
    });

    const aiChunkSelect = h("select", { className: "na-select" }, [
      h("option", { value: "3500", text: "3.5 giây / câu (Phản hồi nhanh)" }),
      h("option", { value: "4500", text: "4.5 giây / câu (Cân bằng — Khuyên dùng)" }),
      h("option", { value: "6500", text: "6.5 giây / câu (Câu dài, tiết kiệm quota)" }),
    ]);
    aiChunkSelect.addEventListener("change", () => {
      aiChunkMs = Number(aiChunkSelect.value) || 4500;
      safeStorageSet({ groqAiChunkMs: aiChunkMs });
    });

    const aiFullLrcBtn = h("button", {
      type: "button",
      className: "na-btn na-primary",
      text: "Tạo Sub Cả Bài (Khớp nhịp 0s — Gemini)",
      style: { width: "100%", padding: "10px 12px" },
    });
    aiFullLrcBtn.addEventListener("click", () => generateFullSongLrc());

    const aiDownloadLrcBtn = h("button", {
      type: "button",
      className: "na-btn",
      text: "Tải .LRC",
      disabled: !lastGeneratedLrc,
    });
    aiDownloadLrcBtn.addEventListener("click", () => downloadLrcFile());

    const aiOffsetBack = h("button", { type: "button", className: "na-btn", text: "-0.5s" });
    const aiOffsetZero = h("button", { type: "button", className: "na-btn", text: "0.0s" });
    const aiOffsetFwd = h("button", { type: "button", className: "na-btn", text: "+0.5s" });
    const aiOffsetVal = h("span", { className: "na-val", text: "+0.0s" });
    function shiftOffset(delta, reset) {
      lyricOffsetSec = reset ? 0 : Math.max(-15, Math.min(15, Math.round((lyricOffsetSec + delta) * 10) / 10));
      lastSyncedIdx = -2;
      syncPanelInputs();
      updateSubtitleTick();
    }
    aiOffsetBack.addEventListener("click", () => shiftOffset(-0.5, false));
    aiOffsetZero.addEventListener("click", () => shiftOffset(0, true));
    aiOffsetFwd.addEventListener("click", () => shiftOffset(0.5, false));

    const aiToggleBtn = h("button", {
      type: "button",
      className: "na-btn",
      text: "Bắt đầu Nghe Live (Livestream — trễ ~3–4s)",
      style: { width: "100%", padding: "8px 12px", marginTop: "6px" },
    });
    aiToggleBtn.addEventListener("click", () => {
      if (aiActive) stopAiLiveSub("Đã dừng chế độ Nghe Live.");
      else startAiLiveSub();
    });

    const aiPill = h("div", {
      className: "na-ai-pill",
      text: "Bấm 'Tạo Sub Cả Bài' để Gemini căn mốc giờ [mm:ss] khớp nhịp 0s & tự lưu cache cho video này.",
    });

    refs.aiProviderSelect = aiProviderSelect;
    refs.refreshAiProviderUI = refreshAiProviderUI;
    refs.groqKeyInput = aiKeyInput;
    refs.aiLangSelect = aiLangSelect;
    refs.aiChunkSelect = aiChunkSelect;
    refs.aiFullLrcBtn = aiFullLrcBtn;
    refs.aiDownloadLrcBtn = aiDownloadLrcBtn;
    refs.aiOffsetVal = aiOffsetVal;
    refs.aiToggleBtn = aiToggleBtn;
    refs.aiPill = aiPill;

    [
      h("div", { className: "na-sec" }, [
        h("div", { className: "na-label-row" }, [h("span", { text: "CHỌN NGUỒN AI CLOUD MIỄN PHÍ" })]),
        aiProviderSelect,
        aiKeyHint,
        aiKeyInput,
        h("div", { className: "na-btn-row" }, [btnSaveKey, btnClearKey]),
      ]),
      h("div", { className: "na-sec" }, [
        h("div", { className: "na-label-row" }, [h("span", { text: "Ngôn ngữ giọng nói / bài hát" })]),
        aiLangSelect,
      ]),
      h("div", { className: "na-sec" }, [
        h("div", { className: "na-label-row" }, [
          h("span", { text: "TẠO SUB CẢ BÀI (KHỚP NHỊP 0s)" }),
          aiOffsetVal,
        ]),
        aiFullLrcBtn,
        h("div", { className: "na-btn-row" }, [aiOffsetBack, aiOffsetZero, aiOffsetFwd, aiDownloadLrcBtn]),
        aiPill,
      ]),
      h("div", { className: "na-sec" }, [
        h("div", { className: "na-label-row" }, [h("span", { text: "NGHE LIVE (LIVESTREAM / GROQ)" })]),
        aiChunkSelect,
        aiToggleBtn,
      ]),
    ].forEach((n) => aiView.appendChild(n));

    panelEl = h("div", { id: "nullad-sub-panel" }, [
      header,
      h("div", { className: "na-tabs" }, [tabStyleBtn, tabLyricsBtn, tabAiBtn]),
      styleView,
      lyricsView,
      aiView,
    ]);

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
    if (refs.aiOffsetVal) {
      refs.aiOffsetVal.textContent = `${lyricOffsetSec >= 0 ? "+" : ""}${lyricOffsetSec.toFixed(1)}s`;
    }
    if (refs.aiDownloadLrcBtn) {
      refs.aiDownloadLrcBtn.disabled = !(lastGeneratedLrc || (timedCues && timedCues.length > 0));
    }
    if (refs.aiProviderSelect) refs.aiProviderSelect.value = aiProvider;
    if (refs.aiLangSelect) refs.aiLangSelect.value = aiLanguage;
    if (refs.aiChunkSelect) refs.aiChunkSelect.value = String(aiChunkMs);
    if (refs.refreshAiProviderUI) refs.refreshAiProviderUI();
  }

  function mountIfReady() {
    if (location.href !== lastUrl) {
      lastUrl = location.href;
      stopAiLiveSub("Chuyển video — bấm Tạo Sub Cả Bài để Gemini căn nhịp 0s.");
      currentText = "";
      prevText = "";
      nextText = "";
      showingPreview = false;
      timedCues = null;
      lastGeneratedLrc = "";
      lyricOffsetSec = 0;
      lastSyncedIdx = -2;
      if (refs.lyricQuery) refs.lyricQuery.value = "";
      if (refs.lyricList) {
        while (refs.lyricList.firstChild) refs.lyricList.removeChild(refs.lyricList.firstChild);
      }
      if (refs.aiDownloadLrcBtn) refs.aiDownloadLrcBtn.disabled = true;
      if (stageEl) stageEl.classList.add("na-hidden");
      const nextVid = getYouTubeVideoId();
      if (nextVid) tryLoadCachedAiLrc(nextVid);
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

  window.addEventListener("beforeunload", () => {
    stopAiLiveSub();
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
        if (changes.geminiApiKey) {
          hasGeminiKey = Boolean(String(changes.geminiApiKey.newValue || "").trim());
          syncPanelInputs();
        }
        if (changes.groqApiKey) {
          hasGroqKey = Boolean(String(changes.groqApiKey.newValue || "").trim());
          syncPanelInputs();
        }
        if (changes.openMvPanelToken && !document.hidden) {
          mountIfReady();
          togglePanel(true);
        }
      });
    } catch (_) {}
  }

  safeStorageGet(
    {
      mvSubConfig: DEFAULT_SUB_CONFIG,
      aiProvider: "gemini",
      geminiApiKey: "",
      groqApiKey: "",
      groqAiLang: "auto",
      groqAiChunkMs: 4500,
      aiLrcCache: {},
    },
    (res) => {
      cfg = { ...DEFAULT_SUB_CONFIG, ...(res.mvSubConfig || {}) };
      aiProvider = res.aiProvider || "gemini";
      hasGeminiKey = Boolean(String(res.geminiApiKey || "").trim());
      hasGroqKey = Boolean(String(res.groqApiKey || "").trim());
      aiLanguage = res.groqAiLang || "auto";
      aiChunkMs = Number(res.groqAiChunkMs) || 4500;
      aiLrcCache = res.aiLrcCache && typeof res.aiLrcCache === "object" ? res.aiLrcCache : {};
      mountIfReady();
      const initVid = getYouTubeVideoId();
      if (initVid) tryLoadCachedAiLrc(initVid);
      setInterval(() => {
        mountIfReady();
        updateSubtitleTick();
      }, 140);
    }
  );
})();
