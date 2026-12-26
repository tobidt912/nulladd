const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

function youtube(options = {}) {
  const timers = new Map(), intervals = [], listeners = [], effects = { sw: 0, reload: 0, network: 0 };
  let nextTimer = 0;
  class XHR extends EventTarget {
    constructor() { super(); this.responseType = ''; this.readyState = 0; }
    open() { this.readyState = 1; }
    send(body) { this.sent = true; this.sentBody = body; }
    abort() { this.readyState = 0; }
    getResponseHeader() { return 'application/json'; }
    dispatchEvent(event) {
      super.dispatchEvent(event);
      if (typeof this['on' + event.type] === 'function') this['on' + event.type](event);
      return true;
    }
  }
  const context = vm.createContext({
    XMLHttpRequest: XHR, Event, Response, Request, Headers, DOMException, URL,
    navigator: { serviceWorker: {
      register: async () => ({}),
      getRegistrations: async () => { effects.sw++; return []; },
    } },
    document: { addEventListener() {}, getElementById: () => null, querySelector: () => null, querySelectorAll: () => [] },
    location: { reload() { effects.reload++; } },
    setTimeout(fn) { const id = ++nextTimer; timers.set(id, fn); return id; },
    clearTimeout(id) { timers.delete(id); },
    setInterval(fn) { intervals.push(fn); },
    window: { addEventListener(type, fn) { listeners.push([type, fn]); }, postMessage() {},
      fetch: async (...args) => { effects.network++; return options.fetch ? options.fetch(...args) : new Response('{"real":true}'); } },
  });
  vm.runInContext(read('extension/youtube_main.js'), context);
  return { context, XHR, effects, intervals,
    config(payload) {
      context.window.event = { source: context.window, data: { type: 'NULLAD_CONFIG', payload } };
      // Construct source in the VM so strict window identity matches browser semantics.
      vm.runInContext('window.event.source = window', context);
      for (const [type, fn] of listeners) if (type === 'message') fn(context.window.event);
    },
    flush() { const pending = [...timers.values()]; timers.clear(); pending.forEach(fn => fn()); },
  };
}

function background(options = {}) {
  const saved = { otaLastSync: 123, otaVersion: 'old', otaRuleCount: 5, enabled: true, ...options.state };
  let installed = [{ id: 1999, action: { type: 'block' }, condition: { urlFilter: '||example.test^' } }];
  const changes = [];
  const context = vm.createContext({
    chrome: {
      storage: { local: {
        get(defaults, cb) { cb({ ...defaults, ...saved }); },
        set(values, cb) { Object.assign(saved, values); cb?.(); },
      }, onChanged: { addListener(fn) { changes.push(fn); } } },
      declarativeNetRequest: {
        getDynamicRules: async () => installed,
        updateDynamicRules: async ({ addRules }) => {
          if (options.reject) throw new Error('DNR rejected rules');
          installed = addRules;
        },
        updateEnabledRulesets: async () => {},
      },
      runtime: { onInstalled: { addListener() {} }, onStartup: { addListener() {} }, onMessage: { addListener() {} } },
    },
    fetch: async (url) => ({ ok: !options.httpError, status: options.httpError || 200,
      json: async () => JSON.parse(read(url.includes('/config.json') ? 'ota/config.json' : 'ota/rules.json')) }),
  });
  vm.runInContext(read('extension/background.js'), context);
  return { context, saved, rules: () => installed, async toggle(enabled) {
    const oldValue = saved.enabled; saved.enabled = enabled;
    for (const fn of changes) await fn({ enabled: { oldValue, newValue: enabled } }, 'local');
  } };
}

test('OTA rules normalize legacy fetch resource types before submission', () => {
  const b = background();
  b.context.input = JSON.parse(read('ota/rules.json')).rules;
  b.context.input.push({ id: 1800, action: { type: 'block' }, condition: { urlFilter: '||test.invalid^', resourceTypes: ['fetch', 'xmlhttprequest'] } });
  const rules = vm.runInContext('sanitizeOtaRules(input)', b.context);
  for (const rule of rules) assert.ok(!rule.condition.resourceTypes?.includes('fetch'), `invalid rule ${rule.id}`);
  assert.deepEqual(Array.from(rules.find(r => r.id === 1800).condition.resourceTypes), ['xmlhttprequest']);
});

test('OTA failures preserve last successful sync instead of reporting success', async () => {
  const b = background({ reject: true });
  const result = await vm.runInContext('syncOTA(true)', b.context);
  assert.equal(result.ok, false);
  assert.equal(b.saved.otaLastSync, 123);
  assert.equal(b.saved.otaVersion, 'old');
  assert.equal(b.saved.otaRuleCount, 5);
});

test('OTA HTTP errors remain retryable', async () => {
  const b = background({ httpError: 503 });
  const result = await vm.runInContext('syncOTA(true)', b.context);
  assert.equal(result.ok, false);
  assert.equal(b.saved.otaLastSync, 123);
});

test('paused extension keeps dynamic rules disabled during OTA sync', async () => {
  const b = background({ state: { enabled: false } });
  await vm.runInContext('syncOTA(true)', b.context);
  assert.equal(b.rules().length, 0);
});

test('pause removes active OTA rules and resume restores cached rules offline', async () => {
  const b = background();
  const result = await vm.runInContext('syncOTA(true)', b.context);
  assert.equal(result.ok, true);
  assert.ok(b.rules().length > 0);
  await b.toggle(false);
  assert.equal(b.rules().length, 0);
  await b.toggle(true);
  assert.ok(b.rules().length > 0);
});

test('YouTube probe scripts reach their real endpoint without extension redirects', () => {
  const rules = JSON.parse(read('extension/rules.json'));
  for (const endpoint of ['static.doubleclick.net/instream/ad_status.js', 'googleadservices.com/pagead/id']) {
    const matching = rules.filter(r => r.condition.urlFilter.includes(endpoint));
    assert.ok(matching.some(r => r.action.type === 'allow'));
    assert.ok(!matching.some(r => r.action.type === 'redirect'));
  }
});

test('text XHR exposes cleaned response before readyState DONE consumers', () => {
  const y = youtube(), xhr = new y.XHR();
  xhr.open('GET', '/youtubei/v1/player');
  xhr.responseText = '{"adPlacements":[{"adPlacementRenderer":{}}],"videoDetails":{"videoId":"fixture"}}';
  xhr.response = xhr.responseText;
  let observed;
  xhr.onreadystatechange = () => { if (xhr.readyState === 4) observed = JSON.parse(xhr.responseText); };
  xhr.send(); xhr.readyState = 4;
  xhr.dispatchEvent(new Event('readystatechange')); xhr.dispatchEvent(new Event('load'));
  assert.deepEqual(observed.adPlacements, []);
  assert.equal(observed.videoDetails.videoId, 'fixture');
});

test('blocked XHR fires onload once and asynchronously', () => {
  const y = youtube(), xhr = new y.XHR();
  let loads = 0;
  xhr.onload = () => loads++;
  xhr.open('GET', '/pagead/test'); xhr.send();
  assert.equal(loads, 0);
  y.flush();
  assert.equal(loads, 1);
});

test('blocked XHR respects json responseType', () => {
  const y = youtube(), xhr = new y.XHR();
  xhr.open('GET', '/pagead/test'); xhr.responseType = 'json'; xhr.send(); y.flush();
  assert.equal(typeof xhr.response, 'object');
  assert.deepEqual(JSON.parse(JSON.stringify(xhr.response)), {});
});

test('aborting a synthetic XHR cancels queued completion', () => {
  const y = youtube(), xhr = new y.XHR();
  let loads = 0; xhr.onload = () => loads++;
  xhr.open('GET', '/pagead/test'); xhr.send(); xhr.abort(); y.flush();
  assert.equal(loads, 0);
});

test('reusing an XHR restores native methods and response accessors', () => {
  const y = youtube(), xhr = new y.XHR();
  xhr.open('GET', '/pagead/test'); xhr.send(); y.flush();
  xhr.open('GET', '/normal'); xhr.send();
  assert.equal(xhr.readyState, 1);
  assert.equal(Object.hasOwn(xhr, 'getResponseHeader'), false);
  assert.equal(xhr.sent, true);
});

test('YouTube script leaves service workers and page navigation alone', () => {
  const y = youtube();
  y.config({ enabled: false }); y.flush();
  y.config({ enabled: true }); y.flush();
  assert.equal(y.effects.sw, 0);
  assert.equal(y.effects.reload, 0);
});

test('blocked player response preserves real status and error screen with metadata only', () => {
  const y = youtube();
  const value = vm.runInContext('JSON.parse(\'{"videoDetails":{"videoId":"fixture"},"playabilityStatus":{"status":"ERROR","reason":"Turn off your ad blocker","errorScreen":{"playerErrorMessageRenderer":{"reason":"Ad blockers violate YouTube"}}}}\')', y.context);
  assert.equal(value.playabilityStatus.status, 'ERROR');
  assert.equal(value.playabilityStatus.reason, 'Turn off your ad blocker');
  assert.ok(value.playabilityStatus.errorScreen.playerErrorMessageRenderer);
});

test('cached OTA cannot remove player errors or enforcement renderers', () => {
  const y = youtube();
  y.config({ enabled: true, otaConfig: { youtube: { adKeys: ['playerErrorMessageRenderer', 'enforcementMessageViewModel'] } } });
  const value = vm.runInContext('JSON.parse(\'{"playabilityStatus":{"status":"ERROR"},"enforcementMessageViewModel":{"title":"blocked"},"playerErrorMessageRenderer":{"reason":"unavailable"}}\')', y.context);
  assert.equal(value.enforcementMessageViewModel.title, 'blocked');
  assert.equal(value.playerErrorMessageRenderer.reason, 'unavailable');
});

test('probe fetch uses real network response rather than a fabricated payload', async () => {
  const y = youtube();
  const response = await y.context.window.fetch('https://www.googleadservices.com/pagead/id');
  assert.equal(y.effects.network, 1);
  assert.deepEqual(await response.json(), { real: true });
});

test('disabled YouTube forwards requests unchanged', async () => {
  const y = youtube(); y.config({ enabled: true, youtubeEnabled: false });
  const response = await y.context.window.fetch('/pagead/test');
  assert.equal(y.effects.network, 1);
  assert.deepEqual(await response.json(), { real: true });
});

test('tracking fetch produces a valid bodyless 204 response', async () => {
  const y = youtube();
  const response = await y.context.window.fetch('/ptracking?fixture=1');
  assert.equal(response.status, 204);
  assert.equal(await response.text(), '');
});

const blockedPlayer = {
  videoDetails: { videoId: 'fixture' },
  playabilityStatus: { status: 'UNPLAYABLE', reason: 'Ad blockers violate YouTube Terms of Service' },
};
const availablePlayer = {
  videoDetails: { videoId: 'fixture' }, playabilityStatus: { status: 'OK' },
  streamingData: { formats: [{ url: 'https://media.invalid/fixture' }] },
  adPlacements: [{ adPlacementRenderer: {} }], adSlots: [{ adSlotRenderer: {} }],
  playerAds: [{ playerLegacyDesktopWatchAdsRenderer: { tracking: 'keep' } }],
  adBreakHeartbeatParams: 'keep-heartbeat',
};
const playerBody = JSON.stringify({ videoId: 'fixture', context: { client: { clientName: 'WEB', clientVersion: 'fixture-version' } } });
const jsonResponse = data => new Response(JSON.stringify(data), { headers: { 'content-type': 'application/json' } });

test('blocked player fetch retries a playback context and still removes ad slots', async () => {
  const calls = [];
  const y = youtube({ fetch: async (_input, init) => {
    const body = JSON.parse(init.body); calls.push(body);
    return jsonResponse(body.context.client.clientScreen === 'CHANNEL' ? availablePlayer : blockedPlayer);
  } });
  const response = await y.context.window.fetch('https://www.youtube.com/youtubei/v1/player?prettyPrint=false', { method: 'POST', body: playerBody });
  const data = await response.json();
  assert.equal(calls.length, 2);
  assert.equal(calls[1].context.client.clientScreen, 'CHANNEL');
  assert.equal(data.playabilityStatus.status, 'OK');
  assert.equal(data.streamingData.formats[0].url, 'https://media.invalid/fixture');
  assert.ok(!data.adPlacements?.length);
  assert.ok(!data.adSlots?.length);
  assert.equal(data.adBreakHeartbeatParams, 'keep-heartbeat');
  assert.equal(data.playerAds[0].playerLegacyDesktopWatchAdsRenderer.tracking, 'keep');
  assert.equal(JSON.parse(playerBody).context.client.clientScreen, undefined);
});

test('a server wall stays an error after a bounded set of retries', async () => {
  const y = youtube({ fetch: async () => jsonResponse(blockedPlayer) });
  const response = await y.context.window.fetch('/youtubei/v1/player', { method: 'POST', body: playerBody });
  assert.ok(y.effects.network > 1 && y.effects.network <= 4);
  assert.equal((await response.json()).playabilityStatus.status, 'UNPLAYABLE');
  await y.context.window.fetch('/youtubei/v1/player', { method: 'POST', body: playerBody });
  assert.ok(y.effects.network <= 5, 'retry budget survives subsequent requests');
});

test('login or age restrictions are never treated as adblock errors', async () => {
  const y = youtube({ fetch: async () => jsonResponse({ playabilityStatus: { status: 'LOGIN_REQUIRED', reason: 'Sign in to confirm your age' } }) });
  const response = await y.context.window.fetch('/youtubei/v1/player', { method: 'POST', body: playerBody });
  assert.equal(y.effects.network, 1);
  assert.equal((await response.json()).playabilityStatus.status, 'LOGIN_REQUIRED');
});

test('valid player responses keep playback metadata while ad slots are removed', async () => {
  const y = youtube({ fetch: async () => jsonResponse(availablePlayer) });
  const response = await y.context.window.fetch('/youtubei/v1/player', { method: 'POST', body: playerBody });
  const data = await response.json();
  assert.equal(y.effects.network, 1);
  assert.equal(data.adBreakHeartbeatParams, 'keep-heartbeat');
  assert.equal(data.playerAds[0].playerLegacyDesktopWatchAdsRenderer.tracking, 'keep');
  assert.ok(!data.adSlots?.length);
});

test('disabling YouTube also disables automatic recovery requests', async () => {
  const y = youtube({ fetch: async () => jsonResponse(blockedPlayer) });
  y.config({ youtubeEnabled: false });
  const response = await y.context.window.fetch('/youtubei/v1/player', { method: 'POST', body: playerBody });
  assert.equal(y.effects.network, 1);
  assert.equal((await response.json()).playabilityStatus.status, 'UNPLAYABLE');
});

test('initial HTML adblock wall reloads only the player once, with ad blocking still enabled', () => {
  const y = youtube();
  const loads = [];
  const player = { classList: { contains: () => false }, querySelectorAll: () => [],
    getPlayerResponse: () => blockedPlayer, loadVideoById: (...args) => loads.push(args), getCurrentTime: () => 0,
  };
  y.context.document.getElementById = id => id === 'movie_player' ? player : null;
  for (let i = 0; i < 5; i++) y.intervals.forEach(fn => fn());
  assert.equal(loads.length, 1);
  assert.equal(y.effects.reload, 0);
  const xhr = new y.XHR();
  xhr.open('POST', '/youtubei/v1/player'); xhr.send(playerBody);
  assert.equal(JSON.parse(xhr.sentBody).context.client.clientScreen, 'CHANNEL');
});

test('recovery replays Request inputs with their headers and credentials intact', async () => {
  const y = youtube({ fetch: async input => {
    const body = JSON.parse(await input.clone().text());
    assert.equal(input.headers.get('x-fixture'), 'keep');
    assert.equal(input.credentials, 'include');
    return jsonResponse(body.context.client.clientScreen === 'CHANNEL' ? availablePlayer : blockedPlayer);
  } });
  const request = new Request('https://www.youtube.com/youtubei/v1/player', {
    method: 'POST', body: playerBody, credentials: 'include', headers: { 'x-fixture': 'keep' },
  });
  const response = await y.context.window.fetch(request);
  assert.equal(y.effects.network, 2);
  assert.equal((await response.json()).playabilityStatus.status, 'OK');
});

test('failed recovery transport preserves the original server error response', async () => {
  let calls = 0;
  const y = youtube({ fetch: async () => { if (++calls > 1) throw new TypeError('offline'); return jsonResponse(blockedPlayer); } });
  const response = await y.context.window.fetch('/youtubei/v1/player', { method: 'POST', body: playerBody });
  assert.equal((await response.json()).playabilityStatus.status, 'UNPLAYABLE');
});

test('initial player recovery preserves the current playlist position', () => {
  const y = youtube(), loads = [];
  const player = { classList: { contains: () => false }, querySelectorAll: () => [],
    getPlayerResponse: () => blockedPlayer, getCurrentTime: () => 12,
    getPlaylist: () => ['previous', 'fixture', 'next'], getPlaylistIndex: () => 1,
    loadPlaylist: (...args) => loads.push(args), loadVideoById: () => assert.fail('playlist must be preserved'),
  };
  y.context.document.getElementById = () => player;
  y.intervals.forEach(fn => fn());
  assert.equal(loads.length, 1);
  assert.deepEqual(loads[0], [['previous', 'fixture', 'next'], 1, 12]);
});

test('the YouTube abnormality callback is skipped without suppressing ordinary promises', async () => {
  const y = youtube();
  const value = await vm.runInContext(`(async()=>{
    window.blocked=0;
    await Promise.resolve().then(function(){ window.onAbnormalityDetected=true; window.blocked++; });
    const normal=await Promise.resolve(4).then(value=>value*3);
    return {blocked:window.blocked,normal};
  })()`, y.context);
  assert.equal(value.blocked, 0);
  assert.equal(value.normal, 12);
});

test('disabled YouTube leaves the abnormality callback untouched', async () => {
  const y = youtube(); y.config({ youtubeEnabled: false });
  const value = await vm.runInContext(`Promise.resolve().then(function(){ window.onAbnormalityDetected='original'; return 'executed'; })`, y.context);
  assert.equal(value, 'executed');
});

test('honeypot selectors #player-ads and #masthead-ad are excluded from cosmetic CSS and OTA config', () => {
  const css = read('extension/cosmetic.css');
  const ota = JSON.parse(read('ota/config.json')).cosmeticCss;
  const rs = read('src/youtube.rs');
  for (const text of [css, ota, rs]) {
    assert.ok(!/#player-ads\b/.test(text), '#player-ads must not be hidden');
    assert.ok(!/#masthead-ad\b/.test(text), '#masthead-ad must not be hidden');
  }
});

test('multipart get_watch fetch responses have adPlacements and adSlots scrubbed', async () => {
  const boundary = '----nullad-boundary';
  const rawMultipart =
    `--${boundary}\r\nContent-Type: application/json\r\n\r\n` +
    JSON.stringify({ playerResponse: availablePlayer }) +
    `\r\n--${boundary}--\r\n`;
  const y = youtube({
    fetch: async () => new Response(rawMultipart, {
      headers: { 'content-type': `multipart/mixed; boundary=${boundary}` },
    }),
  });
  const resp = await y.context.window.fetch('https://www.youtube.com/youtubei/v1/get_watch?prettyPrint=false', { method: 'POST', body: '{}' });
  const text = await resp.text();
  assert.ok(text.includes('"adPlacements":[]'));
  assert.ok(text.includes('"adSlots":[]'));
  assert.ok(text.includes('"adBreakHeartbeatParams":"keep-heartbeat"'));
});

test('captcha playability errors are never retried as adblock walls', async () => {
  const captchaPlayer = {
    videoDetails: { videoId: 'fixture' },
    playabilityStatus: {
      status: 'UNPLAYABLE',
      reason: 'Ad blockers violate YouTube',
      errorScreen: { playerErrorMessageRenderer: { playerCaptchaViewModel: { challenge: '1' } } },
    },
  };
  const y = youtube({ fetch: async () => jsonResponse(captchaPlayer) });
  const resp = await y.context.window.fetch('/youtubei/v1/player', { method: 'POST', body: playerBody });
  assert.equal(y.effects.network, 1);
  assert.equal((await resp.json()).playabilityStatus.status, 'UNPLAYABLE');
});

test('SSAP server-side ad triggers seekTo(duration)', () => {
  const y = youtube();
  const seeks = [];
  const player = {
    classList: { contains: () => false },
    querySelectorAll: () => [],
    getStatsForNerds: () => ({ debug_info: 'SSAP, AD 123' }),
    getProgressState: () => ({ current: 1, duration: 15, loaded: 15 }),
    seekTo: (t) => seeks.push(t),
  };
  y.context.document.getElementById = id => id === 'movie_player' ? player : null;
  y.intervals.forEach(fn => fn());
  assert.deepEqual(seeks, [15]);
});

test('stalled 0.00s/0x0 player with onSnackbarMessage signal triggers recovery reload', () => {
  const y = youtube();
  const loads = [];
  const player = {
    classList: { contains: () => false },
    querySelectorAll: () => [],
    getPlayerResponse: () => ({ videoDetails: { videoId: 'stalled-vid' }, playabilityStatus: { status: 'OK' } }),
    getPlayerStateObject: () => ({ isBuffering: true }),
    getStatsForNerds: () => ({ buffer_health_seconds: '0.00 s', resolution: '0x0' }),
    getCurrentTime: () => 0,
    loadVideoById: (...args) => loads.push(args),
  };
  y.context.document.getElementById = id => id === 'movie_player' ? player : null;
  vm.runInContext('new Map().has("onSnackbarMessage")', y.context);
  y.intervals.forEach(fn => fn());
  assert.equal(loads.length, 1);
  assert.deepEqual(loads[0], ['stalled-vid', 0]);
});

test('hooked native APIs preserve [native code] via Function.prototype.toString', () => {
  const y = youtube();
  const strs = vm.runInContext(`[
    Function.prototype.toString.call(JSON.parse),
    Function.prototype.toString.call(JSON.stringify),
    Function.prototype.toString.call(Promise.prototype.then),
    Function.prototype.toString.call(Function.prototype.toString),
  ]`, y.context);
  for (const s of strs) {
    assert.ok(s.includes('[native code]'), `expected native code string, got: ${s}`);
  }
});

test('JSON.stringify injects recovery mode and #reloadxhr for active player recovery', () => {
  const y = youtube();
  const player = {
    classList: { contains: () => false },
    querySelectorAll: () => [],
    getPlayerResponse: () => blockedPlayer,
    getCurrentTime: () => 0,
    loadVideoById: () => {},
  };
  y.context.document.getElementById = id => id === 'movie_player' ? player : null;
  y.intervals.forEach(fn => fn());
  const out = JSON.parse(vm.runInContext(`JSON.stringify({
    videoId: 'fixture',
    context: { client: { clientName: 'WEB' } },
    playbackContext: { contentPlaybackContext: { referer: 'https://www.youtube.com/watch?v=fixture' } }
  })`, y.context));
  assert.equal(out.context.client.clientScreen, 'CHANNEL');
  assert.equal(out.playbackContext.contentPlaybackContext.referer, 'https://www.youtube.com/watch?v=fixture#reloadxhr');
});

test('expanded playback probes reach real network without synthetic response', async () => {
  const y = youtube();
  await y.context.window.fetch('https://googleads.g.doubleclick.net/pagead/id');
  await y.context.window.fetch('https://www.youtube.com/pagead/lvz?foo=1');
  assert.equal(y.effects.network, 2);
});

test('hard server wall mounts cookieless embed fallback after all native modes are exhausted', async () => {
  const makeEl = (tag) => ({
    tagName: tag.toUpperCase(), id: '', dataset: {}, style: {}, attrs: {}, children: [],
    setAttribute(k, v) { this.attrs[k] = v; },
    appendChild(c) { this.children.push(c); return c; },
    remove() { this.removed = true; },
  });
  const player = {
    classList: { contains: () => false },
    querySelectorAll: () => [],
    getPlayerResponse: () => blockedPlayer,
    getCurrentTime: () => 42,
    loadVideoById: () => {},
  };
  const y = youtube();
  const host = makeEl('div');
  y.context.__nowVal = 10000;
  vm.runInContext('Date.now = () => __nowVal;', y.context);
  y.context.document.createElement = makeEl;
  y.context.document.getElementById = (id) => {
    if (id === 'movie_player') return player;
    if (id === 'ytd-player') return host;
    return null;
  };
  // 3 native reload attempts (spaced by 1600ms) + 1 fallback tick (1300ms later)
  y.intervals.forEach(fn => fn());
  y.context.__nowVal += 1600; y.intervals.forEach(fn => fn());
  y.context.__nowVal += 1600; y.intervals.forEach(fn => fn());
  y.context.__nowVal += 1300; y.intervals.forEach(fn => fn());
  const wrap = host.children.find(c => c.id === 'nullad-embed-fallback');
  assert.ok(wrap, 'cookieless embed fallback wrapper must be mounted');
  assert.equal(wrap.children[0].src, 'https://www.youtube-nocookie.com/embed/fixture?autoplay=1&rel=0&modestbranding=1&start=42');
  assert.equal(wrap.children[0].referrerPolicy, 'strict-origin-when-cross-origin');
});

test('soft dismissable enforcement modal clicks dismiss button and resumes playback instead of forcing embed', () => {
  const y = youtube();
  let dismissed = 0, playCalls = 0;
  const dismissBtn = { offsetWidth: 80, offsetHeight: 32, click() { dismissed++; paper.style.display = 'none'; } };
  const paper = {
    style: {},
    getAttribute: () => null,
    querySelector: (sel) => sel.includes('dismiss-button') ? dismissBtn : null,
  };
  const modal = {
    offsetWidth: 400,
    offsetHeight: 260,
    textContent: 'Trình chặn quảng cáo vi phạm Điều khoản dịch vụ của YouTube',
    closest: (sel) => sel === 'tp-yt-paper-dialog' ? paper : null,
  };
  const video = { paused: true, ended: false, currentTime: 10, duration: 200, play: () => { playCalls++; video.paused = false; return Promise.resolve(); } };
  const player = {
    classList: { contains: () => false },
    querySelectorAll: () => [],
    getPlayerResponse: () => availablePlayer,
    playVideo: () => { playCalls++; video.paused = false; },
    loadVideoById: () => assert.fail('soft modal must not reload playable player'),
  };
  y.context.document.getElementById = (id) => id === 'movie_player' ? player : null;
  y.context.document.querySelector = (sel) => sel === 'video.html5-main-video' ? video : null;
  y.context.document.querySelectorAll = (sel) => {
    if (sel.includes('tp-yt-paper-dialog ytd-enforcement-message-view-model')) return [modal];
    if (sel.includes('#error-screen')) return [modal];
    return [];
  };
  y.intervals.forEach(fn => fn());
  assert.equal(dismissed, 1);
  assert.ok(playCalls >= 1);
  assert.equal(video.paused, false);
});
