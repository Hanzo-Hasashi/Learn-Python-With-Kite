import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { loadPyodide } from '../web/node_modules/pyodide/pyodide.mjs';

const headings = new Set([
  'Learning objectives', 'Core concept', 'Why it matters', 'How it works', 'Syntax',
  'Read the syntax', 'Worked example', 'Step-by-step walkthrough', 'Expected output',
  'Understand the result', 'Practical application', 'Common mistakes', 'Practice exercises',
  'Knowledge check', 'Deep dive', 'Worked variant and boundary test', 'Debugging scenarios',
  'Engineering checklist', 'Transfer challenge', 'Deeper review questions', 'Further study',
]);

function lessonSections(content) {
  const sections = {};
  let current = null;
  for (const line of content.split('\n')) {
    if (headings.has(line.trim())) {
      current = line.trim();
      sections[current] = [];
    } else if (current) {
      sections[current].push(line);
    }
  }
  return Object.fromEntries(
    Object.entries(sections).map(([name, lines]) => [name, lines.join('\n').trim()]),
  );
}

test('every published worked example runs and matches its expected output', async () => {
  const rows = JSON.parse(await readFile(new URL('../web/data/lessons.json', import.meta.url), 'utf8'));
  const pyodide = await loadPyodide();

  for (const [id, , , content] of rows) {
    const sections = lessonSections(content);
    assert.ok(sections['Worked example'], `${id} is missing a worked example`);
    assert.ok(sections['Expected output'], `${id} is missing expected output`);
    let stdout = '';
    let stderr = '';
    pyodide.setStdout({ batched: (line) => { stdout += line + '\n'; } });
    pyodide.setStderr({ batched: (line) => { stderr += line + '\n'; } });

    try {
      const result = await pyodide.runPythonAsync(sections['Worked example']);
      if (result && typeof result.destroy === 'function') result.destroy();
    } catch (error) {
      assert.fail(`${id} raised an error: ${error}`);
    }

    const normalize = (value) => value.replace(/\r\n/g, '\n').replace(/\n+$/, '');
    assert.equal(normalize(stdout), normalize(sections['Expected output']), `${id} output mismatch`);
    assert.equal(stderr, '', `${id} wrote unexpected output to stderr`);
  }
});
