// ios/NullAdSafariExtension/Resources/popup.js
const ext = typeof browser !== "undefined" ? browser : chrome;
const DEFAULTS = {
  enabled: true,
  youtubeEnabled: true,
  bgPlayEnabled: true,
  spotifyEnabled: true,
  blockedCount: 0,
  otaVersion: "builtin",
  otaRuleCount: 0,
};

const elEn = document.getElementById("enabled");
const elYt = document.getElementById("youtubeEnabled");
const elBg = document.getElementById("bgPlayEnabled");
const elSp = document.getElementById("spotifyEnabled");
const elCount = document.getElementById("count");
const elBadge = document.getElementById("badge");
const elOta = document.getElementById("otaMeta");
const elSync = document.getElementById("syncBtn");

function renderOta(ver, rules) {
  if (!ver || ver === "builtin") {
    elOta.textContent = "OTA: sẵn có";
  } else {
    elOta.textContent = `OTA v${ver} (+${rules || 0} luật)`;
  }
}

ext.storage.local.get(DEFAULTS, (res) => {
  const cfg = res || DEFAULTS;
  elEn.checked = cfg.enabled;
  elYt.checked = cfg.youtubeEnabled;
  elBg.checked = cfg.bgPlayEnabled;
  elSp.checked = cfg.spotifyEnabled;
  elCount.textContent = (cfg.blockedCount || 0).toLocaleString("vi-VN");
  elBadge.textContent = cfg.enabled ? "ACTIVE" : "PAUSED";
  renderOta(cfg.otaVersion, cfg.otaRuleCount);
});

elEn.addEventListener("change", () => {
  const on = elEn.checked;
  ext.storage.local.set({ enabled: on });
  elBadge.textContent = on ? "ACTIVE" : "PAUSED";
  ext.declarativeNetRequest.updateEnabledRulesets(
    on ? { enableRulesetIds: ["nullad_ios_rules"] } : { disableRulesetIds: ["nullad_ios_rules"] }
  );
});
elYt.addEventListener("change", () => ext.storage.local.set({ youtubeEnabled: elYt.checked }));
elBg.addEventListener("change", () => ext.storage.local.set({ bgPlayEnabled: elBg.checked }));
elSp.addEventListener("change", () => ext.storage.local.set({ spotifyEnabled: elSp.checked }));

elSync.addEventListener("click", () => {
  elSync.disabled = true;
  elSync.textContent = "Đang tải...";
  ext.runtime.sendMessage({ type: "NULLAD_FORCE_SYNC_OTA" }, (res) => {
    elSync.disabled = false;
    elSync.textContent = "Cập nhật OTA";
    if (res && res.ok) {
      renderOta(res.version, res.rules);
    } else {
      elOta.textContent = "Lỗi mạng khi tải OTA";
    }
  });
});
