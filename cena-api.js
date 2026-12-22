const path=require('node:path');
const fs=require('node:fs');
const crypto=require('node:crypto');
const exec=require('node:util').promisify(require('node:child_process').execFile);
const modelo=path.join(__dirname,'public','cena-cartela.html');
const motor=path.join(__dirname,'tools','cena-html.cjs');
let ocupado=false;

function normalizar(d){
  if(!d || typeof d.titulo!=='string' || !d.titulo.trim() || d.titulo.length>100 ||
     typeof d.selo!=='string' || d.selo.length>24 || !['subir','aproximar','orbita','palavras','perspectiva','revelar','gs-salto','gs-cascata','gs-giro','gs-foco','gs-trilho','lt-anel','lt-flor','lt-raios','3d-cristal','3d-no','3d-helice','3d-blocos','fx-prisma','fx-tunel','fx-iris','fx-onda','fx-cortina'].includes(d.tipo) ||
     ![d.fundo,d.cor].every(x=>typeof x==='string' && /^#[0-9a-f]{6}$/i.test(x)) ||
     !Number.isFinite(d.segundos) || d.segundos<.25 || d.segundos>15)
    throw Error('Verifique os textos, cores e duração da cena.');
  const shader=d.tipo.startsWith('fx-');
  if(shader && (!Array.isArray(d.fontes)||d.fontes.length!==2||d.fontes.some(f=>
    typeof f?.src!=='string'|| !/^projects\/[^/]+\/.+\.mp4$/i.test(f.src) ||
    /[\\:?#%\x00-\x1f]/.test(f.src)||f.src.split('/').some(p=>!p||p==='.'||p==='..')||
    !Number.isFinite(f.inicio)||f.inicio<0)))throw Error('Escolha dois vídeos MP4 do projeto.');
  const marcas=d.marcas;
  if(d.tipo==='palavras' && marcas!=null && (!Array.isArray(marcas) ||
    marcas.length!==d.titulo.trim().split(/\s+/).length ||
    marcas.some((v,i)=>!Number.isFinite(v)||v<0||v>=d.segundos||(i>0&&v<marcas[i-1]))))
    throw Error('Tempos de palavra inválidos.');
  return {...(shader?{fontes:d.fontes.map(({src,inicio})=>({src,inicio}))}:{}),...(d.tipo==='palavras'&&marcas?{marcas}:{}),titulo:d.titulo.trim(),selo:d.selo.trim(),tipo:d.tipo,fundo:d.fundo,cor:d.cor,segundos:d.segundos};
}

async function gerar(config,dados,ffbin){
  const pasta=path.dirname(config);
  if(path.dirname(pasta)!==path.join(__dirname,'public','projects') || !fs.existsSync(config))
    throw Error('Abra um projeto local antes de criar uma cena.');
  const cfg=JSON.parse(fs.readFileSync(config,'utf8'));
  const dadosCena=normalizar(dados);
  const {width=1920,height=1080,fps=30}=cfg;
  if(![width,height].every(v=>Number.isInteger(v)&&v>=16&&v<=4096&&v%2===0) ||
     !Number.isFinite(fps)||fps<1||fps>120)throw Error('Formato de projeto não suportado.');
  const hash=crypto.createHash('sha256');
  const tipo=dadosCena.tipo;
  const lib=tipo.startsWith('gs-')?'gsap-3.13.min.js':tipo.startsWith('lt-')?'lottie-light-5.13.min.js':
    tipo==='orbita'||/^(fx|3d)-/.test(tipo)?'three-160.min.js':null;
  if(lib)hash.update(fs.readFileSync(require('./klipe-vendor.cjs').asset(lib)));
  for(const f of dadosCena.fontes||[]){
    if(!f.src.startsWith('projects/'+path.basename(pasta)+'/'))
      throw Error('O vídeo precisa estar dentro deste projeto.');
    const arquivo=path.join(__dirname,'public',f.src);
    if(!fs.existsSync(arquivo))throw Error('Vídeo não encontrado. Selecione a mídia novamente.');
    const file=fs.realpathSync(arquivo);
    if(!file.startsWith(fs.realpathSync(pasta)+path.sep))
      throw Error('O vídeo precisa estar dentro deste projeto.');
    const info=fs.statSync(file);
    hash.update(JSON.stringify([info.size,info.mtimeMs]));
  }
  const id=hash.update(fs.readFileSync(modelo)).update(fs.readFileSync(motor))
    .update(JSON.stringify([dadosCena,width,height,fps])).digest('hex').slice(0,32);
  const dir=path.join(pasta,'cenas-html');
  fs.mkdirSync(dir,{recursive:true});
  const arquivo=path.join(dir,id+'.mp4');
  const src=path.relative(path.join(__dirname,'public'),arquivo).split(path.sep).join('/');
  const total=Math.ceil(dadosCena.segundos*fps);
  async function valido(file){
    if(!fs.existsSync(file))return false;
    try {
      const {stdout}=await exec(ffbin('ffprobe'),['-v','error','-select_streams','v:0','-show_entries',
        'stream=width,height,nb_frames','-of','json',file],{windowsHide:true,timeout:10000});
      const v=JSON.parse(stdout).streams[0];
      return v.width===width && v.height===height && Number(v.nb_frames)===total;
    }catch{return false;}
  }
  if(await valido(arquivo))return {src,cache:true,dadosCena};
  if(ocupado)throw Error('Outra cena está sendo preparada. Tente novamente em instantes.');
  ocupado=true;
  const temp=path.join(dir,crypto.randomUUID()+'.mp4');
  try{
    await exec(process.execPath,[motor,modelo,temp,String(dadosCena.segundos),String(width),String(height),String(fps)],
      {windowsHide:true,timeout:240000,env:{...process.env,KLIPE_FFMPEG:ffbin('ffmpeg'),
         KLIPE_CARTELA:JSON.stringify(dadosCena)}});
    if(!await valido(temp))throw Error('A cena não produziu todos os quadros. Confira o Chrome, o Playwright e o FFmpeg.');
    fs.renameSync(temp,arquivo);
    return {src,cache:false,dadosCena};
  }finally{
    ocupado=false;
    fs.rmSync(temp,{force:true});
  }
}
module.exports={gerar,normalizar};
