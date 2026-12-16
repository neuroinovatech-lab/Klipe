// Verificação sob demanda. O arquivo escolhido fica no navegador.
(() => {
  const modes=document.querySelector('#kw-classic-bar .kw-modes');
  if(!modes)return;
  const open=document.createElement('button');
  open.id='kw-conferir'; open.textContent='Conferir MP4';
  modes.append(open);
  const box=document.createElement('dialog');
  box.id='kcheck';
  box.innerHTML=`<style>
    #kcheck{background:#191b21;color:#eceef2;border-radius:12px;padding:22px;border:1px solid #43454b;width:min(580px,85vw);font:13px system-ui}
    #kcheck::backdrop{background:#070812bf}
    #kcheck h2{margin:0;font-size:18px}
    #kcheck p{color:#bbc2ce;line-height:1.5}
    #kcheck button{border:1px solid #555966;border-radius:6px;padding:6px 12px;color:white;background:#282c34;cursor:pointer;float:right}
    #kcheck output{display:block;color:#ffbf8a;margin:14px 0}
    #kcheck section{max-height:47vh;overflow:auto}
    #kcheck article{display:flex;align-items:center;gap:12px;border-top:1px solid #343841;padding:8px 0}
    #kcheck canvas{width:27%;max-height:120px;object-fit:contain;background:#101014}
  </style><button>Fechar</button><h2>Conferir MP4</h2>
  <p>Escolha a exportação completa desta timeline. A comparação usa até nove quadros, incluindo cortes. À esquerda aparece a prévia e à direita o MP4. O áudio é medido em até três trechos, sem tocar nos alto-falantes.</p>
  <input type="file" accept="video/mp4"><output></output><div class="som"></div><section></section>`;
  document.body.append(box);
  const pick=box.querySelector('input'),msg=box.querySelector('output'),list=box.querySelector('section');
  const wait=ms=>new Promise(r=>setTimeout(r,ms));
  let cancelar=false;
  open.onclick=()=>{
    if(!NLE.preview?.ready||NLE.preview.p.tocando||NLE.shortsPanel._clipMode||NLE._pagina==='cut'||
       window.KlipeWorkspace.getState().mode!=='edit')
      return NLE.showToast('Pause a timeline principal em Edição.',true);
    if(pick.disabled)return;
    cancelar=false;pick.value='';msg.textContent='';list.replaceChildren();box.showModal();
  };
  box.querySelector('button').onclick=()=>box.close();
  box.onclose=()=>{cancelar=true};
  box.onkeydown=e=>e.stopPropagation();
  const quadro=(fonte,w,h)=>{
    const tela=document.createElement('canvas');tela.width=w;tela.height=h;
    const ctx=tela.getContext('2d',{willReadFrequently:true});
    ctx.drawImage(fonte,0,0,w,h);
    return {tela,data:ctx.getImageData(0,0,w,h).data};
  };
  async function medirSom(video,ctx,esperar){
    if(!ctx || ctx.state!=='running')return 'Áudio indisponível neste navegador.';
    const origem=ctx.createMediaElementSource(video);
    const mudo=ctx.createGain();
    mudo.gain.value=0;
    const analisar=ctx.createAnalyser();
    analisar.fftSize=4096;
    origem.connect(analisar);analisar.connect(mudo);mudo.connect(ctx.destination);
    const onda=new Float32Array(analisar.fftSize),leituras=[];
    const janela=Math.min(.65,video.duration*.22);
    video.muted=false;
    try{
      for(const pos of [.1,.5,.9]){
        if(cancelar)return '';
        const t=Math.max(0,Math.min(video.duration-janela-.02,pos*video.duration-janela/2));
        video.currentTime=t;
        await esperar(()=>!video.seeking && video.readyState>=2,5000);
        await video.play();
        let pico=0,energia=0,n=0;
        const inicio=performance.now();
        while(video.currentTime<t+janela && !video.ended && !cancelar){
          await wait(45);
          if(performance.now()-inicio>3000)throw Error('Amostra de áudio indisponível.');
          if(video.currentTime-t<Math.min(.10,janela*.3))continue;
          analisar.getFloatTimeDomainData(onda);
          for(const v of onda){pico=Math.max(pico,Math.abs(v));energia+=v*v;n++;}
        }
        video.pause();
        if(n)leituras.push({t,pico,rms:Math.sqrt(energia/n)});
      }
    }finally{video.pause();video.muted=true;origem.disconnect();analisar.disconnect();mudo.disconnect();}
    if(!leituras.length)return 'Não foi possível medir áudio neste trecho.';
    const db=x=>x>0?(20*Math.log10(x)).toFixed(1)+' dBFS':'silêncio';
    const pico=Math.max(...leituras.map(x=>x.pico));
    const alertas=leituras.filter(x=>x.rms<.001||x.pico>=.999)
      .map(x=>x.t.toFixed(1)+' s ('+(x.rms<.001?'muito baixo':'pico alto')+')');
    return 'Áudio · pico '+db(pico)+' · RMS '+leituras.map(x=>db(x.rms)).join(' / ')+
      (alertas.length?' · Revisar '+alertas.join(', '):'');
  }
  pick.onchange=async()=>{
    if(!pick.files[0])return;
    pick.disabled=true;list.replaceChildren();msg.textContent='Abrindo arquivo…';
    const video=document.createElement('video'),url=URL.createObjectURL(pick.files[0]);
    const player=NLE.preview.p,voltar=NLE.sm.getState().playhead;
    const fps=player.cfg.fps||30,dur=player.duracao;
    const som=box.querySelector('.som');
    som.textContent='';
    let ctx;
    try{ctx=new AudioContext();ctx.resume().catch(()=>{});}catch{}
    let moveu=false;
    async function esperar(pronto,ms){
      const limite=performance.now()+ms;
      while(!pronto()){
        if(cancelar || video.error || performance.now()>limite)throw Error('Não foi possível carregar o quadro.');
        await wait(45);
      }
    }
    try{
      video.muted=true;video.preload='auto';video.src=url;
      await esperar(()=>video.readyState>=2,8000);
      if(Math.abs(video.duration-dur)>Math.max(.1,2/fps)||
          Math.abs(video.videoWidth/video.videoHeight-player.w/player.h)>.015)
        throw Error('A duração ou a proporção do arquivo difere da timeline.');
      if(!cancelar){
        msg.textContent='Medindo o áudio…';
        try{som.textContent=await medirSom(video,ctx,esperar);}
        catch(e){som.textContent='Áudio sem medição · '+e.message;}
      }
      const pontos=new Set([0,Math.floor(dur*fps/2),Math.max(0,Math.floor(dur*fps)-2)]);
      const camadas=['brolls','titles','videoClips','zooms'].flatMap(k=>player.cfg[k]||[]);
      for(const c of camadas){
        for(const n of [Math.ceil(c.startSec*fps),Math.ceil(c.endSec*fps)]){
          for(const t of [n-1,n])if(pontos.size<9 && t>=0 && t<dur*fps-1)pontos.add(t);
        }
      }
      let falhas=0;
      const escala=240/Math.max(video.videoWidth,video.videoHeight);
      const w=Math.round(video.videoWidth*escala),h=Math.round(video.videoHeight*escala);
      for(const n of [...pontos].sort((a,b)=>a-b)){
        if(cancelar)return;
        const t=n/fps;
        msg.textContent='Conferindo '+t.toFixed(2)+' s…';
        video.currentTime=t+.05/fps;
        moveu=true;NLE.preview.seekTo(t);
        await wait(350);
        const ativos=(player.cfg.titles||[]).filter(c=>t>=c.startSec&&t<c.endSec);
        if(ativos.length)await esperar(()=>ativos.every(c=>player._quadrosTitulos?.get(c.id??c.startSec)?.bitmap ||
          player._tituloPronto?.get(c.id??c.startSec)?.pronto),20000);
        await esperar(()=>!video.seeking && video.readyState>=2 && !player.video?.seeking &&
          !player.estadoLegenda(t) && (player.cfg.brolls||[]).every(c=>{
            if(t<c.startSec||t>=c.endSec)return true;
            const v=player._brolls.get(c.id||c.src);
            return v && !v.seeking && !v._klipeWarming && v.readyState>=2;
          }),10000);
        if(cancelar)return;
        player.desenhar();
        const a=quadro(player.canvas,w,h),b=quadro(video,w,h);
        let soma=0,altos=0;
        for(let i=0;i<a.data.length;i+=4){
          const d=(Math.abs(a.data[i]-b.data[i])+Math.abs(a.data[i+1]-b.data[i+1])+Math.abs(a.data[i+2]-b.data[i+2]))/3;
          soma+=d;if(d>38)altos++;
        }
        const erro=soma/(w*h*255)*100;
        const revisar=erro>3 || altos/(w*h)>.025;
        if(revisar)falhas++;
        const row=document.createElement('article');
        row.append(a.tela,b.tela,t.toFixed(2)+' s · '+erro.toFixed(2)+'%'+(revisar?' · revisar':''));
        list.append(row);
      }
      msg.textContent= falhas+' de '+pontos.size+' amostras para revisar. Percentual de diferença média de cor.';
    }catch(e){msg.textContent=e.message}
    finally{
      if(ctx)ctx.close().catch(()=>{});
      video.removeAttribute('src');video.load();URL.revokeObjectURL(url);
      if(moveu && NLE.preview.p===player)NLE.preview.seekTo(voltar);
      pick.disabled=false;pick.value='';
    }
  };
})();
