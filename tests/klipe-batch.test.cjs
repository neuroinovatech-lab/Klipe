'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {KlipeBatch:B}=require('../public/klipe-color-batch.js');
const {KlipeGrade:G}=require('../public/klipe_player.js');
const {KlipeTrack:T}=require('../public/klipe-color-track.js');
test('alvos por câmera não confundem LUT com grupo',()=>{
  const list=[{id:1,cameraGroup:'a',lut:3},{id:2,cameraGroup:'a'},{id:3,lut:3},{id:4,lut:3},{id:5}];
  const scope=(s,i)=>B.targets(s,list,list[i],new Set([3,1]),c=>c.lut).map(c=>c.id);
  assert.deepEqual(scope('all',1),[1,2,3,4,5]);
  assert.deepEqual(scope('camera',0),[1,2]);
  assert.deepEqual(scope('camera',2),[3,4]);
  assert.deepEqual(scope('camera',4),[]);
  assert.deepEqual(scope('selection',0),[1,3]);
  assert.deepEqual(scope('current',0),[1]);
});
test('mantém os nós anteriores e separa fontes ou nós sem espaço',()=>{
  const list=[{id:1,colorNodes:[{skin:{}}]},{id:2,src:'b'},{id:3,colorNodes:[{}]},{id:4,src:'a'},{id:5,speed:2}];
  const copy=structuredClone(list),p=B.plan(list,'a',1);
  assert.deepEqual(p.ready,[list[3]]);assert.equal(p.kept,1);assert.deepEqual([...p.review.keys()],[2,3,5]);
  assert.deepEqual(list,copy);
});
test('cada plano conserva sua própria máscara e movimento com no máximo 24 chaves',()=>{
  const face={x:50,y:40,w:20,h:35,angle:6,protect:[[0,0,.12,.1]],samples:Array(3).fill([195,122,98])};
  const keys=Array.from({length:70},(_,i)=>({t:i*.25,x:50+Math.sin(i),y:40,angle:6+i*.05,scale:100-i*.05}));
  const {node,issue}=B.build({face,keys,short:true},G,T,75);
  assert.ok(issue);assert.equal(node.skin.strength,75);assert.equal(node.skin.red,-10);
  assert.equal(node.mask.x,50);assert.ok(node.keys.length<=24);
  assert.deepEqual(node.keys.at(-1),keys.at(-1));assert.deepEqual(node.keys[0],keys[0]);
  assert.equal(B.build({issue:'Sem rosto'},G,T,80).node,undefined);
  assert.equal(B.build({face:{...face,samples:[[1,1,1]]},keys},G,T,80).node,undefined);
});
test('fluxo interrompido ou fora de ordem nunca forma um lote',async()=>{
  for(const str of ['{"index":0}\n','{"index":1}\n{"done":true}\n','{"done":true}\n','{"error":"falhou"}\n'])
    await assert.rejects(B.read(new Response(str),1,()=>{}));
  let count;
  assert.equal((await B.read(new Response('{"index":0}\n{"done":true}\n'),1,n=>count=n)).length,1);
  assert.equal(count,1);
});
