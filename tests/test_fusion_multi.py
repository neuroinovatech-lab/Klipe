import json
import struct
import unittest
import numpy as np
from motioncore.modelos_glb import read_import

def triangle(change=None):
    data=struct.pack('<9f',0,0,0,1,0,0,0,1,0)
    model=dict(asset={'version':'2.0'},buffers=[dict(byteLength=len(data))],
        bufferViews=[dict(buffer=0,byteLength=len(data))],
        accessors=[dict(bufferView=0,count=3,componentType=5126,type='VEC3')],
        materials=[dict(pbrMetallicRoughness=dict(baseColorFactor=c)) for c in [[1,0,0,1],[0,1,0,1]]],
        meshes=[dict(primitives=[dict(attributes=dict(POSITION=0),material=i)]) for i in range(2)],
        nodes=[dict(children=[1,2]),dict(mesh=0),dict(mesh=1,translation=[3,0,0],scale=[2,1,1])],
        scenes=[dict(nodes=[0])])
    if change:change(model)
    j=json.dumps(model).encode()
    j+=b' '*(-len(j)%4)
    return struct.pack('<4sIII4s',b'glTF',2,28+len(j)+len(data),len(j),b'JSON')+j+struct.pack('<I4s',len(data),b'BIN\0')+data

class MultiMaterial(unittest.TestCase):
    def test_hierarchy(self):
        a,b=read_import(triangle())
        self.assertLess(a[0][:,0].max(),b[0][:,0].min())
        self.assertAlmostEqual(np.ptp(b[0][:,0]),2*np.ptp(a[0][:,0]),places=5)
        self.assertEqual(a[2][0].getpixel((0,0)),(255,0,0))
        self.assertEqual(b[2][0].getpixel((0,0)),(0,255,0))
    def test_materials_in_one_mesh(self):
        def change(doc):
            doc['nodes'][0]['children']=[1]
            doc['meshes'][0]['primitives']+=doc['meshes'][1]['primitives']
        self.assertEqual(len(read_import(triangle(change))),2)
    def test_reject_bad_files(self):
        for change in [lambda d:d['nodes'][1].update(children=[0]),lambda d:d['buffers'][0].update(uri='external.bin'),
                       lambda d:d['nodes'][0].update(children=[1]*65),lambda d:d.update(animations=[{}])]:
            with self.assertRaises(ValueError):read_import(triangle(change))
