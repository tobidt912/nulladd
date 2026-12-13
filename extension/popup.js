// extension/popup.js
const DEFAULTS = {
  enabled: true,
  youtubeEnabled: true,
  spotifyEnabled: true,
  blockedCount: 0,
};

const elEnabled = document.getElementById("enabled");
const elYt = document.getElementById("youtubeEnabled");
const elSp = document.getElementById("spotifyEnabled");
const elCount = document.getElementById("blockedCount");
const elBadge = document.getElementById("statusBadge");
const elReset = document.getElementById("resetBtn");

function updateBadge(isOn) {
  elBadge.textContent = isOn ? "ACTIVE" : "PAUSED";
  elBadge.style.color = isOn ? "#ffffff" : "#737373";
  elBadge.style.borderColor = isOn ? "#525252" : "#262626";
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
  elCount.textContent = (res.blockedCount || 0).toLocaleString("vi-VN");
  updateBadge(res.enabled);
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

elReset.addEventListener("click", () => {
  chrome.storage.local.set({ blockedCount: 0 });
  elCount.textContent = "0";
});
