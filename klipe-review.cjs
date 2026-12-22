'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
function review(root,file,revision,cfg,op) {
  if(!revision||!op||typeof op!=='object')return [400,{error:'Pedido inválido.'}];
  const key=crypto.createHash('sha256').update(path.resolve(file)).digest('hex');
  const dir=path.join(root,'review'),dest=path.join(dir,key+'.json');
  const book=fs.existsSync(dest)?JSON.parse(fs.readFileSync(dest,'utf8')):{version:0,notes:[]};
  const state=()=>({revision,version:book.version,notes:book.notes});
  if(op.action==='list')return [200,state()];
  if(op.revision!==revision||op.version!==book.version)
    return [409,{...state(),error:'Outra edição foi salva. Confira as mudanças antes de tentar de novo.'}];
  const text=typeof op.text==='string'?op.text.trim():'',owner=typeof op.owner==='string'?op.owner.trim():'';
  const invalid=()=>[400,{error:'Confira o quadro, o comentário e o responsável.'}];
  if(op.action==='merge'){
    const p=op.package,fps=Number(cfg.fps),end=Math.round(Number(cfg.videoDuration)*fps);
    if(!p||p.format!=='klipe-review-1'||p.project!==path.basename(path.dirname(file))||
        p.revision!==revision||!Array.isArray(p.notes)||p.notes.length>2000)
      return [400,{error:'Use as notas da mesma montagem e versão salva.'}];
    const ids=new Set(book.notes.map(v=>v.id)),rows=[];
    for(const n of p.notes){
      if(!n||typeof n.id!=='string'||!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(n.id)||
         n.revision!==revision||n.fps!==fps||!Number.isSafeInteger(n.frame)||n.frame<0||!(n.frame<end)||
         typeof n.text!=='string'||!n.text.trim()||n.text.length>1000||typeof n.owner!=='string'||n.owner.length>60||
         typeof n.done!=='boolean'||!Number.isSafeInteger(n.created))return invalid();
      if(ids.has(n.id))continue;
      ids.add(n.id);
      rows.push({id:n.id,revision,frame:n.frame,fps,text:n.text.trim(),owner:n.owner.trim(),done:n.done,created:n.created});
    }
    if(book.notes.length+rows.length>2000)return [400,{error:'Limite de 2.000 notas nesta sequência.'}];
    if(!rows.length)return [200,state()];
    book.notes.unshift(...rows);
  }else if(op.action==='add'){
    const fps=Number(cfg.fps),end=Math.round(Number(cfg.videoDuration)*fps);
    if(!Number.isSafeInteger(op.frame)||op.frame<0||!(fps>0&&op.frame<end)||!text||text.length>1000||owner.length>60)return invalid();
    if(book.notes.length>=2000)return [400,{error:'Limite de 2.000 notas nesta sequência.'}];
    book.notes.unshift({id:crypto.randomUUID(),revision,frame:op.frame,fps,text,owner,done:false,created:Date.now()});
  }else{
    const note=book.notes.find(n=>n.id===op.id);
    if(!note)return invalid();
    if(op.action==='status'&&typeof op.done==='boolean')note.done=op.done;
    else if(op.action==='assign'&&typeof op.owner==='string'&&owner.length<=60)note.owner=owner;
    else return invalid();
  }
  book.version++;
  fs.mkdirSync(dir,{recursive:true});
  const tmp=dest+'.'+crypto.randomUUID()+'.tmp';
  try{fs.writeFileSync(tmp,JSON.stringify(book),{flag:'wx',mode:0o600});fs.renameSync(tmp,dest)}
  finally{if(fs.existsSync(tmp))fs.unlinkSync(tmp)}
  return [200,state()];
}
async function handle(req,res,root,file,getRevision,readConfig){
  const reply=(status,data)=>{res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(data))};
  try{
    const data=[];let total=0;
    for await(const chunk of req){
      total+=chunk.length;
      if(total>16*1024*1024)return reply(413,{error:'Comentário muito longo.'});
      data.push(chunk);
    }
    let op;
    try{op=JSON.parse(Buffer.concat(data).toString('utf8'))}catch{return reply(400,{error:'Pedido inválido.'})}
    // Ler e conferir só após a chegada do corpo. As gravações de ambas as abas
    // passam pela mesma instância local, sem await entre leitura e rename.
    reply(...review(root,file,getRevision(file),['add','merge'].includes(op?.action)?readConfig():null,op));
  }catch{reply(500,{error:'Falha ao acessar as notas locais. O vídeo não foi alterado.'})}
}
module.exports={review,handle};
