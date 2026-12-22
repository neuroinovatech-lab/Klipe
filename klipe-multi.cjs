'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const exec=require('node:util').promisify(require('node:child_process').execFile);
const {sourceFile}=require('./desktop-proxy.js');
const pending=new Set();
async function handle(req,res,root,project,config,python,ffbin){
 const answer=(status,data)=>{res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(data))};
 if(pending.has(project))return answer(409,{error:'Já existe uma análise neste projeto.'});
 pending.add(project);
 let tmp;
 try{
   let n=0;const chunks=[];
   for await(const buf of req){if((n+=buf.length)>16384)return answer(413,{error:'Parâmetros muito longos.'});chunks.push(buf)}
   const q=JSON.parse(Buffer.concat(chunks)),cfg=config();
   const media=src=>sourceFile(root,project,src);
   const info=async src=>{
     const {stdout}=await exec(ffbin('ffprobe'),['-v','error','-show_entries','format=duration:stream=codec_type,duration','-of','json',src],{windowsHide:true,timeout:12000});
     const d=JSON.parse(stdout),v=d.streams.find(c=>c.codec_type==='video');
     if(!v)throw Error('Vídeo ausente');
     return {duration:parseFloat(v.duration)||parseFloat(d.format.duration),audio:d.streams.some(c=>c.codec_type==='audio')};
   };
   let job,name,meta;
   if(q.action==='sync'){
     const a=media(cfg.videoSrc),b=media(q.src);
     if(a===b)return answer(400,{error:'Escolha outra câmera.'});
     const [x,y]=await Promise.all([info(a),info(b)]);
     if(!x.audio||!y.audio)return answer(422,{error:'As duas câmeras precisam ter áudio.'});
     if(Math.max(x.duration,y.duration)>7200)return answer(422,{error:'Use fontes de até duas horas.'});
     job={action:'sync',a,b};meta=y;
   }else if(q.action==='track'||q.action==='pose'||q.action==='scene'){
     const {start,seconds,points}=q,text=q.action!=='track'?'3D':q.text,src=media(q.src),{width,height,fps}=cfg;
     if(typeof text!=='string'||!text.trim()||text.length>70||text.split('|').length>2||
       ![start,seconds,width,height,fps].every(Number.isFinite)||start<0||seconds<.25||seconds>(q.action==='scene'?Math.min(45,1440/fps):12)+.000001||
       !(fps>=1&&fps<=120&&width>=128&&height>=128&&width*height<=3840*2160&&width%2===0&&height%2===0)||
       !Array.isArray(points)||points.length!==(q.action==='scene'?1:4)||!points.every(p=>Array.isArray(p)&&p.length===2&&p.every(v=>Number.isFinite(v)&&v>=0&&v<=1)))
       return answer(400,{error:'Confira os pontos e a duração. Até 12 s no plano ou 45 s e 1.440 quadros na cena 3D.'});
     if(q.action==='scene'){
       if(!Number.isFinite(q.focal)||q.focal<.45||q.focal>3||!Number.isFinite(q.size)||q.size<.08||q.size>2)
         return answer(400,{error:'Confira a lente e a escala.'});
       job={action:'scene',src,points,width,height,fps,start,seconds,focal:q.focal,size:q.size};
     }else if(q.action==='pose'){
       if(!Number.isFinite(q.ratio)||q.ratio<.25||q.ratio>4)return answer(400,{error:'Proporção inválida.'});
       job={action:'pose',src,points,width,height,fps,start,seconds,ratio:q.ratio};
     }else{
     name='surface-'+crypto.randomUUID()+'.mp4';
     tmp=path.join(path.dirname(media(cfg.videoSrc)),name);
     job={action:'track',src,points,text,width,height,fps,start,seconds,out:tmp};
     }
   }else return answer(400,{error:'Análise inválida.'});
   const task=exec(python(),['-B',path.join(__dirname,'multi_camera.py')],{cwd:__dirname,windowsHide:true,timeout:180000,maxBuffer:2**21,env:{...process.env,KLIPE_FFMPEG:ffbin('ffmpeg')}});
   task.child.stdin.on('error',()=>{});task.child.stdin.end(JSON.stringify(job));
   const result=JSON.parse((await task).stdout);
   if(result.error)return answer(422,result);
   if(name){
     const file=await info(tmp);
     if(!(file.duration>0))throw Error();
     result.src=path.relative(root,tmp).split(path.sep).join('/');result.duration=file.duration;tmp=null;
   }else if(meta)result.durationB=meta.duration;
   answer(200,result);
 }catch(e){
   answer(422,{error:e.stderr?.includes("No module named 'cv2'")?'Instale o OpenCV no Python do Klipe.':'Verifique os arquivos, os tempos e o Python do Klipe.'});
 }finally{pending.delete(project);if(tmp)fs.rm(tmp,{force:true},()=>{})}
}
module.exports={handle};
