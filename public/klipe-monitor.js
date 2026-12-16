/* Monitor Desktop. A preferência é local, nunca faz parte do edit_config. */
(function () {
  'use strict';
  const modes = {auto:'Automático',2160:'4K · UHD',1440:'2K · QHD',1080:'1080p',720:'720p'};
  function dimensions(w, h, mode, max = Infinity, monitorPixels = Infinity) {
    const limit = mode === 'auto' ? (monitorPixels <= 720 ? 720 : 1080) : Number(mode);
    const scale = Math.min(1, limit / Math.min(w,h), Math.min(max,limit*16/9) / Math.max(w,h));
    return [Math.max(1,Math.round(w*scale)), Math.max(1,Math.round(h*scale))];
  }
  if (typeof module !== 'undefined') module.exports = {dimensions};
  if (typeof document === 'undefined' || !document.body.dataset.klipeDesktop) return;
  const key = 'klipe.monitor.v1';
  const delay = ms => new Promise(resolve=>setTimeout(resolve,ms));
  const byId = id => document.getElementById(id);
  function attach(p) {
    const ui = document.createElement('div');
    ui.id = 'kw-monitor';
    ui.innerHTML = '<label for="kw-quality">Prévia</label><select id="kw-quality"></select>'
      + '<output aria-live="polite"></output><button type="button" hidden>Gerar proxy</button>';
    const [select,status,button] = ui.querySelectorAll('select,output,button');
    for (const id of ['auto','2160','1440','1080','720']) select.add(new Option(modes[id],id));
    try { const saved = localStorage.getItem(key); if (Object.hasOwn(modes,saved)) select.value=saved; } catch {}
    select.title = 'Automático ajusta a prévia ao monitor, até 1080p. Não muda a exportação.';
    select.addEventListener('keydown', e=>e.stopPropagation());
    const mount = () => (document.fullscreenElement === byId('preview-column')
      ? document.fullscreenElement : byId('kw-classic-bar'))?.append(ui);
    mount();
    window.addEventListener('klipe:workspace',mount,{once:true});
    document.addEventListener('fullscreenchange',mount);
    const max = Math.min(p.gl.getParameter(p.gl.MAX_TEXTURE_SIZE), ...p.gl.getParameter(p.gl.MAX_VIEWPORT_DIMS));
    const original = p.video?.src;
    let active=false, recovery=false, proxySize=0, pending=false, version=0;
    function resize() {
      const scale = Math.min(p.canvas.clientWidth/p.w,p.canvas.clientHeight/p.h);
      const pixels = scale ? Math.min(p.w,p.h)*scale*devicePixelRatio : Infinity;
      const [w,h] = dimensions(p.w,p.h,select.value,max,pixels);
      p.dimensionarMonitor(w,h);
      status.textContent = w+' × '+h+(proxySize ? ' · Proxy '+proxySize+'p' : '');
      status.title = 'Projeto '+p.w+' × '+p.h+'. A prévia nunca amplia a resolução do projeto.';
      const size = select.value==='auto' ? 1080 : Number(select.value);
      button.hidden = !original || (recovery && !pending) || (!proxySize && !recovery && size>=Math.min(p.w,p.h));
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
        if (token!==version) return;
        const playing=p.tocando;
        next.currentTime=playing ? old.currentTime : p.t;
        next.playbackRate=p._vel||1;
        next.volume=old.volume;
        next.muted=!playing;
        next.addEventListener('seeked',()=>{if(!p.tocando && p.video===next)p.desenhar();},{once:true});
        p.video=next;
        old.pause();old.removeAttribute('src');old.load();old.remove();
        proxySize=size;
        if (playing) next.play().catch(()=>{if(p.video===next) NLE.preview.pause();});
        else if(active) p.desenhar();
      } finally {
        if (p.video!==next) { next.pause();next.removeAttribute('src');next.load();next.remove(); }
      }
    }
    async function proxy(create, token) {
      const size=resize();
      if (!original || (!recovery && size>=Math.min(p.w,p.h))) return;
      let first=true;
      do {
        const response = await fetch('/api/desktop/preview-proxy?size='+size+(create&&first?'&create=1':''),{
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
      else if (select.value==='auto') resize();
    });
    observer.observe(p.canvas);
    p.monitorCleanup=()=>{
      observer.disconnect();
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
        recovery=true;
        await change('create');
      }
    };
  }
  window.KlipeMonitor={attach};
})();
