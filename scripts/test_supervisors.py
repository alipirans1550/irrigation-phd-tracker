import unittest
from unittest.mock import patch, MagicMock
import update_jobs

class SupervisorTests(unittest.TestCase):
    def test_only_labelled_supervisors(self):
        text = "Supervisors Professor Jess Davies, Professor Ian Dodd and Dr Tara O’Neill For enquiries jess@example.org"
        people = update_jobs.supervisors_from_text(text, "https://example.org/project")
        self.assertEqual([p["name"] for p in people], ["Jess Davies", "Ian Dodd", "Tara O’Neill"])
        self.assertEqual(update_jobs.supervisors_from_text("Related authors Professor Jess Davies"), [])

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
