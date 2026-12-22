'use strict';
// Cópia descartável só para a régua. Nenhum caminho vai para o edit_config.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const run=require('node:util').promisify(require('node:child_process').execFile);
const {sourceFile}=require('./desktop-proxy');
let running;
const failures=new Map();
async function scrubProxy(root,slug,source,ffbin,create=false){
  const file=sourceFile(root,slug,source.replace(/^\/+/,''));
  const stat=fs.statSync(file);
  if(!stat.isFile())throw Error('Mídia inválida');
  const key=crypto.createHash('sha256').update(JSON.stringify([1,file,stat.size,stat.mtimeMs])).digest('hex');
  const folder=path.join(fs.realpathSync(root),'.preview_cache','scrub');
  const output=path.join(folder,key+'.mp4');
  if(fs.existsSync(output))return {state:'ready',url:'/.preview_cache/scrub/'+key+'.mp4'};
  if(failures.get(key)>Date.now())return {state:'failed'};
  if(running)return {state:running===key?'running':'busy'};
  if(!create)return {state:'idle'};
  fs.mkdirSync(folder,{recursive:true});
  if(fs.realpathSync(folder)!==folder)throw Error('Cache inválido');
  const tmp=path.join(folder,key+'.'+process.pid+'.part.mp4');
  running=key;
  (async()=>{
    try{
      // GOP 1: nenhum quadro depende da decodificação dos anteriores.
      const vf="fps=12:start_time=0,scale='min(640,iw)':'min(640,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2:flags=fast_bilinear,format=yuv420p";
      await run(ffbin('ffmpeg'),['-v','error','-nostdin','-y','-threads','3','-i',file,'-map','0:v:0','-an','-sn','-dn','-vf',vf,
        '-c:v','libx264','-threads','3','-preset','veryfast','-crf','25','-g','1','-bf','0','-movflags','+faststart',tmp],
        {windowsHide:true,timeout:3600000});
      if(fs.statSync(file).mtimeMs!==stat.mtimeMs)throw Error('Fonte alterada');
      fs.renameSync(tmp,output);
      failures.delete(key);
    }catch(error){
      failures.set(key,Date.now()+300000);
      console.warn('[Régua]',String(error.message).slice(-200));
      fs.rm(tmp,{force:true},()=>{});
    }finally{running=null}
  })();
  return {state:'running'};
}
module.exports={scrubProxy};
