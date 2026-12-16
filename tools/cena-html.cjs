#!/usr/bin/env node
// Importador opcional. O servidor e o editor nunca executam HTML do projeto.
const fs = require('node:fs');
const path = require('node:path');
const {spawn,execFileSync} = require('node:child_process');
const {once} = require('node:events');
const root = path.resolve(__dirname,'..');

function playwright(){
  try { return require('playwright'); }
  catch {
    const bundled = path.join(require('node:os').homedir(),'.cache','codex-runtimes',
      'codex-primary-runtime','dependencies','node','node_modules','playwright');
    if(fs.existsSync(bundled)) return require(bundled);
    throw new Error('Instale o pacote opcional playwright para usar cenas HTML.');
  }
}

async function render(){
  const [input,output,duration,w='1080',h='1920',rate='30'] = process.argv.slice(2);
  const width=Number(w), height=Number(h), fps=Number(rate), seconds=Number(duration);
  if(!input || !output || !/\.mp4$/i.test(output) || !(seconds>0 && seconds<=600) ||
     !(fps>=1 && fps<=120) || ![width,height].every(n=>Number.isInteger(n)&&n>=16&&n<=4096&&n%2===0))
    throw new Error('Uso: node tools/cena-html.cjs cena.html novo.mp4 segundos [largura altura fps]');
  if(fs.existsSync(output)) throw new Error('Escolha um novo arquivo de saída.');
  const html=fs.readFileSync(input,'utf8');
  const conda=path.join(require('node:os').homedir(),'anaconda3','envs','klipe','python.exe');
  const ffmpeg=process.env.KLIPE_FFMPEG || execFileSync(process.env.PYTHON_EXE ||
    (fs.existsSync(conda)?conda:process.platform==='win32'?'python':'python3'),
    ['-B','-c','from motioncore.ffbin import ffmpeg; print(ffmpeg())'],{cwd:root,encoding:'utf8'}).trim();
  const browser=await playwright().chromium.launch({channel:'chrome',chromiumSandbox:true});
  let proc;
  try {
    const page=await browser.newPage({viewport:{width,height},offline:true,serviceWorkers:'block'});
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    if(process.env.KLIPE_CARTELA) {
      const cena=JSON.parse(process.env.KLIPE_CARTELA);
      const base='https://klipe.invalid/';
      const videos=new Map((cena.fontes||[]).map(f=>[base+f.src.split('/').map(encodeURIComponent).join('/'),path.join(root,'public',f.src)]));
      await page.route('**/*',async r=>{
        const req=r.request(),url=req.url();
        if(url===base)return r.fulfill({contentType:'text/html; charset=utf-8',body:html});
        for(const lib of ['three-160.min.js','gsap-3.13.min.js','lottie-light-5.13.min.js'])
          if(url===base+'vendor/'+lib)return r.fulfill({contentType:'text/javascript',path:path.join(root,'public/vendor',lib)});
        if(!videos.has(url))return r.abort();
        const file=videos.get(url),total=fs.statSync(file).size;
        const [,ini='0',fim]=/bytes=(\d+)-(\d*)/.exec(req.headers().range||'')||[];
        const start=Number(ini),end=Math.min(total-1,Number(fim)||total-1,start+2097151);
        if(start>end)return r.fulfill({status:416});
        const body=Buffer.alloc(end-start+1),fd=fs.openSync(file,'r');
        try{fs.readSync(fd,body,0,body.length,start)}finally{fs.closeSync(fd)}
        return r.fulfill({status:206,contentType:'video/mp4',headers:{'accept-ranges':'bytes','content-range':'bytes '+start+'-'+end+'/'+total},body});
      });
      await page.goto(base,{waitUntil:'domcontentloaded'});
      await page.evaluate(d=>window.configurar(d),cena);
    }else{
      await page.route('**/*',r=>r.abort());
      await page.setContent(html);
    }
    await page.evaluate(async()=>{
      await document.fonts.ready;
      await Promise.all(Array.from(document.images,i=>i.decode()));
      if(typeof window.quadro!=='function')throw Error('Defina window.quadro(segundos, dados).');
    });
    proc=spawn(ffmpeg,['-loglevel','error','-n','-f','image2pipe','-framerate',String(fps),
      '-vcodec','png','-i','pipe:0','-c:v','libx264','-pix_fmt','yuv420p','-crf','16',
      '-movflags','+faststart',path.resolve(output)],{stdio:['pipe','ignore','inherit'],windowsHide:true});
    const done=once(proc,'close');
    proc.stdin.on('error',e=>errors.push(e.message));
    const frames=Math.ceil(seconds*fps);
    for(let i=0;i<frames;i++){
      await page.evaluate(async dados=>{
        for(const anim of document.getAnimations()){anim.pause();anim.currentTime=dados.t*1000;}
        await window.quadro(dados.t,dados);
      },{i,t:i/fps,frames,fps,seconds,width,height});
      if(errors.length)throw Error(errors[0]);
      const png=await page.screenshot({type:'png',timeout:10000});
      await new Promise((ok,no)=>proc.stdin.write(png,e=>e?no(e):ok()));
    }
    proc.stdin.end();
    if((await done)[0]!==0)throw Error('FFmpeg não conseguiu concluir a cena.');
    console.log(frames+' quadros em '+output);
  } finally {
    if(proc && proc.exitCode===null)proc.kill();
    await browser.close();
  }
}
render().catch(e=>{console.error(e.message);process.exitCode=1;});
