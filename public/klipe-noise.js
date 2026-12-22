/* A/B on source frames, before the camera profile. Nothing is baked into the source. */
(() => {
  const dlg=document.createElement('dialog');
  dlg.id='nr-dialog';
  dlg.innerHTML=`<div class="nr-head"><div><b>Redução de ruído</b><small>Vídeo principal · Antes da LUT</small></div>
    <button aria-label="Fechar comparação" id="nr-close">✕</button></div>
    <div id="nr-frame"><div id="nr-pair"><canvas></canvas><canvas></canvas></div>
    <div id="nr-handle"></div><span>Antes</span><span>Depois</span>
    <input type="range" aria-label="Divisão antes e depois" id="nr-divider" value="50" min="0" max="100"></div>
    <div class="nr-row"><output id="nr-status" aria-live="polite"></output>
    <div id="nr-zooms"><button aria-pressed="true">Ajustar</button><button>2×</button><button>4×</button></div></div>
    <div class="nr-controls"><label>Intensidade <output id="nr-value"></output>
    <input id="nr-strength" aria-label="Intensidade da redução de ruído" type="range" min="0" max="100" step="1"></label>
    <div><button data-n="25">Leve</button><button data-n="55">Equilibrada</button><button data-n="85">Forte</button></div></div>
    <div class="nr-actions"><button id="nr-zero">Desativar</button><small>Aplica ao vídeo inteiro. Use Save para manter o ajuste.</small><button id="nr-apply">Aplicar ao vídeo</button></div>`;
  document.body.append(dlg);
  const q=id=>dlg.querySelector('#nr-'+id);
  const el=q('strength'),stage=q('frame'),status=q('status'),apply=q('apply');
  const pair=q('pair'),[left,right]=pair.querySelectorAll('canvas');
  let strength=0,session=0,request=0,timer,applying=false,player,zoom=1,point=[.5,.5],frameTime=0;
  function updateView(){
    const x=point[0],y=point[1],cut=q('divider').value/100;
    pair.style.transformOrigin=(x*100)+'% '+(y*100)+'%';
    pair.style.transform='scale('+zoom+')';
    left.style.clipPath='inset(0 '+(100*(1-x-(cut-x)/zoom))+'% 0 0)';
    q('handle').style.left=(100*cut)+'%';
  }
  q('divider').oninput=updateView;
  stage.addEventListener('pointermove',e=>{
    if(zoom===1||e.buttons||e.pointerType==='touch')return;
    const b=stage.getBoundingClientRect();
    point=[(e.clientX-b.left)/b.width,(e.clientY-b.top)/b.height];updateView();
  });
  for(const [i,b] of [...q('zooms').children].entries())b.onclick=()=>{
    zoom=[1,2,4][i];point=[.5,.5];updateView();
    for(const a of q('zooms').children)a.setAttribute('aria-pressed',String(a===b));
  };
  const setStatus=(s,err=false)=>{status.textContent=s;status.classList.toggle('nr-error',err);};
  async function api(mode,cfg,n,t){
    const params=new URLSearchParams({strength:n,source:cfg.videoSrc,t:t||0});
    const res=await fetch('/api/video-noise/'+mode+'?'+params,{method:'POST',headers:{'X-Klipe-Noise':'1'}});
    if(!res.ok){
      if(res.status===429)throw Error('Aguarde o processamento do quadro.');
      if(res.status===422)throw Error((await res.text()).slice(0,160));
      throw Error('Reabra o servidor do Klipe para ativar a ferramenta.');
    }
    return mode==='frame'?res.blob():res.json();
  }
  // Shared GPU, camera profile and transforms. Only paint the base layer, never text.
  function paint(bitmap){
    const p=player,gl=p.gl,buf=document.createElement('canvas');
    buf.width=bitmap.width;buf.height=bitmap.height/2;
    const ctx=buf.getContext('2d'),old=p._tempoVisual;
    p._tempoVisual=frameTime;
    try{
      [left,right].forEach((out,i)=>{
        ctx.drawImage(bitmap,0,strength? -buf.height*i:0);
        out.width=p.canvas.width;out.height=p.canvas.height;
        gl.clear(gl.COLOR_BUFFER_BIT);
        p._camada('fonte',buf,{recorte:p._recorteZoom(frameTime),corrigirCor:true,...p._videoTransform(frameTime)});
        out.getContext('2d').drawImage(p.canvas,0,0);
      });
    }finally{p._tempoVisual=old;p._ultimoDesenho=null;p.desenhar();}
  }
  function refresh(ms=250){
    strength=Number(el.value);
    q('value').textContent=strength+'%';
    for(const b of dlg.querySelectorAll('[data-n]'))b.setAttribute('aria-pressed',Number(b.dataset.n)===strength);
    const id=++request;clearTimeout(timer);
    apply.disabled=!!strength;setStatus('Preparando o mesmo quadro…');
    timer=setTimeout(async()=>{
      try{
        const blob=await api('frame',player.cfg,strength||1,frameTime);
        if(request!==id)return;
        const bitmap=await createImageBitmap(blob);
        try{if(request!==id)return;paint(bitmap);}finally{bitmap.close();}
        setStatus(frameTime.toFixed(2).replace('.',',')+' s  ·  Arraste a divisão para comparar.');
        apply.disabled=false;stage.style.visibility='visible';
      }catch(e){if(id===request)setStatus(e.message,true);}
    },ms);
  }
  el.oninput=()=>refresh();
  for(const b of dlg.querySelectorAll('[data-n]'))b.onclick=()=>{el.value=b.dataset.n;refresh(0);};
  q('zero').onclick=()=>{el.value='0';refresh(0);};
  q('close').onclick=()=>dlg.close();
  dlg.oncancel=e=>{if(applying)e.preventDefault();};
  dlg.onclose=()=>{request++;clearTimeout(timer);session++;};
  dlg.addEventListener('keydown',e=>e.stopPropagation());
  function mark(n){
    const b=document.getElementById('btn-video-noise');
    b.classList.toggle('nr-active',n>0);
    b.querySelector('span').textContent=n?'Ruído '+n+'%':'Reduzir ruído';
  }
  function open(){
    const preview=NLE.preview;
    if(!preview?.ready||!preview.p.video||NLE.shortsPanel?._clipMode)return NLE.showToast('Abra o vídeo principal na timeline.',true);
    preview.pause();
    player=preview.p;
    frameTime=Math.max(0,Math.min(player.t,player.duracao-1/(player.cfg.fps||30)));
    stage.style.aspectRatio=player.w+'/'+player.h;
    stage.style.width='min(100%, '+(54*player.w/player.h)+'vh)';
    stage.style.visibility='hidden';
    el.value=NLE.sm.getState().videoNoise||55;
    q('divider').value=50;q('zooms').firstElementChild.click();
    dlg.showModal();refresh(0);
  }
  function busy(flag) {
    applying=flag;
    for(const b of dlg.querySelectorAll('button,input'))b.disabled=flag;
  }
  apply.onclick=async()=>{
    if(applying)return;
    ++request;clearTimeout(timer);
    const id=session,p=player,s=NLE.sm.getState(),n=strength;
    busy(true);setStatus(n?'Preparando a cópia leve para reprodução…':'Restaurando original…');
    try {
      const url=n?(await api('prepare',p.cfg,n)).url:'/'+s.videoSrc.replace(/^\/+/, '');
      if(id!==session||p!==NLE.preview.p||s.videoSrc!==p.cfg.videoSrc)throw Error('O projeto mudou. Abra o ajuste de novo.');
      await swap(p,url);
      s.videoNoise=n;p.cfg.videoNoise=n;
      p.setNoiseMode?.(n);mark(n);NLE.syncPlayerFromState();
      dlg.close();NLE.showToast(n?'Ruído reduzido. Use Save para gravar o ajuste.':'Redução desativada. Use Save para gravar.');
    }catch(e){setStatus(e.message,true);}
    finally{busy(false);}
  };
  async function swap(p,url){
    const old=p.video;
    if(new URL(url,location.href).href===old.src)return;
    const next=p._novoVideo(url);
    next.style.cssText=old.style.cssText;document.body.append(next);
    try{
      await new Promise((ok,no)=>{
        const timer=setTimeout(()=>no(Error('Tempo esgotado ao abrir o vídeo.')),18000);
        next.onerror=()=>{clearTimeout(timer);no(Error('Falha ao abrir a prévia.'));};
        next.onloadeddata=()=>{clearTimeout(timer);ok();};
      });
      next.onerror=next.onloadeddata=null;
      if(Math.abs(next.duration-old.duration)>.15)throw Error('Duração da cópia divergente.');
      await p._cutucar(next);
      if(p!==NLE.preview.p||p.video!==old)throw Error('O vídeo mudou. Tente novamente.');
      next.volume=old.volume;next.playbackRate=old.playbackRate;next.muted=old.muted;
      p.video=next;old.pause();old.removeAttribute('src');old.load();old.remove();
      p.seek(p.t);
    }finally{if(next!==p.video){next.removeAttribute('src');next.load();next.remove();}}
  }
  async function init(p){
    const n=p.cfg.videoNoise;
    mark(0);
    if(!n||!p.video)return;
    const {url}=await api('prepare',p.cfg,n);
    p.video.src=url;mark(n);
  }
  window.KlipeNoise={init,open};
})();
