import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { loadPyodide } from '../web/node_modules/pyodide/pyodide.mjs';

const challengePath = new URL('../web/data/challenge-expansions.json', import.meta.url);
const curriculumPath = new URL('../web/data/curriculum.json', import.meta.url);
const expansion = JSON.parse(await readFile(challengePath, 'utf8'));
const curriculum = JSON.parse(await readFile(curriculumPath, 'utf8'));

function normalize(value) {
  return value.replace(/\r\n/g, '\n').replace(/\n+$/, '');
}

test('expanded challenge catalog has unique, mapped, multi-case projects with staged hints', () => {
  const all = [...curriculum.challenge_metadata, ...expansion.challenge_metadata];
  assert.equal(all.length, 96);
  assert.equal(new Set(all.map((item) => item.id)).size, all.length);
  const moduleIds = new Set(curriculum.modules.map((module) => module.id));
  for (const item of expansion.challenge_metadata) {
    assert.ok(moduleIds.has(item.module_id), `${item.id} has a valid module`);
    assert.ok(Array.isArray(item.hints) && item.hints.length >= 3, `${item.id} has staged hints`);
    assert.equal(item.hint, item.hints[0], `${item.id} keeps the first hint as its fallback`);
    const challenge = expansion.challenges[item.id];
    assert.ok(challenge, `${item.id} has challenge tests`);
    assert.equal(challenge.tests.length, item.test_count, `${item.id} test count matches metadata`);
    assert.ok(challenge.tests.length >= 5, `${item.id} exercises multiple cases`);
    assert.ok(challenge.solution, `${item.id} has a private reference solution for validation`);
  }
});

test('every expanded challenge reference solution passes every contract test in Pyodide', async () => {
  const pyodide = await loadPyodide();
  for (const metadata of expansion.challenge_metadata) {
    const challenge = expansion.challenges[metadata.id];
    for (let index = 0; index < challenge.tests.length; index += 1) {
      const [prelude, expected] = challenge.tests[index];
      let stdout = '';
      let stderr = '';
      pyodide.setStdout({ batched: (line) => { stdout += line + '\n'; } });
      pyodide.setStderr({ batched: (line) => { stderr += line + '\n'; } });
      try {
        const result = await pyodide.runPythonAsync([prelude, challenge.solution].filter(Boolean).join('\n'));
        if (result && typeof result.destroy === 'function') result.destroy();
      } catch (error) {
        assert.fail(`${metadata.id} case ${index + 1} raised: ${error}`);
      }
      assert.equal(stderr, '', `${metadata.id} case ${index + 1} wrote stderr`);
      assert.equal(normalize(stdout), normalize(expected), `${metadata.id} case ${index + 1} output mismatch`);
    }
  }
});
