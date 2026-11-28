'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const SITE = __dirname;
const SW_URL = 'https://example.test/site/sw.js';
const indexHtml = fs.readFileSync(path.join(SITE, 'index.html'), 'utf8');
const swSource = fs.readFileSync(path.join(SITE, 'sw.js'), 'utf8');
const resolveAsset = (asset) => new URL(asset, SW_URL).href;
const cacheKey = (request) => typeof request === 'string' ? request : request.url;

function pngDimensions(filename) {
  const png = fs.readFileSync(path.join(SITE, filename));
  assert.deepEqual([...png.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
  assert.equal(png.subarray(12, 16).toString('ascii'), 'IHDR');
  return { width: png.readUInt32BE(16), height: png.readUInt32BE(20) };
}

function requestFor(url, mode = 'same-origin', method = 'GET') {
  return { url, method, mode };
}

function loadWorker(initialFetch = async () => new Response('offline')) {
  const stores = new Map();
  const listeners = new Map();
  const fetchCalls = [];
  const openCalls = [];
  let fetchImpl = initialFetch;
  let skipped = 0;
  let claimed = 0;

  const caches = {
    async open(name) {
      openCalls.push(name);
      if (!stores.has(name)) stores.set(name, new Map());
      const entries = stores.get(name);
      return {
        async addAll(assets) {
          for (const asset of assets) {
            const request = requestFor(resolveAsset(asset));
            const response = await fetch(request);
            if (!response.ok) throw new Error(`Cannot cache ${asset}`);
            entries.set(cacheKey(request), response);
          }
        },
        async put(request, response) { entries.set(cacheKey(request), response); },
        async match(request) { return entries.get(cacheKey(request)); }
      };
    },
    async keys() { return [...stores.keys()]; },
    async delete(name) { return stores.delete(name); },
    async match(request) {
      for (const entries of stores.values()) if (entries.has(cacheKey(request))) return entries.get(cacheKey(request));
      return undefined;
    }
  };

  const self = {
    location: { origin: new URL(SW_URL).origin },
    async skipWaiting() { skipped++; },
    clients: { async claim() { claimed++; } },
    addEventListener(type, listener) { listeners.set(type, listener); }
  };
  const fetch = async (request) => {
    fetchCalls.push(request);
    return fetchImpl(request);
  };
  const context = vm.createContext({ self, caches, fetch, URL, Response });
  vm.runInContext(swSource + '\n;globalThis.pwa = { CACHE_NAME, CACHE_PREFIX, APP_SHELL };', context);

  return {
    pwa: context.pwa, stores, fetchCalls, openCalls,
    get skipped() { return skipped; },
    get claimed() { return claimed; },
    setFetch(handler) { fetchImpl = handler; },
    dispatch(type, request) {
      const event = {
        request,
        waitUntil(promise) { this.pending = promise; },
        respondWith(promise) { this.response = promise; }
      };
      listeners.get(type)(event);
      return event;
    }
  };
}

function registrationCode() {
  const scripts = [...indexHtml.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/gi)]
    .map((match) => match[1]);
  const code = scripts.find((script) => script.includes('navigator.serviceWorker.register'));
  assert.ok(code, 'index.html must register the service worker inline');
  return code;
}

function runRegistration(url, supportsServiceWorker = true) {
  const registrations = [];
  let onLoad;
  const navigator = supportsServiceWorker ? {
    serviceWorker: {
      register(script, options) {
        registrations.push({ script, options });
        return Promise.resolve({});
      }
    }
  } : {};
  const context = vm.createContext({
    location: new URL(url), navigator,
    window: { addEventListener(type, listener) { if (type === 'load') onLoad = listener; } }
  });
  vm.runInNewContext(registrationCode(), context);
  onLoad?.();
  return registrations;
}

test('manifest has install metadata and matching 192/512 PNG icons', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(SITE, 'manifest.webmanifest'), 'utf8'));
  assert.equal(manifest.name, '项目轮盘');
  assert.equal(manifest.start_url, './');
  assert.equal(manifest.scope, './');
  assert.equal(manifest.display, 'standalone');
  assert.equal(manifest.background_color, '#08111f');
  assert.equal(manifest.theme_color, '#08111f');
  assert.deepEqual(manifest.icons.map((icon) => icon.sizes), ['192x192', '512x512']);
  for (const icon of manifest.icons) {
    assert.equal(icon.type, 'image/png');
    assert.deepEqual(pngDimensions(icon.src), {
      width: Number(icon.sizes.split('x')[0]),
      height: Number(icon.sizes.split('x')[1])
    });
  }
});

test('site exposes direct 1.1.0 downloads for every supported platform', () => {
  const assets = [
    'project-wheel-1.1.0-windows-setup.exe',
    'project-wheel-1.1.0-windows-portable.zip',
    'project-wheel-1.1.0-macos-arm64.dmg',
    'project-wheel-1.1.0-linux-x86_64.AppImage',
    'project-wheel-1.1.0-source.zip'
  ];
  for (const asset of assets) {
    assert.ok(indexHtml.includes(`https://github.com/6huqibing/project-wheel/releases/download/v1.1.0/${asset}`), asset);
  }
  assert.match(indexHtml, /下载项目轮盘 1\.1\.0/);
  assert.match(indexHtml, /Android、iOS 与 HarmonyOS/);
  assert.equal((indexHtml.match(/download-card is-pending/g) || []).length, 0);
});

test('index exposes install metadata and registers only on HTTPS or localhost', () => {
  assert.match(indexHtml, /<link rel="manifest" href="\.\/manifest\.webmanifest">/);
  assert.match(indexHtml, /<meta name="theme-color" content="#08111f">/);
  assert.match(indexHtml, /<meta name="apple-mobile-web-app-capable" content="yes">/);
  assert.match(indexHtml, /<link rel="apple-touch-icon" href="\.\/icon-192\.png"/);
  for (const url of ['https://example.test/site/', 'http://localhost:8080/site/']) {
    const registrations = runRegistration(url);
    assert.equal(registrations.length, 1);
    assert.equal(registrations[0].script, './sw.js');
    assert.equal(registrations[0].options.scope, './');
  }
  assert.deepEqual(runRegistration('http://example.test/site/'), []);
  assert.deepEqual(runRegistration('file:///C:/project-wheel/site/index.html'), []);
  assert.deepEqual(runRegistration('https://example.test/site/', false), []);
});

test('service worker precaches the shell and removes only obsolete wheel caches', async () => {
  const worker = loadWorker(async (request) => new Response(`shell:${request.url}`));
  const install = worker.dispatch('install');
  await install.pending;
  const entries = worker.stores.get(worker.pwa.CACHE_NAME);
  assert.deepEqual([...entries.keys()], Array.from(worker.pwa.APP_SHELL, resolveAsset));
  for (const asset of worker.pwa.APP_SHELL) {
    assert.ok(fs.existsSync(path.join(SITE, asset)), `${asset} must exist`);
  }
  assert.equal(worker.skipped, 1);

  worker.stores.set(worker.pwa.CACHE_PREFIX + 'v0', new Map([['old', new Response('old')]]));
  worker.stores.set('unrelated-cache', new Map([['other', new Response('other')]]));
  const activate = worker.dispatch('activate');
  await activate.pending;
  assert.equal(worker.stores.has(worker.pwa.CACHE_PREFIX + 'v0'), false);
  assert.equal(worker.stores.has('unrelated-cache'), true);
  assert.equal(worker.stores.has(worker.pwa.CACHE_NAME), true);
  assert.equal(worker.claimed, 1);
});

test('GitHub API requests use the network without opening or writing caches', async () => {
  const worker = loadWorker(async () => new Response('{"items":[]}', {
    headers: { 'Content-Type': 'application/json' }
  }));
  const url = 'https://api.github.com/search/repositories?q=wheel';
  const event = worker.dispatch('fetch', requestFor(url, 'cors'));
  assert.equal(await (await event.response).text(), '{"items":[]}');
  assert.deepEqual(worker.fetchCalls.map((request) => request.url), [url]);
  assert.equal(worker.openCalls.length, 0);
  assert.equal(worker.stores.size, 0);
});

test('offline navigation falls back to the cached application index', async () => {
  const worker = loadWorker(async (request) => new Response('<title>项目轮盘</title>'));
  await worker.dispatch('install').pending;
  worker.fetchCalls.length = 0;
  worker.setFetch(async () => { throw new Error('offline'); });
  const event = worker.dispatch('fetch', requestFor(resolveAsset('./'), 'navigate'));
  const response = await event.response;
  assert.equal(response.status, 200);
  assert.match(await response.text(), /项目轮盘/);
  assert.equal(worker.fetchCalls.length, 1);
});

test('same-origin app assets prefer the network and refresh the offline cache', async () => {
  const worker = loadWorker(async () => new Response('body { color: red; }'));
  const url = resolveAsset('./styles.css');
  const first = await worker.dispatch('fetch', requestFor(url)).response;
  assert.equal(await first.text(), 'body { color: red; }');
  worker.setFetch(async () => new Response('body { color: blue; }'));
  const second = await worker.dispatch('fetch', requestFor(url)).response;
  assert.equal(await second.text(), 'body { color: blue; }');
  worker.setFetch(async () => { throw new Error('offline'); });
  const offline = await worker.dispatch('fetch', requestFor(url)).response;
  assert.equal(await offline.text(), 'body { color: blue; }');
  assert.equal(worker.fetchCalls.length, 3);
  assert.equal(worker.openCalls.every((name) => name === worker.pwa.CACHE_NAME), true);
});
