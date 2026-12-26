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
  const origFnToString = Function.prototype.toString;
  const context = vm.createContext({
    Event, Response, Request, Headers, DOMException, URL,
    navigator: { serviceWorker: {
      register: async () => ({}),
      getRegistrations: async () => { effects.sw++; return []; },
    } },
    document: { addEventListener() {}, getElementById: () => null, querySelector: () => null, querySelectorAll: () => [] },
    location: { reload() { effects.reload++; }, href: 'https://www.youtube.com/watch?v=fixture', pathname: '/watch' },
    setTimeout(fn) { const id = ++nextTimer; timers.set(id, fn); return id; },
    clearTimeout(id) { timers.delete(id); },
    setInterval(fn) { intervals.push(fn); },
    window: { addEventListener(type, fn) { listeners.push([type, fn]); }, postMessage() {},
      fetch: async (...args) => { effects.network++; return options.fetch ? options.fetch(...args) : new Response('{"real":true}', { headers: { 'content-type': 'application/json' } }); } },
  });
  vm.runInContext(read('extension/youtube_main.js'), context);
  return { context, effects, intervals, origFnToString,
    config(payload) {
      context.window.event = { source: context.window, data: { type: 'NULLAD_CONFIG', payload } };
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
  for (const endpoint of ['static.doubleclick.net/instream/ad_status.js', 'googleadservices.com/pagead/id', 'googleads.g.doubleclick.net/pagead/id']) {
    const matching = rules.filter(r => r.condition.urlFilter.includes(endpoint));
    assert.ok(matching.some(r => r.action.type === 'allow'), `missing allow rule for ${endpoint}`);
    assert.ok(!matching.some(r => r.action.type === 'redirect'));
  }
});

test('BotGuard safety: core JS prototypes remain 100% native and unmodified', () => {
  const y = youtube();
  const checks = vm.runInContext(`[
    Function.prototype.toString.toString().includes('[native code]'),
    Promise.prototype.then.toString().includes('[native code]'),
    Map.prototype.has.toString().includes('[native code]'),
    Array.prototype.push.toString().includes('[native code]'),
    JSON.parse.toString().includes('[native code]'),
    JSON.stringify.toString().includes('[native code]'),
  ]`, y.context);
  assert.deepEqual(Array.from(checks), [true, true, true, true, true, true]);
});

test('YouTube script leaves service workers, probes, and page navigation untouched', async () => {
  const y = youtube();
  y.config({ enabled: false }); y.flush();
  y.config({ enabled: true }); y.flush();
  assert.equal(y.effects.sw, 0);
  assert.equal(y.effects.reload, 0);
  const r1 = await y.context.window.fetch('https://www.googleadservices.com/pagead/id');
  const r2 = await y.context.window.fetch('https://www.youtube.com/pagead/lvz?foo=1');
  const r3 = await y.context.window.fetch('/ptracking?fixture=1');
  assert.equal(y.effects.network, 3);
  assert.deepEqual(await r1.json(), { real: true });
  assert.deepEqual(await r2.json(), { real: true });
  assert.deepEqual(await r3.json(), { real: true });
});

const availablePlayer = {
  videoDetails: { videoId: 'fixture' },
  playabilityStatus: { status: 'OK' },
  streamingData: { formats: [{ url: 'https://media.invalid/fixture' }] },
  adPlacements: [{ adPlacementRenderer: {} }],
  adSlots: [{ adSlotRenderer: {} }],
  playerAds: [{ playerLegacyDesktopWatchAdsRenderer: { tracking: 'keep' } }],
  adBreakHeartbeatParams: 'keep-heartbeat',
};
const blockedPlayer = {
  videoDetails: { videoId: 'fixture' },
  playabilityStatus: { status: 'UNPLAYABLE', reason: 'Ad blockers violate YouTube Terms of Service' },
};
const jsonResponse = data => new Response(JSON.stringify(data), { headers: { 'content-type': 'application/json' } });

test('valid player and ad_break responses keep playback metadata while ad slots are removed', async () => {
  const y = youtube({ fetch: async () => jsonResponse(availablePlayer) });
  for (const ep of ['https://www.youtube.com/youtubei/v1/player', 'https://www.youtube.com/youtubei/v1/player/ad_break']) {
    const response = await y.context.window.fetch(ep, { method: 'POST', body: '{}' });
    const data = await response.json();
    assert.deepEqual(data.adPlacements, []);
    assert.deepEqual(data.adSlots, []);
    assert.equal(data.adBreakHeartbeatParams, 'keep-heartbeat');
    assert.equal(data.playerAds[0].playerLegacyDesktopWatchAdsRenderer.tracking, 'keep');
  }
});

test('disabled YouTube forwards player responses completely untouched', async () => {
  const y = youtube({ fetch: async () => jsonResponse(availablePlayer) });
  y.config({ enabled: true, youtubeEnabled: false });
  const response = await y.context.window.fetch('https://www.youtube.com/youtubei/v1/player', { method: 'POST', body: '{}' });
  const data = await response.json();
  assert.equal(data.adPlacements.length, 1);
  assert.equal(data.adSlots.length, 1);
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

test('honeypot selectors #player-ads and #masthead-ad are excluded from cosmetic CSS and OTA config', () => {
  const css = read('extension/cosmetic.css');
  const ota = JSON.parse(read('ota/config.json')).cosmeticCss;
  const rs = read('src/youtube.rs');
  for (const text of [css, ota, rs]) {
    assert.ok(!/#player-ads\b/.test(text), '#player-ads must not be hidden');
    assert.ok(!/#masthead-ad\b/.test(text), '#masthead-ad must not be hidden');
  }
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

test('soft dismissable enforcement modal clicks dismiss button and resumes playback', () => {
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

test('hard adblock server wall mounts cookieless embed fallback without touching CAPTCHA', () => {
  const makeEl = (tag) => ({
    tagName: tag.toUpperCase(), id: '', dataset: {}, style: {}, attrs: {}, children: [], offsetWidth: 640, offsetHeight: 360,
    setAttribute(k, v) { this.attrs[k] = v; },
    appendChild(c) { this.children.push(c); return c; },
    remove() { this.removed = true; },
  });
  const player = {
    classList: { contains: () => false },
    querySelectorAll: () => [],
    getPlayerResponse: () => blockedPlayer,
    getCurrentTime: () => 42,
  };
  const y = youtube();
  const host = makeEl('div');
  host.id = 'ytd-player';
  y.context.document.createElement = makeEl;
  y.context.document.getElementById = (id) => {
    if (id === 'movie_player') return player;
    if (id === 'ytd-player') return host;
    return null;
  };
  y.intervals.forEach(fn => fn());
  const wrap = host.children.find(c => c.id === 'nullad-embed-fallback');
  assert.ok(wrap, 'cookieless embed fallback wrapper must be mounted on hard adblock wall');
  assert.equal(wrap.children[0].src, 'https://www.youtube-nocookie.com/embed/fixture?autoplay=1&rel=0&modestbranding=1&start=42');
  assert.equal(wrap.children[0].referrerPolicy, 'strict-origin-when-cross-origin');
});
