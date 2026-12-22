const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');
const {KlipeEdit}=require('../public/klipe-edit.js');
const {KlipeMovimento:M}=require('../public/klipe-movimento.js');
const {gsap}=require('gsap/dist/gsap.min.js');
const window={gsap};
vm.runInNewContext(fs.readFileSync(require.resolve('../public/klipe-motion.js'),'utf8'),{window});
const motion=window.KlipeMotion;
const input=(duration,fusion)=>({videoDuration:duration,tracks:[{type:'title',clips:[{startSec:0,endSec:duration,text:'Educação',fusion}]}]});
test('GSAP gera chaves ordenadas e reproduzíveis em vez de depender da reprodução',()=>{
  for(const name of ['arc','drift','pulse'])for(const fps of [23.976,30,60]){
    const g={keys:{},values:{posX:17,posY:-80,scale:.82}};
    motion.sequence(g,name,3,fps,1920);
    for(const [key,a] of Object.entries(g.keys)){
      assert.ok(a.length>=6&&a.length<=73&&a.every(([t,v],i)=>Number.isFinite(v)&&t<=3&&(!i||t>a[i-1][0])));
      assert.equal(a.at(-1)[1],g.values[key]);
      assert.ok(a.some(([,v])=>v!==g.values[key]));
    }
  }
});
test('O estilo salva a tipografia sem conteúdo e restaura a duração de outra composição',()=>{
  for(const typeIn of ['wave','rise','stamp','words','letters']){
    const g={typeIn,typeFace:'editorial',tempo:1.6,values:{},keys:{}};
    const src=input(3,g);
    const m=M.validate(M.read(src,1920,1080));
    assert.ok(!JSON.stringify(m).includes('Educação'));
    const dst=input(2);
    assert.equal(M.apply(dst,m,{motion:true},{},1080,1920).changed.length,1);
    const n=dst.tracks[0].clips[0].fusion;
    assert.equal(n.typeIn,typeIn);assert.equal(n.typeFace,g.typeFace);assert.equal(n.tempo,g.tempo);
  }
});
test('Trocas seguem a origem, velocidade e cortes já feitos, sem duplicação',()=>{
  const frames=[{at:5,score:.14},{at:6,score:.09},{at:7,score:.01}];
  const a=KlipeEdit.candidates(frames,[{src:'v',startSec:0,endSec:5},{src:'v',startSec:5,endSec:9,srcStart:5,speed:2},{src:'b',startSec:1,endSec:9}],'v',24);
  assert.deepEqual(a.map(v=>[v.time,v.exists]),[[5,true],[5.5,false]]);
  const {parse}=require('../klipe-shots.cjs');
  assert.deepEqual(parse('frame:0 pts_time:5.5000\r\nlavfi.scene_score=0.1420\r\n'),[{at:5.5,score:.142}]);
});
