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
    if (req.url.startsWith('/youtubei/v1/player?recovery=')) {
      let body = '';
      req.on('data', part => { body += part; });
      req.on('end', () => {
        const payload = JSON.parse(body);
        res.setHeader('Content-Type', 'application/json');
        const data = payload.context?.client?.clientScreen === 'CHANNEL'
          ? { videoDetails: { videoId: payload.videoId }, playabilityStatus: { status: 'OK' },
            streamingData: { formats: [{ url: 'https://media.invalid/fixture' }] },
            adPlacements: [{ adPlacementRenderer: {} }], adSlots: [{ adSlotRenderer: {} }],
            adBreakHeartbeatParams: 'keep-heartbeat' }
          : { videoDetails: { videoId: payload.videoId }, playabilityStatus: { status: 'UNPLAYABLE', reason: 'Ad blockers violate YouTube Terms of Service' } };
        res.end(JSON.stringify(data));
      });
      return;
    }
    if (req.url === '/') {
      res.setHeader('Content-Type', 'text/html');
      res.end('<!doctype html><html><head></head><body><ytd-ad-slot-renderer>fixture ad</ytd-ad-slot-renderer><yt-playability-error-supported-renderers>Ad blockers violate YouTube</yt-playability-error-supported-renderers></body></html>');
    } else {
      res.setHeader('Content-Type', 'application/json');
      res.end('{"adPlacements":[{"adPlacementRenderer":{}}],"videoDetails":{"videoId":"fixture"}}');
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
    assert.equal(await evaluate('location.href'), fixtureUrl);
    await evaluate(read('extension/youtube_main.js'));
    const contract = await evaluate(`(async()=>{
      window.fixtureAbnormalityRuns=0;
      await Promise.resolve().then(function(){ window.onAbnormalityDetected=true; window.fixtureAbnormalityRuns++; });
      return {blocked:window.fixtureAbnormalityRuns,normal:await Promise.resolve(4).then(value=>value*3)};
    })()`);
    assert.deepEqual(contract, { blocked: 0, normal: 12 });
    console.log('PASS Chrome suppresses the targeted abnormality callback while ordinary promises work');
    assert.equal(await evaluate(`new Promise((resolve,reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('GET','/youtubei/v1/player');
      let ready = false;
      xhr.onreadystatechange = () => { if(xhr.readyState===4) ready = JSON.parse(xhr.responseText).adPlacements.length===0; };
      xhr.onload = () => resolve(ready && JSON.parse(xhr.responseText).adPlacements.length===0);
      xhr.onerror = reject; xhr.send();
    })`), true);
    console.log('PASS real Chrome XHR response is clean before readyState DONE and load');
    const fake = await evaluate(`new Promise(resolve => {
      const xhr = new XMLHttpRequest(); let loads=0, sync=true;
      xhr.open('GET','/pagead/test'); xhr.responseType='json';
      xhr.onload=()=>{ loads++; setTimeout(()=>resolve({loads,sync,type:typeof xhr.response}),0); };
      xhr.send(); sync=false;
    })`);
    assert.deepEqual(fake, { loads: 1, sync: false, type: 'object' });
    console.log('PASS real Chrome synthetic XHR event count, async completion, json response');
    const recovery = await evaluate(`(async()=>{
      const response=await fetch('/youtubei/v1/player?recovery=fetch',{method:'POST',body:JSON.stringify({videoId:'fetch-fixture',context:{client:{clientName:'WEB'}}})});
      const data=await response.json();
      return {status:data.playabilityStatus.status,ads:data.adPlacements.length,slots:data.adSlots.length,heartbeat:data.adBreakHeartbeatParams};
    })()`);
    assert.deepEqual(recovery, { status: 'OK', ads: 0, slots: 0, heartbeat: 'keep-heartbeat' });
    console.log('PASS Chrome recovers a real HTTP adblock error while pruning ad slots');
    const initial = await evaluate(`new Promise((resolve,reject)=>{
      const player=document.createElement('div'); player.id='movie_player';
      let response={videoDetails:{videoId:'xhr-fixture'},playabilityStatus:{status:'UNPLAYABLE',reason:'Ad blockers violate YouTube'}};
      let loads=0; player.getPlayerResponse=()=>response; player.getCurrentTime=()=>0;
      player.loadVideoById=()=>{
        loads++; const xhr=new XMLHttpRequest(); xhr.open('POST','/youtubei/v1/player?recovery=xhr');
        xhr.responseType='json'; xhr.onload=()=>{response=xhr.response; resolve({loads,status:response.playabilityStatus.status,ads:response.adPlacements.length,heartbeat:response.adBreakHeartbeatParams});player.remove();};
        xhr.onerror=()=>reject(Error('fixture XHR failed'));
        xhr.send(JSON.stringify({videoId:'xhr-fixture',context:{client:{clientName:'WEB'}}}));
      };
      document.body.appendChild(player);setTimeout(()=>reject(Error('initial player recovery timeout')),2500);
    })`);
    assert.deepEqual(initial, { loads: 1, status: 'OK', ads: 0, heartbeat: 'keep-heartbeat' });
    console.log('PASS Chrome initial HTML wall triggers one player retry through real XHR');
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
    await new Promise(r => setTimeout(r, 450));
    assert.equal(await evaluate(`!!document.querySelector('yt-playability-error-supported-renderers')`), true);
    console.log('PASS error UI remains intact; no automatic navigation');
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
    assert.equal(dnr.result.value.version, '1.7.6');
    assert.ok(dnr.result.value.count > 0);
    assert.deepEqual(dnr.result.value.static, ['nullad_core_rules']);
    console.log('PASS Chrome loads the unpacked extension, static rules, and local OTA rules');
  } finally {
    if (browserCommand) await browserCommand('Browser.close').catch(() => {});
    child.kill(); await new Promise(resolve => server.close(resolve));
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
