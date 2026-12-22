const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {snapshot,fala}=require('../shorts-api.js');

test('Short vertical usa somente a sequência salva para esse intervalo e projeto',t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'klipe-shorts-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const config=path.join(dir,'edit_config.json'),file=path.join(dir,'reel-short-exemplo.json');
  const clip={id:'exemplo',index:1,startSec:4,endSec:9},projeto={shortsClips:[clip]};
  const seq={videoSrc:'projects/'+path.basename(dir)+'/base.mp4',aspectRatio:'9:16',width:1080,height:1920};
  fs.writeFileSync(file,JSON.stringify(seq));
  assert.deepEqual(snapshot(config,projeto,{...clip,id:'outro',sequencia:{}}).sequencia,seq);
  assert.equal(snapshot(config,projeto,{...clip,endSec:10,sequencia:seq}).sequencia,null);
  assert.throws(()=>snapshot(config,projeto,{...clip,endSec:10,requireVertical:true}),/ausente/);
  fs.writeFileSync(file,JSON.stringify({...seq,width:1920}));
  assert.throws(()=>snapshot(config,projeto,clip),/formato/);
  fs.writeFileSync(path.join(dir,'transcription.json'),JSON.stringify([{start:4,end:6,text:'Palavras'}]));
  assert.equal(fala(config,projeto).captions[0].text,'Palavras');
  assert.equal(projeto.captions,undefined);
});
