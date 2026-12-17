// extension/popup.js
const DEFAULTS = {
  enabled: true,
  youtubeEnabled: true,
  spotifyEnabled: true,
  blockedCount: 0,
  otaVersion: "builtin",
  otaRuleCount: 0,
  mvSubConfig: { enabled: true },
};

const elEnabled = document.getElementById("enabled");
const elYt = document.getElementById("youtubeEnabled");
const elSp = document.getElementById("spotifyEnabled");
const elMvSub = document.getElementById("mvSubEnabled");
const elOpenStudio = document.getElementById("openStudioBtn");
const elQuickFind = document.getElementById("quickFindSongBtn");
const elCount = document.getElementById("blockedCount");
const elBadge = document.getElementById("statusBadge");
const elDot = document.getElementById("brandDot");
const elReset = document.getElementById("resetBtn");
const elOta = document.getElementById("otaMeta");
const elSyncOta = document.getElementById("syncOtaBtn");

const navTabs = document.getElementById("navTabs");
const tabBlockerBtn = document.getElementById("tabBlockerBtn");
const tabFinderBtn = document.getElementById("tabFinderBtn");
const blockerView = document.getElementById("blockerView");
const finderView = document.getElementById("finderView");

const urlParams = new URLSearchParams(location.search);
if (urlParams.get("window") === "1") {
  document.body.classList.add("detached");
}

function setPopupTab(name) {
  const isFinder = name === "finder";
  if (navTabs) navTabs.classList.toggle("is-finder", isFinder);
  if (tabBlockerBtn) tabBlockerBtn.classList.toggle("active", !isFinder);
  if (tabFinderBtn) tabFinderBtn.classList.toggle("active", isFinder);
  if (blockerView) {
    blockerView.style.display = isFinder ? "none" : "block";
    if (!isFinder) {
      blockerView.classList.remove("view-enter");
      void blockerView.offsetWidth;
      blockerView.classList.add("view-enter");
    }
  }
  if (finderView) {
    finderView.style.display = isFinder ? "block" : "none";
    if (isFinder) {
      finderView.classList.remove("view-enter");
      void finderView.offsetWidth;
      finderView.classList.add("view-enter");
    }
  }
}

if (tabBlockerBtn) tabBlockerBtn.addEventListener("click", () => setPopupTab("blocker"));
if (tabFinderBtn) tabFinderBtn.addEventListener("click", () => setPopupTab("finder"));
if (urlParams.get("tab") === "finder") {
  setPopupTab("finder");
}

if (elQuickFind) {
  elQuickFind.addEventListener("click", () => {
    setPopupTab("finder");
    if (typeof window.__nulladStartSongFinder === "function") {
      window.__nulladStartSongFinder("tab");
    }
  });
}

function renderOta(ver, rules) {
  if (!elOta) return;
  elOta.textContent =
    !ver || ver === "builtin" ? "v1.7.1 • OTA sẵn có" : `v1.7.1 • OTA v${ver} (+${rules || 0})`;
}

function updateBadge(isOn) {
  if (elBadge) {
    elBadge.textContent = isOn ? "ACTIVE" : "PAUSED";
    elBadge.style.color = isOn ? "#fafafa" : "#71717a";
    elBadge.style.borderColor = isOn ? "rgba(255,255,255,0.16)" : "rgba(255,255,255,0.06)";
  }
  if (elDot) {
    elDot.classList.toggle("paused", !isOn);
  }
}

function syncRuleset(enabled) {
  chrome.declarativeNetRequest.updateEnabledRulesets(
    enabled
      ? { enableRulesetIds: ["nullad_core_rules"] }
      : { disableRulesetIds: ["nullad_core_rules"] }
  );
}

chrome.storage.local.get(DEFAULTS, (res) => {
  elEnabled.checked = res.enabled;
  elYt.checked = res.youtubeEnabled;
  elSp.checked = res.spotifyEnabled;
  elMvSub.checked = res.mvSubConfig ? res.mvSubConfig.enabled !== false : true;
  elCount.textContent = (res.blockedCount || 0).toLocaleString("vi-VN");
  updateBadge(res.enabled);
  renderOta(res.otaVersion, res.otaRuleCount);
});

elEnabled.addEventListener("change", () => {
  const on = elEnabled.checked;
  chrome.storage.local.set({ enabled: on });
  syncRuleset(on);
  updateBadge(on);
});

elYt.addEventListener("change", () => {
  chrome.storage.local.set({ youtubeEnabled: elYt.checked });
});

elSp.addEventListener("change", () => {
  chrome.storage.local.set({ spotifyEnabled: elSp.checked });
});

elMvSub.addEventListener("change", () => {
  chrome.storage.local.get({ mvSubConfig: { enabled: true } }, (res) => {
    const next = { ...(res.mvSubConfig || {}), enabled: elMvSub.checked };
    chrome.storage.local.set({ mvSubConfig: next });
  });
});

elOpenStudio.addEventListener("click", () => {
  chrome.storage.local.set({ openMvPanelToken: Date.now() }, () => {
    window.close();
  });
});

elReset.addEventListener("click", () => {
  chrome.storage.local.set({ blockedCount: 0 });
  elCount.textContent = "0";
});

elSyncOta.addEventListener("click", () => {
  elSyncOta.disabled = true;
  elSyncOta.textContent = "...";
  chrome.runtime.sendMessage({ type: "NULLAD_FORCE_SYNC_OTA" }, (res) => {
    void chrome.runtime.lastError;
    elSyncOta.disabled = false;
    elSyncOta.textContent = "OTA";
    if (res && res.ok) renderOta(res.version, res.rules);
    else elOta.textContent = "v1.7.1 • Lỗi OTA";
  });
});
