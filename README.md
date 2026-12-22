# Learn Python with Kite

Kite is a browser-based Python learning app. The web application and API use
JavaScript and Next.js; Vercel hosts the app, and Supabase provides PostgreSQL
and authentication. Python code entered by a learner runs locally in a Web
Worker using Pyodide/WebAssembly. There is no Python API server or remote code
execution service.

## Architecture

- `web/` is the Next.js App Router application and is the Vercel project root.
- `web/app/api/` contains the JavaScript API for authentication, learning
  progress, quizzes, subscriptions, notifications, and payment callbacks.
- API handlers connect to Supabase PostgreSQL from the server with the
  restricted `kite_runtime` database role. Supabase Auth manages identities.
- The pinned Pyodide package is copied to Vercel static assets during build.
  Learner code is not sent to the API. Challenge output is submitted to save
  results; challenge completion is client-reported and is not tamper-proof.
- The Capacitor configuration packages the same web app for Android.

## Local development

Use Node.js 20.9 or newer:

```sh
cd web
npm ci
cp .env.example .env.local
npm run dev
```

The interface can load without backend credentials. API-backed features need
the server-side Supabase settings in `web/.env.local`. Never expose
`SUPABASE_DB_URL` or `SUPABASE_SERVICE_ROLE_KEY` with a `NEXT_PUBLIC_` prefix.
Guest lessons are bundled in `web/data/lessons.json`; module, quiz, and
challenge metadata is in `web/data/curriculum.json`. Guests can browse lessons
without Supabase. Seeding copies lessons into PostgreSQL for signed-in
accounts and database-backed progress. Plan choices are bundled in
`web/data/plans.json`, so the tiers remain visible without Supabase; checkout
requires the database and a configured payment provider.

## Vercel and Supabase setup

1. Import the repository into Vercel and set the project Root Directory to
   `web`. Vercel's Git integration builds the Next.js app; no separate backend
   host is used.
2. Configure Supabase Auth and PostgreSQL. Apply
   `migrations/20261115_application_schema.sql`,
   `migrations/20261116_subscription_payments.sql`,
   `migrations/20261208_api_rate_limits.sql`,
   `migrations/20261209_runtime_privileges.sql`,
   `migrations/20261210_notification_deliveries.sql`,
   `migrations/20261213_learning_example_quality.sql`, and
   `migrations/20261222_production_hardening.sql` using a trusted database
   owner/migration connection. Provision `kite_runtime` first with
   `migrations/bootstrap_runtime_role.psql`. Do not run schema changes from a
   Vercel function.
3. Configure the Vercel environment using `web/.env.example` as a checklist.
   Use the Supabase transaction pooler URL and the restricted
   `kite_runtime.<PROJECT_REF>` role for `SUPABASE_DB_URL`.
4. With `MIGRATION_DATABASE_URL` set locally to a trusted migration connection,
   run `npm run db:seed --prefix web` to insert missing plans and lessons.
   The seed is idempotent and preserves existing/admin-edited rows.

Learning reminders, release announcements, and payment confirmations use
Kite's own notification APIs and in-app inbox. Release notices are managed in
`web/data/announcements.json`; payment confirmations remain visible even when
optional learning notifications are disabled. Daily reminders are issued when
an inactive learner next opens the app; closed-app push notifications are not
configured and do not use an external notification provider.
5. Configure the production `PUBLIC_APP_URL`, `KITE_CORS_ORIGINS`, stable
   `KITE_SECRET_KEY`, and `CRON_SECRET`. Add payment-provider settings only
   after the provider integration has been configured and tested.
6. Deploy a Preview first. Verify `/health/ready`, sign-in, session refresh,
   account deletion, lesson progress, quizzes, subscriptions, and payment
   callbacks before promoting it to Production.

See [docs/NEXTJS_MIGRATION.md](docs/NEXTJS_MIGRATION.md) for deployment details
and operational limits.

## Validation

```sh
cd web
npm test
npm run build
```

The browser-based interpreter is intended for learning, not as a security
boundary for high-value computation. Because challenge code runs on the
learner's device, challenge outputs and awarded learning points are reported
by that client.
