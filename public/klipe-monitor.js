/* Monitor local. A preferência é local, nunca faz parte do edit_config. */
(function () {
  'use strict';
  const modes = {auto:'Automático',2160:'4K · UHD',1440:'2K · QHD',1080:'1080p',720:'720p'};
  function dimensions(w, h, mode, max = Infinity, monitorPixels = Infinity) {
    const limit = mode === 'auto' ? (monitorPixels <= 720 ? 720 : 1080) : Number(mode);
    const scale = Math.min(1, limit / Math.min(w,h), Math.min(max,limit*16/9) / Math.max(w,h));
    return [Math.max(1,Math.round(w*scale)), Math.max(1,Math.round(h*scale))];
  }
  if (typeof module !== 'undefined') module.exports = {dimensions,adapt};
  if (typeof document === 'undefined') return;
  const key = 'klipe.monitor.v1';
  const delay = ms => new Promise(resolve=>setTimeout(resolve,ms));
  const byId = id => document.getElementById(id);
  function adapt(state,ratio) {
    const bad=ratio>.06?state.bad+1:0,good=ratio<.01?state.good+1:0;
    const level=Math.min(2,Math.max(0,state.level+(bad>=2?1:good>=6?-1:0)));
    return level===state.level?{level,bad,good}:{level,bad:0,good:0};
  }
  function attach(p) {
    if(typeof PROJETO==='undefined'||!PROJETO||!p.cfg.videoSrc)return;
    let quality={level:0,bad:0,good:0},last=null;
    const source = p.cfg.videoSrc;
    const ui = document.createElement('div');
    ui.id = 'kw-monitor';
    ui.innerHTML = '<label for="kw-quality">Prévia</label><select id="kw-quality"></select>'
      + '<output aria-live="polite"></output><button type="button" hidden>Gerar proxy</button>';
    const [select,status,button] = ui.querySelectorAll('select,output,button');
    for (const id of ['auto','2160','1440','1080','720']) select.add(new Option(modes[id],id));
    try { const saved = localStorage.getItem(key); if (Object.hasOwn(modes,saved)) select.value=saved; } catch {}
    select.title = 'Automático ajusta a prévia ao monitor, e aos quadros perdidos. Não muda a exportação.';
    select.addEventListener('keydown', e=>e.stopPropagation());
    const warm=document.createElement('button');
    warm.type='button';warm.id='kw-warm';
    warm.textContent='Cache 10 s';warm.title='Preparar os títulos dos próximos dez segundos. Clique de novo para parar a fila.';
    let warming=false;
    warm.onclick=()=>{
      clearTimeout(p._warmTimer);
      if(warming){warming=false;warm.textContent='Cache 10 s';return}
      if(!active||p.tocando)return NLE.showToast('Pause o vídeo para preparar a prévia.');
      warming=true;
      p.warmTitles(p.t,10,(msg,done)=>{
        warming=!done;warm.textContent=done?'Cache 10 s':msg+' ×';
        if(done)NLE.showToast('Prévia · '+msg);
      });
    };
    ui.append(warm);
    const raw=document.createElement('button');
    raw.type='button';raw.textContent='Fonte';
    raw.title='Monitor nativo de fonte · Abrir bruto 4K sem efeitos nem som. Espaço pausa, setas avançam ou voltam 5 s, Esc fecha.';
    raw.onclick=async()=>{
      if(p.tocando)NLE.preview.pause();
      try{
        const r=await fetch('/api/entrega?sourceMonitor=1',{method:'POST',headers:{'X-Klipe-Delivery':'1'}});
        NLE.showToast(r.ok?'Escolha o bruto no computador do Klipe · Esc fecha o monitor.':r.status===423?'Aguarde o fim da análise local.':r.status===409?'O monitor já está aberto.':'Monitor indisponível.',!r.ok);
      }catch{NLE.showToast('Falha ao abrir monitor.',true)}
    };
    ui.append(raw);
    byId('kw-monitor')?.remove();
    const mount=()=>{
      const bar=byId('ke-view');
      if(bar&&document.body.classList.contains('ke-edit')&&!document.fullscreenElement) {
        if(ui.parentNode!==bar)bar.insertBefore(ui,bar.querySelector('#ke-pos'));
      } else {
        const target=document.fullscreenElement===byId('preview-column')?document.fullscreenElement:byId('kw-classic-bar');
        if(target&&target!==ui.parentNode)target.append(ui);
      }
    };
    const layout=new MutationObserver(mount);
    layout.observe(document.body,{attributes:true,attributeFilter:['class']});
    if(byId('preview-column'))layout.observe(byId('preview-column'),{childList:true});
    mount();
    window.addEventListener('klipe:workspace',mount,{once:true});
    document.addEventListener('fullscreenchange',mount);
    const max = Math.min(p.gl.getParameter(p.gl.MAX_TEXTURE_SIZE), ...p.gl.getParameter(p.gl.MAX_VIEWPORT_DIMS));
    const original = p.cfg.videoSrc ? '/'+p.cfg.videoSrc.replace(/^\/+/, '') : p.video?.src;
    const normalized=p.previewSources?.[original];
    const timer=setInterval(()=>{
      const v=p.video, q=v?.getVideoPlaybackQuality?.();
      if(!p.tocando||!q||v.seeking||v.paused||document.hidden){
        last=null;quality.bad=quality.good=0;return;
      }
      const prev=last;
      last={v,count:q.totalVideoFrames,drops:q.droppedVideoFrames,time:v.currentTime};
      if(prev?.v!==v||last.time<=prev.time||last.time-prev.time>2.5||last.count-prev.count<8)return;
      const ratio=(last.drops-prev.drops)/(last.count-prev.count);
      const dropped=last.drops-prev.drops,decoded=last.count-prev.count;
      meter.textContent=dropped+' / '+decoded+' perdidos';
      meter.title='Decodificação no último intervalo · '+v.videoWidth+' × '+v.videoHeight+' · '+(ratio*100).toFixed(1)+'% de perda';
      meter.style.color=dropped?'#ffbd73':'#87dfc6';
      meter.hidden=false;
      if(select.value!=='auto')return;
      const next=adapt(quality,ratio);
      const changed=quality.level!==next.level;
      quality=next;
      if(changed)resize();
      select.title='Automático · '+(100*ratio).toFixed(1)+'% de quadros perdidos no último segundo. Só altera a prévia.';
    },1000);
    const meter=document.createElement('span');
    meter.style.cssText='font:11px system-ui;white-space:nowrap';
    meter.hidden=true;ui.append(meter);
    let noise=!!p.cfg.videoNoise;
    p.setNoiseMode=n=>{noise=!!n;version++;proxySize=0;pending=false;resize();};
    let active=false, recovery=false, proxySize=0, pending=false, version=0;
    let deferredSize=false;
    function resize() {
      deferredSize=!p.canvas.clientWidth||!p.canvas.clientHeight;
      if(deferredSize)return select.value==='auto'?720:Number(select.value);
      const scale = Math.min(p.canvas.clientWidth/p.w,p.canvas.clientHeight/p.h);
      const pixels = scale ? Math.min(p.w,p.h)*scale*devicePixelRatio : Infinity;
      const limit=pixels<=720?1:pixels<=1080?2:pixels<=1440?3:4;
      const mode=select.value==='auto'?[540,720,1080,1440,2160][Math.max(0,limit-quality.level)]:select.value;
      const [w,h] = dimensions(p.w,p.h,mode,max,pixels);
      p.dimensionarMonitor(w,h);
      status.textContent = w+' × '+h+(proxySize ? ' · Proxy '+proxySize+'p' : '');
      status.title = 'Projeto '+p.w+' × '+p.h+'. A prévia nunca amplia a resolução do projeto.';
      const size = select.value==='auto' ? (pixels<=720?720:1080) : Number(select.value);
      if(noise)status.textContent+=' · Ruído reduzido';
      button.hidden = p.cfg.videoSrc!==source || !!normalized || noise || !original || (recovery && !pending) || (!proxySize && !recovery && size>=Math.min(p.w,p.h));
      button.disabled = pending || !active;
      if (!pending) {
        button.textContent = proxySize && !recovery ? 'Usar original' : 'Gerar proxy';
        button.title = proxySize && !recovery ? 'Voltar ao vídeo principal sem excluir a cópia leve.'
          : 'Criar uma cópia leve no disco para reproduzir e buscar mais rápido. O render continua usando a fonte do projeto.';
      }
      return size;
    }
    // Carrega o novo decoder separado e só troca depois de validar a mídia.
    async function swap(url,size,token) {
      if (new URL(url,location.href).href===p.video.src) return;
      const old=p.video, next=p._novoVideo(url);
      next.style.cssText=old.style.cssText;
      document.body.append(next);
      try {
        await new Promise((resolve,reject)=>{
          const timer = setTimeout(()=>reject(Error('Tempo esgotado ao abrir vídeo')),15000);
          next.onloadeddata=()=>{clearTimeout(timer);resolve();};
          next.onerror=()=>{clearTimeout(timer);reject(Error('Não foi possível abrir esta cópia.'));};
        });
        next.onloadeddata=next.onerror=null;
        if (Number.isFinite(old.duration) && Math.abs(next.duration-old.duration)>.2)
          throw Error('A duração da cópia diverge do original.');
        if (active) await p._cutucar(next);
        if (token!==version||p.video!==old||p.cfg.videoSrc!==source) return;
        const playing=p.tocando;
        next.currentTime=playing ? old.currentTime : (p._alvoVideo?.(p.t)?.alvo??p.t);
        next.playbackRate=p._vel||1;
        next.volume=old.volume;
        next.muted=!playing;
        next.addEventListener('seeked',()=>{if(!p.tocando && p.video===next)p.desenhar();},{once:true});
        p.video=next;
        old.pause();globalThis.KlipeAudio?.release(old);old.removeAttribute('src');old.load();old.remove();
        proxySize=size;
        if (playing) next.play().catch(()=>{if(p.video===next) NLE.preview.pause();});
        else if(active) p.desenhar();
      } finally {
        if (p.video!==next) { next.pause();next.removeAttribute('src');next.load();next.remove(); }
      }
    }
    async function proxy(create, token) {
      const size=resize();
      if (!original || p.cfg.videoSrc!==source || (!recovery && (size>=Math.min(p.w,p.h)||proxySize||select.value==='auto'&&!create))) return;
      let first=true;
      do {
        const response = await fetch((document.body.dataset.klipeDesktop?'/api/desktop/preview-proxy':'/api/preview/proxy')+'?source='+encodeURIComponent(source || '')+'&size='+size+(create&&first?'&create=1':''),{
          method:'POST',headers:{'X-Klipe-Preview':'1'}
        });
        if (!response.ok) throw Error('A cópia leve precisa de um vídeo local do projeto.');
        const job = await response.json();
        if(token!==version) return;
        if(job.state==='ready') return swap(job.url,size,token);
        if(job.state==='busy') throw Error('Outra cópia está em andamento. Tente novamente em instantes.');
        if(job.state!=='running') {
          if(create) throw Error('Falha ao criar a cópia leve. Verifique o FFmpeg e o espaço livre.');
          return;
        }
        button.textContent='Gerando '+job.percent+'%';
        first=false;
        await delay(1000);
      } while(token===version);
    }
    async function change(action) {
      if(noise||normalized||p.cfg.videoSrc!==source)return;
      const token=++version;
      pending=true; resize();
      try {
        if (action==='original' || (action==='mode' && proxySize && !recovery)) await swap(original,0,token);
        if (token===version && action!=='original') await proxy(action==='create'||recovery,token);
      } catch (error) {
        if (token===version && action!=='cache') NLE.showToast(error.message,true);
        if (!active) throw error;
      } finally {
        if(token===version){pending=false;resize();}
      }
    }
    select.onchange=()=>{
      quality={level:0,bad:0,good:0}; last=null;
      try { localStorage.setItem(key,select.value); } catch {}
      resize();
      if(active) change('mode');
    };
    button.onclick=()=>change(proxySize && !recovery ? 'original':'create');
    select.disabled=true;
    resize();
    button.disabled=true;
    const observer=new ResizeObserver(()=>{
      if (!p.canvas.isConnected) observer.disconnect();
      else if (deferredSize||select.value==='auto') resize();
    });
    observer.observe(p.canvas);
    p.monitorCleanup=()=>{
      clearInterval(timer);layout.disconnect();observer.disconnect();
      document.removeEventListener('fullscreenchange',mount);
      window.removeEventListener('klipe:workspace',mount);
      version++; ui.remove();
    };
    return {
      ready() {
        active=true; select.disabled=false; resize();
        if (!recovery) change('cache');
        else button.hidden=true;
      },
      async recover() {
        if(normalized)throw Error('Não foi possível abrir a mídia normalizada.');
        recovery=true;
        await change('create');
      }
    };
  }
  window.KlipeMonitor={attach};
})();
