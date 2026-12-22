// Fila local de comandos de montagem. Não grava a configuração do vídeo.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const root=__dirname;
function queuePath(project,reel){
  if(!/^[a-zA-Z0-9_-][a-zA-Z0-9_.-]*$/.test(project))throw Error('Projeto inválido');
  if(reel&&!/^[a-z0-9-]{1,64}$/.test(reel))throw Error('Sequência inválida');
  return path.join(root,'data','live-'+project+(reel?'@'+reel:'')+'.json');
}
function read(project,revision,now=Date.now(),reel=''){
  if(!project)return [];
  try{
    const p=queuePath(project,reel);
    if(!fs.existsSync(p)||fs.statSync(p).size>131072)return [];
    return JSON.parse(fs.readFileSync(p,'utf8')).filter(e=>e.revision===revision&&e.time>now-30000&&e.time<=now);
  }catch{return []}
}
function send(project,ops,reel=''){
  const p=queuePath(project,reel);
  if(!Array.isArray(ops)||!ops.length||ops.length>100)throw Error('Use de 1 a 100 operações por lote.');
  for(const op of ops){
    if(!['cut','sfx','move','zoom','model','motion','title','grade','sound'].includes(op?.type)||!Number.isFinite(op.at)||op.at<0)throw Error('Operação inválida.');
    if(['sfx','move'].includes(op.type)&&!op.id)throw Error('Indique o ID do SFX na montagem.');
  }
  const file=path.join(root,'public','projects',project,reel?'reel-'+reel+'.json':'edit_config.json');
  const revision=crypto.createHash('sha1').update(fs.readFileSync(file)).digest('hex').slice(0,16);
  const id=crypto.randomUUID(),time=Date.now();
  const batch={id,time,revision,ops};
  fs.mkdirSync(path.dirname(p),{recursive:true});
  const lock=p+'.lock',fd=fs.openSync(lock,'wx');
  try{
    const payload=JSON.stringify([...read(project,revision,Date.now(),reel),batch]);
    if(Buffer.byteLength(payload)>131072)throw Error('Fila cheia. Aguarde o próximo lote.');
    fs.writeFileSync(p+'.'+id,payload,{flag:'wx'});
    fs.renameSync(p+'.'+id,p);
  }finally{fs.closeSync(fd);fs.unlinkSync(lock)}
  return {id,time,revision,count:ops.length};
}
module.exports={send,read};
if(require.main===module){
  const [project,type,at,x,y]=process.argv.slice(2);
  const ops=type==='--json'?JSON.parse(fs.readFileSync(0,'utf8')):[{type,at:Number(at),
    ...(type==='zoom'?{duration:Number(x),scale:Number(y)}:type==='cut'?{}:{id:x})}];
  console.log('Lote local disponível por 30 s para a aba Ao vivo. Confira a timeline antes de salvar.',send(project,ops));
}
