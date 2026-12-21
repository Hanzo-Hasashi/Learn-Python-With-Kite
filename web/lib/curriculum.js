import curriculum from '../data/curriculum.json';
import lessonSeed from '../data/lessons.json';
import quizExpansion from '../data/quiz-expansions.json';
import challengeExpansion from '../data/challenge-expansions.json';
import { PAYMENTS_ENABLED } from './features.js';

export const modules = curriculum.modules;
export const lessonRows = lessonSeed.map(([id, title, description, content, order_num, premium, xp_reward]) => ({
  id, title, description, content, order_num, premium, xp_reward,
}));
export const moduleById = Object.fromEntries(modules.map((module) => [module.id, module]));
export const lessonModuleMap = curriculum.lesson_modules;
export const quizData = { ...curriculum.quizzes, ...quizExpansion.quizzes };
export const quizMetadata = [...curriculum.quiz_metadata, ...quizExpansion.quiz_metadata];
export const lessonOnlyQuizData = curriculum.lesson_only_quizzes;
export const lessonOnlyQuizMetadata = curriculum.lesson_only_quiz_metadata;
export const allQuizMetadata = [...quizMetadata, ...lessonOnlyQuizMetadata];
export const challengeData = { ...curriculum.challenges, ...challengeExpansion.challenges };
export const challengeMetadata = [...curriculum.challenge_metadata, ...challengeExpansion.challenge_metadata];

export function lessonPayload(row, progress = {}, premium = false) {
  const [moduleId, moduleLessonOrder] = lessonModuleMap[row.id] || ['python-foundations', row.order_num];
  const module = moduleById[moduleId] || moduleById['python-foundations'];
  const item = progress[row.id];
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    order: row.order_num,
    module_id: moduleId,
    module_title: module.title,
    module_order: module.order,
    module_lesson_order: moduleLessonOrder,
    premium: PAYMENTS_ENABLED ? row.premium : false,
    locked: PAYMENTS_ENABLED ? Boolean(row.premium && !premium) : false,
    completed: Boolean(item?.completed),
    started: Boolean(item && !item.completed),
  };
}

export function moduleIsLocked(moduleId, lessonRows) {
  if (!PAYMENTS_ENABLED) return false;
  const moduleLessons = lessonRows.filter((row) => lessonModuleMap[row.id]?.[0] === moduleId);
  return moduleLessons.length > 0 && moduleLessons.every((row) => row.premium);
}

export function quizQuestions(quizId) {
  return quizData[quizId] || lessonOnlyQuizData[quizId]?.questions || null;
}

export function quizInfo(quizId) {
  return quizMetadata.find((item) => item.id === quizId)
    || lessonOnlyQuizMetadata.find((item) => item.id === quizId)
    || null;
}

export function jsonError(status, detail, headers = {}) {
  return Response.json({ detail }, {
    status,
    headers: { 'Cache-Control': 'private, no-store', ...headers },
  });
}

/** Match Python's round-to-even behavior for the API's integer score fields. */
export function pythonRound(value) {
  const lower = Math.floor(value);
  const fraction = value - lower;
  if (fraction < 0.5) return lower;
  if (fraction > 0.5) return lower + 1;
  return lower % 2 === 0 ? lower : lower + 1;
}
