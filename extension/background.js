// extension/background.js (Chrome / Edge MV3 Service Worker — OTA + Smart LRCLIB + Gemini Full-Video LRC + Live AI)
const OTA_BASE = "https://raw.githubusercontent.com/tobidt912/nulladd/main/ota";
const SYNC_INTERVAL_MS = 6 * 60 * 60 * 1000;

const WHISPER_HALLUCINATION_RE =
  /^(thank you( for watching)?\.?|thanks for watching\.?|subtitles by.*|amara\.org.*|hãy subscribe.*|đăng ký kênh.*|cảm ơn (các bạn )?đã (theo dõi|xem).*|mbc news.*|\.{2,}|\s*)$/i;

function storageGet(defaults) {
  return new Promise((resolve) => {
    chrome.storage.local.get(defaults, (res) => resolve(res || defaults));
  });
}

function storageSet(obj) {
  return new Promise((resolve) => {
    chrome.storage.local.set(obj, () => resolve());
  });
}

async function applyDynamicRules(rulesArray) {
  if (!chrome.declarativeNetRequest || !Array.isArray(rulesArray)) return 0;
  try {
    const existing = await chrome.declarativeNetRequest.getDynamicRules();
    const removeIds = existing.map((r) => r.id);
    const validRules = rulesArray.filter(
      (r) =>
        r &&
        typeof r.id === "number" &&
        r.id >= 1000 &&
        r.action &&
        r.condition &&
        typeof r.condition.urlFilter === "string"
    );
    await chrome.declarativeNetRequest.updateDynamicRules({
      removeRuleIds: removeIds,
      addRules: validRules,
    });
    return validRules.length;
  } catch (_) {
    return 0;
  }
}

async function syncOTA(force = false) {
  const state = await storageGet({
    otaLastSync: 0,
    otaVersion: "builtin",
    otaRuleCount: 0,
  });

  const now = Date.now();
  if (!force && now - (state.otaLastSync || 0) < SYNC_INTERVAL_MS) {
    return { ok: true, skipped: true, version: state.otaVersion, rules: state.otaRuleCount };
  }

  const stamp = Math.floor(now / 60000);
  try {
    const [cfgResp, rulesResp] = await Promise.all([
      fetch(`${OTA_BASE}/config.json?t=${stamp}`, { cache: "no-store" }),
      fetch(`${OTA_BASE}/rules.json?t=${stamp}`, { cache: "no-store" }),
    ]);

    let nextVersion = state.otaVersion;
    let nextRuleCount = state.otaRuleCount;
    const toSave = { otaLastSync: now };

    if (cfgResp.ok) {
      const cfg = await cfgResp.json();
      if (cfg && typeof cfg === "object") {
        toSave.otaConfig = cfg;
        if (cfg.version) nextVersion = String(cfg.version);
      }
    }

    if (rulesResp.ok) {
      const rJson = await rulesResp.json();
      if (rJson && Array.isArray(rJson.rules)) {
        nextRuleCount = await applyDynamicRules(rJson.rules);
        toSave.otaRuleCount = nextRuleCount;
        if (rJson.version && nextVersion === "builtin") {
          nextVersion = String(rJson.version);
        }
      }
    }

    toSave.otaVersion = nextVersion;
    await storageSet(toSave);
    return { ok: true, skipped: false, version: nextVersion, rules: nextRuleCount };
  } catch (err) {
    return { ok: false, error: String(err), version: state.otaVersion, rules: state.otaRuleCount };
  }
}

async function fetchLrclibQuery(q) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 9000);
  try {
    const resp = await fetch(`https://lrclib.net/api/search?q=${encodeURIComponent(q)}`, {
      signal: controller.signal,
      headers: { "Lrclib-Client": "NullAd/1.5 (by Tran Thanh Dat)" },
    });
    if (!resp.ok) return { ok: false, status: resp.status, items: [] };
    const items = await resp.json();
    return { ok: true, status: 200, items: Array.isArray(items) ? items : [] };
  } finally {
    clearTimeout(timer);
  }
}

function scoreLyricCandidate(it, artistHint, targetDuration) {
  let score = 0;
  if (it.syncedLyrics) score += 100;
  const dur = Number(it.duration) || 0;
  if (targetDuration > 15 && dur > 15) {
    const diff = Math.abs(dur - targetDuration);
    if (diff <= 6) score += 55;
    else if (diff <= 15) score += 35;
    else if (diff <= 35) score += 10;
    else if (diff > 75) score -= 45;
  }
  const aHint = (artistHint || "").toLowerCase().trim();
  const aName = (it.artistName || "").toLowerCase();
  if (aHint && aName && (aName.includes(aHint) || aHint.includes(aName))) {
    score += 40;
  }
  return score;
}

async function searchLrclibLyrics(query, artistHint, targetDuration) {
  const q = String(query || "").trim();
  if (!q) return { ok: false, error: "Chưa có tên bài hát để tìm." };

  try {
    const first = await fetchLrclibQuery(q);
    if (!first.ok) {
      return { ok: false, error: `LRCLIB HTTP ${first.status}` };
    }
    let items = first.items;

    // Fallback: if query had channel/artist appended and returned 0 results, retry without artist
    const aClean = String(artistHint || "").trim();
    if (items.length === 0 && aClean && q.toLowerCase().endsWith(aClean.toLowerCase())) {
      const stripped = q.slice(0, q.length - aClean.length).trim();
      if (stripped.length >= 2) {
        const second = await fetchLrclibQuery(stripped);
        if (second.ok) items = second.items;
      }
    }

    if (items.length === 0) {
      return { ok: true, results: [] };
    }

    const durNum = Number(targetDuration) || 0;
    const mapped = items
      .filter((it) => it && (it.syncedLyrics || it.plainLyrics))
      .map((it) => ({
        item: it,
        score: scoreLyricCandidate(it, aClean, durNum),
      }))
      .sort((a, b) => b.score - a.score)
      .slice(0, 8)
      .map(({ item: it, score }) => ({
        id: it.id,
        trackName: it.trackName || "",
        artistName: it.artistName || "",
        albumName: it.albumName || "",
        duration: Number(it.duration) || 0,
        syncedLyrics: it.syncedLyrics || "",
        plainLyrics: it.plainLyrics || "",
        durationMatch:
          durNum > 15 && it.duration > 15 ? Math.abs(Number(it.duration) - durNum) <= 15 : false,
        score,
      }));

    return { ok: true, results: mapped };
  } catch (err) {
    return { ok: false, error: String(err) };
  }
}

function base64ToUint8Array(b64) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

async function generateFullYouTubeLrcWithGemini(msg) {
  const saved = await storageGet({ geminiApiKey: "" });
  const apiKey = String(saved.geminiApiKey || "").trim();
  if (!apiKey) {
    return {
      ok: false,
      error: "Chưa nhập Google Gemini API Key (lấy miễn phí tại aistudio.google.com/apikey).",
    };
  }

  const videoUrl = String(msg.videoUrl || "").trim();
  if (!videoUrl || !videoUrl.includes("youtube.com/watch")) {
    return { ok: false, error: "Chỉ hỗ trợ URL video YouTube dạng youtube.com/watch?v=..." };
  }

  const lang = String(msg.language || "auto").trim();
  const langRule =
    lang === "vi"
      ? "The audio is primarily Vietnamese (including Vietnamese rap/slang or mixed Vietnamese-English). Transcribe accurately in Vietnamese with proper Vietnamese diacritics."
      : lang === "en"
        ? "Transcribe accurately in English."
        : lang === "ja"
          ? "Transcribe accurately in Japanese."
          : lang === "ko"
            ? "Transcribe accurately in Korean."
            : lang === "zh"
              ? "Transcribe accurately in Chinese."
              : "Transcribe accurately in the exact original language(s) spoken or sung.";

  const prompt =
    `Listen carefully to the entire audio of this YouTube video from start to finish and generate accurate time-synced LRC subtitles/lyrics.\n` +
    `${langRule}\n` +
    `STRICT OUTPUT RULES:\n` +
    `- Output ONLY valid LRC lines in the format: [mm:ss.xx] line text\n` +
    `- Match each timestamp [mm:ss.xx] closely to when that lyric/sentence starts in the video.\n` +
    `- Keep each line concise (4 to 14 words, natural music-video lyric phrasing).\n` +
    `- Skip purely instrumental sections.\n` +
    `- Do NOT output markdown code fences, intro text, notes, or explanations — ONLY [mm:ss.xx] lines.`;

  const models = ["gemini-2.5-flash", "gemini-2.0-flash"];
  let lastErr = "Gemini API lỗi";
  let lastStatus = 0;

  for (const model of models) {
    try {
      const genConfig = {
        temperature: 0.1,
        maxOutputTokens: 8192,
      };
      if (model.startsWith("gemini-2.5")) {
        genConfig.thinkingConfig = { thinkingBudget: 0 };
      }

      const body = JSON.stringify({
        contents: [
          {
            parts: [
              { file_data: { file_uri: videoUrl } },
              { text: prompt },
            ],
          },
        ],
        generationConfig: genConfig,
      });

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 90000);
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;
      const resp = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body,
        signal: controller.signal,
      });
      clearTimeout(timer);
      lastStatus = resp.status;

      if (!resp.ok) {
        let detail = `HTTP ${resp.status}`;
        try {
          const errJson = await resp.json();
          if (errJson && errJson.error && errJson.error.message) {
            detail = errJson.error.message;
          }
        } catch (_) {}
        lastErr = detail;
        if (resp.status === 404 || resp.status === 429 || resp.status === 503) continue;
        return { ok: false, status: resp.status, error: detail };
      }

      const data = await resp.json();
      const raw = (
        data &&
        data.candidates &&
        data.candidates[0] &&
        data.candidates[0].content &&
        Array.isArray(data.candidates[0].content.parts)
          ? data.candidates[0].content.parts.map((p) => p.text || "").join("\n")
          : ""
      )
        .replace(/```[a-z]*\n?/gi, "")
        .replace(/```/g, "")
        .trim();

      if (!raw) {
        lastErr = "Gemini trả về nội dung rỗng (video có thể bị giới hạn vùng/riêng tư).";
        continue;
      }
      return { ok: true, lrc: raw, model };
    } catch (err) {
      lastErr = String(err);
    }
  }

  return { ok: false, status: lastStatus, error: lastErr };
}

async function transcribeWithGemini(msg, apiKey) {
  const audioBase64 = msg.audioBase64;
  const mime = (msg.mimeType || "audio/webm").split(";")[0].trim();
  const lang = String(msg.language || "auto").trim();
  const langHint =
    lang === "vi"
      ? "The speaker/singer is likely speaking or rapping in Vietnamese (or Vietnamese mixed with English)."
      : lang === "en"
        ? "The speaker/singer is using English."
        : lang === "ja"
          ? "The speaker/singer is using Japanese."
          : lang === "ko"
            ? "The speaker/singer is using Korean."
            : lang === "zh"
              ? "The speaker/singer is using Chinese."
              : "Keep the exact original language spoken/sung.";

  const prompt =
    `Transcribe ONLY the exact spoken words or sung lyrics in this short audio clip verbatim. ${langHint} ` +
    `If there is only instrumental music, beat, noise, or silence with no clear voice, output exactly: [SILENCE]. ` +
    `Output plain text only, no timestamps, no labels, no quotes, no explanation.`;

  const models = ["gemini-2.5-flash", "gemini-2.0-flash"];
  let lastErr = "Gemini API lỗi";
  let lastStatus = 0;

  for (const model of models) {
    try {
      const genConfig = {
        temperature: 0.0,
        maxOutputTokens: 256,
      };
      if (model.startsWith("gemini-2.5")) {
        genConfig.thinkingConfig = { thinkingBudget: 0 };
      }

      const body = JSON.stringify({
        contents: [
          {
            parts: [
              { text: prompt },
              { inline_data: { mime_type: mime, data: audioBase64 } },
            ],
          },
        ],
        generationConfig: genConfig,
      });

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 14000);
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;
      const resp = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body,
        signal: controller.signal,
      });
      clearTimeout(timer);
      lastStatus = resp.status;

      if (!resp.ok) {
        let detail = `HTTP ${resp.status}`;
        try {
          const errJson = await resp.json();
          if (errJson && errJson.error && errJson.error.message) {
            detail = errJson.error.message;
          }
        } catch (_) {}
        lastErr = detail;
        if (resp.status === 404 || resp.status === 429 || resp.status === 503) continue;
        return { ok: false, status: resp.status, error: detail };
      }

      const data = await resp.json();
      const raw = (
        data &&
        data.candidates &&
        data.candidates[0] &&
        data.candidates[0].content &&
        Array.isArray(data.candidates[0].content.parts)
          ? data.candidates[0].content.parts.map((p) => p.text || "").join(" ")
          : ""
      )
        .replace(/\s+/g, " ")
        .trim();

      if (!raw || /\[SILENCE\]/i.test(raw) || WHISPER_HALLUCINATION_RE.test(raw)) {
        return { ok: true, text: "", language: lang === "auto" ? "Gemini" : lang };
      }
      return { ok: true, text: raw, language: lang === "auto" ? "Gemini" : lang };
    } catch (err) {
      lastErr = String(err);
    }
  }

  return { ok: false, status: lastStatus, error: lastErr };
}

async function transcribeAudio(msg) {
  const saved = await storageGet({
    aiProvider: "gemini",
    geminiApiKey: "",
    groqApiKey: "",
  });
  const provider = msg.provider || saved.aiProvider || "gemini";
  if (!msg.audioBase64 || typeof msg.audioBase64 !== "string") {
    return { ok: false, error: "Không có dữ liệu âm thanh." };
  }

  if (provider === "gemini") {
    const key = String(saved.geminiApiKey || "").trim();
    if (!key) {
      return { ok: false, error: "Chưa nhập Google Gemini API Key (lấy miễn phí 1 click tại aistudio.google.com/apikey)." };
    }
    return transcribeWithGemini(msg, key);
  }

  return transcribeWithGroq(msg);
}

async function transcribeWithGroq(msg) {
  const saved = await storageGet({ groqApiKey: "" });
  const apiKey = String(saved.groqApiKey || "").trim();
  if (!apiKey) {
    return { ok: false, error: "Chưa nhập Groq API Key miễn phí (lấy tại console.groq.com/keys)." };
  }

  const audioBase64 = msg.audioBase64;
  if (!audioBase64 || typeof audioBase64 !== "string") {
    return { ok: false, error: "Không có dữ liệu âm thanh." };
  }

  try {
    const bytes = base64ToUint8Array(audioBase64);
    const mime = msg.mimeType || "audio/webm";
    const ext = mime.includes("mp4") ? "m4a" : "webm";
    const blob = new Blob([bytes], { type: mime });

    const form = new FormData();
    form.append("file", blob, `chunk.${ext}`);
    form.append("model", "whisper-large-v3-turbo");
    form.append("response_format", "verbose_json");
    form.append("temperature", "0");

    const lang = String(msg.language || "auto").trim();
    if (lang && lang !== "auto") {
      form.append("language", lang);
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 14000);
    const resp = await fetch("https://api.groq.com/openai/v1/audio/transcriptions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
      },
      body: form,
      signal: controller.signal,
    });
    clearTimeout(timer);

    if (!resp.ok) {
      let detail = `HTTP ${resp.status}`;
      try {
        const errJson = await resp.json();
        if (errJson && errJson.error && errJson.error.message) {
          detail = errJson.error.message;
        }
      } catch (_) {}
      return { ok: false, status: resp.status, error: detail };
    }

    const data = await resp.json();
    let text = "";

    if (Array.isArray(data.segments) && data.segments.length > 0) {
      const cleanParts = [];
      for (const seg of data.segments) {
        const noSpeech = Number(seg.no_speech_prob);
        const avgLog = Number(seg.avg_logprob);
        if (Number.isFinite(noSpeech) && noSpeech > 0.72) continue;
        if (Number.isFinite(avgLog) && avgLog < -1.25) continue;
        const t = String(seg.text || "").trim();
        if (t && !WHISPER_HALLUCINATION_RE.test(t)) {
          cleanParts.push(t);
        }
      }
      text = cleanParts.join(" ").replace(/\s+/g, " ").trim();
    } else {
      const t = String(data.text || "").trim();
      if (t && !WHISPER_HALLUCINATION_RE.test(t)) {
        text = t;
      }
    }

    return { ok: true, text, language: data.language || "" };
  } catch (err) {
    return { ok: false, error: String(err) };
  }
}

chrome.runtime.onInstalled.addListener(() => {
  syncOTA(true);
});

chrome.runtime.onStartup.addListener(() => {
  syncOTA(false);
});

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg || !msg.type) return false;
  if (msg.type === "NULLAD_MAYBE_SYNC_OTA") {
    syncOTA(false).then((res) => sendResponse(res));
    return true;
  }
  if (msg.type === "NULLAD_FORCE_SYNC_OTA") {
    syncOTA(true).then((res) => sendResponse(res));
    return true;
  }
  if (msg.type === "NULLAD_SEARCH_LYRICS") {
    searchLrclibLyrics(msg.query, msg.artist, msg.duration).then((res) => sendResponse(res));
    return true;
  }
  if (msg.type === "NULLAD_GROQ_TRANSCRIBE" || msg.type === "NULLAD_AI_TRANSCRIBE") {
    transcribeAudio(msg).then((res) => sendResponse(res));
    return true;
  }
  if (msg.type === "NULLAD_GEMINI_FULL_LRC") {
    generateFullYouTubeLrcWithGemini(msg).then((res) => sendResponse(res));
    return true;
  }
  return false;
});
