import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { mergeLessonRows } from '../web/lib/lesson-catalog.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../web/data');

test('the quiz catalogue includes global and lesson-only assessments', async () => {
  const curriculum = JSON.parse(await readFile(path.join(root, 'curriculum.json'), 'utf8'));
  const catalog = [...curriculum.quiz_metadata, ...curriculum.lesson_only_quiz_metadata];
  assert.equal(catalog.length, 38);
  assert.equal(new Set(catalog.map((quiz) => quiz.id)).size, catalog.length);
  for (const quiz of catalog) {
    const questions = curriculum.quizzes[quiz.id] || curriculum.lesson_only_quizzes[quiz.id]?.questions;
    assert.ok(Array.isArray(questions) && questions.length > 0, `${quiz.id} has questions`);
  }
});

test('the bundled curriculum fills missing database lessons while database values take precedence', async () => {
  const seed = JSON.parse(await readFile(path.join(root, 'lessons.json'), 'utf8'));
  const bundled = seed.map(([id, title, description, content, order_num, premium, xp_reward]) => ({
    id, title, description, content, order_num, premium, xp_reward,
  }));
  const changedLesson = { id: bundled[0].id, title: 'Updated title' };
  const extraLesson = { ...bundled[0], id: 'database-only-lesson', order_num: 0 };

  const completeFallback = mergeLessonRows(bundled, []);
  assert.equal(completeFallback.length, bundled.length);
  for (const lesson of bundled) {
    assert.deepEqual(completeFallback.find((item) => item.id === lesson.id), lesson);
  }
  const merged = mergeLessonRows(bundled, [changedLesson, extraLesson]);

  assert.equal(merged.length, bundled.length + 1);
  const updated = merged.find((lesson) => lesson.id === changedLesson.id);
  assert.equal(updated.title, 'Updated title');
  assert.equal(updated.content, bundled[0].content);
  assert.equal(updated.order_num, bundled[0].order_num);
  assert.ok(merged.some((lesson) => lesson.id === bundled[1].id));
  assert.equal(merged[0].id, extraLesson.id);
});
