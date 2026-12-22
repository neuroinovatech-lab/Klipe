'use strict';
// Importações explícitas somente. O registro da mídia não escreve a montagem.
const fs=require('node:fs'), path=require('node:path'),crypto=require('node:crypto');
const {spawn,execFile}=require('node:child_process');
const {promisify}=require('node:util');
const {pipeline}=require('node:stream/promises');
const {createInterface}=require('node:readline');
const allowed=/\.(mov|mp4|m4v|mkv|webm|avi|mxf|mts|m2ts)$/i;
const own=/^(?:estudio-azul-|base-camera-)[a-f\d]{24}\.mp4$/i;
const key=()=>crypto.randomBytes(12).toString('hex');
function check(ok,msg){if(!ok)throw Error(msg)}
function regular(f){const s=fs.lstatSync(f,{throwIfNoEntry:false});return !!s?.isFile() && s.size>0}
function safeDir(root,n){
 const d=path.join(root,n);
 if(!fs.existsSync(d))fs.mkdirSync(d);
 check(fs.lstatSync(d).isDirectory()&&fs.realpathSync(d)===d,'Pasta de mídia inválida.');
 return d;
}
module.exports=function({PUBLIC_DIR,pythonExe,studio,gravarConfig,listBrolls}){
 const root=fs.realpathSync(PUBLIC_DIR);
 const script=path.resolve(PUBLIC_DIR,'../tools/estudio/automatico.py');
 const pending=[],active=new Set();
 let busy=false;
 function paths(slug){
   check(typeof slug==='string'&&/^[a-zA-Z0-9_.-]+$/.test(slug)&&!['.','..'].includes(slug),'Projeto inválido.');
   const dir=path.join(root,'projects',slug),cfg=path.join(dir,'edit_config.json');
   check(regular(cfg)&&fs.realpathSync(dir)===dir,'Abra um projeto local válido.');
   return {dir,cfg,reg:path.join(dir,'.klipe-cameras.json')};
 }
 function list(slug){
   const {reg}=paths(slug);
   if(!fs.existsSync(reg))return [];
   check(regular(reg),'Registro de câmeras inválido.');
   const data=JSON.parse(fs.readFileSync(reg,'utf8'));
   check(Array.isArray(data)&&data.every(r=>/^[a-f0-9]{24}$/.test(r.id)&&typeof r.src==='string'&&
    r.src.startsWith('projects/'+slug+'/')&&r.output==='projects/'+slug+'/base-camera-'+r.id+'.mp4'),'Registro de mídia incompatível.');
   return data;
 }
 function save(slug,rows){
   const {reg}=paths(slug),temp=reg+'.'+key();
   fs.writeFileSync(temp,JSON.stringify(rows),{flag:'wx',mode:0o600});fs.renameSync(temp,reg);
 }
 function change(slug,id,patch){
   const rows=list(slug),r=rows.find(a=>a.id===id);if(!r)return false;
   Object.assign(r,patch);save(slug,rows);return true;
 }
 const running=new Map();
 function run(slug,r,input,out,anchor,referenceFile){
   const env=studio.environment();
   const options=JSON.stringify({name:r.name,h264:r.h264,anchor,referenceFile});
   return new Promise((resolve,reject)=>{
     const proc=spawn(pythonExe(),[script,input,out,options],{env,windowsHide:true,stdio:['ignore','pipe','pipe']});
     let error='',result;
     proc.on('error',reject);
     proc.stderr.setEncoding('utf8').on('data',s=>{error=(error+s).slice(-1800)});
     createInterface({input:proc.stdout}).on('line',s=>{
       let v;try{v=JSON.parse(s)}catch{return}
       if(v.result){result=v.result;return}
       if(typeof v.message==='string')running.set(r.id,{status:'running',message:v.message.slice(0,130),
        progress:Math.max(running.get(r.id)?.progress||1,Math.min(99,+v.progress||1))});
     });
     proc.on('close',code=>{
       if(!code&&result?.profile)return resolve(result);
       const msg=error.trim().split('\n').at(-1);
       reject(Error(msg && !/[\\/]/.test(msg)?msg.slice(0,220):'Falha no tratamento. Original preservado.'));
     });
   });
 }
 async function apply(slug,id){
   const rows=list(slug),r=rows.find(a=>a.id===id);
   if(!r||r.status!=='pending')return;
   const src=studio.source(slug,r.src);
   check(hash(src.signature)===r.signature,'A fonte mudou durante a análise.');
   const anchor=rows.find(a=>a.role==='main'&&a.status==='done')?.info?.anchor;
   // Uma câmera adicional também pode chegar a um projeto já aprovado.
   let referenceFile=null;
   if(!anchor&&r.role!=='main'){
     try{
       const cfg=JSON.parse(fs.readFileSync(paths(slug).cfg,'utf8'));
       if(cfg.videoSrc!==r.src&&cfg.videoDuration>0){
         referenceFile=studio.source(slug,cfg.videoSrc,true).file;
       }
     }catch{}
   }
   const temp=fs.mkdtempSync(path.join(src.folder,'.camera-'));
   try{
     running.set(id,{status:'running',progress:1,message:'Analisando a câmera'});
     const out=path.join(temp,'saida.mp4');
     const info=await run(slug,r,src.file,out,r.role==='main'?null:anchor,referenceFile);
     if(!list(slug).some(a=>a.id===id))return;
     check(studio.source(slug,r.src).signature===src.signature&&regular(out),'A fonte mudou durante o tratamento.');
     fs.linkSync(out,path.join(root,r.output));
     change(slug,id,{status:'done',progress:100,info,message:'Tratamento pronto'});
   }finally{fs.rmSync(temp,{recursive:true,force:true})}
 }
 async function next(){
   if(busy)return;
   busy=true;
   try{
    while(pending.length){
      const [slug,id]=pending.shift();
      try{await apply(slug,id)}
      catch(e){try{change(slug,id,{status:'review',message:e.message.includes('/Users/')?'Confira o formato e o acesso à mídia.':e.message})}catch{}}
      finally{active.delete(id);running.delete(id)}
    }
   }finally{busy=false}
 }
 function schedule(slug,r){
   if(active.has(r.id)||r.status!=='pending')return;
   active.add(r.id);pending.push([slug,r.id]);setImmediate(next);
 }
 const hash=s=>crypto.createHash('sha256').update(s).digest('hex');
 function enqueue(slug,src,role,name,h264,approved=false){
   let rows=list(slug);
   if(role==='main')rows=rows.filter(r=>r.role!=='main');
   const {signature}=studio.source(slug,src);
   const id=key();
   const r={id,src,role,name:path.basename(name).slice(0,180),h264,output:'projects/'+slug+'/base-camera-'+id+'.mp4',
     signature:hash(signature),status:approved?'review':'pending',message:approved?'Versão já tratada. Mantido o arquivo importado.':'Na fila'};
   if(role==='main')rows.unshift(r);else rows.push(r);
   save(slug,rows);schedule(slug,r);return r;
 }
 async function probe(target){
    const {stdout}=await promisify(execFile)(studio.environment().KLIPE_FFPROBE,['-v','error','-select_streams','v:0','-show_entries',
       'stream=width,height,r_frame_rate,avg_frame_rate,duration:format=duration','-of','json',target],{windowsHide:true,timeout:60000});
    const p=JSON.parse(stdout),v=p.streams?.[0];
    check(v?.width&&v.height,'O arquivo não tem uma faixa de vídeo válida.');
    const [a,b]=(v.avg_frame_rate&&v.avg_frame_rate!=='0/0'?v.avg_frame_rate:v.r_frame_rate).split('/').map(Number);
    const duration=Number(v.duration||p.format?.duration),fps=a/b;
    check(Number.isFinite(duration)&&duration>0&&fps>0&&Number.isFinite(fps),'Não foi possível medir a duração do vídeo.');
    return {width:v.width,height:v.height,fps,duration};
 }
 async function ingest(slug,name,input,role,h264){
   const {dir,cfg}=paths(slug);
   check(allowed.test(name),'Escolha um arquivo de vídeo compatível.');
   const extra=role!=='main',folder=extra?safeDir(dir,'brolls'):dir;
   const ext=path.extname(name).toLowerCase();
   const dest=path.join(folder,(extra?'broll_'+key():('video_preview'+(fs.existsSync(path.join(dir,'video_preview'+ext))?'-'+key():'')))+ext);
   const temp=path.join(folder,'.import-'+key()+'.part');
   try{
     if(typeof input==='string'){
       check(path.isAbsolute(input)&&fs.statSync(input).isFile(),'Arquivo de vídeo ausente.');
       await fs.promises.copyFile(input,temp,fs.constants.COPYFILE_EXCL|fs.constants.COPYFILE_FICLONE);
     }else await pipeline(input,fs.createWriteStream(temp,{flags:'wx'}));
     const meta=await probe(temp);
     // Try the local catalog only after the probe and before recording the source signature.
     if(process.platform==='win32'){
       const home=path.resolve(root,'../..');
       const vault=path.join(home,'Acervo','acervo.py');
       const enabled=path.join(home,'Agencia','agencia','dados','acervo-local.ativo');
       const runtime=path.join(process.env.LOCALAPPDATA||'','Programs','Python','Python311','python.exe');
       if(fs.existsSync(enabled)&&fs.existsSync(vault)&&fs.existsSync(runtime)){
         try{await promisify(execFile)(runtime,['-B',vault,'--entrada',temp],{windowsHide:true,cwd:home})}
         catch{ /* A busy vault can pick this up in the next periodic pass. */ }
       }
     }
     const src=path.relative(root,dest).split(path.sep).join('/');
     const config=JSON.parse(fs.readFileSync(cfg,'utf8'));
     list(slug);
     check(!config.projectName||config.projectName===slug,'Este projeto pertence a outra pasta.');
     const old=config.videoSrc;
     fs.linkSync(temp,dest);fs.unlinkSync(temp);
     if(!extra){
       // Só troque a fonte solicitada. Mantenha os cortes e as outras faixas intactos.
       for(const c of config.videoClips||[])if(c.src===old)c.src=src;
       delete config.studioGrade;
       Object.assign(config,{videoSrc:src,videoDuration:meta.duration,videoBaseDurationSec:meta.duration,width:meta.width,height:meta.height,fps:meta.fps});
       gravarConfig(config,cfg);
     }
     const r=enqueue(slug,src,role,name,h264,own.test(path.basename(name))||/^Estudio-azul-e-ambar\.mp4$/i.test(name));
     return {ok:true,slug,videoSrc:src,bytes:fs.statSync(dest).size,...meta,autoId:r.id};
   }finally{try{fs.unlinkSync(temp)}catch{}}
 }
 async function api(req,res,url,project){
   const u=url.pathname,post=req.method==='POST';
   if(!(u==='/api/base-camera'||post&&['/api/projects/upload-video','/api/projects/import-local-video','/api/import-broll','/api/import-broll-batch'].includes(u)))return false;
   const send=(v,status=200)=>{res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(v));return true};
   try{
     if(u==='/api/base-camera'){
       if(!url.searchParams.has('slug'))return send({version:1,cameras:[]});
       const slug=url.searchParams.get('slug')||project;
       if(!slug)return send({version:1,cameras:[]});
       check(!project||project===slug,'Projeto diferente da aba atual.');
       const rows=list(slug);
       const cameras=rows.map(r=>{
         schedule(slug,r);
         const {signature,...publicInfo}=r;
         if(r.status==='done'&&!regular(path.join(root,r.output)))return {...publicInfo,status:'review',message:'Cópia tratada ausente. Confira o projeto.'};
         return {...publicInfo,...running.get(r.id)};
       });
       return send({version:1,cameras});
     }
     if(u==='/api/projects/upload-video'){
       const slug=req.headers['x-project-slug'];
       check(!project||project===slug,'Projeto diferente da aba atual.');
       let name=req.headers['x-filename']||'video.mp4';try{name=decodeURIComponent(name)}catch{}
       return send(await ingest(slug,name,req,req.headers['x-camera-extra']==='1'?'camera':'main',req.headers['x-h264']==='1'));
     }
     let raw='';for await(const c of req){raw+=c;check(raw.length<2000000,'Lista de arquivos muito grande.')}
     const body=JSON.parse(raw),slug=body.slug||project;
     check(!project||project===slug,'Projeto diferente da aba atual.');
     if(u==='/api/projects/import-local-video')return send(await ingest(slug,body.path,body.path,body.camera?'camera':'main',!!body.h264));
     const files=u.endsWith('-batch')?body.files:[body.sourcePath];
     check(Array.isArray(files)&&files.length,'Escolha as câmeras.');
     const imported=[],errors=[];
     for(const f of files)try{imported.push((await ingest(slug,f,f,'camera',!!body.h264)).videoSrc)}catch(e){errors.push(path.basename(String(f))+': '+e.message)}
     check(imported.length,errors[0]||'Sem vídeos importados.');
     return send({ok:true,imported,filename:imported[0],errors,brolls:listBrolls('projects/'+slug+'/video_preview.mp4')});
   }catch(e){return send({ok:false,error:e.message.slice(0,360)},422)}
 }
 api.isBusy=()=>busy||pending.length>0;
 api.registerMain=slug=>{
   const {cfg}=paths(slug),src=JSON.parse(fs.readFileSync(cfg,'utf8')).videoSrc;
   if(src)enqueue(slug,src,'main',path.basename(src),false);
 };
 return api;
};
