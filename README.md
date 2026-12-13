# Irrigation PhD Finder

A free, static website that lists relevant PhD opportunities from configured public RSS and Atom feeds. GitHub Actions scans the feeds once per hour and publishes refreshed data to GitHub Pages.

## What the site tracks

- PhD and doctoral positions related to irrigation, agricultural water management, drainage, crop water relations, drought, and heat stress.
- Original source links, posting dates when supplied, funding notes, topic tags, and application deadlines when the feed provides them.
- Search, topic, funding, and sorting controls.

## Publish the site

1. In this repository, open **Settings → Pages** and choose **GitHub Actions** as the build and deployment source.
2. Open **Actions** and enable workflows if prompted.
3. Run **Update listings and publish site** once from the **Actions** tab.
4. After the deployment succeeds, GitHub Pages will show the website URL. It should be https://alipirans1550.github.io/irrigation-phd-tracker/.

## Add more feeds

Edit `sources.json` and add public RSS or Atom feeds with a name, feed URL, and enabled flag. The starter configuration includes the jobs.ac.uk RSS endpoint. Add other public feeds from universities and research job boards to broaden coverage. This tracker only finds positions present in the configured feeds, so it cannot guarantee every opening worldwide.

## Update schedule

The workflow is scheduled for minute 17 of every hour in Asia/Tehran time. To change it, edit the cron schedule in `.github/workflows/deploy.yml`. GitHub may occasionally start scheduled runs late during high load.

Always verify funding, eligibility, and deadlines on the institution's original listing before applying.
