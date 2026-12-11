import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';

const source = await readFile(new URL('../web/sw.js', import.meta.url), 'utf8');

function makeResponse(body) {
  return {
    body,
    ok: true,
    status: 200,
    type: 'basic',
    clone() {
      return makeResponse(body);
    }
  };
}

function createWorker(fetchImpl) {
  const origin = 'https://kite.example';
  const listeners = new Map();
  const entries = new Map();
  const timerDurations = [];
  let skippedWaiting = false;
  const cacheDeleted = [];

  function cacheKey(request) {
    return typeof request === 'string' ? new URL(request, origin).href : request.url;
  }

  class MockRequest {
    constructor(input, options = {}) {
      this.url = new URL(input, origin).href;
      this.method = options.method || 'GET';
      this.headers = options.headers || new Headers();
      this.signal = options.signal;
      this.cache = options.cache;
    }
  }

  class MockResponse {
    constructor(body, options = {}) {
      this.body = body;
      this.ok = options.ok ?? true;
      this.status = options.status ?? 200;
      this.type = options.type || 'basic';
    }

    clone() {
      return new MockResponse(this.body, { ok: this.ok, status: this.status, type: this.type });
    }

    static error() {
      return new MockResponse('', { ok: false, status: 0, type: 'error' });
    }
  }

  const cache = {
    async match(request) {
      return entries.get(cacheKey(request)) || null;
    },
    async put(request, response) {
      entries.set(cacheKey(request), response);
    }
  };
  const caches = {
    async open() {
      return cache;
    },
    async match(request) {
      return cache.match(request);
    },
    async keys() {
      return ['kite-shell-v25', 'kite-shell-v26'];
    },
    async delete(name) {
      cacheDeleted.push(name);
      return true;
    }
  };
  const self = {
    location: { origin },
    clients: { claim: async () => {} },
    addEventListener(name, callback) {
      listeners.set(name, callback);
    },
    skipWaiting: async () => {
      skippedWaiting = true;
    }
  };
  const setServiceTimeout = (callback, delay) => {
    timerDurations.push(delay);
    return setTimeout(callback, 1);
  };
  const context = {
    AbortController,
    Headers,
    Promise,
    Request: MockRequest,
    Response: MockResponse,
    URL,
    caches,
    clearTimeout,
    console: { warn() {} },
    fetch: fetchImpl || (async request => new MockResponse(request.url)),
    self,
    setTimeout: setServiceTimeout
  };
  vm.runInNewContext(source, context);

  return {
    cache,
    cacheDeleted,
    entries,
    emit(name, event) {
      listeners.get(name)(event);
    },
    get skippedWaiting() {
      return skippedWaiting;
    },
    timerDurations
  };
}

function makeEvent(request) {
  const waits = [];
  return {
    waits,
    request,
    respondWith(promise) {
      this.response = promise;
    },
    waitUntil(promise) {
      waits.push(promise);
    }
  };
}

function makeRequest(url, mode = 'cors') {
  return {
    url: `https://kite.example${url}`,
    method: 'GET',
    headers: new Headers(),
    mode
  };
}

test('precache continues when an optional app-shell resource is unavailable', async () => {
  const worker = createWorker(async request => {
    if (new URL(request.url).pathname === '/assets/icons/certified.svg') {
      throw new Error('resource temporarily unavailable');
    }
    return makeResponse(request.url);
  });
  const event = makeEvent();

  worker.emit('install', event);
  await event.waits[0];

  assert.equal(worker.skippedWaiting, true);
  assert.equal(worker.entries.has('https://kite.example/'), true);
  assert.equal(worker.entries.has('https://kite.example/assets/icons/certified.svg'), false);
});

test('failed required app-shell resources do not replace the active worker', async () => {
  const worker = createWorker(async request => {
    if (new URL(request.url).pathname === '/') throw new Error('offline');
    return makeResponse(request.url);
  });
  const event = makeEvent();

  worker.emit('install', event);
  await assert.rejects(event.waits[0], /required app shell/);

  assert.equal(worker.skippedWaiting, false);
  assert.deepEqual(worker.cacheDeleted, ['kite-shell-v26']);
});

test('navigation falls back to the cached app shell when the network stalls', async () => {
  const worker = createWorker((_request, { signal }) => new Promise((resolve, reject) => {
    signal.addEventListener('abort', () => reject(new Error('aborted')));
  }));
  await worker.cache.put('https://kite.example/', { body: 'cached home' });
  const event = makeEvent(makeRequest('/lessons', 'navigate'));

  worker.emit('fetch', event);
  const response = await event.response;

  assert.equal(response.body, 'cached home');
  assert.deepEqual(worker.timerDurations, [3000]);
});

test('cached public assets render immediately and update in the background', async () => {
  let finishNetwork;
  let markNetworkStarted;
  const networkStarted = new Promise(resolve => {
    markNetworkStarted = resolve;
  });
  const worker = createWorker(() => new Promise(resolve => {
    finishNetwork = resolve;
    markNetworkStarted();
  }));
  const assetUrl = 'https://kite.example/assets/app.js?v=quiz-notifications-36';
  await worker.cache.put(assetUrl, { body: 'cached app' });
  const event = makeEvent(makeRequest('/assets/app.js?v=quiz-notifications-36'));

  worker.emit('fetch', event);
  const cachedResponse = await event.response;
  assert.equal(cachedResponse.body, 'cached app');

  await networkStarted;
  finishNetwork(makeResponse('fresh app'));
  await Promise.all(event.waits);
  assert.equal((await worker.cache.match(assetUrl)).body, 'fresh app');
});

test('caches the local Python runtime but never intercepts API responses', async () => {
  const worker = createWorker();
  const runtimeUrl = 'https://kite.example/pyodide/pyodide.js';
  const runtimeEvent = makeEvent(makeRequest('/pyodide/pyodide.js'));

  worker.emit('fetch', runtimeEvent);
  assert.equal((await runtimeEvent.response).body, runtimeUrl);
  await Promise.all(runtimeEvent.waits);
  assert.equal((await worker.cache.match(runtimeUrl)).body, runtimeUrl);

  const apiEvent = makeEvent(makeRequest('/api/lessons'));
  worker.emit('fetch', apiEvent);
  assert.equal(apiEvent.response, undefined);
  assert.equal(apiEvent.waits.length, 0);
});
