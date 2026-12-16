// Um snapshot por lote. Alterações durante o encode só valem no próximo pedido.
const {spawn} = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');
let ativo;

function executar(job, python, config, clip, nome, projeto) {
  const ini = clip.startSec, fim = clip.endSec;
  if (!Number.isFinite(ini) || !Number.isFinite(fim) || ini < 0 || fim <= ini || fim > projeto.videoDuration + 1e-6)
    throw new Error('Intervalo fora da duração da aula');
  const args = ['montar_short.py',config,'--snapshot','--inicio',String(ini),'--fim',String(fim),
    '--saida',nome,'--face-x',String(clip.faceX ?? 50),'--face-y',String(clip.faceY ?? 35)];
  if (clip.hookText) args.push('--gancho=' + clip.hookText);
  if (clip.topText) args.push('--topo=' + clip.topText);
  if (/^#[a-f0-9]{6}$/i.test(clip.accentColor)) args.push('--cor=' + clip.accentColor);
  return new Promise((resolve,reject) => {
    const child = spawn(python,args,{cwd:__dirname, windowsHide:true,
      env:{...process.env,PYTHONUTF8:'1',PYTHONUNBUFFERED:'1'}});
    job.child = child;
    let log = '';
    const record = chunk => { log = (log + chunk).slice(-4096); };
    child.stdout.setEncoding('utf8').on('data',record);
    child.stderr.setEncoding('utf8').on('data',record);
    child.stdin.on('error',record);
    child.on('error',reject);
    child.on('close',code => {
      job.child = null;
      if (code !== 0) return reject(new Error(log.trim().split(/\r?\n/).pop() || 'Falha no render'));
      const file = path.join(path.dirname(config),'renders',nome);
      resolve(fs.existsSync(file) ? (fs.statSync(file).size/1048576).toFixed(2)+' MB' : 'MP4');
    });
    const ajustes = (Array.isArray(projeto.shortsClips) ? projeto.shortsClips : []).find(c => c && clip.index != null &&
      c.index === clip.index && c.startSec === ini && c.endSec === fim);
    child.stdin.end(JSON.stringify({projeto,ajustes}));
  });
}

async function fila(job, clips, config, projeto, python) {
  for (const [i,c] of clips.entries()) {
    if (job.cancelled) break;
    const index = Number.isInteger(c?.index) ? c.index : i+1;
    const nome = job.outputName || 'short_'+String(i+1).padStart(2,'0')+'_'+job.startedAt+'.mp4';
    job.current = i+1;
    job.currentTopic = c?.topic || nome;
    try {
      const fileSize = await executar(job,python,config,c,nome,projeto);
      if (job.cancelled) break;
      job.results.push({index,status:'done',nome,fileSize});
      job.completed++;
    } catch (e) {
      if (job.cancelled) break;
      job.results.push({index,status:'error',error:e.message.slice(-350)});
    }
  }
  job.error = job.results.filter(r=>r.error).map(r=>'Short '+r.index+' — '+r.error).join(' / ');
  job.status = job.cancelled ? 'cancelled' : job.completed ? 'done' : 'error';
  if (ativo===job) ativo=null;
}

function atender(req,res,route,config,pythonExe) {
  const reply = (status,data) => {
    res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});
    res.end(JSON.stringify(data));
  };
  if (route.endsWith('/status') || route.endsWith('/cancel')) {
    const job = jobs.get(config);
    if (route.endsWith('/status')) {
      if (!job) return reply(200,{status:'idle'});
      const {child,...info}=job;
      return reply(200,{...info,elapsed:Math.round(((job.finishedAt || Date.now())-job.startedAt)/1000)+'s'});
    }
    if (!job || ativo!==job) return reply(409,{ok:false,error:'Nenhum lote ativo'});
    job.cancelled=true;
    if (job.child?.pid) {
      if (process.platform==='win32') {
        const child=job.child;
        spawn('taskkill.exe',['/pid',String(child.pid),'/t','/f'],{windowsHide:true})
          .on('error',()=>child.kill());
      } else job.child.kill();
    }
    return reply(200,{ok:true});
  }
  let body='';
  req.setEncoding('utf8');
  req.on('data',s=>{ body+=s; });
  req.on('end',()=>{
    try {

      const o=JSON.parse(body);
      const python=pythonExe();
      const raw=fs.readFileSync(config);
      const projeto=JSON.parse(raw);
      if (route.endsWith('/preview')) {
        const child=spawn(python,['timeline_short.py'],{cwd:__dirname,windowsHide:true});
        const out=[], err=[];
        child.stdout.on('data',b=>out.push(b));
        child.stderr.on('data',b=>err.push(b));
        child.stdin.on('error',()=>{});
        child.on('error',e=>reply(500,{error:e.message}));
        child.on('close',code=>{
          if (res.writableEnded) return;
          if (code) return reply(400,{error:Buffer.concat(err).toString().trim().split('\n').pop()});
          try {reply(200,JSON.parse(Buffer.concat(out)));} catch(e) {reply(500,{error:e.message});}
        });
        child.stdin.end(JSON.stringify({projeto,inicio:o.startSec,fim:o.endSec,ajustes:o.ajustes}));
        return;
      }
      if (ativo) return reply(409,{ok:false,error:'Já existe uma exportação de Shorts em andamento'});
      const single=route.endsWith('/render-short');
      const clips=single ? [o] : o.clips;
      if (!Array.isArray(clips) || !clips.length) throw new Error('Nenhum corte selecionado');
      if (o.revision && o.revision !== require('node:crypto').createHash('sha1')
          .update(raw).digest('hex').slice(0,16))
        throw new Error('Projeto atualizado em outra janela. Reabra antes de exportar.');
      const startedAt=Date.now();
      const nome=single ? String(o.output || 'short_'+startedAt+'.mp4') : undefined;
      if (single && !/^[\w-][\w.-]*\.mp4$/i.test(nome)) throw new Error('Nome de MP4 inválido');
      const job={status:'rendering',startedAt,total:clips.length,completed:0,results:[],outputName:nome};
      ativo=job;
      jobs.set(config,job);
      reply(200,{ok:true,total:clips.length,nome});
      fila(job,clips,config,projeto,python).finally(()=>{job.finishedAt=Date.now();});
    } catch(e) {reply(400,{ok:false,error:e.message});}
  });
}
const jobs=new Map();
module.exports={atender};
