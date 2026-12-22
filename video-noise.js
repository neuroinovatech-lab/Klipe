'use strict';
// Local video-only processing. Never replace a project source or write its config.
const fs=require('node:fs');
const path=require('node:path');
const {execFile}=require('node:child_process');
const run=require('node:util').promisify(execFile);
const hash=value=>require('node:crypto').createHash('sha256').update(JSON.stringify(value)).digest('hex');
const jobs=new Map();
function filter(n) {
  if (!Number.isInteger(n)||n<1||n>100) throw Error('Intensidade inválida');
  // Keep identical to motioncore/camera_grade.py. Temporal weighting dominates.
  return 'hqdn3d='+[.048,.064,.12,.144].map(k=>(k*n).toFixed(3)).join(':');
}
function resolveMedia(root,slug,src) {
  if(!/^[\w.-]+$/.test(slug)||!slug||slug==='.'||slug==='..'||typeof src!=='string') throw Error('Projeto inválido');
  const base=fs.realpathSync(root),dir=path.join(base,'projects',slug);
  const file=fs.realpathSync(path.resolve(base,src));
  if(fs.realpathSync(dir)!==dir || !file.startsWith(dir+path.sep) || !/\.(mp4|mov|m4v|mxf|webm|avi|mkv|ts|mts|m2ts)$/i.test(file)) throw Error('Vídeo fora do projeto');
  return file;
}
const common=['-v','error','-nostdin','-threads','4','-filter_threads','4'];
async function compare(bin,file,n,time) {
  const vf=filter(n);
  if(!Number.isFinite(time)||time<0||time>604800) throw Error('Tempo inválido');
  const lead=Math.min(.85,time);
  // One decode, both branches use the very same input frame. Prime temporal history.
  const select='trim=start='+(lead-.00001>0?lead-.00001:0)+',setpts=PTS-STARTPTS';
  const graph='[0:v:0]split[org][flt];[org]'+select+'[a];[flt]'+vf+','+select+'[b];[a][b]vstack,scale=w=min(2048\\,iw):h=-4:flags=lanczos,format=rgb24[out]';
  const r=await run(bin('ffmpeg'),[...common,'-ss',String(time-lead),'-i',file,'-filter_complex_threads','4','-filter_complex',graph,
    '-map','[out]','-frames:v','1','-f','image2pipe','-c:v','png','-compression_level','2','pipe:1'],
    {encoding:'buffer',maxBuffer:48*1024*1024,timeout:45000,windowsHide:true});
  if(!r.stdout.length) throw Error('Quadro indisponível');
  return r.stdout;
}
async function prepare(root,slug,bin,file,n) {
  const vf=filter(n),stat=fs.statSync(file);
  const base=fs.realpathSync(root);
  const folder=path.join(base,'.preview_cache','ruido');
  const prefix=hash(slug).slice(0,24)+'-',key=prefix+hash([file,stat.size,stat.mtimeMs,vf,1]);
  const url='/.preview_cache/ruido/'+key+'.mp4',out=path.join(folder,key+'.mp4');
  fs.mkdirSync(folder,{recursive:true});
  if(fs.realpathSync(folder)!==folder)throw Error('Cache inválido');
  if(fs.existsSync(out)&&fs.realpathSync(out)===out)return {url};
  if(jobs.has(key))return jobs.get(key);
  if(jobs.size)throw Error('Ocupado');
  const job=(async()=>{
    const tmp=path.join(folder,key+'-'+require('node:crypto').randomUUID()+'.part.mp4');
    const info=JSON.parse((await run(bin('ffprobe'),['-v','error','-show_entries','format=duration:stream=codec_type,codec_name','-of','json',file],{windowsHide:true})).stdout);
    const sec=Number(info.format?.duration);
    const free=fs.statfsSync(folder);
    if(!(sec>0)||free.bavail*free.bsize<sec*2500000+1024**3) throw Error('Espaço');
    const copy=info.streams?.find(x=>x.codec_type==='audio')?.codec_name==='aac';
    const args=[...common,'-n','-i',file,'-map','0:v:0','-map','0:a:0?','-vf',vf+",scale=w='if(gte(iw,ih),min(1920,iw),min(1080,iw))':h='if(gte(iw,ih),min(1080,ih),min(1920,ih))':force_original_aspect_ratio=decrease:force_divisible_by=2:flags=lanczos,format=yuv420p",
      '-fps_mode','passthrough','-g','24','-map_metadata','-1','-c:a',copy?'copy':'aac','-c:v','libx264','-threads','4','-crf','14','-maxrate','18M','-bufsize','36M','-preset','veryfast',tmp];
    try{
      await run(bin('ffmpeg'),args,{windowsHide:true,timeout:7200000});
      fs.renameSync(tmp,out);
      // Only our own derived files for this project. Keep the active cache bounded.
      for(const name of fs.readdirSync(folder)){
        if(name!==key+'.mp4' && name.startsWith(prefix) && /^[a-f0-9]{24}-[a-f0-9]{64}\.mp4$/.test(name))
          fs.unlink(path.join(folder,name),()=>{});
      }
      return {url};
    }finally{fs.unlink(tmp,()=>{});}
  })();
  jobs.set(key,job);
  try{return await job;}finally{jobs.delete(key);}
}
let comparing=0;
async function handle(req,res,url,root,slug,read,bin) {
  if(req.method!=='POST'||req.headers['x-klipe-noise']!=='1'||!slug){res.writeHead(400);res.end();return;}
  const n=Number(url.searchParams.get('strength'));
  res.setHeader('Cache-Control','no-store');
  try {
    const cfg=read();
    if(cfg.videoSrc!==url.searchParams.get('source'))throw Error('Fonte');
    const file=resolveMedia(root,slug,cfg.videoSrc);
    if(url.pathname==='/api/video-noise/frame'){
      if(comparing>=2){res.writeHead(429);res.end();return;}
      comparing++;
      try{
        const png=await compare(bin,file,n,Number(url.searchParams.get('t')));
        res.writeHead(200,{'Content-Type':'image/png'});res.end(png);
      }finally{comparing--;}
    }else{
      const data=await prepare(root,slug,bin,file,n);
      res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify(data));
    }
  }catch(err){
    const errors={Espaço:'Confira a duração do vídeo e o espaço livre em disco.',Fonte:'Salve a fonte do projeto antes de processar.',Ocupado:'Já há uma prévia em processamento.'};
    console.warn('[Ruído de vídeo]',String(err.message).slice(-260));
    res.writeHead(422,{'Content-Type':'text/plain; charset=utf-8'});res.end(errors[err.message]||'Não foi possível processar este vídeo. Confira a mídia e o FFmpeg.');
  }
}
module.exports={handle,prepare,compare,filter,resolveMedia};
