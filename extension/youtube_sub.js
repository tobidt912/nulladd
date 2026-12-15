// extension/youtube_sub.js — NullAd MV Subtitles (Music Video / Custom Lyrics Style) by Tran Thanh Dat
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
    { label: "Đậm MV (Arial Black / Bold)", value: '"Arial Black", "Segoe UI", sans-serif' },
    { label: "Tối giản Mono (Consolas)", value: 'Consolas, "Cascadia Code", monospace' },
    { label: "Tự nhập tên font trên máy...", value: "__custom__" },
  ];

  const COLOR_SWATCHES = ["#ffffff", "#fdf3d7", "#fde047", "#bae6fd", "#fbcfe8", "#bbf7d0"];

  let cfg = { ...DEFAULT_SUB_CONFIG };
  let stageEl = null;
  let boxEl = null;
  let prevEl = null;
  let currEl = null;
  let panelEl = null;
  let btnEl = null;
  let captionObserver = null;
  let observedContainer = null;

  let currentText = "";
  let prevText = "";
  let lastNonEmptyAt = 0;
  let lastUrl = location.href;

  function loadConfig(cb) {
    chrome.storage.local.get({ mvSubConfig: DEFAULT_SUB_CONFIG }, (res) => {
      cfg = { ...DEFAULT_SUB_CONFIG, ...(res.mvSubConfig || {}) };
      if (cb) cb();
    });
  }

  function saveConfig() {
    chrome.storage.local.set({ mvSubConfig: cfg });
  }

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local" || !changes.mvSubConfig) return;
    cfg = { ...DEFAULT_SUB_CONFIG, ...(changes.mvSubConfig.newValue || {}) };
    applyStyles();
    syncPanelInputs();
  });

  function computeShadow(style, color) {
    switch (style) {
      case "glow":
        return {
          shadow: `0 0 16px ${hexToRgba(color, 0.45)}, 0 3px 16px rgba(0,0,0,0.92), 0 1px 3px rgba(0,0,0,0.95)`,
          stroke: "0px transparent",
        };
      case "cinema":
        return {
          shadow: "0 2px 8px rgba(0,0,0,0.96), 0 4px 24px rgba(0,0,0,0.75)",
          stroke: "0px transparent",
        };
      case "outline":
        return {
          shadow: "0 4px 14px rgba(0,0,0,0.95), 0 0 12px rgba(0,0,0,0.65)",
          stroke: "1.2px rgba(0,0,0,0.8)",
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

  function hexToRgba(hex, alpha) {
    if (!hex || typeof hex !== "string") return `rgba(255,255,255,${alpha})`;
    const clean = hex.replace("#", "").trim();
    if (clean.length !== 6) return `rgba(255,255,255,${alpha})`;
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    return `rgba(${r},${g},${b},${alpha})`;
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
      cfg.fontFamily === "__custom__" && cfg.customFont.trim()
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
    stageEl.style.setProperty("--na-sub-bg", op > 0 ? `rgba(10, 10, 14, ${(op / 100).toFixed(2)})` : "transparent");
    stageEl.style.setProperty("--na-sub-blur", blurPx > 0 ? `blur(${blurPx}px) saturate(140%)` : "none");
    stageEl.style.setProperty("--na-sub-border", hasBg ? "1px solid rgba(255,255,255,0.14)" : "none");
    stageEl.style.setProperty("--na-sub-pad-y", hasBg ? "9px" : "0px");
    stageEl.style.setProperty("--na-sub-pad-x", hasBg ? "18px" : "0px");

    if (prevEl) {
      prevEl.style.display = cfg.showPrevLine && prevText ? "block" : "none";
    }
  }

  function renderSubtitle(lines) {
    if (!stageEl || !currEl || !prevEl) return;
    if (!cfg.enabled) {
      stageEl.style.display = "none";
      return;
    }

    const cleanLines = lines
      .map((l) => l.replace(/\s+/g, " ").trim())
      .filter(Boolean);

    if (cleanLines.length === 0) {
      if (Date.now() - lastNonEmptyAt > 260) {
        stageEl.classList.add("na-hidden");
      }
      return;
    }

    lastNonEmptyAt = Date.now();
    stageEl.classList.remove("na-hidden");

    let nextPrev = prevText;
    let nextCurr = "";

    if (cleanLines.length >= 2 && cfg.showPrevLine) {
      // YouTube showing 2 lines simultaneously: show upper faded lyric + active lower lyric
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

    const lineChanged = nextCurr !== currentText;
    const isMajorChange =
      lineChanged &&
      !(currentText && nextCurr.startsWith(currentText));

    currentText = nextCurr;
    prevText = nextPrev;

    if (cfg.showPrevLine && prevText && prevText !== currentText) {
      prevEl.textContent = prevText;
      prevEl.style.display = "block";
    } else {
      prevEl.style.display = "none";
    }

    if (lineChanged) {
      currEl.textContent = currentText;
      if (isMajorChange && cfg.animation && cfg.animation !== "none") {
        currEl.classList.remove("na-anim-slide_blur", "na-anim-fade", "na-anim-pop");
        void currEl.offsetWidth;
        currEl.classList.add(`na-anim-${cfg.animation}`);
      }
    }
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

  function ensureCaptionObserver() {
    const player = getPlayer();
    if (!player) return;
    const container = player.querySelector(".ytp-caption-window-container");
    if (!container || container === observedContainer) return;

    if (captionObserver) captionObserver.disconnect();
    observedContainer = container;
    captionObserver = new MutationObserver(() => {
      renderSubtitle(readYouTubeCaptions());
    });
    captionObserver.observe(container, {
      childList: true,
      subtree: true,
      characterData: true,
    });
    renderSubtitle(readYouTubeCaptions());
  }

  function buildStage(player) {
    if (stageEl && player.contains(stageEl)) return;
    stageEl = document.createElement("div");
    stageEl.className = "nullad-mvsub-stage na-hidden";

    boxEl = document.createElement("div");
    boxEl.className = "nullad-mvsub-box";

    prevEl = document.createElement("div");
    prevEl.className = "nullad-mvsub-prev";
    prevEl.style.display = "none";

    currEl = document.createElement("div");
    currEl.className = "nullad-mvsub-curr";

    boxEl.appendChild(prevEl);
    boxEl.appendChild(currEl);
    stageEl.appendChild(boxEl);
    player.appendChild(stageEl);
    applyStyles();
  }

  function buildToolbarButton(player) {
    const controls = player.querySelector(".ytp-right-controls");
    if (!controls) return;
    if (btnEl && controls.contains(btnEl)) return;

    btnEl = document.createElement("button");
    btnEl.type = "button";
    btnEl.className = "ytp-button nullad-sub-ytbtn";
    btnEl.title = "NullAd MV Subtitles — Tùy chỉnh phụ đề kiểu video nhạc";
    btnEl.innerHTML = '<span class="nullad-sub-ytbtn-badge">MV</span>';
    btnEl.classList.toggle("na-active", Boolean(cfg.enabled));

    btnEl.addEventListener("click", (e) => {
      e.stopPropagation();
      if (panelEl) {
        const opening = !panelEl.classList.contains("na-open");
        panelEl.classList.toggle("na-open", opening);
        if (opening) syncPanelInputs();
      }
    });

    const ccBtn = controls.querySelector(".ytp-subtitles-button");
    if (ccBtn && ccBtn.nextSibling) {
      controls.insertBefore(btnEl, ccBtn.nextSibling);
    } else {
      controls.prepend(btnEl);
    }
  }

  function buildPanel(player) {
    if (panelEl && player.contains(panelEl)) return;

    panelEl = document.createElement("div");
    panelEl.id = "nullad-sub-panel";

    // Prevent YouTube player hotkeys & click-to-pause when interacting with the studio panel
    ["click", "mousedown", "mouseup", "dblclick", "keydown", "keyup", "keypress", "wheel"].forEach(
      (evName) => {
        panelEl.addEventListener(evName, (e) => e.stopPropagation());
      }
    );

    const presetButtonsHtml = Object.entries(PRESETS)
      .map(
        ([key, p]) =>
          `<button type="button" class="na-chip" data-preset="${key}">${p.label}</button>`
      )
      .join("");

    const fontOptionsHtml = FONT_CHOICES.map(
      (f) => `<option value='${f.value.replace(/'/g, "&apos;")}'>${f.label}</option>`
    ).join("");

    const swatchHtml = COLOR_SWATCHES.map(
      (hex) =>
        `<button type="button" class="na-swatch" data-color="${hex}" style="background:${hex}" title="${hex}"></button>`
    ).join("");

    panelEl.innerHTML = `
      <div class="na-panel-head">
        <div>
          <div class="na-panel-title">NULLAD MV SUBTITLES</div>
          <div class="na-panel-sub">Tùy chỉnh phụ đề kiểu Video Nhạc • by Tran Thanh Dat</div>
        </div>
        <button type="button" class="na-close-btn" id="naCloseBtn">×</button>
      </div>

      <div class="na-sec">
        <div class="na-toggle-row">
          <span>Bật phụ đề kiểu MV (thay sub gốc YTB)</span>
          <input type="checkbox" id="naEnabled" />
        </div>
        <div class="na-toggle-row">
          <span>Hiện dòng trước mờ kiểu Lyric (2 dòng)</span>
          <input type="checkbox" id="naShowPrev" />
        </div>
        <div class="na-toggle-row">
          <span>Chữ in nghiêng (Italic)</span>
          <input type="checkbox" id="naItalic" />
        </div>
        <div class="na-toggle-row">
          <span>CHỮ IN HOA TOÀN BỘ</span>
          <input type="checkbox" id="naUpper" />
        </div>
      </div>

      <div class="na-sec">
        <div class="na-label-row"><span>KIỂU MẪU CÓ SẴN</span></div>
        <div class="na-presets">${presetButtonsHtml}</div>
      </div>

      <div class="na-sec">
        <div class="na-label-row"><span>Cỡ chữ</span><span class="na-val" id="naSizeVal">30px</span></div>
        <input type="range" class="na-range" id="naSize" min="16" max="56" step="1" />
      </div>

      <div class="na-sec">
        <div class="na-label-row"><span>Độ cao từ đáy video</span><span class="na-val" id="naBottomVal">10%</span></div>
        <input type="range" class="na-range" id="naBottom" min="4" max="40" step="1" />
      </div>

      <div class="na-sec">
        <div class="na-label-row"><span>Font chữ</span></div>
        <select class="na-select" id="naFont">${fontOptionsHtml}</select>
        <input type="text" class="na-input" id="naCustomFont" placeholder="Nhập tên font trên máy (vd: Be Vietnam Pro, Montserrat)..." style="margin-top:6px;display:none;" />
      </div>

      <div class="na-sec">
        <div class="na-label-row"><span>Độ đậm (Weight)</span><span class="na-val" id="naWeightVal">700</span></div>
        <input type="range" class="na-range" id="naWeight" min="400" max="800" step="100" />
      </div>

      <div class="na-sec">
        <div class="na-label-row"><span>Màu chữ</span></div>
        <div class="na-colors">
          ${swatchHtml}
          <input type="color" class="na-color-picker" id="naColorPicker" title="Chọn màu bất kỳ" />
        </div>
      </div>

      <div class="na-sec">
        <div class="na-label-row"><span>Độ tối nền kính (0% = trong suốt hẳn)</span><span class="na-val" id="naBgVal">0%</span></div>
        <input type="range" class="na-range" id="naBg" min="0" max="85" step="2" />
      </div>

      <div class="na-sec">
        <div class="na-label-row"><span>Độ mờ kính (Glass Blur)</span><span class="na-val" id="naBlurVal">0px</span></div>
        <input type="range" class="na-range" id="naBlur" min="0" max="22" step="1" />
      </div>

      <div class="na-sec">
        <div class="na-label-row"><span>Hiệu ứng viền / phát sáng</span></div>
        <select class="na-select" id="naShadow">
          <option value="glow">Phát sáng MV Glow</option>
          <option value="cinema">Bóng sâu Điện Ảnh</option>
          <option value="outline">Viền đậm sắc nét</option>
          <option value="soft">Bóng mịn tối giản</option>
          <option value="none">Không bóng</option>
        </select>
      </div>

      <div class="na-sec">
        <div class="na-label-row"><span>Hiệu ứng chuyển dòng</span></div>
        <select class="na-select" id="naAnim">
          <option value="slide_blur">Trượt lên + Mờ dần (MV)</option>
          <option value="fade">Fade nhẹ nhàng</option>
          <option value="pop">Pop nảy nhẹ</option>
          <option value="none">Tắt hiệu ứng</option>
        </select>
      </div>

      <div class="na-btn-row">
        <button type="button" class="na-btn na-primary" id="naToggleCC">Bật / Tắt CC YouTube</button>
        <button type="button" class="na-btn" id="naResetSub">Mặc định</button>
      </div>
    `;

    player.appendChild(panelEl);
    wirePanelEvents();
    syncPanelInputs();
  }

  function wirePanelEvents() {
    const q = (id) => panelEl.querySelector(`#${id}`);

    q("naCloseBtn").addEventListener("click", () => panelEl.classList.remove("na-open"));

    q("naEnabled").addEventListener("change", (e) => {
      cfg.enabled = e.target.checked;
      applyStyles();
      saveConfig();
    });

    q("naShowPrev").addEventListener("change", (e) => {
      cfg.showPrevLine = e.target.checked;
      applyStyles();
      saveConfig();
    });

    q("naItalic").addEventListener("change", (e) => {
      cfg.italic = e.target.checked;
      applyStyles();
      saveConfig();
    });

    q("naUpper").addEventListener("change", (e) => {
      cfg.uppercase = e.target.checked;
      applyStyles();
      saveConfig();
    });

    panelEl.querySelectorAll(".na-chip[data-preset]").forEach((chip) => {
      chip.addEventListener("click", () => {
        const key = chip.getAttribute("data-preset");
        if (!PRESETS[key]) return;
        cfg = { ...cfg, preset: key, ...PRESETS[key], enabled: true };
        applyStyles();
        syncPanelInputs();
        saveConfig();
      });
    });

    q("naSize").addEventListener("input", (e) => {
      cfg.fontSize = Number(e.target.value);
      q("naSizeVal").textContent = `${cfg.fontSize}px`;
      applyStyles();
      saveConfig();
    });

    q("naBottom").addEventListener("input", (e) => {
      cfg.bottomPercent = Number(e.target.value);
      q("naBottomVal").textContent = `${cfg.bottomPercent}%`;
      applyStyles();
      saveConfig();
    });

    q("naWeight").addEventListener("input", (e) => {
      cfg.fontWeight = Number(e.target.value);
      q("naWeightVal").textContent = String(cfg.fontWeight);
      applyStyles();
      saveConfig();
    });

    q("naFont").addEventListener("change", (e) => {
      cfg.fontFamily = e.target.value;
      q("naCustomFont").style.display = cfg.fontFamily === "__custom__" ? "block" : "none";
      applyStyles();
      saveConfig();
    });

    q("naCustomFont").addEventListener("input", (e) => {
      cfg.customFont = e.target.value;
      applyStyles();
      saveConfig();
    });

    panelEl.querySelectorAll(".na-swatch[data-color]").forEach((sw) => {
      sw.addEventListener("click", () => {
        cfg.color = sw.getAttribute("data-color");
        syncPanelInputs();
        applyStyles();
        saveConfig();
      });
    });

    q("naColorPicker").addEventListener("input", (e) => {
      cfg.color = e.target.value;
      syncPanelInputs();
      applyStyles();
      saveConfig();
    });

    q("naBg").addEventListener("input", (e) => {
      cfg.bgOpacity = Number(e.target.value);
      q("naBgVal").textContent = `${cfg.bgOpacity}%`;
      applyStyles();
      saveConfig();
    });

    q("naBlur").addEventListener("input", (e) => {
      cfg.bgBlur = Number(e.target.value);
      q("naBlurVal").textContent = `${cfg.bgBlur}px`;
      applyStyles();
      saveConfig();
    });

    q("naShadow").addEventListener("change", (e) => {
      cfg.shadowStyle = e.target.value;
      applyStyles();
      saveConfig();
    });

    q("naAnim").addEventListener("change", (e) => {
      cfg.animation = e.target.value;
      applyStyles();
      saveConfig();
    });

    q("naToggleCC").addEventListener("click", () => {
      const player = getPlayer();
      const ccBtn = player && player.querySelector(".ytp-subtitles-button");
      if (ccBtn) ccBtn.click();
    });

    q("naResetSub").addEventListener("click", () => {
      cfg = { ...DEFAULT_SUB_CONFIG };
      applyStyles();
      syncPanelInputs();
      saveConfig();
    });
  }

  function syncPanelInputs() {
    if (!panelEl) return;
    const q = (id) => panelEl.querySelector(`#${id}`);
    q("naEnabled").checked = Boolean(cfg.enabled);
    q("naShowPrev").checked = Boolean(cfg.showPrevLine);
    q("naItalic").checked = Boolean(cfg.italic);
    q("naUpper").checked = Boolean(cfg.uppercase);
    q("naSize").value = String(cfg.fontSize);
    q("naSizeVal").textContent = `${cfg.fontSize}px`;
    q("naBottom").value = String(cfg.bottomPercent);
    q("naBottomVal").textContent = `${cfg.bottomPercent}%`;
    q("naWeight").value = String(cfg.fontWeight);
    q("naWeightVal").textContent = String(cfg.fontWeight);
    q("naBg").value = String(cfg.bgOpacity);
    q("naBgVal").textContent = `${cfg.bgOpacity}%`;
    q("naBlur").value = String(cfg.bgBlur);
    q("naBlurVal").textContent = `${cfg.bgBlur}px`;
    q("naShadow").value = cfg.shadowStyle || "glow";
    q("naAnim").value = cfg.animation || "slide_blur";
    q("naColorPicker").value = cfg.color || "#ffffff";

    const knownFont = FONT_CHOICES.some((f) => f.value === cfg.fontFamily);
    q("naFont").value = knownFont ? cfg.fontFamily : "__custom__";
    q("naCustomFont").value = cfg.customFont || "";
    q("naCustomFont").style.display = q("naFont").value === "__custom__" ? "block" : "none";

    panelEl.querySelectorAll(".na-chip[data-preset]").forEach((chip) => {
      chip.classList.toggle("na-selected", chip.getAttribute("data-preset") === cfg.preset);
    });
    panelEl.querySelectorAll(".na-swatch[data-color]").forEach((sw) => {
      sw.classList.toggle(
        "na-selected",
        (sw.getAttribute("data-color") || "").toLowerCase() === (cfg.color || "").toLowerCase()
      );
    });
  }

  function mountIfReady() {
    if (location.href !== lastUrl) {
      lastUrl = location.href;
      currentText = "";
      prevText = "";
      if (stageEl) stageEl.classList.add("na-hidden");
    }

    const player = getPlayer();
    if (!player) return;

    buildStage(player);
    buildPanel(player);
    buildToolbarButton(player);
    ensureCaptionObserver();
    applyStyles();
  }

  // Close panel when clicking outside
  document.addEventListener("click", (e) => {
    if (
      panelEl &&
      panelEl.classList.contains("na-open") &&
      !panelEl.contains(e.target) &&
      (!btnEl || !btnEl.contains(e.target))
    ) {
      panelEl.classList.remove("na-open");
    }
  });

  loadConfig(() => {
    mountIfReady();
    // Lightweight watcher for YouTube SPA navigation & caption polling fallback
    setInterval(() => {
      mountIfReady();
      if (cfg.enabled) {
        renderSubtitle(readYouTubeCaptions());
      }
    }, 180);
  });
})();
