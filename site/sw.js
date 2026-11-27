'use strict';

// Increment this version whenever the application shell changes.
const CACHE_VERSION = 'v2';
const CACHE_PREFIX = 'project-wheel-';
const CACHE_NAME = CACHE_PREFIX + CACHE_VERSION;
const GITHUB_API_ORIGIN = 'https://api.github.com';
const APP_SHELL = [
  './',
  './index.html',
  './styles.css',
  './app.js',
  './wheel-window.js',
  './github-search.js',
  './manifest.webmanifest',
  './icon-192.png',
  './icon-512.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    await cache.addAll(APP_SHELL);
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names
      .filter((name) => name.startsWith(CACHE_PREFIX) && name !== CACHE_NAME)
      .map((name) => caches.delete(name)));
    await self.clients.claim();
  })());
});

async function cacheResponse(request, response) {
  if (!response.ok || response.type === 'opaque') return;
  try {
    const cache = await caches.open(CACHE_NAME);
    await cache.put(request, response.clone());
  } catch {
    // A full cache must not prevent an otherwise successful network response.
  }
}

async function navigate(request) {
  try {
    const response = await fetch(request);
    await cacheResponse(request, response);
    return response;
  } catch {
    const cache = await caches.open(CACHE_NAME);
    const response = await cache.match(request)
      || await cache.match('./index.html')
      || await cache.match('./');
    if (response) return response;
    return new Response(
      '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>项目轮盘</title><body><h1>项目轮盘</h1><p>当前离线，请连接网络后重新打开。</p></body></html>',
      { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } }
    );
  }
}

async function appAsset(request) {
  try {
    const response = await fetch(request);
    await cacheResponse(request, response);
    return response;
  } catch {
    const cache = await caches.open(CACHE_NAME);
    return await cache.match(request) || Response.error();
  }
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);

  // GitHub API requests always use the network and never enter Cache Storage.
  if (url.origin === GITHUB_API_ORIGIN) {
    event.respondWith(fetch(request));
    return;
  }

  if (url.origin !== self.location.origin) return;
  event.respondWith(request.mode === 'navigate' ? navigate(request) : appAsset(request));
});
