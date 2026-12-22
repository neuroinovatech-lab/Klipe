const test=require('node:test'),assert=require('node:assert/strict');
const {KlipeGrade:G}=require('../public/klipe_player.js');
test('Seleção HSL cruza a origem, protege neutros e separa luz e saturação',()=>{
 const q=G.clean({rangeHsl:{hue:358,width:15,sat:90,satWidth:15,light:50,lightWidth:10}}).rangeHsl;
 assert.equal(G.rangeWeight(q,1,.1,0),1);
 assert.equal(G.rangeWeight(q,1,0,.1),1);
 for(const c of [[0,0,1],[.5,.5,.5],[.2,0,0],[.6,.4,.4]])assert.equal(G.rangeWeight(q,...c),0);
 assert.equal(G.rangeWeight({...q,invert:true},0,0,1),1);
 assert.equal(G.clean({rangeHsl:{hue:NaN}}).rangeHsl,undefined)
});
test('A mesma tabela contém a máscara e os pixels corrigidos para o render',()=>{
 const v=G.clean({rangeHsl:{hue:0},wheels:{offset:[0,0,-50]}});
 const i=32*4,j=32*33*33*4;
 const p=G.cube(v);assert.deepEqual([...p.slice(i,i+4)],[204,0,0,255]);
 assert.deepEqual([...p.slice(j,j+4)],[0,0,255,0]);
 v.rangeHsl.invert=true;
 assert.deepEqual([...G.cube(v).slice(j,j+4)],[0,0,204,255]);
});
