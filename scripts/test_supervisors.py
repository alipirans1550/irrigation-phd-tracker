import unittest
from unittest.mock import patch, MagicMock
import update_jobs

class SupervisorTests(unittest.TestCase):
    def test_only_labelled_supervisors(self):
        text = "Supervisors Professor Jess Davies, Professor Ian Dodd and Dr Tara O’Neill For enquiries jess@example.org"
        people = update_jobs.supervisors_from_text(text, "https://example.org/project")
        self.assertEqual([p["name"] for p in people], ["Jess Davies", "Ian Dodd", "Tara O’Neill"])
        self.assertEqual(update_jobs.supervisors_from_text("Related authors Professor Jess Davies"), [])

    def test_intro_lists_all_reading_supervisors(self):
        root = update_jobs.tree(b"<main><p>Dr Amelia Hood, Dr P Burgess, Prof Andrew Wade</p><p>About the Project</p></main>")
        people = update_jobs.supervisors_from_intro(root, "https://example.org/project")
        self.assertEqual([p["name"] for p in people], ["Amelia Hood", "P Burgess", "Andrew Wade"])
        item = update_jobs.Listing("Working with farmers to improve water management with trees",
                                   "https://example.org/project", org="University of Reading")
        people = update_jobs.add_verified_profiles(update_jobs.project_people(item), item.org)
        self.assertIn("LinkedIn", people[1]["links"])
        self.assertEqual(people[1]["confidence"], "listed")
        self.assertEqual(update_jobs.project_people(update_jobs.Listing(item.title, item.url, org="Other University")), [])

    def test_keywords_can_be_removed(self):
        with patch.object(update_jobs, "CUSTOM_KEYWORDS", ["drainage"]):
            self.assertEqual(update_jobs.matches("Irrigation agriculture", "")[1], 0)
        with patch.object(update_jobs, "CUSTOM_KEYWORDS", ["irrigat"]):
            self.assertGreater(update_jobs.matches("Irrigation agriculture", "")[1], 0)

    def test_primary_and_academic_headings(self):
        root = update_jobs.tree(b"<main><h2>Primary Supervisor</h2><p>Guy Ziv</p>"
                                b"<h2>Academic Supervisors</h2><p>Richard Grayson</p></main>")
        people = update_jobs.supervisors_from_tree(root, "https://example.org/project")
        self.assertEqual([p["name"] for p in people], ["Guy Ziv", "Richard Grayson"])

    def test_verified_project_code(self):
        item = update_jobs.Listing("YES-27-G-06: Integrating Remote Sensing", "https://example.org/project")
        self.assertEqual([p["name"] for p in update_jobs.project_people(item)], ["David Galbraith", "Emanuel Gloor"])

    def test_profile_identity_requires_institution(self):
        people = [{"name": "Jess Davies"}]
        self.assertNotIn("links", update_jobs.add_verified_profiles(people, "Other University")[0])
        self.assertIn("LinkedIn", update_jobs.add_verified_profiles(people, "Lancaster University")[0]["links"])

    @patch("pypdf.PdfReader")
    @patch("update_jobs.fetch")
    def test_labelled_contacts(self, fetch, reader):
        fetch.return_value = (b"%PDF-test", "https://example.org/offer.pdf")
        page = MagicMock()
        page.extract_text.return_value = (
            "Name of the first co-supervisor\nPere Quintana Seguí pquintana@example.org\n"
            "Name of the second co-supervisor\nOlivier Merlin olivier@example.org"
        )
        reader.return_value.pages = [page]
        people = update_jobs.terra_supervisors("https://example.org/offer.pdf")
        self.assertEqual([p["name"] for p in people], ["Pere Quintana Seguí", "Olivier Merlin"])
        self.assertEqual(people[0]["links"]["Email"], "mailto:pquintana@example.org")

if __name__ == "__main__":
    unittest.main()
