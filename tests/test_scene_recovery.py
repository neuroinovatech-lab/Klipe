import unittest
from unittest.mock import patch
import klipe_sfm as sfm

class SceneRecovery(unittest.TestCase):
    def setUp(self):
        self.job=dict(src='local',start=8.,seconds=13,fps=24,width=1920,height=1080,points=[[.5,.4]],focal=1,size=.45)
    def test_dont_invent_track_across_edit(self):
        with patch.object(sfm,'observation',side_effect=sfm.LostScene(42,24)):
            with self.assertRaises(sfm.LostScene):
                sfm.run(self.job)
            with self.assertRaises(sfm.LostScene):
                sfm.run({**self.job,'suggest':True})
    def test_recover_only_checked_range(self):
        with patch.object(sfm,'observation',side_effect=[sfm.LostScene(42,24),([],())]),patch.object(sfm,'solve',return_value=dict(points=74,errorPx=.32)):
            result=sfm.run({**self.job,'suggest':True})
            self.assertNotIn('keys',result)
            self.assertEqual(result['suggestion']['points'],74)
            self.assertEqual(result['suggestion']['seconds'],1.5)
            self.assertEqual(result['suggestion']['offset'],0)
