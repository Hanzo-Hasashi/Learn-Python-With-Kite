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
  let stdout;
  let stderr;
  const scope = {
    location: { origin: 'https://kite.example' },
    importScripts(file) {
      assert.equal(file, '/pyodide/pyodide.js');
    },
    loadPyodide: async ({ indexURL }) => {
      assert.equal(indexURL, 'https://kite.example/pyodide/');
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
  return { scope, messages };
}

test('runs submitted code in Pyodide and returns captured output', async () => {
  const worker = createWorker(async (code, options, stdout) => {
    assert.equal(code, 'print("Kite")');
    assert.ok(options.globals);
    stdout('Kite');
  });

  await worker.scope.onmessage({ data: { codes: ['print("Kite")'] } });

  assert.equal(worker.messages.length, 1);
  assert.equal(worker.messages[0].results[0].stdout, 'Kite\n');
  assert.equal(worker.messages[0].results[0].stderr, '');
  assert.equal(worker.messages[0].results[0].error, null);
});

test('bounds captured output and returns Python exceptions as results', async () => {
  const worker = createWorker(async (code, _options, stdout) => {
    if (code === 'print("large")') stdout('x'.repeat(25000));
    else throw new Error('ValueError: invalid value');
  });

  await worker.scope.onmessage({ data: { codes: ['print("large")', 'raise ValueError'] } });

  const [large, failed] = worker.messages[0].results;
  assert.ok(large.stdout.length <= 20020);
  assert.match(large.stdout, /\[Output truncated\]/);
  assert.equal(failed.error, 'Error: ValueError: invalid value');
});

test('rejects invalid worker payloads without loading the runtime', async () => {
  const worker = createWorker(async () => {
    assert.fail('Pyodide should not load for invalid input');
  });

  await worker.scope.onmessage({ data: { codes: [] } });

  assert.equal(worker.messages[0].error, 'The submitted Python code could not be run.');
});
