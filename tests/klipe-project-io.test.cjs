const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {atomicSave,rate,spine}=require('../klipe-project-io.cjs');
test('falha depois da sincronização e antes da troca preserva a versão anterior',t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'klipe-save-')),f=path.join(dir,'config.json');
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 atomicSave(f,{v:1});
 const m=t.mock.method(fs,'renameSync',()=>{throw Error('interrompido')});
 assert.throws(()=>atomicSave(f,{v:2}),/interrompido/);
 assert.equal(JSON.parse(fs.readFileSync(f)).v,1);assert.deepEqual(fs.readdirSync(dir),['config.json']);
 m.mock.restore();atomicSave(f,{v:3});assert.equal(JSON.parse(fs.readFileSync(f)).v,3);
});
test('XML mantém a cadência inteira e fracionária',()=>{
 for(const f of [24,25,30,50,60])assert.deepEqual(rate(f),[1,f]);
 for(const f of [24000,30000,60000])for(const n of [f/1001,+(f/1001).toFixed(3)])assert.deepEqual(rate(n),[1001,f]);
});
test('XML preserva dez planos e desloca a conexão para o tempo da fonte',()=>{
 const config={videoDuration:10,fps:24,videoClips:Array.from({length:10},(_,i)=>({startSec:i,endSec:i+1,srcStart:i+4}))};
 const {xml}=spine(config,(a,b=0)=>(a-b)+'s',String,[{at:4.5,xml:'<gap offset="@time"/>'}]);
 assert.equal(xml.match(/<asset-clip/g).length,10);assert.match(xml,/<gap offset="8.5s"/);
 config.videoClips[3].speed=1.25;assert.throws(()=>spine(config,String,String,[]));
});
test('timecode NDF identifica o quadro exibido entre duas bordas',()=>{
 const {KlipeEdit}=require('../public/klipe-edit.js');
 assert.equal(KlipeEdit.code(2,24000/1001),'00:00:01:23');
 assert.equal(KlipeEdit.code(48*1001/24000,24000/1001),'00:00:02:00');
});

test('timecode de câmera em 23,976 e relógio drop-frame em 29,97 e 59,94',()=>{
 const {timecodeFrames:f}=require('../klipe-project-io.cjs');
 assert.equal(f(null,24),0);
 assert.equal(f('01:00:00:00',24000/1001),86400);
 assert.equal(f('01:00:00;00',30000/1001),107892);
 assert.equal(f('01:00:00;00',60000/1001),215784);
 assert.throws(()=>f('01:00:00;00',24));
 assert.throws(()=>f('01:00:00:24',24));
});
test('origem de câmera desloca mídia e conexões sem mudar o início do projeto',()=>{
 const {xml}=spine({videoDuration:2,fps:24},(a,b=0)=>(a-b)+'s',String,[{at:1,xml:'<gap offset="@time"/>'}],3600);
 assert.match(xml,/offset="0s".*start="3600s"/);assert.match(xml,/<gap offset="3601s"/);
});

test('referências de título e zoom não recortam V1 no Resolve',()=>{
 const {xml}=spine({videoDuration:2,fps:25},(a,b=0)=>(a-b)+'s',s=>s.replace(/&/g,'&amp;'),[
 {at:1,marker:'A & B'},{at:1,marker:'Zoom'},{at:.5,xml:'<asset-clip offset="@time"/>'}],3600,'1/25s');
 assert.doesNotMatch(xml,/<gap/);
 assert.match(xml,/<asset-clip offset="3600.5s"\/>.*<marker start="3601s" duration="1\/25s" value="A &amp; B \/ Zoom"\/>/);
});
