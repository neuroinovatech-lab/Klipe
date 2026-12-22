const test=require('node:test');
const assert=require('node:assert/strict');
const {Mixer,normalize}=require('../public/klipe-mix.js');
function render(mix,levels,solo){
 const n=48000;
 const inputs=levels.map(l=>[new Float32Array(n).fill(l)]);
 const left=new Float32Array(n),right=new Float32Array(n);
 const m=new Mixer(48000,mix,solo);
 m.process(inputs,left,right,true);
 return {l:left[n-1],r:right[n-1],meters:m.levels()};
}
const near=(actual,expected)=>assert.ok(Math.abs(actual-expected)<1e-5,actual+' != '+expected);
test('mixagem neutra soma os três canais e preserva estéreo',()=>{
 const {l,r}=render({},[.25,.1,.2]);
 near(l,.55);near(r,.55);
});
test('solo não vaza para a configuração e mute silencia a saída',()=>{
 const {l,r}=render({sfx:{pan:100}},[.4,.3,.2],['sfx']);
 near(l,0);near(r,.3);
 near(render({master:{mute:true}},[1,1,1]).l,0);
 assert.equal(normalize({voice:{solo:true}}).voice.solo,undefined);
});
test('fader em decibéis, compressor e limite de pico',()=>{
 near(render({sfx:{gain:-6}},[0,1,0]).l,10**(-6/20));
 near(render({limit:true},[1,1,1]).l,.89125);
 assert.ok(render({voice:{comp:100}},[1,0,0]).l<.4);
});
test('a música só abaixa com fala, sem alterar o SFX',()=>{
 near(render({duck:12},[.3,.1,.5]).l,.4+.5*10**(-12/20));
 near(render({duck:12,voice:{mute:true}},[.3,.1,.5]).l,.6);
});
test('LUFS momentâneo e picos reais, seno de 1 kHz em estéreo',()=>{
 const channel=Float32Array.from({length:48000},(_,i)=>.1*Math.sin(Math.PI*i/24));
 const m=new Mixer();m.process([[channel,channel]],new Float32Array(48000),new Float32Array(48000),true);
 const v=m.levels();near(v.peak[0][0],-20);assert.ok(Math.abs(v.lufs+20)<.1);
 assert.equal(m.levels().peak[0][0],-120);
});

test('O limiar afeta a música e a curva reage aos tempos configurados',()=>{
 near(render({duck:12,duckThreshold:-10},[.1,.2,.3]).l,.6);
 const d=(attack,release)=>{
   const dsp=new Mixer(48000,{duck:12,duckAttack:attack,duckRelease:release});
   const run=(n,a)=>{const b=new Float32Array(n);dsp.process([[new Float32Array(n).fill(a)],[],[new Float32Array(n).fill(.3)]],b,new Float32Array(n));return b.at(-1)};
   return [run(2400,.3),run(48000,0)];
 };
 const quick=d(5,50),slow=d(300,1800);
 assert.ok(quick[0]<slow[0]&&quick[1]>slow[1]);
 assert.equal(normalize({duckAttack:-4}).duckAttack,5);
});
