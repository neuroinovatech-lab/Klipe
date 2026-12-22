const {test}=require('node:test'),assert=require('node:assert/strict');
const {KlipeSplit}=require('../public/klipe-split'),{KlipeGrade}=require('../public/klipe_player');
const mix=require('../public/klipe-mix');
test('Dividir conserva máscara, rotação, escala e automação de voz nos dois lados',()=>{
  for(const t of [.01,1,5.23,23.8,24.98]){
    const src={startSec:5,endSec:30,advancedGrade:{mask:{angle:15},keys:Array.from({length:24},(_,i)=>({t:i+.1,x:i,y:2*i,scale:90+i,angle:i}))},
      audioKeys:[{t:0,db:-10},{t:11,db:2},{t:24,db:-5}]};
    const a=structuredClone(src),b=structuredClone(src);b.startSec+=t;
    KlipeSplit.split(a,b,mix,KlipeGrade);
    for(const c of [a,b])assert.ok(c.advancedGrade.keys.length<=24&&c.advancedGrade.keys.every(k=>k.t>=0));
    for(let u=0;u<25;u+=.047){
      const c=u<t?a:b,offset=u<t?0:t;
      const pose=(v,sec)=>KlipeGrade.position(v.advancedGrade.mask,v.advancedGrade.keys,sec);
      for(const k of ['x','y','scale','angle'])assert.ok(Math.abs(pose(src,u)[k]-pose(c,u-offset)[k])<.000001);
      assert.ok(Math.abs(mix.value(src,u)-mix.value(c,u-offset))<.000001);
    }
  }
});
