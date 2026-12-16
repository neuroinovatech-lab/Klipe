const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {dimensions} = require('../public/klipe-monitor');
const {preview, sourceFile} = require('../desktop-proxy');

test('monitor UHD, QHD, 1080p e 720p, inclusive em vertical',()=>{
  for(const [mode,w,h] of [['2160',3840,2160],['1440',2560,1440],['1080',1920,1080],['720',1280,720]]){
    assert.deepEqual(dimensions(3840,2160,mode),[w,h]);
    assert.deepEqual(dimensions(2160,3840,mode),[h,w]);
  }
  assert.deepEqual(dimensions(1920,1080,'2160'),[1920,1080]);
  assert.deepEqual(dimensions(3840,2160,'2160',2048),[2048,1152]);
  assert.deepEqual(dimensions(1080,1080,'720'),[720,720]);
});
test('auto ajusta o monitor sem ampliar',()=>{
  assert.deepEqual(dimensions(3840,2160,'auto',4096,460),[1280,720]);
  assert.deepEqual(dimensions(3840,2160,'auto',4096,1820),[1920,1080]);
  assert.deepEqual(dimensions(640,360,'auto',4096,900),[640,360]);
});
test('proxy limitado à mídia do projeto e tamanho conhecido, consulta não transcodifica',async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'klipe-monitor-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  fs.mkdirSync(path.join(root,'projects','one'),{recursive:true});
  const src='projects/one/video.mp4';
  fs.writeFileSync(path.join(root,src),'teste');
  assert.throws(()=>sourceFile(root,'two',src));
  assert.throws(()=>sourceFile(root,'..',src));
  await assert.rejects(preview(root,'one',src,null,'9999',true));
  assert.equal((await preview(root,'one',src,null,'1080',false)).state,'idle');
  assert(!fs.existsSync(path.join(root,'.preview_cache')));
});
