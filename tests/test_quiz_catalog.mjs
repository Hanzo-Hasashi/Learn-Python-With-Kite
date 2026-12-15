import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

test('the quiz catalogue includes global and lesson-only assessments', async () => {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../web/data/curriculum.json');
  const curriculum = JSON.parse(await readFile(root, 'utf8'));
  const expansionPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../web/data/quiz-expansions.json');
  const expansion = JSON.parse(await readFile(expansionPath, 'utf8'));
  const catalog = [...curriculum.quiz_metadata, ...curriculum.lesson_only_quiz_metadata, ...expansion.quiz_metadata];
  assert.equal(catalog.length, 50);
  assert.equal(new Set(catalog.map((quiz) => quiz.id)).size, catalog.length);
  for (const quiz of catalog) {
    const questions = curriculum.quizzes[quiz.id] || curriculum.lesson_only_quizzes[quiz.id]?.questions || expansion.quizzes[quiz.id];
    assert.ok(Array.isArray(questions) && questions.length > 0, `${quiz.id} has questions`);
    assert.equal(quiz.question_count, questions.length, `${quiz.id} metadata matches its questions`);
    for (const question of questions) {
      assert.ok(question.options.length >= 2, `${quiz.id} has answer choices`);
      assert.ok(Number.isInteger(question.answer) && question.answer >= 0 && question.answer < question.options.length, `${quiz.id} has a valid answer index`);
      assert.ok(question.explanation && question.explanation.length >= 30, `${quiz.id} explains the answer`);
    }
  }
});
