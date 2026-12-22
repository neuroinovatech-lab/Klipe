'use strict';
const fs=require('node:fs/promises'),path=require('node:path'),crypto=require('node:crypto');
const maxBytes=16*1024*1024;
function validate(source){
  let size=0,rows=0;
  for(const line of source.split(/\r?\n/)){
    const s=line.split('#',1)[0].trim();
    if(!s||/^TITLE\s/.test(s))continue;
    const parts=s.split(/\s+/);
    if(parts[0]==='LUT_3D_SIZE'){
      if(size||parts.length!==2||!/^\d+$/.test(parts[1]))return false;
      size=Number(parts[1]);if(size<2||size>65)return false;
    }else if(/^DOMAIN_(MIN|MAX)$/.test(parts[0])){
      if(parts.length!==4||!parts.slice(1).every(x=>Number(x)===(parts[0]==='DOMAIN_MIN'?0:1)))return false;
    }else if(!size||parts.length!==3||++rows>size**3||
      parts.some(x=>!/^[-+]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(x)||!Number.isFinite(+x)||+x<0||+x>1))return false;
  }
  return !!size&&rows===size**3;
}
async function handle(req,res,url,publicDir,slug){
  const reply=(status,obj)=>{res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(obj))};
  if(!slug||!/^[a-zA-Z0-9._-]+$/.test(slug)||['.','..'].includes(slug))return reply(400,{error:'Abra um projeto.'});
  try{
    const projects=await fs.realpath(path.join(publicDir,'projects'));
    const root=await fs.realpath(path.join(projects,slug));
    if(path.dirname(root)!==projects)return reply(403,{error:'Projeto inválido.'});
    const dir=path.join(root,'luts');
    if(req.method==='POST'){
      if(req.headers['content-type']!=='application/octet-stream'||req.headers['x-klipe-cube']!=='1'||
        (req.headers.origin&&req.headers.origin!=='http://'+req.headers.host))return reply(403,{error:'Origem inválida.'});
      const name=url.searchParams.get('name')||'';
      if(!/^[^/\\\0]{1,160}\.cube$/i.test(name))return reply(400,{error:'Selecione um arquivo .cube.'});
      const chunks=[];let total=0;
      for await(const b of req){
        total+=b.length;
        if(total>maxBytes)return reply(413,{error:'O limite por LUT é 16 MB.'});
        chunks.push(b);
      }
      const data=Buffer.concat(chunks);
      if(!validate(data.toString('utf8')))return reply(422,{error:'Use uma LUT 3D completa, de 2 a 65 pontos, com domínio e valores entre 0 e 1.'});
      const base=name.slice(0,-5).normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/[^\w-]+/g,'_').slice(0,60);
      const key='User_'+base+'_'+crypto.createHash('sha256').update(data).digest('hex').slice(0,12);
      await fs.mkdir(dir,{recursive:true});
      if(await fs.realpath(dir)!==dir)throw Error();
      const file=path.join(dir,key+'.cube');
      try{await fs.writeFile(file,data,{flag:'wx'})}
      catch(e){if(e.code!=='EEXIST'||!(await fs.lstat(file)).isFile()||!(await fs.readFile(file)).equals(data))throw e}
      return reply(201,{key});
    }
    if(req.method!=='GET')return reply(405,{error:'Método inválido.'});
    let entries=[];
    try{
      if(await fs.realpath(dir)!==dir)throw Error();
      entries=await fs.readdir(dir,{withFileTypes:true});
    }catch(e){if(e.code!=='ENOENT')throw e}
    return reply(200,{keys:entries.filter(f=>f.isFile()&&/^(?!KLlib_)[\w-]+\.cube$/.test(f.name)).map(f=>f.name.slice(0,-5)).sort()});
  }catch{return reply(400,{error:'Não foi possível acessar a pasta de LUTs do projeto.'})}
}
module.exports={handle,validate};
