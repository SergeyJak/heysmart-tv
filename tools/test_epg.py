import datetime as dt
import gzip
import io
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

import epg_index
import refresh_profile_epg as updater


class GuideTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.config = self.root / "profiles.json"

    def run_refresh(self, *args):
        with patch.object(sys, "argv", ["refresh", str(self.config), *args]):
            updater.main()

    def test_timestamp(self):
        expected = epg_index.timestamp("20261128090000 +0000")
        self.assertIsNotNone(expected)
        for value in ("202611280900", "20261128110000 +0200", "20261128090000 UTC"):
            self.assertEqual(epg_index.timestamp(value), expected)
        self.assertIsNone(epg_index.timestamp("20260230090000"))

    def test_reverse_order_feed_keeps_earliest_programmes(self):
        start = dt.datetime(2026, 11, 28, tzinfo=dt.timezone.utc)
        def stamp(minutes):
            return (start + dt.timedelta(minutes=minutes)).strftime("%Y%m%d%H%M%S")
        programmes = [f'<programme channel="c" start="{stamp(i)}" stop="{stamp(i+1)}">'
                      f'<title>Item {i}</title></programme>' for i in reversed(range(110))]
        source = self.root / "guide.xml.gz"
        source.write_bytes(gzip.compress(("<tv>" + "".join(programmes) + "</tv>").encode()))
        guide = epg_index.build(source, int(start.timestamp() * 1000))
        self.assertEqual([p["title"] for p in guide["c"]], [f"Item {i}" for i in range(100)])

    def test_description_and_channel_icon_survive_index(self):
        source = self.root / "guide.xml"
        source.write_text('<tv><channel id="c"><icon src="https://images.example/c.png"/></channel>'
                          '<programme channel="c" start="202611281100" stop="202611281200">'
                          '<title>News</title><desc>  Detailed  description </desc></programme></tv>')
        guide = epg_index.build(source, epg_index.timestamp("202611281130"))
        self.assertEqual(guide["c"][0]["description"], "Detailed description")
        self.assertEqual(guide["c"][0]["icon"], "https://images.example/c.png")

    def test_nonempty_russian_description_preferred(self):
        source = self.root / "multi.xml"
        source.write_text('<tv><programme channel="c" start="202611281100" stop="202611281200">'
                          '<title>Film</title><desc lang="ru"> </desc>'
                          '<desc lang="en">Long English description.</desc>'
                          '<desc lang="ru">Русское описание</desc></programme></tv>', encoding="utf-8")
        guide = epg_index.build(source, epg_index.timestamp("202611281130"))
        self.assertEqual(guide["c"][0]["description"], "Русское описание")

    def test_batch_continues_after_bad_feeds_and_only_configures_successes(self):
        profiles = []
        for name in ("bad", "truncated", "working"):
            playlist = self.root / (name + ".m3u")
            suffix = ".xml.gz" if name == "truncated" else ".xml"
            playlist.write_text(f'#EXTM3U url-tvg="https://TV.example/{name}{suffix}"\n', encoding="utf-8")
            profiles.append({"name":name, "playlist":str(playlist)})
        self.config.write_text(json.dumps(profiles), encoding="utf-8")
        feeds = [b"<broken", gzip.compress(b"<tv></tv>")[:-4],
                 b'<tv><programme channel="a" start="202611281100" stop="202611281200">'
                 b'<title>News</title></programme></tv>']
        for profile in profiles[:2]:
            Path(profile["playlist"] + ".epg.json").write_bytes(b"previous")
        with patch.object(updater, "build_opener") as opener, patch.object(updater.time, "time",
                return_value=epg_index.timestamp("202611281130") / 1000):
            opener.return_value.open.side_effect = [io.BytesIO(data) for data in feeds]
            with self.assertRaises(SystemExit) as result:
                self.run_refresh("--configure", "--origin", "tv.example")
        self.assertEqual(result.exception.code, 1)
        updated = json.loads(self.config.read_text(encoding="utf-8"))
        for profile in updated[:2]:
            self.assertNotIn("epgIndex", profile)
            self.assertEqual(Path(profile["playlist"] + ".epg.json").read_bytes(), b"previous")
        guide = json.loads(Path(updated[2]["epgIndex"]).read_text(encoding="utf-8"))
        self.assertEqual(guide["a"][0]["title"], "News")

    def test_skip_unconfigured_and_report_unknown_profile(self):
        self.config.write_text(json.dumps([{"name":"local", "playlist":str(self.root/"missing")}]))
        self.run_refresh()
        with self.assertRaises(SystemExit):
            self.run_refresh("--profile", "absent")

    def test_conflicting_paths_preserve_inputs_and_indexes(self):
        a, b, shared = [self.root / name for name in ("a.m3u", "b.m3u", "guide.json")]
        for target, other in ((self.config, shared), (b, shared), (shared, shared)):
            with self.subTest(target=target):
                self.config.write_text(json.dumps([
                    {"name":"one", "playlist":str(a), "epgIndex":str(target)},
                    {"name":"two", "playlist":str(b), "epgIndex":str(other)}]))
                original = self.config.read_bytes()
                with patch.object(updater, "refresh") as refresh, self.assertRaises(SystemExit):
                    self.run_refresh("--profile", "one")
                refresh.assert_not_called()
                self.assertEqual(self.config.read_bytes(), original)
