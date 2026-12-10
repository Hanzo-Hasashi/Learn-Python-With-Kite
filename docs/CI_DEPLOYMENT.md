# CI and deployment

The GitHub Actions workflow runs the Node.js tests and builds the Next.js
application on pull requests and pushes to `main`. It does not require
deployment credentials. Vercel deploys the `web/` project through its native
Git integration.

Production promotion should follow a successful Preview verification of the
Supabase database connection, authentication/session lifecycle, learning
progress, challenge reporting, account deletion, and any enabled payment
provider. CI success does not prove that the configured Vercel project or
Supabase project is healthy.
