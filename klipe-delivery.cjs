'use strict';
const fs=require('node:fs'),path=require('node:path');
const exec=require('node:util').promisify(require('node:child_process').execFile);
const jobs=new Map();
async function handle(req,res,slug,cfg,python,revision){
 const answer=(o,s=200)=>{res.writeHead(s,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(o))};
 try{
  let text='';req.setEncoding('utf8');
  for await(const x of req){text+=x;if(text.length>4096)return answer({error:'Pedido longo.'},413)}
  const q=JSON.parse(text),rev=revision(cfg),dir=path.dirname(cfg);
  if(!rev||fs.realpathSync(cfg)!==path.join(fs.realpathSync(__dirname),'public','projects',slug,'edit_config.json'))return answer({error:'Projeto ausente.'},400);
  const root=path.join(dir,'renders');
  if(fs.existsSync(root)&&fs.realpathSync(root)!==path.join(path.dirname(fs.realpathSync(cfg)),'renders'))return answer({error:'Destino inválido.'},400);
  if(q.action==='list'||q.action==='preview'){
    const results=[];
    if(fs.existsSync(root))for(const id of fs.readdirSync(root).filter(n=>/^entrega-[a-f0-9]{12}$/.test(n))){
      try{
        const p=path.join(root,id,'entrega.json');
        if(fs.realpathSync(p)!==path.join(fs.realpathSync(root),id,'entrega.json')||fs.statSync(p).size>64000)continue;
        const meta=JSON.parse(fs.readFileSync(p,'utf8'));
        if(meta.revision===rev||meta.action==='levels')results.push({...meta,id,time:fs.statSync(p).mtimeMs});
      }catch{}
    }
    if(q.action==='preview'){
      const recent=results.filter(r=>r.action==='levels').sort((a,b)=>b.time-a.time)[0];
      const urls={};
      for(const [src,row] of Object.entries(recent?.copies||{}))try{
        if(!src.startsWith('projects/'+slug+'/')||src.includes('..')||src.includes('\\')||!/^levels-\d+\.mp4$/.test(row.file))continue;
        const input=path.join(__dirname,'public',src),copy=path.join(root,recent.id,row.file);
        if(!fs.realpathSync(input).startsWith(fs.realpathSync(dir)+path.sep)||fs.realpathSync(copy)!==path.join(fs.realpathSync(root),recent.id,row.file))continue;
        const st=fs.statSync(input);
        if(st.size===row.size&&Math.abs(st.mtimeMs-row.mtime)<2)urls['/'+src]='/projects/'+slug+'/renders/'+recent.id+'/'+row.file;
      }catch{}
      return answer(urls);
    }
    const sources=fs.readdirSync(dir).filter(n=>/\.(wav|flac|mp3|m4a|dng|nef|arw|cr2|cr3)$/i.test(n));
    return answer({revision:rev,sources,results:results.sort((a,b)=>b.time-a.time),job:jobs.get(slug)});
  }
  if(q.revision!==rev)return answer({error:'A montagem mudou. Reabra Entrega.'},409);
  if(!['master','audio','loudness','levelmix','temporal','testnr','pq','raw','pack','offline','levels'].includes(q.action))return answer({error:'Ação inválida.'},400);
  if(jobs.get(slug)?.running)return answer({error:'Já existe uma entrega em andamento.'},409);
  const job={running:true,action:q.action};
  jobs.set(slug,job);
  const task=exec(python(),['-B','klipe_delivery.py',slug],{cwd:__dirname,timeout:7200000,windowsHide:true,maxBuffer:2**20});
  task.child.stdin.on('error',()=>{});task.child.stdin.end(JSON.stringify(q));
  task.then(({stdout})=>{const result=JSON.parse(stdout);job.error=result.error;job.id=result.id})
    .catch(e=>{console.warn('[Entrega]',e.stderr?.slice(-650));job.error='Não foi possível concluir. Confira o registro do servidor.'})
    .finally(()=>{job.running=false});
  return answer(job,202);
 }catch{return answer({error:'Falha ao ler o projeto ou iniciar a entrega.'},400)}
}
module.exports={handle};
