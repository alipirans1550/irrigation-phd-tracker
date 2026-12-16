# Irrig8 Worker administration

Bind the D1 database as `DB`. Set `ADMIN_INITIAL_PASSWORD` as a Worker secret to bootstrap the fixed `Admin` account on its first successful sign-in. Once initialized, remove the bootstrap secret and change the password in the dashboard. The password must never be committed to Git.

For contact delivery, configure Cloudflare Email Service for the irrig8.ir sending domain, verify the destination, and bind a restricted email sender as `CONTACT_EMAIL`. Set the destination as the `CONTACT_TO` Worker secret. The sender is contact@irrig8.ir. Restrict the binding to the intended recipient and sender where supported. Contact requests are protected by Turnstile and rate limits.

The existing Turnstile secret, GitHub workflow token and scan limiter remain required. The admin dashboard manages users, access extensions, scanner sources, keywords and public professor profiles. Source settings are passed to the GitHub workflow and retained as workflow artifacts. The first 30 days of access are free; extensions are granted by an administrator. Payment collection is not integrated.

## Production deployment

Cloudflare Workers Builds deploys the `main` branch from the repository root with `npx wrangler deploy --config worker/wrangler.jsonc`. Keep the Worker source and Wrangler configuration under `worker/`. The Wrangler configuration owns the `scan.irrig8.ir` custom domain, hourly cron trigger, D1 and email bindings, rate limiter, and public variables. Keep credentials such as `GITHUB_TOKEN`, `TURNSTILE_SECRET`, `CONTACT_TO`, and `ADMIN_INITIAL_PASSWORD` in Cloudflare Worker secrets; do not put them in the build configuration or repository.
