const test=require('node:test');
const assert=require('node:assert/strict');
const {switchAt,realign}=require('../public/klipe-multi.js');
const fps=24000/1001, at=i=>i/fps;
const m={src:'b.mp4',offset:at(71),durationB:at(528)};
const edit=(list,t,b)=>switchAt(list,t,b,m,at(457),fps,'b'+t);
test('corta no quadro de vídeo e preserva o próximo corte e o histórico',()=>{
 const one=edit([],1.71,true),two=edit(one,5.04,false);
 assert.equal(one[0].endSec,at(457));
 const three=edit(two,0,true);
 assert.deepEqual(three.map(c=>[c.startSec,c.endSec,c.srcStart]),[[0,at(41),at(71)],[at(41),at(121),at(112)]]);
 assert.deepEqual(edit(three,0,false),two);
});
test('impede entradas fora das duas fontes',()=>{
 assert.throws(()=>edit([],at(457),true));
 assert.throws(()=>switchAt([],0,true,{...m,offset:-1},12,fps,'neg'));
});
test('realinha só o vídeo da segunda câmera e recusa estouro da mídia',()=>{
 const cam=edit([],1.71,true),other={src:'outra.mp4'};
 const moved=realign([...cam,other],{...m,offset:at(-10)},fps);
 assert.equal(moved[0].srcStart,at(31));
 assert.equal(moved[1],other);
 assert.throws(()=>realign(cam,{...m,offset:at(72)},fps));
});
