const {test}=require('node:test'),assert=require('node:assert/strict'),os=require('node:os'),fs=require('node:fs'),path=require('node:path');
const {validate,remember,analyze}=require('../klipe-narrativa.cjs');
test('remove enumeração isolada sem alterar a transcrição e reabre no cache',async t=>{
 const rows=['Quarto ponto.','O que houve?','Os cartões ficaram longe.','O apoio precisa chegar.'].map((text,i)=>({text,start:i*7,end:i*7+6.8}));
 const folder=fs.mkdtempSync(path.join(os.tmpdir(),'klipe-narrativa-'));
 t.after(()=>fs.rmSync(folder,{recursive:true,force:true}));
 const picked=validate(rows,{historias:[{inicio:0,meio:2,fim:3,titulo:'Teste',gancho:'Apoio',desfecho:'Ação'}]});
 assert.equal(picked[0].start,7);
 remember(folder,rows,picked);
 assert.deepEqual(await analyze(rows,folder),picked);
 assert.equal(rows[0].text,'Quarto ponto.');
});
