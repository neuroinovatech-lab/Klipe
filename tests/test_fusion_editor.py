import unittest
import skia
from motioncore.fusion import draw_fusion, value


class TestComposition(unittest.TestCase):
    def test_keys(self):
        g = dict(keys={"scale": [[0, 1], [2, 3]]})
        v = lambda s: value(g, "scale", s, 0, 0, 5)
        self.assertEqual([v(-1), v(.5), v(3)], [1, 1.5, 3])
        g["ease"] = "smooth"
        self.assertAlmostEqual(v(.5), 1.3125)

    def pixels(self, links, **options):
        s = skia.Surface(128, 128)
        c = s.getCanvas()
        c.clear(0)
        draw_fusion(c, dict(links=links, **options), .25, 128, 128,
                    lambda: c.drawRect(skia.Rect.MakeWH(128, 128), skia.Paint(Color=0xffffffff)))
        self.assertEqual(c.getSaveCount(), 1)
        return s.makeImageSnapshot().toarray()[:, :, 3]

    def test_mask(self):
        links = dict(out="mask", mask="layer")
        a, b = self.pixels(links), self.pixels(links, invert=True)
        self.assertEqual((a[0, 0], a[64, 64]), (0, 255))
        self.assertEqual((b[0, 0], b[64, 64]), (255, 0))

    def test_graph(self):
        self.assertFalse(self.pixels(dict(out="mask", mask="mask")).any())
        x = dict(out="particles")
        self.assertTrue(self.pixels(x).any())
        self.assertTrue((self.pixels(x) == self.pixels(x)).all())
        self.assertFalse(self.pixels(dict(out="mask", mask="particles"), values={"mw": 0}).any())
        self.assertAlmostEqual(int(self.pixels(dict(out="merge", over="layer"), values={"opacity": .5})[64, 64]), 128, delta=1)
