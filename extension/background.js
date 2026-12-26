// extension/background.js (Chrome / Edge MV3 Service Worker — OTA + Smart LRCLIB + Song Finder)
const OTA_BASE = "https://raw.githubusercontent.com/tobidt912/nulladd/main/ota";
const SYNC_INTERVAL_MS = 6 * 60 * 60 * 1000;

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

const YT_INITIATOR_DOMAINS = [
  "youtube.com",
  "www.youtube.com",
  "m.youtube.com",
  "music.youtube.com",
  "youtu.be",
  "youtube-nocookie.com",
];

function sanitizeOtaRules(rulesArray) {
  const input = Array.isArray(rulesArray) ? rulesArray : [];
  const out = [];

  const mustExcludeOnYt = (urlFilter) => {
    const u = String(urlFilter || "").toLowerCase();
    // Never hard-block these on YouTube via DNR: ERR_BLOCKED_BY_CLIENT is detectable by anti-adblock.
    // Player payloads and visible ad slots are handled by the page runtime.
    return (
      u.includes("doubleclick.net") ||
      u.includes("googlesyndication.com") ||
      u.includes("googleadservices.com") ||
      u.includes("imasdk.googleapis.com") ||
      u.includes("2mdn.net") ||
      u.includes("google-analytics.com") ||
      u.includes("analytics.google.com") ||
      u.includes("googletagservices.com") ||
      u.includes("googletagmanager.com") ||
      u.includes("fundingchoicesmessages.google.com") ||
      u.includes("adservice.google.") ||
      u.includes("ads.youtube.com") ||
      u.includes("youtube.com/pagead") ||
      u.includes("youtube.com/ptracking") ||
      u.includes("youtube.com/api/stats/ads") ||
      u.includes("youtube.com/get_midroll_info") ||
      u.includes("youtube.com/get_ad_break") ||
      u.includes("youtube.com/pcs/activeview") ||
      u.includes("/pagead/") ||
      u.includes("/ptracking") ||
      u.includes("/api/stats/ads") ||
      u.includes("/get_midroll_info") ||
      u.includes("/get_ad_break")
    );
  };

  for (const r of input) {
    if (!r || typeof r !== "object") continue;
    const copy = JSON.parse(JSON.stringify(r));
    if (!copy.condition || typeof copy.condition !== "object") copy.condition = {};
    // fetch() is classified as xmlhttprequest by DNR. Repair cached/older OTA payloads too.
    if (Array.isArray(copy.condition.resourceTypes)) {
      copy.condition.resourceTypes = [...new Set(
        copy.condition.resourceTypes.map((type) => type === "fetch" ? "xmlhttprequest" : type)
      )];
    }

    if (copy.action && copy.action.type === "block" && mustExcludeOnYt(copy.condition.urlFilter)) {
      const ex = Array.isArray(copy.condition.excludedInitiatorDomains)
        ? copy.condition.excludedInitiatorDomains.slice()
        : [];
      for (const d of YT_INITIATOR_DOMAINS) {
        if (!ex.includes(d)) ex.push(d);
      }
      copy.condition.excludedInitiatorDomains = ex;
    }
    out.push(copy);
  }

  // Ensure bait endpoints are explicitly allowed (prevents detectable ERR_BLOCKED_BY_CLIENT).
  const hasAllow = (needle) =>
    out.some(
      (r) =>
        r &&
        r.action &&
        r.action.type === "allow" &&
        String(r.condition && r.condition.urlFilter || "").includes(needle)
    );

  if (!hasAllow("static.doubleclick.net/instream/ad_status.js")) {
    out.push({
      id: 1101,
      priority: 2,
      action: { type: "allow" },
      condition: {
        urlFilter: "||static.doubleclick.net/instream/ad_status.js",
        resourceTypes: ["script", "xmlhttprequest", "other"],
        initiatorDomains: YT_INITIATOR_DOMAINS,
      },
    });
  }
  if (!hasAllow("googleadservices.com/pagead/id")) {
    out.push({
      id: 1102,
      priority: 2,
      action: { type: "allow" },
      condition: {
        urlFilter: "||googleadservices.com/pagead/id",
        resourceTypes: ["script", "xmlhttprequest", "image", "other"],
        initiatorDomains: YT_INITIATOR_DOMAINS,
      },
    });
  }

  return out;
}

let ruleUpdateQueue = Promise.resolve();
function applyDynamicRules(rulesArray) {
  const update = ruleUpdateQueue.catch(() => {}).then(async () => {
    if (!chrome.declarativeNetRequest || !Array.isArray(rulesArray)) {
      throw new Error("DNR API hoặc dữ liệu luật không hợp lệ.");
    }
    const sanitized = sanitizeOtaRules(rulesArray);
    const existing = await chrome.declarativeNetRequest.getDynamicRules();
    const { enabled } = await storageGet({ enabled: true });
    const validRules = enabled === false ? [] : sanitized.filter(
      (r) => r && Number.isInteger(r.id) && r.id >= 1000 && r.action && r.condition &&
        typeof r.condition.urlFilter === "string"
    );
    await chrome.declarativeNetRequest.updateDynamicRules({
      removeRuleIds: existing.map(r => r.id), addRules: validRules,
    });
    return validRules.length;
  });
  ruleUpdateQueue = update;
  return update;
}

async function reconcileRuleState() {
  const state = await storageGet({ enabled: true, otaRules: [] });
  await chrome.declarativeNetRequest.updateEnabledRulesets(state.enabled === false
    ? { disableRulesetIds: ["nullad_core_rules"] }
    : { enableRulesetIds: ["nullad_core_rules"] });
  const count = await applyDynamicRules(state.otaRules);
  await storageSet({ otaRuleCount: count });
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
    if (!cfgResp.ok || !rulesResp.ok) {
      throw new Error(`OTA HTTP config=${cfgResp.status}, rules=${rulesResp.status}`);
    }
    const [cfg, rJson] = await Promise.all([cfgResp.json(), rulesResp.json()]);
    if (!cfg || typeof cfg !== "object" || Array.isArray(cfg) || !rJson || !Array.isArray(rJson.rules)) {
      throw new Error("Dữ liệu OTA không hợp lệ.");
    }

    const nextRuleCount = await applyDynamicRules(rJson.rules);
    const nextVersion = String(cfg.version || rJson.version || state.otaVersion);
    await storageSet({
      otaLastSync: now, otaConfig: cfg, otaRules: rJson.rules, otaRuleCount: nextRuleCount, otaVersion: nextVersion,
    });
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
      headers: { "Lrclib-Client": "NullAd/1.7 (by Tran Thanh Dat)" },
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

// --- Song Recognition Engine (AudD Free/Token + ACRCloud Official HMAC-SHA1 + iTunes Art Enrichment) ---
function base64ToUint8Array(b64) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

function uint8ArrayToBase64(bytes) {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin);
}

function formatMsToTimecode(ms) {
  const n = Number(ms);
  if (!Number.isFinite(n) || n <= 0) return "";
  const totalSec = Math.floor(n / 1000);
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

async function fetchItunesMeta(artist, title) {
  const term = `${artist || ""} ${title || ""}`.trim();
  if (!term) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const resp = await fetch(
      `https://itunes.apple.com/search?term=${encodeURIComponent(term)}&media=music&limit=1`,
      { signal: controller.signal }
    );
    if (!resp.ok) return null;
    const data = await resp.json();
    const item = data && Array.isArray(data.results) ? data.results[0] : null;
    if (!item) return null;
    const art = item.artworkUrl100 ? String(item.artworkUrl100).replace("100x100bb", "300x300bb") : "";
    return {
      coverUrl: art,
      appleMusicUrl: item.trackViewUrl || "",
    };
  } catch (_) {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function saveSongToHistory(song) {
  if (!song || !song.title) return [];
  const saved = await storageGet({ songFinderHistory: [] });
  const prev = Array.isArray(saved.songFinderHistory) ? saved.songFinderHistory : [];
  const key = `${song.artist || ""}::${song.title}`.toLowerCase();
  const deduped = prev.filter(
    (it) => it && `${it.artist || ""}::${it.title || ""}`.toLowerCase() !== key
  );
  const entry = { ...song, foundAt: Date.now() };
  const next = [entry, ...deduped].slice(0, 20);
  await storageSet({ songFinderHistory: next });
  return next;
}

function buildStandardSongResult(raw) {
  const title = String(raw.title || "").trim();
  const artist = String(raw.artist || "").trim() || "Unknown Artist";
  const query = encodeURIComponent(`${artist} ${title}`.trim());
  return {
    title,
    artist,
    album: String(raw.album || "").trim(),
    releaseDate: String(raw.releaseDate || "").trim(),
    timecode: String(raw.timecode || "").trim(),
    coverUrl: String(raw.coverUrl || "").trim(),
    songLink: String(raw.songLink || "").trim(),
    spotifyUrl:
      String(raw.spotifyUrl || "").trim() || `https://open.spotify.com/search/${query}`,
    hasExactSpotify: Boolean(raw.spotifyUrl),
    appleMusicUrl: String(raw.appleMusicUrl || "").trim(),
    youtubeUrl:
      String(raw.youtubeUrl || "").trim() || `https://www.youtube.com/results?search_query=${query}`,
    engine: String(raw.engine || "AudD"),
  };
}

async function recognizeWithAudD(bytes, mimeType, fileName, apiToken) {
  const form = new FormData();
  form.append("file", new Blob([bytes], { type: mimeType }), fileName);
  form.append("return", "apple_music,spotify,deezer");
  if (apiToken) {
    form.append("api_token", apiToken);
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 18000);
  try {
    const resp = await fetch("https://api.audd.io/", {
      method: "POST",
      body: form,
      signal: controller.signal,
    });
    if (!resp.ok) {
      return { ok: false, error: `AudD HTTP ${resp.status}` };
    }
    const data = await resp.json();
    if (!data || data.status === "error") {
      const code = data && data.error ? data.error.error_code : 0;
      const msg = (data && data.error && data.error.error_message) || "AudD trả về lỗi.";
      if (code === 901 || code === 900 || /limit|authorization/i.test(msg)) {
        return {
          ok: false,
          quotaExceeded: true,
          error:
            "Lượt nhận diện miễn phí công khai của AudD vừa hết — mở mục Cài đặt bên dưới để dán AudD Token miễn phí hoặc ACRCloud.",
        };
      }
      return { ok: false, error: `AudD (${code}): ${msg}` };
    }

    const r = data.result;
    if (!r || !r.title) {
      return { ok: true, found: false };
    }

    let coverUrl =
      (r.spotify &&
        r.spotify.album &&
        Array.isArray(r.spotify.album.images) &&
        ((r.spotify.album.images[1] && r.spotify.album.images[1].url) ||
          (r.spotify.album.images[0] && r.spotify.album.images[0].url))) ||
      (r.deezer && r.deezer.album && (r.deezer.album.cover_medium || r.deezer.album.cover_big)) ||
      (r.apple_music &&
        r.apple_music.artwork &&
        r.apple_music.artwork.url &&
        String(r.apple_music.artwork.url).replace("{w}", "300").replace("{h}", "300")) ||
      "";

    let appleMusicUrl = (r.apple_music && r.apple_music.url) || "";
    if (!coverUrl) {
      const itunes = await fetchItunesMeta(r.artist, r.title);
      if (itunes) {
        coverUrl = itunes.coverUrl || "";
        if (!appleMusicUrl) appleMusicUrl = itunes.appleMusicUrl || "";
      }
    }

    const song = buildStandardSongResult({
      title: r.title,
      artist: r.artist,
      album: r.album,
      releaseDate: r.release_date,
      timecode: r.timecode,
      coverUrl,
      songLink: r.song_link,
      spotifyUrl: r.spotify && r.spotify.external_urls ? r.spotify.external_urls.spotify : "",
      appleMusicUrl,
      engine: apiToken ? "AudD Pro" : "AudD",
    });

    return { ok: true, found: true, song };
  } catch (err) {
    return {
      ok: false,
      error: err && err.name === "AbortError" ? "Quá thời gian chờ AudD (timeout)." : String(err),
    };
  } finally {
    clearTimeout(timer);
  }
}

async function computeHmacSha1Base64(secret, message) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-1" },
    false,
    ["sign"]
  );
  const sigBuf = await crypto.subtle.sign("HMAC", key, enc.encode(message));
  return uint8ArrayToBase64(new Uint8Array(sigBuf));
}

async function recognizeWithAcrCloud(bytes, mimeType, fileName, acrCfg) {
  const host = String(acrCfg.host || "")
    .replace(/^https?:\/\//i, "")
    .replace(/\/.*$/, "")
    .trim();
  const accessKey = String(acrCfg.accessKey || "").trim();
  const accessSecret = String(acrCfg.accessSecret || "").trim();

  if (!host || !accessKey || !accessSecret) {
    return {
      ok: false,
      error: "Chưa nhập đủ Host, Access Key và Access Secret của ACRCloud trong Cài đặt.",
    };
  }
  if (!/\.acrcloud\.com$/i.test(host)) {
    return { ok: false, error: "Host ACRCloud phải có dạng identify-xxx.acrcloud.com." };
  }

  const timestamp = String(Math.floor(Date.now() / 1000));
  const stringToSign = ["POST", "/v1/identify", accessKey, "audio", "1", timestamp].join("\n");
  const signature = await computeHmacSha1Base64(accessSecret, stringToSign);

  const form = new FormData();
  form.append("sample", new Blob([bytes], { type: mimeType }), fileName);
  form.append("sample_bytes", String(bytes.byteLength));
  form.append("access_key", accessKey);
  form.append("data_type", "audio");
  form.append("signature_version", "1");
  form.append("signature", signature);
  form.append("timestamp", timestamp);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 18000);
  try {
    const resp = await fetch(`https://${host}/v1/identify`, {
      method: "POST",
      body: form,
      signal: controller.signal,
    });
    if (!resp.ok) {
      return { ok: false, error: `ACRCloud HTTP ${resp.status}` };
    }
    const data = await resp.json();
    const statusCode = data && data.status ? Number(data.status.code) : -1;
    if (statusCode === 1001) {
      return { ok: true, found: false };
    }
    if (statusCode !== 0) {
      return {
        ok: false,
        error: `ACRCloud (${statusCode}): ${(data && data.status && data.status.msg) || "Lỗi nhận diện"}`,
      };
    }

    const music =
      data && data.metadata && Array.isArray(data.metadata.music) ? data.metadata.music[0] : null;
    if (!music || !music.title) {
      return { ok: true, found: false };
    }

    const artist = Array.isArray(music.artists)
      ? music.artists.map((a) => a && a.name).filter(Boolean).join(", ")
      : "";
    const ext = music.external_metadata || {};
    const spId = ext.spotify && ext.spotify.track && ext.spotify.track.id;
    const ytVid = ext.youtube && ext.youtube.vid;
    const itunes = await fetchItunesMeta(artist, music.title);

    const song = buildStandardSongResult({
      title: music.title,
      artist,
      album: music.album && music.album.name ? music.album.name : "",
      releaseDate: music.release_date || "",
      timecode: formatMsToTimecode(music.play_offset_ms),
      coverUrl: itunes ? itunes.coverUrl : "",
      spotifyUrl: spId ? `https://open.spotify.com/track/${spId}` : "",
      appleMusicUrl: itunes ? itunes.appleMusicUrl : "",
      youtubeUrl: ytVid ? `https://www.youtube.com/watch?v=${ytVid}` : "",
      engine: "ACRCloud",
    });

    return { ok: true, found: true, song };
  } catch (err) {
    return {
      ok: false,
      error: err && err.name === "AbortError" ? "Quá thời gian chờ ACRCloud (timeout)." : String(err),
    };
  } finally {
    clearTimeout(timer);
  }
}

async function recognizeSong(msg) {
  if (!msg || !msg.audioBase64 || typeof msg.audioBase64 !== "string") {
    return { ok: false, error: "Không có dữ liệu âm thanh để nhận diện." };
  }

  let bytes;
  try {
    bytes = base64ToUint8Array(msg.audioBase64);
  } catch (_) {
    return { ok: false, error: "Dữ liệu âm thanh không hợp lệ." };
  }
  if (bytes.byteLength < 1000) {
    return { ok: false, error: "Đoạn âm thanh quá ngắn — hãy để nhạc phát thêm vài giây." };
  }

  const mimeType = String(msg.mimeType || "audio/wav").trim();
  const fileName = String(msg.fileName || (mimeType.includes("wav") ? "clip.wav" : "clip.webm"));

  const cfg = await storageGet({
    songFinderProvider: "audd",
    auddApiToken: "",
    acrHost: "",
    acrAccessKey: "",
    acrAccessSecret: "",
  });

  const provider = msg.provider || cfg.songFinderProvider || "audd";
  const res =
    provider === "acrcloud"
      ? await recognizeWithAcrCloud(bytes, mimeType, fileName, {
          host: cfg.acrHost,
          accessKey: cfg.acrAccessKey,
          accessSecret: cfg.acrAccessSecret,
        })
      : await recognizeWithAudD(bytes, mimeType, fileName, String(cfg.auddApiToken || "").trim());

  if (res.ok && res.found && res.song) {
    const history = await saveSongToHistory(res.song);
    return { ...res, history };
  }
  return res;
}

async function initializeRules(force) {
  try {
    await reconcileRuleState();
    await syncOTA(force);
  } catch (err) {
    console.warn("NullAd rule initialization failed:", String(err));
  }
}

chrome.runtime.onInstalled.addListener(() => initializeRules(true));
chrome.runtime.onStartup.addListener(() => initializeRules(false));
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local" || !changes.enabled) return;
  return reconcileRuleState().catch(err => console.warn("NullAd rules:", String(err)));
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
  if (msg.type === "NULLAD_RECOGNIZE_SONG") {
    recognizeSong(msg).then((res) => sendResponse(res));
    return true;
  }
  return false;
});
