// Runs against an isolated Chrome profile and local JSON/HTML fixtures only.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { spawn } = require('node:child_process');
const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

(async () => {
  const server = http.createServer((req, res) => {
    if (req.url === '/') {
      res.setHeader('Content-Type', 'text/html');
      res.end('<!doctype html><html><head></head><body><ytd-ad-slot-renderer>fixture ad</ytd-ad-slot-renderer><yt-playability-error-supported-renderers>Ad blockers violate YouTube</yt-playability-error-supported-renderers></body></html>');
    } else {
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({
        videoDetails: { videoId: 'fixture' },
        playabilityStatus: { status: 'OK' },
        adPlacements: [{ adPlacementRenderer: {} }],
        adSlots: [{ adSlotRenderer: {} }],
        adBreakHeartbeatParams: 'keep-heartbeat',
      }));
    }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'nullad-browser-smoke-'));
  const chrome = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
  const child = spawn(chrome, [
    '--headless=new', `--user-data-dir=${profile}`, '--remote-debugging-pipe', '--enable-unsafe-extension-debugging',
    '--no-first-run', '--no-default-browser-check', '--disable-background-networking',
    '--disable-component-update', '--disable-sync', '--disable-default-apps', '--mute-audio',
    '--no-proxy-server', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1', 'about:blank',
  ], { windowsHide: true, stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
  let command, browserCommand;
  try {
    let next = 0, buffer = '';
    const pending = new Map();
    child.stdio[4].on('data', data => {
      buffer += data.toString();
      let boundary;
      while ((boundary = buffer.indexOf('\0')) !== -1) {
        const message = JSON.parse(buffer.slice(0, boundary));
        buffer = buffer.slice(boundary + 1);
        if (!pending.has(message.id)) continue;
        const { resolve, reject, timer } = pending.get(message.id);
        pending.delete(message.id); clearTimeout(timer);
        if (message.error) reject(new Error(message.error.message)); else resolve(message.result);
      }
    });
    browserCommand = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
      const id = ++next;
      const timer = setTimeout(() => { pending.delete(id); reject(new Error(`Timeout: ${method}`)); }, 10000);
      pending.set(id, { resolve, reject, timer });
      child.stdio[3].write(JSON.stringify({ id, method, params, sessionId }) + '\0');
    });
    const { targetInfos } = await browserCommand('Target.getTargets');
    const target = targetInfos.find(t => t.type === 'page');
    assert.ok(target);
    const { sessionId: pageSession } = await browserCommand('Target.attachToTarget', { targetId: target.targetId, flatten: true });
    command = (method, params = {}, sessionId = pageSession) => browserCommand(method, params, sessionId);
    const evaluate = async expression => {
      const result = await command('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
      assert.equal(result.exceptionDetails, undefined, JSON.stringify(result.exceptionDetails));
      return result.result.value;
    };
    await command('Page.enable');
    const fixtureUrl = `http://127.0.0.1:${server.address().port}/`;
    const navigation = await command('Page.navigate', { url: fixtureUrl });
    assert.equal(navigation.errorText, undefined);
    for (let i = 0; i < 100; i++) {
      if (await evaluate(`location.href === ${JSON.stringify(fixtureUrl)} && document.readyState === "complete"`)) break;
      await new Promise(r => setTimeout(r, 50));
    }
    await evaluate(read('extension/youtube_main.js'));

    // 1. Verify zero prototype tampering (BotGuard safety)
    const nativeOk = await evaluate(`[
      Function.prototype.toString.toString().includes('[native code]'),
      Promise.prototype.then.toString().includes('[native code]'),
      Map.prototype.has.toString().includes('[native code]'),
      Array.prototype.push.toString().includes('[native code]'),
      Node.prototype.appendChild.toString().includes('[native code]'),
      JSON.stringify.toString().includes('[native code]'),
    ].every(Boolean)`);
    assert.equal(nativeOk, true);
    console.log('PASS Chrome core JS prototypes remain 100% native (BotGuard-safe)');

    // 2. Verify fetch scrubbing prunes adPlacements/adSlots while preserving heartbeat metadata
    const scrub = await evaluate(`(async()=>{
      const r = await fetch('/youtubei/v1/player', { method: 'POST', body: '{}' });
      const d = await r.json();
      return { status: d.playabilityStatus.status, ads: d.adPlacements.length, slots: d.adSlots.length, hb: d.adBreakHeartbeatParams };
    })()`);
    assert.deepEqual(scrub, { status: 'OK', ads: 0, slots: 0, hb: 'keep-heartbeat' });
    console.log('PASS Chrome fetch scrubs adPlacements/adSlots while preserving playback metadata');

    // 3. Verify pause restores cosmetic CSS
    await evaluate(`window.fixtureState = {enabled:true,youtubeEnabled:true,otaConfig:{cosmeticCss:"[data-testid=ad-slot] {display:none!important}"}};
      const cssProbe=document.createElement("div");cssProbe.setAttribute("data-testid","ad-slot");document.body.appendChild(cssProbe);
      window.fixtureChange = null;
      window.chrome = {runtime:{id:'fixture',sendMessage(_msg,cb){cb?.();}},storage:{
        local:{get(defaults,cb){cb({...defaults,...window.fixtureState});},set(_v,cb){cb?.();}},
        onChanged:{addListener(fn){window.fixtureChange=fn;}}
      }};
      const style=document.createElement('style');style.textContent=${JSON.stringify(read('extension/cosmetic.css'))};document.head.appendChild(style);`);
    await evaluate(read('extension/bridge.js'));
    assert.equal(await evaluate(`getComputedStyle(document.querySelector('[data-testid=ad-slot]')).display`), 'none');
    await evaluate(`window.fixtureState.enabled=false; window.fixtureChange({},'local')`);
    assert.notEqual(await evaluate(`getComputedStyle(document.querySelector('[data-testid=ad-slot]')).display`), 'none');
    console.log('PASS pause restores ad DOM visibility and disables cached OTA CSS');

    // 4. Verify Chrome loads unpacked v1.7.7 extension + static & OTA DNR rules
    const loaded = await browserCommand('Extensions.loadUnpacked', { path: path.join(root, 'extension') });
    assert.ok(loaded.id);
    let worker;
    for (let i = 0; i < 100; i++) {
      const { targetInfos } = await browserCommand('Target.getTargets');
      worker = targetInfos.find(t => t.type === 'service_worker' && t.url === `chrome-extension://${loaded.id}/background.js`);
      if (worker) break;
      await new Promise(r => setTimeout(r, 50));
    }
    assert.ok(worker, 'Unpacked extension service worker must start');
    const { sessionId } = await browserCommand('Target.attachToTarget', { targetId: worker.targetId, flatten: true });
    const dnr = await command('Runtime.evaluate', {
      expression: `(async()=>{ await chrome.storage.local.set({enabled:true}); const count=await applyDynamicRules(${JSON.stringify(JSON.parse(read('ota/rules.json')).rules)}); return {version:chrome.runtime.getManifest().version,count,static:await chrome.declarativeNetRequest.getEnabledRulesets()}; })()`,
      awaitPromise: true, returnByValue: true,
    }, sessionId);
    assert.equal(dnr.exceptionDetails, undefined, JSON.stringify(dnr.exceptionDetails));
    assert.equal(dnr.result.value.version, '1.7.7');
    assert.ok(dnr.result.value.count > 0);
    assert.deepEqual(dnr.result.value.static, ['nullad_core_rules']);
    console.log('PASS Chrome loads unpacked v1.7.7 extension, static rules, and local OTA rules');
  } finally {
    if (browserCommand) await browserCommand('Browser.close').catch(() => {});
    child.kill(); await new Promise(resolve => server.close(resolve));
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
