const {test}=require('node:test');
const assert=require('node:assert/strict');
const {KlipeMovimento:styles}=require('../public/klipe-movimento.js');
const host={};
const vm=require('node:vm'), fs=require('node:fs');
vm.runInNewContext(fs.readFileSync(require.resolve('../public/klipe-motion.js'),'utf8'),{window:host});
function sample(){
  const g={keys:{},values:{},links:{transform:'layer',merge:'transform',out:'merge'}};
  host.KlipeMotion.patch({fusion:g,startSec:0,endSec:4},{nodes:['transform','particles','mask'],keys:{posX2:[[0,32],[2,160]],mw2:[[0,5],[1,50]]}});
  g.color2='#ff8800';g.shape2='rect';
  return g;
}
test('Novos nós mantêm a base e a frente independentes',()=>{
  const g=sample();
  assert.equal(g.links.over2,'particles2');
  assert.equal(g.links.merge2,'transform2');
  assert.equal(g.links.out,'mask2');
  assert.equal(g.links.mask2,'merge2');
  for(let i=3;i<=6;i++)host.KlipeMotion.addNode(g,'mask');
  assert.throws(()=>host.KlipeMotion.addNode(g,'mask'));
});
test('Estilos conservam ligações e adaptam dimensões e duração',()=>{
  const state=(d,fusion)=>({videoDuration:d,tracks:[{type:'title',clips:[{text:'Aula',startSec:0,endSec:d,fusion}]}]});
  const style=styles.validate(styles.read(state(4,sample()),800,480));
  const dst=state(8);
  assert.equal(styles.apply(dst,style,{motion:true,mask:true},{},1600,960).changed.length,1);
  const out=dst.tracks[0].clips[0].fusion;
  assert.equal(out.shape2,'rect');assert.equal(out.color2,'#ff8800');
  assert.deepEqual(out.keys.posX2,[[0,64],[4,320]]);
  assert.equal(out.links.over2,'particles2');
});
test('Recusa ciclo e keyframe fora da duração',()=>{
  const g=sample();g.links.over2='mask2';
  assert.equal(styles.validate({fx:[],front:[],moves:[{at:0,y:.5,g}]}).moves.length,0);
  assert.throws(()=>host.KlipeMotion.patch({fusion:g,startSec:0,endSec:4},{keys:{posX2:[[5,3]]}}));
});
