import unittest
from pathlib import Path
from unittest.mock import patch
from motioncore.camera_grade import grade_filters, serial_grades


class SerialTests(unittest.TestCase):
    def test_layers_do_not_collapse(self):
        clip = dict(startSec=0, endSec=2, colorNodes=[dict(a=1),dict(a=1),dict(enabled=False)])
        with patch('motioncore.camera_grade._fine_cube',return_value=(Path('x.cube'),dict(shape=0))):
            result=grade_filters(dict(videoClips=[clip]),Path('.'))
        self.assertEqual(result.count('lut3d='),2)

    def test_key_times(self):
        with self.assertRaises(ValueError):
            list(serial_grades(dict(colorNodes=[dict(keys=[dict(t=0,x=50,y=50)]*2)])))
        with self.assertRaises(ValueError):
            list(serial_grades(dict(colorNodes=[dict(keys=[dict(t=0,x='50',y=50)])])))

    def test_empty_and_limit(self):
        self.assertEqual(grade_filters(dict(videoClips=[]),Path('.')),'')
        with self.assertRaises(ValueError):
            list(serial_grades(dict(colorNodes=[{}]*6)))

    def test_parallel_then_serial(self):
        clip=dict(startSec=0,endSec=2,advancedGrade=dict(a=1),colorNodes=[
            dict(parallel=True,a=2),dict(a=3),dict(parallel=True,a=4)])
        with patch('motioncore.camera_grade._fine_cube',return_value=(Path('x.cube'),dict(shape=0))):
            graph=grade_filters(dict(videoClips=[clip]),Path('.'))
        self.assertEqual(graph.count('split=3'),2)
        self.assertEqual(graph.count("mix=inputs=3:weights='1 1 -1'"),2)
        self.assertEqual(graph.count('lut3d='),4)

    def test_disabled_first_branch(self):
        clip=dict(startSec=0,endSec=2,advancedGrade=dict(enabled=False),
                  colorNodes=[dict(parallel=True,a=2)])
        with patch('motioncore.camera_grade._fine_cube',return_value=(Path('x.cube'),dict(shape=0))):
            graph=grade_filters(dict(videoClips=[clip]),Path('.'))
        self.assertEqual(graph.count('lut3d='),1)
        self.assertNotIn('mix=inputs',graph)

    def test_tracking_on_primary(self):
        clip=dict(startSec=8,endSec=10,advancedGrade=dict(keys=[dict(t=0,x=25,y=10),dict(t=1,x=30,y=45)]))
        mask=dict(shape=1,x=25,y=10,w=30,h=30,soft=10,invert=False)
        with patch('motioncore.camera_grade._fine_cube',return_value=(Path('x.cube'),mask)):
            graph=grade_filters(dict(videoClips=[clip]),Path('.'))
        self.assertIn('if(lt(T,9)',graph)
        self.assertIn('T-8',graph)

    def test_camera_before_local(self):
        from motioncore.camera_grade import groups_of_nodes
        local=dict(mask={'shape':2},wheels={'lift':[0,0,2]})
        c=dict(cameraGroup='A',cameraGrade=dict(name='Frontal',wheels={'gain':[0,0,5]}),
               advancedGrade=local,colorNodes=[dict(parallel=True,hsl=[])])
        groups=list(groups_of_nodes(c))
        self.assertEqual(groups[0],(-1,[{'wheels':{'gain':[0,0,5]}}]))
        self.assertEqual(groups[1],(0,[local,c['colorNodes'][0]]))
        c['cameraGrade']['enabled']=False
        self.assertEqual(list(groups_of_nodes(c)),groups[1:])

    def test_tracking_limits(self):
        for key,value in [('scale',0),('angle',float('nan')),('scale','1'),('angle',2000)]:
            with self.assertRaises(ValueError):
                list(serial_grades(dict(advancedGrade=dict(keys=[dict(t=1,x=50,y=50,**{key:value})]))))

    def test_mask_rotation_and_scale(self):
        c=dict(startSec=0,endSec=2,advancedGrade=dict(keys=[
            dict(t=0,x=40,y=50,scale=100),dict(t=1,x=40,y=50,angle=90,scale=125)]))
        m=dict(shape=2,x=40,y=50,w=40,h=10,soft=20,invert=False)
        with patch('motioncore.camera_grade._fine_cube',return_value=(Path('x.cube'),m)):
            graph=grade_filters(dict(videoClips=[c]),Path('.'))
        self.assertIn('1.570796',graph)
        self.assertIn('1.25',graph)
        self.assertIn('H/W',graph)

    def test_skin_region_follows_motion(self):
        c=dict(startSec=0,endSec=2,colorNodes=[dict(skin=dict(u=.3,v=.11),keys=[
          dict(t=0,x=50,y=50,scale=100),dict(t=1,x=55,y=50,angle=8,scale=110)])])
        m=dict(shape=1,x=50,y=50,w=18,h=36,soft=26,invert=False,
               protect=[[-.35,-.1,.22,.1],[.35,-.1,.22,.1],[0,.5,.42,.2]])
        with patch('motioncore.camera_grade._fine_cube',return_value=(Path('x.cube'),m)):
            graph=grade_filters(dict(videoClips=[c]),Path('.'))
        self.assertEqual(graph.count('0.55)*1.6'),3)
        self.assertIn('st(4,',graph)
        self.assertIn('st(5,',graph)
        self.assertIn('if(lt(T,1)',graph)
