"""Page scripts must carry the build's version (a phone kept the old ones)."""
import tempfile
import unittest
from pathlib import Path

from assemble_site import stamp_version


class StampVersionTest(unittest.TestCase):
    def test_scripts_and_styles_follow_the_content(self):
        with tempfile.TemporaryDirectory() as tmp:
            site = Path(tmp)
            (site / "a.js").write_text("1", encoding="utf-8")
            page = site / "index.html"
            page.write_text('<link href="a.css"><script src="a.js"></script><link href="icon.svg">', encoding="utf-8")
            first = stamp_version(site)
            self.assertEqual(page.read_text(encoding="utf-8"),
                             f'<link href="a.css?v={first}"><script src="a.js?v={first}"></script><link href="icon.svg">')
            self.assertEqual(stamp_version(site), first)
            (site / "a.js").write_text("2", encoding="utf-8")
            second = stamp_version(site)
            self.assertNotEqual(first, second)
            self.assertNotIn(first, page.read_text(encoding="utf-8"))


if __name__ == "__main__":
    unittest.main()
