const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {review}=require('../klipe-review.cjs');
test('Revisão por quadro e versão, conflito de abas e isolamento de sequências',t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'klipe-review-'));
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const call=(op,file='principal',ver='r1')=>review(dir,file,ver,{fps:24,videoDuration:5},op);
 const list={action:'list'},a={revision:'r1',version:0,action:'add',frame:119,text:'  Checar entrada  ',owner:'Equipe'};
 for(const bad of [{frame:120},{frame:-1},{frame:1.2},{owner:'x'.repeat(61)},{text:' '}])assert.equal(call({...a,...bad})[0],400);
 const [status,b]=call(a);assert.equal(status,200);assert.equal(b.notes[0].text,'Checar entrada');
 assert.equal(call(a)[0],409);assert.equal(call(list,'reel')[1].notes.length,0);
 const id=b.notes[0].id,assign={action:'assign',id,revision:'r1',version:1,owner:'Cor'};
 assert.equal(call(assign,'principal','r2')[0],409);
 assert.equal(call(assign)[1].notes[0].owner,'Cor');
 const done={action:'status',id,version:2,revision:'r2',done:true};
 const note=call(done,'principal','r2')[1].notes[0];
 assert.equal(note.revision,'r1');assert.equal(note.done,true);
 assert.equal(call({...done,version:3,done:false},'principal','r2')[1].notes[0].done,false);
});
