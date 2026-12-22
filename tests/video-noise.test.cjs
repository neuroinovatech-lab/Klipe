const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'), os=require('node:os'), path=require('node:path');
const {resolveMedia,filter}=require('../video-noise');
test('ruído de vídeo respeita os extremos e rejeita parâmetros fora do intervalo',()=>{
  assert.equal(filter(55),'hqdn3d=2.640:3.520:6.600:7.920');
  assert.equal(filter(100),'hqdn3d=4.800:6.400:12.000:14.400');
  for(const value of [NaN, -1, 0, 3.2, '24',101]) assert.throws(()=>filter(value));
});
test('processamento aceita só o vídeo local do projeto ativo',t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'nr-klipe-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  for(const name of ['a','b']){
    fs.mkdirSync(path.join(root,'projects',name),{recursive:true});
    fs.writeFileSync(path.join(root,'projects',name,'a.mp4'),'');
  }
  assert.ok(resolveMedia(root,'a','projects/a/a.mp4').endsWith('a.mp4'));
  assert.throws(()=>resolveMedia(root,'a','projects/b/a.mp4'));
  assert.throws(()=>resolveMedia(root,'..','projects/a/a.mp4'));
});
