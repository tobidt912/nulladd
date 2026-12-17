// extension/song_finder.js — NullAd Song Finder (Tab Audio + Mic Capture -> 22.05kHz WAV -> AudD / ACRCloud)
// Zero innerHTML, monochrome Shazam-inspired radar & live spectrum visualizer — by Tran Thanh Dat
(function () {
  const RECORD_DURATION_MS = 6200;
  const TARGET_SAMPLE_RATE = 22050;
  const SILENCE_PEAK_THRESHOLD = 0.004;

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

  function encodeWavMono22k(audioBuffer) {
    const numChannels = audioBuffer.numberOfChannels || 1;
    const srcRate = audioBuffer.sampleRate || 48000;
    const srcLen = audioBuffer.length || 0;
    if (srcLen === 0) return null;

    // 1. Mix all channels to mono Float32 & compute peak for gentle normalization
    const mono = new Float32Array(srcLen);
    let peak = 0;
    for (let ch = 0; ch < numChannels; ch++) {
      const data = audioBuffer.getChannelData(ch);
      const weight = 1 / numChannels;
      for (let i = 0; i < srcLen; i++) {
        mono[i] += data[i] * weight;
      }
    }
    for (let i = 0; i < srcLen; i++) {
      const a = Math.abs(mono[i]);
      if (a > peak) peak = a;
    }

    const gain = peak > 0.001 ? Math.min(8, 0.89 / peak) : 1;

    // 2. Resample to 22,050 Hz (preserves 0-11kHz acoustic fingerprint band in ~260KB for 6s)
    const dstRate = Math.min(srcRate, TARGET_SAMPLE_RATE);
    const ratio = srcRate / dstRate;
    const dstLen = Math.max(1, Math.round((srcLen * dstRate) / srcRate));
    const dataBytes = dstLen * 2;
    const wav = new ArrayBuffer(44 + dataBytes);
    const view = new DataView(wav);

    const writeStr = (off, s) => {
      for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i));
    };

    writeStr(0, "RIFF");
    view.setUint32(4, 36 + dataBytes, true);
    writeStr(8, "WAVE");
    writeStr(12, "fmt ");
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true); // PCM
    view.setUint16(22, 1, true); // Mono
    view.setUint32(24, dstRate, true);
    view.setUint32(28, dstRate * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    writeStr(36, "data");
    view.setUint32(40, dataBytes, true);

    let offset = 44;
    for (let i = 0; i < dstLen; i++) {
      const pos = i * ratio;
      const idx = Math.floor(pos);
      const frac = pos - idx;
      const s0 = mono[idx] || 0;
      const s1 = mono[Math.min(idx + 1, srcLen - 1)] || 0;
      const sample = Math.max(-1, Math.min(1, (s0 + (s1 - s0) * frac) * gain));
      view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
      offset += 2;
    }

    return { blob: new Blob([wav], { type: "audio/wav" }), peak, sampleRate: dstRate, samples: dstLen };
  }

  function blobToBase64(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = () => {
        const res = String(reader.result || "");
        const idx = res.indexOf(",");
        resolve(idx >= 0 ? res.slice(idx + 1) : "");
      };
      reader.onerror = reject;
      reader.readAsDataURL(blob);
    });
  }

  function pickRecorderMime() {
    if (typeof MediaRecorder === "undefined") return "";
    const list = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"];
    for (const m of list) {
      try {
        if (MediaRecorder.isTypeSupported(m)) return m;
      } catch (_) {}
    }
    return "";
  }

  function formatRelativeTime(ts) {
    if (!ts) return "";
    const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
    if (diffSec < 60) return "Vừa xong";
    if (diffSec < 3600) return `${Math.floor(diffSec / 60)}p trước`;
    if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}g trước`;
    return `${Math.floor(diffSec / 86400)} ngày trước`;
  }

  function openExternalUrl(url) {
    if (!url) return;
    if (typeof chrome !== "undefined" && chrome.tabs && typeof chrome.tabs.create === "function") {
      chrome.tabs.create({ url });
    } else {
      window.open(url, "_blank", "noopener");
    }
  }

  // Export pure helpers for unit verification
  window.__nulladSongFinderHelpers = {
    encodeWavMono22k,
    formatRelativeTime,
    TARGET_SAMPLE_RATE,
  };

  function initSongFinder() {
    const root = document.getElementById("finderView");
    if (!root) return;

    const params = new URLSearchParams(location.search);
    const isDetachedWindow = params.get("window") === "1";

    const btnSourceTab = document.getElementById("sfSourceTab");
    const btnSourceMic = document.getElementById("sfSourceMic");
    const btnDetach = document.getElementById("sfDetachBtn");
    const listenBtn = document.getElementById("sfListenBtn");
    const listenLabel = document.getElementById("sfListenLabel");
    const ringSvg = document.getElementById("sfRingSvg");
    const progressRing = document.getElementById("sfProgressRing");
    const statusEl = document.getElementById("sfStatus");
    const eqWrap = document.getElementById("sfEqBars");
    const resultHost = document.getElementById("sfResultHost");
    const historyList = document.getElementById("sfHistoryList");
    const historyHead = document.getElementById("sfHistHead");
    const historyClearBtn = document.getElementById("sfClearHistoryBtn");
    const historyCountEl = document.getElementById("sfHistoryCount");
    const settingsToggle = document.getElementById("sfSettingsToggle");
    const settingsBody = document.getElementById("sfSettingsBody");
    const providerSelect = document.getElementById("sfProviderSelect");
    const auddFields = document.getElementById("sfAuddFields");
    const acrFields = document.getElementById("sfAcrFields");
    const auddTokenInput = document.getElementById("sfAuddToken");
    const acrHostInput = document.getElementById("sfAcrHost");
    const acrKeyInput = document.getElementById("sfAcrKey");
    const acrSecretInput = document.getElementById("sfAcrSecret");
    const saveCfgBtn = document.getElementById("sfSaveCfgBtn");
    const clearCfgBtn = document.getElementById("sfClearCfgBtn");
    const cfgStatusEl = document.getElementById("sfCfgStatus");

    const RING_CIRCUMFERENCE = 2 * Math.PI * 52;
    const BAR_COUNT = 18;

    let sourceMode = params.get("source") === "mic" || isDetachedWindow ? "mic" : "tab";
    let listening = false;
    let recognizing = false;
    let activeStream = null;
    let activeAudioCtx = null;
    let activeRecorder = null;
    let stopTimer = null;
    let countdownTimer = null;
    let rafId = null;
    let eqBars = [];
    let smoothLevels = new Float32Array(BAR_COUNT);

    // Build 18 GPU-composited equalizer bars once via pure DOM
    if (eqWrap) {
      while (eqWrap.firstChild) eqWrap.removeChild(eqWrap.firstChild);
      for (let i = 0; i < BAR_COUNT; i++) {
        const bar = h("span", { className: "sf-bar" });
        eqWrap.appendChild(bar);
        eqBars.push(bar);
      }
    }

    if (isDetachedWindow && btnDetach) {
      btnDetach.style.display = "none";
    }

    function setRingProgress(frac) {
      if (!progressRing) return;
      const clamped = Math.max(0, Math.min(1, frac));
      progressRing.style.strokeDashoffset = (RING_CIRCUMFERENCE * (1 - clamped)).toFixed(2);
    }

    function setSourceMode(mode) {
      if (listening || recognizing) return;
      sourceMode = mode === "mic" ? "mic" : "tab";
      if (btnSourceTab) btnSourceTab.classList.toggle("active", sourceMode === "tab");
      if (btnSourceMic) btnSourceMic.classList.toggle("active", sourceMode === "mic");
      setStatus(
        sourceMode === "tab"
          ? "Bấm để nghe âm thanh đang phát trên tab này"
          : "Bấm để nghe nhạc qua Micro của máy"
      );
    }

    function setStatus(text, tone) {
      if (!statusEl) return;
      statusEl.textContent = text;
      statusEl.className = `sf-status${tone === "err" ? " is-err" : tone === "ok" ? " is-ok" : ""}`;
    }

    function resetEqBars() {
      smoothLevels.fill(0.14);
      eqBars.forEach((b) => {
        b.style.transform = "scaleY(0.14)";
        b.style.opacity = "0.2";
      });
    }

    function cleanupAudio() {
      if (stopTimer) {
        clearTimeout(stopTimer);
        stopTimer = null;
      }
      if (countdownTimer) {
        clearInterval(countdownTimer);
        countdownTimer = null;
      }
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
      if (activeRecorder) {
        try {
          if (activeRecorder.state !== "inactive") activeRecorder.stop();
        } catch (_) {}
        activeRecorder = null;
      }
      if (activeStream) {
        try {
          activeStream.getTracks().forEach((t) => t.stop());
        } catch (_) {}
        activeStream = null;
      }
      if (activeAudioCtx) {
        try {
          activeAudioCtx.close();
        } catch (_) {}
        activeAudioCtx = null;
      }
      resetEqBars();
    }

    function setVisualState(state, labelText) {
      if (listenBtn) {
        listenBtn.classList.toggle("is-listening", state === "listening");
        listenBtn.classList.toggle("is-busy", state === "recognizing");
      }
      if (ringSvg) {
        ringSvg.classList.toggle("is-listening", state === "listening");
        ringSvg.classList.toggle("is-busy", state === "recognizing");
      }
      if (state === "idle") setRingProgress(0);
      if (listenLabel) listenLabel.textContent = labelText;
    }

    function renderResultCard(song) {
      if (!resultHost) return;
      while (resultHost.firstChild) resultHost.removeChild(resultHost.firstChild);
      if (!song) return;

      const coverBox = h("div", { className: "sf-cover-box" });
      if (song.coverUrl) {
        const img = h("img", { className: "sf-cover", src: song.coverUrl, alt: song.title });
        img.addEventListener("error", () => {
          img.remove();
          coverBox.appendChild(h("span", { className: "sf-cover-fallback", text: "♪" }));
        });
        coverBox.appendChild(img);
      } else {
        coverBox.appendChild(h("span", { className: "sf-cover-fallback", text: "♪" }));
      }

      const metaBits = [];
      if (song.album && song.album.toLowerCase() !== song.title.toLowerCase()) metaBits.push(song.album);
      if (song.releaseDate) metaBits.push(song.releaseDate.slice(0, 4));
      if (song.timecode) metaBits.push(song.timecode);

      const titleRowChildren = [h("div", { className: "sf-title", text: song.title })];
      if (song.songLink || song.appleMusicUrl) {
        const extBtn = h("button", {
          type: "button",
          className: "sf-ext-pill",
          text: "↗",
          title: "Mở link bài hát",
        });
        extBtn.addEventListener("click", () => openExternalUrl(song.songLink || song.appleMusicUrl));
        titleRowChildren.push(extBtn);
      }

      const info = h("div", { className: "sf-info" }, [
        h("div", { className: "sf-title-row" }, titleRowChildren),
        h("div", { className: "sf-artist", text: song.artist }),
        metaBits.length > 0
          ? h("div", { className: "sf-meta", text: metaBits.join(" • ") })
          : null,
      ]);

      const btnYt = h("button", { type: "button", className: "sf-act primary", text: "YouTube" });
      btnYt.addEventListener("click", () => openExternalUrl(song.youtubeUrl));

      const btnSp = h("button", { type: "button", className: "sf-act", text: "Spotify" });
      btnSp.addEventListener("click", () => openExternalUrl(song.spotifyUrl));

      const btnLyrics = h("button", {
        type: "button",
        className: "sf-act",
        text: "Lời MV",
        title: "Mở Studio Phụ đề [MV] trên tab YouTube và tìm lời đồng bộ cho bài này",
      });
      btnLyrics.addEventListener("click", () => {
        chrome.storage.local.set(
          {
            songFinderSearchLyrics: {
              query: `${song.title} ${song.artist}`.trim(),
              artist: song.artist,
              token: Date.now(),
            },
          },
          () => {
            btnLyrics.textContent = "Đã gửi";
            if (!isDetachedWindow) {
              setTimeout(() => window.close(), 280);
            } else {
              setTimeout(() => (btnLyrics.textContent = "Lời MV"), 1200);
            }
          }
        );
      });

      const btnCopy = h("button", { type: "button", className: "sf-act", text: "Copy" });
      btnCopy.addEventListener("click", () => {
        const full = `${song.artist} - ${song.title}`;
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(full).then(() => {
            btnCopy.textContent = "Đã chép";
            setTimeout(() => (btnCopy.textContent = "Copy"), 1200);
          });
        }
      });

      const card = h("div", { className: "sf-card" }, [
        h("div", { className: "sf-card-top" }, [coverBox, info]),
        h("div", { className: "sf-actions" }, [btnYt, btnSp, btnLyrics, btnCopy]),
      ]);
      resultHost.appendChild(card);
    }

    function renderHistory(items) {
      if (!historyList) return;
      const list = Array.isArray(items) ? items : [];
      if (historyCountEl) historyCountEl.textContent = list.length ? `(${list.length})` : "";
      if (historyClearBtn) historyClearBtn.style.display = list.length ? "inline-block" : "none";
      if (historyHead) historyHead.style.display = list.length ? "flex" : "none";

      while (historyList.firstChild) historyList.removeChild(historyList.firstChild);
      if (list.length === 0) return;

      list.forEach((song) => {
        const thumb = h("div", { className: "sf-hist-thumb" });
        if (song.coverUrl) {
          const im = h("img", { src: song.coverUrl, alt: "" });
          im.addEventListener("error", () => {
            im.remove();
            thumb.textContent = "♪";
          });
          thumb.appendChild(im);
        } else {
          thumb.textContent = "♪";
        }

        const row = h("button", { type: "button", className: "sf-hist-item" }, [
          thumb,
          h("div", { className: "sf-hist-text" }, [
            h("div", { className: "sf-hist-title", text: song.title }),
            h("div", {
              className: "sf-hist-sub",
              text: `${song.artist}${song.foundAt ? ` • ${formatRelativeTime(song.foundAt)}` : ""}`,
            }),
          ]),
        ]);
        row.addEventListener("click", () => {
          renderResultCard(song);
          setStatus(`${song.title} — ${song.artist}`, "ok");
        });
        historyList.appendChild(row);
      });
    }

    function openDetachedFinderWindow(srcMode) {
      const url = chrome.runtime.getURL(`popup.html?window=1&tab=finder&source=${srcMode || "mic"}`);
      if (chrome.windows && typeof chrome.windows.create === "function") {
        chrome.windows.create({ url, type: "popup", width: 344, height: 610 });
      } else {
        openExternalUrl(url);
      }
    }

    function captureViaStreamId() {
      return new Promise((resolve, reject) => {
        if (!chrome.tabCapture || typeof chrome.tabCapture.getMediaStreamId !== "function") {
          reject(new Error("Trình duyệt không hỗ trợ tabCapture.getMediaStreamId."));
          return;
        }
        chrome.tabCapture.getMediaStreamId({}, (streamId) => {
          if (chrome.runtime.lastError || !streamId) {
            reject(
              new Error(
                (chrome.runtime.lastError && chrome.runtime.lastError.message) ||
                  "Không lấy được luồng âm thanh của tab."
              )
            );
            return;
          }
          navigator.mediaDevices
            .getUserMedia({
              audio: {
                mandatory: {
                  chromeMediaSource: "tab",
                  chromeMediaSourceId: streamId,
                },
              },
              video: false,
            })
            .then(resolve, reject);
        });
      });
    }

    function captureActiveTabStream() {
      return new Promise((resolve, reject) => {
        if (isDetachedWindow) {
          reject(
            new Error(
              "Chế độ 'Âm thanh Tab' phải bấm từ icon NullAd ngay trên tab đang phát nhạc (cửa sổ rời dùng cho Micro ngoài)."
            )
          );
          return;
        }
        if (!chrome.tabCapture) {
          reject(new Error("Thiếu quyền tabCapture — hãy bấm Reload lại extension NullAd."));
          return;
        }
        if (typeof chrome.tabCapture.capture === "function") {
          chrome.tabCapture.capture({ audio: true, video: false }, (stream) => {
            if (!chrome.runtime.lastError && stream) {
              resolve(stream);
              return;
            }
            const firstErr =
              (chrome.runtime.lastError && chrome.runtime.lastError.message) ||
              "Không thu được âm thanh tab này.";
            if (typeof chrome.tabCapture.getMediaStreamId === "function" && !/chrome:\/\//i.test(firstErr)) {
              captureViaStreamId().then(resolve, () => reject(new Error(firstErr)));
            } else {
              reject(new Error(firstErr));
            }
          });
          return;
        }
        captureViaStreamId().then(resolve, reject);
      });
    }

    async function captureMicStream() {
      if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== "function") {
        throw new Error("Trình duyệt không hỗ trợ ghi âm từ Micro.");
      }
      return navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
        },
        video: false,
      });
    }

    function cancelListening(msg) {
      listening = false;
      recognizing = false;
      cleanupAudio();
      setVisualState("idle", "TÌM NHẠC");
      if (msg) setStatus(msg);
    }

    async function startListening() {
      if (listening) {
        cancelListening("Đã dừng lắng nghe.");
        return;
      }
      if (recognizing) return;

      setStatus(
        sourceMode === "tab"
          ? "Đang kết nối âm thanh tab hiện tại..."
          : "Đang mở Micro lắng nghe nhạc xung quanh..."
      );

      let stream;
      try {
        stream = sourceMode === "tab" ? await captureActiveTabStream() : await captureMicStream();
      } catch (err) {
        const msg = err && err.message ? err.message : String(err);
        if (sourceMode === "mic" && !isDetachedWindow) {
          setStatus("Cần mở cửa sổ riêng để Chrome hiện hộp thoại cấp quyền Micro.", "err");
          if (resultHost) {
            while (resultHost.firstChild) resultHost.removeChild(resultHost.firstChild);
            const grantBtn = h("button", {
              type: "button",
              className: "cta-btn",
              text: "Mở cửa sổ riêng để cấp quyền Micro",
            });
            grantBtn.addEventListener("click", () => openDetachedFinderWindow("mic"));
            resultHost.appendChild(grantBtn);
          }
          return;
        }
        setStatus(`Không thu được âm thanh: ${msg}`, "err");
        return;
      }

      listening = true;
      activeStream = stream;

      const startedAt = Date.now();
      const AC = window.AudioContext || window.webkitAudioContext;
      let maxObservedPeak = 0;
      let analyserSampled = false;
      let analyser = null;
      let freqData = null;
      let timeData = null;

      if (AC) {
        try {
          activeAudioCtx = new AC();
          if (activeAudioCtx.state === "suspended" && typeof activeAudioCtx.resume === "function") {
            await activeAudioCtx.resume().catch(() => {});
          }
          const srcNode = activeAudioCtx.createMediaStreamSource(stream);
          // CRITICAL: Re-route captured tab audio back to speakers so user keeps hearing the song!
          if (sourceMode === "tab") {
            srcNode.connect(activeAudioCtx.destination);
          }
          analyser = activeAudioCtx.createAnalyser();
          analyser.fftSize = 128;
          analyser.smoothingTimeConstant = 0.8;
          srcNode.connect(analyser);
          freqData = new Uint8Array(analyser.frequencyBinCount);
          timeData = new Uint8Array(analyser.fftSize);
        } catch (_) {
          analyser = null;
        }
      }

      const drawFrame = () => {
        if (!listening) return;
        const progress = Math.min(1, (Date.now() - startedAt) / RECORD_DURATION_MS);
        setRingProgress(progress);

        if (analyser && freqData && timeData) {
          analyser.getByteFrequencyData(freqData);
          analyser.getByteTimeDomainData(timeData);
          if (activeAudioCtx && activeAudioCtx.state === "running") {
            analyserSampled = true;
            for (let i = 0; i < timeData.length; i++) {
              const amp = Math.abs((timeData[i] - 128) / 128);
              if (amp > maxObservedPeak) maxObservedPeak = amp;
            }
          }
          const step = Math.max(1, Math.floor(freqData.length / eqBars.length));
          for (let i = 0; i < eqBars.length; i++) {
            const v = freqData[Math.min(freqData.length - 1, i * step + 1)] || 0;
            const target = Math.max(0.14, v / 255);
            smoothLevels[i] += (target - smoothLevels[i]) * 0.36;
            const lvl = smoothLevels[i];
            eqBars[i].style.transform = `scaleY(${lvl.toFixed(3)})`;
            eqBars[i].style.opacity = (0.22 + lvl * 0.78).toFixed(2);
          }
        }
        rafId = requestAnimationFrame(drawFrame);
      };
      rafId = requestAnimationFrame(drawFrame);

      const mimeType = pickRecorderMime();
      const chunks = [];
      let recorder;
      try {
        recorder = mimeType
          ? new MediaRecorder(stream, { mimeType, audioBitsPerSecond: 128000 })
          : new MediaRecorder(stream);
      } catch (err) {
        cancelListening(`Lỗi MediaRecorder: ${err.message}`);
        return;
      }

      activeRecorder = recorder;
      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) chunks.push(ev.data);
      };

      setVisualState("listening", "ĐANG NGHE");
      setStatus(`Đang lắng nghe giai điệu... ${Math.ceil(RECORD_DURATION_MS / 1000)}s`);

      countdownTimer = setInterval(() => {
        const remain = Math.max(0, Math.ceil((RECORD_DURATION_MS - (Date.now() - startedAt)) / 1000));
        setStatus(`Đang lắng nghe... ${remain}s (bấm lại để dừng)`);
      }, 250);

      recorder.onstop = async () => {
        const wasCancelled = !listening;
        listening = false;
        activeRecorder = null;
        cleanupAudio();
        if (wasCancelled) return;

        if (chunks.length === 0) {
          setVisualState("idle", "TÌM NHẠC");
          setStatus("Không thu được dữ liệu âm thanh.", "err");
          return;
        }
        if (analyserSampled && maxObservedPeak < SILENCE_PEAK_THRESHOLD) {
          setVisualState("idle", "TÌM NHẠC");
          setStatus(
            sourceMode === "tab"
              ? "Tab đang im lặng — hãy bật phát nhạc và đừng tắt tiếng tab rồi bấm lại."
              : "Micro không nghe thấy nhạc — đưa gần loa hoặc tăng âm lượng lên chút.",
            "err"
          );
          return;
        }

        recognizing = true;
        setVisualState("recognizing", "ĐANG TÌM");
        setStatus("Đang mã hóa âm thanh & đối chiếu kho nhạc...");

        let uploadBlob = new Blob(chunks, { type: mimeType || "audio/webm" });
        let uploadMime = uploadBlob.type || "audio/webm";
        let uploadName = uploadMime.includes("mp4") ? "clip.m4a" : "clip.webm";

        // Convert to clean 22.05kHz mono 16-bit PCM WAV (universally accepted by AudD & ACRCloud)
        try {
          if (AC) {
            const decodeCtx = new AC();
            try {
              const arrBuf = await uploadBlob.arrayBuffer();
              const decoded = await decodeCtx.decodeAudioData(arrBuf.slice(0));
              const wavPack = encodeWavMono22k(decoded);
              if (wavPack && wavPack.peak < SILENCE_PEAK_THRESHOLD) {
                recognizing = false;
                setVisualState("idle", "TÌM NHẠC");
                setStatus("Đoạn thu bị im lặng — kiểm tra âm lượng video/nhạc rồi thử lại.", "err");
                return;
              }
              if (wavPack && wavPack.blob) {
                uploadBlob = wavPack.blob;
                uploadMime = "audio/wav";
                uploadName = "clip.wav";
              }
            } finally {
              try {
                decodeCtx.close();
              } catch (_) {}
            }
          }
        } catch (_) {
          // Fallback silently to original WebM blob if decodeAudioData is unsupported
        }

        try {
          const audioBase64 = await blobToBase64(uploadBlob);
          chrome.runtime.sendMessage(
            {
              type: "NULLAD_RECOGNIZE_SONG",
              audioBase64,
              mimeType: uploadMime,
              fileName: uploadName,
            },
            (res) => {
              void chrome.runtime.lastError;
              recognizing = false;
              setVisualState("idle", "TÌM NHẠC");
              if (!res || !res.ok) {
                setStatus((res && res.error) || "Không kết nối được dịch vụ nhận diện nhạc.", "err");
                if (res && res.quotaExceeded && settingsBody) {
                  settingsBody.style.display = "block";
                  if (settingsToggle) settingsToggle.classList.add("active");
                }
                return;
              }
              if (!res.found || !res.song) {
                setStatus(
                  "Không nhận diện được bài này (thử lại ở đoạn điệp khúc/nhạc rõ, ít tiếng nói).",
                  "err"
                );
                return;
              }
              renderResultCard(res.song);
              if (Array.isArray(res.history)) renderHistory(res.history);
              setStatus(`Đã tìm thấy: ${res.song.title} — ${res.song.artist}`, "ok");
            }
          );
        } catch (err) {
          recognizing = false;
          setVisualState("idle", "TÌM NHẠC");
          setStatus(`Lỗi gửi âm thanh: ${err.message}`, "err");
        }
      };

      try {
        recorder.start(500);
      } catch (err) {
        cancelListening(`Không bắt đầu ghi âm được: ${err.message}`);
        return;
      }

      stopTimer = setTimeout(() => {
        try {
          if (recorder.state !== "inactive") recorder.stop();
        } catch (_) {}
      }, RECORD_DURATION_MS);
    }

    function syncProviderFields(provider) {
      const isAcr = provider === "acrcloud";
      if (auddFields) auddFields.style.display = isAcr ? "none" : "block";
      if (acrFields) acrFields.style.display = isAcr ? "block" : "none";
    }

    if (btnSourceTab) btnSourceTab.addEventListener("click", () => setSourceMode("tab"));
    if (btnSourceMic) btnSourceMic.addEventListener("click", () => setSourceMode("mic"));
    if (btnDetach) btnDetach.addEventListener("click", () => openDetachedFinderWindow("mic"));
    if (listenBtn) listenBtn.addEventListener("click", () => startListening());

    if (historyClearBtn) {
      historyClearBtn.addEventListener("click", () => {
        chrome.storage.local.set({ songFinderHistory: [] }, () => {
          renderHistory([]);
          renderResultCard(null);
          setStatus("Đã xóa lịch sử nhận diện nhạc.");
        });
      });
    }

    if (settingsToggle && settingsBody) {
      settingsToggle.addEventListener("click", () => {
        const opening = settingsBody.style.display === "none";
        settingsBody.style.display = opening ? "block" : "none";
        settingsToggle.classList.toggle("active", opening);
      });
    }

    if (providerSelect) {
      providerSelect.addEventListener("change", () => {
        syncProviderFields(providerSelect.value);
        chrome.storage.local.set({ songFinderProvider: providerSelect.value });
      });
    }

    if (saveCfgBtn) {
      saveCfgBtn.addEventListener("click", () => {
        const provider = providerSelect ? providerSelect.value : "audd";
        const payload = { songFinderProvider: provider };
        if (auddTokenInput && auddTokenInput.value.trim()) {
          payload.auddApiToken = auddTokenInput.value.trim();
        }
        if (acrHostInput) payload.acrHost = acrHostInput.value.trim();
        if (acrKeyInput) payload.acrAccessKey = acrKeyInput.value.trim();
        if (acrSecretInput && acrSecretInput.value.trim()) {
          payload.acrAccessSecret = acrSecretInput.value.trim();
        }
        chrome.storage.local.set(payload, () => {
          if (auddTokenInput && payload.auddApiToken) {
            auddTokenInput.value = "";
            auddTokenInput.placeholder = "Đã lưu AudD Token cục bộ";
          }
          if (acrSecretInput && payload.acrAccessSecret) {
            acrSecretInput.value = "";
            acrSecretInput.placeholder = "Đã lưu Access Secret cục bộ";
          }
          if (cfgStatusEl) cfgStatusEl.textContent = "Đã lưu cài đặt nguồn nhận diện.";
        });
      });
    }

    if (clearCfgBtn) {
      clearCfgBtn.addEventListener("click", () => {
        chrome.storage.local.set(
          {
            songFinderProvider: "audd",
            auddApiToken: "",
            acrHost: "",
            acrAccessKey: "",
            acrAccessSecret: "",
          },
          () => {
            if (providerSelect) providerSelect.value = "audd";
            syncProviderFields("audd");
            if (auddTokenInput) {
              auddTokenInput.value = "";
              auddTokenInput.placeholder = "Để trống = dùng AudD miễn phí";
            }
            if (acrHostInput) acrHostInput.value = "";
            if (acrKeyInput) acrKeyInput.value = "";
            if (acrSecretInput) {
              acrSecretInput.value = "";
              acrSecretInput.placeholder = "ACRCloud Access Secret";
            }
            if (cfgStatusEl) cfgStatusEl.textContent = "Đã đặt lại về AudD miễn phí mặc định.";
          }
        );
      });
    }

    window.addEventListener("unload", cleanupAudio);

    // Load saved settings & history
    chrome.storage.local.get(
      {
        songFinderHistory: [],
        songFinderProvider: "audd",
        auddApiToken: "",
        acrHost: "",
        acrAccessKey: "",
        acrAccessSecret: "",
      },
      (res) => {
        renderHistory(res.songFinderHistory);
        if (Array.isArray(res.songFinderHistory) && res.songFinderHistory.length > 0) {
          renderResultCard(res.songFinderHistory[0]);
        }
        if (providerSelect) {
          providerSelect.value = res.songFinderProvider || "audd";
          syncProviderFields(providerSelect.value);
        }
        if (auddTokenInput && res.auddApiToken) {
          auddTokenInput.placeholder = "Đã lưu AudD Token cục bộ";
        }
        if (acrHostInput && res.acrHost) acrHostInput.value = res.acrHost;
        if (acrKeyInput && res.acrAccessKey) acrKeyInput.value = res.acrAccessKey;
        if (acrSecretInput && res.acrAccessSecret) {
          acrSecretInput.placeholder = "Đã lưu Access Secret cục bộ";
        }
      }
    );

    setSourceMode(sourceMode);
    resetEqBars();

    // Expose trigger so Tab 1 quick CTA button can jump straight into Tab 2 and listen immediately
    window.__nulladStartSongFinder = (preferredMode) => {
      if (preferredMode && !isDetachedWindow) setSourceMode(preferredMode);
      if (!listening && !recognizing) startListening();
    };
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initSongFinder);
  } else {
    initSongFinder();
  }
})();
