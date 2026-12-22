import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { test } from 'node:test';

const shell = await readFile(new URL('../web/index.html', import.meta.url), 'utf8');
const app = await readFile(new URL('../web/assets/app.js', import.meta.url), 'utf8');
const sw = await readFile(new URL('../web/sw.js', import.meta.url), 'utf8');

function routeDocuments() {
  const start = shell.indexOf('var DOCS=') + 'var DOCS='.length;
  const end = shell.indexOf(';\nvar f=document', start);
  assert.ok(start >= 'var DOCS='.length && end > start, 'embedded route documents are present');
  return JSON.parse(shell.slice(start, end));
}

test('shell and all embedded screen scripts parse, including polished launch markup', () => {
  for (const match of shell.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)) {
    if (match[1].trim()) new vm.Script(match[1], { filename: 'index.html:inline' });
  }

  const documents = routeDocuments();
  assert.equal(Object.keys(documents).length, 13);
  for (const [route, document] of Object.entries(documents)) {
    for (const match of document.matchAll(/<script>([\s\S]*?)<\/script>/g)) {
      if (match[1].trim()) new vm.Script(match[1], { filename: `${route}:inline` });
    }
  }

  const polishStart = shell.indexOf('function polishLaunch(html)');
  const polishEnd = shell.indexOf('\n}', polishStart) + 2;
  assert.ok(polishStart >= 0 && polishEnd > polishStart, 'launch transformer is present');
  const polishLaunch = new vm.Script(`(${shell.slice(polishStart, polishEnd)})`).runInNewContext();
  const polishedLaunch = polishLaunch(documents.launch);
  for (const match of polishedLaunch.matchAll(/<script>([\s\S]*?)<\/script>/g)) {
    if (match[1].trim()) new vm.Script(match[1], { filename: 'launch:polished-inline' });
  }
});

test('Playground Reset cancels running code and restores the starter state', () => {
  const start = app.indexOf('if (route === "playground" && target.id === "reset")');
  const end = app.indexOf('if (route === "challenge" && target.id === "run")', start);
  assert.ok(start >= 0 && end > start, 'Playground Reset handler is present');
  const resetHandler = app.slice(start, end);

  assert.match(resetHandler, /event\.stopImmediatePropagation\(\)/);
  assert.match(resetHandler, /currentRun\.resetRequested = true/);
  assert.match(resetHandler, /currentRun\.workerRun\.cancel\(\)/);
  assert.match(resetHandler, /resetEditor\.value = resetEditor\.defaultValue/);
  assert.match(resetHandler, /Run code to see output\./);
  assert.doesNotMatch(app, /if\s*\(resetDuringRun\)\s*resetDuringRun\.disabled\s*=\s*true/);
  assert.match(app, /if \(runState\.resetRequested\) return/);
});

test('public unauthenticated account actions do not wait for session restoration', () => {
  const start = app.indexOf('var sessionIndependentAuth = [');
  const end = app.indexOf(';', start);
  assert.ok(start >= 0 && end > start, 'independent authentication request list is present');
  const list = app.slice(start, end);
  for (const endpoint of [
    '/api/auth/login', '/api/auth/register', '/api/auth/password-reset',
    '/api/auth/password-reset/complete', '/api/auth/resend-verification',
    '/api/auth/recovery/exchange',
  ]) assert.ok(list.includes(endpoint), `${endpoint} should bypass initial session restoration`);
});

test('app route swaps do not add a fixed 120 ms blank-screen delay', () => {
  assert.match(shell, /requestAnimationFrame\(function\(\)\{var h=DOCS\[r\]/);
  assert.doesNotMatch(shell, /setTimeout\(function\(\)\{var h=DOCS\[r\]/);
});

test('service worker cache key tracks the current app bundle', () => {
  const appVersion = shell.match(/\/assets\/app\.js\?v=([^"']+)/)?.[1];
  assert.ok(appVersion, 'app bundle URL is versioned');
  assert.ok(sw.includes(`/assets/app.js?v=${appVersion}`), 'service worker precaches the current app bundle');
});

test('leaderboard refreshes periodically only while its route is active and visible', () => {
  const start = app.indexOf('function hydrateLeaderboard(doc, period)');
  const end = app.indexOf('function renderNotificationItems', start);
  assert.ok(start >= 0 && end > start, 'leaderboard hydration is present');
  const hydration = app.slice(start, end);
  assert.match(hydration, /window\.setInterval\(function\s*\(\)/);
  assert.match(hydration, /document\.visibilityState === "visible"/);
  assert.match(hydration, /isCurrentRouteDocument\(\)/);
  assert.match(hydration, /}, 30000\)/);
});

test('shared screen polish preserves keyboard focus and reduced-motion settings', () => {
  assert.match(shell, /\.phone button:focus-visible\{outline:3px solid/);
  assert.match(shell, /prefers-reduced-motion:reduce\).*\.go:hover/);
  assert.match(shell, /leaderboard.*nth-child\(1\).*#ffe58b/s);
  assert.match(shell, /progress.*\.bg:not\(\.off\)/s);
});

test('lesson path includes an accessible topic search and challenge layouts retain all controls', () => {
  assert.match(app, /kite-learning-search-status/);
  assert.match(app, /dataset\.searchText = \[lesson\.title, lesson\.description, module\.title\]/);
  assert.match(app, /row\.hidden = !matches \|\| !expanded/);
  assert.match(app, /kite-module-toggle/);
  assert.match(app, /setAttribute\("aria-expanded", String\(expanded\)\)/);
  assert.match(app, /heading\.dataset\.kiteBeforeSearch/);
  assert.match(app, /new doc\.defaultView\.Event\("input"/);
  assert.match(shell, /body\[data-kite-screen="challenge"\] #sc\{display:block;width:100%;max-width:none\}/);
  assert.match(shell, /body\[data-kite-screen="challenge"\] \.phone>\.top,body\[data-kite-screen="challenge"\] \.phone>\.scroll\{width:100%;max-width:none/);
  assert.match(shell, /body\[data-kite-screen="challenge"\] #q \.challenge-task\{max-width:74ch/);
  assert.match(shell, /body\[data-kite-screen="challenge"\] \.top h1\{min-width:0;overflow-wrap:anywhere/);
  assert.match(app, /function prepareChallengeActions\(doc\)/);
  assert.match(app, /actions\.appendChild\(run\)/);
  assert.match(app, /kite-challenge-output-title/);
  assert.match(app, /kite-challenge-hints-title/);
  assert.match(app, /kite-challenge-empty/);
  assert.match(app, /results\.replaceChildren\(failure\)/);
  assert.match(app, /if \(item\.stdout\)/);
  assert.match(app, /output\.textContent = item\.stdout/);
  assert.match(app, /errorOutput\.textContent = item\.stderr \|\| item\.error/);
  assert.match(app, /var caseCount = doc\.getElementById\("tc"\)/);
  assert.match(app, /var cases = caseCount && caseCount\.closest\("\.tc"\)/);
  assert.match(app, /var results = doc\.getElementById\("res"\)/);
  assert.match(app, /editorPanel\.append\(label, editor, actions\)/);
  assert.match(app, /outputPanel\.append\(cases, emptyState, results\)/);
  assert.match(app, /hintsPanel\.append\(hint, hintPanel\)/);
  assert.match(app, /sidebar\.append\(outputPanel, hintsPanel\)/);
  assert.match(app, /label\.textContent = "Your solution"/);
  const styleStart = app.indexOf('function ensureChallengeStyles(doc)');
  const styleEnd = app.indexOf('function prepareChallengeActions(doc)', styleStart);
  const challengeStyles = app.slice(styleStart, styleEnd);
  assert.doesNotMatch(challengeStyles, /position:\s*sticky/);
  assert.match(challengeStyles, /#ed\.ed\{display:block;width:100%;min-width:0;min-height:clamp/);
  assert.match(challengeStyles, /kite-challenge-editor-label\{[^}]*width:100%/);
  assert.match(app, /\.kite-challenge-layout\{display:grid;grid-template-columns:minmax\(0,1\.15fr\) minmax\(280px,\.85fr\)/);
  assert.match(app, /#res\{display:grid;gap:8px/);
  assert.match(shell, /body\[data-kite-screen="challenge"\] #sc\{display:block;width:100%;max-width:none\}/);
  assert.match(shell, /\.kite-content-picker\{position:relative/);
});

test('quiz dashboard stays inside the scrollable quiz region', () => {
  const start = app.indexOf('function renderQuizDashboard(doc, catalog, modules, challenges)');
  const end = app.indexOf('function hydrateQuizDashboard(doc)', start);
  assert.ok(start >= 0 && end > start, 'quiz dashboard renderer is present');
  const renderer = app.slice(start, end);
  assert.match(renderer, /var scrollRegion = doc\.getElementById\("sc"\)/);
  assert.match(renderer, /scrollRegion\.appendChild\(root\)/);
  assert.match(renderer, /scrollRegion\.style\.display = ""/);
  assert.doesNotMatch(renderer, /\["pb", "sc", "ft"\]/);
  assert.match(shell, /\.phone>\.scroll\{min-height:0;min-width:0;overscroll-behavior:contain\}/);
  assert.match(app, /\.kite-assessment-dashboard\{width:100%;max-width:1120px/);
});

test('long learning module titles and metadata use a full-width stacked alignment', () => {
  assert.match(app, /heading\.style\.cssText = "list-style:none;width:100%;min-width:0;padding:0;display:block"/);
  assert.match(app, /var expanded = Boolean\(module\.lessons && module\.lessons\.length\)/);
  assert.match(shell, /body\[data-kite-screen="learn"\] \.mods>li\.kite-module-heading\{width:100%;min-width:0/);
  assert.match(shell, /\.kite-module-title\{display:block;min-width:0;font-size:clamp/);
  assert.match(shell, /\.kite-module-lessons-group\[hidden\]\{display:none!important\}/);
  assert.match(shell, /body\[data-kite-screen="learn"\] \.phone>\.top,body\[data-kite-screen="learn"\] \.phone>\.scroll\{width:100%;max-width:none\}/);
  assert.match(shell, /body\[data-kite-screen="learn"\] \.phone>\.top\{padding-left:clamp\(24px,4vw,56px\);padding-right:clamp\(24px,4vw,56px\)\}/);
});

test('flagship design system, 4-stage Python roadmap, and interactive Lesson Studio are wired cleanly', async () => {
  const premiumCss = await readFile(new URL('../web/assets/kite-premium.css', import.meta.url), 'utf8');
  const curriculum = JSON.parse(await readFile(new URL('../web/data/curriculum.json', import.meta.url), 'utf8'));
  const cssVersion = shell.match(/\/assets\/kite-premium\.css\?v=([^"']+)/)?.[1];
  assert.ok(cssVersion, 'kite-premium.css is versioned in shell');
  assert.ok(sw.includes(`/assets/kite-premium.css?v=${cssVersion}`), 'service worker precaches kite-premium.css');
  assert.ok(premiumCss.includes('.kp-roadmap-grid') && premiumCss.includes('.kp-inline-lab') && premiumCss.includes('.kp-tok-kw'));

  // Parse app.js with vm.Script to guarantee zero syntax errors
  new vm.Script(app, { filename: 'web/assets/app.js' });

  // Verify PYTHON_STAGES covers all 12 curriculum modules with zero gaps
  const stagesMatch = app.match(/var PYTHON_STAGES = (\[[\s\S]*?\n\s*\]);/);
  assert.ok(stagesMatch, 'PYTHON_STAGES roadmap definition is present');
  const stages = new vm.Script(`(${stagesMatch[1]})`).runInNewContext();
  assert.equal(stages.length, 4);
  const coveredModules = new Set(stages.flatMap((s) => s.modules));
  for (const mod of curriculum.modules) {
    assert.ok(coveredModules.has(mod.id), `module ${mod.id} is mapped to a Python mastery stage`);
  }

  // Verify stage filter pills, syntax highlighter, and inline Lesson Studio runner exist
  assert.match(app, /kp-stage-filters/);
  assert.match(app, /function renderHighlightedPython\(doc, code\)/);
  assert.match(app, /function createCodeFrame\(doc, filename, codeText, allowCopy\)/);
  assert.match(app, /id = "kp-inline-lab"/);
  assert.match(app, /Peek expected output/);
  assert.match(app, /kp-deep-dive/);
});

test('single-UI zero-FOUC rendering, contrast safety, Quick Access routes, and fast API caching are enforced', async () => {
  const premiumCss = await readFile(new URL('../web/assets/kite-premium.css', import.meta.url), 'utf8');
  const docs = routeDocuments();

  // Synchronous CSS injection eliminates FOUC & extra CSS network round-trips per route
  assert.match(shell, /function getPremiumCss\(\)/);
  assert.match(shell, /var prem=getPremiumCss\(\)/);
  assert.match(shell, /navigateTo\(r,false,r==="quiz"&&cur!=="lesson"\)/);

  // Legacy prototype scripts must not render fake UIs or intercept challenge keys inside iframe
  assert.match(docs.notifications, /if\(window===parent\)draw\(\)/);
  assert.match(docs.progress, /if\(window===parent\)show\(initTab\)/);
  assert.match(docs.challenge, /if\(window===parent\)\{\n\$\("run"\)\.onclick=check;/);
  assert.match(docs.quiz, /id="pb" style="display:none"/);
  assert.match(docs.quiz, /id="ft" style="display:none"/);

  // Home Quick Access includes Playground + Challenges + Quizzes + Leaderboard + Profile
  assert.match(docs.home, /data-t="Playground"/);
  assert.match(docs.home, /"Playground":"playground"/);

  // Challenge & Playground permanent dark IDE screens are excluded from light canvas override
  assert.match(premiumCss, /body\[data-kite-screen\]:not\(\[data-kite-screen="launch"\]\):not\(\[data-kite-screen="challenge"\]\):not\(\[data-kite-screen="playground"\]\)/);

  // Client-side API caching, deduplication, invalidation, idle prefetch, and synchronous Challenge prep
  assert.match(app, /function clearApiCache\(\)/);
  assert.match(app, /function isCacheableApiGet\(path\)/);
  assert.match(app, /function prefetchCurriculum\(\)/);
  assert.match(app, /if \(route === "challenge"\) \{\s*ensureChallengeStyles\(doc\);\s*prepareChallengeActions\(doc\);/);
  assert.doesNotMatch(app, /Coding practice · sign in to run/);

  // Trophies require sign-in (guests earn 0 trophies locally) and Progress mounts cleanly on data arrival
  assert.match(docs.progress, /window\.kiteShowProgressTab=function/);
  assert.match(app, /typeof doc\.defaultView\.kiteShowProgressTab === "function"/);
  assert.match(app, /id: "first-lesson", name: "First Lesson", description: "Complete a lesson\.", earned: false/);
  assert.match(app, /id: "quiz-master", name: "Quiz Master", description: "Score at least 80% on a quiz\.", earned: false/);
  assert.match(app, /Sign in to unlock trophies/);
  assert.match(app, /Sign in for XP & trophies/);
});
