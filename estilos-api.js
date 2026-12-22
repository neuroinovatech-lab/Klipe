'use strict';
const fs = require('node:fs'), f = fs.promises, path = require('node:path');
const {randomUUID} = require('node:crypto');
const {pipeline} = require('node:stream/promises');
const {execFile} = require('node:child_process');
const run = require('node:util').promisify(execFile);
const home = path.join(require('node:os').homedir(),'.klipe','estilos');
const leitura=require('./estilos-leitura');
const valid = x => typeof x==='string' && /^[a-z0-9-]{1,50}$/.test(x);
function check(input){
  const {client,name,kind,accent,base,scale,tempo,at=0} = input;
  if (![client,name].every(x=>typeof x==='string' && x.trim() && x.length<=60) ||
    !['limbios','editorial','conei'].includes(kind) ||
    ![base,accent].every(x=>typeof x==='string' && /^#[0-9a-f]{6}$/i.test(x)) ||
    ![scale,tempo,at].every(Number.isFinite) || scale<1.01 || scale>1.5 || tempo<2 || tempo>20 || at<0 || at>36000)
    throw Error('dados');
  return {client:client.trim(),name:name.trim(),kind,accent,base,scale,tempo,at};
}
async function build(dir,src,opt,ffmpeg,poster=2) {
  const cfg=check(opt);
  await f.mkdir(dir,{recursive:true});
  const file=path.join(dir,'preview.mp4');
  const ff=args=>run(ffmpeg,['-nostdin','-v','error','-y',...args],{timeout:120000,windowsHide:true});
  await ff(['-protocol_whitelist','file','-format_whitelist','mov,matroska,webm','-ss',String(cfg.at),'-i',src,
    '-t','7.6','-map','0:v:0','-map','0:a:0?','-map_metadata','-1','-map_chapters','-1',
    '-vf','fps=24,scale=450:800:force_original_aspect_ratio=decrease:force_divisible_by=2,pad=450:800:(ow-iw)/2:(oh-ih)/2,setsar=1',
    '-c:v','libx264','-pix_fmt','yuv420p','-crf','19','-preset','veryfast','-movflags','+faststart',
    '-c:a','aac','-b:a','128k','-af','afade=t=in:d=0.05,afade=t=out:st=7.35:d=0.25',file]);
  const jpg=path.join(dir,'poster.jpg');
  await ff(['-ss',String(poster),'-i',file,'-frames:v','1','-q:v','2',jpg]);
  if ((await f.stat(jpg)).size<500) throw Error('trecho');
  await f.writeFile(path.join(dir,'style.json'),JSON.stringify(cfg,null,2));
}
async function list(){
  await f.mkdir(home,{recursive:true});
  const cards=[];
  for(const id of (await f.readdir(home)).filter(valid).sort()){
    try{cards.push({...check(JSON.parse(await f.readFile(path.join(home,id,'style.json'),'utf8'))),id,motion:await leitura.read(path.join(home,id))});}
    catch{ /* uma ficha incompleta não impede a leitura das outras */ }
  }
  return cards;
}
function api(ffbin,range){
  let busy=false;
  return async function(req,res,url){
    const p=url.pathname;
    if(p!='/api/estilos' && !p.startsWith('/api/estilos/'))return false;
    const send=(status,obj)=>{res.writeHead(status,{'Content-Type':'application/json;charset=utf-8','Cache-Control':'no-store'});res.end(JSON.stringify(obj));return true};
    const host=req.headers.host;
    res.setHeader('Cross-Origin-Resource-Policy','same-origin');
    if(!/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(host) ||
      (req.headers.origin && req.headers.origin!=='http://'+host && req.headers.origin!=='https://'+host))return send(403,{});
    if(req.method==='GET' || req.method==='HEAD'){
      if(p==='/api/estilos')return send(200,await list());
      const m=p.match(/^\/api\/estilos\/([a-z0-9-]{1,50})\/(preview\.mp4|poster\.jpg)$/);
      if(!m)return send(404,{});
      const file=path.join(home,m[1],m[2]);
      const stat=await f.stat(file).catch(()=>null);
      if(!stat)return send(404,{});
      const part=range(req.headers.range,stat.size);
      if(req.headers.range&&!part){res.setHeader('Content-Range','bytes */'+stat.size);return send(416,{});}
      const {start,end}=part||{start:0,end:stat.size-1};
      if(part)res.setHeader('Content-Range','bytes '+start+'-'+end+'/'+stat.size);
      res.writeHead(part?206:200,{'Accept-Ranges':'bytes','Content-Length':end-start+1,
        'Content-Type':m[2]==='preview.mp4'?'video/mp4':'image/jpeg','Cache-Control':'private, max-age=86400'});
      if(req.method==='HEAD')res.end();
      else await pipeline(fs.createReadStream(file,{start,end}),res).catch(()=>{});
      return true;
    }
    if(p!=='/api/estilos'||req.method!=='POST')return send(405,{});
    if(busy)return send(409,{error:'Aguarde a prévia em andamento.'});
    const len=Number(req.headers['content-length']);
    if(!Number.isSafeInteger(len)||len<1||len>600*1024**2)return send(413,{error:'Escolha um vídeo de até 600 MB.'});
    let opt;
    try{opt=check(JSON.parse(decodeURIComponent(req.headers['x-klipe-style'])));}
    catch{return send(400,{error:'Confira os campos do estilo.'});}
    busy=true;
    const id=randomUUID(),dir=path.join(home,'.tmp-'+id),src=path.join(dir,'input');
    try{
      await f.mkdir(dir,{recursive:true});
      const bytes=Number(req.headers['x-klipe-moves']||0);
      if(!Number.isInteger(bytes)||bytes<0||bytes>=len||bytes>512000)throw Error('movimento');
      const buf=Buffer.alloc(bytes);
      async function* media(){
        let pos=0;
        for await(const chunk of req){
          const n=Math.min(bytes-pos,chunk.length);
          if(n){chunk.copy(buf,pos,0,n);pos+=n;}
          if(chunk.length>n)yield chunk.subarray(n);
        }
      }
      await pipeline(media(),fs.createWriteStream(src,{flags:'wx'}));
      const captured=bytes?JSON.parse(buf.toString('utf8')):null;
      await build(dir,src,opt,ffbin('ffmpeg'));
      const motion=await leitura.save(dir,captured,ffbin('ffmpeg'));
      await f.unlink(src);
      await f.rename(dir,path.join(home,id));
      return send(201,{...opt,id,motion});
    }catch{
      return send(422,{error:'Não consegui gerar a prévia. Use MP4, MOV ou WebM com pelo menos 3 segundos depois do início escolhido.'});
    }finally{busy=false;await f.rm(dir,{recursive:true,force:true}).catch(()=>{});}
  };
}
module.exports={api,build,home,list,check};
