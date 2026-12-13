// ios/NullAdSafariExtension/Resources/popup.js
const ext = typeof browser !== "undefined" ? browser : chrome;
const DEFAULTS = {
  enabled: true,
  youtubeEnabled: true,
  bgPlayEnabled: true,
  spotifyEnabled: true,
  blockedCount: 0,
};

const elEn = document.getElementById("enabled");
const elYt = document.getElementById("youtubeEnabled");
const elBg = document.getElementById("bgPlayEnabled");
const elSp = document.getElementById("spotifyEnabled");
const elCount = document.getElementById("count");
const elBadge = document.getElementById("badge");

ext.storage.local.get(DEFAULTS, (res) => {
  const cfg = res || DEFAULTS;
  elEn.checked = cfg.enabled;
  elYt.checked = cfg.youtubeEnabled;
  elBg.checked = cfg.bgPlayEnabled;
  elSp.checked = cfg.spotifyEnabled;
  elCount.textContent = (cfg.blockedCount || 0).toLocaleString("vi-VN");
  elBadge.textContent = cfg.enabled ? "ACTIVE" : "PAUSED";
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
