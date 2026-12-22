const test=require('node:test'),assert=require('node:assert/strict');
const {review}=require('../klipe-review.cjs');
const fs=require('fs'),os=require('os'),path=require('path');
test('Notas por versão entre duas instalações preservam resoluções locais e não importam pacotes parciais',t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'review-rt-'));
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const call=(root,op)=>review(path.join(dir,root),'projects/test/edit_config.json','v',{fps:25,videoDuration:4},{version:0,revision:'v',...op});
 const [,result]=call('mac',{action:'add',frame:76,text:'Revisar título',owner:'Montagem'});
 const pack={format:'klipe-review-1',project:'test',revision:'v',notes:result.notes};
 const merge={action:'merge',package:pack};
 for(const change of [{revision:'diferente'},{project:'outro'},{notes:[...result.notes,{...result.notes[0],frame:100}]}]){
   assert.equal(call('windows',{...merge,package:{...pack,...change}})[0],400);
   assert.equal(call('windows',{action:'list'})[1].notes.length,0);
 }
 assert.equal(call('windows',merge)[1].notes.length,1);
 const next=call('windows',{version:1,action:'status',id:result.notes[0].id,done:true})[1];
 assert.equal(call('windows',merge)[0],409);
 assert.deepEqual(call('windows',{...merge,version:2})[1],next);
});
