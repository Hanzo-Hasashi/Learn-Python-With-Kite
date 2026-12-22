(function () {
  "use strict";
  var frame = document.getElementById("f");
  var tokenKey = "kite.accessToken";
  var refreshKey = "kite.refreshToken";
  var pendingPlanKey = "kite.pendingSubscriptionPeriod";
  var mobileMoneyPaymentKey = "kite.mobileMoneyPaymentId";
  var mobileMoneyIdempotencyKey = "kite.mobileMoneyIdempotencyKey";
  var subscriptionRegistrationIdKey = "kite.subscriptionRegistrationId";
  var subscriptionRegistrationAccessKey = "kite.subscriptionRegistrationAccessKey";
  var subscriptionRegistrationIdempotencyKey = "kite.subscriptionRegistrationIdempotencyKey";
  var subscriptionPaymentIdempotencyKey = "kite.subscriptionPaymentIdempotencyKey";
  var subscriptionReturnKey = "kite.subscriptionReturn";
  var googleVerifierKey = "kite.googleCodeVerifier";
  var recoveryVerifierKey = "kite.recoveryCodeVerifier";
  var recoveryTokenKey = "kite.passwordResetToken";
  var recoveryErrorKey = "kite.passwordResetError";
  var authDestinationKey = "kite.authDestination";
  var authModeKey = "kite.authMode";
  var rememberMeKey = "kite.rememberMe";
  var guestProgressKey = "kite.guestProgress.v1";
  var guestNotificationsKey = "kite.guestNotifications.v1";
  var guestAnnouncementsKey = "kite.guestAnnouncements.v1";
  var guestReminderKey = "kite.guestReminderDay.v1";
  var pendingPlaygroundCodeKey = "kite.pendingPlaygroundCode";
  var playgroundCodeKey = "kite.playgroundCode";
  var playgroundOutputKey = "kite.playgroundOutput";
  var savedPlaygroundCodeKey = "kite.playgroundSavedCode";
  var playgroundReturnContextKey = "kite.playgroundReturnContext";
  var pendingChallengeCodeKey = "kite.pendingChallengeCode";
  var pendingQuizAnswersKey = "kite.pendingQuizAnswers";
  var pendingQuizIndexKey = "kite.pendingQuizIndex";
  var pendingQuizDraftIdKey = "kite.pendingQuizDraftId";
  var pendingQuizSubmissionIdKey = "kite.pendingQuizSubmissionId";
  var quizEntryModeKey = "kite.quizEntryMode";
  var lessonQuizContextKey = "kite.lessonQuizContext";
  var completedQuizResultKey = "kite.completedQuizResult";
  var guestQuizAttemptsKey = "kite.guestQuizAttempts.v1";
  var quizDraftsKey = "kite.quizDrafts.v1";
  var pythonRuntimeTimeout = 120000;
  var pythonExecutionTimeout = 60000;
  var launchViews = ["sign-up", "log-in", "reset", "welcome", "done"];
  var knownRoutes = ["about", "challenge", "home", "launch", "leaderboard", "learn", "lesson",
    "notifications", "playground", "preferences", "profile", "progress", "quiz"];
  var refreshInFlight = null;
  var authRestoration = null;
  var authRestorationSettled = false;
  var authStateVersion = 0;
  var authUser = null;
  var authCsrf = "";
  var logoutInFlight = false;
  var busy = false;
  var oauthCallbackStarted = false;
  var activePlaygroundRun = null;
  var pythonWorker = null;
  var activePythonWorkerRequest = null;
  var queuedPythonWorkerRequests = [];
  var pythonRuntimeWarm = false;
  var pythonRuntimeWarmup = null;
  var routeUser = null;
  var shellUserRequest = null;
  var playgroundShortcutRequested = false;

  function routeKeyFromHash(hashValue) {
    var raw = (hashValue || "").replace(/^#/, "");
    var queryIndex = raw.indexOf("?");
    return queryIndex >= 0 ? raw.slice(0, queryIndex) : raw;
  }

  function setBackendStatus(state, message, retry) {
    if (typeof window.kiteSetBackendStatus === "function") {
      window.kiteSetBackendStatus(state, message, retry);
    }
  }
  function showSessionFailure(error) {
    var starting = Boolean(error && (
      error.timedOut || [502, 503, 504].indexOf(error.status) >= 0
    ));
    setBackendStatus(
      starting ? "starting" : "unavailable",
      starting
        ? "The Kite service may be starting or temporarily unavailable. Your account data has not been loaded."
        : "Kite is temporarily unavailable. Your account data has not been loaded; check your connection and try again.",
      function () { window.location.reload(); }
    );
  }
  function ensurePlaygroundShortcut(route) {
    if (playgroundShortcutRequested ||
        ["learn", "lesson", "challenge", "quiz"].indexOf(route) < 0) return;
    playgroundShortcutRequested = true;

    var stylesheet = document.createElement("link");
    stylesheet.rel = "stylesheet";
    stylesheet.href = "/assets/playground-shortcut.css?v=playground-shortcut-3";
    function loadShortcutScript() {
      var script = document.createElement("script");
      script.src = "/assets/playground-shortcut.js?v=playground-shortcut-2";
      script.async = false;
      script.onerror = function () {
        console.warn("Could not load the Playground shortcut.");
      };
      document.body.appendChild(script);
    }
    stylesheet.onload = loadShortcutScript;
    stylesheet.onerror = function () {
      console.warn("Could not load the Playground shortcut styles.");
      loadShortcutScript();
    };
    document.head.appendChild(stylesheet);
  }
  window.kiteEnsurePlaygroundShortcut = ensurePlaygroundShortcut;
  ensurePlaygroundShortcut(routeKeyFromHash(window.location.hash));

  function token() {
    return authUser ? "cookie-session" : null;
  }
  // The account actions live in two places: the single mobile Menu sheet (#pn) and the desktop/tablet
  // sidebar (#desk-nav).
  function setMoreMenuAuthState(authenticated, screenDoc) {
    [document.getElementById("pn"), document.getElementById("desk-nav")].forEach(function (menu) {
      if (!menu) return;
      var guestActionDisplay = authenticated === null || authenticated ? "none" : "";
      Array.prototype.forEach.call(menu.querySelectorAll(".kite-menu-sign-in, .kite-menu-exit-guest"),
        function (button) { button.style.display = guestActionDisplay; });
      var logOut = menu.querySelector("button.out");
      if (logOut) logOut.style.display = authenticated === true ? "" : "none";
    });
    var who = document.getElementById("kite-pn-who");
    if (who && authenticated === false) {
      var avatar = who.querySelector(".av");
      var name = who.querySelector("b");
      var detail = who.querySelector("small");
      if (avatar) avatar.textContent = "G";
      if (name) name.textContent = "Guest";
      if (detail) detail.textContent = "Progress is stored on this device";
    }
  }
  function ensureMoreMenuActions() {
    var menu = document.getElementById("pn");
    if (!menu) return;
    var icon = menu.querySelector("button:not(.out) svg");
    [
      { className: "kite-menu-sign-in", label: "Sign In" },
      { className: "kite-menu-exit-guest", label: "Exit Guest Mode" }
    ].forEach(function (action) {
      if (menu.querySelector("." + action.className)) return;
      var button = document.createElement("button");
      button.className = action.className;
      button.setAttribute("data-r", "launch");
      var label = document.createElement("span");
      label.textContent = action.label;
      button.appendChild(label);
      if (icon) button.appendChild(icon.cloneNode(true));
      var logOut = menu.querySelector("button.out");
      menu.insertBefore(button, logOut || null);
    });
  }
  function navigate(route, replace) {
    if (launchViews.indexOf(route) >= 0) {
      if (window.location.hash !== "#" + route) window.location.hash = "#" + route;
      return;
    }
    var preservingLessonQuiz = route === "playground" && sessionStorage.getItem(lessonQuizContextKey);
    if (route !== "quiz" && route !== "challenge" && route !== "lesson" && !preservingLessonQuiz) {
      sessionStorage.removeItem(quizEntryModeKey);
    }
    if (typeof window.kiteNavigate === "function") window.kiteNavigate(route, replace);
    else window.location.hash = "#" + route;
  }
  function refreshVisibleNotificationBadge(doc) {
    if (typeof window.kiteRefreshNotifications === "function") {
      window.kiteRefreshNotifications(doc);
    }
  }
  var apiCache = {};
  var apiInFlight = {};
  var apiCacheTtlMs = 60000;
  var curriculumPrefetched = false;
  function clearApiCache() {
    apiCache = {};
    apiInFlight = {};
    curriculumPrefetched = false;
  }
  function isCacheableApiGet(path) {
    if (!path || path.indexOf("preview=1") >= 0) return false;
    return /^\/api\/(?:modules|lessons|challenges|quizzes|progress|leaderboard|notifications\/updates)(?:\/|\?|$)/.test(path);
  }
  function clearAuthTokens() {
    authStateVersion += 1;
    clearApiCache();
    sessionStorage.removeItem(tokenKey);
    sessionStorage.removeItem(refreshKey);
    sessionStorage.removeItem(rememberMeKey);
    authUser = null;
    authCsrf = "";
    authRestoration = Promise.resolve(null);
    setMoreMenuAuthState(false);
  }
  function rememberChoice(doc, form) {
    var checkbox = form ? form.querySelector('input[name="remember_me"]') : null;
    if (!checkbox) {
      var choices = doc.querySelectorAll('input[name="remember_me"]');
      for (var index = 0; index < choices.length; index += 1) {
        if (choices[index].getClientRects().length) {
          checkbox = choices[index];
          break;
        }
      }
    }
    return Boolean(checkbox && checkbox.checked);
  }
  function acceptAuthSession(data, expectedVersion) {
    if (expectedVersion !== undefined && expectedVersion !== authStateVersion) return authUser;
    var previousId = authUser && authUser.id;
    var nextUser = data && data.user ? data.user : null;
    var nextId = nextUser && nextUser.id;
    if (previousId !== nextId) clearApiCache();
    authUser = nextUser;
    authCsrf = data && data.csrf_token ? data.csrf_token : "";
    setMoreMenuAuthState(Boolean(authUser));
    setBackendStatus("ready", "");
    return authUser;
  }
  var sessionRequestTimeout = 25000;
  var defaultRequestTimeout = 20000;
  function apiUrl(path) {
    return String(window.KITE_API_BASE || "").replace(/\/+$/, "") + path;
  }
  // fetch() against the configured API origin with an upper time bound, so an unreachable or
  // stalled backend produces a clear error instead of leaving screens waiting indefinitely.
  function apiFetch(path, options, timeoutMs, maxAttempts) {
    maxAttempts = maxAttempts || 2;
    function attempt(attemptNumber) {
      var controller = typeof AbortController !== "undefined" ? new AbortController() : null;
      var timeoutId;
      var settings = Object.assign({ credentials: "include" }, options || {});
      if (typeof navigator !== "undefined" && navigator.onLine === false) {
        var offline = new Error("Please check your internet connection and try again.");
        offline.networkFailure = true;
        offline.status = 0;
        return Promise.reject(offline);
      }
      if (controller) settings.signal = controller.signal;
      var request = fetch(apiUrl(path), settings).catch(function (cause) {
        var failure = new Error("Kite couldn't reach its server. Check your connection and try again.");
        failure.networkFailure = true;
        failure.cause = cause;
        throw failure;
      });
      if (!timeoutMs) {
        return request;
      }
      var timedOut = new Promise(function (resolve, reject) {
        timeoutId = setTimeout(function () {
          if (controller) controller.abort();
          var failure = new Error("Kite took too long to respond. Check your connection and try again.");
          failure.timedOut = true;
          reject(failure);
        }, timeoutMs);
      });
      return Promise.race([request, timedOut]).finally(function () { clearTimeout(timeoutId); })
        .then(function (response) {
          var method = (options && options.method || "GET").toUpperCase();
          if (attemptNumber < maxAttempts && method === "GET" &&
              [502, 503, 504].indexOf(response.status) >= 0) {
            return new Promise(function (resolve) { setTimeout(resolve, 1000); })
              .then(function () { return attempt(attemptNumber + 1); });
          }
          return response;
        })
        .catch(function (error) {
          var method = (options && options.method || "GET").toUpperCase();
          if (attemptNumber < maxAttempts && method === "GET" &&
              (error.networkFailure || error.timedOut)) {
            return new Promise(function (resolve) { setTimeout(resolve, 750); })
              .then(function () { return attempt(attemptNumber + 1); });
          }
          throw error;
        });
    }
    return attempt(1);
  }
  function restoreAuthentication() {
    if (authRestoration) return authRestoration;
    setBackendStatus("auth-restoring", "Checking your saved session...");
    var restorationVersion = authStateVersion;
    var slowSessionTimer = window.setTimeout(function () {
      if (restorationVersion === authStateVersion) {
        setBackendStatus(
          "starting",
          "Kite is taking longer than usual to respond. The service may be starting; your account data has not been loaded.",
          function () { window.location.reload(); }
        );
      }
    }, 8000);
    function fetchCurrentSession() {
      if (restorationVersion !== authStateVersion) return Promise.resolve(authUser);
      return apiFetch("/api/auth/session", { method: "GET" }, sessionRequestTimeout, 1)
        .then(function (response) { return responseData(response, "/api/auth/session"); }).then(function (data) {
        return acceptAuthSession(data, restorationVersion);
      });
    }
    var legacyAccessToken = sessionStorage.getItem(tokenKey);
    var legacyRefreshToken = sessionStorage.getItem(refreshKey);
    function clearLegacyTokens() {
      sessionStorage.removeItem(tokenKey);
      sessionStorage.removeItem(refreshKey);
      sessionStorage.removeItem(rememberMeKey);
    }
    if (legacyAccessToken || legacyRefreshToken) {
      var migration = apiFetch("/api/auth/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          access_token: legacyAccessToken || null,
          refresh_token: legacyRefreshToken,
          remember_me: sessionStorage.getItem(rememberMeKey) === "true"
        })
      }, sessionRequestTimeout).then(function (response) { return responseData(response, "/api/auth/session"); }).then(function (data) {
        clearLegacyTokens();
        return acceptAuthSession(data, restorationVersion);
      }).catch(function (error) {
        if (error.status !== 401) throw error;
        clearLegacyTokens();
        return null;
      });
      authRestoration = migration.then(function (restored) {
        return restored || fetchCurrentSession();
      }).catch(function (error) {
        if (restorationVersion !== authStateVersion) return authUser;
        if (error.status === 401) {
          clearAuthTokens();
          setBackendStatus("ready", "");
          return null;
        }
        showSessionFailure(error);
        throw error;
      });
    } else {
      authRestoration = fetchCurrentSession().catch(function (error) {
        if (restorationVersion !== authStateVersion) return authUser;
        if (error.status === 401) {
          clearAuthTokens();
          setBackendStatus("ready", "");
          return null;
        }
        showSessionFailure(error);
        throw error;
      });
    }
    authRestoration = authRestoration.finally(function () {
      authRestorationSettled = true;
      window.clearTimeout(slowSessionTimer);
    });
    return authRestoration;
  }
  function signInForRoute(route) {
    if (knownRoutes.indexOf(route) >= 0) sessionStorage.setItem(authDestinationKey, route);
    sessionStorage.setItem(authModeKey, "login");
    navigate("log-in");
  }
  function kiteApiMessage(status, code, detail, operation) {
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      return "Please check your internet connection and try again.";
    }
    if (status === 429) return "Too many attempts. Please wait a little while and try again.";
    if (status === 0) return "Please check your internet connection and try again.";
    var lowerDetail = String(detail || "").toLowerCase();
    if (status === 401) {
      if (operation.indexOf("/api/auth/logout") === 0) {
        return "We couldn't complete sign-out. Please try again.";
      }
      if (operation.indexOf("/api/auth/login") === 0 ||
          lowerDetail.indexOf("email or password") >= 0) {
        return "We couldn't sign you in. Please check your details and try again.";
      }
      if (operation.indexOf("/api/auth/password-reset") === 0 ||
          lowerDetail.indexOf("reset") >= 0 || lowerDetail.indexOf("expired") >= 0) {
        return "This link is invalid or expired. Request a new email and try again.";
      }
      return "Your session has expired. Please sign in again to continue.";
    }
    if (status === 403) return "This action is not allowed. Please review the details and try again.";
    if (status === 404) {
      if (operation.indexOf("/api/lessons") === 0) return "We couldn't find that lesson. It may no longer be available.";
      if (operation.indexOf("/api/quizzes") === 0) return "We couldn't find that quiz. It may no longer be available.";
      return "We couldn't find the requested information.";
    }
    if (status === 409) return "We couldn't complete that action. It may already be in progress.";
    if (status === 402) return "This feature requires Kite Premium.";
    if (status === 422) {
      if (lowerDetail.indexOf("zambian") >= 0) return "Enter a valid Zambian mobile-money number.";
      if (lowerDetail.indexOf("stronger password") >= 0) return "Choose a stronger password and try again.";
      return "Please check the submitted details and try again.";
    }
    if (status === 503 || status === 504 || code === "service_unavailable" || code === "database_unavailable") {
      if (operation.indexOf("/api/auth/logout") === 0) return "We couldn't complete sign-out. Please try again.";
      if (operation.indexOf("/api/auth/password-reset") === 0) return "Password recovery is temporarily unavailable. Please try again shortly.";
      if (operation.indexOf("/api/playground") === 0) return "We couldn't save Playground progress right now. Please try again shortly.";
      if (operation.indexOf("/api/auth") === 0) return "Authentication is temporarily unavailable. Please try again shortly.";
      if (operation.indexOf("/api/plans") === 0 || operation.indexOf("/api/subscription") === 0 ||
          operation.indexOf("/api/payment") === 0) return "We couldn't complete or verify the payment right now. Please try again.";
      if (operation.indexOf("/api/lessons") === 0 || operation.indexOf("/api/modules") === 0) {
        return "We couldn't load your lessons right now. Please try again.";
      }
      if (operation.indexOf("/api/quizzes") === 0) return "We couldn't load this quiz right now. Please try again shortly.";
      if (operation.indexOf("/api/progress") === 0) return "We couldn't save or load your progress right now. Please try again.";
      if (operation.indexOf("/api/leaderboard") === 0) return "We couldn't load the leaderboard right now. Please try again.";
      if (operation.indexOf("/api/me") === 0 || operation.indexOf("/api/settings") === 0) {
        return "We couldn't update or load your account right now. Please try again.";
      }
      return "We couldn't complete that action. Please try again shortly.";
    }
    if (operation.indexOf("/api/auth/logout") === 0 && status >= 500) {
      return "We couldn't complete sign-out. Please try again.";
    }
    if (operation.indexOf("/api/progress") === 0 && status >= 500) {
      return "Your progress couldn't be saved. Please try again.";
    }
    if ((operation.indexOf("/api/subscription") === 0 || operation.indexOf("/api/payment") === 0) && status >= 500) {
      return "We couldn't complete or verify the payment right now. Please try again.";
    }
    if (status >= 500) return "We couldn't complete that action. Please try again shortly.";
    if (status === 400) {
      if (operation.indexOf("/api/auth/register") === 0) return "We couldn't complete registration. Review the details and try again.";
      if (operation.indexOf("/api/auth/password-reset") === 0) return "We couldn't reset your password. Request a new reset link and try again.";
      if (operation.indexOf("/api/payment") === 0 || operation.indexOf("/api/subscription") === 0) {
        return "We couldn't complete or verify the payment. Please review the details and try again.";
      }
    }
    return "We couldn't complete that action. Please try again.";
  }

  function responseData(response, operation) {
    return response.json().catch(function () {
      return {
        detail: "We couldn't complete that action. Please try again.",
      };
    }).then(function (data) {
      var detail = data && data.detail;
      var errorInfo = data && data.error;
      var code = errorInfo && errorInfo.code;
      if (Array.isArray(detail)) {
        detail = detail.map(function (item) { return item && item.msg; }).filter(Boolean).join(" ");
      } else if (detail && typeof detail !== "string") {
        detail = detail.message;
      }
      if (!response.ok) {
        var safeMessage = kiteApiMessage(response.status, code, detail, operation || "");
        var error = new Error(safeMessage);
        error.status = response.status;
        error.code = code || "";
        error.requestId = errorInfo && errorInfo.request_id ? errorInfo.request_id : "";
        if (response.status >= 500 || code === "service_unavailable" || code === "database_unavailable") {
          console.error("Kite API request failed.", {
            operation: operation || "",
            status: response.status,
            code: error.code,
            requestId: error.requestId,
          });
        }
        throw error;
      }
      return data;
    });
  }
  function refreshSession() {
    if (refreshInFlight) return refreshInFlight;
    var sessionVersion = authStateVersion;
    refreshInFlight = apiFetch("/api/auth/session", { method: "GET" }, sessionRequestTimeout)
      .then(function (response) { return responseData(response, "/api/auth/session"); }).then(function (data) {
        return acceptAuthSession(data, sessionVersion);
      }).then(function (user) {
      if (!user) throw new Error("Your session has expired. Sign in again.");
    }).catch(function (error) {
      if (error.status === 400 || error.status === 401) clearAuthTokens();
      throw error;
    }).finally(function () { refreshInFlight = null; });
    return refreshInFlight;
  }
  function api(path, body, method, extraHeaders) {
    if (logoutInFlight && path !== "/api/auth/logout") {
      return Promise.reject(new Error("Kite is signing you out. Please wait."));
    }
    var requestMethod = (method || (body ? "POST" : "GET")).toUpperCase();
    var invalidatesCurriculumCache = requestMethod !== "GET" &&
      path.indexOf("/api/notifications/") !== 0 &&
      path !== "/api/playground/result";
    if (invalidatesCurriculumCache) {
      clearApiCache();
    }
    var cacheable = requestMethod === "GET" && !extraHeaders && isCacheableApiGet(path);
    var cacheKey = (authUser ? "u:" + authUser.id + ":" : "g:") + path;
    if (cacheable) {
      var cached = apiCache[cacheKey];
      if (cached && (Date.now() - cached.at) < apiCacheTtlMs) {
        return Promise.resolve(JSON.parse(cached.raw));
      }
      if (apiInFlight[cacheKey]) {
        return apiInFlight[cacheKey].then(function (raw) { return JSON.parse(raw); });
      }
    }
    var sessionIndependentAuth = [
      "/api/auth/login",
      "/api/auth/register",
      "/api/auth/password-reset",
      "/api/auth/password-reset/complete",
      "/api/auth/resend-verification",
      "/api/auth/recovery/exchange"
    ].indexOf(path) >= 0 || path.indexOf("/api/auth/google/") === 0;
    var requestTimeout = sessionIndependentAuth ? 30000 : defaultRequestTimeout;
    function send(retried) {
      var headers = { "Content-Type": "application/json" };
      Object.keys(extraHeaders || {}).forEach(function (name) {
        headers[name] = extraHeaders[name];
      });
      if (token() && authCsrf && (method || (body ? "POST" : "GET")) !== "GET") {
        headers["X-Kite-CSRF"] = authCsrf;
      }
      var fetchOptions = {
        method: method || (body ? "POST" : "GET"),
        headers: headers,
        body: body ? JSON.stringify(body) : undefined
      };
      if (path === "/api/auth/logout") fetchOptions.cache = "no-store";
      var request = apiFetch(path, fetchOptions, requestTimeout);
      return request
        .then(function (response) {
          var isAuthRequest = path.indexOf("/api/auth/") === 0;
          if (response.status === 401 && !retried && token() && !isAuthRequest) {
            return refreshSession().then(function () { return send(true); });
          }
          if (response.status === 401 && !retried && token() && !isAuthRequest) {
            clearAuthTokens();
          }
          return responseData(response, path);
        });
    }
    var canReadBeforeAuth = requestMethod === "GET" &&
      !sessionStorage.getItem(tokenKey) && !sessionStorage.getItem(refreshKey);
    // Public curriculum reads can start while a stored session is being restored.
    // A stale bearer token is handled by the existing 401 refresh-and-retry path.
    var canReadCurriculumEarly = requestMethod === "GET" &&
      /^\/api\/(?:lessons|modules|challenges|quizzes)(?:\/|\?|$)/.test(path) &&
      (!sessionStorage.getItem(refreshKey) || Boolean(token()));
    var ready = sessionIndependentAuth || canReadBeforeAuth || canReadCurriculumEarly
      ? Promise.resolve() : (authRestoration || Promise.resolve());
    var execPromise = ready.catch(function () { return null; })
      .then(function () { return send(false); });
    if (!cacheable) return execPromise;
    var cachedPromise = execPromise.then(function (data) {
      var raw = JSON.stringify(data);
      apiCache[cacheKey] = { at: Date.now(), raw: raw };
      return raw;
    });
    apiInFlight[cacheKey] = cachedPromise;
    cachedPromise.catch(function () {}).finally(function () {
      if (apiInFlight[cacheKey] === cachedPromise) delete apiInFlight[cacheKey];
    });
    return cachedPromise.then(function (raw) { return JSON.parse(raw); });
  }
  function prefetchCurriculum() {
    if (curriculumPrefetched) return;
    curriculumPrefetched = true;
    var schedule = window.requestIdleCallback || function (cb) { return window.setTimeout(cb, 500); };
    schedule(function () {
      api("/api/modules").catch(function () {}).then(function () {
        if (!token()) {
          api("/api/challenges").catch(function () {});
          api("/api/quizzes").catch(function () {});
        }
      });
    });
  }
  function tell(doc, text, isError) {
    var target = doc.getElementById("kite-verification-status") ||
      doc.getElementById("err") || doc.getElementById("toast") || doc.getElementById("out");
    if (!target) {
      var body = doc.getElementById("sbody");
      if (!body) return;
      target = doc.createElement("p");
      target.className = "err";
      target.setAttribute("role", "alert");
      body.insertBefore(target, body.firstChild);
    }
    target.textContent = text;
    if (target.classList.contains("err")) target.className = isError ? "err on" : "err ok";
  }
  function showContentUnavailable(doc, target, resource, retry, error) {
    console.error("Could not load the " + resource + ".", error);
    if (!target) {
      tell(doc, "The " + resource + " could not be loaded. Check your connection to Kite and try again.", true);
      return;
    }
    target.textContent = "";
    var notice = doc.createElement(target.tagName === "OL" || target.tagName === "UL" ? "li" : "section");
    notice.setAttribute("role", "alert");
    notice.style.cssText = "margin:16px;padding:16px;border:1px solid var(--line,#dbe4f3);border-radius:14px;background:var(--card,#fff);color:var(--ink,#17233d)";
    var message = doc.createElement("p");
    if (error && error.status === 404) {
      message.textContent = "We couldn't find that " + resource + ". It may no longer be available.";
    } else if (error && error.networkFailure) {
      message.textContent = "We're having trouble connecting. Please check your internet connection and try again.";
    } else if (error && (error.status === 503 || error.status === 504 || error.timedOut)) {
      if (/progress/i.test(resource)) message.textContent = "Your progress couldn't be loaded. Please try again.";
      else if (/leaderboard/i.test(resource)) message.textContent = "We couldn't load the leaderboard right now. Please try again.";
      else if (/quiz/i.test(resource) || /assessment/i.test(resource)) message.textContent = "We couldn't load this quiz right now. Please try again shortly.";
      else if (/subscription/i.test(resource) || /plan/i.test(resource)) message.textContent = "We couldn't load subscription information right now. Please try again.";
      else message.textContent = "We couldn't load your lessons right now. Please try again.";
    } else if (serviceUnavailable(error)) {
      message.textContent = "We couldn't load " + resource + " right now. Please try again shortly.";
    } else {
      message.textContent = "We couldn't load " + resource + " right now. Please try again.";
    }
    var button = doc.createElement("button");
    button.type = "button";
    button.textContent = "Retry";
    button.style.cssText = "min-height:44px;margin-top:8px;padding:8px 14px;border:0;border-radius:10px;background:var(--blue-fill,var(--blue,#1d6bf0));color:#fff;font:inherit;cursor:pointer";
    button.addEventListener("click", retry);
    notice.append(message, button);
    target.appendChild(notice);
  }
  // 404 from a static host (no API deployed at the configured origin) or a request that never
  // reached a server at all (DNS, offline, CORS rejection) both mean the API is unreachable.
  function serviceUnavailable(error) {
    return Boolean(error && (error.status === 404 || error.networkFailure));
  }
  function friendlyAuthMessage(error, flow) {
    var status = error && error.status;
    var message = String(error && error.message || "").toLowerCase();
    if (status === 429) return "Too many attempts. Please wait a little while and try again.";
    if (serviceUnavailable(error)) {
      return "Kite's account service isn't available right now. Please try again later.";
    }
    if (error && error.timedOut) return "Kite took too long to respond. Check your connection and try again.";
    if (flow === "google") {
      if (message.indexOf("requires configured") >= 0 || message.indexOf("not configured") >= 0) {
        return "Google sign-in is not configured for this Kite deployment yet. You can use email sign-in instead.";
      }
      if (message.indexOf("cancel") >= 0 || message.indexOf("access_denied") >= 0) {
        return "Google sign-in was cancelled. You can try again whenever you're ready.";
      }
      return "Google sign-in couldn't be completed. Check your connection and try again.";
    }
    if (message.indexOf("confirm your email") >= 0) {
      return "Check your inbox and confirm your email address before signing in.";
    }
    if (flow === "in" && status === 401) return "We couldn't sign you in. Please check your details and try again.";
    if (flow === "up" && (status === 400 || status === 409)) {
      return "We couldn't complete registration. If you already have an account, try signing in.";
    }
    if (flow === "up" && status === 422) {
      return "Choose a stronger password and review the registration details.";
    }
    if (flow === "rs" && status === 503) {
      return "Password recovery is temporarily unavailable. Please try again later.";
    }
    if ((flow === "verify" || flow === "reset") &&
        (message.indexOf("expired") >= 0 || message.indexOf("invalid") >= 0)) {
      return "This link is invalid or expired. Request a new email and try again.";
    }
    if (message.indexOf("too many attempts") >= 0) return "Too many attempts. Please wait and try again.";
    if (status === 503) return "Authentication is temporarily unavailable. Please try again later.";
    if (message.indexOf("choose a stronger password") >= 0 ||
        message.indexOf("mix of letters") >= 0 ||
        message.indexOf("at least 8 characters") >= 0 ||
        message.indexOf("passwords do not match") >= 0 ||
        message.indexOf("enter your") === 0 ||
        message.indexOf("enter a valid") === 0 ||
        message.indexOf("check your email") === 0) {
      return error.message;
    }
    return "We couldn't complete that request. Check your connection and try again.";
  }
  function passwordStrength(password) {
    var lower = password.toLowerCase();
    var common = ["password", "password1", "password123", "12345678", "123456789",
      "qwerty123", "letmein123", "admin1234"];
    var categories = [
      /[a-z]/.test(password), /[A-Z]/.test(password),
      /[0-9]/.test(password), /[^A-Za-z0-9]/.test(password)
    ].filter(Boolean).length;
    var weak = password.length < 8 || common.indexOf(lower) >= 0 || categories < 2;
    return { weak: weak, label: !password ? "Use at least 8 characters and a mix of character types."
      : weak ? "Weak — use at least 8 characters and mix letters, numbers, or symbols."
        : password.length >= 12 && categories >= 3 ? "Strong password" : "Fair password" };
  }
  function addPasswordStrengthFeedback(doc, password) {
    if (!password || password.dataset.kiteStrength === "ready") return;
    password.dataset.kiteStrength = "ready";
    var feedback = doc.createElement("small");
    feedback.className = "kite-password-strength";
    feedback.setAttribute("role", "status");
    feedback.setAttribute("aria-live", "polite");
    feedback.id = "kite-password-strength-" + (password.id || "reset");
    feedback.style.cssText = "display:block;margin:4px 0 8px;font-size:12px;color:var(--mut,#667085)";
    password.setAttribute("aria-describedby", feedback.id);
    if (password.parentElement) password.parentElement.insertAdjacentElement("afterend", feedback);
    function update() {
      var strength = passwordStrength(password.value);
      feedback.textContent = strength.label;
      feedback.style.color = strength.weak ? "#b42318" :
        strength.label === "Strong password" ? "#067647" : "var(--mut,#667085)";
    }
    password.addEventListener("input", update);
    update();
  }
  function readGuestProgress(doc) {
    var empty = { version: 1, started_lessons: [], completed_lessons: [], playground_runs: 0, xp: 0 };
    var raw;
    try { raw = window.localStorage.getItem(guestProgressKey); }
    catch (error) {
      console.error("Could not read guest progress from this device.", error);
      if (doc) tell(doc, "Guest progress could not be read from this device.", true);
      return empty;
    }
    if (raw === null) return empty;
    try {
      var progress = JSON.parse(raw);
      if (!progress || progress.version !== 1) throw new Error("Unsupported guest progress format.");
      function cleanIds(ids) {
        if (!Array.isArray(ids)) return [];
        return Array.from(new Set(ids.filter(function (id) {
          return typeof id === "string" && id.length > 0 && id.length <= 60;
        }).slice(0, 100)));
      }
      var completed = cleanIds(progress.completed_lessons);
      return {
        version: 1,
        started_lessons: cleanIds(progress.started_lessons).filter(function (id) {
          return completed.indexOf(id) < 0;
        }),
        completed_lessons: completed,
        playground_runs: Number.isSafeInteger(progress.playground_runs) && progress.playground_runs >= 0
          ? Math.min(progress.playground_runs, 10000) : 0,
        xp: Number.isSafeInteger(progress.xp) && progress.xp >= 0
          ? Math.min(progress.xp, 1000000000) : 0,
        last_lesson: typeof progress.last_lesson === "string" && progress.last_lesson.length <= 60
          ? progress.last_lesson : null,
        updated_at: typeof progress.updated_at === "string" &&
          Number.isFinite(Date.parse(progress.updated_at)) ? progress.updated_at : null
      };
    } catch (error) {
      console.error("Guest progress on this device is invalid.", error);
      if (doc) tell(doc, "Guest progress on this device could not be read.", true);
      return empty;
    }
  }
  function writeGuestProgress(doc, progress) {
    progress.version = 1;
    progress.updated_at = new Date().toISOString();
    try {
      window.localStorage.setItem(guestProgressKey, JSON.stringify(progress));
      return true;
    } catch (error) {
      console.error("Could not save guest progress on this device.", error);
      if (doc) tell(doc, "Guest progress could not be saved on this device.", true);
      return false;
    }
  }
  function readGuestNotifications() {
    try {
      var raw = window.localStorage.getItem(guestNotificationsKey);
      if (!raw) return [];
      var items = JSON.parse(raw);
      if (!Array.isArray(items)) throw new Error("Unsupported guest notification format.");
      return items.filter(function (item) {
        return item && typeof item.id === "string" && typeof item.title === "string" &&
          typeof item.body === "string" && typeof item.created_at === "string";
      }).slice(0, 100);
    } catch (error) {
      console.error("Could not read guest notifications from this device.", error);
      return [];
    }
  }
  function writeGuestNotifications(items) {
    try {
      window.localStorage.setItem(guestNotificationsKey, JSON.stringify(items.slice(0, 100)));
      return true;
    } catch (error) {
      console.error("Could not save guest notifications on this device.", error);
      return false;
    }
  }
  function recordGuestNotification(id, title, body, targetRoute, category) {
    var items = readGuestNotifications();
    if (items.some(function (item) { return item.id === id; })) return;
    items.unshift({
      id: id,
      title: title,
      body: body,
      category: category || "learning",
      read: false,
      target_route: targetRoute,
      created_at: new Date().toISOString()
    });
    writeGuestNotifications(items);
  }
  function guestNotificationsEnabled() {
    try {
      var settings = JSON.parse(window.localStorage.getItem("kiteset") || "{}");
      return settings.notif !== false;
    } catch (error) {
      console.error("Could not read guest notification preferences.", error);
      return true;
    }
  }
  function recordGuestLesson(doc, lessonId, completed, xpReward) {
    if (token()) return;
    var progress = readGuestProgress(doc);
    if (progress.completed_lessons.indexOf(lessonId) >= 0) return;
    if (completed) {
      progress.started_lessons = progress.started_lessons.filter(function (id) { return id !== lessonId; });
      progress.completed_lessons.push(lessonId);
      if (Number.isSafeInteger(xpReward) && xpReward > 0) {
        progress.xp = Math.min(progress.xp + xpReward, 1000000000);
      }
    } else if (progress.started_lessons.indexOf(lessonId) < 0) {
      progress.started_lessons.push(lessonId);
    }
    progress.last_lesson = lessonId;
    if (writeGuestProgress(doc, progress) && completed && guestNotificationsEnabled()) {
      recordGuestNotification(
        "lesson-completed:" + lessonId,
        "Free lesson completed",
        "Your lesson progress was saved on this device and is not synced to an account.",
        "learn"
      );
    }
  }
  function addGuestProgressPrompt(doc, container, isHome) {
    if (!token() || !container || container.querySelector(".kite-guest-progress")) return;
    var progress = readGuestProgress(doc);
    var startedCount = progress.started_lessons.length;
    var completedCount = progress.completed_lessons.length;
    if (!startedCount && !completedCount) return;

    var section = doc.createElement(isHome ? "section" : "div");
    section.className = "kite-guest-progress" + (isHome ? " lc" : "");
    var content = doc.createElement("div");
    if (isHome) content.style.cssText = "flex:1;min-width:0";
    var heading = doc.createElement(isHome ? "h3" : "p");
    heading.textContent = "Guest progress on this device";
    var detail = doc.createElement("p");
    detail.textContent = completedCount + " completed and " + startedCount +
      " in-progress free lesson" + (completedCount + startedCount === 1 ? "" : "s") +
      " · not yet synced to your account";
    content.append(heading, detail);
    var button = doc.createElement("button");
    button.type = "button";
    button.className = isHome ? "go" : "b g";
    button.dataset.kiteImportGuest = "true";
    button.textContent = "Transfer progress to my account";
    if (isHome) {
      section.append(content, button);
      var quickAccess = container.querySelector(".qa");
      var quickAccessHeading = quickAccess && quickAccess.previousElementSibling;
      if (quickAccessHeading) container.insertBefore(section, quickAccessHeading);
      else container.appendChild(section);
    } else {
      detail.className = "sub";
      button.setAttribute("aria-label", "Transfer guest lesson progress to your Kite account");
      section.append(heading, detail, button);
      container.appendChild(section);
    }
  }
  function importGuestProgress(doc, button, route) {
    if (!token()) {
      tell(doc, "Sign in before transferring guest progress.", true);
      return;
    }
    var progress = readGuestProgress(doc);
    button.disabled = true;
    button.textContent = "Transferring progress…";
    api("/api/progress/import", {
      started_lessons: progress.started_lessons,
      completed_lessons: progress.completed_lessons
    }).then(function (result) {
      try { window.localStorage.removeItem(guestProgressKey); }
      catch (error) {
        console.error("Guest progress transferred but could not be cleared from this device.", error);
      }
      var card = button.closest(".kite-guest-progress");
      if (card) card.remove();
      var transferred = result.imported_completed + result.imported_started;
      tell(doc, transferred
        ? "Guest progress transferred to your Kite account and will now sync normally."
        : "Your account already has this guest progress; it is up to date.", false);
      if (route === "home") {
        api("/api/me").then(function (me) { hydrateHome(doc, me); })
          .catch(function (error) { tell(doc, error.message, true); });
      }
    }).catch(function (error) {
      button.disabled = false;
      button.textContent = "Transfer progress to my account";
      tell(doc, error.message, true);
    });
  }
  function showSignedIn(doc, name) {
    var body = doc.getElementById("sbody");
    if (!body) return;
    setMoreMenuAuthState(true);
    body.innerHTML = "<h2>You’re in, " + escapeHtml(name.split(" ")[0]) + "!</h2><p class=\"sub\">Your learning journey is saved to your Kite account.</p><button class=\"b p\" type=\"button\" data-kite-home>Continue learning</button><button class=\"b g\" type=\"button\" data-a=\"out\">Log out</button>";
    body.querySelector("[data-kite-home]").addEventListener("click", function () { navigate("home"); });
    addGuestProgressPrompt(doc, body, false);
  }
  function storeGoogleVerifier(verifier) {
    sessionStorage.setItem(googleVerifierKey, verifier);
    try {
      window.localStorage.setItem(googleVerifierKey, JSON.stringify({
        value: verifier,
        expiresAt: Date.now() + 15 * 60 * 1000
      }));
    } catch (e) { /* sessionStorage remains active */ }
  }
  function readGoogleVerifier() {
    var sessionVal = sessionStorage.getItem(googleVerifierKey);
    if (sessionVal) return sessionVal;
    try {
      var raw = window.localStorage.getItem(googleVerifierKey);
      if (!raw) return null;
      var parsed = JSON.parse(raw);
      if (parsed && typeof parsed.value === "string" && parsed.expiresAt > Date.now()) {
        return parsed.value;
      }
      window.localStorage.removeItem(googleVerifierKey);
    } catch (e) { /* ignore storage errors */ }
    return null;
  }
  function clearGoogleVerifier() {
    sessionStorage.removeItem(googleVerifierKey);
    try { window.localStorage.removeItem(googleVerifierKey); } catch (e) { /* ignore */ }
  }
  function completeAuthentication(doc, data, destination) {
    authStateVersion += 1;
    authUser = data.user || null;
    authCsrf = data.csrf_token || "";
    authRestoration = Promise.resolve(authUser);
    authRestorationSettled = true;
    setBackendStatus("ready", "");
    setMoreMenuAuthState(Boolean(authUser));
    if (authUser) hydrateShellUser(doc, authUser);
    refreshVisibleNotificationBadge(doc);
    var requestedDestination = sessionStorage.getItem(authDestinationKey);
    var nextDestination = requestedDestination || destination || "home";
    sessionStorage.removeItem(authDestinationKey);
    sessionStorage.removeItem(authModeKey);
    sessionStorage.removeItem("kite.pendingVerificationEmail");
    sessionStorage.removeItem(rememberMeKey);
    if (sessionStorage.getItem(subscriptionReturnKey) === "preferences") {
      sessionStorage.removeItem(subscriptionReturnKey);
      navigate("preferences", true);
      return;
    }
    if (nextDestination && nextDestination !== "launch" && knownRoutes.indexOf(nextDestination) >= 0) {
      if (nextDestination === routeKeyFromHash(window.location.hash || "#launch") &&
          typeof window.kiteReloadRoute === "function") {
        window.kiteReloadRoute();
      } else {
        navigate(nextDestination, true);
      }
      return;
    }
    showSignedIn(doc, (data.user && data.user.name) || "Kite learner");
  }
  function paymentsEnabled() {
    return window.KITE_PAYMENTS_ENABLED === true;
  }
  function syncPlansNavigationVisibility() {
    var enabled = paymentsEnabled();
    var subLink = document.querySelector('#desk-nav [data-subscription-link="true"]');
    if (subLink) subLink.hidden = !enabled;
    Array.prototype.forEach.call(document.querySelectorAll('#pn button[data-r="preferences"]'), function (btn) {
      if (/Plans/i.test(btn.textContent)) btn.hidden = !enabled;
    });
  }
  function logOut(doc) {
    var logoutButtons = Array.prototype.slice.call(document.querySelectorAll("#pn button.out, #desk-nav button.out"));
    if (doc) {
      var profileOut = doc.getElementById("m-out");
      if (profileOut) logoutButtons.push(profileOut);
    }
    function setLogoutBusy(busyState) {
      logoutButtons.forEach(function (button) {
        if (!button) return;
        if (busyState) {
          if (!button.dataset.kiteLabel) button.dataset.kiteLabel = button.textContent;
          button.disabled = true;
          button.setAttribute("aria-busy", "true");
          var label = button.querySelector("span");
          if (label) label.textContent = "Signing out…";
        } else {
          button.disabled = false;
          button.removeAttribute("aria-busy");
          var restoreLabel = button.querySelector("span");
          if (restoreLabel && button.dataset.kiteLabel) restoreLabel.textContent = button.dataset.kiteLabel;
        }
      });
    }
    function finish() {
      [tokenKey, refreshKey, pendingPlanKey, subscriptionReturnKey, authDestinationKey, authModeKey,
        rememberMeKey, pendingPlaygroundCodeKey, pendingChallengeCodeKey, pendingQuizAnswersKey,
        pendingQuizIndexKey, pendingQuizDraftIdKey, pendingQuizSubmissionIdKey,
        completedQuizResultKey, quizEntryModeKey, "kite.lessonQuizContext",
        "kite.openProgressTab", "kite.preferencesTab", "kite.pendingVerificationEmail",
        "kite.challengeId", "kite.lessonId", "kite.quizId",
        googleVerifierKey, recoveryVerifierKey, recoveryTokenKey, recoveryErrorKey,
        subscriptionRegistrationAccessKey]
        .forEach(function (key) { sessionStorage.removeItem(key); });
      try { window.localStorage.removeItem("kiteprof"); } catch (e) { /* ignore storage restrictions */ }
      if (typeof leaderboardRefreshTimer !== "undefined" && leaderboardRefreshTimer) {
        window.clearInterval(leaderboardRefreshTimer);
        leaderboardRefreshTimer = null;
      }
      clearAuthTokens();
      hydrateShellUser(doc || (frame && frame.contentDocument), null);
      refreshVisibleNotificationBadge(doc || (frame && frame.contentDocument));
      setLogoutBusy(false);
      logoutInFlight = false;
      navigate("log-in", true);
      setTimeout(function () {
        tell(frame && frame.contentDocument ? frame.contentDocument : document, "You’ve been signed out.", false);
      }, 220);
    }
    if (logoutInFlight) return;
    if (!token()) {
      finish();
      return;
    }
    logoutInFlight = true;
    setLogoutBusy(true);
    api("/api/auth/logout", {}, "POST").then(function () {
      finish();
    }).catch(function (error) {
      console.warn("Kite server sign-out returned an error; finishing local sign-out.", error);
      finish();
    });
  }
  function cleanAuthCallbackUrl() {
    var existing = window.history.state;
    var routeName = existing && existing.kiteRoute && knownRoutes.indexOf(existing.kiteRoute) >= 0
      ? existing.kiteRoute : "launch";
    var seq = existing && Number.isInteger(existing.kiteSequence) ? existing.kiteSequence : 0;
    window.history.replaceState({ kiteRoute: routeName, kiteSequence: seq }, "", window.location.pathname);
  }
  function extractAuthCallbackParams() {
    var rawHash = window.location.hash.slice(1);
    var hashParams = new URLSearchParams(rawHash);
    var queryParams = new URLSearchParams(window.location.search);
    var nestedQueryIndex = rawHash.indexOf("?");
    var nestedHashParams = nestedQueryIndex >= 0
      ? new URLSearchParams(rawHash.slice(nestedQueryIndex + 1).replace(/#/g, "&"))
      : new URLSearchParams();
    var recoveryHashText = rawHash.replace(/^reset(?:[?#&])?/i, "");
    var recoveryHashParams = new URLSearchParams(recoveryHashText.replace(/[?#]/g, "&"));
    return {
      get: function (key) {
        return queryParams.get(key) || nestedHashParams.get(key) || hashParams.get(key) || recoveryHashParams.get(key);
      },
      hasAny: function () {
        return Boolean(
          this.get("code") || this.get("access_token") ||
          this.get("error") || this.get("error_description")
        );
      }
    };
  }
  function handleAuthCallback(doc) {
    var cb = extractAuthCallbackParams();
    var type = cb.get("type");
    var recoveryVerifier = sessionStorage.getItem(recoveryVerifierKey);
    var code = cb.get("code");
    var isRecovery = type === "recovery" || Boolean(recoveryVerifier && code);
    if (isRecovery) type = "recovery";
    var oauthError = cb.get("error_description") || cb.get("error");
    if (oauthError) {
      clearGoogleVerifier();
      cleanAuthCallbackUrl();
      if (type === "recovery") {
        tell(doc, "This password-reset link is invalid or expired. Request a new one and try again.", true);
      } else {
        var callbackFlow = type === "signup" || type === "email_change" ? "verify" : "google";
        tell(doc, friendlyAuthMessage(new Error(oauthError), callbackFlow), true);
      }
      return true;
    }
    if (type === "recovery" && code && recoveryVerifier) {
      if (oauthCallbackStarted) return true;
      oauthCallbackStarted = true;
      api("/api/auth/recovery/exchange", {
        code: code,
        code_verifier: recoveryVerifier
      }).then(function (data) {
        sessionStorage.removeItem(recoveryVerifierKey);
        if (!data.access_token) throw new Error("This password-reset link is invalid or expired.");
        sessionStorage.setItem(recoveryTokenKey, data.access_token);
        cleanAuthCallbackUrl();
        showPasswordReset(doc, data.access_token);
      }).catch(function (error) {
        sessionStorage.removeItem(recoveryVerifierKey);
        cleanAuthCallbackUrl();
        tell(doc, friendlyAuthMessage(error, "reset"), true);
      });
      return true;
    }
    if (type === "recovery") {
      if (code) {
        sessionStorage.removeItem(recoveryVerifierKey);
        cleanAuthCallbackUrl();
        tell(doc, "This password-reset link is invalid or expired. Request a new one and try again.", true);
        return true;
      }
      return false;
    }
    var accessToken = cb.get("access_token");
    if (accessToken) {
      if (oauthCallbackStarted) return true;
      oauthCallbackStarted = true;
      var refreshToken = cb.get("refresh_token");
      cleanAuthCallbackUrl();
      var allowedImplicit = !type || type === "google" ||
        ["signup", "email_change", "magiclink", "invite"].indexOf(type) >= 0;
      if (!allowedImplicit) {
        oauthCallbackStarted = false;
        tell(doc, "This sign-in link could not be verified. Request a new link and try again.", true);
        return true;
      }
      setBackendStatus("auth-restoring", "Completing sign-in…");
      api("/api/auth/session", {
        access_token: accessToken,
        refresh_token: refreshToken,
        remember_me: sessionStorage.getItem(rememberMeKey) === "true"
      }).then(function (data) {
        clearGoogleVerifier();
        completeAuthentication(doc, data, type === "signup" || !type || type === "google" ? "home" : undefined);
      }).catch(function (error) {
        oauthCallbackStarted = false;
        setBackendStatus("ready", "");
        tell(doc, friendlyAuthMessage(error, !type || type === "google" ? "google" : "verify"), true);
      });
      return true;
    }
    if (!code) return false;
    var verifier = readGoogleVerifier();
    if (!verifier) {
      cleanAuthCallbackUrl();
      tell(doc, friendlyAuthMessage(new Error("Missing secure sign-in session."), "google"), true);
      return true;
    }
    if (oauthCallbackStarted) return true;
    oauthCallbackStarted = true;
    setBackendStatus("auth-restoring", "Completing Google sign-in…");
    api("/api/auth/google/exchange", {
      code: code,
      code_verifier: verifier,
      remember_me: sessionStorage.getItem(rememberMeKey) === "true"
    }).then(function (data) {
      clearGoogleVerifier();
      cleanAuthCallbackUrl();
      completeAuthentication(doc, data, "home");
    }).catch(function (error) {
      oauthCallbackStarted = false;
      clearGoogleVerifier();
      setBackendStatus("ready", "");
      cleanAuthCallbackUrl();
      tell(doc, friendlyAuthMessage(error, "google"), true);
    });
    return true;
  }
  function requestSubscriptionSignIn(period) {
    if (period) sessionStorage.setItem(pendingPlanKey, period);
    sessionStorage.setItem(subscriptionReturnKey, "preferences");
    sessionStorage.setItem(authModeKey, "login");
    navigate("log-in");
  }
  function base64UrlEncode(value) {
    var bytes = value instanceof Uint8Array ? value : new Uint8Array(value);
    var binary = "";
    bytes.forEach(function (byte) { binary += String.fromCharCode(byte); });
    return window.btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }
  function startGoogleSignIn(doc, form) {
    if (!window.crypto || !window.crypto.subtle) {
      return Promise.reject(new Error("Secure Google sign-in is unavailable in this browser."));
    }
    if (routeKeyFromHash(doc.defaultView.location.hash) === "sign-up" && !sessionStorage.getItem(authDestinationKey)) {
      sessionStorage.setItem(authDestinationKey, "home");
    }
    sessionStorage.setItem(rememberMeKey, String(rememberChoice(doc, form)));
    var random = new Uint8Array(32);
    window.crypto.getRandomValues(random);
    var verifier = base64UrlEncode(random);
    storeGoogleVerifier(verifier);
    return window.crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)).then(function (digest) {
      var challenge = base64UrlEncode(digest);
      return api("/api/auth/google/authorize?code_challenge=" + encodeURIComponent(challenge));
    }).then(function (data) {
      window.location.assign(data.authorization_url);
    }).catch(function (error) {
      clearGoogleVerifier();
      throw error;
    });
  }
  function enhanceRegistrationForm(doc) {
    var forms = doc.querySelectorAll('form[data-f="up"], form[data-f="in"]');
    Array.prototype.forEach.call(forms, function (form) {
      var isRegistration = form.getAttribute("data-f") === "up";
      var name = form.elements.namedItem("nm");
      var email = form.elements.namedItem("em");
      var password = form.elements.namedItem("pw");
      if (name) name.required = true;
      if (email) email.required = true;
      if (email && isRegistration && !email.value) {
        var pendingEmail = sessionStorage.getItem("kite.pendingVerificationEmail");
        if (pendingEmail) {
          email.value = pendingEmail;
          sessionStorage.removeItem("kite.pendingVerificationEmail");
        }
      }
      if (password) {
        password.required = true;
        if (isRegistration) {
          password.minLength = 8;
          password.maxLength = 128;
          addPasswordStrengthFeedback(doc, password);
        }
      }
      var error = form.querySelector("#err");
      if (isRegistration && !form.elements.namedItem("cpw") && error) {
        var label = doc.createElement("label");
        label.htmlFor = "cpw";
        label.textContent = "Confirm password";
        var wrapper = doc.createElement("div");
        wrapper.className = "pw";
        var confirm = doc.createElement("input");
        confirm.className = "fi";
        confirm.id = "cpw";
        confirm.name = "cpw";
        confirm.type = "password";
        confirm.autocomplete = "new-password";
        confirm.placeholder = "Confirm your password";
        confirm.required = true;
        confirm.minLength = 8;
        confirm.maxLength = 128;
        var toggle = doc.createElement("button");
        toggle.type = "button";
        toggle.className = "tgl";
        toggle.dataset.a = "show";
        toggle.setAttribute("aria-label", "Show password");
        toggle.textContent = "Show";
        wrapper.append(confirm, toggle);
        form.insertBefore(label, error);
        form.insertBefore(wrapper, error);
      }
      // This runs from a MutationObserver on #sbody, so every insertion must be idempotent:
      // re-inserting the checkbox would re-trigger the observer without end.
      if (!form.querySelector('input[name="remember_me"]')) {
        var rememberWrapper = doc.createElement("div");
        rememberWrapper.style.cssText = "display:flex;align-items:flex-start;gap:8px;margin:12px 0 4px";
        var remember = doc.createElement("input");
        remember.id = "kite-remember-me-" + (isRegistration ? "up" : "in");
        remember.name = "remember_me";
        remember.type = "checkbox";
        remember.style.cssText = "width:18px;height:18px;margin:1px 0 0;accent-color:var(--blue,#1d6bf0)";
        remember.checked = sessionStorage.getItem(rememberMeKey) === "true";
        var rememberLabel = doc.createElement("label");
        rememberLabel.htmlFor = remember.id;
        rememberLabel.style.cssText = "margin:0;font-size:13px;font-weight:600;line-height:1.4";
        rememberLabel.textContent = "Keep me signed in on this device";
        rememberWrapper.append(remember, rememberLabel);
        if (error) form.insertBefore(rememberWrapper, error);
        else form.appendChild(rememberWrapper);
      }
    });
  }
  function watchRegistrationForm(doc) {
    var body = doc.getElementById("sbody");
    if (!body || body.dataset.kiteRegistrationObserver) return;
    body.dataset.kiteRegistrationObserver = "ready";
    var observer = new doc.defaultView.MutationObserver(function () { enhanceRegistrationForm(doc); });
    observer.observe(body, { childList: true, subtree: true });
    enhanceRegistrationForm(doc);
  }
  function showVerificationPending(doc, email) {
    var body = doc.getElementById("sbody");
    if (!body) return;
    var previousContent = Array.prototype.slice.call(body.children).map(function (node) {
      return { node: node, hidden: node.hidden };
    });
    previousContent.forEach(function (item) { item.node.hidden = true; });
    var registration = body.querySelector('form[data-f="up"]');
    if (registration) {
      if (registration.elements.pw) registration.elements.pw.value = "";
      if (registration.elements.cpw) registration.elements.cpw.value = "";
    }
    var panel = doc.createElement("section");
    panel.setAttribute("aria-labelledby", "kite-verification-title");
    panel.innerHTML = "<h2 id=\"kite-verification-title\">Check your email</h2><p class=\"sub\">If this address can be registered, a verification link will arrive shortly. Follow it to finish creating your account.</p><p id=\"kite-verification-address\"></p><p id=\"kite-verification-status\" class=\"err\" role=\"status\" aria-live=\"polite\"></p><button class=\"b p\" type=\"button\" data-kite-resend-verification>Resend verification email</button><button class=\"b g\" type=\"button\" data-kite-change-registration>Change email</button><button class=\"b g\" type=\"button\" data-kite-back-sign-in>Back to Sign In</button>";
    panel.querySelector("#kite-verification-address").textContent = email;
    body.appendChild(panel);
    doc.documentElement.kiteVerificationView = {
      panel: panel,
      content: previousContent,
      email: email
    };
  }
  function restoreRegistrationView(doc) {
    var state = doc.documentElement.kiteVerificationView;
    if (!state) return;
    state.panel.remove();
    state.content.forEach(function (item) { item.node.hidden = item.hidden; });
    var email = doc.querySelector('form[data-f="up"] input[name="em"]');
    if (email) {
      email.value = state.email;
      email.focus();
    }
    sessionStorage.removeItem("kite.pendingVerificationEmail");
    doc.documentElement.kiteVerificationView = null;
  }
  function resetToken() {
    var stored = sessionStorage.getItem(recoveryTokenKey);
    if (stored) return stored;
    var query = new URLSearchParams(window.location.search);
    if (query.get("token")) return query.get("token");
    // Accepts "#reset?token=…" (Kite email), plus Supabase recovery redirects to "/#reset", which may
    // append their parameters as "#reset&access_token=…" or "#reset#access_token=…".
    var hash = window.location.hash.slice(1).replace(/^reset(?:[?#&])?/i, "");
    var fragment = new URLSearchParams(hash.replace(/[?#]/g, "&"));
    if (fragment.get("token")) return fragment.get("token");
    if (fragment.get("type") === "recovery") return fragment.get("access_token");
    return null;
  }
  function showPasswordReset(doc, reset) {
    var body = doc.getElementById("sbody");
    if (!body) return;
    body.innerHTML = "<h2>Choose a new password</h2><p class=\"sub\">Use at least 8 characters and a mix of character types.</p><form data-kite-reset><label for=\"kite-reset-password\">New password</label><div class=\"pw\"><input class=\"fi\" id=\"kite-reset-password\" type=\"password\" name=\"password\" minlength=\"8\" maxlength=\"128\" autocomplete=\"new-password\" placeholder=\"New password\" required><button type=\"button\" class=\"tgl\" data-a=\"show\" aria-label=\"Show password\">Show</button></div><label for=\"kite-reset-confirm\">Confirm password</label><div class=\"pw\"><input class=\"fi\" id=\"kite-reset-confirm\" type=\"password\" name=\"confirmation\" minlength=\"8\" maxlength=\"128\" autocomplete=\"new-password\" placeholder=\"Confirm your password\" required><button type=\"button\" class=\"tgl\" data-a=\"show\" aria-label=\"Show password\">Show</button></div><div class=\"err\" id=\"err\" role=\"alert\"></div><button class=\"b p\" type=\"submit\">Update password</button></form>";
    var form = body.querySelector("form[data-kite-reset]");
    var password = form.elements.password;
    var confirmation = form.elements.confirmation;
    addPasswordStrengthFeedback(doc, password);
    password.focus();
    body.addEventListener("submit", function (event) {
      if (!event.target.matches("form[data-kite-reset]")) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (busy) return;
      var strength = passwordStrength(password.value);
      if (password.value.length < 8 || password.value.length > 128 || strength.weak) {
        tell(doc, "Choose a stronger password with at least 8 characters.", true);
        return;
      }
      if (password.value !== confirmation.value) {
        tell(doc, "Passwords do not match.", true);
        confirmation.focus();
        return;
      }
      var submit = form.querySelector('button[type="submit"]');
      var label = submit.textContent;
      busy = true;
      submit.disabled = true;
      submit.textContent = "Updating password…";
      form.setAttribute("aria-busy", "true");
      api("/api/auth/password-reset/complete", {
        token: reset,
        password: password.value
      }).then(function () {
        sessionStorage.removeItem(recoveryTokenKey);
        sessionStorage.removeItem(recoveryVerifierKey);
        body.innerHTML = "<h2>Password updated</h2><p class=\"sub\">You can now log in with your new password.</p><button class=\"b p\" type=\"button\" data-kite-login>Log in</button>";
        body.querySelector("[data-kite-login]").addEventListener("click", function () {
          window.history.replaceState(null, "", window.location.pathname);
          sessionStorage.setItem(authModeKey, "login");
          navigate("log-in");
        });
      }).catch(function (error) { tell(doc, friendlyAuthMessage(error, "reset"), true); })
        .finally(function () {
          busy = false;
          if (submit.isConnected) {
            submit.disabled = false;
            submit.textContent = label;
            form.removeAttribute("aria-busy");
          }
        });
    }, true);
  }
  function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, function (ch) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" }[ch];
    });
  }
  function createPythonLogo(doc, size) {
    var image = doc.createElement("img");
    image.className = "kite-python-logo";
    image.src = "/assets/python_logo.webp";
    image.alt = "";
    image.width = size;
    image.height = size;
    image.decoding = "async";
    image.style.cssText = "display:block;flex:none;width:" + size + "px;height:" + size +
      "px;object-fit:contain;background:#fff;border-radius:" + Math.min(Math.round(size * 0.18), 10) + "px";
    return image;
  }
  function applyPythonBranding(doc, route) {
    if (route === "launch") {
      var flightString = doc.getElementById("str");
      var flightKite = doc.getElementById("kite");
      if (flightString && flightKite && flightString.nextElementSibling === flightKite &&
          !doc.getElementById("kite-flight")) {
        var flightGroup = doc.createElementNS("http://www.w3.org/2000/svg", "g");
        flightGroup.id = "kite-flight";
        flightString.parentNode.insertBefore(flightGroup, flightString);
        flightGroup.appendChild(flightString);
        flightGroup.appendChild(flightKite);
      }
      var launchLayout = doc.createElement("style");
      launchLayout.textContent = "@media(min-width:768px) and (max-width:840px) and (min-height:900px) and (max-height:1200px) and (orientation:portrait){body.kite-email-dashboard .stage svg{position:relative;top:-48px}body.kite-email-dashboard .stage svg #kite-flight{transform-box:view-box;transform-origin:200px 255px;transform:translateY(30px) scale(.7)}body.kite-email-dashboard .sheet{max-height:62vh;max-height:62dvh}}";
      doc.head.appendChild(launchLayout);
      var launchWindow = doc.defaultView;
      function updateEmailDashboardLayout() {
        doc.body.classList.toggle("kite-email-dashboard", launchWindow.location.hash === "#sign-up");
      }
      updateEmailDashboardLayout();
      launchWindow.addEventListener("hashchange", updateEmailDashboardLayout);
    }

    var desktopLayout = doc.createElement("style");
    desktopLayout.textContent = "@media(min-width:740px){.phone{width:min(100%,1120px);max-width:1120px;height:100%;margin:0 auto;border:0;border-radius:0;box-shadow:none}.phone>.scroll{padding-left:clamp(24px,4vw,48px);padding-right:clamp(24px,4vw,48px)}}";
    doc.head.appendChild(desktopLayout);

    function replaceMark(selector) {
      var mark = doc.querySelector(selector);
      if (!mark) return;
      var size = parseInt(mark.getAttribute("width"), 10) || 28;
      mark.parentNode.replaceChild(createPythonLogo(doc, size), mark);
    }
    function addToHeading(selector) {
      var heading = doc.querySelector(selector);
      if (!heading || heading.parentNode.querySelector(".kite-python-logo")) return;
      heading.parentNode.insertBefore(createPythonLogo(doc, 26), heading);
    }

    if (route === "home") replaceMark(".lc > svg");
    if (route === "learn") replaceMark(".hero > svg");
    if (route === "playground") {
      replaceMark("header.top > svg");
    }
    if (route === "challenge") {
      var run = doc.getElementById("run");
      if (run && !run.querySelector(".kite-python-logo")) run.insertBefore(createPythonLogo(doc, 16), run.firstChild);
    }
    if (route === "lesson" || route === "quiz" || route === "challenge") {
      addToHeading("header h1");
    }
  }
  function finishPythonWorkerRequest(request, callback, value, terminateWorker) {
    if (request.settled) return;
    request.settled = true;
    clearTimeout(request.timeout);
    if (activePythonWorkerRequest === request) {
      activePythonWorkerRequest = null;
    } else {
      var queuedIndex = queuedPythonWorkerRequests.indexOf(request);
      if (queuedIndex >= 0) queuedPythonWorkerRequests.splice(queuedIndex, 1);
    }
    if (terminateWorker && pythonWorker) {
      var workerToTerminate = pythonWorker;
      pythonWorker = null;
      pythonRuntimeWarm = false;
      workerToTerminate.terminate();
    }
    if (!terminateWorker && callback === request.resolve) pythonRuntimeWarm = true;
    callback(value);
    processNextPythonWorkerRequest();
  }
  function setPythonWorkerTimeout(request, delay, message) {
    clearTimeout(request.timeout);
    request.timeout = setTimeout(function () {
      finishPythonWorkerRequest(request, request.reject, new Error(message), true);
    }, delay);
  }
  function processNextPythonWorkerRequest() {
    if (activePythonWorkerRequest || !queuedPythonWorkerRequests.length) return;
    var request = queuedPythonWorkerRequests.shift();
    activePythonWorkerRequest = request;
    if (!pythonWorker) {
      try {
        pythonWorker = new window.Worker("/assets/python-worker.js?v=runtime-2");
      } catch (error) {
        finishPythonWorkerRequest(request, request.reject,
          new Error("Your browser couldn't start the Python runtime."), false);
        return;
      }
      var worker = pythonWorker;
      worker.onmessage = function (event) {
        if (pythonWorker !== worker) return;
        var activeRequest = activePythonWorkerRequest;
        if (!activeRequest) return;
        var message = event.data;
        if (message && message.phase === "loading") {
          setPythonWorkerTimeout(activeRequest, pythonRuntimeTimeout,
            "The Python runtime timed out while starting. Check your connection and try again.");
          if (activeRequest.onStatus) {
            activeRequest.onStatus("Loading Python runtime. The first run may take a little while…");
          }
          return;
        }
        if (message && message.phase === "running") {
          setPythonWorkerTimeout(activeRequest, pythonExecutionTimeout,
            "Execution timed out after 60 seconds. Simplify the code or stop it and try again.");
          if (activeRequest.onStatus) activeRequest.onStatus("Running Python code…");
          return;
        }
        if (message && Array.isArray(message.results)) {
          finishPythonWorkerRequest(activeRequest, activeRequest.resolve, message.results, false);
        } else {
          finishPythonWorkerRequest(activeRequest, activeRequest.reject,
            new Error(message?.error || "The Python runtime returned an invalid response."), false);
        }
      };
      worker.onerror = function (event) {
        if (pythonWorker !== worker) return;
        event.preventDefault();
        var activeRequest = activePythonWorkerRequest;
        if (activeRequest) {
          finishPythonWorkerRequest(activeRequest, activeRequest.reject,
            new Error("The browser Python runtime failed. Reload the page and try again."), true);
        } else if (pythonWorker) {
          var failedWorker = pythonWorker;
          pythonWorker = null;
          failedWorker.terminate();
        }
      };
      worker.onmessageerror = function () {
        if (pythonWorker !== worker) return;
        var activeRequest = activePythonWorkerRequest;
        if (activeRequest) {
          finishPythonWorkerRequest(activeRequest, activeRequest.reject,
            new Error("The browser Python runtime returned an unreadable response."), true);
        } else if (pythonWorker) {
          var unreadableWorker = pythonWorker;
          pythonWorker = null;
          unreadableWorker.terminate();
        }
      };
    }
    setPythonWorkerTimeout(request, pythonRuntimeTimeout,
      "The Python runtime timed out while starting. Check your connection and try again.");
    try {
      pythonWorker.postMessage({ codes: request.codes });
    } catch (error) {
      finishPythonWorkerRequest(request, request.reject,
        new Error("The submitted Python code could not be sent to the runtime."), true);
    }
  }
  function startPythonWorker(codes, onStatus) {
    var request = { codes: codes, onStatus: onStatus, settled: false, timeout: null };
    request.promise = new Promise(function (resolve, reject) {
      request.resolve = resolve;
      request.reject = reject;
    });
    queuedPythonWorkerRequests.push(request);
    processNextPythonWorkerRequest();
    return {
      promise: request.promise,
      cancel: function () {
        finishPythonWorkerRequest(request, request.reject, new Error("Execution stopped."),
          activePythonWorkerRequest === request);
      }
    };
  }
  function warmPythonRuntime() {
    if (pythonRuntimeWarm || pythonRuntimeWarmup || activePythonWorkerRequest ||
        queuedPythonWorkerRequests.length) return;
    var warmup = startPythonWorker(["pass"]);
    pythonRuntimeWarmup = warmup.promise.catch(function () {
      // A later Run action can retry if background initialization fails.
    }).finally(function () {
      pythonRuntimeWarmup = null;
    });
  }
  function enhancePlayground(doc) {
    var editor = doc.getElementById("code");
    var output = doc.getElementById("out");
    var header = doc.querySelector("header.top");
    var gutter = doc.getElementById("gut");
    var highlight = doc.getElementById("hl");
    var outputSection = output && output.closest(".op");
    if (!editor || !output || !header || !outputSection || editor.dataset.kiteEnhanced) return;
    editor.dataset.kiteEnhanced = "true";
    warmPythonRuntime();

    var initialCode = editor.defaultValue || editor.value;
    editor.defaultValue = initialCode;
    var pendingCode = sessionStorage.getItem(pendingPlaygroundCodeKey);
    var sessionCode = sessionStorage.getItem(playgroundCodeKey);
    var savedCode = null;
    try { savedCode = window.localStorage.getItem(savedPlaygroundCodeKey); }
    catch (error) { console.error("Could not read the saved Playground code.", error); }
    editor.value = pendingCode !== null ? pendingCode :
      sessionCode !== null ? sessionCode : savedCode !== null ? savedCode : initialCode;
    if (pendingCode !== null) sessionStorage.removeItem(pendingPlaygroundCodeKey);

    var style = doc.createElement("style");
    style.textContent = ".kite-playground-exit{min-width:44px;min-height:44px;padding:0 12px}.kite-playground-controls{display:flex;align-items:center;gap:6px;flex:0 0 auto}.kite-playground-actions{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;margin-bottom:8px;padding-bottom:8px;border-bottom:1px solid var(--line)}.kite-playground-actions b{flex:1;min-width:72px}.kite-playground-actions .kite-actions{display:flex;flex-wrap:wrap;justify-content:flex-end;gap:6px}.kite-playground-actions .btn{min-height:44px;height:auto;padding:8px 12px;font-size:12.5px}.kite-playground-actions .btn:disabled{opacity:.55;cursor:default}#out[aria-busy=true]{color:var(--mut);font-style:italic}@media(max-width:480px){header.top{display:grid;grid-template-columns:auto auto minmax(0,1fr);grid-template-areas:'exit logo title' 'controls controls controls';column-gap:6px;row-gap:8px}header.top>.kite-playground-exit{grid-area:exit}header.top>img.kite-python-logo{grid-area:logo}header.top>h1{grid-area:title;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}header.top>.kite-playground-controls{grid-area:controls;width:100%;justify-content:flex-start;flex-wrap:wrap}.kite-playground-actions .kite-actions{justify-content:flex-start;gap:6px}.kite-playground-actions .btn{padding:8px 10px;font-size:12px}}";
    doc.head.appendChild(style);

    var exit = doc.createElement("button");
    exit.type = "button";
    exit.className = "btn kite-playground-exit";
    exit.id = "kite-exit-playground";
    exit.setAttribute("aria-label", "Exit Playground and return to the previous screen");
    exit.textContent = "Exit";
    header.insertBefore(exit, header.firstChild);

    var run = doc.getElementById("run");
    var resetButton = doc.getElementById("reset");
    var fullscreenButton = doc.getElementById("fs");
    // The embedded page's demo handlers were firing alongside the app runner.
    if (run) run.onclick = null;
    if (resetButton) resetButton.onclick = null;
    var controls = doc.createElement("div");
    controls.className = "kite-playground-controls";
    var stop = doc.createElement("button");
    stop.type = "button";
    stop.className = "btn";
    stop.id = "kite-stop";
    stop.setAttribute("aria-label", "Stop Python execution");
    stop.textContent = "Stop";
    stop.hidden = true;
    stop.style.display = "none";
    if (run) controls.appendChild(run);
    controls.appendChild(stop);
    if (resetButton) controls.appendChild(resetButton);
    if (fullscreenButton) controls.appendChild(fullscreenButton);
    header.appendChild(controls);

    var label = outputSection.querySelector("b");
    var actions = doc.createElement("div");
    actions.className = "kite-playground-actions";
    var actionLabel = doc.createElement("b");
    actionLabel.textContent = label ? label.textContent : "Output:";
    var actionButtons = doc.createElement("div");
    actionButtons.className = "kite-actions";
    function addAction(id, text, ariaLabel) {
      var button = doc.createElement("button");
      button.type = "button";
      button.className = "btn";
      button.id = id;
      button.textContent = text;
      button.setAttribute("aria-label", ariaLabel);
      actionButtons.appendChild(button);
      return button;
    }
    var copy = addAction("kite-copy-code", "Copy code", "Copy code to clipboard");
    var save = addAction("kite-save-code", "Save code", "Save code on this device");
    var clear = addAction("kite-clear-console", "Clear console", "Clear console output");
    actions.append(actionLabel, actionButtons);
    if (label) label.remove();
    outputSection.insertBefore(actions, output);

    function persistCode() {
      try { sessionStorage.setItem(playgroundCodeKey, editor.value); }
      catch (error) { console.error("Could not preserve the current Playground code.", error); }
    }
    function persistOutput() {
      try { sessionStorage.setItem(playgroundOutputKey, output.textContent); }
      catch (error) { console.error("Could not preserve Playground output.", error); }
    }
    function syncEditor() {
      if (gutter) gutter.textContent = editor.value.split("\n").map(function (_, index) {
        return String(index + 1);
      }).join("\n");
      persistCode();
    }
    function dispatchEditorInput() {
      editor.dispatchEvent(new doc.defaultView.Event("input", { bubbles: true }));
    }
    function setOutput(text) {
      output.textContent = text;
      output.classList.remove("err");
      output.removeAttribute("aria-busy");
      persistOutput();
    }
    function saveCode() {
      try {
        window.localStorage.setItem(savedPlaygroundCodeKey, editor.value);
        persistCode();
        tell(doc, "Code saved on this device.", false);
      } catch (error) {
        console.error("Could not save Playground code on this device.", error);
        tell(doc, "Could not save code on this device.", true);
      }
    }
    function copyCode() {
      var clipboard = doc.defaultView.navigator.clipboard;
      if (clipboard && typeof clipboard.writeText === "function") {
        clipboard.writeText(editor.value).then(function () {
          tell(doc, "Code copied to clipboard.", false);
        }).catch(function (error) {
          console.error("Could not copy Playground code.", error);
          tell(doc, "Clipboard access was denied. Select and copy the code manually.", true);
        });
        return;
      }
      editor.focus();
      editor.select();
      var copied = doc.execCommand && doc.execCommand("copy");
      editor.setSelectionRange(editor.value.length, editor.value.length);
      tell(doc, copied ? "Code copied to clipboard." : "Select and copy the code manually.", !copied);
    }
    function indentSelection(outdent) {
      var value = editor.value;
      var start = editor.selectionStart;
      var end = editor.selectionEnd;
      if (start === end && !outdent) {
        editor.setRangeText("    ", start, end, "end");
        dispatchEditorInput();
        return;
      }
      var lineStart = value.lastIndexOf("\n", Math.max(0, start - 1)) + 1;
      var endLine = value.indexOf("\n", end);
      if (endLine < 0) endLine = value.length;
      var selected = value.slice(lineStart, endLine);
      var lines = selected.split("\n");
      var removedBeforeStart = 0;
      var changeBeforeEnd = 0;
      var updated = lines.map(function (line, index) {
        if (!outdent) {
          if (index === 0) changeBeforeEnd += 4;
          return "    " + line;
        }
        var match = line.match(/^( {1,4}|\t)/);
        if (!match) return line;
        if (index === 0) removedBeforeStart = match[0].length;
        changeBeforeEnd -= match[0].length;
        return line.slice(match[0].length);
      }).join("\n");
      editor.setRangeText(updated, lineStart, endLine, "preserve");
      var nextStart = Math.max(lineStart, start + (outdent ? -removedBeforeStart : 4));
      var nextEnd = Math.max(nextStart, end + changeBeforeEnd);
      editor.setSelectionRange(nextStart, nextEnd);
      dispatchEditorInput();
    }
    editor.addEventListener("input", syncEditor);
    editor.addEventListener("scroll", function () {
      if (gutter) gutter.scrollTop = editor.scrollTop;
      if (highlight) {
        highlight.scrollTop = editor.scrollTop;
        highlight.scrollLeft = editor.scrollLeft;
      }
    });
    doc.addEventListener("keydown", function (event) {
      if (event.target !== editor) return;
      var modifier = event.ctrlKey || event.metaKey;
      if (modifier && event.key === "Enter") {
        event.preventDefault();
        event.stopImmediatePropagation();
        if (run && !run.disabled) run.click();
        return;
      }
      if (modifier && event.key.toLowerCase() === "s") {
        event.preventDefault();
        event.stopImmediatePropagation();
        saveCode();
        return;
      }
      if (event.key === "Tab") {
        event.preventDefault();
        event.stopImmediatePropagation();
        indentSelection(event.shiftKey);
        return;
      }
      if (event.key === "Enter") {
        var cursor = editor.selectionStart;
        var selectionEnd = editor.selectionEnd;
        var lineStart = editor.value.lastIndexOf("\n", cursor - 1) + 1;
        var currentLine = editor.value.slice(lineStart, cursor);
        var indentation = (currentLine.match(/^[ \t]*/) || [""])[0];
        var increase = /:\s*(#.*)?$/.test(currentLine.trimEnd());
        editor.setRangeText("\n" + indentation + (increase ? "    " : ""), cursor, selectionEnd, "end");
        event.preventDefault();
        event.stopImmediatePropagation();
        dispatchEditorInput();
      }
    }, true);
    copy.addEventListener("click", copyCode);
    save.addEventListener("click", saveCode);
    clear.addEventListener("click", function () {
      setOutput("");
      tell(doc, "Console cleared.", false);
    });
    exit.addEventListener("click", function () {
      var active = activePlaygroundRun;
      if (active && active.doc === doc) {
        active.cancelled = true;
        if (active.workerRun) active.workerRun.cancel();
      }
      if (typeof window.kiteGoBack === "function") window.kiteGoBack();
      else navigate("learn");
    });
    stop.addEventListener("click", function () {
      var active = activePlaygroundRun;
      if (!active || active.doc !== doc) return;
      stop.disabled = true;
      stop.textContent = "Stopping…";
      active.cancelled = true;
      if (active.workerRun) active.workerRun.cancel();
      output.classList.remove("err");
      setOutput("Execution stopped.");
    });
    if (run) run.title = "Run code (Ctrl/Command+Enter)";
    save.title = "Save code (Ctrl/Command+S)";

    var savedOutput = sessionStorage.getItem(playgroundOutputKey);
    output.textContent = savedOutput === null ? "Run code to see output." : savedOutput;
    output.classList.remove("err");
    dispatchEditorInput();
  }
  var legalDocuments = {
    "b-terms": {
      title: "Terms of Service",
      sections: [
        {
          title: "1. About these Terms",
          paragraphs: [
            "These Terms govern your access to and use of Learn Python with Kite (the “Service”), including its lessons, quizzes, coding challenges, Playground, account features and subscriptions. By creating an account or using the Service, you agree to these Terms. If you do not agree, do not use the Service."
          ]
        },
        {
          title: "2. Accounts and security",
          paragraphs: [
            "Provide a name and email address that you are entitled to use and keep your sign-in details secure. You are responsible for activity performed through your account. Tell us promptly if you believe it has been accessed without permission. Google sign-in, when available, is also subject to the relevant provider’s terms."
          ]
        },
        {
          title: "3. Acceptable use",
          paragraphs: [
            "Use Kite for lawful learning and personal development. Do not use it to break the law, harm people or systems, distribute malware, attempt unauthorized access, interfere with service availability, evade account or premium-content controls, or copy or misuse another person’s content. Do not put passwords, API keys, personal information or other secrets into the Playground or a challenge."
          ]
        },
        {
          title: "4. Lessons, code and other content",
          paragraphs: [
            "Kite’s software, brand, lessons and interface are provided for your personal learning use. Rights in those materials remain with their respective owners; these Terms do not transfer ownership or permit you to republish or commercially exploit them.",
            "You retain any rights you have in original code or other content you submit. Playground code runs in your browser and is not sent to Kite. When you submit a coding challenge, the app sends the test output to Kite to record your result; it does not send your source code. You are responsible for the content you submit and for having the rights to use it."
          ]
        },
        {
          title: "5. Premium plans and payments",
          paragraphs: [
            "The current advertised Premium prices are ZMW 19.99 per month and ZMW 99.99 per year. Twelve monthly payments at the advertised rate total ZMW 239.88; the annual plan is ZMW 139.89 less (approximately 58.3%). The purchase screen and Google Play checkout, when available, show the terms that apply to your transaction.",
            "Where enabled, Google Play purchases are verified by the Service and are managed through Google Play, including automatic renewal, cancellation, payment method and refund arrangements under its terms and applicable law. Zambian mobile-money purchases are prepaid for 30 or 365 days and do not automatically renew. A verified payment is required to activate or extend Premium. A mobile-money registration alone does not charge you or activate Premium. Never enter a mobile-money PIN in Kite. Contact Kite support about a payment discrepancy or refund request; mobile-money refunds are not currently available in-app and remain subject to applicable law. Payment initiation is unavailable unless a provider is configured."
          ]
        },
        {
          title: "6. Availability and service limitations",
          paragraphs: [
            "Kite is an educational service. Lessons, quizzes and code examples may contain errors and are not a promise of a particular learning, examination, employment or other outcome. Features depend on internet access and on the availability and configuration of authentication, hosting, payment, email and code-execution providers. We may update, suspend or discontinue a feature, including for maintenance or security."
          ]
        },
        {
          title: "7. Suspension and ending use",
          paragraphs: [
            "You may stop using the Service at any time. We may restrict or suspend access when reasonably needed to address misuse, a security risk, a legal requirement or a material breach of these Terms. The current app does not provide an in-app account-deletion control; contact us to request account closure. Any outstanding payment or other obligation remains subject to the applicable purchase terms."
          ]
        },
        {
          title: "8. Disclaimers and liability",
          paragraphs: [
            "The Service is provided on an “as available” basis. To the extent permitted by applicable law, Kite does not guarantee uninterrupted or error-free operation and disclaims implied warranties that may lawfully be excluded. Nothing in these Terms excludes or limits a right, warranty or liability that applicable law does not allow to be excluded or limited."
          ]
        },
        {
          title: "9. Changes and contact",
          paragraphs: [
            "We may revise these Terms as the Service changes. The date shown with the Terms will be updated when the text changes; where a notice or renewed agreement is required by law, we will provide it. For questions, use the Contact Us section in the app."
          ]
        }
      ]
    },
    "b-priv": {
      title: "Privacy Policy",
      sections: [
        {
          title: "1. Scope and contact",
          paragraphs: [
            "This notice describes how the current Learn Python with Kite app handles information. Provider choices and storage locations can vary by deployment; where a provider is enabled, its own privacy terms also apply. Contact details for privacy requests are in the Contact Us section."
          ]
        },
        {
          title: "2. Information the Service processes",
          paragraphs: [
            "Account information: the name and email address you provide, an account identifier, and authentication information. With local authentication, the server stores a salted password hash rather than the plaintext password. If Supabase authentication is configured, Supabase handles sign-in credentials and the app receives account information needed to provide your Kite account.",
            "Learning and activity information: lesson completion and scores, quiz or challenge activity, XP, streaks, achievement progress and activity timestamps. Quiz answers are processed to calculate a result; the app records each quiz's best score and XP rather than keeping the submitted answer list. Challenge results may be recorded as activity.",
            "Profile and preferences: account name and settings such as theme, language and the notification preference. The browser may also retain display-only profile customizations, such as a nickname or avatar color.",
            "Subscription information: selected plan, registration and payment status, expiry and renewal state. When Google Play verification is configured, the server receives the purchase token for verification and stores a hash and an encrypted copy for subscription checks. For a mobile-money registration, Kite stores the normalized Zambian phone number encrypted at rest and returns only its last four digits; when a payment provider is connected and a payment is initiated, the number and payment details are sent to that provider. Kite stores the transaction reference, selected plan, amount, status and timestamps needed to reconcile payment and entitlement. Kite never requests or stores a mobile-money PIN.",
            "Code and technical information: Playground code runs in your browser and is not sent to Kite. When you submit a coding challenge, the app sends the test output and result to Kite to record your progress, not the submitted source code. The hosting or web server may log ordinary request information such as IP address, requested path, time and response status.",
            "Support information: if you contact us by email or telephone, the details and message you choose to provide are handled by the relevant communications provider. Contact Us does not submit a message to or store one in the Kite app."
          ]
        },
        {
          title: "3. How information is used",
          paragraphs: [
            "Information is used to create and secure accounts; authenticate users; provide lessons, progress, quizzes, challenges and leaderboards; save account settings and in-app notification state; verify Premium purchases and apply entitlements; respond to support or privacy requests; and operate, troubleshoot and protect the Service."
          ]
        },
        {
          title: "4. What is visible to other users",
          paragraphs: [
            "The leaderboard can show the first word of an account name and its XP to signed-in users. It does not show the account email address. Do not use a name you do not want displayed there."
          ]
        },
        {
          title: "5. Storage and service providers",
          paragraphs: [
            "Account and learning records are stored in Supabase PostgreSQL. The app can also use Supabase for authentication, Google for OAuth sign-in when enabled, Google Play for purchase verification, PawaPay and the selected mobile-money provider for payments when enabled, and an SMTP provider for password-reset email. Python code runs in a browser Web Worker using WebAssembly and is not sent to a separate execution service. The app also requests fonts from Google Fonts; that request can expose ordinary connection details such as your IP address to Google.",
            "Authentication tokens and short-lived sign-in/navigation state are kept in browser session storage. Some interface preferences and profile customizations are kept in browser local storage. These are browser storage mechanisms, not a Kite account export or backup. Other providers may use their own cookies or storage under their own policies.",
            "These providers receive information only as needed for the feature they provide, or where disclosure is required by law. Their processing, security practices and data locations are governed by their own terms and configuration. The current app code contains no advertising or analytics integration and does not sell personal information."
          ]
        },
        {
          title: "6. Retention and security",
          paragraphs: [
            "Account, progress, activity and subscription records remain in the configured database while the account is in use and until they are removed by the service operator or a retention requirement applies. The current app has no automatic account-retention schedule and no in-app data-export or account-deletion control. Operational-log retention depends on the hosting provider and deployment.",
            "Local-auth passwords are stored as salted, one-way hashes. Stored Google Play purchase tokens and mobile-money registration numbers are encrypted by the app; phone-number encryption requires a stable server-side KITE_SECRET_KEY of at least 32 characters. Other safeguards, including transport security, database backups and provider access controls, depend on deployment configuration. No system can be guaranteed completely secure; use a unique password and do not submit secrets as code."
          ]
        },
        {
          title: "7. Your choices and privacy rights",
          paragraphs: [
            "You can update supported account details and settings in the app. Depending on the privacy law that applies to you, you may also have rights to request access, correction, deletion, restriction, portability or objection, or to withdraw consent where processing relies on consent. You can use the public Account and Data Deletion page or Contact Us to request deletion. We may need to verify your identity and may retain information where required or permitted by law."
          ]
        },
        {
          title: "8. Children and international processing",
          paragraphs: [
            "The current app does not verify age or provide a separate child-consent flow. A parent or guardian who believes a child has provided personal information may contact us to discuss it.",
            "The app does not fix a single hosting or storage country. If external providers are enabled, they may process information in locations determined by their service configuration. Contact us if you need details about a particular deployment."
          ]
        },
        {
          title: "9. Updates",
          paragraphs: [
            "We may update this notice when the Service or its providers change. We will update the date shown here; any additional notice required by applicable law will be provided."
          ]
        }
      ]
    }
  };
  function appendLegalParagraph(doc, parent, text) {
    var paragraph = doc.createElement("p");
    paragraph.textContent = text;
    paragraph.style.cssText = "margin:0 0 12px;line-height:1.55;color:var(--ink);font-size:14px";
    parent.appendChild(paragraph);
  }
  function renderLegalPage(doc, buttonId, trigger) {
    var overlay = doc.getElementById("ov");
    var sheet = doc.getElementById("sh");
    if (!overlay || !sheet) return;
    sheet.textContent = "";
    var title = buttonId === "b-con" ? "Contact Us" : legalDocuments[buttonId].title;
    var heading = doc.createElement("h4");
    heading.id = "st";
    heading.textContent = title;
    sheet.appendChild(heading);
    if (buttonId === "b-con") {
      var intro = doc.createElement("p");
      intro.className = "sub";
      intro.textContent = "For learning support or privacy requests, contact us directly.";
      sheet.appendChild(intro);
      var emailLabel = doc.createElement("p");
      emailLabel.className = "sub";
      emailLabel.textContent = "Email";
      sheet.appendChild(emailLabel);
      var email = doc.createElement("a");
      email.href = "mailto:learnwithkite.python@gmail.com";
      email.textContent = "learnwithkite.python@gmail.com";
      email.style.cssText = "display:block;margin:0 0 16px;color:var(--blue);font-weight:600;overflow-wrap:anywhere";
      sheet.appendChild(email);
      var phoneLabel = doc.createElement("p");
      phoneLabel.className = "sub";
      phoneLabel.textContent = "Phone";
      sheet.appendChild(phoneLabel);
      var phone = doc.createElement("a");
      phone.href = "tel:+260969830886";
      phone.textContent = "+260969830886";
      phone.style.cssText = "display:block;margin:0 0 16px;color:var(--blue);font-weight:600";
      sheet.appendChild(phone);
      appendLegalParagraph(doc, sheet, "The email link opens your email application. The phone link opens a dialer where your device supports it. The app does not store a Contact Us message.");
    } else {
      var updated = doc.createElement("p");
      updated.className = "note";
      updated.textContent = "Last updated: 14 November 2026";
      sheet.appendChild(updated);
      legalDocuments[buttonId].sections.forEach(function (section) {
        var subheading = doc.createElement("h5");
        subheading.textContent = section.title;
        subheading.style.cssText = "margin:18px 0 7px;font-size:15px;line-height:1.35;color:var(--ink)";
        sheet.appendChild(subheading);
        section.paragraphs.forEach(function (text) { appendLegalParagraph(doc, sheet, text); });
      });
      if (buttonId === "b-priv") {
        var privacyLink = doc.createElement("a");
        privacyLink.href = "/privacy.html";
        privacyLink.target = "_blank";
        privacyLink.rel = "noopener";
        privacyLink.textContent = "View public privacy policy";
        privacyLink.style.cssText = "display:block;margin:16px 0;color:var(--blue);font-weight:700";
        sheet.appendChild(privacyLink);
        var deletionLink = doc.createElement("a");
        deletionLink.href = "/account-deletion.html";
        deletionLink.target = "_blank";
        deletionLink.rel = "noopener";
        deletionLink.textContent = "Account and data deletion";
        deletionLink.style.cssText = "display:block;margin:8px 0 16px;color:var(--blue);font-weight:700";
        sheet.appendChild(deletionLink);
      }
    }
    var actions = doc.createElement("div");
    actions.className = "two";
    var close = doc.createElement("button");
    close.type = "button";
    close.className = "bt p";
    close.setAttribute("data-x", "");
    close.textContent = "Close";
    close.addEventListener("click", function () {
      if (trigger) setTimeout(function () { trigger.focus(); }, 0);
    });
    actions.appendChild(close);
    sheet.appendChild(actions);
    overlay.classList.add("on");
    close.focus();
  }
  var subscriptionPlanCache = {};

  function renderSubscriptionPlanFeatures(doc, list, features) {
    while (list.firstChild) list.removeChild(list.firstChild);
    (Array.isArray(features) ? features : []).forEach(function (feature) {
      var item = doc.createElement("li");
      item.textContent = feature;
      item.style.cssText = "margin:4px 0;line-height:1.45";
      list.appendChild(item);
    });
  }

  function renderSubscriptionPlans(doc, plans) {
    var grid = doc.getElementById("kite-plan-options");
    if (!grid) return;
    while (grid.firstChild) grid.removeChild(grid.firstChild);
    Object.keys(subscriptionPlanCache).forEach(function (key) { delete subscriptionPlanCache[key]; });
    var availablePlans = Array.isArray(plans) ? plans : [];
    if (!availablePlans.length) {
      grid.textContent = "No subscription plans are available right now.";
      return;
    }
    availablePlans.forEach(function (plan) {
      subscriptionPlanCache[plan.id] = plan;
      var card = doc.createElement("article");
      card.dataset.planId = plan.id;
      card.setAttribute("role", "listitem");
      card.style.cssText = "min-width:0;padding:16px;border:2px solid var(--line,#e3eaf5);border-radius:14px;background:var(--card,#fff);color:var(--ink,inherit);display:flex;flex-direction:column;gap:10px";

      var titleRow = doc.createElement("div");
      titleRow.style.cssText = "display:flex;align-items:flex-start;justify-content:space-between;gap:8px";
      var title = doc.createElement("h3");
      title.textContent = plan.name;
      title.style.cssText = "margin:0;font-size:17px;line-height:1.3";
      titleRow.appendChild(title);
      if (plan.best_value) {
        var badge = doc.createElement("span");
        badge.textContent = "Best value";
        badge.style.cssText = "flex:none;padding:3px 8px;border-radius:999px;background:var(--soft,#e8f0fe);color:var(--blue,#1d6bf0);font-size:12px;font-weight:700";
        titleRow.appendChild(badge);
      }
      card.appendChild(titleRow);

      var price = doc.createElement("p");
      price.textContent = subscriptionPlanPrice(plan) + (plan.period ? " / " + plan.period : "");
      price.style.cssText = "margin:0;font-size:22px;font-weight:750";
      card.appendChild(price);

      if (plan.best_value && plan.savings) {
        var savings = doc.createElement("p");
        var savingsAmount = String(plan.savings).replace(/^K\s*/, "");
        savings.textContent = "Save " + (plan.currency ? plan.currency + " " : "") +
          savingsAmount + (plan.percentage_savings ? " · " + plan.percentage_savings + " less" : "");
        savings.style.cssText = "margin:-6px 0 0;color:var(--mut,#66758d);font-size:13px";
        card.appendChild(savings);
      }

      var summary = doc.createElement("p");
      summary.textContent = plan.summary;
      summary.style.cssText = "margin:0;line-height:1.45";
      card.appendChild(summary);

      var featureHeading = doc.createElement("strong");
      featureHeading.textContent = "Included";
      featureHeading.style.fontSize = "13px";
      card.appendChild(featureHeading);
      var featureList = doc.createElement("ul");
      featureList.style.cssText = "margin:0;padding-left:20px;font-size:14px";
      renderSubscriptionPlanFeatures(doc, featureList, plan.features);
      card.appendChild(featureList);

      var limitation = doc.createElement("p");
      limitation.textContent = plan.premium
        ? "Mobile-money access is prepaid and does not renew automatically."
        : "Premium lessons, quizzes, and challenges are not included.";
      limitation.style.cssText = "margin:auto 0 0;padding-top:6px;color:var(--mut,#66758d);font-size:13px;line-height:1.4";
      card.appendChild(limitation);

      if (plan.premium) {
        var button = doc.createElement("button");
        button.type = "button";
        button.id = plan.id === "premium_monthly" ? "kite-monthly"
          : plan.id === "premium_annual" ? "kite-annual" : "kite-plan-" + plan.id;
        button.dataset.planId = plan.id;
        button.setAttribute("aria-pressed", "false");
        button.textContent = "Select plan";
        button.style.cssText = "width:100%;min-height:44px;margin-top:8px;padding:10px 14px;border:1px solid var(--blue,#1d6bf0);border-radius:9px;background:var(--card,#fff);color:var(--blue,#1d6bf0);font:600 15px system-ui;cursor:pointer";
        card.appendChild(button);
      } else {
        var current = doc.createElement("span");
        current.textContent = "Available now";
        current.style.cssText = "margin-top:8px;color:var(--mut,#66758d);font-size:13px;font-weight:600";
        card.appendChild(current);
      }
      grid.appendChild(card);
    });
  }

  function setSubscriptionPlanSelectionEnabled(doc, enabled) {
    Array.prototype.forEach.call(doc.querySelectorAll("#kite-plan-options button[data-plan-id]"), function (button) {
      button.disabled = !enabled;
      button.style.opacity = enabled ? "1" : "0.65";
      button.style.cursor = enabled ? "pointer" : "not-allowed";
    });
  }

  function selectSubscriptionPlan(doc, plan, registered) {
    if (!plan || !plan.premium) return false;
    var group = doc.getElementById("kite-subscription");
    var review = doc.getElementById("kite-plan-review");
    var summary = doc.getElementById("kite-selected-plan-summary");
    var continueButton = doc.getElementById("kite-continue-registration");
    var panel = doc.getElementById("kite-mobile-money");
    if (!group || !review || !summary || !continueButton) return false;

    group.dataset.selectedPlanId = plan.id;
    if (panel) panel.dataset.planId = plan.id;
    summary.textContent = subscriptionPlanDescription(plan);
    review.hidden = false;
    var billing = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.KiteBilling;
    var checkoutAvailable = group.dataset.checkoutAvailable !== "false";
    continueButton.textContent = !checkoutAvailable ? "Checkout unavailable"
      : billing && typeof billing.purchase === "function"
        ? "Continue to Google Play" : "Continue to mobile-money details";
    continueButton.hidden = Boolean(registered);
    continueButton.disabled = !checkoutAvailable;

    Array.prototype.forEach.call(doc.querySelectorAll("#kite-plan-options article"), function (card) {
      var selected = card.dataset.planId === plan.id;
      card.style.borderColor = selected ? "var(--blue,#1d6bf0)" : "var(--line,#e3eaf5)";
      card.style.boxShadow = selected ? "0 0 0 2px var(--soft,#e8f0fe)" : "none";
      var button = card.querySelector("button[data-plan-id]");
      if (button) {
        button.setAttribute("aria-pressed", String(selected));
        button.textContent = selected ? "Selected" : "Select plan";
      }
    });

    var details = doc.getElementById("kite-mm-plan-details");
    if (details) details.textContent = subscriptionPlanDescription(plan);
    return true;
  }

  function displaySubscriptionStatus(value) {
    return String(value || "Not available").toLowerCase().replace(/(^| )\w/g, function (match) {
      return match.toUpperCase();
    }).replace(/_/g, " ");
  }

  function clearSubscriptionPlanSelection(doc) {
    var group = doc.getElementById("kite-subscription");
    var review = doc.getElementById("kite-plan-review");
    var continueButton = doc.getElementById("kite-continue-registration");
    var panel = doc.getElementById("kite-mobile-money");
    if (group) delete group.dataset.selectedPlanId;
    if (panel) delete panel.dataset.planId;
    if (review) review.hidden = true;
    if (continueButton) continueButton.hidden = true;
    Array.prototype.forEach.call(doc.querySelectorAll("#kite-plan-options article"), function (card) {
      card.style.borderColor = "var(--line,#e3eaf5)";
      card.style.boxShadow = "none";
      var button = card.querySelector("button[data-plan-id]");
      if (button) {
        button.setAttribute("aria-pressed", "false");
        button.textContent = "Select plan";
      }
    });
  }

  function addSubscriptionSection(doc) {
    if (!paymentsEnabled()) return;
    var main = doc.querySelector(".scroll");
    if (!main || doc.getElementById("kite-subscription")) return;
    var heading = doc.createElement("h2");
    heading.textContent = "Subscription";
    var group = doc.createElement("div");
    group.className = "grp";
    group.id = "kite-subscription";
    group.innerHTML = "<div class=\"row\"><span class=\"l\" id=\"kite-plan-state\">Checking status...</span><span class=\"val\">Current plan</span></div>" +
      "<h3 style=\"margin:18px 16px 0;font-size:18px\">1. Compare available plans</h3>" +
      "<p class=\"sub\" style=\"padding:6px 16px 0\">Review each plan’s price, access, and renewal terms before choosing.</p>" +
      "<div id=\"kite-plan-options\" role=\"list\" aria-label=\"Available subscription plans\" style=\"display:grid;grid-template-columns:repeat(auto-fit,minmax(230px,1fr));gap:12px;padding:12px 16px\">Loading plans…</div>" +
      "<section id=\"kite-plan-review\" hidden style=\"margin:8px 16px 16px;padding:16px;border:1px solid var(--line,#e3eaf5);border-radius:12px;background:var(--soft,#e8f0fe)\">" +
      "<h3 style=\"margin:0 0 8px;font-size:17px\">2. Review your selection</h3>" +
      "<p id=\"kite-selected-plan-summary\" style=\"margin:0 0 12px;line-height:1.5\"></p>" +
      "<button class=\"kite-subscription-action kite-subscription-action-primary\" id=\"kite-continue-registration\" type=\"button\" hidden>Continue to mobile-money details</button></section>" +
      "<p class=\"sub\" id=\"kite-plan-summary\" aria-live=\"polite\" style=\"padding:8px 16px 0\">Checking subscription status...</p>" +
      "<button class=\"row\" type=\"button\" id=\"kite-sign-in\"><span class=\"l\">Sign in to continue</span><span class=\"val\">Sign in</span></button>" +
      "<button class=\"row\" type=\"button\" id=\"kite-manage\"><span class=\"l\">Manage subscription</span><span class=\"val\">Google Play</span></button>" +
      "<div id=\"kite-mobile-money\" hidden style=\"padding:16px;border-top:1px solid #e8e8e8\">" +
      "<h3 style=\"margin:0 0 8px;font-size:17px\">3. Mobile-money details</h3>" +
      "<p id=\"kite-mm-plan-details\" style=\"margin:0 0 12px\"></p>" +
      "<p class=\"sub\" style=\"margin:0 0 12px\">Enter the Zambian mobile-money number that should receive the payment authorization prompt.</p>" +
      "<h3 id=\"kite-registration-title\" hidden style=\"margin:16px 0 8px\">Registration confirmation</h3>" +
      "<div id=\"kite-registration-summary\" hidden style=\"margin:8px 0 14px;padding:12px;border:1px solid var(--line,#e3eaf5);border-radius:10px;background:var(--card,#fff)\">" +
      "<div style=\"display:grid;grid-template-columns:minmax(100px,0.8fr) minmax(0,1.2fr);gap:8px;font-size:14px\">" +
      "<strong>Plan</strong><span id=\"kite-registration-plan\"></span><strong>Price and term</strong><span id=\"kite-registration-price\"></span>" +
      "<strong>Mobile number</strong><span id=\"kite-registration-phone\"></span><strong>Registration reference</strong><span id=\"kite-registration-reference\" style=\"overflow-wrap:anywhere\"></span>" +
      "<strong>Payment reference</strong><span id=\"kite-payment-reference\" style=\"overflow-wrap:anywhere\"></span><strong>Subscription status</strong><span id=\"kite-registration-status\"></span>" +
      "<strong>Payment status</strong><span id=\"kite-payment-status\"></span><strong>Renewal</strong><span id=\"kite-registration-renewal\"></span>" +
      "<strong>Access until</strong><span id=\"kite-registration-expiry\"></span></div></div>" +
      "<label for=\"kite-mm-phone\" style=\"display:block;margin:10px 0 5px\">Zambian mobile-money number</label>" +
      "<div style=\"display:flex;align-items:center;gap:8px\"><span aria-hidden=\"true\" style=\"padding:10px 12px;border:1px solid #ccc;border-radius:8px;background:var(--page)\">+260</span><input id=\"kite-mm-phone\" type=\"tel\" autocomplete=\"tel-national\" inputmode=\"numeric\" maxlength=\"13\" placeholder=\"97 123 4567\" aria-describedby=\"kite-mm-phone-help\" style=\"box-sizing:border-box;min-width:0;flex:1;padding:10px;border:1px solid #ccc;border-radius:8px\"></div>" +
      "<p class=\"sub\" id=\"kite-mm-phone-help\" style=\"margin:6px 0 0\">Enter 9 digits. Your number is saved as +260XXXXXXXXX.</p>" +
      "<div id=\"kite-registration-actions\" style=\"display:flex;flex-wrap:wrap;gap:10px;align-items:center;margin-top:12px\">" +
      "<button class=\"kite-subscription-action kite-subscription-action-primary\" id=\"kite-mm-register\" type=\"button\">Register subscription</button>" +
      "<button class=\"kite-subscription-action kite-subscription-action-secondary\" id=\"kite-registration-back\" type=\"button\">Back to plans</button></div>" +
      "<label id=\"kite-payment-provider-label\" for=\"kite-payment-provider\" hidden style=\"display:block;margin:10px 0 5px\">Payment provider</label>" +
      "<select id=\"kite-payment-provider\" hidden style=\"width:100%;min-height:44px;padding:10px;border:1px solid #ccc;border-radius:8px\"><option value=\"\">Choose a provider</option></select>" +
      "<button id=\"kite-payment-initiate\" type=\"button\" hidden style=\"min-height:44px;margin:12px 0 0;padding:10px 14px\">Start mobile-money payment</button>" +
      "<label id=\"kite-mm-provider-label\" for=\"kite-mm-provider\" hidden style=\"display:block;margin:10px 0 5px\">Mobile-money provider</label>" +
      "<select id=\"kite-mm-provider\" hidden style=\"width:100%;min-height:44px;padding:10px;border:1px solid #ccc;border-radius:8px\"><option value=\"\">Choose a provider</option></select>" +
      "<button id=\"kite-mm-pay\" type=\"button\" hidden style=\"min-height:44px;margin:12px 0 0;padding:10px 14px\">Continue to payment</button>" +
      "<button id=\"kite-mm-check\" type=\"button\" hidden style=\"min-height:44px;margin:12px 0 0 8px;padding:10px 14px\">Check payment status</button>" +
      "<button id=\"kite-registration-check\" type=\"button\" hidden style=\"min-height:44px;margin:12px 0 0 8px;padding:10px 14px\">Refresh registration status</button>" +
      "<button id=\"kite-registration-cancel\" type=\"button\" hidden style=\"min-height:44px;margin:12px 0 0 8px;padding:10px 14px\">Cancel registration</button>" +
      "<button id=\"kite-registration-new\" type=\"button\" hidden style=\"min-height:44px;margin:12px 0 0 8px;padding:10px 14px\">Register another plan</button>" +
      "<p id=\"kite-mm-status\" role=\"status\" aria-live=\"polite\" style=\"margin:10px 0 0\"></p></div>" +
      "<p class=\"sub\" id=\"kite-billing-note\" hidden role=\"status\" aria-live=\"polite\" style=\"padding:0 16px 12px\"></p>";
    var actionStyles = doc.createElement("style");
    actionStyles.textContent =
      "#kite-subscription .kite-subscription-action{appearance:none;box-sizing:border-box;display:inline-flex;align-items:center;justify-content:center;min-height:48px;padding:12px 18px;border:1px solid transparent;border-radius:10px;font-family:inherit;font-size:15px;font-weight:650;line-height:1.2;text-align:center;cursor:pointer;transition:background-color .18s ease,border-color .18s ease,box-shadow .18s ease,filter .18s ease,transform .18s ease}" +
      "#kite-subscription .kite-subscription-action-primary{background:var(--blue-fill,var(--blue,#1d6bf0));border-color:var(--blue-fill,var(--blue,#1d6bf0));color:#fff;box-shadow:0 2px 6px rgba(29,107,240,.18)}" +
      "#kite-subscription .kite-subscription-action-primary:hover:not(:disabled){filter:brightness(.94);box-shadow:0 4px 10px rgba(29,107,240,.24);transform:translateY(-1px)}" +
      "#kite-subscription .kite-subscription-action-secondary{background:var(--card,#fff);border-color:var(--line,#dbe4f3);color:var(--blue,#1d6bf0)}" +
      "#kite-subscription .kite-subscription-action-secondary:hover:not(:disabled){background:var(--soft,#e8f0fe);border-color:var(--blue,#1d6bf0);box-shadow:0 3px 8px rgba(29,107,240,.12);transform:translateY(-1px)}" +
      "#kite-subscription .kite-subscription-action:focus-visible{outline:3px solid rgba(29,107,240,.35);outline-offset:2px}" +
      "#kite-subscription .kite-subscription-action:disabled{background:var(--soft,#e8f0fe);border-color:var(--line,#dbe4f3);color:var(--mut,#66758d);cursor:not-allowed;opacity:1;box-shadow:none;transform:none}" +
      "#kite-subscription #kite-continue-registration{min-width:220px;max-width:100%}" +
      "#kite-subscription #kite-registration-actions .kite-subscription-action{flex:1 1 180px}" +
      "@media(max-width:420px){#kite-subscription .kite-subscription-action{min-height:62px}}" +
      "@media(prefers-reduced-motion:reduce){#kite-subscription .kite-subscription-action{transition:none}#kite-subscription .kite-subscription-action:hover{transform:none}}";
    group.appendChild(actionStyles);
    var appPreferences = Array.prototype.find.call(main.querySelectorAll("h2"), function (item) { return item.textContent.trim() === "App Preferences"; });
    if (appPreferences) main.insertBefore(heading, appPreferences);
    else main.appendChild(heading);
    if (appPreferences) main.insertBefore(group, appPreferences);
    else main.appendChild(group);
    var signIn = doc.getElementById("kite-sign-in");
    var manage = doc.getElementById("kite-manage");
    if (signIn) signIn.style.display = "none";
    if (manage) manage.style.display = token() ? "flex" : "none";
    api("/api/plans").then(function (result) {
      renderSubscriptionPlans(doc, result.plans);
      group.dataset.checkoutAvailable = String(result.subscription_ready !== false);
      if (!token()) {
        var planState = doc.getElementById("kite-plan-state");
        var planSummary = doc.getElementById("kite-plan-summary");
        if (planState) planState.textContent = result.subscription_ready === false ? "Plan preview" : "Sign in required";
        if (planSummary) planSummary.textContent = result.subscription_ready === false
          ? result.availability_message
          : "Sign in to check your current subscription status.";
      }
      var mobileMoney = doc.getElementById("kite-mobile-money");
      if (mobileMoney && result.mobile_money) {
        mobileMoney.dataset.enabled = String(Boolean(result.mobile_money.enabled));
        var providerSelect = doc.getElementById("kite-mm-provider");
        (result.mobile_money.providers || []).forEach(function (item) {
          var option = doc.createElement("option");
          option.value = item.id;
          option.textContent = item.name;
          providerSelect.appendChild(option);
        });
        var legacyEnabled = Boolean(result.mobile_money.enabled);
        var legacyProviderLabel = doc.getElementById("kite-mm-provider-label");
        legacyProviderLabel.hidden = !legacyEnabled;
        legacyProviderLabel.style.display = legacyEnabled ? "block" : "none";
        providerSelect.hidden = !legacyEnabled;
        doc.getElementById("kite-mm-pay").hidden = true;
      }
      var paymentProviders = result.payment_providers || [];
      var billing = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.KiteBilling;
      var billingAvailable = Boolean(billing && typeof billing.purchase === "function");
      var mobileMoneyAvailable = Boolean(result.mobile_money && result.mobile_money.enabled);
      var note = doc.getElementById("kite-billing-note");
      if (signIn) {
        signIn.style.display = !token() &&
          (billingAvailable || mobileMoneyAvailable || paymentProviders.length) ? "flex" : "none";
      }
      if (note) note.hidden = true;
      var savedPlanId = mobileMoney && mobileMoney.dataset.planId;
      var pendingPeriod = sessionStorage.getItem(pendingPlanKey);
      if (!savedPlanId && (pendingPeriod === "monthly" || pendingPeriod === "annual")) {
        savedPlanId = "premium_" + pendingPeriod;
      }
      if (savedPlanId && subscriptionPlanCache[savedPlanId]) {
        selectSubscriptionPlan(doc, subscriptionPlanCache[savedPlanId], Boolean(sessionStorage.getItem(subscriptionRegistrationIdKey)));
      }
    }).catch(function (error) {
      var note = doc.getElementById("kite-billing-note");
      var planOptions = doc.getElementById("kite-plan-options");
      var planState = doc.getElementById("kite-plan-state");
      var planSummary = doc.getElementById("kite-plan-summary");
      if (planState) planState.textContent = "Status unavailable";
      if (planSummary) planSummary.textContent =
        "Kite could not verify your subscription status. Please try again when the service is available.";
      if (planOptions) showContentUnavailable(doc, planOptions, "subscription plans",
        function () { window.location.reload(); }, error);
      if (/sign in|session has expired/i.test(error.message)) {
        if (signIn) signIn.style.display = "flex";
        if (manage) manage.style.display = "none";
      }
      if (note) note.hidden = true;
    });
    if (token()) api("/api/subscription").then(function (data) {
      var state = doc.getElementById("kite-plan-state");
      if (state) state.textContent = data.premium ? "Kite Premium" : "Kite Free";
      var summary = doc.getElementById("kite-plan-summary");
      if (summary) {
        summary.textContent = data.premium
          ? "Current plan: Kite Premium. " + (data.auto_renew ? "Automatic renewal is enabled." : "This prepaid plan does not auto-renew.")
          : data.registration && data.registration.subscription_status === "PENDING_PAYMENT"
            ? "Current plan: Kite Free. Registration saved for " + data.registration.plan.name +
              "; payment status is " + data.registration.payment.status + ". Premium is not active."
            : "Current plan: Kite Free. No subscription is active.";
      }
      var manageValue = manage && manage.querySelector(".val");
      if (manageValue && data.billing_provider === "mobile_money") {
        manageValue.textContent = "Manual renewal";
      } else if (manageValue && data.billing_provider === "google_play") {
        manageValue.textContent = "Google Play";
      }
      if (data.expires_at) {
        var note = doc.getElementById("kite-billing-note");
        note.textContent = (data.billing_provider === "mobile_money"
          ? "Prepaid, does not auto-renew. Access ends"
          : data.auto_renew ? "Renews" : "Access ends") +
          " " + new Date(data.expires_at).toLocaleDateString();
        note.hidden = false;
      }
    }).catch(function (error) {
      var note = doc.getElementById("kite-billing-note");
      var state = doc.getElementById("kite-plan-state");
      var summary = doc.getElementById("kite-plan-summary");
      if (state) state.textContent = "Status unavailable";
      if (summary) summary.textContent =
        "Kite could not verify your subscription status. Please try again when the service is available.";
      if (note) {
        note.textContent = error.message;
        note.hidden = false;
      }
    });
    bindSubscriptionButtons(doc);
    if (signIn) signIn.addEventListener("click", function () { requestSubscriptionSignIn(); });
    bindMobileMoneyCheckout(doc);
    bindSubscriptionRegistration(doc);
  }

  function openMobileMoneyCheckout(doc, plan) {
    var panel = doc.getElementById("kite-mobile-money");
    var status = doc.getElementById("kite-mm-status");
    if (!panel || !plan || !plan.premium) return false;
    sessionStorage.removeItem(pendingPlanKey);
    panel.hidden = false;
    panel.dataset.planId = plan.id;
    var backToPlans = doc.getElementById("kite-registration-back");
    if (backToPlans) backToPlans.hidden = false;
    if (status) {
      status.textContent = "Enter your Zambia mobile-money number to register " + plan.name + ".";
    }
    var phone = doc.getElementById("kite-mm-phone");
    if (phone) phone.focus();
    return true;
  }

  function createMobileMoneyIdempotencyKey(doc) {
    var cryptoApi = doc.defaultView.crypto;
    if (!cryptoApi || typeof cryptoApi.getRandomValues !== "function") {
      throw new Error("Secure mobile-money checkout is unavailable in this browser.");
    }
    if (typeof cryptoApi.randomUUID === "function") return cryptoApi.randomUUID();
    var bytes = new Uint8Array(16);
    cryptoApi.getRandomValues(bytes);
    bytes[6] = (bytes[6] & 15) | 64;
    bytes[8] = (bytes[8] & 63) | 128;
    var hex = Array.prototype.map.call(bytes, function (byte) {
      return byte.toString(16).padStart(2, "0");
    }).join("");
    return hex.slice(0, 8) + "-" + hex.slice(8, 12) + "-" + hex.slice(12, 16) +
      "-" + hex.slice(16, 20) + "-" + hex.slice(20);
  }

  function bindMobileMoneyCheckout(doc) {
    var panel = doc.getElementById("kite-mobile-money");
    var pay = doc.getElementById("kite-mm-pay");
    var check = doc.getElementById("kite-mm-check");
    var status = doc.getElementById("kite-mm-status");
    if (!panel || !pay || !check || !status) return;
    var paymentId = sessionStorage.getItem(mobileMoneyPaymentKey);
    var pollCount = 0;
    var pollTimer = null;

    function pollPayment() {
      if (!paymentId) return;
      check.hidden = false;
      check.disabled = true;
      status.textContent = "Checking payment status…";
      api("/api/subscription/mobile-money/" + encodeURIComponent(paymentId)).then(function (result) {
        check.disabled = false;
        if (result.status === "COMPLETED" && result.premium) {
          sessionStorage.removeItem(mobileMoneyPaymentKey);
          sessionStorage.removeItem(mobileMoneyIdempotencyKey);
          var planState = doc.getElementById("kite-plan-state");
          if (planState) planState.textContent = "Kite Premium";
          status.textContent = "Payment confirmed. Prepaid Premium access is active" +
            (result.expires_at ? " until " + new Date(result.expires_at).toLocaleDateString() : "") +
            ". It will not auto-renew.";
          refreshVisibleNotificationBadge(doc);
          var billingNote = doc.getElementById("kite-billing-note");
          if (billingNote) {
            billingNote.textContent = "Prepaid, does not auto-renew. Access ends" +
              (result.expires_at ? " " + new Date(result.expires_at).toLocaleDateString() : "");
            billingNote.hidden = false;
          }
          check.hidden = true;
          pay.disabled = false;
          paymentId = null;
          return;
        }
        if (result.status === "FAILED") {
          sessionStorage.removeItem(mobileMoneyPaymentKey);
          sessionStorage.removeItem(mobileMoneyIdempotencyKey);
          status.textContent = "The payment was not completed. You can try again." +
            (result.failure_code ? " (" + result.failure_code + ")" : "");
          check.hidden = true;
          pay.disabled = false;
          paymentId = null;
          return;
        }
        if (result.status === "REVIEW_REQUIRED") {
          sessionStorage.removeItem(mobileMoneyPaymentKey);
          sessionStorage.removeItem(mobileMoneyIdempotencyKey);
          status.textContent = "The provider reported a payment that Kite could not verify. Premium access was not granted; contact support.";
          check.hidden = true;
          pay.disabled = true;
          paymentId = null;
          return;
        }
        status.textContent = "Payment is still processing. Approve it on your phone; Kite will enable Premium only after confirmation.";
        pollCount += 1;
        if (pollCount < 15) pollTimer = setTimeout(pollPayment, 4000);
        else status.textContent += " Use Check payment status to check again.";
      }).catch(function (error) {
        check.disabled = false;
        status.textContent = error.message + " You can safely check again.";
      });
    }

    pay.addEventListener("click", function () {
      var provider = doc.getElementById("kite-mm-provider");
      var phone = doc.getElementById("kite-mm-phone");
      var planId = panel.dataset.planId;
      var registrationId = panel.dataset.registrationId || sessionStorage.getItem(subscriptionRegistrationIdKey);
      var registrationKey = sessionStorage.getItem(subscriptionRegistrationAccessKey);
      if (!planId || !provider || !provider.value || !registrationId || !registrationKey) {
        status.textContent = "Register your subscription and choose a mobile-money provider first.";
        return;
      }
      var idempotencyKey = sessionStorage.getItem(mobileMoneyIdempotencyKey);
      try {
        if (!idempotencyKey) {
          idempotencyKey = createMobileMoneyIdempotencyKey(doc);
          sessionStorage.setItem(mobileMoneyIdempotencyKey, idempotencyKey);
        }
      } catch (error) {
        status.textContent = "We couldn't start this payment securely. Please try again.";
        return;
      }
      pay.disabled = true;
      status.textContent = "Submitting payment request…";
      api("/api/subscription/mobile-money", {
        plan_id: planId,
        provider: provider.value,
        phone_number: phone && !phone.disabled && phone.value.trim() ? phone.value.trim() : null,
        idempotency_key: idempotencyKey,
        registration_id: registrationId,
        registration_key: registrationKey
      }).then(function (result) {
        paymentId = result.payment_id;
        sessionStorage.setItem(mobileMoneyPaymentKey, paymentId);
        pollCount = 0;
        if (result.status === "FAILED") {
          sessionStorage.removeItem(mobileMoneyPaymentKey);
          sessionStorage.removeItem(mobileMoneyIdempotencyKey);
          pay.disabled = false;
          status.textContent = "The provider could not start this payment." +
            (result.failure_code ? " (" + result.failure_code + ")" : "");
          return;
        }
        if (pollTimer) clearTimeout(pollTimer);
        pollPayment();
      }).catch(function (error) {
        pay.disabled = false;
        status.textContent = error.message;
      });
    });
    check.addEventListener("click", function () {
      if (pollTimer) clearTimeout(pollTimer);
      pollCount = 0;
      pollPayment();
    });

    if (paymentId) {
      panel.hidden = false;
      pay.disabled = true;
      status.textContent = "Checking your pending mobile-money payment…";
      pollPayment();
    }
  }
  function normalizeZambianPhoneInput(value) {
    var trimmed = String(value || "").trim();
    if (!/^\+?[0-9\s().-]+$/.test(trimmed) || (trimmed.match(/\+/g) || []).length > 1 ||
        (trimmed.indexOf("+") > 0)) {
      throw new Error("Use digits and optional spaces, parentheses, or hyphens.");
    }
    var digits = trimmed.replace(/\D/g, "");
    if (digits.indexOf("00") === 0) digits = digits.slice(2);
    if (digits.indexOf("260") === 0) digits = digits.slice(3);
    else if (digits.indexOf("0") === 0) digits = digits.slice(1);
    if (digits.length !== 9 || !/^[79]/.test(digits)) {
      throw new Error("Enter a valid 9-digit Zambian mobile number, such as 97 123 4567.");
    }
    return "+260" + digits;
  }
  function formatZambianPhoneInput(input) {
    var digits = input.value.replace(/\D/g, "");
    if (digits.indexOf("00") === 0) digits = digits.slice(2);
    if (digits.indexOf("260") === 0) digits = digits.slice(3);
    else if (digits.indexOf("0") === 0) digits = digits.slice(1);
    digits = digits.slice(0, 9);
    input.value = digits.length > 5
      ? digits.slice(0, 2) + " " + digits.slice(2, 5) + " " + digits.slice(5)
      : digits.length > 2 ? digits.slice(0, 2) + " " + digits.slice(2) : digits;
  }
  function createSubscriptionAccessKey(doc) {
    var cryptoApi = doc.defaultView.crypto;
    if (!cryptoApi || typeof cryptoApi.getRandomValues !== "function") {
      throw new Error("Secure subscription registration is unavailable in this browser.");
    }
    var bytes = new Uint8Array(32);
    cryptoApi.getRandomValues(bytes);
    return Array.prototype.map.call(bytes, function (byte) {
      return byte.toString(16).padStart(2, "0");
    }).join("");
  }
  function subscriptionPlanDescription(plan) {
    var description = plan.name || "Selected plan";
    var price = subscriptionPlanPrice(plan);
    if (price) description += " · " + price;
    if (plan.period) description += " / " + plan.period;
    if (plan.summary) description += ". " + plan.summary;
    var features = Array.isArray(plan.features) ? plan.features : [];
    if (features.length) description += " Features: " + features.join("; ") + ".";
    return description;
  }

  function subscriptionPlanPrice(plan) {
    if (plan && plan.premium && plan.amount && plan.currency) {
      return plan.currency + " " + plan.amount;
    }
    return plan && plan.price ? plan.price : "";
  }

  function bindSubscriptionRegistration(doc) {
    var panel = doc.getElementById("kite-mobile-money");
    var phone = doc.getElementById("kite-mm-phone");
    var register = doc.getElementById("kite-mm-register");
    var status = doc.getElementById("kite-mm-status");
    var check = doc.getElementById("kite-registration-check");
    var cancel = doc.getElementById("kite-registration-cancel");
    var start = doc.getElementById("kite-payment-initiate");
    var providerSelect = doc.getElementById("kite-payment-provider");
    var newRegistration = doc.getElementById("kite-registration-new");
    var backToPlans = doc.getElementById("kite-registration-back");
    if (!panel || !phone || !register || !status || !check || !cancel || !start || !providerSelect) return;
    var registrationId = sessionStorage.getItem(subscriptionRegistrationIdKey);
    var accessKey = sessionStorage.getItem(subscriptionRegistrationAccessKey);
    var planCache = {};

    function renderRegistration(result) {
      registrationId = result.registration_id;
      panel.dataset.registrationId = registrationId;
      phone.value = result.phone_number || "";
      phone.disabled = true;
      var selectedPlan = result.plan;
      if (selectedPlan) {
        panel.dataset.planId = selectedPlan.id;
        selectSubscriptionPlan(doc, subscriptionPlanCache[selectedPlan.id] || selectedPlan, true);
      }
      var payment = result.payment || {};
      var confirmationTitle = doc.getElementById("kite-registration-title");
      if (confirmationTitle) {
        confirmationTitle.hidden = false;
        confirmationTitle.textContent = result.subscription_status === "ACTIVE"
          ? "Subscription active" : "Registration confirmation";
      }
      var registrationSummary = doc.getElementById("kite-registration-summary");
      if (registrationSummary) registrationSummary.hidden = false;
      var planName = doc.getElementById("kite-registration-plan");
      if (planName) planName.textContent = selectedPlan ? selectedPlan.name : "Premium";
      var priceAndTerm = doc.getElementById("kite-registration-price");
      if (priceAndTerm) priceAndTerm.textContent = selectedPlan
        ? subscriptionPlanPrice(selectedPlan) +
          (selectedPlan.period ? " / " + selectedPlan.period : "")
        : "See selected plan";
      var registrationPhone = doc.getElementById("kite-registration-phone");
      if (registrationPhone) registrationPhone.textContent = result.phone_number || "Not available";
      var registrationReference = doc.getElementById("kite-registration-reference");
      if (registrationReference) registrationReference.textContent = result.registration_id;
      var paymentReference = doc.getElementById("kite-payment-reference");
      if (paymentReference) paymentReference.textContent = payment.reference || "Not issued";
      var subscriptionStatus = doc.getElementById("kite-registration-status");
      if (subscriptionStatus) subscriptionStatus.textContent = displaySubscriptionStatus(result.subscription_status);
      var paymentStatus = doc.getElementById("kite-payment-status");
      if (paymentStatus) paymentStatus.textContent = displaySubscriptionStatus(payment.status || "NOT_INITIATED");
      var renewal = doc.getElementById("kite-registration-renewal");
      if (renewal) renewal.textContent = result.renewal === "manual" ? "Manual; does not auto-renew" : "Not applicable";
      var expiry = doc.getElementById("kite-registration-expiry");
      if (expiry) {
        var expiryDate = result.subscription_expires_at ? new Date(result.subscription_expires_at) : null;
        expiry.textContent = expiryDate && !isNaN(expiryDate.getTime())
          ? expiryDate.toLocaleDateString() : "Not active";
      }
      status.textContent = result.message +
        (payment.failure_code ? " Code: " + payment.failure_code : "");
      if (result.subscription_status === "ACTIVE" && payment.status === "SUCCESSFUL") {
        if (!token()) {
          recordGuestNotification(
            "payment-confirmed:" + registrationId,
            "Payment confirmed — Kite Premium active",
            result.message,
            "preferences",
            "payments"
          );
        }
        refreshVisibleNotificationBadge(doc);
      }
      if (payment.status === "FAILED" || payment.status === "CANCELLED" || payment.status === "EXPIRED" ||
          payment.status === "SUCCESSFUL") {
        sessionStorage.removeItem(subscriptionPaymentIdempotencyKey);
      }
      check.hidden = false;
      cancel.hidden = result.subscription_status !== "PENDING_PAYMENT" ||
        ["NOT_INITIATED", "FAILED", "CANCELLED", "EXPIRED"].indexOf(payment.status) < 0;
      register.hidden = true;
      if (newRegistration) newRegistration.hidden = result.subscription_status === "ACTIVE";
      if (backToPlans) backToPlans.hidden = true;
      setSubscriptionPlanSelectionEnabled(doc, false);
      var canStart = result.subscription_status !== "ACTIVE" &&
        ["NOT_INITIATED", "FAILED", "CANCELLED", "EXPIRED"].indexOf(payment.status) >= 0;
      start.hidden = !(providerSelect.options.length > 1 && canStart);
      var legacyPay = doc.getElementById("kite-mm-pay");
      if (legacyPay) {
        var legacyProviderAvailable = panel.dataset.enabled === "true";
        legacyPay.hidden = !(legacyProviderAvailable && canStart);
        legacyPay.textContent = legacyPay.hidden ? "Continue to payment" : "Start payment";
      }
    }

    function refreshRegistration(verify) {
      if (!registrationId || !accessKey) return Promise.resolve();
      check.disabled = true;
      status.textContent = "Refreshing your registration and payment status…";
      var path = "/api/subscription/registrations/" + encodeURIComponent(registrationId);
      var request = verify
        ? api(path + "/verify", {}, "POST", {"X-Kite-Registration-Key": accessKey})
        : api(path, null, "GET", {"X-Kite-Registration-Key": accessKey});
      return request.then(renderRegistration).catch(function (error) {
        if (error.status === 404) {
          sessionStorage.removeItem(subscriptionRegistrationIdKey);
          sessionStorage.removeItem(subscriptionRegistrationAccessKey);
          sessionStorage.removeItem(subscriptionRegistrationIdempotencyKey);
          sessionStorage.removeItem(subscriptionPaymentIdempotencyKey);
          sessionStorage.removeItem(mobileMoneyIdempotencyKey);
          registrationId = null;
          accessKey = null;
          delete panel.dataset.registrationId;
          phone.value = "";
          phone.disabled = false;
          panel.hidden = true;
          clearSubscriptionPlanSelection(doc);
          setSubscriptionPlanSelectionEnabled(doc, true);
          register.hidden = false;
          register.disabled = false;
          check.hidden = true;
          cancel.hidden = true;
          start.hidden = true;
          if (newRegistration) newRegistration.hidden = true;
          var confirmationTitle = doc.getElementById("kite-registration-title");
          if (confirmationTitle) confirmationTitle.hidden = true;
          var registrationSummary = doc.getElementById("kite-registration-summary");
          if (registrationSummary) registrationSummary.hidden = true;
          if (backToPlans) backToPlans.hidden = true;
          var planSummary = doc.getElementById("kite-plan-summary");
          if (planSummary) planSummary.textContent = "Saved registration not found. Choose a plan to register again.";
          return;
        }
        status.textContent = error.message;
      }).finally(function () { check.disabled = false; });
    }

    phone.addEventListener("input", function () { formatZambianPhoneInput(phone); });
    phone.addEventListener("blur", function () {
      if (!phone.value.trim()) return;
      try {
        normalizeZambianPhoneInput(phone.value);
        phone.setCustomValidity("");
      } catch (error) {
        phone.setCustomValidity(error.message);
      }
    });
    if (backToPlans) backToPlans.addEventListener("click", function () {
      if (registrationId) return;
      panel.hidden = true;
      phone.setCustomValidity("");
      var planSummary = doc.getElementById("kite-plan-summary");
      if (planSummary) planSummary.textContent = "Review your selected plan before continuing.";
    });
    register.addEventListener("click", function () {
      var planId = panel.dataset.planId;
      var normalizedPhone;
      if (!planId) {
        status.textContent = "Choose a Premium plan before registering.";
        return;
      }
      try {
        normalizedPhone = normalizeZambianPhoneInput(phone.value);
      } catch (error) {
        phone.setCustomValidity(error.message);
        phone.reportValidity();
        status.textContent = error.message;
        return;
      }
      phone.setCustomValidity("");
      try {
        if (!sessionStorage.getItem(subscriptionRegistrationIdempotencyKey)) {
          sessionStorage.setItem(subscriptionRegistrationIdempotencyKey, createMobileMoneyIdempotencyKey(doc));
        }
        if (!sessionStorage.getItem(subscriptionRegistrationAccessKey)) {
          sessionStorage.setItem(subscriptionRegistrationAccessKey, createSubscriptionAccessKey(doc));
        }
      } catch (error) {
        status.textContent = error.message;
        return;
      }
      accessKey = sessionStorage.getItem(subscriptionRegistrationAccessKey);
      register.disabled = true;
      status.textContent = "Saving your subscription registration…";
      api("/api/subscription/registrations", {
        plan_id: planId,
        phone_number: normalizedPhone,
        idempotency_key: sessionStorage.getItem(subscriptionRegistrationIdempotencyKey),
        access_key: accessKey
      }).then(function (result) {
        registrationId = result.registration_id;
        sessionStorage.setItem(subscriptionRegistrationIdKey, registrationId);
        sessionStorage.removeItem(subscriptionRegistrationIdempotencyKey);
        phone.value = "";
        renderRegistration(result);
      }).catch(function (error) {
        if (error.status === 422) {
          sessionStorage.removeItem(subscriptionRegistrationIdempotencyKey);
          sessionStorage.removeItem(subscriptionRegistrationAccessKey);
        }
        status.textContent = error.message;
        register.disabled = false;
      });
    });
    check.addEventListener("click", function () { refreshRegistration(true); });
    cancel.addEventListener("click", function () {
      if (!registrationId || !accessKey) return;
      cancel.disabled = true;
      api("/api/subscription/registrations/" + encodeURIComponent(registrationId) + "/cancel", {}, "POST", {
        "X-Kite-Registration-Key": accessKey
      }).then(renderRegistration).catch(function (error) {
        status.textContent = error.message;
      }).finally(function () { cancel.disabled = false; });
    });
    if (newRegistration) newRegistration.addEventListener("click", function () {
      sessionStorage.removeItem(subscriptionRegistrationIdKey);
      sessionStorage.removeItem(subscriptionRegistrationAccessKey);
      sessionStorage.removeItem(subscriptionRegistrationIdempotencyKey);
      sessionStorage.removeItem(subscriptionPaymentIdempotencyKey);
      sessionStorage.removeItem(mobileMoneyIdempotencyKey);
      sessionStorage.removeItem(pendingPlanKey);
      registrationId = null;
      accessKey = null;
      delete panel.dataset.registrationId;
      phone.value = "";
      phone.disabled = false;
      panel.hidden = true;
      clearSubscriptionPlanSelection(doc);
      setSubscriptionPlanSelectionEnabled(doc, true);
      register.hidden = false;
      register.disabled = false;
      check.hidden = true;
      cancel.hidden = true;
      start.hidden = true;
      newRegistration.hidden = true;
      if (backToPlans) backToPlans.hidden = true;
      var confirmationTitle = doc.getElementById("kite-registration-title");
      if (confirmationTitle) confirmationTitle.hidden = true;
      var registrationSummary = doc.getElementById("kite-registration-summary");
      if (registrationSummary) registrationSummary.hidden = true;
      var planSummary = doc.getElementById("kite-plan-summary");
      if (planSummary) planSummary.textContent = "Choose a plan to begin another registration.";
    });
    start.addEventListener("click", function () {
      if (!registrationId || !accessKey || !providerSelect.value) {
        status.textContent = "Register first and choose an available payment provider.";
        return;
      }
      start.disabled = true;
      status.textContent = "Requesting payment initiation…";
      var paymentIdempotencyKey = sessionStorage.getItem(subscriptionPaymentIdempotencyKey);
      try {
        if (!paymentIdempotencyKey) {
          paymentIdempotencyKey = createMobileMoneyIdempotencyKey(doc);
          sessionStorage.setItem(subscriptionPaymentIdempotencyKey, paymentIdempotencyKey);
        }
      } catch (error) {
        start.disabled = false;
        status.textContent = error.message;
        return;
      }
      api("/api/subscription/registrations/" + encodeURIComponent(registrationId) + "/payments", {
        provider_id: providerSelect.value,
        idempotency_key: paymentIdempotencyKey
      }, "POST", {"X-Kite-Registration-Key": accessKey}).then(function (result) {
        renderRegistration(result);
      }).catch(function (error) {
        status.textContent = error.message;
        if (/sign in and link this registration/i.test(error.message)) {
          var signIn = doc.getElementById("kite-sign-in");
          if (signIn) signIn.style.display = "flex";
        }
      }).finally(function () { start.disabled = false; });
    });
    if (registrationId && accessKey) {
      panel.hidden = false;
      check.hidden = false;
      register.hidden = true;
      if (backToPlans) backToPlans.hidden = true;
      if (token()) {
        api("/api/subscription/registrations/" + encodeURIComponent(registrationId) + "/claim", {
          access_key: accessKey
        }).then(renderRegistration).catch(function (error) {
          if (error.status === 404 || error.status === 409) return refreshRegistration(false);
          status.textContent = error.message;
        });
      } else {
        refreshRegistration(false);
      }
    }
    api("/api/plans").then(function (result) {
      (result.plans || []).forEach(function (plan) { planCache[plan.id] = plan; });
      while (providerSelect.options.length > 1) providerSelect.remove(1);
      (result.payment_providers || []).forEach(function (item) {
        var option = doc.createElement("option");
        option.value = item.id;
        option.textContent = item.name;
        providerSelect.appendChild(option);
      });
      var hasProviders = providerSelect.options.length > 1;
      var providerLabel = doc.getElementById("kite-payment-provider-label");
      providerLabel.hidden = !hasProviders;
      providerLabel.style.display = hasProviders ? "block" : "none";
      providerSelect.hidden = !hasProviders;
      start.hidden = !hasProviders || !registrationId;
      var planId = panel.dataset.planId;
      var pendingPeriod = sessionStorage.getItem(pendingPlanKey);
      if (!planId && (pendingPeriod === "monthly" || pendingPeriod === "annual")) {
        planId = "premium_" + pendingPeriod;
      }
      if (planId && planCache[planId]) {
        var selected = planCache[planId];
        selectSubscriptionPlan(doc, selected, Boolean(registrationId));
      }
      setSubscriptionPlanSelectionEnabled(doc, !registrationId);
      if (registrationId && accessKey) refreshRegistration(false);
    }).catch(function (error) {
      status.textContent = error.message;
    });
  }
      function setText(doc, selector, text) {
        var node = doc.querySelector(selector);
        if (node) node.textContent = text;
      }
      function updateNotificationBadge(doc, count) {
        var button = doc.getElementById("bell");
        if (!button) return;
        var badge = doc.getElementById("kite-notification-count");
        button.style.position = "relative";
        button.setAttribute("aria-label", count ? "Notifications, " + count + " unread" : "Notifications");
        if (!count) {
          if (badge) badge.remove();
          return;
        }
        if (!badge) {
          badge = doc.createElement("span");
          badge.id = "kite-notification-count";
          badge.setAttribute("aria-hidden", "true");
          badge.style.cssText = "position:absolute;top:0;right:0;min-width:17px;height:17px;padding:0 4px;border-radius:99px;background:#b42336;color:#fff;font:700 10px/17px system-ui;text-align:center";
          button.appendChild(badge);
        }
        badge.textContent = count > 99 ? "99+" : String(count);
      }
      window.kiteRefreshNotifications = refreshNotificationBadge;
      function hydrateShellUser(doc, me) {
        try {
          if (!me && token()) {
            setMoreMenuAuthState(true);
            if (!shellUserRequest) {
              shellUserRequest = api("/api/me").then(function (account) {
                hydrateShellUser(doc, account);
              }).catch(function (error) {
                if (error.status === 401) {
                  clearAuthTokens();
                  hydrateShellUser(doc, null);
                } else tell(doc, error.message, true);
              }).finally(function () {
                shellUserRequest = null;
              });
            }
            return;
          }
          setMoreMenuAuthState(Boolean(me), doc);
          var who = document.getElementById("kite-pn-who");
          if (!who) return;
          var avatar = who.querySelector(".av");
          var name = who.querySelector("b");
          var detail = who.querySelector("small");
          if (!me) {
            if (avatar) avatar.textContent = "G";
            if (name) name.textContent = "Guest";
            if (detail) detail.textContent = "Progress is stored on this device";
            return;
          }
          if (avatar) avatar.textContent = me.name.trim().charAt(0).toUpperCase();
          if (name) name.textContent = me.name.split(" ")[0];
          if (detail) detail.textContent = Number(me.xp).toLocaleString() + " XP" +
            (paymentsEnabled() ? " · " + (me.premium ? "Kite Premium" : "Kite Free") : " · Python Learner");
        } catch (error) {
          console.error("Could not update the Kite navigation profile.", error);
        }
      }
      function prepareHomeLoading(doc) {
        var progressRegion = doc.querySelector(".pc");
        if (progressRegion) progressRegion.setAttribute("aria-busy", "true");
        var metrics = doc.querySelector(".pc .r2");
        if (metrics) metrics.style.visibility = "hidden";
        var progressBar = doc.querySelector(".pc .bar");
        if (progressBar) {
          progressBar.style.visibility = "hidden";
          progressBar.removeAttribute("aria-valuenow");
          progressBar.setAttribute("aria-valuetext", "Loading progress");
        }
        var note = doc.querySelector(".pc small");
        if (note) {
          note.setAttribute("role", "status");
          note.textContent = "Loading progress...";
        }
        var lessonCard = doc.querySelector(".lc:not(.kite-guest-progress)");
        if (lessonCard) lessonCard.style.display = "none";
      }
      function revealHomeProgress(doc) {
        var progressRegion = doc.querySelector(".pc");
        if (progressRegion) progressRegion.removeAttribute("aria-busy");
        var metrics = doc.querySelector(".pc .r2");
        if (metrics) metrics.style.visibility = "";
        var progressBar = doc.querySelector(".pc .bar");
        if (progressBar) progressBar.style.visibility = "";
      }
      function showHomeUnavailable(doc, error) {
        var heading = doc.querySelector("h1");
        if (heading) heading.textContent = "Dashboard unavailable";
        var note = doc.querySelector(".pc small");
        if (note) note.textContent = "Progress data is currently unavailable.";
        var lessonCard = doc.querySelector(".lc:not(.kite-guest-progress)");
        if (lessonCard) lessonCard.style.display = "";
        showContentUnavailable(doc, lessonCard, "learning summary",
          function () { window.location.reload(); }, error);
        setText(doc, "#pct", "—");
        var fill = doc.getElementById("fill");
        if (fill) fill.style.width = "0";
        var progressBar = doc.querySelector('[role="progressbar"]');
        if (progressBar) {
          progressBar.removeAttribute("aria-valuenow");
          progressBar.setAttribute("aria-valuetext", "Unavailable");
        }
        revealHomeProgress(doc);
      }
      var PYTHON_STAGES = [
        {
          id: "foundations",
          num: "Stage 01",
          shortLabel: "01 · Foundations",
          title: "Foundations & Core Syntax",
          summary: "First programs, variables, data types, operators, and clean input/output.",
          modules: ["python-foundations", "python-types", "python-conditions"]
        },
        {
          id: "core-logic",
          num: "Stage 02",
          shortLabel: "02 · Logic & Functions",
          title: "Logic, Loops & Functions",
          summary: "Control flow, iteration, lists, and reusable, composable functions.",
          modules: ["python-loops", "python-lists", "python-functions"]
        },
        {
          id: "data-files",
          num: "Stage 03",
          shortLabel: "03 · Data & Files",
          title: "Text, Data Structures & Files",
          summary: "Strings, dictionaries, sets, tuples, pathlib, and JSON data pipelines.",
          modules: ["python-strings", "python-mappings", "python-files"]
        },
        {
          id: "pro-engineering",
          num: "Stage 04",
          shortLabel: "04 · Pro Python",
          title: "Debugging, OOP & Pro Python",
          summary: "Tracebacks, testing, classes & objects, generators, and real-world architecture.",
          modules: ["python-errors", "python-oop", "python-advanced"]
        }
      ];
      function kiteJourneyRank(completedCount, xp) {
        if (completedCount >= 75 || xp >= 1800) return "Python Engineer";
        if (completedCount >= 45 || xp >= 950) return "Data Craftsman";
        if (completedCount >= 20 || xp >= 400) return "Logic Specialist";
        if (completedCount >= 5 || xp >= 100) return "Syntax Builder";
        return "Python Explorer";
      }
      function hydrateHome(doc, me) {
        prepareHomeLoading(doc);
        Promise.all([
          Promise.resolve(me),
          me ? api("/api/progress") : Promise.resolve(null),
          api("/api/lessons")
        ]).then(function (values) {
          var progress = values[1], lessons = values[2];
          var guestProgress = me ? null : readGuestProgress(doc);
          var freeLessons = lessons.filter(function (lesson) { return !lesson.premium; });
          var progressLessons = me ? lessons : freeLessons;
          var completedIds = me ? progress.completed_lessons : guestProgress.completed_lessons;
          var completed = progressLessons.filter(function (lesson) {
            return completedIds.indexOf(lesson.id) >= 0;
          }).length;
          var total = me ? lessons.length : freeLessons.length;
          setText(doc, "h1", me ? "Hello, " + me.name.split(" ")[0] + "!" : "Welcome, Guest");
          var percent = total ? Math.round(completed / total * 100) : 0;
          function applyProgress() {
            setText(doc, "#pct", percent + "%");
            var fill = doc.getElementById("fill");
            if (fill) fill.style.width = percent + "%";
            var bar = doc.querySelector('[role="progressbar"]');
            if (bar) {
              bar.setAttribute("aria-valuenow", String(percent));
              bar.removeAttribute("aria-valuetext");
            }
          }
          applyProgress();
          revealHomeProgress(doc);
          var xpValue = me ? Number(progress?.xp ?? me.xp ?? 0) : completed * 25;
          var streakValue = me ? Number(progress?.streak ?? me.streak ?? 0) : 0;
          var challengesSolved = me ? Number(progress?.challenge_count || 0) : 0;
          var heroCard = doc.querySelector(".pc");
          if (heroCard) {
            var heroHead = heroCard.querySelector(".r");
            if (heroHead) {
              var oldRank = heroHead.querySelector(".kp-rank-pill");
              if (oldRank) oldRank.remove();
              var rankPill = doc.createElement("span");
              rankPill.className = "kp-rank-pill";
              rankPill.textContent = kiteJourneyRank(completed, xpValue);
              heroHead.appendChild(rankPill);
            }
            var oldStats = heroCard.querySelector(".kp-hero-stats");
            if (oldStats) oldStats.remove();
            var statsGrid = doc.createElement("div");
            statsGrid.className = "kp-hero-stats";
            [
              [completed + " / " + total, "Lessons mastered"],
              [String(challengesSolved), "Challenges solved"],
              [streakValue + (streakValue === 1 ? " day" : " days"), "Active streak"],
              [xpValue + " XP", "Total earned"]
            ].forEach(function (pair) {
              var stat = doc.createElement("div");
              stat.className = "kp-hero-stat";
              var val = doc.createElement("strong");
              val.textContent = pair[0];
              var lbl = doc.createElement("span");
              lbl.textContent = pair[1];
              stat.append(val, lbl);
              statsGrid.appendChild(stat);
            });
            heroCard.appendChild(statsGrid);
          }
          var next;
          if (me) {
            next = lessons.find(function (lesson) { return lesson.started && !lesson.locked; }) ||
              lessons.find(function (lesson) { return !lesson.completed && !lesson.locked; });
          } else {
            next = freeLessons.find(function (lesson) {
              return guestProgress.last_lesson === lesson.id &&
                guestProgress.completed_lessons.indexOf(lesson.id) < 0;
            }) || freeLessons.find(function (lesson) {
              return guestProgress.started_lessons.indexOf(lesson.id) >= 0;
            }) || freeLessons.find(function (lesson) {
              return guestProgress.completed_lessons.indexOf(lesson.id) < 0;
            });
          }
          var note = doc.querySelector(".pc small");
          if (note) note.textContent = me
            ? completed + " of " + total + " published lessons completed · synced to your account"
            : completed + " of " + total + " lessons completed · saved on this device";
          var welcomeMessage = doc.querySelector("main h1 + p");
          if (welcomeMessage) {
            if (!completed) {
              welcomeMessage.textContent = "Your guided Python journey is ready — 101 interactive lessons, 96 coding challenges, and live browser Python 3.";
            } else if (completed >= total) {
              welcomeMessage.textContent = "You’ve completed every published lesson. Keep sharpening your engineering skills with coding challenges.";
            } else {
              welcomeMessage.textContent = "You’ve mastered " + completed + " lesson" +
                (completed === 1 ? "" : "s") + ". Continue right where you left off.";
            }
          }
          if (me) {
            api("/api/notifications/unread-count").then(function (value) {
              updateNotificationBadge(doc, Number(value.count) || 0);
            }).catch(function (error) { tell(doc, error.message, true); });
          } else {
            updateNotificationBadge(doc, readGuestNotifications().filter(function (item) { return !item.read; }).length);
          }
          var lessonCard = doc.querySelector(".lc:not(.kite-guest-progress)");
          if (lessonCard) {
            lessonCard.style.display = next ? "" : "none";
            if (next) {
              var cardBody = lessonCard.querySelector("div");
              if (cardBody) {
                var oldEyebrow = cardBody.querySelector(".kp-lesson-eyebrow");
                if (oldEyebrow) oldEyebrow.remove();
                var eyebrow = doc.createElement("span");
                eyebrow.className = "kp-lesson-eyebrow";
                eyebrow.textContent = "MODULE " + String(next.module_order || 1).padStart(2, "0") +
                  " · " + (next.module_title || "Python") + " · ~5 min";
                cardBody.insertBefore(eyebrow, cardBody.firstChild);
              }
              setText(doc, ".lc:not(.kite-guest-progress) h3", next.title);
              setText(doc, ".lc:not(.kite-guest-progress) p", next.description);
              var continueButton = lessonCard.querySelector("button");
              if (continueButton) {
                continueButton.textContent = completed ? "Resume Lesson →" : "Start First Lesson →";
                continueButton.setAttribute("data-t", "Lesson: " + next.title);
              }
            }
          }
          if (next) sessionStorage.setItem("kite.lessonId", next.id);
          // 4-Stage Python Mastery Roadmap
          var scrollHost = doc.querySelector(".scroll");
          if (scrollHost) {
            var oldRoadmap = doc.getElementById("kite-home-roadmap");
            if (oldRoadmap) oldRoadmap.remove();
            var roadmap = doc.createElement("section");
            roadmap.id = "kite-home-roadmap";
            roadmap.className = "kp-roadmap";
            roadmap.setAttribute("aria-label", "Your Python Mastery Roadmap");
            var rmHead = doc.createElement("div");
            rmHead.className = "kp-roadmap-head";
            var rmTitle = doc.createElement("h2");
            rmTitle.textContent = "Your Python Mastery Roadmap";
            var rmSub = doc.createElement("span");
            rmSub.textContent = "4 structured stages · 12 modules";
            rmHead.append(rmTitle, rmSub);
            var rmGrid = doc.createElement("div");
            rmGrid.className = "kp-roadmap-grid";
            PYTHON_STAGES.forEach(function (stage) {
              var stageLessons = progressLessons.filter(function (l) {
                return stage.modules.indexOf(l.module_id) >= 0;
              });
              var stageDone = stageLessons.filter(function (l) {
                return completedIds.indexOf(l.id) >= 0;
              }).length;
              var stagePct = stageLessons.length ? Math.round(stageDone / stageLessons.length * 100) : 0;
              var card = doc.createElement("button");
              card.type = "button";
              card.className = "kp-stage-card";
              var top = doc.createElement("div");
              top.className = "kp-stage-top";
              var num = doc.createElement("span");
              num.className = "kp-stage-num";
              num.textContent = stage.num;
              var pctBadge = doc.createElement("span");
              pctBadge.className = "kp-stage-pct" + (stagePct >= 100 ? " is-done" : "");
              pctBadge.textContent = stagePct >= 100 ? "Mastered" : stagePct + "%";
              top.append(num, pctBadge);
              var heading = doc.createElement("strong");
              heading.textContent = stage.title;
              var summary = doc.createElement("p");
              summary.textContent = stage.summary;
              var bar = doc.createElement("div");
              bar.className = "kp-stage-bar";
              var barFill = doc.createElement("i");
              barFill.style.width = stagePct + "%";
              bar.appendChild(barFill);
              var meta = doc.createElement("span");
              meta.className = "kp-stage-meta";
              meta.textContent = stageDone + " of " + stageLessons.length + " lessons complete";
              card.append(top, heading, summary, bar, meta);
              card.addEventListener("click", function () {
                try { sessionStorage.setItem("kite.learnStage", stage.id); } catch (e) { /* ignore */ }
                navigate("learn");
              });
              rmGrid.appendChild(card);
            });
            roadmap.append(rmHead, rmGrid);
            var qa = scrollHost.querySelector(".qa");
            var qaHead = qa && qa.previousElementSibling;
            if (qaHead) scrollHost.insertBefore(roadmap, qaHead);
            else scrollHost.appendChild(roadmap);
          }
          if (me) addGuestProgressPrompt(doc, doc.querySelector(".scroll"), true);
          prefetchCurriculum();
        }).catch(function (error) {
          showHomeUnavailable(doc, error);
        });
      }
      function hydrateLearn(doc) {
        var premiumPreview = isPremiumLessonPreview();
        api("/api/modules").then(function (modules) {
          var list = doc.getElementById("mods");
          if (!list) return;
          var guestProgress = token() || !authRestorationSettled ? null : readGuestProgress(doc);
          var oldSearch = doc.getElementById("kite-learning-search");
          if (oldSearch) oldSearch.closest(".kite-learning-tools").remove();
          list.textContent = "";
          var tools = doc.createElement("div");
          tools.className = "kite-learning-tools";
          var searchLabel = doc.createElement("label");
          searchLabel.className = "kite-learning-search-label";
          searchLabel.setAttribute("for", "kite-learning-search");
          searchLabel.textContent = "Find a lesson";
          var search = doc.createElement("input");
          search.type = "search";
          search.id = "kite-learning-search";
          search.className = "kite-learning-search";
          search.placeholder = "Search lessons, topics, or Python concepts";
          search.autocomplete = "off";
          search.setAttribute("aria-describedby", "kite-learning-search-status");
          var activeStage = "all";
          try {
            var requestedStage = sessionStorage.getItem("kite.learnStage");
            if (requestedStage) {
              sessionStorage.removeItem("kite.learnStage");
              if (PYTHON_STAGES.some(function (s) { return s.id === requestedStage; })) {
                activeStage = requestedStage;
              }
            }
          } catch (e) { /* ignore storage errors */ }
          var filterBar = doc.createElement("div");
          filterBar.className = "kp-stage-filters";
          filterBar.setAttribute("role", "group");
          filterBar.setAttribute("aria-label", "Filter curriculum by stage");
          var filterButtons = [];
          [{ id: "all", shortLabel: "All Stages (" + modules.length + ")" }].concat(PYTHON_STAGES).forEach(function (st) {
            var pill = doc.createElement("button");
            pill.type = "button";
            pill.className = "kp-filter-pill";
            pill.dataset.stageFilter = st.id;
            pill.setAttribute("aria-pressed", String(activeStage === st.id));
            pill.textContent = st.shortLabel;
            filterBar.appendChild(pill);
            filterButtons.push(pill);
          });
          var searchStatus = doc.createElement("p");
          searchStatus.id = "kite-learning-search-status";
          searchStatus.className = "kite-learning-search-status";
          searchStatus.setAttribute("role", "status");
          searchStatus.setAttribute("aria-live", "polite");
          tools.append(searchLabel, search, filterBar, searchStatus);
          list.parentNode.insertBefore(tools, list);
          if (premiumPreview) {
            var previewNotice = doc.createElement("li");
            previewNotice.setAttribute("role", "status");
            previewNotice.style.cssText = "list-style:none;padding:12px 14px;margin:0 0 12px;border-radius:12px;background:#fff7e6;color:#74551a";
            previewNotice.textContent = "Preview only: premium lesson cards are shown without lock indicators. Lesson content and progress remain protected.";
            list.appendChild(previewNotice);
          }
          var allLessonCount = modules.reduce(function (count, module) {
            return count + (module.lessons || []).length;
          }, 0);
          var allChallengeCount = modules.reduce(function (count, module) {
            return count + Number(module.challenge_count || 0);
          }, 0);
          var courseSummary = doc.querySelector(".hero small");
          if (courseSummary) {
            courseSummary.textContent = modules.length + " modules · " + allLessonCount +
              " interactive lessons · " + allChallengeCount + " coding challenges · Live Python 3";
          }
          modules.forEach(function (module) {
            var heading = doc.createElement("li");
            heading.className = "kite-module-heading";
            heading.style.cssText = "list-style:none;width:100%;min-width:0;padding:0;display:block";
            heading.dataset.moduleId = module.id;
            var ownerStage = PYTHON_STAGES.find(function (st) {
              return st.modules.indexOf(module.id) >= 0;
            });
            heading.dataset.stageId = ownerStage ? ownerStage.id : "foundations";
            var guestModuleCompletions = guestProgress
              ? module.lessons.filter(function (lesson) {
                return guestProgress.completed_lessons.indexOf(lesson.id) >= 0;
              }).length
              : 0;
            var completedLessons = Math.min(module.lesson_count,
              Number(module.completed_lessons || 0) + guestModuleCompletions);
            var modulePercent = module.lesson_count
              ? Math.round(completedLessons / module.lesson_count * 100) : 0;
            var completedQuizzes = module.quizzes.filter(function (quiz) {
              return !quiz.locked && (quiz.completed ||
                (guestProgress && guestQuizHistory(quiz).length > 0));
            }).length;
            var expanded = Boolean(module.lessons && module.lessons.length);
            heading.dataset.kiteExpanded = String(expanded);
            var toggle = doc.createElement("button");
            toggle.type = "button";
            toggle.className = "kite-module-toggle";
            toggle.setAttribute("aria-expanded", String(expanded));
            toggle.setAttribute("aria-controls", "kite-module-lessons-" + module.id);
            toggle.setAttribute("aria-label", (expanded ? "Collapse " : "Expand ") + module.title);
            var order = doc.createElement("span");
            order.className = "kite-module-order";
            order.textContent = "" + module.order;
            var copy = doc.createElement("span");
            copy.className = "kite-module-copy";
            var eyebrow = doc.createElement("span");
            eyebrow.className = "kite-module-eyebrow";
            eyebrow.textContent = "MODULE " + String(module.order).padStart(2, "0") +
              (ownerStage ? " · " + ownerStage.num.toUpperCase() : "") + " · " + module.level;
            var title = doc.createElement("strong");
            title.className = "kite-module-title";
            title.textContent = module.title;
            var level = doc.createElement("small");
            level.textContent = completedLessons + "/" + module.lesson_count + " lessons complete · " +
              completedQuizzes + "/" + module.quiz_count + " quizzes · " + module.challenge_count + " challenges";
            copy.append(eyebrow, title, level);
            var chevron = doc.createElement("span");
            chevron.className = "kite-module-chevron";
            chevron.setAttribute("aria-hidden", "true");
            chevron.textContent = "⌄";
            toggle.append(order, copy, chevron);
            var progress = doc.createElement("span");
            progress.className = "kite-module-progress";
            progress.setAttribute("role", "progressbar");
            progress.setAttribute("aria-label", module.title + " lesson progress");
            progress.setAttribute("aria-valuenow", String(modulePercent));
            progress.setAttribute("aria-valuemin", "0");
            progress.setAttribute("aria-valuemax", "100");
            var progressFill = doc.createElement("span");
            progressFill.style.width = modulePercent + "%";
            progress.appendChild(progressFill);
            heading.append(toggle, progress);
            list.appendChild(heading);
            var lessonGroup = doc.createElement("li");
            lessonGroup.className = "kite-module-lessons-group";
            lessonGroup.id = "kite-module-lessons-" + module.id;
            lessonGroup.hidden = !expanded;
            var lessonList = doc.createElement("ol");
            lessonList.className = "kite-module-lessons";
            lessonGroup.appendChild(lessonList);
            list.appendChild(lessonGroup);
            toggle.addEventListener("click", function () {
              expanded = heading.dataset.kiteExpanded !== "true";
              heading.dataset.kiteExpanded = String(expanded);
              toggle.setAttribute("aria-expanded", String(expanded));
              toggle.setAttribute("aria-label", (expanded ? "Collapse " : "Expand ") + module.title);
              lessonGroup.hidden = !expanded;
            });
            module.lessons.forEach(function (lesson, index) {
              var guestCompleted = guestProgress &&
                guestProgress.completed_lessons.indexOf(lesson.id) >= 0;
              var guestStarted = guestProgress &&
                guestProgress.started_lessons.indexOf(lesson.id) >= 0;
              var completed = lesson.completed || guestCompleted;
              var started = lesson.started || guestStarted;
              var locked = lesson.locked && !premiumPreview;
              var item = doc.createElement("li");
              item.className = "kite-lesson-option";
              item.dataset.searchText = [lesson.title, lesson.description, module.title].join(" ").toLocaleLowerCase();
              var row = doc.createElement("div");
              row.className = "m " + (locked ? "lock" : (completed ? "done" : (started ? "cur" : "")));
              var number = doc.createElement("span");
              number.className = "n";
              number.textContent = String(index + 1);
              var text = doc.createElement("span");
              text.className = "t";
              var lessonTitle = doc.createElement("b");
              lessonTitle.textContent = lesson.title;
              var description = doc.createElement("small");
              description.textContent = lesson.description;
              text.append(lessonTitle, description);
              var state = doc.createElement("span");
              state.className = "st";
              if (locked) {
                state.textContent = "Premium";
              } else if (lesson.locked && premiumPreview) {
                var previewButton = doc.createElement("button");
                previewButton.className = "go";
                previewButton.textContent = "Open preview";
                previewButton.dataset.kiteLesson = lesson.id;
                previewButton.dataset.kitePreview = "true";
                state.appendChild(previewButton);
              } else {
                var button = doc.createElement("button");
                button.className = "go";
                button.textContent = completed ? "Review" : (started ? "Continue" : "Start");
                button.dataset.kiteLesson = lesson.id;
                state.appendChild(button);
              }
              row.append(number, text, state);
              item.appendChild(row);
              lessonList.appendChild(item);
            });
          });
          var lessonRows = Array.prototype.slice.call(list.querySelectorAll(".kite-lesson-option"));
          var moduleHeadings = Array.prototype.slice.call(list.querySelectorAll(".kite-module-heading"));
          var previousQuery = "";
          filterButtons.forEach(function (pill) {
            pill.addEventListener("click", function () {
              activeStage = pill.dataset.stageFilter || "all";
              filterButtons.forEach(function (btn) {
                btn.setAttribute("aria-pressed", String(btn.dataset.stageFilter === activeStage));
              });
              search.dispatchEvent(new doc.defaultView.Event("input", { bubbles: false }));
            });
          });
          search.addEventListener("input", function () {
            var query = search.value.trim().toLocaleLowerCase();
            var visible = 0;
            var matchingModules = 0;
            var stageLessonCount = 0;
            var stageModuleCount = 0;
            if (query) {
              moduleHeadings.forEach(function (heading) {
                if (!previousQuery) heading.dataset.kiteBeforeSearch = heading.dataset.kiteExpanded;
                var inStage = activeStage === "all" || heading.dataset.stageId === activeStage;
                var moduleList = doc.getElementById(heading.querySelector(".kite-module-toggle").getAttribute("aria-controls"));
                var hasMatch = inStage && moduleList && Array.prototype.some.call(
                  moduleList.querySelectorAll(".kite-lesson-option"), function (row) {
                    return row.dataset.searchText.indexOf(query) >= 0;
                  });
                heading.dataset.kiteExpanded = String(Boolean(hasMatch));
              });
            } else if (!query && previousQuery) {
              moduleHeadings.forEach(function (heading) {
                heading.dataset.kiteExpanded = heading.dataset.kiteBeforeSearch || "false";
                delete heading.dataset.kiteBeforeSearch;
              });
            }
            previousQuery = query;
            moduleHeadings.forEach(function (heading) {
              var toggle = heading.querySelector(".kite-module-toggle");
              var moduleList = doc.getElementById(toggle.getAttribute("aria-controls"));
              var inStage = activeStage === "all" || heading.dataset.stageId === activeStage;
              var expanded = heading.dataset.kiteExpanded === "true";
              var moduleVisible = false;
              if (toggle) {
                toggle.setAttribute("aria-expanded", String(expanded));
                var moduleTitle = toggle.querySelector(".kite-module-title");
                toggle.setAttribute("aria-label", (expanded ? "Collapse " : "Expand ") +
                  (moduleTitle ? moduleTitle.textContent : "module"));
              }
              if (!inStage) {
                heading.hidden = true;
                if (moduleList) moduleList.hidden = true;
                return;
              }
              stageModuleCount += 1;
              if (moduleList) {
                var rowsInModule = moduleList.querySelectorAll(".kite-lesson-option");
                stageLessonCount += rowsInModule.length;
                Array.prototype.forEach.call(rowsInModule, function (row) {
                  var matches = !query || row.dataset.searchText.indexOf(query) >= 0;
                  if (matches) { visible += 1; moduleVisible = true; }
                  row.hidden = !matches || !expanded;
                });
                moduleList.hidden = !expanded;
              }
              heading.hidden = Boolean(query) && !moduleVisible;
              if (moduleVisible && query) matchingModules += 1;
            });
            var activeStageMeta = activeStage === "all" ? null : PYTHON_STAGES.find(function (s) { return s.id === activeStage; });
            searchStatus.textContent = query
              ? visible + " " + (visible === 1 ? "lesson" : "lessons") + " found in " + matchingModules +
                (matchingModules === 1 ? " module" : " modules") +
                (activeStageMeta ? " (" + activeStageMeta.num + ")" : "")
              : (activeStageMeta
                ? activeStageMeta.num + " · " + activeStageMeta.title + " — " + stageLessonCount + " lessons across " + stageModuleCount + " modules"
                : lessonRows.length + " lessons across " + modules.length + " modules");
            var emptySearch = doc.getElementById("kite-learning-empty");
            if (query && visible === 0) {
              if (!emptySearch) {
                emptySearch = doc.createElement("li");
                emptySearch.id = "kite-learning-empty";
                emptySearch.style.cssText = "list-style:none;margin:12px 0;padding:24px 16px;border:1px dashed var(--line);border-radius:16px;background:var(--card);text-align:center;color:var(--mut)";
                var emptyText = doc.createElement("p");
                emptyText.style.cssText = "margin:0 0 12px;font-size:14px";
                emptyText.textContent = "No lessons match your filter. Try a different keyword or view all stages.";
                var clearSearchBtn = doc.createElement("button");
                clearSearchBtn.type = "button";
                clearSearchBtn.className = "go";
                clearSearchBtn.style.cssText = "min-height:44px;padding:0 18px;border:0;border-radius:11px;font:700 14px system-ui,sans-serif;cursor:pointer";
                clearSearchBtn.textContent = "Show all lessons";
                clearSearchBtn.addEventListener("click", function () {
                  search.value = "";
                  activeStage = "all";
                  filterButtons.forEach(function (btn) {
                    btn.setAttribute("aria-pressed", String(btn.dataset.stageFilter === "all"));
                  });
                  search.dispatchEvent(new doc.defaultView.Event("input", { bubbles: false }));
                  search.focus();
                });
                emptySearch.append(emptyText, clearSearchBtn);
                list.appendChild(emptySearch);
              }
              emptySearch.hidden = false;
            } else if (emptySearch) {
              emptySearch.hidden = true;
            }
          });
          search.dispatchEvent(new doc.defaultView.Event("input", { bubbles: false }));
        }).catch(function (error) {
          showContentUnavailable(doc, doc.getElementById("mods"), "learning path", function () {
            hydrateLearn(doc);
          }, error);
        });
      }
      function parseLessonSections(content) {
        var names = [
          "Learning objectives", "Core concept", "Why it matters", "How it works",
          "Syntax", "Read the syntax", "Worked example", "Step-by-step walkthrough",
          "Expected output", "Understand the result", "Practical application",
          "Common mistakes", "Practice exercises", "Knowledge check", "Deep dive",
          "Worked variant and boundary test", "Debugging scenarios", "Engineering checklist",
          "Transfer challenge", "Deeper review questions", "Further study"
        ];
        var sections = {};
        var current = null;
        String(content || "").split("\n").forEach(function (line) {
          if (names.indexOf(line.trim()) >= 0) {
            current = line.trim();
            sections[current] = [];
          } else if (current) {
            sections[current].push(line);
          }
        });
        Object.keys(sections).forEach(function (name) {
          sections[name] = sections[name].join("\n").trim();
        });
        return sections;
      }
      function ensureLessonStyles(doc) {
        if (doc.getElementById("kite-lesson-styles")) return;
        var style = doc.createElement("style");
        style.id = "kite-lesson-styles";
        style.textContent =
          ".kite-knowledge-check{margin:22px 0;padding:18px;border:1px solid var(--line,#dbe4f2);border-left:5px solid var(--blue-fill,var(--blue,#2864cf));border-radius:16px;background:var(--soft,#eef3fb);color:var(--ink,#172338)}" +
          ".kite-knowledge-check h3{margin:0 0 12px;font-size:19px;line-height:1.3;letter-spacing:-.2px}" +
          ".kite-knowledge-check p{margin:11px 0 0;font-size:15px;line-height:1.7}" +
          ".kite-knowledge-check p:first-of-type{margin-top:0;color:var(--mut,#68768c)}" +
          ".kite-knowledge-check strong{color:var(--blue,#2864cf);font-weight:750}" +
          ".kite-lesson-inline-code{padding:1px 5px;border-radius:5px;background:var(--card,#fff);font: .92em ui-monospace,SFMono-Regular,Consolas,monospace}" +
          ".kite-lesson-link{color:var(--blue,#2864cf);text-decoration:underline;text-decoration-thickness:1px;text-underline-offset:2px;overflow-wrap:anywhere}" +
          ".kite-lesson-link:hover{color:var(--blue-strong,#174ca8)}" +
          ".kite-lesson-link:focus-visible{outline:2px solid var(--blue,#2864cf);outline-offset:3px;border-radius:2px}" +
          ".kite-example-intro{margin:0 0 16px;padding:19px;border:1px solid var(--line,#dbe4f2);border-radius:18px;background:linear-gradient(135deg,var(--soft,#eef3fb),var(--card,#fff));color:var(--ink,#172338)}" +
          ".kite-example-intro h2{margin:4px 0 6px;font-size:22px;line-height:1.3;letter-spacing:-.3px}.kite-example-intro>p{margin:0;color:var(--mut,#66758d);line-height:1.55}" +
          ".kite-example-kicker{display:block;color:var(--blue,#2864cf);font-size:10px;font-weight:800;letter-spacing:.1em;text-transform:uppercase}" +
          ".kite-example-prompt{margin-top:13px!important;padding:10px 12px;border-left:3px solid var(--blue,#2864cf);border-radius:8px;background:var(--card,#fff);color:var(--ink,#172338)!important;font-size:13px;line-height:1.5}" +
          ".kite-example-sample-grid{display:grid;gap:14px;margin:16px 0}" +
          ".kite-example-code-card,.kite-example-output-card{min-width:0;margin:0;padding:15px;border:1px solid var(--line,#dbe4f2);border-radius:16px;background:var(--card,#fff)}" +
          ".kite-example-card-head{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:11px}.kite-example-card-head h3{margin:3px 0 0;font-size:16px}" +
          ".kite-example-copy{min-height:44px;padding:8px 14px;border:1px solid var(--line,#dbe4f2);border-radius:10px;background:var(--card,#fff);color:var(--ink,#172338);font:650 13px system-ui,sans-serif;cursor:pointer}" +
          ".kite-example-copy:hover{border-color:var(--blue,#1e56bd);color:var(--blue,#1e56bd)}.kite-example-copy:focus-visible{outline:2px solid var(--blue,#1e56bd);outline-offset:2px}" +
          ".kite-example-editor{display:block;width:100%;min-height:190px;max-height:420px;resize:vertical;margin:0;padding:15px;border:1px solid rgba(184,204,242,.2);border-radius:12px;background:#101b2d;color:#eef4ff;tab-size:4;white-space:pre;overflow:auto;font:14px/1.65 ui-monospace,SFMono-Regular,Consolas,monospace}.kite-example-editor:focus-visible{outline:2px solid var(--blue,#1e56bd);outline-offset:2px}.kite-example-editor:disabled{opacity:.75}" +
          ".kite-example-actions{display:flex;flex-wrap:wrap;justify-content:flex-end;gap:8px}.kite-example-run,.kite-example-reset,.kite-example-stop{min-height:44px;padding:8px 14px;border:1px solid var(--line,#dbe4f2);border-radius:10px;background:var(--card,#fff);color:var(--ink,#172338);font:650 13px system-ui,sans-serif;cursor:pointer}.kite-example-run{border-color:var(--blue-fill,var(--blue,#1e56bd));background:var(--blue-fill,var(--blue,#1e56bd));color:#fff}.kite-example-stop{border-color:var(--red,#b42336);color:var(--red,#b42336)}.kite-example-run:disabled,.kite-example-reset:disabled,.kite-example-stop:disabled{opacity:.6;cursor:wait}.kite-example-run:focus-visible,.kite-example-reset:focus-visible,.kite-example-stop:focus-visible{outline:2px solid var(--blue,#1e56bd);outline-offset:2px}" +
          ".kite-example-code{overflow:auto;max-height:420px;margin:0;padding:15px;border-radius:12px;background:#101b2d;color:#eef4ff;white-space:pre-wrap;overflow-wrap:anywhere;font:14px/1.65 ui-monospace,SFMono-Regular,Consolas,monospace}" +
          ".kite-example-output-card{background:#101b2d;color:#eef4ff}.kite-example-output-card .kite-example-kicker{color:#b4c8ee}.kite-example-output-card h3{color:#fff}.kite-example-output{min-height:48px;margin:0;padding:13px;border:1px solid rgba(184,204,242,.2);border-radius:11px;background:#162844;color:#edfff5;white-space:pre-wrap;overflow-wrap:anywhere;font:14px/1.6 ui-monospace,SFMono-Regular,Consolas,monospace}" +
          ".kite-example-runner{margin:16px 0;padding:15px;border:1px solid var(--line,#dbe4f2);border-radius:16px;background:var(--card,#fff)}.kite-example-runner .kite-example-card-head{margin-bottom:8px}.kite-example-run-status{min-height:1.5em;margin:9px 0 0;color:var(--mut,#66758d);font-size:13px;line-height:1.5}" +
          ".kite-example-section{margin:22px 0}.kite-example-section>h3{margin:0 0 11px;font-size:18px;line-height:1.35}.kite-example-section>p{margin:0 0 11px;color:var(--mut,#66758d);line-height:1.5}" +
          ".kite-example-steps,.kite-example-practice-list{display:grid;gap:9px;margin:0;padding:0;list-style:none}" +
          ".kite-example-steps li{display:grid;grid-template-columns:30px minmax(0,1fr);gap:10px;align-items:start;padding:12px;border:1px solid var(--line,#e3eaf5);border-radius:14px;background:var(--card,#fff);line-height:1.55}" +
          ".kite-example-step-number{display:grid;place-items:center;width:28px;height:28px;border-radius:9px;background:var(--soft,#e8f0fe);color:var(--blue,#2864cf);font-size:11px;font-weight:800}" +
          ".kite-example-practice-list li{padding:14px;border:1px solid var(--line,#e3eaf5);border-left:4px solid var(--blue,#2864cf);border-radius:13px;background:var(--card,#fff);line-height:1.55}" +
          "@media(min-width:900px){.kite-example-sample-grid{grid-template-columns:minmax(0,1.3fr) minmax(220px,.7fr);align-items:stretch}}";
        doc.head.appendChild(style);
      }
      function appendLessonInlineMarkup(doc, target, text) {
        var source = String(text || "");
        var pattern = /(\[[^\]]+\]\(https?:\/\/[^)\s]+\)|\*\*[^*]+\*\*|`[^`]+`)/g;
        var cursor = 0;
        var match;
        while ((match = pattern.exec(source))) {
          if (match.index > cursor) target.appendChild(doc.createTextNode(source.slice(cursor, match.index)));
          var token = match[0];
          var linkMatch = /^\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)$/.exec(token);
          if (linkMatch) {
            var url = new URL(linkMatch[2]);
            if (url.protocol === "http:" || url.protocol === "https:") {
              var link = doc.createElement("a");
              link.className = "kite-lesson-link";
              link.href = url.href;
              link.target = "_blank";
              link.rel = "noopener noreferrer";
              link.textContent = linkMatch[1];
              target.appendChild(link);
            } else {
              target.appendChild(doc.createTextNode(token));
            }
          } else if (token.slice(0, 2) === "**") {
            var strong = doc.createElement("strong");
            strong.textContent = token.slice(2, -2);
            target.appendChild(strong);
          } else {
            var code = doc.createElement("code");
            code.className = "kite-lesson-inline-code";
            code.textContent = token.slice(1, -1);
            target.appendChild(code);
          }
          cursor = pattern.lastIndex;
        }
        if (cursor < source.length) target.appendChild(doc.createTextNode(source.slice(cursor)));
      }
      var PY_KEYWORDS = {
        "False": 1, "None": 1, "True": 1, "and": 1, "as": 1, "assert": 1, "async": 1,
        "await": 1, "break": 1, "case": 1, "class": 1, "continue": 1, "def": 1, "del": 1,
        "elif": 1, "else": 1, "except": 1, "finally": 1, "for": 1, "from": 1, "global": 1,
        "if": 1, "import": 1, "in": 1, "is": 1, "lambda": 1, "match": 1, "nonlocal": 1,
        "not": 1, "or": 1, "pass": 1, "raise": 1, "return": 1, "try": 1, "while": 1,
        "with": 1, "yield": 1
      };
      var PY_BUILTINS = {
        "abs": 1, "all": 1, "any": 1, "bool": 1, "dict": 1, "enumerate": 1, "Exception": 1,
        "filter": 1, "float": 1, "IndexError": 1, "input": 1, "int": 1, "isinstance": 1,
        "KeyError": 1, "len": 1, "list": 1, "map": 1, "max": 1, "min": 1, "object": 1,
        "open": 1, "print": 1, "range": 1, "round": 1, "set": 1, "sorted": 1, "str": 1,
        "sum": 1, "super": 1, "tuple": 1, "type": 1, "TypeError": 1, "ValueError": 1, "zip": 1
      };
      function renderHighlightedPython(doc, code) {
        var frag = doc.createDocumentFragment();
        var src = String(code || "");
        var tokenRe = /(#[^\n]*|[fFrRbBuU]{0,2}(?:"""[\s\S]*?"""|'''[\s\S]*?'''|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*')|\b\d+(?:\.\d+)?\b|\b[A-Za-z_][A-Za-z0-9_]*\b)/g;
        var lastIndex = 0;
        var match;
        while ((match = tokenRe.exec(src))) {
          if (match.index > lastIndex) {
            frag.appendChild(doc.createTextNode(src.slice(lastIndex, match.index)));
          }
          var tok = match[0];
          var cls = null;
          if (tok.charAt(0) === "#") {
            cls = "kp-tok-cmt";
          } else if (tok.indexOf('"') >= 0 || tok.indexOf("'") >= 0) {
            cls = "kp-tok-str";
          } else if (/^\d/.test(tok)) {
            cls = "kp-tok-num";
          } else if (PY_KEYWORDS[tok]) {
            cls = "kp-tok-kw";
          } else if (PY_BUILTINS[tok]) {
            cls = "kp-tok-bi";
          }
          if (cls) {
            var span = doc.createElement("span");
            span.className = cls;
            span.textContent = tok;
            frag.appendChild(span);
          } else {
            frag.appendChild(doc.createTextNode(tok));
          }
          lastIndex = tokenRe.lastIndex;
        }
        if (lastIndex < src.length) {
          frag.appendChild(doc.createTextNode(src.slice(lastIndex)));
        }
        return frag;
      }
      function createCodeFrame(doc, filename, codeText, allowCopy) {
        var frame = doc.createElement("div");
        frame.className = "kp-code-frame";
        var bar = doc.createElement("div");
        bar.className = "kp-code-bar";
        var titleWrap = doc.createElement("span");
        titleWrap.className = "kp-code-bar-title";
        var dots = doc.createElement("span");
        dots.className = "kp-code-dots";
        dots.setAttribute("aria-hidden", "true");
        dots.append(doc.createElement("i"), doc.createElement("i"), doc.createElement("i"));
        var fileLabel = doc.createElement("span");
        fileLabel.textContent = filename || "snippet.py";
        titleWrap.append(dots, fileLabel);
        bar.appendChild(titleWrap);
        if (allowCopy) {
          var copyBtn = doc.createElement("button");
          copyBtn.type = "button";
          copyBtn.className = "kite-example-copy";
          copyBtn.style.cssText = "min-height:32px;padding:4px 10px;font-size:12px;border-radius:8px;background:rgba(255,255,255,.08);color:#e6eefc;border:1px solid rgba(148,179,230,.22)";
          copyBtn.textContent = "Copy";
          copyBtn.addEventListener("click", function () {
            var clipboard = doc.defaultView && doc.defaultView.navigator && doc.defaultView.navigator.clipboard;
            if (!clipboard || typeof clipboard.writeText !== "function") return;
            clipboard.writeText(String(codeText || "")).then(function () {
              copyBtn.textContent = "Copied";
              doc.defaultView.setTimeout(function () { copyBtn.textContent = "Copy"; }, 1400);
            }).catch(function () {});
          });
          bar.appendChild(copyBtn);
        }
        var pre = doc.createElement("pre");
        pre.className = "kp-code-pre";
        pre.appendChild(renderHighlightedPython(doc, codeText));
        frame.append(bar, pre);
        return frame;
      }
      function cleanLessonBoilerplate(text) {
        var original = String(text || "").trim();
        var cleaned = original
          .replace(/\s*Understanding the underlying rule helps you choose the right tool rather than copying syntax without knowing what it does\./g, "")
          .replace(/\s*Check the value and type at the point where it is used, and make the smallest correction that preserves the program's intention\./g, "")
          .trim();
        return cleaned || original;
      }
      function appendLessonSection(doc, panel, title, value) {
        if (!value) return;
        ensureLessonStyles(doc);
        if (title === "Knowledge check") {
          var card = doc.createElement("section");
          card.className = "kite-knowledge-check";
          var heading = doc.createElement("h3");
          heading.textContent = title;
          heading.id = "kite-knowledge-check-title";
          card.setAttribute("aria-labelledby", heading.id);
          card.appendChild(heading);
          value.split(/\n\s*\n/).forEach(function (block) {
            var text = block.trim();
            if (!text) return;
            var paragraph = doc.createElement("p");
            appendLessonInlineMarkup(doc, paragraph, text);
            card.appendChild(paragraph);
          });
          panel.appendChild(card);
          return;
        }
        var heading = doc.createElement("h3");
        heading.textContent = title;
        panel.appendChild(heading);
        var lines = value.split("\n");
        if (title === "Syntax" || title === "Worked example" || title === "Expected output") {
          var code = doc.createElement("pre");
          code.className = "code";
          code.textContent = value;
          panel.appendChild(code);
          return;
        }
        var list = lines.length && lines.every(function (line) { return /^\s*(?:-\s+|\d+\.\s+)/.test(line); });
        if (list) {
          var items = doc.createElement(title === "Step-by-step walkthrough" ? "ol" : "ul");
          lines.forEach(function (line) {
            var item = doc.createElement("li");
            appendLessonInlineMarkup(doc, item, line.replace(/^\s*(?:-\s+|\d+\.\s+)/, ""));
            items.appendChild(item);
          });
          panel.appendChild(items);
          return;
        }
        value.split(/\n\s*\n/).forEach(function (block) {
          var text = block.trim();
          if (!text) return;
          var paragraph = doc.createElement("p");
          text.split("\n").forEach(function (line, index) {
            if (index) paragraph.appendChild(doc.createElement("br"));
            appendLessonInlineMarkup(doc, paragraph, line);
          });
          panel.appendChild(paragraph);
        });
      }
      function readLessonQuizContext() {
        try {
          var context = JSON.parse(sessionStorage.getItem(lessonQuizContextKey) || "null");
          return context && typeof context.lessonId === "string" ? context : null;
        } catch (error) {
          console.error("Could not restore the lesson quiz context.", error);
          sessionStorage.removeItem(lessonQuizContextKey);
          return null;
        }
      }
      function returnToLessonFromQuiz() {
        var context = readLessonQuizContext();
        if (!context) return false;
        sessionStorage.setItem("kite.lessonId", context.lessonId);
        sessionStorage.removeItem(quizEntryModeKey);
        sessionStorage.removeItem(completedQuizResultKey);
        navigate("lesson");
        return true;
      }
      function restoreLessonQuizPosition(doc, lesson) {
        var context = readLessonQuizContext();
        if (!context || context.lessonId !== lesson.id) return;
        sessionStorage.removeItem(lessonQuizContextKey);
        var scrollTop = Number(context.scrollTop);
        var scroll = doc.querySelector(".scroll");
        var win = doc.defaultView;
        if (!scroll || !Number.isFinite(scrollTop) || scrollTop < 0 || !win) return;
        win.requestAnimationFrame(function () { scroll.scrollTop = scrollTop; });
      }
      function renderLessonQuizCard(doc, lesson, item) {
        var signedIn = Boolean(token());
        var attempts = quizHistory(item, signedIn);
        var attemptCount = signedIn ? item.attempt_count : attempts.length;
        var hasDraft = !item.locked && quizHasDraft(item);
        var card = doc.createElement("article");
        card.className = "kite-assessment-card kite-lesson-quiz-card";
        var title = doc.createElement("h3");
        title.textContent = item.title;
        var description = doc.createElement("p");
        description.textContent = "Questions are mapped to " + lesson.title +
          " and its related " + item.topic.toLowerCase() + " concepts.";
        var badges = doc.createElement("div");
        badges.className = "kite-assessment-badges";
        [
          item.locked ? "Kite Premium · Locked" : item.difficulty,
          attemptCount ? attemptCount + (attemptCount === 1 ? " attempt" : " attempts") : "Not attempted"
        ].forEach(function (text) {
          var badge = doc.createElement("span");
          badge.className = "kite-assessment-badge";
          badge.textContent = text;
          badges.appendChild(badge);
        });
        var facts = doc.createElement("p");
        facts.textContent = item.question_count + " questions · Pass mark " + item.pass_threshold + "%" +
          (Number.isFinite(item.estimated_minutes) && item.estimated_minutes > 0
            ? " · About " + item.estimated_minutes + " minutes" : "");
        card.append(title, description, badges, facts);

        var bestScore = signedIn ? item.best_score : null;
        var bestTotal = signedIn ? item.best_total : null;
        if (!signedIn && attempts.length) {
          var bestAttempt = attempts.reduce(function (best, attempt) {
            return !best || attempt.score > best.score ? attempt : best;
          }, null);
          bestScore = bestAttempt.score;
          bestTotal = bestAttempt.total;
        }
        if (bestScore !== null && bestScore !== undefined && bestTotal) {
          var best = doc.createElement("p");
          best.textContent = "Best score: " + bestScore + " / " + bestTotal +
            " (" + Math.round(bestScore / bestTotal * 100) + "%)";
          card.appendChild(best);
        }
        if (attempts.length && attempts[0].created_at) {
          var previous = doc.createElement("p");
          previous.textContent = "Last attempt: " + attempts[0].score + " / " + attempts[0].total +
            " (" + attempts[0].percentage + "%)" +
            (quizDate(attempts[0].created_at) ? " · " + quizDate(attempts[0].created_at) : "");
          card.appendChild(previous);
        }

        var actions = doc.createElement("div");
        actions.className = "kite-assessment-actions";
        var action = doc.createElement("button");
        action.type = "button";
        action.className = "kite-assessment-button" + (item.locked ? "" : " primary");
        action.textContent = item.locked ? "View subscription options" :
          hasDraft ? "Continue quiz" : attemptCount ? "Retry quiz" : "Start quiz";
        action.addEventListener("click", function () {
          if (item.locked) {
            navigate("preferences");
            return;
          }
          var previousQuiz = sessionStorage.getItem(pendingQuizDraftIdKey);
          if (previousQuiz !== item.id) {
            sessionStorage.removeItem(pendingQuizSubmissionIdKey);
            sessionStorage.removeItem(pendingQuizAnswersKey);
            sessionStorage.removeItem(pendingQuizIndexKey);
          }
          if (!hasDraft) {
            removeQuizDraft(item.id);
            sessionStorage.removeItem(pendingQuizSubmissionIdKey);
            sessionStorage.removeItem(pendingQuizAnswersKey);
            sessionStorage.removeItem(pendingQuizIndexKey);
          }
          sessionStorage.setItem("kite.lessonId", lesson.id);
          sessionStorage.setItem("kite.quizId", item.id);
          sessionStorage.setItem(quizEntryModeKey, "runner");
          sessionStorage.setItem(pendingQuizDraftIdKey, item.id);
          sessionStorage.setItem(lessonQuizContextKey, JSON.stringify({
            lessonId: lesson.id,
            lessonTab: "quiz",
            scrollTop: (doc.querySelector(".scroll") || {}).scrollTop || 0
          }));
          navigate("quiz");
        });
        actions.appendChild(action);
        card.appendChild(actions);
        return card;
      }
      function renderLessonTab(doc, lesson, tab) {
        var panel = doc.getElementById("pn");
        if (!panel) return;
        var sections = parseLessonSections(lesson.content);
        panel.textContent = "";
        panel.dataset.kiteActiveLessonTab = tab;
        panel.setAttribute("aria-labelledby", "tb-" + tab);
        if (lesson.preview_only) {
          var previewNotice = doc.createElement("p");
          previewNotice.setAttribute("role", "status");
          previewNotice.style.cssText = "padding:12px 14px;border-radius:12px;background:#fff7e6;color:#74551a";
          previewNotice.textContent = "Read-only premium preview. Progress, quizzes, and lesson completion remain unavailable.";
          panel.appendChild(previewNotice);
        }
        Array.prototype.forEach.call(doc.querySelectorAll("[data-tab]"), function (button) {
          var selected = button.getAttribute("data-tab") === tab;
          button.setAttribute("aria-selected", String(selected));
          button.tabIndex = selected ? 0 : -1;
        });
        if (tab === "example") {
          ensureLessonStyles(doc);
          var intro = doc.createElement("section");
          intro.className = "kite-example-intro";
          var kicker = doc.createElement("span");
          kicker.className = "kite-example-kicker";
          kicker.textContent = "Follow the code";
          var title = doc.createElement("h2");
          title.textContent = lesson.title;
          var summary = doc.createElement("p");
          summary.textContent = lesson.description;
          var prompt = doc.createElement("p");
          prompt.className = "kite-example-prompt";
          prompt.textContent = "Before you read the walkthrough, predict what the code will do.";
          intro.append(kicker, title, summary, prompt);
          panel.appendChild(intro);

          var sampleGrid = doc.createElement("div");
          sampleGrid.className = "kite-example-sample-grid";
          var exampleCode = sections["Worked example"] || "";
          if (exampleCode) {
            var codeCard = doc.createElement("section");
            codeCard.className = "kite-example-code-card";
            var codeHeader = doc.createElement("div");
            codeHeader.className = "kite-example-card-head";
            var codeTitle = doc.createElement("div");
            var codeLabel = doc.createElement("span");
            codeLabel.className = "kite-example-kicker";
            codeLabel.textContent = "Python";
            var codeHeading = doc.createElement("h3");
            codeHeading.textContent = "Worked example";
            codeTitle.append(codeLabel, codeHeading);
            var codeActions = doc.createElement("div");
            codeActions.className = "kite-example-actions";
            var copyButton = doc.createElement("button");
            copyButton.type = "button";
            copyButton.className = "kite-example-copy";
            copyButton.setAttribute("aria-label", "Copy worked example code");
            copyButton.textContent = "Copy code";
            var resetExampleButton = doc.createElement("button");
            resetExampleButton.type = "button";
            resetExampleButton.className = "kite-example-reset";
            resetExampleButton.textContent = "Reset";
            resetExampleButton.setAttribute("aria-label", "Reset code to the worked example");
            var stopExampleButton = doc.createElement("button");
            stopExampleButton.type = "button";
            stopExampleButton.className = "kite-example-stop";
            stopExampleButton.textContent = "Stop";
            stopExampleButton.setAttribute("aria-label", "Stop running Python code");
            stopExampleButton.hidden = true;
            var runExampleButton = doc.createElement("button");
            runExampleButton.type = "button";
            runExampleButton.className = "kite-example-run";
            runExampleButton.textContent = "Run code";
            runExampleButton.setAttribute("aria-label", "Run Python code");
            var code = doc.createElement("textarea");
            code.className = "kite-example-editor";
            code.setAttribute("aria-label", "Editable Python worked example");
            code.setAttribute("autocapitalize", "off");
            code.setAttribute("autocomplete", "off");
            code.setAttribute("autocorrect", "off");
            code.spellcheck = false;
            code.maxLength = 22000;
            code.value = exampleCode;
            codeActions.append(copyButton, resetExampleButton, stopExampleButton, runExampleButton);
            codeHeader.append(codeTitle, codeActions);
            codeCard.append(codeHeader, code);
            copyButton.addEventListener("click", function () {
              var clipboard = doc.defaultView && doc.defaultView.navigator.clipboard;
              if (!clipboard || typeof clipboard.writeText !== "function") {
                tell(doc, "Clipboard access is unavailable here. Select the code and copy it manually.", true);
                return;
              }
              clipboard.writeText(code.value).then(function () {
                copyButton.textContent = "Copied";
                doc.defaultView.setTimeout(function () { copyButton.textContent = "Copy code"; }, 1600);
              }).catch(function (error) {
                console.error("Could not copy the lesson example.", error);
                tell(doc, "Could not copy the example. Select the code and copy it manually.", true);
              });
            });
            var runCard = doc.createElement("section");
            runCard.className = "kite-example-runner";
            var runHeader = doc.createElement("div");
            runHeader.className = "kite-example-card-head";
            var runTitleGroup = doc.createElement("div");
            var runKicker = doc.createElement("span");
            runKicker.className = "kite-example-kicker";
            runKicker.textContent = "Runs privately in your browser";
            var runTitle = doc.createElement("h3");
            runTitle.textContent = "Your output";
            runTitleGroup.append(runKicker, runTitle);
            runHeader.appendChild(runTitleGroup);
            var runOutput = doc.createElement("pre");
            runOutput.className = "kite-example-output";
            runOutput.textContent = "Run your code to see its output.";
            runOutput.setAttribute("aria-label", "Python output");
            var runStatus = doc.createElement("p");
            runStatus.className = "kite-example-run-status";
            runStatus.setAttribute("role", "status");
            runStatus.setAttribute("aria-live", "polite");
            runStatus.textContent = "Python is preparing in the background. Edit the example, predict the result, then run it.";
            var activeExampleRun = null;
            function resetExample() {
              code.value = exampleCode;
              runOutput.textContent = "Run your code to see its output.";
              runOutput.removeAttribute("aria-busy");
              runStatus.textContent = "Example reset. Predict the result, then run your code.";
              code.focus();
            }
            function runExample() {
              if (runExampleButton.disabled) return;
              if (!code.value.trim()) {
                runStatus.textContent = "Add some Python code before running it.";
                code.focus();
                return;
              }
              runExampleButton.disabled = true;
              resetExampleButton.disabled = true;
              stopExampleButton.hidden = false;
              code.disabled = true;
              runExampleButton.textContent = "Starting…";
              runOutput.textContent = "Starting Python…";
              runOutput.setAttribute("aria-busy", "true");
              runStatus.textContent = "Preparing your code…";
              var request = startPythonWorker([code.value], function (message) {
                runStatus.textContent = message;
                runExampleButton.textContent = message.indexOf("Loading") === 0
                  ? "Loading Python…" : "Running…";
              });
              activeExampleRun = request;
              request.promise.then(function (results) {
                var result = results[0];
                if (!result) throw new Error("Python did not return a result for this example.");
                var output = result.stdout || "";
                if (result.stderr) output += (output && !output.endsWith("\n") ? "\n" : "") + result.stderr;
                if (result.error) {
                  output += (output && !output.endsWith("\n") ? "\n" : "") + result.error;
                  runStatus.textContent = "Python raised an error. Read it below, edit your code, and try again.";
                } else if (expectedOutput) {
                  var actual = (result.stdout || "").replace(/\r\n/g, "\n").replace(/\n+$/, "");
                  var expected = expectedOutput.replace(/\r\n/g, "\n").replace(/\n+$/, "");
                  runStatus.textContent = actual === expected
                    ? "Your output matches the expected result."
                    : "Code ran successfully. Compare your output with the expected result.";
                } else {
                  runStatus.textContent = "Code ran successfully.";
                }
                runOutput.textContent = output || "(No output)";
              }).catch(function (error) {
                if (error.message !== "Execution stopped.") {
                  console.error("Could not run the lesson example.", error);
                }
                runOutput.textContent = error.message;
                runStatus.textContent = error.message;
              }).finally(function () {
                if (activeExampleRun === request) activeExampleRun = null;
                runOutput.removeAttribute("aria-busy");
                runExampleButton.disabled = false;
                resetExampleButton.disabled = false;
                stopExampleButton.disabled = false;
                stopExampleButton.hidden = true;
                code.disabled = false;
                runExampleButton.textContent = "Run code";
              });
            }
            runExampleButton.addEventListener("click", runExample);
            resetExampleButton.addEventListener("click", resetExample);
            stopExampleButton.addEventListener("click", function () {
              if (!activeExampleRun) return;
              stopExampleButton.disabled = true;
              activeExampleRun.cancel();
            });
            code.addEventListener("keydown", function (event) {
              if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
                event.preventDefault();
                runExample();
              }
            });
            runCard.append(runHeader, runOutput, runStatus);
            codeCard.appendChild(runCard);
            sampleGrid.appendChild(codeCard);
          }
          var expectedOutput = sections["Expected output"] || "";
          if (expectedOutput) {
            var outputCard = doc.createElement("section");
            outputCard.className = "kite-example-output-card";
            var outputHeader = doc.createElement("div");
            outputHeader.className = "kite-example-card-head";
            var outputLabel = doc.createElement("span");
            outputLabel.className = "kite-example-kicker";
            outputLabel.textContent = "Compare your prediction";
            var outputTitle = doc.createElement("h3");
            outputTitle.textContent = "Expected output";
            var outputHeading = doc.createElement("div");
            outputHeading.append(outputLabel, outputTitle);
            var output = doc.createElement("pre");
            output.className = "kite-example-output";
            output.textContent = expectedOutput;
            outputHeader.appendChild(outputHeading);
            outputCard.append(outputHeader, output);
            sampleGrid.appendChild(outputCard);
          }
          if (sampleGrid.childNodes.length) panel.appendChild(sampleGrid);

          var walkthroughText = sections["Step-by-step walkthrough"] || "";
          if (walkthroughText) {
            var walkthrough = doc.createElement("section");
            walkthrough.className = "kite-example-section";
            var walkthroughTitle = doc.createElement("h3");
            walkthroughTitle.textContent = "How it works";
            var walkthroughIntro = doc.createElement("p");
            walkthroughIntro.textContent = "Follow each line and connect the Python operation to its result.";
            var steps = doc.createElement("ol");
            steps.className = "kite-example-steps";
            var stepCount = 0;
            walkthroughText.split("\n").forEach(function (line) {
              var text = line.replace(/^\s*(?:\d+\.\s+|-\s+)/, "").trim();
              if (!text) return;
              stepCount++;
              var item = doc.createElement("li");
              var number = doc.createElement("span");
              number.className = "kite-example-step-number";
              number.textContent = String(stepCount).padStart(2, "0");
              var explanation = doc.createElement("div");
              appendLessonInlineMarkup(doc, explanation, text);
              item.append(number, explanation);
              steps.appendChild(item);
            });
            walkthrough.append(walkthroughTitle, walkthroughIntro, steps);
            panel.appendChild(walkthrough);
          }

          var practiceText = sections["Practice exercises"] || "";
          if (practiceText) {
            var practice = doc.createElement("section");
            practice.className = "kite-example-section";
            var practiceTitle = doc.createElement("h3");
            practiceTitle.textContent = "Your turn";
            var practiceIntro = doc.createElement("p");
            practiceIntro.textContent = "Try these small variations to check your understanding.";
            var exercises = doc.createElement("ul");
            exercises.className = "kite-example-practice-list";
            practiceText.split("\n").forEach(function (line) {
              var text = line.replace(/^\s*(?:\d+\.\s+|-\s+)/, "").trim();
              if (!text) return;
              var exercise = doc.createElement("li");
              appendLessonInlineMarkup(doc, exercise, text);
              exercises.appendChild(exercise);
            });
            practice.append(practiceTitle, practiceIntro, exercises);
            panel.appendChild(practice);
          }
          return;
        }
        if (tab === "quiz") {
          if (lesson.preview_only) return;
          ensureQuizStyles(doc);
          var quizTitle = doc.createElement("h2");
          quizTitle.textContent = "Lesson assessment";
          panel.appendChild(quizTitle);
          var quizDescription = doc.createElement("p");
          quizDescription.textContent = "Check what you learned in " + lesson.title +
            " with a topic-matched assessment. Your answers, score, and explanations use Kite's existing quiz system.";
          panel.appendChild(quizDescription);
          api("/api/quizzes?lesson_id=" + encodeURIComponent(lesson.id)).then(function (catalog) {
            if (panel.dataset.kiteActiveLessonTab !== "quiz") return;
            var matching = catalog.filter(function (item) {
              return Array.isArray(item.lesson_ids) && item.lesson_ids.indexOf(lesson.id) >= 0;
            });
            if (!matching.length) {
              var empty = doc.createElement("p");
              empty.className = "kite-assessment-empty";
              empty.textContent = "A lesson-specific assessment has not been added for this lesson yet. No unrelated module quiz is shown here.";
              panel.appendChild(empty);
              restoreLessonQuizPosition(doc, lesson);
              return;
            }
            matching.forEach(function (item) { panel.appendChild(renderLessonQuizCard(doc, lesson, item)); });
            restoreLessonQuizPosition(doc, lesson);
          }).catch(function (error) {
            showContentUnavailable(doc, panel, "lesson assessment", function () {
              renderLessonTab(doc, lesson, "quiz");
            }, error);
          });
          return;
        }
        ensureLessonStyles(doc);
        var hero = doc.createElement("section");
        hero.className = "kp-lesson-hero";
        var metaRow = doc.createElement("div");
        metaRow.className = "kp-lesson-meta-row";
        var modChip = doc.createElement("span");
        modChip.className = "kp-chip";
        modChip.textContent = lesson.module_title || "Python Curriculum";
        var timeChip = doc.createElement("span");
        timeChip.className = "kp-chip";
        timeChip.textContent = "~5 min study & lab";
        var xpChip = doc.createElement("span");
        xpChip.className = "kp-chip kp-chip-amber";
        xpChip.textContent = "+" + Number(lesson.xp_reward || 20) + " XP";
        var runtimeChip = doc.createElement("span");
        runtimeChip.className = "kp-chip kp-chip-emerald";
        runtimeChip.textContent = "Live Python 3";
        metaRow.append(modChip, timeChip, xpChip, runtimeChip);

        var heading = doc.createElement("h2");
        heading.textContent = lesson.title;
        var description = doc.createElement("p");
        description.textContent = lesson.description;

        var flow = doc.createElement("div");
        flow.className = "kp-flow-strip";
        var stepConcept = doc.createElement("button");
        stepConcept.type = "button";
        stepConcept.className = "kp-flow-step is-active";
        stepConcept.textContent = "1. Concept & Syntax";
        stepConcept.addEventListener("click", function () {
          var targetEl = doc.getElementById("kp-core-concept");
          if (targetEl && targetEl.scrollIntoView) targetEl.scrollIntoView({ behavior: "smooth", block: "start" });
        });
        var stepLab = doc.createElement("button");
        stepLab.type = "button";
        stepLab.className = "kp-flow-step";
        stepLab.textContent = "2. Try It Live";
        stepLab.addEventListener("click", function () {
          var labEl = doc.getElementById("kp-inline-lab");
          if (labEl && labEl.scrollIntoView) {
            labEl.scrollIntoView({ behavior: "smooth", block: "start" });
          } else {
            renderLessonTab(doc, lesson, "example");
          }
        });
        flow.append(stepConcept, stepLab);
        if (!lesson.preview_only) {
          var stepQuiz = doc.createElement("button");
          stepQuiz.type = "button";
          stepQuiz.className = "kp-flow-step";
          stepQuiz.textContent = "3. Lesson Quiz";
          stepQuiz.addEventListener("click", function () {
            renderLessonTab(doc, lesson, "quiz");
          });
          flow.appendChild(stepQuiz);
        }
        hero.append(metaRow, heading, description, flow);
        panel.appendChild(hero);

        if (sections["Learning objectives"]) {
          var goalsCard = doc.createElement("section");
          goalsCard.className = "kp-section-card";
          var goalsKicker = doc.createElement("span");
          goalsKicker.className = "kp-section-kicker";
          goalsKicker.textContent = "What you'll master";
          var goalsTitle = doc.createElement("h3");
          goalsTitle.textContent = "Learning outcomes";
          var goalsList = doc.createElement("ul");
          goalsList.className = "kp-goals-list";
          sections["Learning objectives"].split("\n").forEach(function (line) {
            var itemText = line.replace(/^\s*(?:-\s+|\d+\.\s+)/, "").trim();
            if (!itemText) return;
            var li = doc.createElement("li");
            var check = doc.createElement("span");
            check.className = "kp-goal-check";
            check.setAttribute("aria-hidden", "true");
            check.textContent = "✓";
            var span = doc.createElement("span");
            appendLessonInlineMarkup(doc, span, itemText);
            li.append(check, span);
            goalsList.appendChild(li);
          });
          if (goalsList.childNodes.length) {
            goalsCard.append(goalsKicker, goalsTitle, goalsList);
            panel.appendChild(goalsCard);
          }
        }

        if (sections["Core concept"] || sections["Why it matters"]) {
          var conceptCard = doc.createElement("section");
          conceptCard.className = "kp-section-card";
          conceptCard.id = "kp-core-concept";
          var conceptKicker = doc.createElement("span");
          conceptKicker.className = "kp-section-kicker";
          conceptKicker.textContent = "Core mental model";
          var conceptTitle = doc.createElement("h3");
          conceptTitle.textContent = "How it works in Python";
          conceptCard.append(conceptKicker, conceptTitle);
          if (sections["Core concept"]) {
            sections["Core concept"].split(/\n\s*\n/).forEach(function (block) {
              var text = block.trim();
              if (!text) return;
              var p = doc.createElement("p");
              appendLessonInlineMarkup(doc, p, text);
              conceptCard.appendChild(p);
            });
          }
          if (sections["Why it matters"]) {
            var whyBox = doc.createElement("div");
            whyBox.className = "kp-callout-why";
            var whyLabel = doc.createElement("strong");
            whyLabel.textContent = "Why engineers use this";
            var whyText = doc.createElement("p");
            appendLessonInlineMarkup(doc, whyText, cleanLessonBoilerplate(sections["Why it matters"]));
            whyBox.append(whyLabel, whyText);
            conceptCard.appendChild(whyBox);
          }
          panel.appendChild(conceptCard);
        }

        if (sections["Syntax"]) {
          var syntaxCard = doc.createElement("section");
          syntaxCard.className = "kp-section-card";
          var syntaxKicker = doc.createElement("span");
          syntaxKicker.className = "kp-section-kicker";
          syntaxKicker.textContent = "Syntax blueprint";
          var syntaxTitle = doc.createElement("h3");
          syntaxTitle.textContent = "Pattern reference";
          syntaxCard.append(syntaxKicker, syntaxTitle, createCodeFrame(doc, "syntax.py", sections["Syntax"], true));
          panel.appendChild(syntaxCard);
        }

        var inlineCode = sections["Worked example"] || "";
        var inlineExpected = sections["Expected output"] || "";
        if (inlineCode) {
          var lab = doc.createElement("section");
          lab.className = "kp-inline-lab";
          lab.id = "kp-inline-lab";
          var labHead = doc.createElement("div");
          labHead.className = "kp-inline-lab-head";
          var labTitleGroup = doc.createElement("div");
          var labKicker = doc.createElement("span");
          labKicker.className = "kp-section-kicker";
          labKicker.style.marginBottom = "2px";
          labKicker.textContent = "Interactive Python 3 Lab · Runs in your browser";
          var labTitle = doc.createElement("h3");
          labTitle.style.cssText = "margin:0;font-size:17px";
          labTitle.textContent = "Try it right here";
          labTitleGroup.append(labKicker, labTitle);

          var labActions = doc.createElement("div");
          labActions.className = "kite-example-actions";
          var inlineReset = doc.createElement("button");
          inlineReset.type = "button";
          inlineReset.className = "kp-btn-secondary";
          inlineReset.textContent = "Reset";
          var inlineStop = doc.createElement("button");
          inlineStop.type = "button";
          inlineStop.className = "kite-example-stop";
          inlineStop.textContent = "Stop";
          inlineStop.hidden = true;
          var inlineRun = doc.createElement("button");
          inlineRun.type = "button";
          inlineRun.className = "kite-example-run";
          inlineRun.textContent = "Run Python 3";
          labActions.append(inlineReset, inlineStop, inlineRun);
          labHead.append(labTitleGroup, labActions);

          var labBody = doc.createElement("div");
          labBody.className = "kp-inline-lab-body";
          var labGrid = doc.createElement("div");
          labGrid.className = "kp-inline-lab-grid";

          var editorFrame = doc.createElement("div");
          editorFrame.className = "kp-code-frame";
          editorFrame.style.margin = "0";
          var editorBar = doc.createElement("div");
          editorBar.className = "kp-code-bar";
          var editorBarTitle = doc.createElement("span");
          editorBarTitle.className = "kp-code-bar-title";
          var editorDots = doc.createElement("span");
          editorDots.className = "kp-code-dots";
          editorDots.setAttribute("aria-hidden", "true");
          editorDots.append(doc.createElement("i"), doc.createElement("i"), doc.createElement("i"));
          var editorFile = doc.createElement("span");
          editorFile.textContent = "main.py";
          editorBarTitle.append(editorDots, editorFile);
          var shortcutHint = doc.createElement("span");
          shortcutHint.style.cssText = "font-size:11.5px;color:#8fa6cc;font-family:var(--kp-font-mono)";
          shortcutHint.textContent = "Ctrl+Enter to run";
          editorBar.append(editorBarTitle, shortcutHint);

          var inlineEditor = doc.createElement("textarea");
          inlineEditor.className = "kp-inline-editor";
          inlineEditor.setAttribute("aria-label", "Interactive Python lesson editor");
          inlineEditor.setAttribute("autocapitalize", "off");
          inlineEditor.setAttribute("autocomplete", "off");
          inlineEditor.setAttribute("autocorrect", "off");
          inlineEditor.spellcheck = false;
          inlineEditor.maxLength = 22000;
          inlineEditor.value = inlineCode;
          editorFrame.append(editorBar, inlineEditor);

          var outPanel = doc.createElement("div");
          outPanel.className = "kp-output-panel";
          var outHeader = doc.createElement("div");
          outHeader.style.cssText = "display:flex;align-items:center;justify-content:space-between;gap:8px";
          var outLabel = doc.createElement("span");
          outLabel.style.cssText = "font-size:11px;font-weight:800;letter-spacing:.08em;text-transform:uppercase;color:#9bb6e0";
          outLabel.textContent = "Live console";
          outHeader.appendChild(outLabel);

          var outPre = doc.createElement("pre");
          outPre.className = "kp-output-pre";
          outPre.textContent = "Predict the output, then press Run Python 3.";
          var outStatus = doc.createElement("div");
          outStatus.style.cssText = "font-size:12px;color:#93a9cc;line-height:1.45";
          outStatus.setAttribute("role", "status");
          outStatus.setAttribute("aria-live", "polite");
          outStatus.textContent = "Edit any value or line to experiment safely in your browser.";

          var matchBanner = doc.createElement("div");
          matchBanner.className = "kp-match-banner";
          matchBanner.hidden = true;
          matchBanner.textContent = "Output matches the expected lesson result.";
          outPanel.append(outHeader, outPre, matchBanner, outStatus);

          if (inlineExpected) {
            var revealBtn = doc.createElement("button");
            revealBtn.type = "button";
            revealBtn.style.cssText = "align-self:flex-start;margin-top:4px;padding:6px 10px;border-radius:8px;border:1px solid rgba(148,179,230,.28);background:rgba(255,255,255,.06);color:#d7e5fa;font-size:12px;font-weight:650;cursor:pointer";
            revealBtn.textContent = "Peek expected output";
            var expectedBox = doc.createElement("pre");
            expectedBox.style.cssText = "margin:4px 0 0;padding:10px 12px;border-radius:10px;background:rgba(255,255,255,.05);border:1px dashed rgba(148,179,230,.26);color:#cbd8ee;font:12.5px/1.5 var(--kp-font-mono);white-space:pre-wrap";
            expectedBox.hidden = true;
            expectedBox.textContent = inlineExpected;
            revealBtn.addEventListener("click", function () {
              expectedBox.hidden = !expectedBox.hidden;
              revealBtn.textContent = expectedBox.hidden ? "Peek expected output" : "Hide expected output";
            });
            outPanel.append(revealBtn, expectedBox);
          }

          var activeInlineRun = null;
          function executeInlinePython() {
            if (inlineRun.disabled) return;
            if (!inlineEditor.value.trim()) {
              outStatus.textContent = "Type some Python code before running.";
              inlineEditor.focus();
              return;
            }
            inlineRun.disabled = true;
            inlineReset.disabled = true;
            inlineStop.hidden = false;
            inlineEditor.disabled = true;
            matchBanner.hidden = true;
            outPre.className = "kp-output-pre";
            outPre.textContent = "Running Python 3…";
            inlineRun.textContent = "Running…";
            var request = startPythonWorker([inlineEditor.value], function (msg) {
              outStatus.textContent = msg;
              if (msg.indexOf("Loading") === 0) inlineRun.textContent = "Loading Python…";
            });
            activeInlineRun = request;
            request.promise.then(function (results) {
              var result = results[0];
              if (!result) throw new Error("Python did not return a result.");
              var textOut = result.stdout || "";
              if (result.stderr) textOut += (textOut && !textOut.endsWith("\n") ? "\n" : "") + result.stderr;
              if (result.error) {
                textOut += (textOut && !textOut.endsWith("\n") ? "\n" : "") + result.error;
                outPre.className = "kp-output-pre is-error";
                outStatus.textContent = "Python raised an error — inspect the traceback and try fixing it.";
              } else if (inlineExpected) {
                var actualNorm = (result.stdout || "").replace(/\r\n/g, "\n").replace(/\n+$/, "");
                var expectedNorm = inlineExpected.replace(/\r\n/g, "\n").replace(/\n+$/, "");
                if (actualNorm === expectedNorm) {
                  matchBanner.hidden = false;
                  outStatus.textContent = "Exact match! Try modifying an input value to see how Python responds.";
                } else {
                  outStatus.textContent = "Ran cleanly. Compare your live console output with the expected output.";
                }
              } else {
                outStatus.textContent = "Code ran cleanly.";
              }
              outPre.textContent = textOut || "(No output)";
            }).catch(function (err) {
              outPre.className = "kp-output-pre is-error";
              outPre.textContent = err.message;
              outStatus.textContent = err.message;
            }).finally(function () {
              if (activeInlineRun === request) activeInlineRun = null;
              inlineRun.disabled = false;
              inlineReset.disabled = false;
              inlineStop.disabled = false;
              inlineStop.hidden = true;
              inlineEditor.disabled = false;
              inlineRun.textContent = "Run Python 3";
            });
          }
          inlineRun.addEventListener("click", executeInlinePython);
          inlineReset.addEventListener("click", function () {
            inlineEditor.value = inlineCode;
            outPre.className = "kp-output-pre";
            outPre.textContent = "Predict the output, then press Run Python 3.";
            matchBanner.hidden = true;
            outStatus.textContent = "Editor reset to the worked example.";
            inlineEditor.focus();
          });
          inlineStop.addEventListener("click", function () {
            if (!activeInlineRun) return;
            inlineStop.disabled = true;
            activeInlineRun.cancel();
          });
          inlineEditor.addEventListener("keydown", function (event) {
            if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
              event.preventDefault();
              executeInlinePython();
            } else if (event.key === "Tab") {
              event.preventDefault();
              var s = inlineEditor.selectionStart;
              var e = inlineEditor.selectionEnd;
              inlineEditor.value = inlineEditor.value.slice(0, s) + "    " + inlineEditor.value.slice(e);
              inlineEditor.selectionStart = inlineEditor.selectionEnd = s + 4;
            }
          });

          labGrid.append(editorFrame, outPanel);
          labBody.appendChild(labGrid);
          lab.append(labHead, labBody);
          panel.appendChild(lab);
        }

        if (sections["Step-by-step walkthrough"]) {
          var walkCard = doc.createElement("section");
          walkCard.className = "kp-section-card";
          var walkKicker = doc.createElement("span");
          walkKicker.className = "kp-section-kicker";
          walkKicker.textContent = "Line-by-line trace";
          var walkTitle = doc.createElement("h3");
          walkTitle.textContent = "What happens on each line";
          var walkSteps = doc.createElement("ol");
          walkSteps.className = "kite-example-steps";
          var walkIdx = 0;
          sections["Step-by-step walkthrough"].split("\n").forEach(function (line) {
            var cleanedLine = line.replace(/^\s*(?:\d+\.\s+|-\s+)/, "").trim();
            if (!cleanedLine) return;
            walkIdx += 1;
            var li = doc.createElement("li");
            var num = doc.createElement("span");
            num.className = "kite-example-step-number";
            num.textContent = String(walkIdx).padStart(2, "0");
            var body = doc.createElement("div");
            appendLessonInlineMarkup(doc, body, cleanedLine);
            li.append(num, body);
            walkSteps.appendChild(li);
          });
          if (walkSteps.childNodes.length) {
            walkCard.append(walkKicker, walkTitle, walkSteps);
            panel.appendChild(walkCard);
          }
        }

        if (sections["Common mistakes"]) {
          var pitfall = doc.createElement("section");
          pitfall.className = "kp-callout-pitfall";
          var pitTitle = doc.createElement("h3");
          pitTitle.textContent = "Watch out — common pitfalls";
          var pitBody = doc.createElement("p");
          appendLessonInlineMarkup(doc, pitBody, cleanLessonBoilerplate(sections["Common mistakes"]));
          pitfall.append(pitTitle, pitBody);
          panel.appendChild(pitfall);
        }

        if (sections["Practice exercises"]) {
          var pracCard = doc.createElement("section");
          pracCard.className = "kp-section-card";
          var pracKicker = doc.createElement("span");
          pracKicker.className = "kp-section-kicker";
          pracKicker.textContent = "Hands-on practice";
          var pracTitle = doc.createElement("h3");
          pracTitle.textContent = "Your turn to experiment";
          var pracIntro = doc.createElement("p");
          pracIntro.textContent = "Test these variations directly in the live editor above to lock in the concept.";
          var pracList = doc.createElement("ul");
          pracList.className = "kite-example-practice-list";
          sections["Practice exercises"].split("\n").forEach(function (line) {
            var itemText = line.replace(/^\s*(?:\d+\.\s+|-\s+)/, "").trim();
            if (!itemText) return;
            var li = doc.createElement("li");
            appendLessonInlineMarkup(doc, li, itemText);
            pracList.appendChild(li);
          });
          if (pracList.childNodes.length) {
            pracCard.append(pracKicker, pracTitle, pracIntro, pracList);
            panel.appendChild(pracCard);
          }
        }

        var deepDiveSections = ["Knowledge check", "Deep dive", "Debugging scenarios", "Engineering checklist", "Further study"].filter(function (k) {
          return Boolean(sections[k]);
        });
        if (deepDiveSections.length) {
          var details = doc.createElement("details");
          details.className = "kp-deep-dive";
          var summaryEl = doc.createElement("summary");
          var sumTitle = doc.createElement("span");
          sumTitle.textContent = "Deep Dive, Debugging Playbook & Official Python Docs";
          var sumHint = doc.createElement("span");
          sumHint.style.cssText = "font-size:12px;font-weight:650;color:var(--kp-cobalt)";
          sumHint.textContent = "Expand reference ⌄";
          summaryEl.append(sumTitle, sumHint);
          details.addEventListener("toggle", function () {
            sumHint.textContent = details.open ? "Hide reference ⌃" : "Expand reference ⌄";
          });
          var detailsBody = doc.createElement("div");
          detailsBody.className = "kp-deep-dive-body";
          deepDiveSections.forEach(function (name) {
            appendLessonSection(doc, detailsBody, name, sections[name]);
          });
          details.append(summaryEl, detailsBody);
          panel.appendChild(details);
        }

        var nextBar = doc.createElement("div");
        nextBar.className = "kp-lesson-next-bar";
        var nextCopy = doc.createElement("div");
        nextCopy.style.cssText = "font-size:14px;font-weight:650;color:var(--kp-ink)";
        nextCopy.textContent = "Ready to go deeper or test your mastery?";
        var nextBtns = doc.createElement("div");
        nextBtns.style.cssText = "display:flex;flex-wrap:wrap;gap:8px";
        var fullLabBtn = doc.createElement("button");
        fullLabBtn.type = "button";
        fullLabBtn.className = "kp-btn-secondary";
        fullLabBtn.textContent = "Open Full Example Lab";
        fullLabBtn.addEventListener("click", function () {
          renderLessonTab(doc, lesson, "example");
        });
        nextBtns.appendChild(fullLabBtn);
        if (!lesson.preview_only) {
          var quizJumpBtn = doc.createElement("button");
          quizJumpBtn.type = "button";
          quizJumpBtn.className = "kite-example-run";
          quizJumpBtn.textContent = "Take Lesson Quiz →";
          quizJumpBtn.addEventListener("click", function () {
            renderLessonTab(doc, lesson, "quiz");
          });
          nextBtns.appendChild(quizJumpBtn);
        }
        nextBar.append(nextCopy, nextBtns);
        panel.appendChild(nextBar);
      }
      function prepareLessonLoading(doc) {
        setText(doc, "header h1", "Loading lesson...");
        var panel = doc.getElementById("pn");
        if (panel) {
          panel.textContent = "";
          var status = doc.createElement("p");
          status.setAttribute("role", "status");
          status.textContent = "Loading lesson...";
          panel.appendChild(status);
        }
        var nextButton = doc.getElementById("next");
        if (nextButton) {
          nextButton.hidden = true;
          nextButton.style.display = "none";
        }
      }
      function hydrateLesson(doc) {
        prepareLessonLoading(doc);
        warmPythonRuntime();
        var id = sessionStorage.getItem("kite.lessonId") || "python-variables";
        var lessonPath = "/api/lessons/" + encodeURIComponent(id);
        if (isPremiumLessonPreview()) lessonPath += "?preview=1";
        api(lessonPath).then(function (lesson) {
          if (!lesson.preview_only) {
            authRestoration.then(function (user) {
              if (!user) recordGuestLesson(doc, lesson.id, false);
            }).catch(function () {});
          }
          setText(doc, "header h1", lesson.title);
          var nextButton = doc.getElementById("next");
          if (nextButton) {
            nextButton.hidden = false;
            nextButton.style.display = "";
          }
          if (lesson.preview_only) {
            if (nextButton) {
              nextButton.disabled = true;
              nextButton.textContent = "Read-only preview";
            }
            var quizTab = doc.querySelector('[data-tab="quiz"]');
            if (quizTab) quizTab.hidden = true;
          }
          doc.documentElement.kiteLesson = lesson;
          doc.addEventListener("click", function (event) {
            var tab = event.target.closest && event.target.closest("[data-tab]");
            if (!tab || !tab.closest(".tabs")) return;
            var tabName = tab.getAttribute("data-tab");
            if (["lesson", "example", "quiz"].indexOf(tabName) < 0) return;
            if (lesson.preview_only && tabName === "quiz") return;
            event.preventDefault();
            event.stopImmediatePropagation();
            renderLessonTab(doc, lesson, tabName);
          }, true);
          var initialTab = "lesson";
          try {
            var lessonQuizContext = readLessonQuizContext();
            var returnContext = JSON.parse(sessionStorage.getItem(playgroundReturnContextKey) || "null");
            if (lessonQuizContext && lessonQuizContext.lessonId === lesson.id &&
                lessonQuizContext.lessonTab === "quiz") {
              initialTab = "quiz";
            } else if (returnContext && returnContext.route === "lesson" &&
                ["lesson", "example", "quiz"].indexOf(returnContext.lessonTab) >= 0) {
              initialTab = returnContext.lessonTab;
            }
          } catch (error) {
            console.error("Could not restore the lesson section after leaving Playground.", error);
          }
          if (lesson.preview_only) initialTab = "lesson";
          renderLessonTab(doc, lesson, initialTab);
        }).catch(function (error) {
          setText(doc, "header h1", "Lesson unavailable");
          doc.documentElement.kiteLesson = null;
          var nextButton = doc.getElementById("next");
          if (nextButton) {
            nextButton.hidden = true;
            nextButton.style.display = "none";
          }
          showContentUnavailable(doc, doc.getElementById("pn"), "lesson", function () {
            hydrateLesson(doc);
          }, error);
          if (error.message.indexOf("Kite Premium") >= 0) navigate("preferences");
        });
      }
      function addContentPicker(doc, route, items, selectedId, onChange) {
        var id = route === "quiz" ? "kite-quiz-select" : "kite-challenge-select";
        var select = doc.getElementById(id);
        if (!select) {
          var wrapper = doc.createElement("label");
          wrapper.className = "kite-content-picker";
          wrapper.style.cssText = "display:block;margin:10px 16px;padding:0 12px";
          var caption = doc.createElement("span");
          caption.textContent = route === "quiz" ? "Choose a quiz" : "Choose a challenge";
          caption.style.cssText = "display:block;font-size:12px;margin:0 0 5px";
          select = doc.createElement("select");
          select.id = id;
          select.setAttribute("aria-label", caption.textContent);
          select.style.cssText = "box-sizing:border-box;width:100%;min-height:42px;padding:8px;border-radius:10px";
          wrapper.append(caption, select);
          var anchor = route === "quiz" ? doc.getElementById("pb") : doc.querySelector("main");
          if (route === "quiz" && anchor && anchor.parentNode) anchor.parentNode.insertBefore(wrapper, anchor);
          else if (anchor) anchor.insertBefore(wrapper, anchor.firstChild);
        }
        select.textContent = "";
        var grouped = {};
        items.forEach(function (item) {
          var groupName = item.module_title || "Python";
          if (!grouped[groupName]) {
            grouped[groupName] = doc.createElement("optgroup");
            grouped[groupName].label = groupName;
            select.appendChild(grouped[groupName]);
          }
          var option = doc.createElement("option");
          option.value = item.id;
          option.textContent = item.title + (item.locked ? " · Kite Premium" : "");
          option.disabled = Boolean(item.locked);
          grouped[groupName].appendChild(option);
        });
        if (selectedId && items.some(function (item) { return item.id === selectedId && !item.locked; })) {
          select.value = selectedId;
        }
        select.onchange = function () { onChange(select.value); };
        return select;
      }
      function ensureQuizStyles(doc) {
        if (doc.getElementById("kite-assessment-styles")) return;
        var style = doc.createElement("style");
        style.id = "kite-assessment-styles";
        style.textContent =
          ":root{--qz-mark-bg:#dceaff;--qz-mark-fg:#1e56bd;--qz-review-bg:#fff2d6;--qz-review-fg:#7a4f0c;--qz-pass-bg:#e4f6ed;--qz-pass-fg:#147a45;--qz-draft-bg:#e2f3f2;--qz-draft-fg:#125954;--qz-lock-bg:#eceff4;--qz-lock-fg:#4c5d75;--qz-type-bg:#efeaff;--qz-type-fg:#4f3596;--qz-hover:#f1f5fc;--qz-track:#e2e8f2;--qz-chip-fg:#2d486e}" +
          "@media(prefers-color-scheme:dark){:root:not([data-theme=\"light\"]){--qz-mark-bg:rgba(154,186,255,.18);--qz-mark-fg:#a3c4ff;--qz-review-bg:rgba(255,199,77,.16);--qz-review-fg:#ffd477;--qz-pass-bg:rgba(97,223,163,.16);--qz-pass-fg:#61dfa3;--qz-draft-bg:rgba(94,218,210,.16);--qz-draft-fg:#7ee8e0;--qz-lock-bg:rgba(181,194,214,.16);--qz-lock-fg:#c4d0e2;--qz-type-bg:rgba(183,156,255,.18);--qz-type-fg:#cbb7ff;--qz-hover:#1f314d;--qz-track:#273852;--qz-chip-fg:#c9d8ef}}" +
          ":root[data-theme=\"dark\"]{--qz-mark-bg:rgba(154,186,255,.18);--qz-mark-fg:#a3c4ff;--qz-review-bg:rgba(255,199,77,.16);--qz-review-fg:#ffd477;--qz-pass-bg:rgba(97,223,163,.16);--qz-pass-fg:#61dfa3;--qz-draft-bg:rgba(94,218,210,.16);--qz-draft-fg:#7ee8e0;--qz-lock-bg:rgba(181,194,214,.16);--qz-lock-fg:#c4d0e2;--qz-type-bg:rgba(183,156,255,.18);--qz-type-fg:#cbb7ff;--qz-hover:#1f314d;--qz-track:#273852;--qz-chip-fg:#c9d8ef}" +
          ".kite-assessment-dashboard{width:100%;max-width:1120px;margin:0 auto;padding:18px 0 30px;color:var(--ink,#0e1b36)}" +
          ".kite-assessment-hero{padding:18px;border:1px solid var(--line,#dbe2ed);border-radius:20px;background:var(--card,#fff);box-shadow:var(--sh,0 8px 26px rgba(20,46,87,.06))}" +
          ".kite-assessment-hero h2{margin:0 0 6px;font-size:22px;letter-spacing:-.3px}.kite-assessment-hero p{margin:0;color:var(--mut,#4c5d75);line-height:1.5}" +
          ".kite-assessment-stats{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:9px;margin-top:16px}" +
          ".kite-assessment-stat{padding:11px;border-radius:13px;background:var(--soft,#e8f0fe)}.kite-assessment-stat b{display:block;font-size:18px;color:var(--ink)}.kite-assessment-stat span{font-size:12px;color:var(--mut,#4c5d75)}" +
          ".kite-assessment-section{margin:24px 0}.kite-assessment-section h2{margin:0 0 12px;font-size:18px}.kite-assessment-grid{display:grid;gap:12px;align-items:stretch}" +
          ".kite-assessment-card{display:flex;flex-direction:column;min-width:0;padding:17px;border:1px solid var(--line,#dbe2ed);border-radius:18px;background:var(--card,#fff);box-shadow:var(--sh,0 4px 16px rgba(20,46,87,.045));transition:transform .16s ease,border-color .16s ease,box-shadow .16s ease}" +
          ".kite-assessment-card:hover{transform:translateY(-2px);border-color:color-mix(in srgb,var(--blue) 45%,var(--line));box-shadow:0 12px 28px rgba(20,46,87,.12)}" +
          ".kite-assessment-card-head{display:grid;grid-template-columns:46px minmax(0,1fr) auto;gap:11px;align-items:start}" +
          ".kite-assessment-mark{display:grid;place-items:center;width:46px;height:46px;border-radius:14px;background:var(--qz-mark-bg);color:var(--qz-mark-fg);font-size:13px;font-weight:800;letter-spacing:-.3px}" +
          ".kite-assessment-heading{min-width:0}.kite-assessment-eyebrow{display:block;margin:1px 0 4px;color:var(--blue,#1e56bd);font-size:10.5px;font-weight:800;letter-spacing:.08em;line-height:1.35;overflow-wrap:anywhere;text-transform:uppercase}" +
          ".kite-assessment-card h3{margin:0;font-size:17px;line-height:1.3;letter-spacing:-.2px;color:var(--ink)}.kite-assessment-status{max-width:132px;padding:5px 9px;border-radius:999px;background:var(--soft,#e8f0fe);color:var(--qz-chip-fg);font-size:10.5px;font-weight:750;line-height:1.25;text-align:center}" +
          ".kite-assessment-status.is-review{background:var(--qz-review-bg);color:var(--qz-review-fg)}.kite-assessment-status.is-passed{background:var(--qz-pass-bg);color:var(--qz-pass-fg)}.kite-assessment-status.is-draft{background:var(--qz-draft-bg);color:var(--qz-draft-fg)}.kite-assessment-status.is-locked{background:var(--qz-lock-bg);color:var(--qz-lock-fg)}" +
          ".kite-assessment-description{margin:12px 0 0!important;color:var(--mut,#4c5d75);font-size:13.5px;line-height:1.5;overflow-wrap:anywhere}" +
          ".kite-assessment-meta{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:7px;margin:12px 0 0}.kite-assessment-meta>div{min-width:0;padding:8px 9px;border-radius:11px;background:var(--soft,#e8f0fe)}" +
          ".kite-assessment-meta b{display:block;overflow:hidden;color:var(--ink,#0e1b36);font-size:13px;line-height:1.25;text-overflow:ellipsis;white-space:nowrap}.kite-assessment-meta span{display:block;margin-top:3px;color:var(--mut,#4c5d75);font-size:10.5px;line-height:1.25}" +
          ".kite-assessment-best{margin:11px 0 0!important;padding:9px 11px;border-radius:11px;background:var(--qz-pass-bg);color:var(--qz-pass-fg)!important;font-size:12.5px!important;font-weight:700}.kite-assessment-best.is-review{background:var(--qz-review-bg);color:var(--qz-review-fg)!important}" +
          ".kite-assessment-card p{margin:7px 0;color:var(--mut,#4c5d75);font-size:13px;line-height:1.5}" +
          ".kite-assessment-badges{display:flex;flex-wrap:wrap;gap:6px;margin:9px 0}.kite-assessment-badge{padding:4px 8px;border-radius:999px;background:var(--soft,#e8f0fe);color:var(--ink);font-size:11px;font-weight:700}" +
          ".kite-assessment-actions{display:flex;flex-wrap:wrap;gap:8px;margin-top:12px}.kite-assessment-button{min-height:44px;padding:10px 14px;border:1px solid var(--line,#dbe2ed);border-radius:12px;background:var(--card,#fff);color:var(--ink,#0e1b36);font:600 14px system-ui,sans-serif;cursor:pointer}" +
          ".kite-assessment-button.primary{background:var(--blue-fill,var(--blue,#1e56bd));border-color:var(--blue-fill,var(--blue,#1e56bd));color:#fff}.kite-assessment-button:disabled{opacity:.55;cursor:not-allowed}" +
          ".kite-assessment-details{margin-top:11px;border-top:1px solid var(--line,#dbe2ed);padding-top:10px;font-size:13px}.kite-assessment-details summary{cursor:pointer;font-weight:650;padding:8px 0;min-height:44px;display:flex;align-items:center}" +
          ".kite-assessment-details li{margin:6px 0;color:var(--mut,#4c5d75)}.kite-assessment-empty{padding:14px;border-radius:13px;background:var(--soft,#e8f0fe);color:var(--mut,#4c5d75)}" +
          ".kite-quiz-type{display:inline-block;margin:0 0 10px;padding:5px 9px;border-radius:999px;background:var(--qz-type-bg);color:var(--qz-type-fg);font-size:12px;font-weight:700}" +
          ".kite-quiz-code{overflow:auto;padding:14px;border-radius:12px;background:#101b2d;color:#eef4ff;white-space:pre-wrap;font:13px/1.5 ui-monospace,SFMono-Regular,Consolas,monospace}" +
          ".kite-quiz-intro{padding:12px;border-radius:13px;background:var(--soft,#e8f0fe);margin-bottom:16px;color:var(--ink)}.kite-quiz-validation{min-height:0;color:var(--mut,#4c5d75);font-size:13px}" +
          ".kite-quiz-runner{max-width:860px;margin:0 auto}.kite-quiz-question-card{margin:8px 0 28px;padding:clamp(18px,3vw,30px);border:1px solid var(--line,#dbe2ed);border-radius:20px;background:var(--card,#fff);box-shadow:var(--sh,0 10px 30px rgba(20,46,87,.07))}" +
          ".kite-quiz-context{display:flex;flex-wrap:wrap;gap:7px;margin:0 0 18px}.kite-quiz-context span{padding:6px 9px;border-radius:999px;background:var(--soft,#e8f0fe);color:var(--qz-chip-fg);font-size:11px;font-weight:700}.kite-quiz-context span:first-child{background:var(--qz-mark-bg);color:var(--qz-mark-fg)}" +
          ".kite-quiz-question-card .kite-quiz-type{margin:0 0 8px;background:var(--qz-type-bg);color:var(--qz-type-fg);font-size:11px}.kite-quiz-question-card h2{margin:4px 0 10px;font-size:clamp(22px,3vw,29px);line-height:1.3;letter-spacing:-.4px;color:var(--ink)}" +
          ".kite-quiz-instruction{margin:0;color:var(--mut,#4c5d75);font-size:13px;line-height:1.5}.kite-quiz-options{display:grid;gap:10px;margin:18px 0 0}" +
          ".kite-quiz-runner .opt{display:grid;grid-template-columns:22px minmax(0,1fr);align-items:center;gap:12px;width:100%;min-height:54px;height:auto;padding:13px 15px;border:1.5px solid var(--line,#dbe2ed);border-radius:14px;background:var(--card,#fff);color:var(--ink,#172338);font:500 15px/1.45 system-ui,sans-serif;text-align:left;cursor:pointer;transition:background .15s ease,border-color .15s ease,box-shadow .15s ease}" +
          ".kite-quiz-runner .opt:hover{border-color:var(--blue);background:var(--qz-hover)}.kite-quiz-runner .opt[aria-checked=\"true\"]{border-color:var(--blue,#1e56bd);background:var(--soft,#e8f0fe);box-shadow:0 0 0 2px color-mix(in srgb,var(--blue) 18%,transparent)}" +
          ".kite-quiz-runner .opt .rd{display:grid;place-items:center;width:18px;height:18px;border:2px solid var(--mut);border-radius:50%}.kite-quiz-runner .opt[aria-checked=\"true\"] .rd{border-color:var(--blue,#1e56bd)}.kite-quiz-runner .opt[aria-checked=\"true\"] .rd:after{width:8px;height:8px;border-radius:50%;background:var(--blue,#1e56bd);content:\"\"}.kite-quiz-runner .opt:focus-visible{outline:3px solid var(--blue);outline-offset:2px}" +
          "#pb{height:8px;overflow:hidden;border-radius:999px;background:var(--qz-track)}#bar{height:100%;border-radius:inherit;background:linear-gradient(90deg,var(--blue),color-mix(in srgb,var(--blue) 55%,#7db6ff));transition:width .25s ease}" +
          ".kite-quiz-results{max-width:900px;margin:0 auto;padding-bottom:24px}.kite-quiz-result-hero{display:grid;grid-template-columns:124px minmax(0,1fr);gap:20px;align-items:center;margin:8px 0 24px;padding:22px;border:1px solid var(--line,#dbe2ed);border-radius:20px;background:var(--card,#fff);box-shadow:var(--sh,0 10px 30px rgba(20,46,87,.07))}" +
          ".kite-quiz-result-score{display:grid;place-items:center;width:112px;height:112px;border-radius:50%;background:conic-gradient(var(--score-color,var(--blue)) var(--quiz-score,0%),var(--qz-track) 0);position:relative}.kite-quiz-result-score:before{position:absolute;inset:9px;border-radius:50%;background:var(--card,#fff);content:\"\"}.kite-quiz-result-score strong,.kite-quiz-result-score span{position:relative}.kite-quiz-result-score strong{font-size:27px;line-height:1;color:var(--ink)}.kite-quiz-result-score span{margin-top:-22px;color:var(--mut,#4c5d75);font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:.06em}" +
          ".kite-quiz-result-hero h2{margin:0 0 7px;font-size:24px;line-height:1.25;color:var(--ink)}.kite-quiz-result-hero p{margin:5px 0;line-height:1.5;color:var(--ink)}.kite-quiz-result-hero .kite-quiz-result-pass{color:var(--qz-pass-fg);font-weight:750}.kite-quiz-result-hero .kite-quiz-result-fail{color:var(--qz-review-fg);font-weight:750}.kite-quiz-result-stats{display:flex;flex-wrap:wrap;gap:7px;margin-top:12px}.kite-quiz-result-stats span{padding:6px 9px;border-radius:9px;background:var(--soft,#e8f0fe);color:var(--ink);font-size:12px;font-weight:700}" +
          ".kite-quiz-feedback{margin:12px 0;padding:16px;border:1px solid var(--line,#dbe2ed);border-left:4px solid #d59a38;border-radius:15px;background:var(--card,#fff)}.kite-quiz-feedback.is-correct{border-left-color:var(--qz-pass-fg)}.kite-quiz-feedback h3{margin:0 0 10px;font-size:15px;color:var(--ink)}.kite-quiz-feedback-question{font-weight:700;color:var(--ink)}.kite-quiz-feedback-answer{padding:8px 10px;border-radius:9px;background:var(--soft,#e8f0fe);color:var(--ink)}.kite-quiz-feedback-explanation{margin-top:10px!important;padding-top:10px;border-top:1px solid var(--line,#dbe2ed);line-height:1.6;color:var(--ink)}" +
          ".kite-quiz-recommendations{margin:20px 0;padding:17px;border:1px solid var(--line,#dbe2ed);border-radius:16px;background:var(--soft,#e8f0fe)}.kite-quiz-recommendations h3{margin:0 0 10px;color:var(--ink)}.kite-quiz-recommendations ul{display:flex;flex-wrap:wrap;gap:8px;padding:0;list-style:none}.kite-quiz-recommendations li{margin:0}" +
          ".kite-quiz-feedback p{margin:6px 0;line-height:1.5}.kite-quiz-result-pass{color:var(--qz-pass-fg)}.kite-quiz-result-fail{color:var(--red,#b42336)}" +
          ".kite-quiz-navigation{display:flex;gap:8px;align-items:center;justify-content:space-between;padding:10px 14px calc(10px + env(safe-area-inset-bottom,0px))}" +
          ".kite-quiz-navigation button{min-height:46px}.kite-quiz-back{margin-bottom:14px}" +
          "@media(min-width:760px){.kite-assessment-stats{grid-template-columns:repeat(4,minmax(0,1fr))}.kite-assessment-grid{grid-template-columns:repeat(2,minmax(0,1fr))}.kite-assessment-dashboard{padding:24px 24px 38px}}" +
          "@media(max-width:520px){.kite-quiz-result-hero{grid-template-columns:1fr;text-align:center}.kite-quiz-result-score{margin:0 auto}.kite-quiz-result-stats{justify-content:center}.kite-quiz-navigation{gap:6px;padding-right:10px;padding-left:10px}.kite-quiz-navigation button{padding:9px 10px;font-size:13px}}" +
          "@media(prefers-reduced-motion:reduce){.kite-assessment-button,.kite-assessment-card,.kite-quiz-runner .opt,#bar{scroll-behavior:auto;transition:none}}";
        doc.head.appendChild(style);
      }
      function readGuestQuizAttempts() {
        try {
          var parsed = JSON.parse(localStorage.getItem(guestQuizAttemptsKey) || "{}");
          return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
        } catch (error) {
          console.warn("Could not read quiz history from this device.", error);
          return {};
        }
      }
      function readQuizDrafts() {
        try {
          var parsed = JSON.parse(localStorage.getItem(quizDraftsKey) || "{}");
          return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
        } catch (error) {
          console.warn("Could not read unfinished quiz work from this device.", error);
          return {};
        }
      }
      function quizHasDraft(item) {
        var drafts = readQuizDrafts();
        var draft = drafts[item.id];
        if (draft && Array.isArray(draft.answers) && draft.answers.length === item.question_count) return true;
        if (sessionStorage.getItem(pendingQuizDraftIdKey) !== item.id) return false;
        try {
          var answers = JSON.parse(sessionStorage.getItem(pendingQuizAnswersKey) || "null");
          return Array.isArray(answers) && answers.length === item.question_count;
        } catch (error) {
          console.warn("Could not read the current quiz draft.", error);
          return false;
        }
      }
      function saveQuizDraft(state, doc) {
        var drafts = readQuizDrafts();
        drafts[state.id] = {
          answers: state.answers,
          index: state.index,
          submission_id: sessionStorage.getItem(pendingQuizSubmissionIdKey),
          updated_at: new Date().toISOString()
        };
        try {
          localStorage.setItem(quizDraftsKey, JSON.stringify(drafts));
        } catch (error) {
          console.error("Could not save quiz progress on this device.", error);
          tell(doc, "Quiz progress could not be saved on this device. Keep this page open until you finish.", true);
        }
        sessionStorage.setItem(pendingQuizDraftIdKey, state.id);
        sessionStorage.setItem(pendingQuizAnswersKey, JSON.stringify(state.answers));
        sessionStorage.setItem(pendingQuizIndexKey, String(state.index));
      }
      function removeQuizDraft(quizId) {
        var drafts = readQuizDrafts();
        delete drafts[quizId];
        try {
          localStorage.setItem(quizDraftsKey, JSON.stringify(drafts));
        } catch (error) {
          console.error("Could not clear the completed quiz draft.", error);
        }
        if (sessionStorage.getItem(pendingQuizDraftIdKey) === quizId) {
          sessionStorage.removeItem(pendingQuizDraftIdKey);
          sessionStorage.removeItem(pendingQuizAnswersKey);
          sessionStorage.removeItem(pendingQuizIndexKey);
          sessionStorage.removeItem(pendingQuizSubmissionIdKey);
        }
      }
      function newQuizSubmissionId(doc) {
        var cryptoApi = doc.defaultView && doc.defaultView.crypto;
        if (cryptoApi && typeof cryptoApi.randomUUID === "function") return cryptoApi.randomUUID();
        if (cryptoApi && typeof cryptoApi.getRandomValues === "function") {
          var bytes = new Uint8Array(16);
          cryptoApi.getRandomValues(bytes);
          return Array.prototype.map.call(bytes, function (byte) {
            return ("0" + byte.toString(16)).slice(-2);
          }).join("");
        }
        return Date.now().toString(16) + "-" + Math.random().toString(16).slice(2) +
          Math.random().toString(16).slice(2);
      }
      function guestQuizHistory(item) {
        var history = readGuestQuizAttempts()[item.id];
        return Array.isArray(history) ? history : [];
      }
      function storeGuestQuizAttempt(quizId, result) {
        var attempts = readGuestQuizAttempts();
        if (!Array.isArray(attempts[quizId])) attempts[quizId] = [];
        if (result.submission_id && attempts[quizId].some(function (attempt) {
          return attempt.submission_id === result.submission_id;
        })) return;
        attempts[quizId].unshift({
          score: result.score,
          total: result.total,
          percentage: result.percentage,
          passed: result.passed,
          submission_id: result.submission_id || null,
          created_at: new Date().toISOString(),
          feedback: result.feedback
        });
        attempts[quizId] = attempts[quizId].slice(0, 50);
        try {
          localStorage.setItem(guestQuizAttemptsKey, JSON.stringify(attempts));
        } catch (error) {
          console.error("Could not save guest quiz history on this device.", error);
        }
      }
      function quizHistory(item, signedIn) {
        return signedIn ? (item.attempts || []) : guestQuizHistory(item);
      }
      function quizScore(item, signedIn) {
        if (signedIn) return item.best_percentage;
        var attempts = guestQuizHistory(item);
        return attempts.reduce(function (best, attempt) {
          return best === null || attempt.percentage > best ? attempt.percentage : best;
        }, null);
      }
      function makeQuizButton(doc, label, callback, primary, disabled) {
        var button = doc.createElement("button");
        button.type = "button";
        button.className = "kite-assessment-button" + (primary ? " primary" : "");
        button.textContent = label;
        button.disabled = Boolean(disabled);
        if (!disabled) button.addEventListener("click", callback);
        return button;
      }
      function quizDate(value) {
        if (!value) return "";
        var date = new Date(value);
        return isNaN(date.getTime()) ? "" : date.toLocaleDateString();
      }
      function renderQuizCard(doc, item, modulesById, challengesById, signedIn, draftId) {
        var card = doc.createElement("article");
        card.className = "kite-assessment-card";
        var module = modulesById[item.module_id];
        var hasDraft = !item.locked && quizHasDraft(item);
        var signedScore = quizScore(item, signedIn);
        var attempts = quizHistory(item, signedIn);
        var attemptCount = signedIn ? item.attempt_count : attempts.length;
        var savedScore = signedIn ? item.best_score : attempts.reduce(function (best, attempt) {
          return best === null || attempt.score > best ? attempt.score : best;
        }, null);
        var savedTotal = signedIn ? item.best_total : (attempts[0] && attempts[0].total);
        var statusText;
        var statusClass;
        if (item.locked) {
          statusText = "Premium";
          statusClass = "is-locked";
        } else if (hasDraft) {
          statusText = "In progress";
          statusClass = "is-draft";
        } else if (signedScore !== null && signedScore !== undefined) {
          var passed = signedScore >= item.pass_threshold;
          statusText = passed ? "Passed" : "Review suggested";
          statusClass = passed ? "is-passed" : "is-review";
        } else {
          statusText = "Not started";
          statusClass = "";
        }

        var header = doc.createElement("div");
        header.className = "kite-assessment-card-head";
        var mark = doc.createElement("span");
        mark.className = "kite-assessment-mark";
        mark.setAttribute("aria-hidden", "true");
        mark.textContent = "M" + String(item.module_order).padStart(2, "0");
        var identity = doc.createElement("div");
        identity.className = "kite-assessment-heading";
        var eyebrow = doc.createElement("span");
        eyebrow.className = "kite-assessment-eyebrow";
        eyebrow.textContent = module && module.title ? module.title : "Module " + item.module_order;
        eyebrow.title = eyebrow.textContent;
        var heading = doc.createElement("h3");
        heading.textContent = item.title;
        identity.append(eyebrow, heading);
        var status = doc.createElement("span");
        status.className = "kite-assessment-status" + (statusClass ? " " + statusClass : "");
        status.textContent = statusText;
        header.append(mark, identity, status);
        card.appendChild(header);

        var description = doc.createElement("p");
        description.className = "kite-assessment-description";
        description.textContent = module && module.description
          ? module.description
          : (item.topic || "Review the key ideas and skills from this Python module.");
        card.appendChild(description);

        var metadata = doc.createElement("div");
        metadata.className = "kite-assessment-meta";
        [
          [item.question_count, "Questions"],
          [item.difficulty, "Level"],
          [item.pass_threshold + "%", "Pass mark"]
        ].forEach(function (entry) {
          var value = doc.createElement("div");
          var strong = doc.createElement("b");
          strong.textContent = entry[0];
          var label = doc.createElement("span");
          label.textContent = entry[1];
          value.append(strong, label);
          metadata.appendChild(value);
        });
        card.appendChild(metadata);

        if (savedScore !== null && savedScore !== undefined && savedTotal) {
          var best = doc.createElement("p");
          best.className = "kite-assessment-best" + (signedScore >= item.pass_threshold ? "" : " is-review");
          best.textContent = "Best score · " + savedScore + " / " + savedTotal + " (" + signedScore + "%)" +
            (attemptCount ? " · " + attemptCount + (attemptCount === 1 ? " attempt" : " attempts") : "");
          card.appendChild(best);
        } else if (attemptCount) {
          var count = doc.createElement("p");
          count.textContent = attemptCount + (attemptCount === 1 ? " attempt" : " attempts");
          card.appendChild(count);
        }

        var actions = doc.createElement("div");
        actions.className = "kite-assessment-actions";
        if (item.locked) {
          actions.appendChild(makeQuizButton(doc, "View subscription options", function () {
            navigate("preferences");
          }, false, false));
        } else {
          actions.appendChild(makeQuizButton(doc, hasDraft ? "Resume quiz" : "Start quiz", function () {
            sessionStorage.setItem("kite.quizId", item.id);
            sessionStorage.setItem(quizEntryModeKey, "runner");
            sessionStorage.removeItem(completedQuizResultKey);
            if (sessionStorage.getItem(pendingQuizDraftIdKey) !== item.id) {
              sessionStorage.removeItem(pendingQuizSubmissionIdKey);
            }
            if (!hasDraft) {
              removeQuizDraft(item.id);
              sessionStorage.removeItem(pendingQuizSubmissionIdKey);
              sessionStorage.removeItem(pendingQuizAnswersKey);
              sessionStorage.removeItem(pendingQuizIndexKey);
            }
            sessionStorage.setItem(pendingQuizDraftIdKey, item.id);
            hydrateQuiz(doc, item.id, true);
          }, true, false));
        }
        var challenge = item.practice_challenge_id && challengesById[item.practice_challenge_id];
        if (challenge) {
          actions.appendChild(makeQuizButton(doc, "Open coding practice", function () {
            sessionStorage.setItem("kite.challengeId", challenge.id);
            navigate("challenge");
          }, false, challenge.locked));
        }
        card.appendChild(actions);

        if (attempts.length) {
          var historyDetails = doc.createElement("details");
          historyDetails.className = "kite-assessment-details";
          var historySummary = doc.createElement("summary");
          historySummary.textContent = "Recent attempts" +
            (attemptCount > attempts.length ? " (latest " + attempts.length + " of " + attemptCount + ")" : "");
          historyDetails.appendChild(historySummary);
          var historyList = doc.createElement("ul");
          attempts.forEach(function (attempt) {
            var row = doc.createElement("li");
            row.textContent = attempt.score + " / " + attempt.total + " (" + attempt.percentage + "%) · " +
              (attempt.passed ? "Passed" : "Review recommended") +
              (quizDate(attempt.created_at) ? " · " + quizDate(attempt.created_at) : "");
            historyList.appendChild(row);
          });
          historyDetails.appendChild(historyList);
          card.appendChild(historyDetails);
        }

        var lessons = (item.lesson_ids || []).map(function (id) {
          return module && (module.lessons || []).find(function (lesson) { return lesson.id === id; });
        }).filter(Boolean);
        if (lessons.length) {
          var review = doc.createElement("details");
          review.className = "kite-assessment-details";
          var reviewSummary = doc.createElement("summary");
          reviewSummary.textContent = "Review lessons for this topic";
          var lessonList = doc.createElement("ul");
          lessons.forEach(function (lesson) {
            var lessonItem = doc.createElement("li");
            lessonItem.textContent = lesson.title + (lesson.locked ? " · Premium" : "");
            lessonList.appendChild(lessonItem);
          });
          review.append(reviewSummary, lessonList);
          card.appendChild(review);
        }
        return card;
      }
      function renderQuizDashboard(doc, catalog, modules, challenges) {
        ensureQuizStyles(doc);
        var root = doc.getElementById("kite-quiz-dashboard");
        if (root) root.remove();
        root = doc.createElement("div");
        root.id = "kite-quiz-dashboard";
        root.className = "kite-assessment-dashboard";
        var signedIn = Boolean(token());
        var available = catalog.filter(function (item) { return !item.locked; });
        var completed = available.filter(function (item) {
          return signedIn ? item.completed : guestQuizHistory(item).length > 0;
        });
        var totalAttempts = available.reduce(function (total, item) {
          return total + (signedIn ? item.attempt_count : guestQuizHistory(item).length);
        }, 0);
        var bestScores = available.map(function (item) { return quizScore(item, signedIn); })
          .filter(function (value) { return Number.isFinite(value); });
        var average = bestScores.length ?
          Math.round(bestScores.reduce(function (sum, value) { return sum + value; }, 0) / bestScores.length) + "%" :
          "—";
        var hero = doc.createElement("section");
        hero.className = "kite-assessment-hero";
        var title = doc.createElement("h2");
        title.textContent = "Quiz and Assessment Centre";
        var description = doc.createElement("p");
        description.textContent = "Choose an assessment by Python module and topic. Results and explanations help you decide what to review next.";
        var stats = doc.createElement("div");
        stats.className = "kite-assessment-stats";
        [
          [available.length, "Available quizzes"],
          [completed.length + " / " + available.length, "Completed"],
          [totalAttempts, "Recorded attempts"],
          [average, "Average best score"]
        ].forEach(function (entry) {
          var stat = doc.createElement("div");
          stat.className = "kite-assessment-stat";
          var value = doc.createElement("b");
          value.textContent = entry[0];
          var label = doc.createElement("span");
          label.textContent = entry[1];
          stat.append(value, label);
          stats.appendChild(stat);
        });
        hero.append(title, description, stats);
        root.appendChild(hero);

        var modulesById = {};
        modules.forEach(function (module) { modulesById[module.id] = module; });
        var challengesById = {};
        challenges.forEach(function (challenge) { challengesById[challenge.id] = challenge; });
        var draftId = sessionStorage.getItem(pendingQuizDraftIdKey);
        if (draftId && !sessionStorage.getItem(pendingQuizAnswersKey)) draftId = null;
        var recommendations = available.slice().sort(function (left, right) {
          var leftScore = quizScore(left, signedIn);
          var rightScore = quizScore(right, signedIn);
          var leftPriority = leftScore === null || leftScore === undefined ? 1 : leftScore < left.pass_threshold ? 0 : 2;
          var rightPriority = rightScore === null || rightScore === undefined ? 1 : rightScore < right.pass_threshold ? 0 : 2;
          if (leftPriority !== rightPriority) return leftPriority - rightPriority;
          if (leftPriority === 1 && leftScore !== rightScore) return leftScore - rightScore;
          return left.module_order - right.module_order;
        }).slice(0, 3);
        var recommendationSection = doc.createElement("section");
        recommendationSection.className = "kite-assessment-section";
        var recommendationTitle = doc.createElement("h2");
        recommendationTitle.textContent = "Recommended next";
        recommendationSection.appendChild(recommendationTitle);
        if (recommendations.length) {
          var recommendationGrid = doc.createElement("div");
          recommendationGrid.className = "kite-assessment-grid";
          recommendations.forEach(function (item) {
            recommendationGrid.appendChild(renderQuizCard(doc, item, modulesById, challengesById, signedIn, draftId));
          });
          recommendationSection.appendChild(recommendationGrid);
        } else {
          var empty = doc.createElement("p");
          empty.className = "kite-assessment-empty";
          empty.textContent = "No unlocked quizzes are available right now.";
          recommendationSection.appendChild(empty);
        }
        root.appendChild(recommendationSection);

        var orderedModules = modules.slice().sort(function (a, b) { return a.order - b.order; });
        orderedModules.forEach(function (module) {
          var quizzes = catalog.filter(function (item) { return item.module_id === module.id; });
          if (!quizzes.length) return;
          var section = doc.createElement("section");
          section.className = "kite-assessment-section";
          var heading = doc.createElement("h2");
          heading.textContent = "Module " + module.order + " · " + module.title;
          section.appendChild(heading);
          var grid = doc.createElement("div");
          grid.className = "kite-assessment-grid";
          quizzes.forEach(function (item) {
            grid.appendChild(renderQuizCard(doc, item, modulesById, challengesById, signedIn, draftId));
          });
          section.appendChild(grid);
          root.appendChild(section);
        });

        var scrollRegion = doc.getElementById("sc");
        if (scrollRegion) {
          scrollRegion.textContent = "";
          scrollRegion.appendChild(root);
          scrollRegion.scrollTop = 0;
          scrollRegion.style.display = "";
        }
        ["pb", "ft"].forEach(function (id) {
          var element = doc.getElementById(id);
          if (element) element.style.display = "none";
        });
        var picker = doc.getElementById("kite-quiz-select");
        if (picker && picker.closest(".kite-content-picker")) picker.closest(".kite-content-picker").style.display = "none";
        var count = doc.getElementById("cnt");
        if (count) count.style.display = "none";
        setText(doc, "#ttl", "Quizzes");
        doc.documentElement.kiteQuizCatalog = catalog;
        doc.documentElement.kiteQuizDashboard = true;
      }
      function hydrateQuizDashboard(doc) {
        var prefetchedCatalog = arguments[1];
        Promise.all([
          prefetchedCatalog ? Promise.resolve(prefetchedCatalog) : api("/api/quizzes"),
          api("/api/modules"),
          api("/api/challenges")
        ])
          .then(function (data) {
            renderQuizDashboard(doc, data[0], data[1], data[2]);
          }).catch(function (error) {
            showContentUnavailable(doc, doc.getElementById("sc"), "quiz catalog", function () {
              hydrateQuizDashboard(doc);
            }, error);
          });
      }
      function showQuizDashboard(doc, force) {
        if (!force && readLessonQuizContext() && returnToLessonFromQuiz()) return;
        sessionStorage.removeItem(lessonQuizContextKey);
        sessionStorage.removeItem(quizEntryModeKey);
        sessionStorage.removeItem(completedQuizResultKey);
        doc.documentElement.kiteQuizState = null;
        hydrateQuizDashboard(doc);
      }
      function ensureQuizNavigation(doc, state) {
        var footer = doc.getElementById("ft");
        if (!footer) return;
        footer.classList.add("kite-quiz-navigation");
        var previous = doc.getElementById("pv");
        if (!previous) {
          previous = doc.createElement("button");
          previous.id = "pv";
          previous.type = "button";
          previous.className = "kite-assessment-button";
          previous.textContent = "Previous";
          footer.insertBefore(previous, footer.firstChild);
        }
        var next = doc.getElementById("nx");
        if (!next) {
          next = doc.createElement("button");
          next.id = "nx";
          next.type = "button";
          next.className = "kite-assessment-button primary";
          footer.appendChild(next);
        }
        previous.disabled = state.index === 0;
        previous.setAttribute("aria-label", "Previous question");
        var isFinalQuestion = state.index === state.questions.length - 1;
        next.textContent = isFinalQuestion ? "Submit quiz" : "Next question";
        next.disabled = !isFinalQuestion && !Number.isInteger(state.answers[state.index]);
        var validation = doc.getElementById("kite-quiz-validation");
        if (!validation) {
          validation = doc.createElement("div");
          validation.id = "kite-quiz-validation";
          validation.className = "kite-quiz-validation";
          validation.setAttribute("role", "status");
          footer.parentNode.insertBefore(validation, footer);
        }
        validation.textContent = isFinalQuestion && !Number.isInteger(state.answers[state.index])
          ? "Unanswered questions will be marked incorrect if you submit."
          : "";
        footer.style.display = "";
      }
      function quizQuestionTypeLabel(type) {
        var labels = {
          multiple_choice: "Multiple choice",
          true_false: "True / false",
          output_prediction: "Output prediction",
          code_interpretation: "Code interpretation",
          debugging: "Debugging",
          error_identification: "Error identification"
        };
        return labels[type] || String(type || "multiple_choice").replace(/_/g, " ");
      }
      function renderQuizQuestion(doc, state) {
        var panel = doc.getElementById("sc");
        if (!panel || !state || !state.questions.length) return;
        ensureQuizStyles(doc);
        panel.classList.remove("kite-quiz-results");
        panel.classList.add("kite-quiz-runner");
        var dashboard = doc.getElementById("kite-quiz-dashboard");
        if (dashboard) dashboard.style.display = "none";
        ["pb", "sc", "ft"].forEach(function (id) {
          var element = doc.getElementById(id);
          if (element) element.style.display = "";
        });
        var picker = doc.getElementById("kite-quiz-select");
        if (picker && picker.closest(".kite-content-picker")) picker.closest(".kite-content-picker").style.display = "";
        var countLabel = doc.getElementById("cnt");
        if (countLabel) countLabel.style.display = "";
        var question = state.questions[state.index];
        panel.textContent = "";
        var back = doc.createElement("button");
        back.type = "button";
        back.className = "kite-assessment-button kite-quiz-back";
        var lessonContext = readLessonQuizContext();
        back.textContent = lessonContext ? "Return to lesson" : "Back to quiz list";
        back.addEventListener("click", function () {
          if (!returnToLessonFromQuiz()) showQuizDashboard(doc);
        });
        panel.appendChild(back);
        var questionCard = doc.createElement("section");
        questionCard.className = "kite-quiz-question-card";
        questionCard.setAttribute("role", "region");
        questionCard.setAttribute("aria-labelledby", "qt");
        var context = doc.createElement("div");
        context.className = "kite-quiz-context";
        [
          state.quiz.module_title,
          state.quiz.difficulty,
          "Pass mark " + state.quiz.pass_threshold + "%"
        ].forEach(function (value) {
          var item = doc.createElement("span");
          item.textContent = value;
          context.appendChild(item);
        });
        questionCard.appendChild(context);
        var kind = doc.createElement("span");
        kind.className = "kite-quiz-type";
        kind.textContent = quizQuestionTypeLabel(question.type);
        questionCard.appendChild(kind);
        var heading = doc.createElement("h2");
        heading.id = "qt";
        heading.textContent = question.question;
        questionCard.appendChild(heading);
        var instruction = doc.createElement("p");
        instruction.className = "kite-quiz-instruction";
        instruction.textContent = "Choose the best answer, then continue. Your work saves on this device.";
        questionCard.appendChild(instruction);
        if (question.code) {
          var code = doc.createElement("pre");
          code.className = "kite-quiz-code";
          code.setAttribute("aria-label", "Python code example");
          code.appendChild(renderHighlightedPython(doc, question.code));
          questionCard.appendChild(code);
        }
        var choices = doc.createElement("div");
        choices.className = "kite-quiz-options";
        choices.setAttribute("role", "radiogroup");
        choices.setAttribute("aria-labelledby", "qt");
        question.options.forEach(function (optionText, index) {
          var option = doc.createElement("button");
          option.type = "button";
          option.className = "opt";
          option.setAttribute("role", "radio");
          option.setAttribute("aria-checked", String(state.answers[state.index] === index));
          option.dataset.k = String(index);
          var radio = doc.createElement("span");
          radio.className = "rd";
          var label = doc.createElement("span");
          label.textContent = optionText;
          option.append(radio, label);
          choices.appendChild(option);
        });
        questionCard.appendChild(choices);
        panel.appendChild(questionCard);
        var count = doc.getElementById("cnt");
        if (count) count.textContent = (state.index + 1) + " / " + state.questions.length;
        var bar = doc.getElementById("bar");
        if (bar) bar.style.width = Math.round((state.index + 1) / state.questions.length * 100) + "%";
        var progress = doc.getElementById("pb");
        if (progress) {
          progress.setAttribute("aria-valuenow", String(state.index + 1));
          progress.setAttribute("aria-valuemax", String(state.questions.length));
        }
        ensureQuizNavigation(doc, state);
        doc.documentElement.kiteQuizDashboard = false;
      }
      function renderQuizResult(doc, state, result) {
        var panel = doc.getElementById("sc");
        if (!panel) return;
        panel.classList.remove("kite-quiz-runner");
        panel.classList.add("kite-quiz-results");
        panel.textContent = "";
        var hero = doc.createElement("section");
        hero.className = "kite-quiz-result-hero";
        var score = doc.createElement("div");
        score.className = "kite-quiz-result-score";
        score.setAttribute("role", "img");
        score.setAttribute("aria-label", result.percentage + " percent, " + result.score + " of " + result.total + " correct");
        score.style.setProperty("--quiz-score", Math.max(0, Math.min(100, result.percentage)) + "%");
        score.style.setProperty("--score-color", result.passed ? "#23935b" : "#d59a38");
        var percentage = doc.createElement("strong");
        percentage.textContent = result.percentage + "%";
        var scoreLabel = doc.createElement("span");
        scoreLabel.textContent = "Your score";
        score.append(percentage, scoreLabel);
        var summaryCard = doc.createElement("div");
        var heading = doc.createElement("h2");
        heading.textContent = "Quiz complete";
        summaryCard.appendChild(heading);
        var status = doc.createElement("p");
        status.className = result.passed ? "kite-quiz-result-pass" : "kite-quiz-result-fail";
        status.textContent = result.passed ? "Passed — you met the " + result.pass_threshold + "% pass mark." :
          "Not passed yet — review the lessons below and try again.";
        summaryCard.appendChild(status);
        var summary = doc.createElement("p");
        summary.textContent = result.guest ?
          "This guest result is saved in this browser on this device." :
          "Attempt " + result.attempt_number + " is saved to your learning progress." +
            (result.xp_awarded ? " You earned " + result.xp_awarded + " XP." : "");
        summaryCard.appendChild(summary);
        var resultStats = doc.createElement("div");
        resultStats.className = "kite-quiz-result-stats";
        [
          result.score + " / " + result.total + " correct",
          "Pass mark " + result.pass_threshold + "%"
        ].concat(result.xp_awarded ? ["+" + result.xp_awarded + " XP"] : []).forEach(function (value) {
          var stat = doc.createElement("span");
          stat.textContent = value;
          resultStats.appendChild(stat);
        });
        summaryCard.appendChild(resultStats);
        hero.append(score, summaryCard);
        panel.appendChild(hero);
        (result.feedback || []).forEach(function (item, index) {
          var section = doc.createElement("section");
          section.className = "kite-quiz-feedback" + (item.correct ? " is-correct" : " is-review");
          var question = doc.createElement("h3");
          question.textContent = "Question " + (index + 1) + " · " +
            (item.correct ? "Correct" : "Review");
          var prompt = doc.createElement("p");
          prompt.className = "kite-quiz-feedback-question";
          prompt.textContent = item.question;
          var selected = doc.createElement("p");
          selected.className = "kite-quiz-feedback-answer";
          selected.textContent = "Your answer: " + (item.your_answer === null ? "No answer" : item.your_answer);
          var correct = doc.createElement("p");
          correct.className = "kite-quiz-feedback-answer";
          correct.textContent = "Correct answer: " + item.correct_option;
          var explanation = doc.createElement("p");
          explanation.className = "kite-quiz-feedback-explanation";
          explanation.textContent = item.explanation;
          section.append(question, prompt, selected, correct, explanation);
          panel.appendChild(section);
        });
        var recommendations = doc.createElement("section");
        recommendations.className = "kite-quiz-recommendations";
        var recommendationHeading = doc.createElement("h3");
        recommendationHeading.textContent = "Recommended revision";
        recommendations.appendChild(recommendationHeading);
        var lessonList = doc.createElement("ul");
        var ids = result.review_lesson_ids || state.quiz.lesson_ids || [];
        var module = (doc.documentElement.kiteModules || []).find(function (item) {
          return item.id === state.quiz.module_id;
        });
        ids.forEach(function (id) {
          var lesson = module && (module.lessons || []).find(function (item) { return item.id === id; });
          if (!lesson) return;
          var row = doc.createElement("li");
          if (lesson.locked) {
            row.textContent = lesson.title + " · Premium";
          } else {
            var link = doc.createElement("button");
            link.type = "button";
            link.className = "kite-assessment-button";
            link.textContent = "Review: " + lesson.title;
            link.addEventListener("click", function () {
              sessionStorage.setItem("kite.lessonId", lesson.id);
              navigate("lesson");
            });
            row.appendChild(link);
          }
          lessonList.appendChild(row);
        });
        if (lessonList.childNodes.length) recommendations.appendChild(lessonList);
        panel.appendChild(recommendations);
        var actions = doc.createElement("div");
        actions.className = "kite-assessment-actions";
        actions.appendChild(makeQuizButton(doc, "Try again", function () {
          sessionStorage.removeItem(completedQuizResultKey);
          removeQuizDraft(state.id);
          hydrateQuiz(doc, state.id, true, true);
        }, true, false));
        actions.appendChild(makeQuizButton(doc,
          readLessonQuizContext() ? "Return to lesson" : "Back to quizzes", function () {
            if (!returnToLessonFromQuiz()) showQuizDashboard(doc);
          }, false, false));
        if (result.practice_challenge_id) {
          actions.appendChild(makeQuizButton(doc, "Open coding practice", function () {
            sessionStorage.setItem("kite.challengeId", result.practice_challenge_id);
            navigate("challenge");
          }, false, false));
        }
        panel.appendChild(actions);
        var footer = doc.getElementById("ft");
        if (footer) footer.style.display = "none";
        var progress = doc.getElementById("pb");
        if (progress) progress.style.display = "none";
        var count = doc.getElementById("cnt");
        if (count) count.textContent = result.score + " / " + result.total;
      }
      function renderQuizQuestionOrResult(doc, state) {
        var saved = null;
        try {
          saved = JSON.parse(sessionStorage.getItem(completedQuizResultKey) || "null");
        } catch (error) {
          console.error("Could not restore the completed quiz result.", error);
          sessionStorage.removeItem(completedQuizResultKey);
        }
        if (saved && saved.id === state.id && saved.result) renderQuizResult(doc, state, saved.result);
        else renderQuizQuestion(doc, state);
      }
      function hydrateQuiz(doc, selectedId, forceRunner, resetDraft) {
        var initialLessonContext = readLessonQuizContext();
        var catalogPath = initialLessonContext
          ? "/api/quizzes?lesson_id=" + encodeURIComponent(initialLessonContext.lessonId)
          : "/api/quizzes";
        api(catalogPath).then(function (catalog) {
          var runQuiz = forceRunner || sessionStorage.getItem(quizEntryModeKey) === "runner";
          var lessonQuizContext = readLessonQuizContext();
          if (lessonQuizContext && !runQuiz) {
            sessionStorage.removeItem(lessonQuizContextKey);
            lessonQuizContext = null;
          }
          var requested = selectedId || sessionStorage.getItem("kite.quizId") || "python-basics";
          var selected = catalog.find(function (item) { return item.id === requested; });
          if (!selected && lessonQuizContext) {
            throw new Error("This lesson assessment is no longer available. Return to the lesson and choose its current quiz.");
          }
          if (!selected) selected = catalog.find(function (item) { return item.id === "python-basics"; }) ||
            catalog.find(function (item) { return !item.locked; });
          if (!selected) throw new Error("No quizzes are currently available.");
          if (lessonQuizContext &&
              (!Array.isArray(selected.lesson_ids) ||
               selected.lesson_ids.indexOf(lessonQuizContext.lessonId) < 0)) {
            throw new Error("This quiz is not mapped to the lesson you came from.");
          }
          doc.documentElement.kiteQuizCatalog = catalog;
          if (!runQuiz) {
            hydrateQuizDashboard(doc, catalog);
            return;
          }
          if (selected.locked) throw new Error("This quiz is part of Kite Premium.");
          var sessionDraftMatches = !resetDraft &&
            sessionStorage.getItem(pendingQuizDraftIdKey) === selected.id;
          var sessionDraftAnswers = sessionDraftMatches ? sessionStorage.getItem(pendingQuizAnswersKey) : null;
          var sessionDraftIndex = sessionDraftMatches ? sessionStorage.getItem(pendingQuizIndexKey) : null;
          if (!lessonQuizContext) {
            addContentPicker(doc, "quiz", catalog, selected.id, function (nextId) {
              sessionStorage.setItem("kite.quizId", nextId);
              sessionStorage.removeItem(lessonQuizContextKey);
              sessionStorage.setItem(pendingQuizDraftIdKey, nextId);
              sessionStorage.removeItem(pendingQuizSubmissionIdKey);
              sessionStorage.removeItem(pendingQuizAnswersKey);
              sessionStorage.removeItem(pendingQuizIndexKey);
              sessionStorage.removeItem(completedQuizResultKey);
              hydrateQuiz(doc, nextId, true);
            });
          } else {
            var picker = doc.getElementById("kite-quiz-select");
            if (picker && picker.closest(".kite-content-picker")) {
              picker.closest(".kite-content-picker").style.display = "none";
            }
          }
          if (resetDraft) {
            removeQuizDraft(selected.id);
            sessionStorage.removeItem(pendingQuizAnswersKey);
            sessionStorage.removeItem(pendingQuizIndexKey);
            sessionStorage.removeItem(completedQuizResultKey);
          }
          sessionStorage.setItem("kite.quizId", selected.id);
          sessionStorage.setItem(quizEntryModeKey, "runner");
          sessionStorage.setItem(pendingQuizDraftIdKey, selected.id);
          setText(doc, "#ttl", selected.title);
          var quizPath = "/api/quizzes/" + encodeURIComponent(selected.id);
          if (lessonQuizContext) {
            quizPath += "?lesson_id=" + encodeURIComponent(lessonQuizContext.lessonId);
          }
          return Promise.all([api(quizPath), api("/api/modules")]).then(function (pair) {
            var quiz = pair[0];
            var modules = pair[1];
            doc.documentElement.kiteModules = modules;
            var saved = [];
            for (var answerIndex = 0; answerIndex < quiz.questions.length; answerIndex++) {
              saved.push(null);
            }
            var drafts = readQuizDrafts();
            var storedDraft = drafts[selected.id];
            var storedAnswers = storedDraft && storedDraft.answers;
            if (storedDraft && storedDraft.submission_id &&
                sessionStorage.getItem(pendingQuizSubmissionIdKey) !== storedDraft.submission_id) {
              sessionStorage.setItem(pendingQuizSubmissionIdKey, storedDraft.submission_id);
            }
            if (!Array.isArray(storedAnswers) && sessionDraftAnswers) {
              try {
                storedAnswers = JSON.parse(sessionDraftAnswers);
              } catch (error) {
                console.error("Could not restore saved quiz answers.", error);
              }
            }
            if (Array.isArray(storedAnswers) && storedAnswers.length === quiz.questions.length &&
                storedAnswers.every(function (answer, index) {
                  return answer === null || (Number.isInteger(answer) &&
                    answer >= 0 && answer < quiz.questions[index].options.length);
                })) saved = storedAnswers;
            else if (storedAnswers) {
              console.warn("An unfinished quiz draft no longer matches the current assessment.");
              removeQuizDraft(selected.id);
            }
            var savedIndex = Number(storedDraft ? storedDraft.index : sessionDraftIndex);
            if (!Number.isInteger(savedIndex) || savedIndex < 0 || savedIndex >= quiz.questions.length) savedIndex = 0;
            var state = {
              id: quiz.id, title: quiz.title, questions: quiz.questions, answers: saved,
              index: savedIndex, quiz: quiz
            };
            doc.documentElement.kiteQuizState = state;
            renderQuizQuestionOrResult(doc, state);
          });
        }).catch(function (error) {
          var picker = doc.getElementById("kite-quiz-select");
          if (picker && picker.closest(".kite-content-picker")) picker.closest(".kite-content-picker").remove();
          var footer = doc.getElementById("ft");
          if (footer) footer.textContent = "";
          showContentUnavailable(doc, doc.getElementById("sc"), "quiz", function () {
            hydrateQuiz(doc, selectedId, forceRunner, resetDraft);
          }, error);
          if (error.message.indexOf("Kite Premium") >= 0) navigate("preferences");
        });
      }
      function ensureChallengeStyles(doc) {
        if (doc.getElementById("kite-challenge-styles")) return;
        var style = doc.createElement("style");
        style.id = "kite-challenge-styles";
        style.textContent =
          "#q.card{position:relative;overflow:hidden;color:#f2f6ff;background:radial-gradient(ellipse at 100% 0,rgba(91,143,255,.18),transparent 46%),linear-gradient(145deg,#172b53,#0c1733);border-color:#3a5485;border-radius:22px;box-shadow:0 16px 36px rgba(2,8,24,.25)}" +
          "#q .challenge-topic{display:inline-flex;max-width:100%;padding:5px 9px;border:1px solid rgba(146,183,255,.25);border-radius:999px;background:rgba(105,151,238,.12);color:#c6d9ff;font-size:11px;font-weight:700;line-height:1.35}" +
          "#q .challenge-task{max-width:74ch;margin:13px 0 0;color:#f2f6ff;font-size:clamp(17px,2.1vw,21px);font-weight:700;letter-spacing:-.25px;line-height:1.48}" +
          "#q .challenge-plan{margin-top:13px;padding-top:11px;border-top:1px solid rgba(184,204,242,.2)}" +
          "#q .challenge-plan h2{margin:0 0 7px;color:#dbe7ff;font-size:11px;font-weight:800;letter-spacing:.08em;text-transform:uppercase}" +
          "#q .challenge-plan ol{display:grid;gap:5px;max-width:88ch;margin:0;padding-left:20px;color:#c2d0eb;font-size:12px;line-height:1.5}" +
          "#q .challenge-plan li{padding-left:2px}" +
          ".kite-challenge-layout{display:grid;grid-template-columns:minmax(0,1.15fr) minmax(280px,.85fr);align-items:start;gap:16px;margin-top:16px}" +
          ".kite-challenge-editor-panel,.kite-challenge-sidebar{display:grid;align-content:start;gap:12px;min-width:0}" +
          ".kite-challenge-editor-panel{padding:16px;border:1px solid #283d67;border-radius:20px;background:linear-gradient(150deg,#101f3e,#0b1730);box-shadow:0 12px 30px rgba(2,8,24,.18)}" +
          ".kite-challenge-editor-label{display:flex;align-items:center;justify-content:space-between;gap:10px;width:100%;min-width:0;margin:0;padding:0;color:#dce7ff;font-size:13px;font-weight:750;letter-spacing:.02em}" +
          ".kite-challenge-shortcut{flex:none;color:#93a7cc;font-size:11px;font-weight:550;letter-spacing:0;white-space:nowrap}" +
          "#ed.ed{display:block;width:100%;min-width:0;min-height:clamp(300px,52vh,620px);margin:0;padding:16px;border:1px solid #354a75;border-radius:16px;background:#081329;color:#f3f7ff;line-height:1.65;resize:vertical;box-shadow:inset 0 1px 0 rgba(255,255,255,.035),0 10px 26px rgba(2,8,24,.12)}" +
          "#ed.ed:focus-visible{outline:3px solid #8db7ff;outline-offset:2px}" +
          "#ed.ed::selection{background:rgba(93,145,255,.48);color:#fff}" +
          ".kite-challenge-actions{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:10px;margin:0;padding:0}" +
          ".kite-challenge-actions .run{width:100%;min-width:0;min-height:54px;margin:0;background:linear-gradient(115deg,#2e7bf6,#1c5ed3);box-shadow:0 10px 23px rgba(29,107,240,.32)}" +
          ".kite-challenge-reset{min-height:54px;padding:0 16px;border:1px solid #44609a;border-radius:14px;background:#132346;color:#eaf0ff;font:700 14px system-ui,sans-serif;cursor:pointer;white-space:nowrap}" +
          ".kite-challenge-reset:hover{background:#1b305f;border-color:#6888c8}" +
          ".kite-challenge-toolbar{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px;margin:0 0 12px;padding:10px 14px;border:1px solid #293e67;border-radius:16px;background:#0e1b36}" +
          ".kite-challenge-meta{display:flex;flex-wrap:wrap;align-items:center;gap:8px;min-width:0;color:#dbe7ff;font-size:13px;font-weight:650}" +
          ".kite-challenge-status-pill{display:inline-flex;align-items:center;gap:5px;padding:4px 10px;border-radius:999px;border:1px solid #3c5488;background:#16254a;color:#dce7ff;font-size:11.5px;font-weight:750}" +
          ".kite-challenge-status-pill.is-solved{border-color:rgba(97,223,163,.55);background:rgba(60,196,122,.16);color:#8af0bc}" +
          ".kite-challenge-nav{display:flex;flex-wrap:wrap;align-items:center;gap:8px}" +
          ".kite-challenge-nav-btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;min-height:44px;padding:0 13px;border:1px solid #3c5488;border-radius:11px;background:#16254a;color:#eef4ff;font:700 13px system-ui,sans-serif;cursor:pointer}" +
          ".kite-challenge-nav-btn:hover:not(:disabled){background:#1f3566;border-color:#6f92d6}" +
          ".kite-challenge-nav-btn:disabled{opacity:.45;cursor:not-allowed}" +
          ".kite-challenge-nav-btn.primary{border-color:#2e7bf6;background:#1e56bd;color:#fff}" +
          ".kite-challenge-result-summary{padding:10px 13px;border-radius:12px;border:1px solid #38527f;background:#132346;color:#eaf0ff;font-size:13px;font-weight:750}" +
          ".kite-challenge-result-summary.is-pass{border-color:rgba(97,223,163,.55);background:rgba(60,196,122,.14);color:#9bf3c5}" +
          ".kite-challenge-result-summary.is-fail{border-color:rgba(255,157,165,.5);background:rgba(255,141,141,.12);color:#ffd1d6}" +
          ".kite-cb-ov{position:fixed;inset:0;z-index:35;display:flex;align-items:flex-end;justify-content:center;background:rgba(3,8,24,.76);opacity:0;visibility:hidden;transition:opacity .2s,visibility .2s}" +
          ".kite-cb-ov.on{opacity:1;visibility:visible}" +
          ".kite-cb-sheet{position:relative;display:flex;flex-direction:column;width:min(760px,100%);max-height:88vh;border:1px solid #2e4578;border-radius:24px 24px 0 0;background:#0d1733;color:#eef4ff;overflow:hidden;box-shadow:0 -18px 60px rgba(0,0,0,.5)}" +
          "@media(min-width:740px){.kite-cb-ov{align-items:center;padding:20px}.kite-cb-sheet{border-radius:24px;max-height:84vh}}" +
          ".kite-cb-head{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:18px 20px 12px;border-bottom:1px solid #1f2d52}" +
          ".kite-cb-head h2{margin:0;font-size:20px;font-weight:800}.kite-cb-head p{margin:3px 0 0;color:#9cafd3;font-size:13px}" +
          ".kite-cb-close{display:grid;place-items:center;width:44px;height:44px;flex:none;border:1px solid #3c5488;border-radius:12px;background:#16254a;color:#eef4ff;cursor:pointer}" +
          ".kite-cb-controls{display:grid;gap:10px;padding:12px 20px;border-bottom:1px solid #1f2d52;background:#0a132a}" +
          ".kite-cb-row{display:flex;flex-wrap:wrap;gap:8px;align-items:center}" +
          ".kite-cb-input,.kite-cb-select{flex:1;min-width:0;max-width:100%;min-height:44px;padding:0 12px;border:1px solid #354a75;border-radius:11px;background:#081226;color:#eef4ff;font:500 14px system-ui,sans-serif}" +
          "@media(max-width:520px){.kite-cb-row{flex-direction:column;align-items:stretch}.kite-cb-input,.kite-cb-select{flex:none;width:100%}}" +
          ".kite-cb-input::placeholder{color:#8fa0c7}" +
          ".kite-cb-chips{display:flex;flex-wrap:wrap;gap:6px}" +
          ".kite-cb-chip{min-height:44px;padding:0 13px;border:1px solid #354a75;border-radius:99px;background:#112042;color:#dbe7ff;font:650 12.5px system-ui,sans-serif;cursor:pointer}" +
          ".kite-cb-chip[aria-pressed=true]{border-color:#78adff;background:#1e56bd;color:#fff}" +
          ".kite-cb-list{flex:1;overflow-y:auto;padding:14px 20px 22px;display:grid;gap:9px;align-content:start}" +
          ".kite-cb-item{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:10px;align-items:center;width:100%;padding:13px 15px;border:1px solid #263b66;border-radius:15px;background:#112042;color:#eef4ff;text-align:left;cursor:pointer}" +
          ".kite-cb-item:hover:not(:disabled){border-color:#6f92d6;background:#172b57}" +
          ".kite-cb-item.is-current{border-color:#78adff;box-shadow:0 0 0 2px rgba(120,173,255,.25)}" +
          ".kite-cb-item.is-locked{opacity:.72;cursor:not-allowed}" +
          ".kite-cb-item strong{display:block;font-size:14.5px;line-height:1.35;overflow-wrap:anywhere}" +
          ".kite-cb-item small{display:block;margin-top:3px;color:#9cafd3;font-size:12px;overflow-wrap:anywhere}" +
          ".kite-cb-badges{display:flex;flex-direction:column;align-items:flex-end;gap:5px;flex:none}" +
          ".kite-cb-xp{color:#ffd477;font-size:12px;font-weight:800;white-space:nowrap}" +
          ".kite-cb-bar{height:6px;border-radius:99px;background:#1c2d52;overflow:hidden;margin-top:8px}.kite-cb-bar i{display:block;height:100%;background:#61dfa3;border-radius:99px;transition:width .35s ease}" +
          "@media(max-width:460px){.kite-challenge-actions{grid-template-columns:minmax(0,1fr)}.kite-challenge-reset{min-height:48px}}" +
          ".kite-challenge-output,.kite-challenge-hints{min-width:0;padding:17px;border:1px solid #293e67;border-radius:20px;background:linear-gradient(150deg,#122344,#0d1932);box-shadow:0 12px 30px rgba(2,8,24,.16)}" +
          ".kite-challenge-section-heading{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;margin:0 0 12px}" +
          ".kite-challenge-section-heading h2{margin:0;color:#f3f7ff;font-size:16px;font-weight:800;letter-spacing:-.2px}" +
          ".kite-challenge-section-heading p{margin:4px 0 0;color:#9cafd3;font-size:12px;line-height:1.45}" +
          "#tc{display:inline-flex;align-items:center;min-height:34px;max-width:100%;padding:6px 10px;border:1px solid #38527f;border-radius:11px;background:#0a1730;color:#d5e2fa;font-size:12px;font-weight:750;overflow-wrap:anywhere}" +
          "#tc b{margin-left:5px;color:#fff}" +
          "#res{display:grid;gap:8px;max-height:380px;overflow:auto;list-style:none;margin:0;padding:0}" +
          "#res li{min-width:0;border:1px solid #30466e;border-radius:13px;padding:11px 13px;background:#0a1730;color:#e7efff;font-size:13px;line-height:1.5;overflow-wrap:anywhere}" +
          "#res li.p{border-color:rgba(60,196,122,.5);color:#b9f3d2}" +
          "#res li.f{border-color:rgba(255,141,141,.45);color:#ffd0d0}" +
          "#res .kite-challenge-result-title{display:block;font-weight:800}" +
          "#res .kite-challenge-result-output{display:block;max-width:100%;margin:8px 0 0;padding:10px 11px;border:1px solid #273b5c;border-radius:10px;background:#061021;color:#d9e6fb;font:400 12px/1.55 ui-monospace,SFMono-Regular,Menlo,monospace;white-space:pre-wrap;overflow-wrap:anywhere}" +
          "#res .kite-challenge-result-output.error{border-color:rgba(255,141,141,.35);color:#ffc5c5}" +
          ".kite-challenge-empty{margin:0;padding:14px;border:1px dashed #3a5078;border-radius:13px;color:#aabbd8;background:rgba(7,17,38,.55);font-size:13px;line-height:1.5}" +
          ".kite-challenge-hints .kite-challenge-section-heading{margin-bottom:10px}" +
          ".kite-challenge-hint-toggle{display:flex;align-items:center;justify-content:flex-start;gap:10px;width:100%;min-height:54px;padding:11px 14px;border:1px solid #536a97;border-radius:14px;background:linear-gradient(145deg,#26395f,#162747);color:#fff;font-size:14px;font-weight:800;text-align:left;box-shadow:0 7px 18px rgba(2,8,24,.22)}" +
          ".kite-challenge-hint-toggle>svg:first-child{flex:none}" +
          ".kite-challenge-hint-toggle .chev{margin-left:auto}" +
          ".kite-challenge-hint-toggle[aria-expanded=true]{border-color:#e4b84d;background:linear-gradient(145deg,#343851,#1c2947);color:#ffe29a}" +
          ".kite-challenge-hint-toggle:focus-visible,.kite-challenge-actions .run:focus-visible{outline:3px solid #8db7ff;outline-offset:3px}" +
          "#hb{margin-top:10px}" +
          "#hb[hidden]{display:none!important}" +
          ".hb{display:grid;gap:8px;margin:0;padding:0;list-style:none}" +
          ".hb li{min-width:0;margin:0;padding:12px 13px;border:1px dashed #556b92;border-radius:13px;background:#0a1730;color:#e4edff;font-size:13px;line-height:1.55;overflow-wrap:anywhere}" +
          ".hb pre{margin:0;color:#ffd477;font:400 13px/1.6 ui-monospace,SFMono-Regular,Menlo,monospace;white-space:pre-wrap;overflow-wrap:anywhere}" +
          ".more{min-height:40px;margin-top:8px;padding:7px 2px;border:0;background:none;color:#9cc4ff;font-weight:750}" +
          "@media(max-width:999px){.kite-challenge-layout{grid-template-columns:minmax(0,1fr)}.kite-challenge-editor-panel{order:0}.kite-challenge-sidebar{order:1;grid-template-columns:repeat(2,minmax(0,1fr));align-items:start}}" +
          "@media(max-width:620px){.kite-challenge-layout{gap:12px;margin-top:12px}.kite-challenge-editor-panel,.kite-challenge-output,.kite-challenge-hints{padding:13px;border-radius:16px}.kite-challenge-sidebar{grid-template-columns:minmax(0,1fr)}#ed.ed{min-height:300px}.kite-challenge-shortcut{font-size:10px}}" +
          "@media(max-width:359px){.kite-challenge-shortcut{white-space:normal;text-align:right}}";
        doc.head.appendChild(style);
      }
      function prepareChallengeActions(doc) {
        var main = doc.getElementById("sc");
        var editor = doc.getElementById("ed");
        var run = doc.getElementById("run");
        var hint = doc.getElementById("hint");
        var hintPanel = doc.getElementById("hb");
        var caseCount = doc.getElementById("tc");
        var cases = caseCount && caseCount.closest(".tc");
        var results = doc.getElementById("res");
        var label = main && main.querySelector('label[for="ed"]');
        if (!main || !editor || !run || !hint || !hintPanel || !cases || !results || !label) return;
        // Embedded demo actions otherwise run before the app's delegated handler.
        run.onclick = null;
        var legacyNext = doc.getElementById("nx");
        var legacyBack = doc.getElementById("back");
        if (legacyNext) legacyNext.onclick = null;
        if (legacyBack) legacyBack.onclick = null;
        var layout = doc.getElementById("kite-challenge-layout");
        var editorPanel = doc.getElementById("kite-challenge-editor-panel");
        var sidebar = doc.getElementById("kite-challenge-sidebar");
        var outputPanel = doc.getElementById("kite-challenge-output");
        var hintsPanel = doc.getElementById("kite-challenge-hints");
        var actions = doc.getElementById("kite-challenge-actions");
        var emptyState = doc.getElementById("kite-challenge-empty");
        if (!layout) {
          layout = doc.createElement("div");
          layout.id = "kite-challenge-layout";
          layout.className = "kite-challenge-layout";
        }
        if (!editorPanel) {
          editorPanel = doc.createElement("section");
          editorPanel.id = "kite-challenge-editor-panel";
          editorPanel.className = "kite-challenge-editor-panel";
          editorPanel.setAttribute("aria-label", "Python code editor");
        }
        if (!sidebar) {
          sidebar = doc.createElement("aside");
          sidebar.id = "kite-challenge-sidebar";
          sidebar.className = "kite-challenge-sidebar";
          sidebar.setAttribute("aria-label", "Challenge feedback and hints");
        }
        if (!outputPanel) {
          outputPanel = doc.createElement("section");
          outputPanel.id = "kite-challenge-output";
          outputPanel.className = "kite-challenge-output";
          outputPanel.setAttribute("aria-labelledby", "kite-challenge-output-title");
          var outputHeading = doc.createElement("div");
          outputHeading.className = "kite-challenge-section-heading";
          var outputCopy = doc.createElement("div");
          var outputTitle = doc.createElement("h2");
          outputTitle.id = "kite-challenge-output-title";
          outputTitle.textContent = "Run results";
          var outputCaption = doc.createElement("p");
          outputCaption.textContent = "See what passed and what needs another look.";
          outputCopy.append(outputTitle, outputCaption);
          outputHeading.appendChild(outputCopy);
          outputPanel.appendChild(outputHeading);
        }
        if (!hintsPanel) {
          hintsPanel = doc.createElement("section");
          hintsPanel.id = "kite-challenge-hints";
          hintsPanel.className = "kite-challenge-hints";
          hintsPanel.setAttribute("aria-labelledby", "kite-challenge-hints-title");
          var hintHeading = doc.createElement("div");
          hintHeading.className = "kite-challenge-section-heading";
          var hintCopy = doc.createElement("div");
          var hintTitle = doc.createElement("h2");
          hintTitle.id = "kite-challenge-hints-title";
          hintTitle.textContent = "Need a nudge?";
          var hintCaption = doc.createElement("p");
          hintCaption.textContent = "Reveal guidance one step at a time.";
          hintCopy.append(hintTitle, hintCaption);
          hintHeading.appendChild(hintCopy);
          hintsPanel.appendChild(hintHeading);
        }
        if (!actions) {
          actions = doc.createElement("div");
          actions.id = "kite-challenge-actions";
          actions.className = "kite-challenge-actions";
          actions.setAttribute("role", "group");
          actions.setAttribute("aria-label", "Challenge actions");
        }
        if (!emptyState) {
          emptyState = doc.createElement("p");
          emptyState.id = "kite-challenge-empty";
          emptyState.className = "kite-challenge-empty";
          emptyState.setAttribute("role", "status");
          emptyState.textContent = "Run your solution to see each test result here.";
        }
        label.removeAttribute("style");
        label.className = "kite-challenge-editor-label";
        label.textContent = "Your solution";
        label.setAttribute("id", "kite-challenge-editor-label");
        label.setAttribute("for", "ed");
        var shortcut = doc.createElement("span");
        shortcut.className = "kite-challenge-shortcut";
        shortcut.textContent = "Ctrl / ⌘ + Enter to run";
        label.appendChild(shortcut);
        hint.classList.add("kite-challenge-hint-toggle");
        hint.setAttribute("aria-label", "Show or hide challenge hints");
        hintPanel.setAttribute("aria-live", "polite");
        results.setAttribute("aria-label", "Challenge test output");
        results.setAttribute("aria-live", "polite");
        actions.appendChild(run);
        var resetCodeBtn = doc.getElementById("kite-challenge-reset");
        if (!resetCodeBtn) {
          resetCodeBtn = doc.createElement("button");
          resetCodeBtn.type = "button";
          resetCodeBtn.id = "kite-challenge-reset";
          resetCodeBtn.className = "kite-challenge-reset";
          resetCodeBtn.textContent = "Reset code";
          resetCodeBtn.setAttribute("aria-label", "Reset editor to starter code");
          actions.appendChild(resetCodeBtn);
        }
        if (!editor.dataset.kiteIndentBound) {
          editor.dataset.kiteIndentBound = "true";
          editor.addEventListener("keydown", function (event) {
            if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
              event.preventDefault();
              var runBtn = doc.getElementById("run");
              if (runBtn) runBtn.click();
              return;
            }
            if (event.key === "Tab") {
              event.preventDefault();
              var v = editor.value, s = editor.selectionStart, en = editor.selectionEnd;
              if (event.shiftKey) {
                var ls = v.lastIndexOf("\n", s - 1) + 1;
                var linePrefix = v.slice(ls, ls + 4);
                var remove = linePrefix.match(/^ {1,4}/);
                if (remove) {
                  editor.value = v.slice(0, ls) + v.slice(ls + remove[0].length);
                  editor.selectionStart = Math.max(ls, s - remove[0].length);
                  editor.selectionEnd = Math.max(ls, en - remove[0].length);
                }
              } else {
                editor.value = v.slice(0, s) + "    " + v.slice(en);
                editor.selectionStart = editor.selectionEnd = s + 4;
              }
            }
          });
        }
        editorPanel.append(label, editor, actions);
        outputPanel.append(cases, emptyState, results);
        hintsPanel.append(hint, hintPanel);
        sidebar.append(outputPanel, hintsPanel);
        layout.append(editorPanel, sidebar);
        main.appendChild(layout);
        return emptyState;
      }
      function renderChallengeBrief(doc, challenge) {
        var panel = doc.getElementById("q");
        if (!panel) return;
        var planMarker = " Plan before coding:";
        var markerIndex = challenge.description.indexOf(planMarker);
        var task = markerIndex >= 0
          ? challenge.description.slice(0, markerIndex).trim()
          : challenge.description;
        panel.textContent = "";
        panel.setAttribute("role", "region");
        panel.setAttribute("aria-label", "Challenge instructions");
        var topic = doc.createElement("span");
        topic.className = "challenge-topic";
        topic.textContent = challenge.module_title || "Python challenge";
        var description = doc.createElement("p");
        description.className = "challenge-task";
        description.textContent = task;
        panel.append(topic, description);
        if (markerIndex >= 0) {
          var plan = doc.createElement("div");
          plan.className = "challenge-plan";
          var heading = doc.createElement("h2");
          heading.textContent = "A simple plan";
          var steps = doc.createElement("ol");
          [
            "Identify the inputs and expected output; trace the example by hand.",
            "Test the example and, when inputs vary, a boundary case. Compute from the provided data instead of hard-coding.",
            "After it passes, explain which Python rule made your solution work."
          ].forEach(function (step) {
            var item = doc.createElement("li");
            item.textContent = step;
            steps.appendChild(item);
          });
          plan.append(heading, steps);
          panel.appendChild(plan);
        }
      }
      function setupChallengeHints(doc, challenge) {
        var button = doc.getElementById("hint");
        var panel = doc.getElementById("hb");
        var list = doc.getElementById("hl");
        var more = doc.getElementById("more");
        if (!button || !panel || !list || !more) return;
        var hints = Array.isArray(challenge.hints) && challenge.hints.length
          ? challenge.hints : (challenge.hint ? [challenge.hint] : []);
        var shown = 0;
        list.textContent = "";
        panel.hidden = true;
        button.setAttribute("aria-expanded", "false");
        more.hidden = true;
        function revealNextHint() {
          if (shown >= hints.length) return;
          shown += 1;
          var item = doc.createElement("li");
          var title = doc.createElement("strong");
          title.textContent = "Hint " + shown;
          var content = doc.createElement("p");
          content.textContent = hints[shown - 1];
          item.append(title, content);
          list.appendChild(item);
          var remaining = hints.length - shown;
          more.hidden = remaining === 0;
          more.textContent = remaining === 1 ? "Show the final hint" : "Show next hint · " + remaining + " left";
        }
        button.onclick = function () {
          var expanded = button.getAttribute("aria-expanded") !== "true";
          button.setAttribute("aria-expanded", String(expanded));
          panel.hidden = !expanded;
          if (expanded && !shown) revealNextHint();
        };
        more.onclick = revealNextHint;
      }
      var guestSolvedChallengesKey = "kite.guestSolvedChallenges";
      function readGuestSolvedChallenges() {
        try {
          var saved = JSON.parse(window.localStorage.getItem(guestSolvedChallengesKey) || "[]");
          return Array.isArray(saved) ? saved.filter(function (id) { return typeof id === "string"; }) : [];
        } catch (e) { return []; }
      }
      function markGuestChallengeSolved(id) {
        if (!id) return;
        var list = readGuestSolvedChallenges();
        if (list.indexOf(id) < 0) {
          list.push(id);
          try { window.localStorage.setItem(guestSolvedChallengesKey, JSON.stringify(list)); }
          catch (e) { console.error("Could not save guest challenge progress.", e); }
        }
      }
      function isChallengeSolved(item) {
        if (!item) return false;
        return Boolean(item.solved) || readGuestSolvedChallenges().indexOf(item.id) >= 0;
      }
      function openChallengeBrowser(doc, catalog, currentId, onSelect, trigger) {
        var ov = doc.getElementById("kite-cb-ov");
        if (!ov) {
          ov = doc.createElement("div");
          ov.id = "kite-cb-ov";
          ov.className = "kite-cb-ov";
          ov.setAttribute("role", "dialog");
          ov.setAttribute("aria-modal", "true");
          ov.setAttribute("aria-labelledby", "kite-cb-title");
          ov.setAttribute("aria-hidden", "true");
          doc.body.appendChild(ov);
        }
        var total = catalog.length;
        var solvedTotal = catalog.filter(isChallengeSolved).length;
        var pct = total ? Math.round(solvedTotal / total * 100) : 0;
        var modules = [];
        var seenMod = new Set();
        catalog.forEach(function (c) {
          if (c.module_id && !seenMod.has(c.module_id)) {
            seenMod.add(c.module_id);
            modules.push({ id: c.module_id, title: c.module_title || c.module_id });
          }
        });
        ov.textContent = "";
        var sheet = doc.createElement("div");
        sheet.className = "kite-cb-sheet";
        var head = doc.createElement("div");
        head.className = "kite-cb-head";
        var headCopy = doc.createElement("div");
        var title = doc.createElement("h2");
        title.id = "kite-cb-title";
        title.textContent = "Browse Challenges";
        var sub = doc.createElement("p");
        sub.textContent = solvedTotal + " of " + total + " solved (" + pct + "%)";
        var bar = doc.createElement("div");
        bar.className = "kite-cb-bar";
        bar.setAttribute("role", "progressbar");
        bar.setAttribute("aria-label", "Challenges solved");
        bar.setAttribute("aria-valuemin", "0");
        bar.setAttribute("aria-valuemax", String(total));
        bar.setAttribute("aria-valuenow", String(solvedTotal));
        var barFill = doc.createElement("i");
        barFill.style.width = pct + "%";
        bar.appendChild(barFill);
        headCopy.append(title, sub, bar);
        var closeBtn = doc.createElement("button");
        closeBtn.type = "button";
        closeBtn.className = "kite-cb-close";
        closeBtn.setAttribute("aria-label", "Close challenge browser");
        closeBtn.innerHTML = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M18 6L6 18M6 6l12 12"/></svg>';
        head.append(headCopy, closeBtn);

        var controls = doc.createElement("div");
        controls.className = "kite-cb-controls";
        var row = doc.createElement("div");
        row.className = "kite-cb-row";
        var search = doc.createElement("input");
        search.type = "search";
        search.className = "kite-cb-input";
        search.placeholder = "Search challenges or topics...";
        search.setAttribute("aria-label", "Search challenges");
        var modSelect = doc.createElement("select");
        modSelect.className = "kite-cb-select";
        modSelect.setAttribute("aria-label", "Filter by module");
        var allOpt = doc.createElement("option");
        allOpt.value = "";
        allOpt.textContent = "All modules";
        modSelect.appendChild(allOpt);
        modules.forEach(function (m) {
          var opt = doc.createElement("option");
          opt.value = m.id;
          opt.textContent = m.title;
          modSelect.appendChild(opt);
        });
        row.append(search, modSelect);
        var chips = doc.createElement("div");
        chips.className = "kite-cb-chips";
        chips.setAttribute("role", "group");
        chips.setAttribute("aria-label", "Filter by status");
        var statusFilter = "all";
        var statusOptions = [["all", "All"], ["unsolved", "Unsolved"], ["solved", "Solved"]];
        if (paymentsEnabled()) statusOptions.push(["locked", "Premium"]);
        statusOptions.forEach(function (pair) {
          var chip = doc.createElement("button");
          chip.type = "button";
          chip.className = "kite-cb-chip";
          chip.dataset.filter = pair[0];
          chip.setAttribute("aria-pressed", String(pair[0] === "all"));
          chip.textContent = pair[1];
          chips.appendChild(chip);
        });
        controls.append(row, chips);

        var list = doc.createElement("div");
        list.className = "kite-cb-list";
        sheet.append(head, controls, list);
        ov.appendChild(sheet);

        function closeBrowser() {
          ov.classList.remove("on");
          ov.setAttribute("aria-hidden", "true");
          var scBtn = parent.document.getElementById("kite-playground-shortcut");
          if (scBtn && scBtn.dataset.prevHidden !== "1") scBtn.hidden = false;
          if (trigger && trigger.isConnected) trigger.focus();
        }
        function renderList() {
          var q = search.value.trim().toLocaleLowerCase();
          var mod = modSelect.value;
          var filtered = catalog.filter(function (c) {
            if (mod && c.module_id !== mod) return false;
            var solved = isChallengeSolved(c);
            if (statusFilter === "solved" && !solved) return false;
            if (statusFilter === "unsolved" && (solved || c.locked)) return false;
            if (statusFilter === "locked" && !c.locked) return false;
            if (q) {
              var hay = [c.title, c.module_title, c.description].join(" ").toLocaleLowerCase();
              if (hay.indexOf(q) < 0) return false;
            }
            return true;
          });
          list.textContent = "";
          if (!filtered.length) {
            var empty = doc.createElement("p");
            empty.className = "kite-challenge-empty";
            empty.textContent = "No challenges match your filters. Try clearing the search or choosing All.";
            list.appendChild(empty);
            return;
          }
          filtered.forEach(function (c) {
            var solved = isChallengeSolved(c);
            var btn = doc.createElement("button");
            btn.type = "button";
            btn.className = "kite-cb-item" + (c.id === currentId ? " is-current" : "") + (c.locked ? " is-locked" : "");
            btn.disabled = Boolean(c.locked);
            var info = doc.createElement("span");
            var name = doc.createElement("strong");
            name.textContent = c.title;
            var meta = doc.createElement("small");
            meta.textContent = (c.module_title || "Python") + " · " + c.test_count + " " + (c.test_count === 1 ? "test" : "tests");
            info.append(name, meta);
            var badges = doc.createElement("span");
            badges.className = "kite-cb-badges";
            var st = doc.createElement("span");
            st.className = "kite-challenge-status-pill" + (solved ? " is-solved" : "");
            st.textContent = c.locked ? "Premium" : solved ? "✓ Solved" : "Available";
            var xp = doc.createElement("span");
            xp.className = "kite-cb-xp";
            xp.textContent = c.xp + " XP";
            badges.append(st, xp);
            btn.append(info, badges);
            btn.addEventListener("click", function () {
              if (c.locked) return;
              closeBrowser();
              onSelect(c.id);
            });
            list.appendChild(btn);
          });
        }
        chips.addEventListener("click", function (event) {
          var chip = event.target.closest("[data-filter]");
          if (!chip) return;
          statusFilter = chip.dataset.filter;
          Array.prototype.forEach.call(chips.children, function (el) {
            el.setAttribute("aria-pressed", String(el === chip));
          });
          renderList();
        });
        search.addEventListener("input", renderList);
        modSelect.addEventListener("change", renderList);
        closeBtn.addEventListener("click", closeBrowser);
        ov.onclick = function (event) { if (event.target === ov) closeBrowser(); };
        ov.onkeydown = function (event) {
          if (event.key === "Escape") { event.stopPropagation(); closeBrowser(); return; }
          if (event.key === "Tab") {
            var focusables = Array.prototype.slice.call(sheet.querySelectorAll("button,input,select,[tabindex]:not([tabindex='-1'])"))
              .filter(function (el) { return !el.disabled && el.offsetParent !== null; });
            if (!focusables.length) return;
            var idx = focusables.indexOf(doc.activeElement);
            if (event.shiftKey && idx <= 0) { event.preventDefault(); focusables[focusables.length - 1].focus(); }
            else if (!event.shiftKey && idx === focusables.length - 1) { event.preventDefault(); focusables[0].focus(); }
          }
        };
        renderList();
        ov.setAttribute("aria-hidden", "false");
        ov.classList.add("on");
        var scBtn = parent.document.getElementById("kite-playground-shortcut");
        if (scBtn) { scBtn.dataset.prevHidden = scBtn.hidden ? "1" : "0"; scBtn.hidden = true; }
        search.focus();
      }
      function updateChallengeToolbar(doc, catalog, selected, onSelect) {
        var main = doc.getElementById("sc");
        if (!main || !selected) return;
        var toolbar = doc.getElementById("kite-challenge-toolbar");
        if (!toolbar) {
          toolbar = doc.createElement("div");
          toolbar.id = "kite-challenge-toolbar";
          toolbar.className = "kite-challenge-toolbar";
        }
        var unlocked = catalog.filter(function (c) { return !c.locked; });
        var curIdx = unlocked.findIndex(function (c) { return c.id === selected.id; });
        var prev = curIdx > 0 ? unlocked[curIdx - 1] : null;
        var next = curIdx >= 0 && curIdx < unlocked.length - 1 ? unlocked[curIdx + 1] : null;
        var solvedTotal = catalog.filter(isChallengeSolved).length;
        var solvedNow = isChallengeSolved(selected);

        toolbar.textContent = "";
        var meta = doc.createElement("div");
        meta.className = "kite-challenge-meta";
        var statusPill = doc.createElement("span");
        statusPill.id = "kite-challenge-solved-pill";
        statusPill.className = "kite-challenge-status-pill" + (solvedNow ? " is-solved" : "");
        statusPill.textContent = solvedNow ? "✓ Solved" : "Unsolved";
        var pos = doc.createElement("span");
        pos.textContent = "Challenge " + (curIdx >= 0 ? curIdx + 1 : 1) + " of " + unlocked.length + " · " + solvedTotal + " solved";
        meta.append(statusPill, pos);

        var nav = doc.createElement("div");
        nav.className = "kite-challenge-nav";
        var browseBtn = doc.createElement("button");
        browseBtn.type = "button";
        browseBtn.className = "kite-challenge-nav-btn primary";
        browseBtn.id = "kite-challenge-browse";
        browseBtn.textContent = "Browse all (" + catalog.length + ")";
        browseBtn.addEventListener("click", function () {
          openChallengeBrowser(doc, catalog, selected.id, onSelect, browseBtn);
        });
        var prevBtn = doc.createElement("button");
        prevBtn.type = "button";
        prevBtn.className = "kite-challenge-nav-btn";
        prevBtn.textContent = "← Prev";
        prevBtn.disabled = !prev;
        prevBtn.setAttribute("aria-label", prev ? "Previous challenge: " + prev.title : "No previous challenge");
        if (prev) prevBtn.addEventListener("click", function () { onSelect(prev.id); });
        var nextBtn = doc.createElement("button");
        nextBtn.type = "button";
        nextBtn.className = "kite-challenge-nav-btn";
        nextBtn.textContent = "Next →";
        nextBtn.disabled = !next;
        nextBtn.setAttribute("aria-label", next ? "Next challenge: " + next.title : "Last available challenge");
        if (next) nextBtn.addEventListener("click", function () { onSelect(next.id); });
        nav.append(browseBtn, prevBtn, nextBtn);

        toolbar.append(meta, nav);
        var picker = doc.getElementById("kite-challenge-select");
        var pickerWrap = picker && picker.closest(".kite-content-picker");
        if (pickerWrap && pickerWrap.parentNode === main) {
          main.insertBefore(toolbar, pickerWrap.nextSibling);
        } else {
          main.insertBefore(toolbar, main.firstChild);
        }
      }
      function hydrateChallenge(doc, selectedId) {
        api("/api/challenges").then(function (catalog) {
          var requested = selectedId || sessionStorage.getItem("kite.challengeId") || "hello-world";
          var selected = catalog.find(function (item) { return item.id === requested && !item.locked; }) ||
            catalog.find(function (item) { return item.id === "hello-world"; }) ||
            catalog.find(function (item) { return !item.locked; });
          if (!selected) throw new Error("No coding challenges are currently available.");
          doc.documentElement.kiteChallengeCatalog = catalog;
          function selectChallenge(nextId) {
            sessionStorage.setItem("kite.challengeId", nextId);
            sessionStorage.removeItem(pendingChallengeCodeKey);
            hydrateChallenge(doc, nextId);
          }
          addContentPicker(doc, "challenge", catalog, selected.id, selectChallenge);
          sessionStorage.setItem("kite.challengeId", selected.id);
          doc.documentElement.kiteChallenge = selected;
          ensureChallengeStyles(doc);
          prepareChallengeActions(doc);
          updateChallengeToolbar(doc, catalog, selected, selectChallenge);
          setupChallengeHints(doc, selected);
          setText(doc, "header h1", selected.title);
          renderChallengeBrief(doc, selected);
          setText(doc, "#pts", selected.xp + " pts");
          setText(doc, "#tc", "0 / " + selected.test_count);
          var editor = doc.getElementById("ed");
          if (editor) {
            var savedCode = sessionStorage.getItem(pendingChallengeCodeKey);
            editor.value = savedCode !== null ? savedCode : selected.starter_code;
            if (savedCode !== null) sessionStorage.removeItem(pendingChallengeCodeKey);
          }
          var resetBtn = doc.getElementById("kite-challenge-reset");
          if (resetBtn && editor) {
            resetBtn.onclick = function () {
              if (editor.value !== selected.starter_code &&
                  !doc.defaultView.confirm("Reset your solution back to the starter code?")) {
                return;
              }
              editor.value = selected.starter_code;
              var resultsEl = doc.getElementById("res");
              if (resultsEl) resultsEl.textContent = "";
              var emptyEl = doc.getElementById("kite-challenge-empty");
              if (emptyEl) {
                emptyEl.hidden = false;
                emptyEl.textContent = "Starter code restored. Run your solution to check each test.";
              }
              setText(doc, "#tc", "0 / " + selected.test_count);
              editor.focus();
            };
          }
          var win = doc.getElementById("win");
          if (win) {
            win.classList.remove("on");
            win.setAttribute("aria-hidden", "true");
            var closeWin = function () {
              win.classList.remove("on");
              win.setAttribute("aria-hidden", "true");
              var runBtn = doc.getElementById("run");
              if (runBtn && runBtn.isConnected) runBtn.focus();
            };
            var winClose = doc.getElementById("win-close");
            var winReview = doc.getElementById("win-review");
            var winNext = doc.getElementById("nx");
            var winTrophies = doc.getElementById("win-trophies");
            if (winClose) winClose.onclick = closeWin;
            if (winReview) winReview.onclick = closeWin;
            if (winTrophies) winTrophies.onclick = function () { closeWin(); navigate("progress"); };
            win.onclick = function (event) { if (event.target === win) closeWin(); };
            var unlockedList = catalog.filter(function (c) { return !c.locked; });
            var curIdx = unlockedList.findIndex(function (c) { return c.id === selected.id; });
            var nextItem = curIdx >= 0 && curIdx < unlockedList.length - 1 ? unlockedList[curIdx + 1] : null;
            if (winNext) {
              winNext.textContent = nextItem ? "Next: " + nextItem.title : "Browse all challenges";
              winNext.onclick = function () {
                closeWin();
                if (nextItem) selectChallenge(nextItem.id);
                else openChallengeBrowser(doc, catalog, selected.id, selectChallenge, doc.getElementById("kite-challenge-browse"));
              };
            }
            win.onkeydown = function (event) {
              if (event.key === "Escape") { event.stopPropagation(); closeWin(); }
            };
          }
          var results = doc.getElementById("res");
          if (results) results.textContent = "";
          var emptyState = doc.getElementById("kite-challenge-empty");
          if (emptyState) {
            emptyState.hidden = false;
            emptyState.textContent = "Run your solution to see each test result here.";
          }
          var hintButton = doc.getElementById("hint");
          var hintPanel = doc.getElementById("hb");
          var hintList = doc.getElementById("hl");
          if (hintButton) hintButton.setAttribute("aria-expanded", "false");
          if (hintPanel) hintPanel.hidden = true;
          if (hintList) hintList.textContent = "";

        }).catch(function (error) {
          setText(doc, "header h1", "Challenge unavailable");
          var picker = doc.getElementById("kite-challenge-select");
          if (picker && picker.closest(".kite-content-picker")) picker.closest(".kite-content-picker").remove();
          showContentUnavailable(doc, doc.getElementById("sc"), "challenge catalog", function () {
            doc.defaultView.parent.location.reload();
          }, error);
          if (error.message.indexOf("Kite Premium") >= 0) navigate("preferences");
        });
      }
      function guestProgressSnapshot(doc, modules) {
        var local = readGuestProgress(doc);
        var lessons = modules.reduce(function (all, module) {
          return all.concat(module.lessons || []);
        }, []);
        var availableLessons = lessons.filter(function (lesson) { return !lesson.locked; });
        var availableIds = new Set(availableLessons.map(function (lesson) { return lesson.id; }));
        var completed = local.completed_lessons.filter(function (id) { return availableIds.has(id); });
        var started = local.started_lessons.filter(function (id) {
          return availableIds.has(id) && completed.indexOf(id) < 0;
        });
        var completedIds = new Set(completed);
        var availableModules = modules.filter(function (module) {
          return module.lessons && module.lessons.length &&
            module.lessons.every(function (lesson) { return !lesson.locked; });
        });
        var completedModules = availableModules.filter(function (module) {
          return module.lessons.every(function (lesson) { return completedIds.has(lesson.id); });
        }).length;
        var savedQuizAttempts = readGuestQuizAttempts();
        var availableQuizzes = modules.reduce(function (all, module) {
          return all.concat((module.quizzes || []).filter(function (quiz) { return !quiz.locked; }));
        }, []);
        var quizHistories = {};
        availableQuizzes.forEach(function (quiz) {
          quizHistories[quiz.id] = Array.isArray(savedQuizAttempts[quiz.id]) ? savedQuizAttempts[quiz.id] : [];
        });
        var quizCount = Object.keys(quizHistories).filter(function (id) {
          return quizHistories[id].length > 0;
        }).length;
        var quizAttemptCount = Object.keys(quizHistories).reduce(function (total, id) {
          return total + quizHistories[id].length;
        }, 0);
        var quizBestScores = Object.keys(quizHistories).map(function (id) {
          return quizHistories[id].reduce(function (best, attempt) {
            return best === null || attempt.percentage > best ? attempt.percentage : best;
          }, null);
        }).filter(function (score) { return Number.isFinite(score); });
        var quizRecommendations = availableQuizzes.filter(function (quiz) {
          return !quiz.lesson_only;
        }).map(function (quiz) {
          var attempts = quizHistories[quiz.id] || [];
          var best = attempts.reduce(function (score, attempt) {
            return score === null || attempt.percentage > score ? attempt.percentage : score;
          }, null);
          return { id: quiz.id, title: quiz.title, module_id: quiz.module_id,
            module_title: quiz.module_title, percentage: best };
        }).filter(function (quiz) {
          return quiz.percentage === null || quiz.percentage < 80;
        }).sort(function (left, right) {
          if (left.percentage === null && right.percentage !== null) return 1;
          if (right.percentage === null && left.percentage !== null) return -1;
          return (left.percentage || 0) - (right.percentage || 0);
        }).slice(0, 5);
        var achievements = [
          { id: "first-lesson", name: "First Lesson", description: "Complete a lesson.", earned: false },
          { id: "quiz-master", name: "Quiz Master", description: "Score at least 80% on a quiz.", earned: false },
          { id: "coding-star", name: "Coding Star", description: "Pass a coding challenge.", earned: false },
          { id: "python-pro", name: "Python Pro", description: "Complete every published lesson and challenge.", earned: false },
          { id: "12-day-streak", name: "12-Day Streak", description: "Maintain a 12-day learning streak.", earned: false },
          { id: "bug-hunter", name: "Bug Hunter", description: "Fix ten Playground errors.", earned: false },
          { id: "top-10", name: "Top 10", description: "Rank in the top ten for weekly XP.", earned: false },
          { id: "certified", name: "Certified", description: "Pass the comprehensive final assessment.", earned: false }
        ];
        var earned = [];
        var totalQuizzes = availableQuizzes.length;
        var totalChallenges = modules.reduce(function (total, module) {
          return total + (module.challenges || []).filter(function (challenge) {
            return !challenge.locked;
          }).length;
        }, 0);
        return {
          guest: true,
          xp: local.xp,
          completed_lessons: completed,
          started_lessons: started,
          total_lessons: availableLessons.length,
          completion_percent: availableLessons.length
            ? Math.round(completed.length / availableLessons.length * 100) : 0,
          completed_modules: completedModules,
          total_modules: availableModules.length,
          quiz_count: quizCount,
          total_quizzes: totalQuizzes,
          quiz_attempt_count: quizAttemptCount,
          average_quiz_score: quizBestScores.length
            ? Math.round(quizBestScores.reduce(function (sum, score) { return sum + score; }, 0) / quizBestScores.length)
            : null,
          quiz_recommendations: quizRecommendations,
          challenge_count: 0,
          total_challenges: totalChallenges,
          active_days_7: null,
          streak: null,
          best_streak: null,
          weekly_activity: null,
          achievements: earned,
          achievement_catalog: achievements,
          achievement_count: earned.length,
          total_achievements: achievements.length
        };
      }

      var achievementArtwork = [
        "/assets/achievements/first-lesson.svg",
        "/assets/achievements/quiz-master.svg",
        "/assets/achievements/coding-star.svg",
        "/assets/achievements/python-pro.svg",
        "/assets/achievements/12-day-streak.svg",
        "/assets/achievements/bug-hunter.svg",
        "/assets/achievements/top-10.svg",
        "/assets/achievements/certified.svg"
      ];
      var achievementPreviewColors = [
        ["#ffd75e", "#e8960c"],
        ["#ffa24d", "#e2641a"],
        ["#6aa8ff", "#1d55d6"],
        ["#e7684f", "#9c2a1a"],
        ["#ffb347", "#e2501a"],
        ["#9a8cff", "#5a3fd0"],
        ["#4cd0a0", "#168a63"],
        ["#5ab0ff", "#1a5fd0"]
      ];
      function isLocalPreviewEnabled(parameter) {
        var host = parent.location.hostname;
        return (host === "localhost" || host === "127.0.0.1") &&
          new URLSearchParams(parent.location.search).get(parameter) === "all";
      }
      function isAchievementPreview() {
        return isLocalPreviewEnabled("achievementPreview");
      }
      function isPremiumLessonPreview() {
        return isLocalPreviewEnabled("premiumPreview");
      }
      function addAchievementArtwork(doc, badgeSvg, index) {
        var imagePath = achievementArtwork[index];
        if (!badgeSvg || !imagePath || badgeSvg.querySelector("image[data-kite-art]")) return;
        var backing = doc.createElementNS("http://www.w3.org/2000/svg", "circle");
        backing.setAttribute("data-kite-art-background", "true");
        backing.setAttribute("cx", "32");
        backing.setAttribute("cy", "30");
        backing.setAttribute("r", "16");
        backing.setAttribute("fill", "#fff");
        backing.setAttribute("fill-opacity", ".92");
        var image = doc.createElementNS("http://www.w3.org/2000/svg", "image");
        image.setAttribute("data-kite-art", "true");
        image.setAttribute("href", imagePath);
        image.setAttribute("x", "17");
        image.setAttribute("y", "15");
        image.setAttribute("width", "30");
        image.setAttribute("height", "30");
        image.setAttribute("preserveAspectRatio", "xMidYMid meet");
        var lock = badgeSvg.querySelector('circle[cx="50"][cy="48"]');
        badgeSvg.insertBefore(backing, lock || null);
        badgeSvg.insertBefore(image, lock || null);
      }
      function applyAchievementPreviewArtwork(badgeSvg, index) {
        var colors = achievementPreviewColors[index];
        if (!badgeSvg || !colors) return;
        var stops = badgeSvg.querySelectorAll("linearGradient stop");
        if (stops.length >= 2) {
          stops[0].setAttribute("stop-color", colors[0]);
          stops[1].setAttribute("stop-color", colors[1]);
        }
        Array.prototype.filter.call(badgeSvg.children, function (child) {
          return child.localName === "path";
        }).slice(0, 2).forEach(function (ribbon) {
          ribbon.setAttribute("fill", colors[1]);
        });
        var artwork = badgeSvg.querySelector("image[data-kite-art]");
        if (!artwork) return;
        var next = artwork.nextElementSibling;
        while (next) {
          var following = next.nextElementSibling;
          next.remove();
          next = following;
        }
      }

      function achievementProgressInfo(data, id) {
        if (!data) return null;
        if (data.guest) {
          return { current: 0, target: 1, label: "Sign in to unlock and save trophies" };
        }
        if (id === "first-lesson") {
          var doneL = (data.completed_lessons || []).length;
          return { current: Math.min(doneL, 1), target: 1, label: Math.min(doneL, 1) + " / 1 lesson completed" };
        }
        if (id === "quiz-master") {
          var bestQ = Number(data.average_quiz_score);
          if (!Number.isFinite(bestQ)) return { current: 0, target: 80, label: "Score 80% or higher on any quiz" };
          return { current: Math.min(bestQ, 80), target: 80, label: "Best avg: " + bestQ + "% (goal: 80%)" };
        }
        if (id === "coding-star") {
          var solvedC = Number(data.challenge_count || 0);
          return { current: Math.min(solvedC, 1), target: 1, label: Math.min(solvedC, 1) + " / 1 challenge passed" };
        }
        if (id === "python-pro") {
          var dl = (data.completed_lessons || []).length, tl = Number(data.total_lessons || 0);
          var dc = Number(data.challenge_count || 0), tc = Number(data.total_challenges || 0);
          var cur = dl + dc, tot = tl + tc;
          return tot ? { current: Math.min(cur, tot), target: tot, label: dl + "/" + tl + " lessons · " + dc + "/" + tc + " challenges" } : null;
        }
        if (id === "12-day-streak") {
          var st = Math.max(Number(data.streak || 0), 0);
          return { current: Math.min(st, 12), target: 12, label: st + " / 12 day streak" };
        }
        if (id === "bug-hunter") {
          return { current: 0, target: 10, label: "Fix 10 errors in the Python Playground" };
        }
        if (id === "top-10") {
          return { current: 0, target: 1, label: "Finish in the weekly Leaderboard top 10" };
        }
        if (id === "certified") {
          return { current: 0, target: 1, label: "Pass the comprehensive final assessment (80%+)" };
        }
        return null;
      }
      function applyProgressView(doc, data) {
        if (!doc || !data) return;
        var pnHost = doc.getElementById("pn");
        if (pnHost && !pnHost.children.length && doc.defaultView &&
            typeof doc.defaultView.kiteShowProgressTab === "function") {
          doc.documentElement.kiteProgressData = data;
          doc.defaultView.kiteProgressData = data;
          doc.defaultView.kiteShowProgressTab();
          return;
        }
        var percent = Number(data.completion_percent) || 0;
        var catalog = Array.isArray(data.achievement_catalog) ? data.achievement_catalog : [];
        var names = catalog.map(function (item) { return item.name; });
        var achievementPreview = isAchievementPreview();
        var earnedNames = achievementPreview ? names
          : (data.guest ? [] : (Array.isArray(data.achievements) ? data.achievements : []));
        var earned = new Set(earnedNames);
        var activeTab = doc.documentElement.dataset.kiteProgressTab || "progress";
        doc.documentElement.dataset.kiteAchievements = JSON.stringify(earnedNames);
        doc.documentElement.kiteProgressData = Object.assign({}, data, {
          achievements: earnedNames,
          achievement_count: earnedNames.length
        });
        if (doc.defaultView) {
          doc.defaultView.kiteProgressData = doc.documentElement.kiteProgressData;
          if (typeof doc.defaultView.kiteSyncProgressBadges === "function") {
            doc.defaultView.kiteSyncProgressBadges();
          }
        }
        setText(doc, "#xp", Number(data.xp || 0).toLocaleString());
        setText(doc, "#pc", percent + "%");
        var progressLabel = doc.querySelector("#pc") &&
          doc.querySelector("#pc").parentElement.querySelector("small");
        if (progressLabel) progressLabel.textContent = data.guest
          ? "Accessible Progress" : "Overall Progress";
        var arc = doc.getElementById("arc");
        if (arc) arc.style.strokeDashoffset = String(314.16 * (1 - percent / 100));
        var modsDone = doc.getElementById("mods-done");
        if (modsDone && data.total_modules !== undefined) {
          modsDone.textContent = data.completed_modules + " / " + data.total_modules;
        }
        var skillLabel = doc.querySelector(".stk .cardx small");
        var skillValue = doc.querySelector(".stk .cardx b");
        if (skillLabel && skillValue && data.total_modules !== undefined) {
          skillLabel.textContent = data.guest ? "Accessible modules" : "Modules completed";
          skillValue.textContent = data.completed_modules + " / " + data.total_modules;
        }
        Array.prototype.forEach.call(doc.querySelectorAll("[data-b]"), function (badge) {
          var index = Number(badge.getAttribute("data-b"));
          var item = catalog[index];
          var name = (item && item.name) || names[index];
          var on = !data.guest && (earned.has(name) || Boolean(item && item.earned)) || achievementPreview;
          badge.classList.toggle("off", !on);
          badge.classList.toggle("earned", on);
          badge.style.opacity = "";
          if (doc.defaultView && typeof doc.defaultView.kiteBadgeSvg === "function") {
            var oldSvg = badge.querySelector("svg");
            if (oldSvg) {
              var holder = doc.createElement("div");
              holder.innerHTML = doc.defaultView.kiteBadgeSvg(index, on);
              var freshSvg = holder.querySelector("svg");
              if (freshSvg) oldSvg.replaceWith(freshSvg);
            }
          }
          var badgeSvg = badge.querySelector("svg");
          addAchievementArtwork(doc, badgeSvg, index);
          if (achievementPreview) applyAchievementPreviewArtwork(badgeSvg, index);
          var stateSpan = badge.querySelector(".bg-state");
          if (stateSpan) {
            stateSpan.className = "bg-state" + (on ? " ok" : "");
            stateSpan.textContent = on ? "✓ Earned" : "Locked";
          }
          badge.setAttribute("aria-label", name +
            (on ? (achievementPreview ? ", earned in preview" : ", earned") : ", locked"));
        });
        var summary = doc.querySelector(".lead");
        if (summary && achievementPreview) {
          summary.textContent = "Preview only — all " + names.length +
            " badges shown as earned. Your progress is unchanged.";
        } else if (summary) {
          summary.textContent = data.guest
            ? "0 of " + data.total_achievements +
              " trophies earned. Sign in to unlock and save trophies."
            : earnedNames.length + " of " + data.total_achievements +
              " badges earned. Tap a badge to see how to earn it.";
        }
        var guestNote = doc.getElementById("kite-guest-progress-note");
        if (data.guest && summary && !guestNote) {
          guestNote = doc.createElement("div");
          guestNote.id = "kite-guest-progress-note";
          guestNote.className = "sub";
          guestNote.style.cssText = "margin:10px 0 0;display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px;color:var(--mut);font-size:12.5px;line-height:1.45";
          var noteCopy = doc.createElement("span");
          noteCopy.textContent = "Trophies, streaks, and XP rankings are only awarded to signed-in accounts. Sign in to import your progress and unlock trophies.";
          var noteBtn = doc.createElement("button");
          noteBtn.type = "button";
          noteBtn.className = "go";
          noteBtn.style.cssText = "min-height:38px;padding:0 14px;border:0;border-radius:10px;background:var(--blue-fill,var(--blue));color:#fff;font:700 13px system-ui,sans-serif;cursor:pointer";
          noteBtn.textContent = "Sign in to unlock trophies";
          noteBtn.addEventListener("click", function () { signInForRoute("progress"); });
          guestNote.append(noteCopy, noteBtn);
          summary.parentNode.insertBefore(guestNote, summary.nextSibling);
        } else if (!data.guest && guestNote) {
          guestNote.remove();
        }
        var stats = doc.querySelectorAll(".tiles .cardx");
        var values = [
          data.completed_lessons.length + " / " + data.total_lessons,
          data.quiz_count + " / " + data.total_quizzes,
          data.challenge_count + " / " + data.total_challenges,
          data.guest ? "Sign in to track" : data.active_days_7 + " / 7 days",
          data.guest ? "Sign in to track" : data.streak + " days",
          data.guest ? "Sign in to track" : data.best_streak + " days"
        ];
        var labels = data.guest
          ? ["Accessible lessons", "Quizzes attempted", "Available challenges"]
          : ["Lessons completed", "Quizzes completed", "Challenges solved"];
        Array.prototype.forEach.call(stats, function (tile, index) {
          var value = tile.querySelector("b");
          if (value && values[index] !== undefined) value.textContent = String(values[index]);
          var label = tile.querySelector("small");
          if (label && labels[index]) label.textContent = labels[index];
        });
        var chart = doc.querySelector(".chart");
        if (chart && data.guest) {
          chart.textContent = "";
          chart.style.cssText = "min-height:120px;display:flex;align-items:center;justify-content:center;padding:0 12px;color:var(--mut);text-align:center;font-size:13px";
          chart.textContent = "Sign in to record daily XP history across devices.";
          chart.setAttribute("aria-label", "Daily XP history is not recorded for guest activity");
          setText(doc, ".sh .mut", "Guest XP history");
        } else if (chart && Array.isArray(data.weekly_activity)) {
          chart.style.cssText = "";
          var maxXp = data.weekly_activity.reduce(function (max, day) {
            return Math.max(max, day.xp);
          }, 0);
          chart.textContent = "";
          chart.setAttribute("aria-label", "XP earned each day during the last seven days");
          data.weekly_activity.forEach(function (day) {
            var column = doc.createElement("div");
            if (maxXp && day.xp === maxXp) column.className = "hl";
            var valLabel = doc.createElement("span");
            valLabel.className = "bar-val";
            valLabel.textContent = day.xp ? String(day.xp) : "0";
            var bar = doc.createElement("i");
            bar.style.height = (maxXp ? Math.max(4, Math.round(day.xp / maxXp * 80)) : 4) + "%";
            var daySpan = doc.createElement("span");
            daySpan.textContent = day.weekday.slice(0, 3);
            column.setAttribute("aria-label", day.date + ": " + day.xp + " XP");
            column.append(valLabel, bar, daySpan);
            chart.appendChild(column);
          });
          setText(doc, ".sh .mut", "XP per day");
        }
        var oldAssessmentSummary = doc.getElementById("kite-progress-assessments");
        if (oldAssessmentSummary) oldAssessmentSummary.remove();
        if (activeTab === "stats") {
          ensureQuizStyles(doc);
          var assessmentSummary = doc.createElement("section");
          assessmentSummary.id = "kite-progress-assessments";
          assessmentSummary.className = "kite-assessment-section";
          var assessmentTitle = doc.createElement("h2");
          assessmentTitle.textContent = "Quiz performance";
          var assessmentText = doc.createElement("p");
          assessmentText.className = "kite-assessment-empty";
          assessmentText.textContent = data.quiz_count + " of " + data.total_quizzes +
            " accessible quizzes completed · " + (data.quiz_attempt_count || 0) +
            " recorded attempts · average best score " +
            (data.average_quiz_score === null || data.average_quiz_score === undefined
              ? "not available yet" : data.average_quiz_score + "%") + ".";
          assessmentSummary.append(assessmentTitle, assessmentText);
          var quizRecommendations = data.quiz_recommendations || [];
          if (quizRecommendations.length) {
            var recommendationHeading = doc.createElement("h3");
            recommendationHeading.textContent = "Topics to study next";
            assessmentSummary.appendChild(recommendationHeading);
            var recommendationList = doc.createElement("div");
            recommendationList.className = "kite-assessment-grid";
            quizRecommendations.forEach(function (item) {
              var button = makeQuizButton(doc,
                item.title + (item.percentage === null || item.percentage === undefined
                  ? " · Not attempted" : " · Best " + item.percentage + "%"),
                function () {
                  sessionStorage.setItem("kite.quizId", item.id);
                  sessionStorage.setItem(quizEntryModeKey, "runner");
                  sessionStorage.removeItem(pendingQuizAnswersKey);
                  sessionStorage.removeItem(pendingQuizIndexKey);
                  sessionStorage.removeItem(completedQuizResultKey);
                  navigate("quiz");
                }, false, false);
              recommendationList.appendChild(button);
            });
            assessmentSummary.appendChild(recommendationList);
          } else {
            var noRecommendation = doc.createElement("p");
            noRecommendation.textContent = "No quiz revisions are recommended from your recorded results.";
            assessmentSummary.appendChild(noRecommendation);
          }
          var progressHost = doc.querySelector(".scroll") || doc.querySelector("main") || doc.body;
          progressHost.appendChild(assessmentSummary);
        }
      }
      function hydrateProgress(doc, me) {
        if (doc.defaultView) {
          doc.defaultView.kiteApplyCachedProgress = function () {
            if (doc.documentElement.kiteProgressData) {
              applyProgressView(doc, doc.documentElement.kiteProgressData);
            }
          };
        }
        var dataRequest = me
          ? Promise.all([api("/api/progress"), api("/api/modules")]).then(function (values) {
            var data = values[0];
            var modules = values[1];
            data.completed_modules = modules.filter(function (module) {
              return module.lessons && module.lessons.length &&
                module.lessons.every(function (lesson) { return lesson.completed; });
            }).length;
            data.total_modules = modules.length;
            return data;
          }).catch(function (error) {
            if (error.status !== 401) throw error;
            clearAuthTokens();
            routeUser = null;
            hydrateShellUser(doc, null);
            return api("/api/modules").then(function (modules) {
              return guestProgressSnapshot(doc, modules);
            });
          })
          : api("/api/modules").then(function (modules) { return guestProgressSnapshot(doc, modules); });
        dataRequest.then(function (data) {
          if (data.guest) {
            var guestSolved = readGuestSolvedChallenges();
            data.challenge_count = guestSolved.length;
          }
          applyProgressView(doc, data);
        }).catch(function (error) {
          showContentUnavailable(doc, doc.querySelector(".scroll"), "progress data",
            function () { window.location.reload(); }, error);
        });
      }
      var leaderboardRefreshTimer = null;
      var leaderboardRequestVersion = 0;
      function hydrateLeaderboard(doc, period) {
        period = period || "week";
        if (leaderboardRefreshTimer) window.clearInterval(leaderboardRefreshTimer);
        var requestVersion = ++leaderboardRequestVersion;
        var refreshInFlight = false;
        function isCurrentRouteDocument() {
          if (!frame || frame.contentDocument !== doc) return false;
          return routeKeyFromHash(window.location.hash || "#launch") === "leaderboard";
        }
        function refreshLeaderboard() {
          if (!isCurrentRouteDocument() || refreshInFlight) return;
          refreshInFlight = true;
          api("/api/leaderboard?period=" + encodeURIComponent(period)).then(function (data) {
          if (requestVersion !== leaderboardRequestVersion || !isCurrentRouteDocument()) return;
          var list = doc.getElementById("ls");
          if (!list) return;
          list.textContent = "";
          var statusEl = doc.getElementById("ls-status");
          data.leaders.forEach(function (entry) {
            var row = doc.createElement("li");
            var isMe = Boolean(data.current && data.current.rank === entry.rank && data.current.xp === entry.xp &&
              (!routeUser || entry.name.toLowerCase() === routeUser.name.split(" ")[0].toLowerCase()));
            row.className = "r" + (isMe ? " is-me" : "");
            var rank = doc.createElement("span");
            rank.className = "rk";
            rank.textContent = String(entry.rank);
            rank.setAttribute("aria-label", "Rank " + entry.rank);
            var avatar = doc.createElement("span");
            avatar.className = "av";
            avatar.setAttribute("aria-hidden", "true");
            avatar.textContent = entry.name.slice(0, 1).toUpperCase();
            var name = doc.createElement("span");
            name.className = "nm";
            name.textContent = entry.name + (isMe ? " (You)" : "");
            var xp = doc.createElement("span");
            xp.className = "xp";
            xp.textContent = entry.xp.toLocaleString() + " XP";
            row.append(rank, avatar, name, xp);
            list.appendChild(row);
          });
          if (!data.leaders.length) {
            var empty = doc.createElement("li");
            empty.className = "empty";
            empty.style.cssText = "padding:32px 16px;text-align:center;color:var(--mut);border:1px dashed var(--line);border-radius:16px;background:var(--card)";
            empty.textContent = "No leaderboard activity yet. Complete a lesson or challenge to claim the top spot!";
            list.appendChild(empty);
          }
          if (statusEl) {
            statusEl.textContent = data.leaders.length + " learners ranked.";
          }
          var current = doc.getElementById("you");
          if (current) {
            var periodLabel = period === "week" ? "this week" :
              period === "month" ? "this month" : "overall";
            current.textContent = "";
            var textSpan = doc.createElement("span");
            if (!data.current) {
              textSpan.textContent = "Sign in to see your personal rank.";
              var signInBtn = doc.createElement("button");
              signInBtn.type = "button";
              signInBtn.className = "you-cta";
              signInBtn.textContent = "Sign in";
              signInBtn.addEventListener("click", function () { signInForRoute("leaderboard"); });
              current.append(textSpan, signInBtn);
            } else if (data.current.rank === null) {
              textSpan.textContent = "Earn XP " + periodLabel + " to join the leaderboard.";
              current.appendChild(textSpan);
            } else {
              textSpan.textContent = "You · Rank " + data.current.rank + " · " + data.current.xp.toLocaleString() + " XP";
              current.appendChild(textSpan);
            }
          }
          }).catch(function (error) {
          if (requestVersion !== leaderboardRequestVersion || !isCurrentRouteDocument()) return;
          var list = doc.getElementById("ls");
          if (list) showContentUnavailable(doc, list, "leaderboard",
            function () { hydrateLeaderboard(doc, period); }, error);
          else tell(doc, error.message, true);
          }).finally(function () { refreshInFlight = false; });
        }
        refreshLeaderboard();
        leaderboardRefreshTimer = window.setInterval(function () {
          if (!isCurrentRouteDocument()) {
            window.clearInterval(leaderboardRefreshTimer);
            leaderboardRefreshTimer = null;
          } else if (document.visibilityState === "visible") refreshLeaderboard();
        }, 30000);
      }
      var notificationIcons = {
        achievements: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 4h10v5a5 5 0 0 1-10 0zM5 6H3v1a3 3 0 0 0 3 3M19 6h2v1a3 3 0 0 1-3 3M12 14v4M8 20h8"/></svg>',
        learning: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 19.5V5a2 2 0 0 1 2-2h14v14H6.5A2.5 2.5 0 0 0 4 19.5zm0 0A2.5 2.5 0 0 0 6.5 22H20v-5"/></svg>',
        reminders: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 8a6 6 0 0 1 12 0c0 7 3 8 3 8H3s3-1 3-8M10 20a2 2 0 0 0 4 0"/></svg>',
        billing: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="6" width="18" height="12" rx="2"/><path d="M3 10h18"/></svg>',
        updates: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/></svg>'
      };
      function renderNotificationItems(doc, items, category, unread, guest) {
        var panel = doc.getElementById("pn");
        if (!panel) return;
        doc.documentElement.dataset.kiteNotifCategory = category || "all";
        var visible = items.filter(function (item) {
          if (!category || category === "all") return true;
          if (category === "updates") return item.category !== "reminders";
          return item.category === category;
        });
        setText(doc, "#cnt", unread
          ? unread + " unread"
          : (guest ? "No unread guest notifications" : "All caught up"));
        var markRead = doc.getElementById("mr");
        var clear = doc.getElementById("ca");
        if (markRead) {
          markRead.style.display = items.length ? "" : "none";
          markRead.disabled = unread === 0;
        }
        if (clear) {
          clear.style.display = items.length ? "" : "none";
          clear.disabled = items.length === 0;
        }
        var list = doc.createElement("ul");
        visible.forEach(function (item) {
          var li = doc.createElement("li");
          var button = doc.createElement("button");
          button.type = "button";
          button.className = "n" + (item.read ? "" : " un");
          button.dataset.id = (guest ? "guest-" : "kite-") + item.id;
          var catKey = notificationIcons[item.category] ? item.category : "updates";
          var icon = doc.createElement("span");
          icon.className = "ic cat-" + catKey;
          icon.setAttribute("aria-hidden", "true");
          icon.innerHTML = notificationIcons[catKey];
          var content = doc.createElement("span");
          content.className = "c";
          var title = doc.createElement("b");
          title.textContent = item.title;
          if (!item.read) {
            var unreadTag = doc.createElement("span");
            unreadTag.className = "n-unread-tag";
            unreadTag.textContent = "Unread";
            title.appendChild(unreadTag);
          }
          var body = doc.createElement("span");
          body.className = "bd";
          body.textContent = item.body;
          var time = doc.createElement("span");
          time.className = "tm";
          var createdAt = new Date(item.created_at);
          var timeText = Number.isNaN(createdAt.getTime()) ? "Time unavailable" : createdAt.toLocaleString();
          time.textContent = timeText;
          button.setAttribute("aria-label", item.title + ". " + item.body + ". " + timeText + (item.read ? "" : ". Unread"));
          content.append(title, body);
          button.append(icon, content, time);
          if (!item.read) {
            var dot = doc.createElement("span");
            dot.className = "dot";
            dot.setAttribute("aria-hidden", "true");
            button.appendChild(dot);
          }
          li.appendChild(button);
          list.appendChild(li);
        });
        panel.textContent = "";
        if (visible.length) panel.appendChild(list);
        else {
          var empty = doc.createElement("div");
          empty.className = "empty";
          empty.innerHTML = '<svg width="46" height="64" viewBox="-48 -70 96 176" aria-hidden="true"><path d="M0 -66L44 -10L0 -10Z" fill="#4a93f5"/><path d="M0 -66L-44 -10L0 -10Z" fill="#7db6ff"/><path d="M-44 -10L0 68L0 -10Z" fill="#1349b9"/><path d="M44 -10L0 68L0 -10Z" fill="#ffa826"/><path d="M0 -66L44 -10L0 68L-44 -10Z" fill="none" stroke="#0a2f73" stroke-width="5"/></svg>';
          var emptyHeading = doc.createElement("h2");
          emptyHeading.textContent = "You’re all caught up";
          var message = doc.createElement("p");
          message.textContent = guest
            ? (items.length ? "No guest notifications in this category." : "Guest activity notifications will appear here on this device.")
            : (items.length ? "No notifications in this category right now." : "New Kite updates, achievements, and reminders will appear here.");
          empty.append(emptyHeading, message);
          panel.appendChild(empty);
        }
      }
      function hydrateNotifications(doc, category) {
        Promise.all([
          api("/api/notifications"),
          api("/api/notifications/unread-count")
        ]).then(function (values) {
          var items = values[0];
          doc.documentElement.kiteNotices = items;
          renderNotificationItems(doc, items, category, Number(values[1].count) || 0, false);
        }).catch(function (error) { tell(doc, error.message, true); });
      }
      function addNotificationBackButton(doc) {
        var header = doc.querySelector("header.top");
        if (!header || doc.getElementById("kite-notification-back")) return;
        var style = doc.createElement("style");
        style.textContent = ".top{position:relative;min-height:58px;padding-left:58px;padding-right:58px}.kite-notification-back{position:absolute;left:14px;top:10px;width:40px;height:40px;display:grid;place-items:center;border:0;border-radius:12px;background:transparent;color:inherit}.kite-notification-back:active{background:var(--soft)}";
        doc.head.appendChild(style);
        var back = doc.createElement("button");
        back.type = "button";
        back.id = "kite-notification-back";
        back.className = "kite-notification-back";
        back.setAttribute("aria-label", "Back to the previous screen");
        back.innerHTML = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 18l-6-6 6-6"/><path d="M9 12h11"/></svg>';
        back.addEventListener("click", function () {
        if (typeof window.kiteGoBack === "function") window.kiteGoBack();
        else navigate("home");
        });
        header.insertBefore(back, header.firstChild);
      }
      function hydrateGuestNotifications(doc, category) {
        var panel = doc.getElementById("pn");
        if (!panel) return;
        var buttons = doc.querySelectorAll(".tabs [data-k]");
        Array.prototype.forEach.call(buttons, function (button) {
        var activeKey = category === "updates" ? "u" : category === "reminders" ? "r" : "all";
        var selected = button.dataset.k === activeKey;
        button.setAttribute("aria-selected", String(selected));
        button.tabIndex = selected ? 0 : -1;
        });
        var items = readGuestNotifications();
        doc.documentElement.kiteNotices = items;
        renderNotificationItems(
          doc, items, category,
          items.filter(function (item) { return !item.read; }).length,
          true
        );
      }
      function refreshNotificationBadge(doc) {
        if (!token()) {
          var guestUnread = readGuestNotifications().filter(function (item) { return !item.read; }).length;
          updateNotificationBadge(doc, guestUnread);
          return Promise.resolve(guestUnread);
        }
        return api("/api/notifications/unread-count").then(function (value) {
          var count = Number(value.count) || 0;
          updateNotificationBadge(doc, count);
          return count;
        }).catch(function (error) {
          console.error("Could not refresh the notification badge.", error);
          return null;
        });
      }
      function syncGuestNotificationCenter(doc, route) {
        var existing = readGuestNotifications();
        if (!guestNotificationsEnabled()) {
          updateNotificationBadge(doc, existing.filter(function (item) { return !item.read; }).length);
          return;
        }
        var today = new Date().toISOString().slice(0, 10);
        var progress = readGuestProgress(doc);
        var lastActivityDay = progress.updated_at ? progress.updated_at.slice(0, 10) : null;
        var remindedDay = null;
        try { remindedDay = window.localStorage.getItem(guestReminderKey); }
        catch (error) { console.error("Could not read guest reminder history.", error); }
        if (lastActivityDay && lastActivityDay < today && remindedDay !== today) {
          recordGuestNotification(
            "daily-reminder:" + today,
            "Your daily Python practice",
            "A short practice session today keeps your skills moving. Pick up where you left off.",
            "learn",
            "reminders"
          );
          try { window.localStorage.setItem(guestReminderKey, today); }
          catch (error) { console.error("Could not save guest reminder history.", error); }
        }
        var delivered = [];
        try {
          var saved = JSON.parse(window.localStorage.getItem(guestAnnouncementsKey) || "[]");
          if (Array.isArray(saved)) delivered = saved.filter(function (id) {
            return typeof id === "string" && id.length <= 120;
          });
        } catch (error) {
          console.error("Could not read guest update history.", error);
        }
        api("/api/notifications/updates").then(function (announcements) {
          if (!Array.isArray(announcements)) throw new Error("The Kite updates feed returned an invalid response.");
          announcements.forEach(function (announcement) {
            if (!announcement || typeof announcement.id !== "string" ||
                typeof announcement.title !== "string" || typeof announcement.body !== "string" ||
                delivered.indexOf(announcement.id) >= 0) return;
            recordGuestNotification(
              "announcement:" + announcement.id,
              announcement.title,
              announcement.body,
              announcement.target_route,
              "updates"
            );
            delivered.push(announcement.id);
          });
          try { window.localStorage.setItem(guestAnnouncementsKey, JSON.stringify(delivered.slice(-100))); }
          catch (error) { console.error("Could not save guest update history.", error); }
          refreshNotificationBadge(doc);
          if (route === "notifications") hydrateGuestNotifications(doc, "all");
        }).catch(function (error) {
          console.error("Could not load Kite updates.", error);
          refreshNotificationBadge(doc);
        });
      }
      var lastNotificationSyncAt = 0;
      var lastNotificationSyncUser = null;
      function syncNotificationCenter(doc, me, route) {
        if (!me) {
          lastNotificationSyncAt = 0;
          lastNotificationSyncUser = null;
          syncGuestNotificationCenter(doc, route);
          return;
        }
        var now = Date.now();
        var minInterval = route === "notifications" ? 15000 : 300000;
        if (lastNotificationSyncUser === me.id && (now - lastNotificationSyncAt) < minInterval) {
          return;
        }
        lastNotificationSyncUser = me.id;
        lastNotificationSyncAt = now;
        api("/api/notifications/sync", {}, "POST").then(function (result) {
          updateNotificationBadge(doc, Number(result.count) || 0);
          if (route === "notifications") hydrateNotifications(doc, "all");
        }).catch(function (error) {
          lastNotificationSyncAt = 0;
          console.error("Could not synchronize Kite notifications.", error);
          refreshNotificationBadge(doc);
        });
      }
      function quizQuestionIndex(doc) {
        var match = (doc.getElementById("cnt") || {}).textContent.match(/(\d+)\s*\/\s*(\d+)/);
        return match ? Number(match[1]) - 1 : -1;
      }
      function ensureAccountDeletionAction(doc) {
        if (doc.getElementById("kite-delete-account")) return;
        var container = doc.querySelector(".scroll") || doc.getElementById("sbody") || doc.body;
        if (!container) return;
        var section = doc.createElement("div");
        section.style.cssText = "margin:22px 0 8px;padding:16px;border:1px solid var(--red,#b42336);border-radius:18px;background:var(--card)";
        var dangerHeading = doc.createElement("h2");
        dangerHeading.style.cssText = "margin:0 0 6px;font-size:15px;color:var(--red,#b42336)";
        dangerHeading.textContent = "Delete account";
        var dangerCopy = doc.createElement("p");
        dangerCopy.style.cssText = "margin:0 0 12px;font-size:13.5px;color:var(--mut)";
        dangerCopy.textContent = "Permanently remove your Kite account, saved progress, achievements, and notifications.";
        var deleteButton = doc.createElement("button");
        deleteButton.type = "button";
        deleteButton.id = "kite-delete-account";
        deleteButton.textContent = "Delete account";
        deleteButton.style.cssText = "display:flex;align-items:center;justify-content:center;width:100%;min-height:44px;border:1.5px solid var(--red,#b42336);border-radius:12px;background:transparent;color:var(--red,#b42336);font:700 14px system-ui;cursor:pointer";
        deleteButton.addEventListener("click", function () {
          var ov = doc.getElementById("ov");
          var sh = doc.getElementById("sh");
          if (!ov || !sh) return;
          sh.textContent = "";
          var closeX = doc.createElement("button");
          closeX.type = "button";
          closeX.className = "sheet-x";
          closeX.setAttribute("data-x", "");
          closeX.setAttribute("aria-label", "Close dialog");
          closeX.innerHTML = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M18 6L6 18M6 6l12 12"/></svg>';
          var h3 = doc.createElement("h3");
          h3.id = "st";
          h3.textContent = "Delete your account?";
          var sub = doc.createElement("p");
          sub.className = "sub";
          sub.textContent = "This action cannot be undone. Type DELETE below to confirm.";
          var form = doc.createElement("form");
          form.noValidate = true;
          var label = doc.createElement("label");
          label.setAttribute("for", "kite-del-confirm");
          label.textContent = "Confirmation";
          var input = doc.createElement("input");
          input.id = "kite-del-confirm";
          input.className = "fi";
          input.type = "text";
          input.autocomplete = "off";
          input.spellcheck = false;
          input.placeholder = "Type DELETE";
          var err = doc.createElement("div");
          err.className = "err";
          err.setAttribute("role", "alert");
          var two = doc.createElement("div");
          two.className = "two";
          var cancel = doc.createElement("button");
          cancel.type = "button";
          cancel.className = "bt";
          cancel.setAttribute("data-x", "");
          cancel.textContent = "Cancel";
          var confirmBtn = doc.createElement("button");
          confirmBtn.type = "submit";
          confirmBtn.className = "bt";
          confirmBtn.style.cssText = "border:1.5px solid var(--red,#b42336);background:transparent;color:var(--red,#b42336)";
          confirmBtn.textContent = "Permanently delete";
          two.append(cancel, confirmBtn);
          form.append(label, input, err, two);
          sh.append(closeX, h3, sub, form);
          ov.setAttribute("aria-hidden", "false");
          ov.classList.add("on");
          input.focus();
          form.addEventListener("submit", function (event) {
            event.preventDefault();
            if (input.value.trim().toUpperCase() !== "DELETE") {
              err.textContent = "Please type DELETE exactly to confirm account deletion.";
              input.focus();
              return;
            }
            confirmBtn.disabled = true;
            confirmBtn.textContent = "Deleting…";
            api("/api/me", { confirmation: "DELETE" }, "DELETE").then(function () {
              [tokenKey, refreshKey, rememberMeKey].forEach(function (key) {
                sessionStorage.removeItem(key);
              });
              clearAuthTokens();
              ov.classList.remove("on");
              navigate("welcome");
            }).catch(function (error) {
              confirmBtn.disabled = false;
              confirmBtn.textContent = "Permanently delete";
              err.textContent = error.message;
            });
          });
        });
        section.append(dangerHeading, dangerCopy, deleteButton);
        container.appendChild(section);
      }
      function hydratePreferences(doc) {
        if (!token()) return;
        ensureAccountDeletionAction(doc);
        api("/api/me").then(function (me) {
          setText(doc, "#a-mail .l", me.email);
          var notifications = doc.getElementById("sw");
          if (notifications && me.settings && typeof me.settings.notifications === "boolean") {
            notifications.setAttribute("aria-checked", String(me.settings.notifications));
            saveNotificationPreference(me.settings.notifications);
          }
          var theme = me.settings && me.settings.theme;
          if (theme) {
            try {
              var settings = JSON.parse(parent.localStorage.getItem("kiteset") || "{}");
              settings.theme = theme;
              parent.localStorage.setItem("kiteset", JSON.stringify(settings));
              parent.document.documentElement.setAttribute("data-theme", theme === "system" ? "" : theme);
              if (theme === "system") parent.document.documentElement.removeAttribute("data-theme");
              doc.documentElement.setAttribute("data-theme", theme === "system" ? "" : theme);
              if (theme === "system") doc.documentElement.removeAttribute("data-theme");
            } catch (error) { console.error("Could not apply saved Kite preferences.", error); }
          }
        }).catch(function (error) { tell(doc, error.message, true); });
      }
      function saveNotificationPreference(enabled) {
        try {
          var settings = JSON.parse(parent.localStorage.getItem("kiteset") || "{}");
          settings.notif = enabled;
          parent.localStorage.setItem("kiteset", JSON.stringify(settings));
        } catch (error) { console.error("Could not save Kite notification preferences locally.", error); }
      }
      function hydrateProfilePanel(doc, panelType) {
        var progressRequest = token()
          ? api("/api/progress")
          : api("/api/modules").then(function (modules) {
            var data = guestProgressSnapshot(doc, modules);
            var local = readGuestProgress(doc);
            data.activities = local.completed_lessons.map(function (id) {
              return { kind: "lesson", item_id: id, at: null, xp: 0 };
            }).concat(local.started_lessons.map(function (id) {
              return { kind: "lesson-started", item_id: id, at: null, xp: 0 };
            }));
            return data;
          });
        progressRequest.then(function (data) {
          var sheet = doc.getElementById("sh");
          if (!sheet) return;
          if (panelType === "achievements") {
            var summary = sheet.querySelector(".sub");
            var chips = sheet.querySelector(".chips");
            if (summary) {
              summary.textContent = data.guest
                ? "Sign in to unlock and save trophies (0 of " + data.total_achievements + " earned)"
                : data.achievement_count + " of " + data.total_achievements + " badges earned";
            }
            if (chips) {
              chips.textContent = "";
              if (data.guest) {
                var guestMsg = doc.createElement("p");
                guestMsg.style.cssText = "margin:4px 0 12px;color:var(--mut);font-size:14px;width:100%";
                guestMsg.textContent = "Trophies are only awarded to signed-in accounts. Sign in to save your progress and start unlocking badges.";
                var guestCta = doc.createElement("button");
                guestCta.type = "button";
                guestCta.className = "bt p";
                guestCta.style.cssText = "min-height:42px;padding:0 16px;border:0;border-radius:11px;background:var(--blue-fill,var(--blue));color:#fff;font:700 13.5px system-ui,sans-serif;cursor:pointer";
                guestCta.textContent = "Sign in to unlock trophies";
                guestCta.addEventListener("click", function () { signInForRoute("profile"); });
                chips.append(guestMsg, guestCta);
              } else if (!data.achievements.length) {
                var emptyAch = doc.createElement("p");
                emptyAch.style.cssText = "margin:4px 0 0;color:var(--mut);font-size:14px";
                emptyAch.textContent = "No trophies earned yet. Complete a lesson or coding challenge to unlock your first badge!";
                chips.appendChild(emptyAch);
              } else {
                data.achievements.forEach(function (name) {
                  var chip = doc.createElement("span");
                  chip.className = "chip";
                  chip.textContent = "✓ " + name;
                  chips.appendChild(chip);
                });
              }
            }
            return;
          }
          var list = sheet.querySelector(".act");
          if (!list) return;
          var titles = {
            "python-variables": "Variables",
            "python-types": "Data types",
            "python-conditions": "Make decisions",
            "python-loops": "Loops",
            "python-lists": "Lists",
            "python-functions": "Functions",
            "python-basics": "Python Basics",
            "hello-world": "Hello, World!",
            "sum-variables": "Sum of two numbers",
            "count-to-five": "Count to five"
          };
          var descriptions = {
            lesson: "Completed lesson",
            "lesson-started": "Started lesson",
            quiz: "Completed quiz",
            challenge: "Solved challenge"
          };
          list.textContent = "";
          if (!data.activities.length) {
            var empty = doc.createElement("li");
            empty.textContent = "No learning activity yet.";
            list.appendChild(empty);
            return;
          }
          data.activities.forEach(function (activity) {
            var item = doc.createElement("li");
            var icon = doc.createElement("span");
            icon.className = "dt";
            icon.setAttribute("aria-hidden", "true");
            icon.textContent = (activity.kind || "activity").charAt(0).toUpperCase();
            var details = doc.createElement("div");
            var title = doc.createElement("b");
            title.textContent = (descriptions[activity.kind] || "Learning activity") + " " +
              (titles[activity.item_id] || activity.item_id);
            var date = doc.createElement("small");
            date.textContent = activity.at
              ? new Date(activity.at).toLocaleDateString()
              : "Saved on this device";
            details.append(title, date);
            var xp = doc.createElement("span");
            xp.className = "xp";
            xp.textContent = activity.xp > 0 ? "+" + activity.xp + " XP" : "Guest activity";
            item.append(icon, details, xp);
            list.appendChild(item);
          });
        }).catch(function (error) { tell(doc, error.message, true); });
      }
      function hydrateProfile(doc, me) {
        var name = me ? me.name : "Guest";
        setText(doc, "#nm", name);
        var description = doc.querySelector(".who p");
        if (description) description.textContent = me
          ? me.email
          : "Progress is stored on this device";
        var avatar = doc.getElementById("av");
        if (avatar) avatar.textContent = me ? name.trim().charAt(0).toUpperCase() : "G";
        doc.documentElement.dataset.kiteName = name;
        var progressRequest = me
          ? api("/api/progress")
          : api("/api/modules").then(function (modules) {
            return guestProgressSnapshot(doc, modules);
          });
        progressRequest.then(function (data) {
          var stats = doc.querySelector(".stats");
          if (!stats) return;
          Array.prototype.forEach.call(stats.children, function (tile) {
            var label = tile.querySelector("small");
            var value = tile.querySelector("b");
            if (!label || !value) return;
            var key = label.textContent.trim();
            if (key === "Level" || key === "Lessons") {
              label.textContent = "Lessons";
              value.textContent = data.completed_lessons.length + " / " + data.total_lessons;
            } else if (key === "XP") {
              value.textContent = Number(data.xp).toLocaleString();
            } else if (key === "Streak") {
              value.textContent = me ? String(data.streak) : "Not tracked";
            }
          });
        }).catch(function (error) {
          var stats = doc.querySelector(".stats");
          if (stats) showContentUnavailable(doc, stats, "profile progress",
            function () { window.location.reload(); }, error);
          else tell(doc, error.message, true);
        });
      }
  function bindSubscriptionButtons(doc) {
    var grid = doc.getElementById("kite-plan-options");
    var continueButton = doc.getElementById("kite-continue-registration");
    if (grid) grid.addEventListener("click", function (event) {
      var button = event.target && event.target.closest
        ? event.target.closest("button[data-plan-id]") : null;
      if (!button || !grid.contains(button) || button.disabled) return;
      var plan = subscriptionPlanCache[button.dataset.planId];
      if (plan) selectSubscriptionPlan(doc, plan, false);
    });
    if (continueButton) continueButton.addEventListener("click", function () {
      var group = doc.getElementById("kite-subscription");
      var planId = group && group.dataset.selectedPlanId;
      var plan = planId && subscriptionPlanCache[planId];
      if (!plan || !plan.premium) {
        var summary = doc.getElementById("kite-plan-summary");
        if (summary) summary.textContent = "Select a Premium plan before continuing.";
        return;
      }

      var billing = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.KiteBilling;
      if (!billing || typeof billing.purchase !== "function") {
        openMobileMoneyCheckout(doc, plan);
        return;
      }
      var period = plan.period === "year" ? "annual" : "monthly";
      if (!token()) {
        requestSubscriptionSignIn(period);
        return;
      }
      if (!plan.product_id) {
        var configurationNote = doc.getElementById("kite-billing-note");
        if (configurationNote) {
          configurationNote.textContent = "The selected Google Play plan is not configured.";
          configurationNote.hidden = false;
        }
        return;
      }
      continueButton.disabled = true;
      billing.purchase({ productId: plan.product_id }).then(function (purchase) {
        return api("/api/subscription/google/verify", {
          product_id: plan.product_id,
          purchase_token: purchase.purchaseToken
        }).then(function (subscription) {
          sessionStorage.removeItem(pendingPlanKey);
          var state = doc.getElementById("kite-plan-state");
          if (state) state.textContent = subscription.premium ? "Kite Premium" : "Kite Free";
          refreshVisibleNotificationBadge(doc);
          tell(doc, subscription.premium ? "Kite Premium is active." : "Purchase verification is pending.", false);
        });
      }).catch(function (error) {
        var note = doc.getElementById("kite-billing-note");
        if (note) {
          note.textContent = error.message;
          note.hidden = false;
        } else tell(doc, error.message, true);
      }).finally(function () { continueButton.disabled = false; });
    });
    doc.getElementById("kite-manage").addEventListener("click", function () {
      api("/api/subscription/refresh", {}, "POST").then(function (data) {
        var state = doc.getElementById("kite-plan-state");
        if (state) state.textContent = data.premium ? "Kite Premium" : "Kite Free";
        if (data.cancel_url) parent.open(data.cancel_url, "_blank", "noopener");
        else if (data.premium && data.billing_provider === "mobile_money") {
          var note = doc.getElementById("kite-billing-note");
          if (note) {
            note.textContent = "Your prepaid mobile-money access does not auto-renew. Renew manually from Settings." +
              (data.expires_at ? " Access ends " + new Date(data.expires_at).toLocaleDateString() + "." : "");
            note.hidden = false;
          }
        }
        else tell(doc, "You are on the free plan.", false);
      }).catch(function (error) { tell(doc, error.message, true); });
    });
  }
  function install(doc) {
    if (!doc || !doc.body || !doc.body.hasAttribute("data-kite-screen") ||
        doc.documentElement.dataset.kiteBridge) return;
    doc.documentElement.dataset.kiteBridge = "ready";
    var route = (location.hash || "#launch").slice(1);
    var routeKey = routeKeyFromHash(route);
    var routeParams = new URLSearchParams(route);
    var authCallback = routeParams.has("access_token") || routeParams.has("error") ||
      routeParams.has("error_description") || routeParams.get("type") === "recovery" ||
      routeParams.has("token");
    if (knownRoutes.indexOf(routeKey) < 0 && launchViews.indexOf(routeKey) < 0 && !authCallback) {
      route = "launch";
      routeKey = "launch";
      var state = window.history.state;
      var sequence = state && state.kiteRoute === route && Number.isInteger(state.kiteSequence)
        ? state.kiteSequence : 0;
      window.history.replaceState({ kiteRoute: route, kiteSequence: sequence }, "",
        window.location.pathname + window.location.search + "#" + route);
    }
    if (launchViews.indexOf(routeKey) >= 0) {
      if (doc.defaultView.location.hash !== (window.location.hash || "#" + routeKey)) {
        doc.defaultView.location.hash = window.location.hash || "#" + routeKey;
      }
      route = "launch";
      routeKey = "launch";
    }
    if (authCallback) route = "launch";
    if (route === "quiz") {
      doc.defaultView.kiteOpenQuizList = function () {
        showQuizDashboard(doc, true);
      };
    }
    var sessionReady = restoreAuthentication();
    var lessonContentHydratedEarly = route === "learn" || route === "lesson";
    var challengeContentHydratedEarly = route === "challenge";
    var quizContentHydratedEarly = route === "quiz";
    var playgroundEnhancedEarly = route === "playground";
    if (route.indexOf("access_token=") === 0 || route.indexOf("error=") === 0) route = "launch";
    if (route === "challenge") {
      ensureChallengeStyles(doc);
      prepareChallengeActions(doc);
      warmPythonRuntime();
      hydrateChallenge(doc);
    }
    if (route === "quiz") hydrateQuiz(doc);
    function isCurrentRouteDocument() {
      if (!frame || frame.contentDocument !== doc) return false;
      var currentHash = window.location.hash || "#launch";
      var currentRoute = routeKeyFromHash(currentHash);
      var currentParams = new URLSearchParams(currentHash.slice(1));
      var currentAuthCallback = currentParams.has("access_token") ||
        currentParams.has("error") || currentParams.has("error_description") ||
        currentParams.get("type") === "recovery" || currentParams.has("token");
      if (launchViews.indexOf(currentRoute) >= 0 || currentAuthCallback ||
          knownRoutes.indexOf(currentRoute) < 0) {
        currentRoute = "launch";
      }
      return currentRoute === route;
    }
    applyPythonBranding(doc, route);
    if (route === "notifications") addNotificationBackButton(doc);

    doc.defaultView.addEventListener("click", function (event) {
      var target = event.target.closest && event.target.closest("button, a");
      if (!target) return;
      var authHref = target.getAttribute("href");
      if (route === "launch" && authHref && launchViews.indexOf(routeKeyFromHash(authHref)) >= 0) {
        event.preventDefault();
        window.location.hash = authHref;
        return;
      }
      if (route === "learn" && target.dataset.kiteLesson) {
        sessionStorage.setItem("kite.lessonId", target.dataset.kiteLesson);
        if (target.dataset.kitePreview !== "true") {
          recordGuestLesson(doc, target.dataset.kiteLesson, false);
        }
      }
      if (route === "home" && target.getAttribute("data-t") && target.getAttribute("data-t").indexOf("Lesson:") === 0) {
        if (!sessionStorage.getItem("kite.lessonId")) sessionStorage.setItem("kite.lessonId", "python-variables");
        recordGuestLesson(doc, sessionStorage.getItem("kite.lessonId"), false);
      }
      if (route === "lesson" && target.id === "next") {
        var currentLesson = doc.documentElement.kiteLesson;
        if (currentLesson && currentLesson.preview_only) return;
        var activeLesson = sessionStorage.getItem("kite.lessonId") || "python-variables";
        if (token()) {
          api("/api/lessons/" + encodeURIComponent(activeLesson) + "/complete", {}, "POST")
            .then(function () {
              if (typeof window.kiteTrack === "function") window.kiteTrack("lesson_completed", { lesson: activeLesson, guest: false });
              refreshNotificationBadge(doc);
              tell(doc, "Lesson completed. Your learning progress has been saved.", false);
            })
            .catch(function (error) { tell(doc, error.message, true); });
        } else {
          var lessonData = doc.documentElement.kiteLesson;
          recordGuestLesson(doc, activeLesson, true, lessonData && lessonData.xp_reward);
          if (typeof window.kiteTrack === "function") window.kiteTrack("lesson_completed", { lesson: activeLesson, guest: true });
          refreshNotificationBadge(doc);
          tell(doc, "Lesson progress is stored on this device only until you sign in.", false);
        }
      }
      if (route === "launch" && (
        target.textContent.trim() === "Start with a free lesson" ||
        target.textContent.trim() === "Explore Python Lessons" ||
        target.textContent.trim() === "Browse Python Lessons" ||
        target.textContent.trim() === "Continue to your lessons" ||
        target.textContent.trim() === "Continue to your first lesson"
      )) {
        event.preventDefault();
        event.stopImmediatePropagation();
        sessionStorage.setItem("kite.lessonId", "python-variables");
        navigate("learn");
      }
      if (route === "notifications" && target.dataset.id) {
        event.stopImmediatePropagation();
        if (target.dataset.id.indexOf("guest-") === 0) {
          var guestNoticeId = target.dataset.id.slice(6);
          var guestItems = readGuestNotifications();
          var guestNotice = guestItems.find(function (item) { return item.id === guestNoticeId; });
          if (guestNotice) {
            guestNotice.read = true;
            writeGuestNotifications(guestItems);
            hydrateGuestNotifications(doc, doc.documentElement.dataset.kiteNotifCategory || "all");
            if (knownRoutes.indexOf(guestNotice.target_route) >= 0) navigate(guestNotice.target_route);
          }
          return;
        }
        var noticeId = target.dataset.id.replace(/^kite-/, "");
        var notice = (doc.documentElement.kiteNotices || []).find(function (item) {
          return String(item.id) === noticeId;
        });
        api("/api/notifications/" + encodeURIComponent(noticeId) + "/read", {}, "POST")
          .then(function () {
            hydrateNotifications(doc, doc.documentElement.dataset.kiteNotifCategory || "all");
            if (notice && knownRoutes.indexOf(notice.target_route) >= 0) navigate(notice.target_route);
          })
          .catch(function (error) { tell(doc, error.message, true); });
        return;
      }
      if (route === "notifications" && target.dataset.k) {
        event.stopImmediatePropagation();
        var category = target.dataset.k === "u" ? "updates" : target.dataset.k === "r" ? "reminders" : "all";
        doc.documentElement.dataset.kiteNotifCategory = category;
        if (token()) hydrateNotifications(doc, category);
        else hydrateGuestNotifications(doc, category);
      }
      if (route === "notifications" && target.id === "mr") {
        event.stopImmediatePropagation();
        var activeNotifCat = doc.documentElement.dataset.kiteNotifCategory || "all";
        if (!token()) {
          var guestItemsToRead = readGuestNotifications();
          guestItemsToRead.forEach(function (item) { item.read = true; });
          writeGuestNotifications(guestItemsToRead);
          hydrateGuestNotifications(doc, activeNotifCat);
        } else {
          api("/api/notifications/read-all", {}, "POST").then(function () { hydrateNotifications(doc, activeNotifCat); })
            .catch(function (error) { tell(doc, error.message, true); });
        }
        return;
      }
      if (route === "notifications" && target.id === "ca") {
        event.stopImmediatePropagation();
        if (!doc.defaultView.confirm("Clear all notifications? This cannot be undone.")) return;
        var clearCat = doc.documentElement.dataset.kiteNotifCategory || "all";
        if (!token()) {
          writeGuestNotifications([]);
          hydrateGuestNotifications(doc, clearCat);
        } else {
          api("/api/notifications", null, "DELETE").then(function () { hydrateNotifications(doc, clearCat); })
            .catch(function (error) { tell(doc, error.message, true); });
        }
        return;
      }
    }, true);

    doc.defaultView.addEventListener("change", function (event) {
      var target = event.target;
      if (route === "quiz" && target.id === "kite-quiz-select") {
        event.stopImmediatePropagation();
        sessionStorage.setItem("kite.quizId", target.value);
        sessionStorage.setItem(quizEntryModeKey, "runner");
        sessionStorage.setItem(pendingQuizDraftIdKey, target.value);
        sessionStorage.removeItem(pendingQuizSubmissionIdKey);
        sessionStorage.removeItem(pendingQuizAnswersKey);
        sessionStorage.removeItem(pendingQuizIndexKey);
        sessionStorage.removeItem(completedQuizResultKey);
        hydrateQuiz(doc, target.value, true, true);
      }
      if (route === "challenge" && target.id === "kite-challenge-select") {
        event.stopImmediatePropagation();
        sessionStorage.setItem("kite.challengeId", target.value);
        sessionStorage.removeItem(pendingChallengeCodeKey);
        hydrateChallenge(doc, target.value);
      }
    }, true);

    doc.addEventListener("submit", function (event) {
      var form = event.target;
      if (form.matches("form[data-kite-reset]")) return;
      if (form.id === "ef") {
        if (!form.checkValidity() || form.elements.f1.value.trim().length < 2 || !form.elements.f2.value.trim()) return;
        if (!token()) {
          event.preventDefault();
          event.stopImmediatePropagation();
          signInForRoute(route);
          return;
        }
        api("/api/me", { name: form.elements.f1.value.trim() }, "PATCH")
          .catch(function (error) { tell(doc, error.message, true); });
        return;
      }
      if (route === "preferences" && form.elements.e1 && form.elements.e2) {
        if (!form.checkValidity()) return;
        if (!token()) {
          event.preventDefault();
          event.stopImmediatePropagation();
          signInForRoute("preferences");
          return;
        }
        api("/api/me/email", {
          email: form.elements.e1.value.trim(),
          password: form.elements.e2.value
        }, "PATCH").then(function (result) {
          if (result.email) {
            setText(doc, "#a-mail .l", result.email);
            var overlay = doc.getElementById("ov");
            if (overlay) overlay.classList.remove("on");
            tell(doc, "Email address updated.", false);
          } else if (result.message) tell(doc, result.message, false);
        }).catch(function (error) { tell(doc, error.message, true); });
        return;
      }
      if (route === "preferences" && form.elements.p0 && form.elements.p1) {
        if (!form.checkValidity() || (form.elements.p2 && form.elements.p1.value !== form.elements.p2.value)) return;
        if (!token()) {
          event.preventDefault();
          event.stopImmediatePropagation();
          signInForRoute("preferences");
          return;
        }
        api("/api/me/password", {
          current_password: form.elements.p0.value,
          new_password: form.elements.p1.value
        }, "PATCH").then(function () {
          tell(doc, "Password updated.", false);
        }).catch(function (error) { tell(doc, error.message, true); });
        return;
      }
      if (!form.matches("form[data-f]")) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (busy) return;
      var kind = form.getAttribute("data-f");
      if (kind === "up") enhanceRegistrationForm(doc);
      var fields = form.elements;
      var error = doc.getElementById("err");
      if (error) error.textContent = "";
      var operation;
      var ownsAuthDestination = false;
      if (kind === "up") {
        var fullName = fields.nm.value.trim();
        var email = fields.em.value.trim();
        fields.em.value = email;
        var password = fields.pw.value;
        var confirmation = fields.cpw && fields.cpw.value;
        var validationMessage = "";
        if (!fullName) validationMessage = "Enter your full name.";
        else if (!fields.em.checkValidity()) validationMessage = "Enter a valid email address.";
        else if (password.length < 8) validationMessage = "Password must be at least 8 characters.";
        else if (password.length > 128) validationMessage = "Password must be 128 characters or fewer.";
        else if (passwordStrength(password).weak) validationMessage = "Choose a stronger password with a mix of character types.";
        else if (!confirmation) validationMessage = "Confirm your password.";
        else if (password !== confirmation) validationMessage = "Passwords do not match.";
        if (validationMessage) {
          tell(doc, validationMessage, true);
          return;
        }
        if (!sessionStorage.getItem(authDestinationKey)) {
          sessionStorage.setItem(authDestinationKey, "home");
          ownsAuthDestination = true;
        }
        var rememberRegistration = rememberChoice(doc, form);
        sessionStorage.setItem(rememberMeKey, String(rememberRegistration));
        operation = api("/api/auth/register", {
          name: fullName, email: email, password: password, remember_me: rememberRegistration
        });
      }
      else if (kind === "in") {
        var loginEmail = fields.em.value.trim();
        if (!loginEmail) {
          tell(doc, "Enter your email address.", true);
          fields.em.focus();
          return;
        }
        if (!fields.em.checkValidity()) {
          tell(doc, "Enter a valid email address.", true);
          fields.em.focus();
          return;
        }
        if (!fields.pw.value) {
          tell(doc, "Enter your password.", true);
          fields.pw.focus();
          return;
        }
        var rememberLogin = rememberChoice(doc, form);
        sessionStorage.setItem(rememberMeKey, String(rememberLogin));
        operation = api("/api/auth/login", {
          email: loginEmail, password: fields.pw.value, remember_me: rememberLogin
        });
      }
      else if (kind === "rs") {
        if (!fields.em.value.trim()) {
          tell(doc, "Enter the email address for your account.", true);
          fields.em.focus();
          return;
        }
        if (!fields.em.checkValidity()) {
          tell(doc, "Enter a valid email address.", true);
          fields.em.focus();
          return;
        }
        if (!window.crypto || !window.crypto.subtle) {
          tell(doc, "Secure password recovery is unavailable in this browser.", true);
          return;
        }
        var recoveryRandom = new Uint8Array(32);
        window.crypto.getRandomValues(recoveryRandom);
        var recoveryVerifier = base64UrlEncode(recoveryRandom);
        sessionStorage.setItem(recoveryVerifierKey, recoveryVerifier);
        operation = window.crypto.subtle.digest("SHA-256", new TextEncoder().encode(recoveryVerifier))
          .then(function (digest) {
            return api("/api/auth/password-reset", {
              email: fields.em.value.trim(),
              code_challenge: base64UrlEncode(digest),
              code_challenge_method: "s256"
            });
          })
          .catch(function (error) {
            sessionStorage.removeItem(recoveryVerifierKey);
            throw error;
          });
      }
      else return;
      var submit = form.querySelector('button[type="submit"]');
      var submitLabel = submit ? submit.textContent : "";
      busy = true;
      if (submit) {
        submit.disabled = true;
        submit.textContent = kind === "rs" ? "Sending email…" :
          kind === "up" ? "Creating account…" : "Signing in…";
      }
      form.setAttribute("aria-busy", "true");
      operation.then(function (data) {
        if (data.user) {
          completeAuthentication(doc, data, "home");
        } else if (kind === "up") {
          sessionStorage.setItem("kite.pendingVerificationEmail", fields.em.value.trim());
          showVerificationPending(doc, fields.em.value.trim());
        } else tell(doc, data.message || "If that address has an account, you will receive instructions shortly.", false);
      }).catch(function (error) {
        if (ownsAuthDestination) sessionStorage.removeItem(authDestinationKey);
        tell(doc, friendlyAuthMessage(error, kind), true);
      })
        .finally(function () {
          busy = false;
          if (submit && submit.isConnected) {
            submit.disabled = false;
            submit.textContent = submitLabel;
            form.removeAttribute("aria-busy");
          }
        });
    }, true);

    doc.addEventListener("click", function (event) {
      var target = event.target.closest("button, a");
      if (!target) return;
      if (target.hasAttribute("data-kite-resend-verification")) {
        event.preventDefault();
        event.stopImmediatePropagation();
        if (busy) return;
        var verification = doc.documentElement.kiteVerificationView;
        if (!verification) return;
        var resendButton = target;
        var resendLabel = resendButton.textContent;
        busy = true;
        resendButton.disabled = true;
        resendButton.textContent = "Sending email…";
        api("/api/auth/resend-verification", { email: verification.email })
          .then(function (data) { tell(doc, data.message, false); })
          .catch(function (error) { tell(doc, friendlyAuthMessage(error, "verify"), true); })
          .finally(function () {
            busy = false;
            if (resendButton.isConnected) {
              resendButton.disabled = false;
              resendButton.textContent = resendLabel;
            }
          });
        return;
      }
      if (target.hasAttribute("data-kite-change-registration")) {
        event.preventDefault();
        event.stopImmediatePropagation();
        restoreRegistrationView(doc);
        return;
      }
      if (target.hasAttribute("data-kite-back-sign-in")) {
        event.preventDefault();
        event.stopImmediatePropagation();
        var pendingEmail = doc.documentElement.kiteVerificationView &&
          doc.documentElement.kiteVerificationView.email;
        restoreRegistrationView(doc);
        var fillLoginEmail = function () {
          var emailInput = doc.querySelector('form[data-f="in"] input[name="em"]');
          if (emailInput) {
            emailInput.value = pendingEmail;
            emailInput.focus();
          }
        };
        if (pendingEmail) doc.defaultView.addEventListener("hashchange", fillLoginEmail, { once: true });
        navigate("log-in");
        if (pendingEmail) setTimeout(fillLoginEmail, 50);
        return;
      }
      if (target.hasAttribute("data-kite-import-guest")) {
        event.preventDefault();
        event.stopImmediatePropagation();
        importGuestProgress(doc, target, route);
        return;
      }
      if (doc.defaultView.parent.location.hash === "#about" && (target.id === "b-terms" || target.id === "b-priv" || target.id === "b-con")) {
        event.preventDefault();
        event.stopImmediatePropagation();
        renderLegalPage(doc, target.id, target);
        return;
      }
      if (target.getAttribute("data-a") === "google") {
        event.preventDefault();
        event.stopImmediatePropagation();
        if (busy) return;
        var googleButton = target;
        var googleText = googleButton.querySelector("span:not(.ic)");
        var googleLabel = googleText ? googleText.textContent : "";
        busy = true;
        googleButton.disabled = true;
        googleButton.setAttribute("aria-busy", "true");
        if (googleText) googleText.textContent = "Connecting…";
        startGoogleSignIn(doc, target.closest("form")).catch(function (error) {
          tell(doc, friendlyAuthMessage(error, "google"), true);
        }).finally(function () {
          busy = false;
          if (googleButton.isConnected) {
            googleButton.disabled = false;
            googleButton.removeAttribute("aria-busy");
            if (googleText) googleText.textContent = googleLabel;
          }
        });
        return;
      }
      if (target.getAttribute("data-a") === "out" || target.getAttribute("data-t") === "Log out") {
        event.preventDefault();
        event.stopImmediatePropagation();
        logOut(doc);
        return;
      }
      if (route === "profile" && (target.id === "lo" || target.id === "m-out")) {
        event.preventDefault();
        event.stopImmediatePropagation();
        logOut(doc);
        return;
      }
      if (route === "profile" && target.id === "m-edit") {
        setTimeout(function () {
          var input = doc.getElementById("f1");
          var name = doc.documentElement.dataset.kiteName;
          if (input && name) input.value = name;
        }, 0);
      }
      if (route === "profile" && target.id === "m-act") {
        setTimeout(function () { hydrateProfilePanel(doc, "activity"); }, 0);
      }
      if (route === "profile" && target.id === "m-ach") {
        setTimeout(function () { hydrateProfilePanel(doc, "achievements"); }, 0);
        return;
      }
      if (route === "preferences" && ["light", "dark", "system"].indexOf(target.dataset.v) >= 0) {
        var selectedTheme = target.dataset.v;
        var shellRoot = parent.document.documentElement;
        if (selectedTheme === "system") {
          shellRoot.removeAttribute("data-theme");
          doc.documentElement.removeAttribute("data-theme");
        } else {
          shellRoot.setAttribute("data-theme", selectedTheme);
          doc.documentElement.setAttribute("data-theme", selectedTheme);
        }
        try {
          var settings = JSON.parse(parent.localStorage.getItem("kiteset") || "{}");
          settings.theme = selectedTheme;
          parent.localStorage.setItem("kiteset", JSON.stringify(settings));
        } catch (error) {
          console.error("Could not save Kite theme preference locally.", error);
        }
        if (token()) {
          api("/api/settings", { theme: selectedTheme }, "PATCH")
            .catch(function (error) { tell(doc, error.message, true); });
        }
      }
      if (route === "playground" && target.id === "run") {
        event.preventDefault();
        event.stopImmediatePropagation();
        var editor = doc.getElementById("code");
        var output = doc.getElementById("out");
        if (!editor || !output) {
          tell(doc, "The Python editor is unavailable. Reload the Playground and try again.", true);
          return;
        }
        var submittedCode = editor.value;
        if (!submittedCode.trim()) {
          output.textContent = "Enter Python code before running.";
          output.classList.add("err");
          output.removeAttribute("aria-busy");
          sessionStorage.setItem(playgroundOutputKey, output.textContent);
          tell(doc, "Enter Python code before running.", true);
          return;
        }
        if (activePlaygroundRun) return;
        var runState = {
          doc: doc,
          cancelled: false,
          workerRun: null
        };
        activePlaygroundRun = runState;
        runState.workerRun = startPythonWorker([submittedCode], function (status) {
          if (activePlaygroundRun !== runState || runState.cancelled) return;
          output.textContent = status;
          sessionStorage.setItem(playgroundOutputKey, status);
        });
        var stopButton = doc.getElementById("kite-stop");
        var resetDuringRun = doc.getElementById("reset");
        var clearDuringRun = doc.getElementById("kite-clear-console");
        if (stopButton) {
          stopButton.hidden = false;
          stopButton.style.display = "flex";
          stopButton.disabled = false;
          stopButton.textContent = "Stop";
        }
        target.hidden = true;
        target.style.display = "none";
        target.disabled = true;
        output.classList.remove("err");
        output.setAttribute("aria-busy", "true");
        output.textContent = "Starting Python runtime…";
        sessionStorage.setItem(playgroundOutputKey, output.textContent);
        if (clearDuringRun) clearDuringRun.disabled = true;
        runState.workerRun.promise.then(function (results) {
          if (runState.resetRequested) return;
          if (runState.cancelled) output.textContent = "Execution stopped.";
          else {
            var result = results[0];
            var outputParts = [];
            if (result.stdout) outputParts.push(result.stdout);
            if (result.stderr) outputParts.push("stderr:\n" + result.stderr);
            if (result.error) outputParts.push("Execution failed: " + result.error);
            else outputParts.push(outputParts.length
              ? "Execution completed."
              : "Execution completed with no output.");
            output.textContent = outputParts.join("\n\n");
            output.classList.toggle("err", Boolean(result.error));
            api("/api/playground/result", { error: Boolean(result.error) })
              .catch(function (error) { console.warn("Could not save Playground error progress.", error); });
          }
          sessionStorage.setItem(playgroundOutputKey, output.textContent);
        }).catch(function (error) {
          if (runState.resetRequested) return;
          output.textContent = runState.cancelled ? "Execution stopped." : error.message;
          output.classList.toggle("err", !runState.cancelled);
          sessionStorage.setItem(playgroundOutputKey, output.textContent);
        }).finally(function () {
          if (activePlaygroundRun === runState) activePlaygroundRun = null;
          if (runState.resetRequested) {
            output.textContent = "Run code to see output.";
            output.classList.remove("err");
            sessionStorage.setItem(playgroundOutputKey, output.textContent);
          }
          output.removeAttribute("aria-busy");
          target.hidden = false;
          target.style.display = "flex";
          target.disabled = false;
          if (clearDuringRun) clearDuringRun.disabled = false;
          if (stopButton) {
            stopButton.hidden = true;
            stopButton.style.display = "none";
            stopButton.disabled = false;
            stopButton.textContent = "Stop";
          }
        });
      }
      if (route === "playground" && target.id === "reset") {
        event.preventDefault();
        event.stopImmediatePropagation();
        var resetEditor = doc.getElementById("code");
        if (resetEditor && resetEditor.value !== resetEditor.defaultValue &&
            !doc.defaultView.confirm("Reset the editor to its starter code?")) {
          return;
        }
        var currentRun = activePlaygroundRun;
        if (currentRun && currentRun.doc === doc) {
          currentRun.cancelled = true;
          currentRun.resetRequested = true;
          if (currentRun.workerRun) currentRun.workerRun.cancel();
        }
        if (resetEditor) {
          resetEditor.value = resetEditor.defaultValue;
          resetEditor.dispatchEvent(new doc.defaultView.Event("input", { bubbles: true }));
        }
        var resetOutput = doc.getElementById("out");
        if (resetOutput) {
          resetOutput.textContent = "Run code to see output.";
          resetOutput.classList.remove("err");
          resetOutput.removeAttribute("aria-busy");
          sessionStorage.setItem(playgroundOutputKey, resetOutput.textContent);
        }
        var resetRunButton = doc.getElementById("run");
        if (resetRunButton) {
          resetRunButton.hidden = false;
          resetRunButton.style.display = "flex";
          resetRunButton.disabled = Boolean(currentRun && currentRun.doc === doc);
        }
        var resetStopButton = doc.getElementById("kite-stop");
        if (resetStopButton) {
          resetStopButton.hidden = true;
          resetStopButton.style.display = "none";
          resetStopButton.disabled = false;
          resetStopButton.textContent = "Stop";
        }
        var resetClearButton = doc.getElementById("kite-clear-console");
        if (resetClearButton) resetClearButton.disabled = false;
        tell(doc, "Code reset.", false);
        return;
      }
      if (route === "challenge" && target.id === "run") {
        event.preventDefault();
        event.stopImmediatePropagation();
        var challenge = doc.documentElement.kiteChallenge;
        var challengeId = challenge ? challenge.id : (sessionStorage.getItem("kite.challengeId") || "hello-world");
        var editor = doc.getElementById("ed");
        var results = doc.getElementById("res");
        if (!editor || !results) return;
        var emptyState = doc.getElementById("kite-challenge-empty");
        if (!challenge || !Array.isArray(challenge.tests) || !challenge.tests.length) {
          setText(doc, "#tc", "Tests unavailable");
          if (emptyState) emptyState.hidden = true;
          var unavailable = doc.createElement("li");
          unavailable.className = "f";
          unavailable.textContent = "Challenge tests are unavailable. Reload and try again.";
          results.replaceChildren(unavailable);
          return;
        }
        results.textContent = "";
        if (emptyState) {
          emptyState.hidden = false;
          emptyState.textContent = "Running your code and checking each test…";
        }
        setText(doc, "#tc", "Running tests...");
        var code = editor.value;
        var tests = challenge.tests.map(function (prelude) { return (prelude ? prelude + "\n" : "") + code; });
        startPythonWorker(tests).promise.then(function (executionResults) {
          return api("/api/challenges/" + encodeURIComponent(challengeId) + "/submit", {
            results: executionResults
          });
        }).then(function (result) {
          var passed = result.results.filter(function (item) { return item.passed; }).length;
          var totalTests = result.results.length;
          setText(doc, "#tc", passed + " / " + totalTests);
          if (emptyState) emptyState.hidden = true;
          var summaryLine = doc.createElement("li");
          summaryLine.className = "kite-challenge-result-summary " + (result.passed ? "is-pass" : "is-fail");
          summaryLine.textContent = result.passed
            ? "✓ All " + totalTests + " " + (totalTests === 1 ? "test" : "tests") + " passed! Great work."
            : passed + " of " + totalTests + " " + (totalTests === 1 ? "test" : "tests") + " passed — check the details below and try again.";
          results.appendChild(summaryLine);
          result.results.forEach(function (item, index) {
            var line = doc.createElement("li");
            line.className = item.passed ? "p" : "f";
            var title = doc.createElement("strong");
            title.className = "kite-challenge-result-title";
            title.textContent = (item.passed ? "✓ " : "✕ ") + "Test " + (index + 1) + " · " + (item.passed ? "Passed" : "Needs another try");
            line.appendChild(title);
            if (item.stdout) {
              var output = doc.createElement("pre");
              output.className = "kite-challenge-result-output";
              output.textContent = item.stdout;
              line.appendChild(output);
            }
            if (item.stderr || item.error) {
              var errorOutput = doc.createElement("pre");
              errorOutput.className = "kite-challenge-result-output error";
              errorOutput.textContent = item.stderr || item.error;
              line.appendChild(errorOutput);
            }
            if (!item.stdout && !item.stderr && !item.error) {
              var note = doc.createElement("span");
              note.textContent = item.passed ? "All expected output matched." : "The expected output did not match.";
              line.appendChild(note);
            }
            results.appendChild(line);
          });
          if (result.passed) {
            if (challenge) challenge.solved = true;
            var solvedPill = doc.getElementById("kite-challenge-solved-pill");
            if (solvedPill) {
              solvedPill.className = "kite-challenge-status-pill is-solved";
              solvedPill.textContent = "✓ Solved";
            }
            if (result.guest) {
              markGuestChallengeSolved(challengeId);
              if (guestNotificationsEnabled()) {
                recordGuestNotification(
                  "challenge-completed:" + challengeId,
                  "Coding challenge complete",
                  "You passed " + challenge.title + ". Your result is saved on this device.",
                  "challenge",
                  "learning"
                );
              }
            }
            if (typeof window.kiteTrack === "function") {
              window.kiteTrack("challenge_passed", { challenge: challengeId, guest: Boolean(result.guest) });
            }
            refreshNotificationBadge(doc);
            setText(doc, "#wt", result.guest ? "Challenge passed!" : "Challenge complete!");
            setText(doc, "#wp", result.guest ? "Guest attempt · 0 XP" : (result.xp_awarded ? "+" + result.xp_awarded + " XP" : "Solved!"));
            setText(doc, "#wtot", result.guest
              ? "Sign in to earn XP, save your progress, and unlock trophies."
              : "Total: " + result.total_xp + " XP");
            var winTrophiesBtn = doc.getElementById("win-trophies");
            if (winTrophiesBtn) {
              winTrophiesBtn.textContent = result.guest ? "Sign in for XP & trophies" : "View trophies";
              winTrophiesBtn.onclick = function () {
                var winEl = doc.getElementById("win");
                if (winEl) {
                  winEl.classList.remove("on");
                  winEl.setAttribute("aria-hidden", "true");
                }
                if (result.guest) signInForRoute("challenge");
                else navigate("progress");
              };
            }
            var win = doc.getElementById("win");
            if (win) {
              win.setAttribute("aria-hidden", "false");
              win.classList.add("on");
              var nextBtn = doc.getElementById("nx");
              if (nextBtn) setTimeout(function () { nextBtn.focus(); }, 60);
            }
          }
        }).catch(function (error) {
          setText(doc, "#tc", "Run failed");
          if (emptyState) emptyState.hidden = true;
          var failure = doc.createElement("li");
          failure.className = "f";
          failure.textContent = error.message || "The challenge could not be run. Try again.";
          results.replaceChildren(failure);
        });
        return;
      }
      if (route === "quiz" && target.classList.contains("opt")) {
        event.preventDefault();
        event.stopImmediatePropagation();
        var quizState = doc.documentElement.kiteQuizState;
        var choiceIndex = quizState ? quizState.index : quizQuestionIndex(doc);
        if (quizState && choiceIndex >= 0) {
          var selectedAnswer = Number(target.dataset.k);
          if (quizState.answers[choiceIndex] !== selectedAnswer) {
            sessionStorage.removeItem(pendingQuizSubmissionIdKey);
          }
          quizState.answers[choiceIndex] = selectedAnswer;
          sessionStorage.setItem(quizEntryModeKey, "runner");
          saveQuizDraft(quizState, doc);
          renderQuizQuestion(doc, quizState);
        }
        return;
      }
      if (route === "quiz" && target.id === "pv") {
        event.preventDefault();
        event.stopImmediatePropagation();
        var previousQuizState = doc.documentElement.kiteQuizState;
        if (previousQuizState && previousQuizState.index > 0) {
          previousQuizState.index -= 1;
          saveQuizDraft(previousQuizState, doc);
          renderQuizQuestion(doc, previousQuizState);
        }
        return;
      }
      if (route === "quiz" && target.id === "nx") {
        event.preventDefault();
        event.stopImmediatePropagation();
        var quizState = doc.documentElement.kiteQuizState;
        if (!quizState) return;
        if (quizState.index < quizState.questions.length - 1) {
          if (!Number.isInteger(quizState.answers[quizState.index])) return;
          quizState.index += 1;
          saveQuizDraft(quizState, doc);
          renderQuizQuestion(doc, quizState);
          return;
        }
        var unanswered = [];
        var invalidAnswer = quizState.answers.length !== quizState.questions.length;
        quizState.questions.forEach(function (question, index) {
          var answer = quizState.answers[index];
          if (answer === null || answer === undefined) {
            unanswered.push(index + 1);
          } else if (!Number.isInteger(answer) || answer < 0 ||
              answer >= question.options.length) {
            invalidAnswer = true;
          }
        });
        if (invalidAnswer) {
          tell(doc, "Some saved answers are invalid. Review the quiz before submitting.", true);
          return;
        }
        sessionStorage.setItem("kite.quizId", quizState.id);
        sessionStorage.setItem(pendingQuizDraftIdKey, quizState.id);
        sessionStorage.setItem(pendingQuizAnswersKey, JSON.stringify(quizState.answers));
        var win = doc.defaultView;
        var confirmation = unanswered.length
          ? "Questions " + unanswered.join(", ") +
            " are unanswered and will be marked incorrect. Submit anyway?"
          : "Submit this quiz and view your score and explanations?";
        if (win && typeof win.confirm === "function" && !win.confirm(confirmation)) return;
        var submissionId = sessionStorage.getItem(pendingQuizSubmissionIdKey) ||
          newQuizSubmissionId(doc);
        sessionStorage.setItem(pendingQuizSubmissionIdKey, submissionId);
        saveQuizDraft(quizState, doc);
        var submitLabel = target.textContent;
        target.disabled = true;
        target.textContent = "Submitting…";
        target.setAttribute("aria-busy", "true");
        var validation = doc.getElementById("kite-quiz-validation");
        if (validation) validation.textContent = "Submitting your answers…";
        var submitPath = "/api/quizzes/" + encodeURIComponent(quizState.id) + "/submit";
        var lessonContext = readLessonQuizContext();
        if (lessonContext) {
          submitPath += "?lesson_id=" + encodeURIComponent(lessonContext.lessonId);
        }
        api(submitPath, {
          answers: quizState.answers.map(function (answer) {
            return Number.isInteger(answer) ? answer : -1;
          }),
          submission_id: submissionId
        }).then(function (result) {
          if (result.guest) {
            storeGuestQuizAttempt(quizState.id, result);
            if (guestNotificationsEnabled()) {
              recordGuestNotification(
                "quiz-result:" + quizState.id + ":" + submissionId,
                "Quiz result saved",
                "You scored " + result.score + "/" + result.total + " (" + result.percentage + "%).",
                "quiz",
                "learning"
              );
            }
          }
          removeQuizDraft(quizState.id);
          if (validation) validation.textContent = "";
          target.removeAttribute("aria-busy");
          sessionStorage.setItem(completedQuizResultKey, JSON.stringify({ id: quizState.id, result: result }));
          renderQuizResult(doc, quizState, result);
          if (typeof window.kiteTrack === "function") {
            window.kiteTrack("quiz_submitted", { quiz: quizState.id, passed: Boolean(result.passed), guest: Boolean(result.guest) });
          }
          refreshNotificationBadge(doc);
          tell(doc, result.guest ? "Quiz result saved on this device." :
            "Quiz score saved." + (result.xp_awarded ? " +" + result.xp_awarded + " XP." : ""), false);
        }).catch(function (error) {
          var submitError = error.status ? error.message :
            "A network problem interrupted submission. Check your connection and retry.";
          target.disabled = false;
          target.textContent = submitLabel;
          target.removeAttribute("aria-busy");
          if (validation) {
            validation.textContent = "Your answers were not submitted. " +
              submitError + " You can retry without losing your answers.";
          }
          tell(doc, submitError, true);
        });
        return;
      }
      if (route === "leaderboard" && /^t-[wma]$/.test(target.id)) {
        var period = target.id === "t-m" ? "month" : target.id === "t-a" ? "all" : "week";
        Array.prototype.forEach.call(doc.querySelectorAll("[data-k]"), function (tab) {
          var on = tab.id === target.id;
          tab.setAttribute("aria-selected", String(on));
          tab.tabIndex = on ? 0 : -1;
        });
        setTimeout(function () { hydrateLeaderboard(doc, period); }, 0);
      }
      if (route === "progress" && (target.id === "t-progress" || target.id === "t-ach" || target.id === "t-stats" || target.id === "va")) {
        setTimeout(function () {
          if (doc.documentElement.kiteProgressData) {
            applyProgressView(doc, doc.documentElement.kiteProgressData);
          } else {
            hydrateProgress(doc, routeUser);
          }
        }, 0);
      }
      if (route === "progress" && target.hasAttribute("data-b")) {
        setTimeout(function () {
          var liveData = doc.documentElement.kiteProgressData;
          var data = doc.documentElement.dataset.kiteAchievements;
          var earned = data ? JSON.parse(data) : [];
          var index = Number(target.getAttribute("data-b"));
          var catalog = liveData && Array.isArray(liveData.achievement_catalog) ? liveData.achievement_catalog : [];
          var item = catalog[index];
          var badgeTitle = (item && item.name) || (doc.getElementById("bn") ? doc.getElementById("bn").textContent : "");
          var isEarned = isAchievementPreview() || earned.indexOf(badgeTitle) >= 0 || Boolean(item && item.earned);
          var artHost = doc.getElementById("bsv");
          if (artHost && doc.defaultView && typeof doc.defaultView.kiteBadgeSvg === "function") {
            artHost.innerHTML = doc.defaultView.kiteBadgeSvg(index, isEarned);
          }
          var badgeSvg = doc.querySelector("#bsv svg");
          addAchievementArtwork(doc, badgeSvg, index);
          if (isAchievementPreview()) applyAchievementPreviewArtwork(badgeSvg, index);
          if (item && item.description) setText(doc, "#bd", item.description);
          var status = doc.getElementById("bs");
          if (status) {
            status.textContent = isAchievementPreview() ? "Preview earned" : (isEarned ? "✓ Earned" : "Locked");
            status.className = "pill" + (isEarned ? " ok" : "");
          }
          var progBox = doc.getElementById("bp");
          if (progBox) {
            var info = !isEarned && item ? achievementProgressInfo(liveData, item.id) : null;
            if (info) {
              progBox.hidden = false;
              progBox.textContent = "";
              var plabel = doc.createElement("div");
              plabel.textContent = info.label;
              progBox.appendChild(plabel);
              if (info.target > 1 || info.current > 0) {
                var pbar = doc.createElement("div");
                pbar.className = "badge-prog-bar";
                var pfill = doc.createElement("i");
                pfill.style.width = Math.round(info.current / info.target * 100) + "%";
                pbar.appendChild(pfill);
                progBox.appendChild(pbar);
              }
            } else {
              progBox.hidden = true;
              progBox.textContent = "";
            }
          }
        }, 0);
      }
      if (route === "preferences" && target.id === "sw") {
        event.preventDefault();
        event.stopImmediatePropagation();
        var previous = target.getAttribute("aria-checked") === "true";
        var enabled = !previous;
        target.setAttribute("aria-checked", String(enabled));
        saveNotificationPreference(enabled);
        if (!token()) return;
        api("/api/settings", { notifications: enabled }, "PATCH").catch(function (error) {
          target.setAttribute("aria-checked", String(previous));
          saveNotificationPreference(previous);
          tell(doc, error.message, true);
        });
      }
    }, true);

    function hydrateRouteData(me) {
      routeUser = me;
      hydrateShellUser(doc, me);
      syncNotificationCenter(doc, me, route);
      if (route === "preferences") addSubscriptionSection(doc);
      if (route === "preferences") hydratePreferences(doc);
      if (route === "home") hydrateHome(doc, me);
      if (route === "learn" && !lessonContentHydratedEarly) hydrateLearn(doc);
      if (route === "lesson" && !lessonContentHydratedEarly) hydrateLesson(doc);
      if (route === "playground" && !playgroundEnhancedEarly) {
        enhancePlayground(doc);
      }
      if (route === "challenge" && !challengeContentHydratedEarly) hydrateChallenge(doc);
      if (route === "quiz" && !quizContentHydratedEarly) hydrateQuiz(doc);
      if (route === "progress") hydrateProgress(doc, me);
      if (route === "leaderboard") hydrateLeaderboard(doc, "week");
      if (route === "notifications") {
        if (token()) hydrateNotifications(doc, "all");
        else hydrateGuestNotifications(doc, "all");
      }
      if (route === "profile") {
        hydrateProfile(doc, me);
      }
      if (route === "profile" && me) {
        try {
          var profile = JSON.parse(parent.localStorage.getItem("kiteprof") || "{}");
          profile.name = me.name;
          if (!profile.nick) profile.nick = me.name.split(" ")[0];
          parent.localStorage.setItem("kiteprof", JSON.stringify(profile));
        } catch (error) { console.error("Could not synchronize the local Kite profile.", error); }
      }
    }

    if (route === "launch") {
      function syncLaunchSubroute() {
        if (frame.contentDocument !== doc) return;
        var subrouteHash = window.location.hash || "#launch";
        var subroute = routeKeyFromHash(subrouteHash);
        if (launchViews.indexOf(subroute) >= 0 && doc.defaultView.location.hash !== subrouteHash) {
          doc.defaultView.location.hash = subrouteHash;
        }
      }
      window.addEventListener("hashchange", syncLaunchSubroute);
      syncLaunchSubroute();
      watchRegistrationForm(doc);
      if (handleAuthCallback(doc)) return;
      if (!resetToken() &&
          (sessionStorage.getItem(authModeKey) === "login" ||
           sessionStorage.getItem(subscriptionReturnKey) === "preferences")) {
        sessionStorage.removeItem(authModeKey);
        navigate("log-in");
      }
      var passwordResetCredential = resetToken();
      var callbackType = new URLSearchParams(window.location.hash.slice(1)).get("type") ||
        new URLSearchParams(window.location.hash.slice(1)
          .replace(/^reset(?:[?#&])?/i, "").replace(/[?#]/g, "&")).get("type");
      if (passwordResetCredential) {
        sessionStorage.setItem(recoveryTokenKey, passwordResetCredential);
        cleanAuthCallbackUrl();
        showPasswordReset(doc, passwordResetCredential);
      } else if (sessionStorage.getItem(recoveryErrorKey)) {
        var recoveryError = sessionStorage.getItem(recoveryErrorKey);
        sessionStorage.removeItem(recoveryErrorKey);
        cleanAuthCallbackUrl();
        tell(doc, recoveryError, true);
      } else if (callbackType === "recovery") {
        cleanAuthCallbackUrl();
        navigate("reset");
        setTimeout(function () {
          tell(doc, "This password-reset link is invalid or expired. Request a new one and try again.", true);
        }, 0);
      }
    }

      if (route !== "launch" && extractAuthCallbackParams().hasAny() && handleAuthCallback(doc)) return;
      if (route === "home") prepareHomeLoading(doc);
    if (route === "lesson") hydrateLesson(doc);
    if (route === "learn") hydrateLearn(doc);
    if (route === "playground") enhancePlayground(doc);
    sessionReady.then(function (restoredUser) {
      if (!isCurrentRouteDocument()) return;
      if (route === "launch") {
        var resetCredential = resetToken();
        var callbackType = new URLSearchParams(window.location.hash.slice(1)).get("type");
        if (resetCredential || callbackType === "recovery") return;
        if (restoredUser) {
          hydrateShellUser(doc, restoredUser);
          showSignedIn(doc, restoredUser.name);
        }
        return;
      }
      hydrateRouteData(restoredUser);
    }).catch(function (error) {
      if (!isCurrentRouteDocument()) return;
      if (route === "home") {
        showHomeUnavailable(doc, error);
      } else if (route !== "launch") {
        tell(doc, "Kite couldn't confirm your saved session. Your account and learning data have not been loaded.", true);
      } else if (error.status !== 404) {
        tell(doc, "Kite couldn't confirm your saved session. Check your connection and try again.", true);
      }
    });
    ["b-terms", "b-priv", "b-con"].forEach(function (id) {
      var button = doc.getElementById(id);
      if (!button) return;
      button.onclick = function (event) {
        event.preventDefault();
        event.stopPropagation();
        renderLegalPage(doc, id, button);
      };
    });
  }
  function bind() {
    if (!frame) return;
    function syncAuthSubroute() {
      var hashValue = window.location.hash || "";
      var subroute = routeKeyFromHash(hashValue);
      if (launchViews.indexOf(subroute) < 0 || !frame.contentWindow) return;
      if (frame.contentWindow.location.hash !== hashValue) {
        frame.contentWindow.location.hash = hashValue;
      }
    }
    window.kiteInstallFrameDocument = function (routeName) {
      var doc = frame.contentDocument;
      if (!doc || !doc.body || doc.body.getAttribute("data-kite-screen") !== routeName) return;
      install(doc);
      syncAuthSubroute();
    };
    if (window.kitePendingFrameRoute) {
      var pendingRoute = window.kitePendingFrameRoute;
      window.kitePendingFrameRoute = null;
      window.kiteInstallFrameDocument(pendingRoute);
    }
    frame.addEventListener("load", function () {
      try {
        install(frame.contentDocument);
        syncAuthSubroute();
        frame.style.opacity = "1";
      } catch (error) {
        console.error("Kite bridge could not attach.", error);
      }
    });
    window.addEventListener("hashchange", syncAuthSubroute);
    try { if (frame.contentDocument && frame.contentDocument.readyState === "complete") install(frame.contentDocument); } catch (error) { console.error("Kite bridge could not attach.", error); }
  }
  ensureMoreMenuActions();
  syncPlansNavigationVisibility();
  setMoreMenuAuthState(null);
  document.addEventListener("click", function (event) {
    var signIn = event.target.closest && event.target.closest("#pn button.kite-menu-sign-in, #desk-nav button.kite-menu-sign-in");
    if (signIn) {
      event.preventDefault();
      event.stopImmediatePropagation();
      sessionStorage.removeItem(authDestinationKey);
      sessionStorage.removeItem(subscriptionReturnKey);
      sessionStorage.setItem(authModeKey, "login");
      navigate("log-in");
      return;
    }
    var exitGuest = event.target.closest && event.target.closest("#pn button.kite-menu-exit-guest, #desk-nav button.kite-menu-exit-guest");
    if (exitGuest) {
      event.preventDefault();
      event.stopImmediatePropagation();
      sessionStorage.removeItem(authModeKey);
      sessionStorage.removeItem(authDestinationKey);
      sessionStorage.removeItem(subscriptionReturnKey);
      clearAuthTokens();
      hydrateShellUser(frame && frame.contentDocument, null);
      navigate("welcome");
      return;
    }
    var target = event.target.closest && event.target.closest("#pn button.out, #desk-nav button.out");
    if (!target) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    logOut(frame && frame.contentDocument);
  }, true);
  bind();
}());
