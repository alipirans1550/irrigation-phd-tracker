"""Offline regression tests. Run with python -m unittest discover -s scripts."""

import unittest
from datetime import timedelta

from update_jobs import Listing, collect, deduplicate, finalize, read_source, today

SOURCE = {"name": "University", "url": "https://example.org/jobs/"}
FUTURE = (today() + timedelta(days=30)).isoformat()
PAST = (today() - timedelta(days=1)).isoformat()


class TrackerTests(unittest.TestCase):
    def result(self, body, **kwargs):
        return read_source({**SOURCE, **kwargs}, fetch_page=lambda url: (body.encode(), url))[0]

    def test_degree_can_be_outside_title(self):
        for tag in ("article", "tr", "li"):
            with self.subTest(tag=tag):
                jobs = self.result(
                    f'<{tag}><a href="x">Field water use</a>Doctoral studentship on deficit irrigation.</{tag}>'
                )
                self.assertEqual(jobs[0]["topics"][0], "Irrigation")

    def test_skip_noise(self):
        jobs = self.result(
            '<nav><a href="/blog">PhD irrigation tips</a></nav>'
            '<article><a href="x">Postdoctoral researcher on drought</a>PhD required</article>'
            '<article><a href="y">PhD in materials engineering</a></article>'
            '<article><a href="z">Irrigation manager</a>Must hold a PhD</article>'
        )
        self.assertEqual(jobs, [])

    def test_dates_and_location(self):
        for country, due, keep in (
            ("United States", FUTURE, False),
            ("Spain", PAST, False),
            ("Canada", today().isoformat(), True),
            ("France", "", True),
        ):
            item = Listing("Irrigation PhD", "https://example.org/1", country=country, deadline=due)
            self.assertEqual(bool(finalize(item, SOURCE)), keep)

    def test_pages_and_description(self):
        pages = {
            SOURCE["url"]: '<a href="?page=2">Next</a>',
            SOURCE["url"] + "?page=2": '<a href="/opportunities/7"><p>Water on farms</p><p>A University</p>'
            "<p>Spain</p><p>PhD</p>Date added: 2 Dec Apply by: Until filled</a>",
            "https://example.org/opportunities/7": '<main><div class="job-description">Precision irrigation</div>Other projects on heat stress</main>',
        }
        jobs, status = read_source(
            dict(SOURCE, parser="josh", pages=2, details=1), fetch_page=lambda u: (pages[u].encode(), u)
        )
        self.assertEqual(status["pages"], 2)
        self.assertIn("Irrigation", jobs[0]["topics"])
        self.assertNotIn("Drought and heat", jobs[0]["topics"])

    def test_official_dates_win(self):
        first = finalize(
            Listing(
                "PhD: Precision irrigation modelling in Mediterranean agriculture",
                "https://www.joshswaterjobs.com/opportunities/1",
                deadline=FUTURE,
            ),
            SOURCE,
        )
        second = dict(
            first,
            title=first["title"][5:],
            url="https://example.org/official",
            deadline_date=today().isoformat(),
        )
        jobs = deduplicate([first, second])
        self.assertEqual(len(jobs), 1)
        self.assertEqual(jobs[0]["deadline_date"], today().isoformat())

    def test_accordion_ids_are_distinct(self):
        html = "".join(
            f'<button class="accordion-title" id="{n}" aria-controls="panel-{n}">{title}</button>'
            f'<div id="panel-{n}">Drought in wheat. Deadline {FUTURE}</div>'
            for n, title in enumerate(["Soil moisture management", "Crop water productivity"])
        )
        jobs = self.result(html, parser="lancaster")
        self.assertEqual(len({j["url"] for j in jobs}), 2)
        self.assertTrue(all(j["deadline_date"] == FUTURE for j in jobs))

    def test_feed_and_failed_source(self):
        jobs = self.result(
            "<rss><channel><item><title>Ph.D. on drought</title><link>https://example.org/1</link></item></channel></rss>"
        )

        def fail(url):
            raise OSError("offline")

        payload = collect([SOURCE], jobs, fail)
        self.assertTrue(payload["jobs"][0]["retained"])
        self.assertEqual(collect([SOURCE], [dict(jobs[0], deadline_date=PAST)], fail)["jobs"], [])
