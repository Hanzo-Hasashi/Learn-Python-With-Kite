'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');

const workerSource = fs.readFileSync(
  path.join(__dirname, '../web/assets/python-worker.js'),
  'utf8',
);

function createWorker(runPythonAsync) {
  const messages = [];
  let loadCount = 0;
  let stdout;
  let stderr;
  const scope = {
    location: { origin: 'https://kite.example' },
    importScripts(file) {
      assert.equal(file, '/pyodide/pyodide.js');
    },
    loadPyodide: async ({ indexURL }) => {
      assert.equal(indexURL, 'https://kite.example/pyodide/');
      loadCount += 1;
      return {
        setStdout: ({ batched }) => { stdout = batched; },
        setStderr: ({ batched }) => { stderr = batched; },
        toPy: () => ({ destroy() {} }),
        runPythonAsync: (code, options) => runPythonAsync(code, options, stdout, stderr),
      };
    },
    postMessage(message) { messages.push(message); },
  };
  scope.self = scope;
  vm.runInNewContext(workerSource, { self: scope, URL });
  return { scope, messages, get loadCount() { return loadCount; } };
}

test('runs submitted code in Pyodide and returns captured output', async () => {
  const worker = createWorker(async (code, options, stdout) => {
    assert.equal(code, 'print("Kite")');
    assert.ok(options.globals);
    stdout('Kite');
  });

  await worker.scope.onmessage({ data: { codes: ['print("Kite")'] } });

  const result = worker.messages.at(-1).results[0];
  assert.equal(result.stdout, 'Kite\n');
  assert.equal(result.stderr, '');
  assert.equal(result.error, null);
  assert.deepEqual(worker.messages.map((message) => message.phase || 'results'), [
    'loading',
    'running',
    'results',
  ]);
});

test('bounds captured output and returns Python exceptions as results', async () => {
  const worker = createWorker(async (code, _options, stdout) => {
    if (code === 'print("large")') stdout('x'.repeat(25000));
    else throw new Error('ValueError: invalid value');
  });

  await worker.scope.onmessage({ data: { codes: ['print("large")', 'raise ValueError'] } });

  const [large, failed] = worker.messages.at(-1).results;
  assert.ok(large.stdout.length <= 20020);
  assert.match(large.stdout, /\[Output truncated\]/);
  assert.equal(failed.error, 'Error: ValueError: invalid value');
});

test('reuses the initialized Pyodide runtime for subsequent runs', async () => {
  const worker = createWorker(async () => {});

  await worker.scope.onmessage({ data: { codes: ['print("first")'] } });
  await worker.scope.onmessage({ data: { codes: ['print("second")'] } });

  assert.equal(worker.loadCount, 1);
  assert.equal(worker.messages.filter((message) => Array.isArray(message.results)).length, 2);
});

test('retries Pyodide initialization after a startup failure', async () => {
  const worker = createWorker(async () => {});
  const loadPyodide = worker.scope.loadPyodide;
  let shouldFail = true;
  worker.scope.loadPyodide = async (options) => {
    if (shouldFail) {
      shouldFail = false;
      throw new Error('Temporary runtime download failure');
    }
    return loadPyodide(options);
  };

  await worker.scope.onmessage({ data: { codes: ['print("first")'] } });
  assert.equal(worker.messages.at(-1).error, 'The browser Python runtime could not be started.');

  await worker.scope.onmessage({ data: { codes: ['print("second")'] } });
  assert.deepEqual(worker.messages.slice(-3).map((message) => message.phase || 'results'), [
    'loading',
    'running',
    'results',
  ]);
});

test('rejects invalid worker payloads without loading the runtime', async () => {
  const worker = createWorker(async () => {
    assert.fail('Pyodide should not load for invalid input');
  });

  await worker.scope.onmessage({ data: { codes: [] } });

  assert.equal(worker.messages[0].error, 'The submitted Python code could not be run.');
});
