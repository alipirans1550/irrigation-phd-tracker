import unittest
from update_jobs import parse_page, read_source, today
from datetime import timedelta
from publish_jobs import migrate_sources

class SourceCoverageTests(unittest.TestCase):
    def test_jobs_uk_result_inside_filter_container(self):
        html = '<div class="widget"><a href="/job/ABC123/phd-irrigation">PhD irrigation water management</a></div>'
        source = {"name":"Jobs", "url":"https://www.jobs.ac.uk/search/", "phd_only":True, "details":0}
        jobs, status = read_source(source, fetch_page=lambda u: (html.encode(),u))
        self.assertEqual(len(jobs), 1)
        self.assertEqual(status["entries_checked"], 1)

    def test_sections_do_not_include_archive(self):
        html = ('<h2>Vacant Position</h2><h3>Doctoral fellowship in irrigation</h3>'
                '<p>Water management. Application deadline: 20 December 2030</p>'
                '<h2>Previously Announced Positions</h2><h3>Doctoral drought fellowship</h3>'
                '<p>Past research</p>')
        src = {"name":"Group","url":"https://example.org/jobs","parser":"sections","details":0}
        jobs, status = read_source(src, fetch_page=lambda u:(html.encode(),u))
        self.assertEqual(len(jobs), 1)
        self.assertIn("irrigation", jobs[0]["title"])
        self.assertIn("#:~:text=", jobs[0]["url"])

    def test_migration_keeps_disabled_and_custom(self):
        old = [{"name":"Group","url":"https://example.org/old","enabled":False,"pages":4},
               {"name":"Custom","url":"https://example.org/custom","enabled":True}]
        defaults = [{"name":"Group","url":"https://example.org/new","previous_url":"https://example.org/old",
                     "revision":3,"parser":"sections"}]
        cfg={"sources":old,"sourcePackVersion":2}
        migrate_sources(cfg, defaults)
        self.assertEqual(old[0]["url"],"https://example.org/new")
        self.assertFalse(old[0]["enabled"])
        self.assertEqual(old[0]["pages"],4)
        self.assertEqual(old[1]["url"],"https://example.org/custom")
        self.assertEqual(cfg["sourcePackVersion"],3)

if __name__ == "__main__": unittest.main()
