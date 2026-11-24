"""Tests du cœur numpy (sans Django ni réseau) : python -m unittest discover -s cutout/tests"""
import io
import sys
import unittest
from pathlib import Path

import numpy as np
from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from cutout import core  # noqa: E402


def photo() -> bytes:
    h, w = 900, 1600
    yy, xx = np.mgrid[0:h, 0:w]
    key = ((xx >= 300) & (xx < 600) & (yy >= 320) & (yy < 560)) | ((xx >= 600) & (xx < 1400) & (yy >= 400) & (yy < 470))
    img = np.full((h, w, 3), [205, 205, 202], np.uint8)
    img[key] = [150, 139, 125]
    buf = io.BytesIO()
    Image.fromarray(img).save(buf, "PNG")
    return buf.getvalue()


class CoreTests(unittest.TestCase):
    def test_numpy_json(self):
        a = core.to_json(core.reduce(core.load_rgb(photo()), 400))
        h, w = a["shape"][:2]
        self.assertLessEqual(h * w, 400)
        self.assertGreaterEqual(h * w, 360)
        self.assertEqual(a["shape"], [15, 26, 3])
        self.assertEqual(a["dtype"], "uint8")
        self.assertEqual(a["data"][0][0], [205, 205, 202])
        self.assertEqual(np.array(a["data"], dtype=a["dtype"]).shape, (15, 26, 3))

    def test_parse_mask(self):
        with self.assertRaises(core.CutoutError):
            core.parse_mask({"mask": [[0, 1], [1]]}, 2, 2)
        with self.assertRaises(core.CutoutError):
            core.parse_mask({"mask": [[0, 0], [0, 0]]}, 2, 2)
        m = core.parse_mask({"mask": [[0, 1], [1, 0]]}, 2, 2)
        self.assertEqual(m.tolist(), [[0, 1], [1, 0]])

    def test_cutout_with_fake_claude(self):
        seen = {}

        def fake(a):
            seen["shape"] = a["shape"]
            arr = np.array(a["data"], np.uint8)
            return {"mask": (arr.mean(axis=2) < 180).astype(int).tolist(), "note": "test"}

        res = core.cutout(photo(), 400, claude=fake)
        self.assertEqual(seen["shape"], [15, 26, 3])
        self.assertEqual(res["mask"]["shape"], [15, 26])
        mask = np.array(res["mask"]["data"])
        filt = np.array(res["filter"]["data"])
        self.assertEqual(mask[440 * 15 // 900, 450 * 26 // 1600], 1)
        self.assertTrue((filt >= mask).all() and filt.sum() > mask.sum())
        self.assertEqual(mask[2, 2], 0)
        self.assertEqual(res["engine"], "django-numpy")

    def test_no_key(self):
        import os

        old = os.environ.pop("CLAUDE_API_KEY", None), os.environ.pop("ANTHROPIC_API_KEY", None)
        try:
            with self.assertRaises(core.CutoutError) as cm:
                core.call_claude({"shape": [1, 1, 3], "data": [[[0, 0, 0]]]})
            self.assertEqual(cm.exception.status, 503)
        finally:
            if old[0]:
                os.environ["CLAUDE_API_KEY"] = old[0]


if __name__ == "__main__":
    unittest.main()
