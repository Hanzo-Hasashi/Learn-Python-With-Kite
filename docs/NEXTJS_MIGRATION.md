# Next.js, Vercel, and Supabase

## Runtime architecture

- Vercel hosts the Next.js app and all application API routes from `web/`.
- Supabase Auth provides user authentication. Supabase PostgreSQL stores
  application data; only server-side Next.js code connects to it.
- The frontend and API are JavaScript. Python appears in the product only as
  the language being taught. Pyodide is bundled from the pinned npm dependency
  and runs learner code in a browser Web Worker.
- Learner source code is not posted to Kite's API. Challenge output is posted
  to save learning progress. Since execution happens on the learner's device,
  challenge test results and associated points are client-reported, not
  tamper-proof.
- No FastAPI, Render service, Docker runner, or Python execution service is
  required for the Vercel deployment.

## Vercel configuration

1. Set the Vercel project Root Directory to `web` and use Node.js 20.9 or
   newer. The `build` script copies the pinned Pyodide runtime into
   `web/public/pyodide` before running `next build`.
2. Set `SUPABASE_DB_URL` to the Supabase transaction-pooler URL (normally port
   6543) and use the restricted `kite_runtime.<PROJECT_REF>` username. The
   server-side Postgres client disables prepared statements and is configured
   for short-lived serverless instances.
3. Configure `SUPABASE_URL`, `SUPABASE_ANON_KEY`,
   `SUPABASE_SERVICE_ROLE_KEY`, `KITE_SECRET_KEY`, `PUBLIC_APP_URL`,
   `KITE_CORS_ORIGINS`, and `CRON_SECRET` from `web/.env.example`. Keep all
   database, service-role, payment, and signing secrets server-side.
4. Provision the restricted runtime role with
   `migrations/bootstrap_runtime_role.psql`. For a new Supabase database,
   apply `20261115_application_schema.sql`,
   `20261116_subscription_payments.sql`,
   `20261208_api_rate_limits.sql`, `20261209_runtime_privileges.sql`,
   `20261210_notification_deliveries.sql`,
   `20261213_learning_example_quality.sql`, and
   `20261222_production_hardening.sql` in that order using a trusted
   owner/migration connection. Never run schema changes from a Vercel function.
5. For a new database, set `MIGRATION_DATABASE_URL` locally to the trusted
   owner connection and run `npm run db:seed --prefix web`. The idempotent seed
   adds missing subscription plans and 101 lessons without overwriting
   existing rows.
6. Add payment-provider settings only after the provider contract, credentials,
   webhook URL, and test transactions have been verified.

Kite's in-app notification center is backed by its own API and database. Daily
reminders are generated when an inactive learner next opens the app, while
release announcements are managed in `web/data/announcements.json`. Payment
confirmations are transactional notices and are not suppressed by the optional
learning-notification preference. No external notification provider is used;
closed-app push delivery is not configured.

## Local development and verification

```sh
cd web
npm ci
cp .env.example .env.local
npm run dev
npm test
npm run build
```

The UI and local Pyodide Playground work without a Python server. Account,
progress, and payment API features require Supabase configuration. The
guest curriculum is bundled in `web/data/lessons.json` and
`web/data/curriculum.json`, so lesson browsing and reading work locally without
Supabase. Seeding stores the lesson records in PostgreSQL for signed-in users
and database-backed progress. Plan descriptions are bundled in
`web/data/plans.json` so users can compare tiers without a database; checkout
requires Supabase and a configured payment provider. The
`/health/ready` endpoint checks the required database tables and restricted
runtime role.

## Operations

- The API uses HTTP-only session cookies and CSRF validation for writes.
- `KITE_CORS_ORIGINS` accepts exact origins only. Do not use wildcard origins
  with credentials.
- Account deletion uses Supabase Admin Auth and a Vercel Cron route. Keep
  `CRON_SECRET` private and test the reconciliation route in Preview.
- The Playground worker is served by Vercel with a restrictive Content
  Security Policy. The runtime has a two-minute startup timeout and a
  60-second execution timeout, with output capped in the browser. This is a
  learning environment, not a server-side isolation guarantee.
- Existing production data and third-party integrations have not been
  migrated or verified by this repository change. Apply database changes
  through the production review process and validate a Preview deployment
  before cutover.
