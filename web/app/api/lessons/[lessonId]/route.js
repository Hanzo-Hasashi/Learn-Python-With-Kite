import { db } from '../../../../lib/db.js';
import { authJsonError, applyAuthRefresh, authError, currentUser, premiumEntitled } from '../../../../lib/auth.js';
import { hasAuthCredential } from '../../../../lib/request-auth.js';
import { jsonError, lessonModuleMap, lessonRows, moduleById } from '../../../../lib/curriculum.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request, { params }) {
  const { lessonId } = await params;
  try {
    const requestUrl = new URL(request.url);
    const localPreview = process.env.NODE_ENV !== 'production'
      && ['localhost', '127.0.0.1', '[::1]'].includes(requestUrl.hostname)
      && requestUrl.searchParams.get('preview') === '1';
    const auth = hasAuthCredential(request) ? await currentUser(request) : null;
    const user = auth?.user || null;
    const premiumAccess = user ? await premiumEntitled(user.id) : false;
    const databaseRows = user
      ? await db()`select id, title, description, content, order_num, premium, xp_reward
                  from lessons where id = ${lessonId} limit 1`
      : [];
    const bundledLesson = lessonRows.find((item) => item.id === lessonId);
    const lesson = databaseRows[0] || (bundledLesson ? {
      id: bundledLesson.id,
      title: bundledLesson.title,
      description: bundledLesson.description,
      content: bundledLesson.content,
      order_num: bundledLesson.order_num,
      premium: bundledLesson.premium,
      xp_reward: bundledLesson.xp_reward,
    } : undefined);
    if (!lesson) return authJsonError(request, 404, 'Lesson not found.');
    const previewOnly = Boolean(lesson.premium && !premiumAccess && localPreview);
    if (lesson.premium && !premiumAccess && !localPreview) return authJsonError(request, 402, 'This lesson is part of Kite Premium.', {
      'X-Kite-Entitlement': 'premium',
    });
    const [moduleId, moduleLessonOrder] = lessonModuleMap[lesson.id]
      || ['python-foundations', lesson.order_num];
    const module = moduleById[moduleId] || moduleById['python-foundations'];
    const response = Response.json({
      id: lesson.id,
      title: lesson.title,
      description: lesson.description,
      content: lesson.content,
      module_id: moduleId,
      module_title: module.title,
      module_lesson_order: moduleLessonOrder,
      xp_reward: lesson.xp_reward,
      preview_only: previewOnly,
    }, { headers: { 'Cache-Control': 'private, no-store' } });
    return applyAuthRefresh(request, response, auth);
  } catch (error) {
    if (hasAuthCredential(request) && error?.status) return authError(error, request);
    return authJsonError(request, 503, 'The service is temporarily unavailable. Please try again shortly.');
  }
}
