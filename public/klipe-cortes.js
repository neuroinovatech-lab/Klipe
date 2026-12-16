/* Cortes do projeto. Apenas a navegação explícita desloca a timeline principal. */
(function () {
  'use strict';
  function mediaURL(slug, file, ext) {
    if (!slug || !/^[\w-][\w.-]*$/.test(slug) || typeof file !== 'string' || !ext.test(file)) return '';
    const parts = file.split('/');
    if (parts.some(s => !s || s === '.' || s === '..' || /[\\:%?#\x00-\x1f]/.test(s))) return '';
    return '/projects/' + slug + '/renders/' + parts.map(encodeURIComponent).join('/');
  }
  function timelineFor(slug, row) {
    const data=row.timeline;
    if (!data || !(row.duration>0) || !Number.isFinite(row.duration)) return null;
    function events(items) {
      return Array.isArray(items) ? items.filter(e=>e && typeof e.label==='string' &&
        Number.isFinite(e.start) && Number.isFinite(e.end) && e.start>=0 &&
        e.start<e.end && e.end<=row.duration+.001) : [];
    }
    const titles=events(data.titles);
    const sfx=events(data.sfx).filter(e=>Number.isFinite(e.at) && e.at>=e.start && e.at<=e.end)
      .map(e=>({...e,url:mediaURL(slug,e.file,/\.(wav|mp3|m4a|ogg)$/i)})).filter(e=>e.url);
    const voice=Array.isArray(data.voice) && data.voice.every(Number.isFinite) ? data.voice : [];
    return titles.length || sfx.length || voice.length ? {titles,sfx,voice} : null;
  }
  function clipsFor(state, slug, renders) {
    const items = Array.isArray(state.shortsClips) ? state.shortsClips : [];
    return items.filter(c => c && Number.isFinite(c.startSec) && Number.isFinite(c.endSec) &&
      c.startSec >= 0 && c.endSec > c.startSec && c.startSec < state.videoDuration).map((c,i) => {
      const row = c.id && Object.hasOwn(renders, c.id) ? renders[c.id] : null;
      // Do not attach an outdated export to an interval that was trimmed again.
      const same = row && Math.abs(row.startSec-c.startSec)<.001 && Math.abs(row.endSec-c.endSec)<.001;
      const url = mediaURL(slug, same && row.file, /\.mp4$/i);
      return {
        title: String(c.topic || 'Corte ' + (i+1)), start: c.startSec, end: Math.min(state.videoDuration,c.endSec),
        url, poster: url && mediaURL(slug, row.poster, /\.(jpg|jpeg|webp|png)$/i),
        duration: url && Number.isFinite(row.duration) ? row.duration : null,
        timeline: url ? timelineFor(slug,row) : null
      };
    });
  }
  function clock(sec) {
    const n = Math.floor(Math.max(0,sec));
    const pair = v => String(v).padStart(2,'0');
    return (n>=3600 ? pair(Math.floor(n/3600))+':' : '') + pair(Math.floor(n/60)%60) + ':' + pair(n%60);
  }
  if (typeof module !== 'undefined' && module.exports) module.exports = {clipsFor,clock};
  if (typeof document === 'undefined') return;
  function create(back) {
    const byId = id => document.getElementById(id);
    const area = byId('main-area'), column = byId('preview-column');
    function element(tag,cls,label) {
      const el=document.createElement(tag);
      el.className=cls;
      if (label != null) el.textContent=label;
      return el;
    }
    const panel=element('aside','kc-panel');
    panel.setAttribute('aria-label','Cortes do projeto');
    panel.innerHTML =
      '<header><h2>Cortes</h2><span class="kc-count"></span></header>' +
      '<div class="kc-list" role="group" aria-label="Selecionar corte"></div>' +
      '<div class="kc-actions"><span class="kc-source"></span>' +
      '<button type="button" class="kc-jump">Ver na edição</button>' +
      '<a class="kc-download" download>Baixar MP4</a></div>';
    area.append(panel);
    const list=panel.querySelector('.kc-list'), count=panel.querySelector('.kc-count');
    const jump=panel.querySelector('.kc-jump'), download=panel.querySelector('.kc-download');
    const source=panel.querySelector('.kc-source'), actions=panel.querySelector('.kc-actions');
    const stage=element('section','kc-stage');
    stage.setAttribute('aria-label','Prévia do corte');
    const message=element('p','kc-message');
    message.setAttribute('role','status');
    column.append(stage);
    const controls=element('div','kc-transport');
    controls.innerHTML='<button type="button">Reproduzir</button><input type="range" min="0" step=".01" aria-label="Posição no trecho"><output></output>';
    column.append(controls);
    const [toggle,range,elapsed]=controls.children;
    let active=false, serial=0, selected, video, saved, frame, usedMain=false, previousPage;
    const timeline=element('section','kc-timeline');
    timeline.hidden=true;
    timeline.setAttribute('aria-label','Timeline do corte');
    timeline.innerHTML=
      '<div class="kc-tl-head"><button type="button" class="kc-fold" aria-expanded="true">Timeline</button>'+
      '<output></output><span class="kc-detail"></span><button type="button" class="kc-solo" hidden>Ouvir SFX</button></div>'+
      '<div class="kc-tracks"><div class="kc-labels"><span></span><span>Títulos</span><span>Voz</span><span>SFX</span></div>'+
      '<div class="kc-grid"><div class="kc-ruler"></div><div class="kc-titles"></div>'+
      '<div class="kc-voice"></div><div class="kc-fx"></div><i class="kc-needle"></i></div></div>';
    column.append(timeline);
    const find=cls=>timeline.querySelector(cls);
    const fold=find('.kc-fold'),tracks=find('.kc-tracks'),grid=find('.kc-grid');
    const detail=find('.kc-detail'),solo=find('.kc-solo'),time=find('output'),needle=find('.kc-needle');
    let audio, currentFx, marks=[], tick;
    fold.onclick=()=>{
      tracks.hidden=!tracks.hidden;
      fold.setAttribute('aria-expanded',String(!tracks.hidden));
    };
    function stopSolo(){
      if(audio){ audio.pause(); audio=null; }
      solo.textContent='Ouvir SFX';
    }
    solo.onclick=()=>{
      if(audio) return stopSolo();
      if(!video || !currentFx) return;
      video.pause();
      const sound=audio=new Audio(currentFx.url+'?v='+serial+'-'+Date.now());
      sound.volume=video.volume;
      solo.textContent='Parar SFX';
      sound.onended=()=>{ if(audio===sound) stopSolo(); };
      sound.play().catch(()=>{
        if(audio===sound){ stopSolo(); detail.textContent='Não foi possível ouvir este SFX.'; }
      });
    };
    function stamp(s){
      const c=Math.round(s*100);
      return clock(c/100)+','+String(c%100).padStart(2,'0');
    }
    function updateTimeline(){
      if(!video || timeline.hidden) return;
      const t=video.currentTime;
      needle.style.left=(100*t/video.duration)+'%';
      time.textContent=stamp(t)+' / '+stamp(video.duration);
      const live=[];
      for(const {event,button} of marks){
        const on=t>=event.start && t<event.end;
        button.classList.toggle('kc-live',on);
        if(on && event.url) live.push(event);
      }
      currentFx=live.find(e=>Math.abs(t-e.at)<.025) || live.at(-1);
      solo.hidden=!currentFx;
      detail.textContent=currentFx ? currentFx.source+'  ·  '+stamp(currentFx.at) :
        selected.timeline.sfx.length ? 'Clique num SFX para ouvir isolado' : 'Sem SFX nesta timeline';
      detail.title=live.map(e=>e.source).join(' + ');
    }
    function follow(){
      cancelAnimationFrame(tick);
      updateTimeline();
      if(video && !video.paused && !timeline.hidden) tick=requestAnimationFrame(follow);
    }
    function seekCut(t){
      stopSolo();
      video.pause();
      video.currentTime=Math.min(video.duration,Math.max(0,t));
      updateTimeline();
    }
    grid.onclick=e=>{
      const box=grid.getBoundingClientRect();
      seekCut((e.clientX-box.left)/box.width*video.duration);
    };
    function showTimeline(){
      const data=selected.timeline, duration=video.duration;
      if(!data || !Number.isFinite(duration) || Math.abs(duration-selected.duration)>.08) return;
      timeline.hidden=false;
      const pct=t=>(100*t/duration)+'%';
      const [ruler,titles,voice,fx]=grid.children;
      for(const el of [ruler,titles,voice,fx]) el.replaceChildren();
      marks=[];
      const step=[.5,1,2,5,10,15,30,60,120,300].find(s=>duration/s<=9) || duration/8;
      for(let t=0;t<duration*.94;t+=step){
        const label=element('span','',step<1?t+'s':clock(t));
        label.style.left=pct(t);
        ruler.append(label);
      }
      const lanes=[];
      for(const event of [...data.titles,...data.sfx.slice().sort((a,b)=>a.start-b.start)]){
        const btn=element('button',event.url?'kc-sound':'kc-title');
        const at=event.at??event.start;
        btn.type='button';
        btn.style.left=pct(event.start);
        btn.style.width=pct(event.end-event.start);
        btn.title=stamp(at)+' · '+(event.source||event.label);
        btn.setAttribute('aria-label',btn.title);
        btn.append(element('span','',event.label));
        if(event.url){
          let lane=lanes.findIndex(end=>end<=event.start);
          if(lane<0) lane=lanes.length;
          lanes[lane]=event.end;
          btn.style.top=(lane*26)+'px';
          btn.style.height='24px';
          btn.style.setProperty('--hit',100*(at-event.start)/(event.end-event.start)+'%');
          if(event.start>duration*.85) btn.classList.add('kc-last');
        }
        btn.onclick=e=>{ e.stopPropagation(); seekCut(at); };
        (event.url?fx:titles).append(btn);
        marks.push({event,button:btn});
      }
      tracks.style.setProperty('--kc-fx-height',Math.max(1,lanes.length)*26+'px');
      if(data.voice.length){
        const wave=element('canvas','');
        wave.width=data.voice.length*2; wave.height=60;
        const ctx=wave.getContext('2d');
        ctx.fillStyle='#66baff';
        data.voice.forEach((value,i)=>{
          const h=Math.min(30,Math.max(0,value*.3));
          ctx.fillRect(i*2,30-h,1.6,h*2);
        });
        voice.append(wave);
      }
      video.onplay=()=>{ stopSolo(); follow(); };
      video.onpause=video.onseeked=video.ontimeupdate=updateTimeline;
      video.onseeking=()=>{ if(audio && currentFx && Math.abs(video.currentTime-currentFx.at)>.025) stopSolo(); };
      follow();
    }
    function stop() {
      stopSolo();
      cancelAnimationFrame(tick);
      timeline.hidden=true;
      marks=[];
      currentFx=null;
      cancelAnimationFrame(frame);
      if (video) {
        video.onplay=video.onpause=video.onseeked=video.onseeking=video.ontimeupdate=null;
        video.onloadedmetadata=video.onerror=null;
        video.pause();
        video.removeAttribute('src');
        video.load();
        video=null;
      }
      NLE.preview.pause();
      stage.replaceChildren();
      column.classList.remove('kc-original');
    }
    function transport() {
      const t=Math.max(0,NLE.sm.getState().playhead-selected.start);
      if (t >= selected.end-selected.start) {
        NLE.preview.pause();
        NLE.preview.seekTo(selected.end);
      }
      toggle.textContent=NLE.preview.playing?'Pausar':'Reproduzir';
      range.value=String(t);
      elapsed.textContent=clock(t)+' / '+clock(selected.end-selected.start);
      if (NLE.preview.playing) frame=requestAnimationFrame(transport);
    }
    function togglePlay() {
      if (!selected) return;
      if (video) {
        if (video.paused) video.play().catch(()=>{});
        else video.pause();
      } else {
        if (!NLE.preview.ready) return;
        if (NLE.sm.getState().playhead >= selected.end-.015) NLE.preview.seekTo(selected.start);
        NLE.preview.togglePlay();
        cancelAnimationFrame(frame);
        transport();
      }
    }
    toggle.onclick=togglePlay;
    range.oninput=()=>{
      NLE.preview.seekTo(selected.start+Number(range.value));
      cancelAnimationFrame(frame);
      transport();
    };
    function original(missing) {
      stop();
      usedMain=true;
      column.classList.add('kc-original');
      download.hidden=true;
      source.textContent=missing?'MP4 indisponível. Exibindo o trecho original.':'Trecho do vídeo principal · sem render';
      range.max=String(selected.end-selected.start);
      NLE.preview.seekTo(selected.start);
      transport();
    }
    function choose(item,button) {
      stop();
      selected=item;
      actions.hidden=false;
      for (const b of list.children) b.setAttribute('aria-pressed',String(b===button));
      source.textContent='No vídeo principal  ·  '+clock(item.start)+' – '+clock(item.end);
      jump.title='Ir para '+clock(item.start)+' na edição';
      if (!item.url) return original(false);
      const url=item.url+'?v='+serial+'-'+Date.now();
      video=element('video','kc-video');
      video.controls=true;
      video.playsInline=true;
      video.preload='metadata';
      video.setAttribute('aria-label',item.title);
      if (item.poster) video.poster=button.querySelector('img')?.src || item.poster;
      video.onloadedmetadata=()=>{
        showTimeline();
        button.querySelector('.kc-meta').textContent=clock(Math.round(video.duration))+'  ·  '+video.videoWidth+' × '+video.videoHeight;
      };
      video.onerror=()=>{
        button.querySelector('.kc-meta').textContent='Trecho original';
        original(true);
      };
      stage.append(video);
      video.src=url;
      download.hidden=false;
      download.href=url;
      download.download=item.url.split('/').pop();
    }
    jump.onclick=()=>{
      const t=selected.start;
      back();
      NLE.preview.seekTo(t);
      NLE.panBar.aplicar(t*NLE.sm.getState().zoom-byId('timeline-scroll').clientWidth*.28);
    };
    function show(text) {
      stage.replaceChildren(message);
      message.textContent=text;
    }
    async function load(token) {
      const state=NLE.sm.getState();
      const slug=(typeof PROJETO!=='undefined' && PROJETO) || /^\/?projects\/([\w.-]+)\//.exec(state.videoSrc || '')?.[1];
      let renders={};
      if (slug && state.shortsClips?.length) {
        try {
          const res=await fetch('/projects/'+encodeURIComponent(slug)+'/renders/cortes.json',{cache:'no-store'});
          if (res.ok) renders=(await res.json())?.clips || {};
        } catch (_) { /* A project may have only source intervals. */ }
      }
      if (!active || token!==serial) return;
      const items=clipsFor(state,slug,renders);
      count.textContent=String(items.length);
      if (!items.length) {
        show('Nenhum corte salvo neste projeto.');
        const btn=element('button','kc-jump','Voltar à edição');
        btn.onclick=back;
        list.append(btn);
        return;
      }
      const version=Date.now();
      items.forEach((item,i)=>{
        const btn=element('button','kc-row');
        btn.type='button';
        const thumb=element('span','kc-thumb',String(i+1).padStart(2,'0'));
        if (item.poster) {
          const img=element('img','');
          img.alt=''; img.loading='lazy'; img.onerror=()=>img.remove();
          img.src=item.poster+'?v='+version;
          thumb.append(img);
        }
        const title=element('span','kc-info');
        title.append(element('span','kc-index','CORTE '+String(i+1).padStart(2,'0')),
          element('strong','',item.title),element('span','kc-meta',
            item.url ? (item.duration?clock(Math.round(item.duration))+'  ·  ':'')+'MP4' : clock(item.start)+' – '+clock(item.end)));
        btn.append(thumb,title);
        btn.onclick=()=>choose(item,btn);
        list.append(btn);
      });
      choose(items[0],list.firstElementChild);
    }
    function keyboard(e) {
      if (!active || !(e.target instanceof Element)) return;
      if (e.target!==range && e.target.closest('input,textarea,select,[contenteditable="true"]')) return;
      if (e.target.closest('[role="dialog"],.modal,.overlay')) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase()==='s') return;
      e.stopPropagation();
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key==='Escape' && !document.fullscreenElement) {
        if (previousPage==='review') byId('kw-classic-review').click();
        else back();
      }
      if (e.code==='Space' && e.target!==range && !e.target.closest('.kc-solo,.kc-fold')) { e.preventDefault(); if (!e.repeat) togglePlay(); }
    }
    return {
      open() {
        if (NLE._pagina==='cut') throw new Error('Volte ao modo EDIT para visualizar os cortes da edição.');
        if (NLE.shortsPanel._clipMode) NLE.shortsPanel.exitClipMode();
        NLE.preview.pause();
        previousPage=window.KlipeWorkspace.getState().mode;
        saved=NLE.sm.getState().playhead;
        active=true;
        usedMain=false;
        document.body.classList.add('kw-cuts');
        window.addEventListener('keydown',keyboard,true);
        actions.hidden=true;
        list.replaceChildren();
        count.textContent='';
        show('Carregando cortes…');
        load(++serial).catch(err=>{if(active) show('Erro ao carregar os cortes. '+err.message);});
      },
      close() {
        active=false;
        serial++;
        window.removeEventListener('keydown',keyboard,true);
        stop();
        selected=null;
        document.body.classList.remove('kw-cuts');
        if (usedMain) NLE.preview.seekTo(saved);
      }
    };
  }
  window.KlipeCortes={create};
})();
