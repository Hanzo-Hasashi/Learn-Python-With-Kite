'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');

const serviceWorkerSource = fs.readFileSync(
  path.join(__dirname, '../web/sw.js'),
  'utf8',
);

function createServiceWorker(networkFetch) {
  const listeners = {};
  const stores = new Map();
  const cacheApi = {
    async open(name) {
      if (!stores.has(name)) stores.set(name, new Map());
      const store = stores.get(name);
      return {
        async match(request) { return store.get(request.url) || null; },
        async put(request, response) { store.set(request.url, response); },
        async addAll() {},
      };
    },
    async keys() { return Array.from(stores.keys()); },
    async delete(name) { return stores.delete(name); },
    async match(request) {
      for (const store of stores.values()) {
        if (store.has(request.url)) return store.get(request.url);
      }
      return null;
    },
  };
  const scope = {
    location: { origin: 'https://kite.example' },
    clients: { claim: async () => {} },
    skipWaiting: async () => {},
    addEventListener(name, handler) { listeners[name] = handler; },
  };
  vm.runInNewContext(serviceWorkerSource, {
    self: scope,
    caches: cacheApi,
    fetch: networkFetch,
    URL,
    console,
  });
  return {
    stores,
    dispatchFetch(request) {
      let responsePromise;
      listeners.fetch({ request, respondWith(value) { responsePromise = value; } });
      return responsePromise;
    },
  };
}

function request(pathname) {
  return {
    url: `https://kite.example${pathname}`,
    method: 'GET',
    mode: 'cors',
    headers: new Headers(),
  };
}

test('caches Pyodide runtime files and serves them when offline', async () => {
  let online = true;
  let networkRequests = 0;
  const runtimeResponse = {
    ok: true,
    type: 'basic',
    body: 'wasm runtime',
    clone() { return { body: this.body }; },
  };
  const serviceWorker = createServiceWorker(async () => {
    networkRequests += 1;
    if (!online) throw new Error('offline');
    return runtimeResponse;
  });
  const runtimeRequest = request('/pyodide/pyodide.asm.wasm');

  assert.equal(await serviceWorker.dispatchFetch(runtimeRequest), runtimeResponse);
  online = false;
  const offlineResponse = await serviceWorker.dispatchFetch(runtimeRequest);

  assert.equal(offlineResponse.body, 'wasm runtime');
  assert.equal(networkRequests, 1);
  assert.ok(serviceWorker.stores.has('kite-pyodide-0.29.3'));
});

test('does not intercept API requests for offline or private data', () => {
  const serviceWorker = createServiceWorker(async () => {
    assert.fail('API requests should bypass the service worker cache');
  });

  assert.equal(serviceWorker.dispatchFetch(request('/api/progress')), undefined);
});

test('uses the cached app shell when a navigation receives a server error', async () => {
  const serviceWorker = createServiceWorker(async () => ({
    ok: false,
    status: 503,
    type: 'basic',
  }));
  const pageRequest = request('/');
  const cachedPage = { body: 'cached Kite app shell' };
  pageRequest.mode = 'navigate';
  serviceWorker.stores.set('kite-shell-v32', new Map([[pageRequest.url, cachedPage]]));

  const response = await serviceWorker.dispatchFetch(pageRequest);

  assert.equal(response, cachedPage);
});
