const test=require('node:test'),assert=require('node:assert/strict');
const {validate,handle}=require('./lut-api');
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os'),http=require('node:http');
const valid='TITLE "Cor"\nLUT_3D_SIZE 2\n'+Array.from({length:8},(_,i)=>[i&1,i>>1&1,i>>2].join(' ')).join('\n');
test('recusa arquivos incompletos e LUTs fora do domínio da prévia',()=>{
 assert.ok(validate(valid));
 for(const bad of ['',valid.slice(0,-5),valid+'\n0 0 0',valid.replace('0 0 0','nan 1 2'),valid.replace('SIZE 2','SIZE 128'),'DOMAIN_MAX 3 3 3\n'+valid])assert.equal(validate(bad),false);
});
test('importação isolada, sem sobrescrever LUT existente ou gravar a timeline',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'klipe-lut-'));
 const dir=path.join(root,'projects','teste');
 await fs.mkdir(dir,{recursive:true});
 const server=http.createServer((req,res)=>handle(req,res,new URL(req.url,'http://localhost'),root,'teste'));
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 t.after(async()=>{server.close();await fs.rm(root,{recursive:true,force:true})});
 const base='http://127.0.0.1:'+server.address().port+'/api/color/luts';
 const post=(name,body)=>fetch(base+'?name='+encodeURIComponent(name),{method:'POST',headers:{'content-type':'application/octet-stream','x-klipe-cube':'1'},body});
 assert.equal((await post('fora.cube','abc')).status,422);
 assert.equal((await post('../fora.cube',valid)).status,400);
 const {key}=await (await post('Azul verão.cube',valid)).json();
 assert.match(key,/^User_Azul_verao_/);
 assert.equal((await (await post('Azul verão.cube',valid)).json()).key,key);
 assert.deepEqual((await (await fetch(base)).json()).keys,[key]);
 assert.deepEqual(await fs.readdir(dir),['luts']);
 assert.equal(await fs.readFile(path.join(dir,'luts',key+'.cube'),'utf8'),valid);
});
