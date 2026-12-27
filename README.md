# Irrigation PhD Finder

A free, public website for PhD opportunities and related researchers in agricultural water, irrigation, drainage, drought, and crop research. No account or administrator login is required. GitHub Actions checks configured sources hourly and publishes refreshed listings to GitHub Pages.

## First-time setup

1. Keep this repository public so GitHub Pages builds remain free.
2. Open **Settings → Pages** and set the build and deployment source to **GitHub Actions**.
3. Open **Actions** and enable workflows if GitHub asks.
4. Run **Update listings and publish site → Run workflow** once. A Cloudflare Worker dispatches the workflow hourly at minute 17 in Asia/Tehran time; GitHub Actions also rebuilds after a push.
5. The public site is `https://irrig8.ir`.

## Add or change sources

Sources are managed in the repository because the public site has no admin dashboard. Add a public job-listing page or feed to `sources.json` and commit the change. This keeps the site free and avoids putting a GitHub access token in the public website.

Example entry:

```json
{
  "name": "Source name",
  "url": "https://example.org/jobs/",
  "mode": "auto",
  "enabled": true
}
```

`mode` can be `auto`, `html`, `rss`, or `atom`. `auto` is recommended; it detects a feed or reads links and their surrounding text from a public HTML listing page. Pages requiring login or client-side JavaScript may not expose listings to the scanner. The collector keeps entries that mention both a PhD/doctoral opportunity and a relevant topic such as irrigation, agricultural water management, drainage, crop water relations, drought, or heat stress. It stores original links, removes duplicates, and excludes U.S.-based listings. It does not use a paid API or AI service.

The configured sources include EURAXESS, Josh's Water Jobs, AgriPhD, FindAPhD, Stem Skills Lab, Wageningen, Uppsala, SLU, Copenhagen, DTU, Wetsus, NMBU, and other job pages saved in the bookmarks. The source-status message shows which pages could not be read on the latest scan. Coverage depends on the public pages and their formats; the site cannot guarantee that it finds every PhD opening worldwide. Verify the deadline, eligibility, and funding on the original listing before applying.

## One-click manual scan

Anyone can use the **Manual scan** button to request a refresh. The Cloudflare Worker at `scan.irrig8.ir` validates a Turnstile challenge, applies a per-IP rate limit, and dispatches the GitHub Actions workflow. No account is needed. The GitHub token and Turnstile secret remain Cloudflare Worker secrets. Never put either secret in `app.js`, `scan-config.js`, or another public file.

One-time setup:

1. Create a Cloudflare Turnstile widget that allows `irrig8.ir`. Put its public site key in `scan-config.js` as `siteKey`.
2. Create a fine-grained GitHub token for only `alipirans1550/irrigation-phd-tracker`, with **Actions: Read and write** permission.
3. From the `worker` directory, run `npx wrangler@latest login` and then `npx wrangler@latest deploy`. Its custom domain, `scan.irrig8.ir`, and per-IP rate limit are defined in `wrangler.jsonc`.
4. Add the GitHub token and Turnstile secret to the Worker as secrets named `GITHUB_TOKEN` and `TURNSTILE_SECRET` (Cloudflare dashboard → **Workers & Pages** → the new Worker → **Settings** → **Variables and Secrets**). Enter their values in Cloudflare only; never send them in chat or commit them.
5. Commit the updated public `siteKey` in `scan-config.js` and publish the site.

Until the Worker and Turnstile site key are configured, the button keeps its existing GitHub Actions link as a fallback.

## Change the update interval

The Cloudflare Worker uses a UTC cron trigger at minute 47, which is minute 17 in `Asia/Tehran`. Scheduled runs can start a little late while GitHub Actions queues the build.
