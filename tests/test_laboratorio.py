import copy
import unittest
from unittest.mock import patch
from tools.laboratorio import compare


class Laboratorio(unittest.TestCase):
    def setUp(self):
        output = patch('builtins.print')
        output.start()
        self.addCleanup(output.stop)
        sample = dict(voice=.125, fx=.08, frames=24, seconds=2, rgb=[116,72,40],
                      samples=[[f,40,300,.96,.93] for f in (3,6,12,18,21)])
        self.win = dict(platform='win32-AMD64',revision='test',**{'1080':sample,'2160':copy.deepcopy(sample)})
        self.mac = copy.deepcopy(self.win)
        self.mac['platform'] = 'darwin-arm64'

    def test_small_encoding_differences(self):
        self.mac['2160']['rgb'][0]+=1
        self.mac['1080']['samples'][1][2]+=4
        compare(self.win,self.mac)

    def test_reject_divergences(self):
        for key, value in [('revision','old'), ('platform','win32-AMD64')]:
            with self.subTest(key=key), self.assertRaises(ValueError):
                compare(self.win, {**self.mac,key:value})
        for key,value in [('frames',23),('voice',0),('fx',.11),('rgb',[40,72,116]),('samples',[])]:
            with self.subTest(key=key), self.assertRaises(ValueError):
                compare(self.win, {**self.mac,'2160':{**self.mac['2160'],key:value}})
        for idx,value in enumerate([4,60,100,.65,.60]):
            changed=copy.deepcopy(self.mac)
            changed['1080']['samples'][0][idx]=value
            with self.subTest(field=idx), self.assertRaises(ValueError):
                compare(self.win,changed)
