import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

test('the quiz catalogue includes global and lesson-only assessments', async () => {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../web/data/curriculum.json');
  const curriculum = JSON.parse(await readFile(root, 'utf8'));
  const catalog = [...curriculum.quiz_metadata, ...curriculum.lesson_only_quiz_metadata];
  assert.equal(catalog.length, 38);
  assert.equal(new Set(catalog.map((quiz) => quiz.id)).size, catalog.length);
  for (const quiz of catalog) {
    const questions = curriculum.quizzes[quiz.id] || curriculum.lesson_only_quizzes[quiz.id]?.questions;
    assert.ok(Array.isArray(questions) && questions.length > 0, `${quiz.id} has questions`);
  }
});
