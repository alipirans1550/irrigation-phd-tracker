# Irrigation PhD Finder

A free, static website that displays matching PhD opportunities from public job pages and RSS/Atom feeds. GitHub Actions checks the configured sources hourly and publishes refreshed listings to GitHub Pages.

## First-time setup

1. Keep this repository public so GitHub Pages and the scheduled public workflow remain free.
2. Open **Settings → Pages** and set the build and deployment source to **GitHub Actions**.
3. Open **Actions** and enable workflows if GitHub asks.
4. Run **Update listings and publish site → Run workflow** once. The hourly run is scheduled for minute 37 of each hour in Asia/Tehran time.
5. The site URL is `https://alipirans1550.github.io/irrigation-phd-tracker/`.

## Add or change sources

The website's **Manage sources** panel accepts a public job-listing page or a feed. It saves new entries as a browser draft and prepares the complete JSON source list. To make a draft part of the hourly scan, copy the JSON, open `sources.json` in GitHub, replace its contents, and commit the change. This keeps the site free and avoids putting a GitHub access token in the public website.

You can also edit `sources.json` directly:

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

The **Manual scan** button can start the GitHub Actions workflow and refresh the listings without sending visitors to GitHub. The static site calls a Cloudflare Worker at `scan.irrig8.ir`; the Worker validates a Cloudflare Turnstile challenge and dispatches the workflow through GitHub's API. The GitHub token and Turnstile secret must remain Cloudflare Worker secrets. Never put either secret in `app.js`, `scan-config.js`, or another public file.

One-time setup:

1. Create a Cloudflare Turnstile widget that allows `irrig8.ir`. Put its public site key in `scan-config.js` as `siteKey`.
2. Create a fine-grained GitHub token for only `alipirans1550/irrigation-phd-tracker`, with **Actions: Read and write** permission.
3. From the `worker` directory, run `npx wrangler@latest login` and then `npx wrangler@latest deploy`. Its custom domain, `scan.irrig8.ir`, and per-IP rate limit are defined in `wrangler.jsonc`.
4. Add the GitHub token and Turnstile secret to the Worker as secrets named `GITHUB_TOKEN` and `TURNSTILE_SECRET` (Cloudflare dashboard → **Workers & Pages** → the new Worker → **Settings** → **Variables and Secrets**). Enter their values in Cloudflare only; never send them in chat or commit them.
5. Commit the updated public `siteKey` in `scan-config.js` and publish the site.

Until the Worker and Turnstile site key are configured, the button keeps its existing GitHub Actions link as a fallback.

## Change the update interval

Edit the `cron` value in `.github/workflows/deploy.yml`. It is currently set to run once per hour at minute 37 in `Asia/Tehran` time. Scheduled runs can occasionally start late due to GitHub Actions load.
