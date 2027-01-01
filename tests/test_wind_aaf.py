"""Run directly with the optional offline converter's Python environment."""
import importlib.util
import json
from pathlib import Path
import subprocess
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
SPEC = importlib.util.spec_from_file_location("wind_converter", ROOT / "scripts/convert-wind-aaf.py")
tool = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(tool)


class OfflineCut(unittest.TestCase):
    def setUp(self):
        self.folder = tempfile.TemporaryDirectory()
        self.addCleanup(self.folder.cleanup)
        self.source = Path(self.folder.name) / "wind.aaf"
        self.output = Path(self.folder.name) / "editor"

    def fixture(self, voice=3, fps=25):
        js = """
        const {buildAAF}=require('./lib/aaf-export.ts');
        const f='omit-this-marker';
        const clips=[{name:f,durationS:2,sourceUrl:f},{name:f,durationS:3}];
        const audio=[
          {startS:Number(process.argv[2]),durationS:1,name:f,sourceUrl:f,kind:'vo'},
          {startS:1,durationS:1,name:f,sourceUrl:f,kind:'vo'},
          {startS:0,durationS:5,kind:'bgm'}];
        require('node:fs').writeFileSync(process.argv[1],buildAAF(clips,Number(process.argv[3]),f,audio));
        """
        subprocess.run(["node", "--import", "tsx", "-e", js, str(self.source), str(voice), str(fps)],
                       cwd=ROOT, check=True, timeout=60, capture_output=True)

    def test_uses_real_export_and_preserves_record_positions(self):
        self.fixture()
        before = self.source.read_bytes()
        result = tool.convert(self.source, self.output)
        self.assertEqual(self.source.read_bytes(), before)
        self.assertEqual(result["tracks"], 3)
        self.assertEqual(result["clientImport"], "unverified")
        self.assertFalse(result["embeddedMedia"])
        self.assertEqual([(c["alias"], c["start"], c["frames"]) for c in result["clips"]],
                         [("V1-00001", 0, 50), ("V1-00002", 50, 75),
                          ("A1-00002", 25, 25), ("A1-00001", 75, 25), ("A2-00001", 0, 125)])
        self.assertEqual(result, json.loads((self.output / "relink.json").read_text()))
        for f in self.output.iterdir():
            for encoding in ("utf-8", "utf-16le"):
                self.assertNotIn("omit-this-marker".encode(encoding), f.read_bytes())

    def test_never_changes_overlapping_speech_without_permission(self):
        self.fixture(1.5)
        with self.assertRaises(ValueError):
            tool.convert(self.source, self.output)
        self.assertFalse(self.output.exists())

    def test_existing_output_is_untouched(self):
        self.output.mkdir()
        marker = self.output / "timeline.aaf"
        marker.write_bytes(b"old")
        with self.assertRaises(ValueError):
            tool.convert(self.source, self.output)
        self.assertEqual(marker.read_bytes(), b"old")

    def test_readback_rejects_shifted_edit(self):
        self.fixture(fps=30)
        tool.convert(self.source, self.output)
        fps, tracks = tool.read_timing(self.source)
        tracks["V1"][0] = (1, 60, 1)
        with self.assertRaises(ValueError):
            tool.audit_object(self.output / "timeline.aaf", fps, tracks)

    def test_rejects_non_project_and_unsafe_structure(self):
        for data in (b"<x/>", b"", b"<!DOCTYPE AAF><AAF/>",
                     b'<AAF generator="WindComic x"><Header/><CompositionMob/></AAF>'):
            with self.assertRaises(ValueError):
                tool.parse_timing(data)


if __name__ == "__main__":
    unittest.main()
