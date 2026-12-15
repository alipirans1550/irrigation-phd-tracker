import unittest
from unittest.mock import patch, MagicMock
import update_jobs

class SupervisorTests(unittest.TestCase):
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
