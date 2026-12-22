/* Espaço de montagem. Preferências de painel e zoom ficam fora da timeline. */
(function(host){
  'use strict';
  const colors={video:'#366f9b',broll:'#416e99',sfx:'#25724f',music:'#246746',title:'#76548e',caption:'#947347',zoom:'#356f75',shape:'#826150'};
  const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
  const pad=x=>String(x).padStart(2,'0');
  const code=(t,fps)=>{
    const rate=Math.round(fps||30),n=Math.floor(Math.max(0,t||0)*(fps||30)+1e-7),s=Math.floor(n/rate);
    return [Math.floor(s/3600),Math.floor(s/60)%60,s%60,n%rate].map(pad).join(':');
  };
  const sourceStart=(c,s)=>c.srcStart??(c.src===s.videoSrc?c.startSec:0);
  function thumbTimes(s,src,duration){
    if(!(duration>0))return null;
    const cuts=s.tracks.filter(t=>t.type==='video').flatMap(t=>t.clips).filter(c=>c.src===src);
    const times=cuts.map(c=>sourceStart(c,s)+Math.min(.35,(c.endSec-c.startSec)*.5));
    const total=Math.max(20,Math.min(72,Math.floor(duration/6)));
    for(let i=0;i<total;i++)times.push(i*duration/total);
    const sorted=[...new Set(times.map(t=>clamp(t,0,duration-.01)))].sort((a,b)=>a-b);
    return sorted.length<=150?sorted:Array.from({length:150},(_,i)=>sorted[Math.floor(i*sorted.length/150)]);
  }
  function color(track,clip){return clip.opcoes?.klipeFX?'#9a5738':colors[track.type]||'#535965'}
  function label(ctx,track,clip,x,y,w,h,selected,name){
    if(w<=3)return;
    const video=track.type==='video',audio=['sfx','music'].includes(track.type);
    const top=video?y+Math.floor(h/2):y;
    const base=String(name||'').split(/[\\/]/).pop();
    ctx.save();
    ctx.beginPath();ctx.rect(x+1,y+1,w-2,h-2);ctx.clip();
    if(video||audio){
      ctx.fillStyle=video?'#3474a2':'#2b7653';ctx.fillRect(x,top,w,16);
      ctx.fillStyle='#245c45';ctx.fillRect(x,top+16,w,y+h-top-16);
    }else{
      ctx.fillStyle='rgba(255,255,255,.1)';ctx.fillRect(x,top,w,16);
    }
    ctx.fillStyle='#f4f6fa';ctx.font='500 11px "Segoe UI",sans-serif';
    const left=Math.max(0,x)+6;
    let text=video?(clip.label||base):base;
    if(w>19){
      const limit=x+w-left-5;
      if(ctx.measureText(text).width>limit){
        while(text.length&&ctx.measureText(text+'…').width>limit)text=text.slice(0,-1);
        text=text?text+'…':'';
      }
      ctx.fillText(text,left,top+12);
      if(!video&&!audio&&w>46){
        ctx.fillStyle='#dbedff';ctx.font='10px "Segoe UI"';
        const detail=clip.opcoes?.klipeFX?'Transição':track.type==='broll'?'B-roll':track.type==='title'?'Título':track.name;
        ctx.fillText(detail||'',left,top+36);
        ctx.fillText((clip.endSec-clip.startSec).toFixed(2).replace('.',',')+' s',left,top+51);
      }
    }
    ctx.restore();
    if(selected){ctx.strokeStyle='#ff7556';ctx.lineWidth=2;ctx.strokeRect(x+1,y+1,w-2,h-2)}
  }
  const effects=[
    ['flash','Flash suave','Um clarão branco no corte'],
    ['warm','Luz âmbar','Luz quente atravessa o quadro'],
    ['black','Passagem por preto','Escurece e revela o próximo plano'],
    ['wipe','Varredura','Uma faixa passa da esquerda para a direita'],
    ['shutter','Obturador','Duas cortinas se encontram no centro'],
    ['strips','Blocos','Faixas horizontais em sequência']
  ];
  const effectName=k=>effects.find(x=>x[0]===k)?.[1];
  function timing(anchor,frames,align,fps,duration){
    const size=Math.round(duration*fps),length=clamp(Math.round(frames),1,size);
    const a=clamp(Math.round(anchor*fps),0,size);
    const start=clamp(a-(align==='end'?length:align==='center'?Math.floor(length/2):0),0,size-length);
    return {startSec:start/fps,endSec:Math.min(duration,(start+length)/fps)};
  }
  function scene(key,d,w,h,intensity){
    const alpha=intensity/100;
    const rect=(cor,more={})=>({tipo:'retangulo',larg:w+4,alt:h+4,cor,opacidade:alpha,...more});
    const slide=(a,b)=>[[0,a,'inOutQuad'],[d*.5,0,'inOutQuad'],[d,b]];
    const pulse=(a,b)=>[[0,a,'inOutQuad'],[d*.5,b,'inOutQuad'],[d,a]];
    let layers;
    if(key==='wipe')layers=[rect('#badbf1',{x:slide(-w*1.1,w*1.1)}),rect('#172639',{x:[[0,-w*1.3,'inOutQuad'],[d*.5,-w*.075,'inOutQuad'],[d,w*1.03]]})];
    else if(key==='shutter')layers=[1,-1].map(sign=>rect('#101217',{y:pulse(sign*h*1.05,sign*h*.497)}));
    else if(key==='strips')layers=Array.from({length:8},(_,i)=>rect(i%2?'#223c56':'#152231',{
      alt:h/8+3,y:(3.5-i)*h/8,x:[[d*.022*i,-w*1.03,'inOutQuad'],[d*.5,0,'inOutQuad'],[d*(.84+.022*i),w*1.03]]}));
    else if(key==='warm')layers=[rect({tipo:'radial',centro:[w*.03,-h*.04],raio:w*.86,
      cores:['#fff3d5','#ffae52','rgba(241,77,11,0.22)'],paradas:[0,.4,1]},
      {larg:w*2,alt:h*2,x:slide(-w*.47,w*.47),opacidade:pulse(0,alpha)})];
    else layers=[rect(key==='black'?'#000000':'#fffdf6',{opacidade:pulse(0,alpha)})];
    return {duracao:d,camadas:layers};
  }
  // Os pontos vêm da mídia original. Projetar na montagem pode deixar várias ocorrências.
  function candidates(list,clips,src,fps,min=.08){
    const rows=new Map(),epsilon=.51/fps;
    for(const c of clips){
      if(c.src!==src)continue;
      const origin=c.srcStart??c.startSec,rate=Math.max(.1,c.speed||1);
      for(const q of list){
        if(q.score<min)continue;
        const at=c.startSec+(q.at-origin)/rate;
        if(at<c.startSec-epsilon||at>=c.endSec-epsilon)continue;
        const frame=Math.round(at*fps),old=rows.get(frame);
        if(!old||old.score<q.score)rows.set(frame,{time:frame/fps,score:q.score,id:c.id,exists:at<=c.startSec+epsilon});
      }
    }
    return [...rows.values()].sort((a,b)=>a.time-b.time);
  }
  const api=host.KlipeEdit={candidates,color,sourceStart,thumbTimes,label,code,scene,timing,effects};
  if(typeof document==='undefined')return;
  const $=s=>document.querySelector(s),id=s=>document.getElementById(s);
  const state=()=>NLE.sm.getState();
  const svg=d=>'<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.65"><path d="'+d+'"/></svg>';
  const icons={lock:'M5 10h14v11H5z M8 10V7a4 4 0 0 1 8 0v3',mute:'M3 9h4l5-4v14l-5-4H3z M16 9l5 6m0-6-5 6',vis:'M2 12Q12-3 22 12Q12 27 2 12z M9 12a3 3 0 1 0 6 0 3 3 0 1 0-6 0',dup:'M8 8h12v12H8z M4 16V4h12',zup:'M6 14l6-6 6 6',zdn:'M6 10l6 6 6-6',fx:'M2 5h20v14H2z M3 6l18 12 M21 6L3 18',left:'M3 4h18v16H3z M9 4v16',right:'M3 4h18v16H3z M15 4v16',start:'M5 5v14 M19 5L8 12l11 7z',end:'M19 5v14 M5 5l11 7-11 7z',previous:'M4 5v14 M19 6l-9 6 9 6z',next:'M20 5v14 M5 6l9 6-9 6z',star:'M12 2l3 6 7 1-5 5 1 7-6-3-6 3 1-7-5-5 7-1z',list:'M4 5h2m4 0h10 M4 12h2m4 0h10 M4 19h2m4 0h10',reset:'M4 11a8 8 0 1 1 2 7 M4 4v7h7',view:'M3 5h18v13H3z M8 21h8',snap:'M5 4v10a7 7 0 1 0 14 0V4h-4v10a3 3 0 1 1-6 0V4z M5 8h4m6 0h4'};
  const icon=k=>svg(icons[k]);
  const btn=(act,title,k,text='')=>'<button type="button" data-ke="'+act+'" title="'+title+'" aria-label="'+title+'">'+(k?icon(k):'')+text+'</button>';
  const storage=window!==parent && new URLSearchParams(location.search).get('painel')==='short'?'klipe.montagem.short.1':'klipe.montagem.1';
  let pref={};
  try{pref=JSON.parse(localStorage.getItem(storage))||{}}catch{}
  const remember=()=>{try{localStorage.setItem(storage,JSON.stringify(pref))}catch{}};
  const fps=()=>NLE.config?.fps||state().fps||30;
  const shots=()=>state().tracks.filter(t=>t.type==='video'&&t.visible!==false).flatMap(t=>t.clips).sort((a,b)=>a.startSec-b.startSec);
  const current=()=>shots().find(v=>v.startSec<=state().playhead+.00001&&v.endSec>state().playhead);
  const pressed=(act,value)=>$('[data-ke="'+act+'"]')?.setAttribute('aria-pressed',String(value));
  let active=false,fxOpen=false,onlyStars=false,zoom=1,ready=false,lastClock='',lastClip;
  const header=(el,track)=>{
    const titles={lock:'Bloquear trilha',mute:'Silenciar',vis:'Ocultar trilha',dup:'Duplicar trilha',zup:'Trazer para frente',zdn:'Enviar para trás'};
    for(const b of el.querySelectorAll('[data-ctrl]')){
      const k=b.dataset.ctrl;b.innerHTML=icon(k);b.title=titles[k];b.setAttribute('aria-label',titles[k]);b.setAttribute('aria-pressed',String(b.classList.contains('active')));
    }
    el.style.setProperty('--track',colors[track.type]||'#67686d');
    const add=el.querySelector('.track-add-btn');if(add)add.title='Adicionar clipe no cursor';
  };
  const short=()=>NLE.shortsPanel?._clipMode?NLE.shortsPanel._clips.find(v=>v.index===NLE.shortsPanel._activeIndex):null;
  const shortMessage=msg=>id('shorts-preview-iframe').contentWindow?.postMessage(msg,location.origin);
  let drawer=false,shorts=false;
  function clock(s){
    if(!ready||!active)return;
    const stamp=code(s.playhead,fps());
    if(lastClock!==stamp){
      lastClock=stamp;id('ke-time').textContent=stamp;id('ke-pos').textContent=stamp;
      const scrub=id('ke-scrub');
      const part=short();
      scrub.min=part?.startSec||0; scrub.max=part?.endSec||s.videoDuration;
      if(!scrub.matches(':active'))scrub.value=s.playhead;
    }
    const selection=s.selection[0],found=selection&&NLE.sm.findClip(selection);
    if(lastClip!==found?.clip){
      lastClip=found?.clip;
      id('ke-selected').textContent=found?(found.clip.label||found.clip.text||String(found.clip.src||found.track.name).split('/').pop()):'';
    }
  }
  function layout(){
    const body=document.body;
    const side=id('shorts-sidebar-main').classList.contains('open');
    if(side!==shorts){drawer=false;shorts=side}
    active=(side||body.classList.contains('pagina-cut')||id('kw-classic-edit')?.getAttribute('aria-pressed')==='true')&&!id('kc');
    if(!active||side)endDemo(true);
    const part=short();
    body.classList.toggle('ke-shorts',side);
    body.classList.toggle('ke-drawer',drawer);
    id('ke-format').textContent=(part?'1080 × 1920':NLE.config.width+' × '+NLE.config.height)+'  ·  '+Number(fps().toFixed(2)).toLocaleString('pt-BR')+' fps';
    $('#ke-view b').textContent=part?'Short '+part.index:body.classList.contains('pagina-cut')?'Fonte · Corte':'Principal';
    id('ke-zoom').disabled=!!part;
    if(part)zoom=1;
    lastClock='';
    const left=side?drawer:!pref.left;
    const right=side&&drawer&&innerWidth<1330?false:!pref.right;
    id('ke-split').hidden=side;
    id('ke-fx').querySelector('small').textContent=part?'Clique no nome ou arraste para aplicar ao Short.':'▶ Testar sem inserir. Clique no nome ou arraste para aplicar.';
    body.classList.toggle('ke-edit',active);
    body.classList.toggle('ke-no-left',!left);body.classList.toggle('ke-no-right',!right);
    body.classList.toggle('ke-rows',!!pref.rows);
    pressed('left',left);pressed('right',right);pressed('rows',!!pref.rows);
    if(!active)zoom=1;
    if(active&&fxOpen)id('ke-fx-tab').classList.add('active');
    id('ke-zoom').value=String(zoom);applyZoom();
    if(ready){clock(state());requestAnimationFrame(()=>NLE.resizeTimeline())}
  }
  function applyZoom(){
    id('preview-area').style.setProperty('--ke-zoom',zoom);
  }
  function jump(t,follow=true){
    const part=short();
    t=clamp(t,part?.startSec||0,part?part.endSec-1/fps():state().videoDuration);
    if(part){
      shortMessage({type:'pause'});shortMessage({type:'seek',frame:30*(t-part.startSec)});
      state().playhead=t;NLE.renderer.updatePlayheadPosition();NLE.updateTimeDisplay();
    }else NLE.preview.seekTo(t);
    const x=NLE.renderer.secToX(t),w=id('ruler-wrap').clientWidth;
    if(follow&&(x<4||x>w-8))NLE.panBar.aplicar(t*state().zoom-w*.3);
  }
  function select(clip){
    if(!clip)return;
    const found=NLE.sm.findClip(clip.id);if(!found)return;
    NLE.sm.dispatch('SELECT_CLIP',clip.id);NLE.sm.dispatch('SELECT_TRACK',found.track.id);
    NLE.renderProperties();NLE.renderer.renderAll();clock(state());
  }
  const fxMeta=c=>c?.style==='cena'&&effectName(c.opcoes?.klipeFX)?c.opcoes:null;
  function renderFx(){
    const list=id('ke-fx-list'),q=id('ke-find').value.toLowerCase();
    const stars=new Set(pref.stars||[]);
    const found=effects.filter(([key,name])=>(!onlyStars||stars.has(key))&&name.toLowerCase().includes(q));
    list.innerHTML=found.map(([key,name,desc])=>'<div class="ke-preset" data-preset="'+key+'">'+
      '<button draggable="true" class="ke-effect" title="'+desc+'"><span class="ke-pic '+key+'"><i></i></span><span>'+name+'</span></button>'+
      btn('try','Testar '+name+' sem inserir',null,'▶')+btn('star','Favoritar '+name,'star')+'</div>').join('')||'<p>'+ (onlyStars?'Marque a estrela de uma transição para vê-la aqui.':'Nenhuma transição encontrada.')+'</p>';
    for(const row of list.children){
      if(!row.dataset.preset)continue;
      const key=row.dataset.preset;
      row.querySelector('[data-ke=try]').onclick=()=>tryFx(key,state().playhead);
      row.lastChild.setAttribute('aria-pressed',String(stars.has(key)));
      row.lastChild.onclick=()=>{if(stars.has(key))stars.delete(key);else stars.add(key);pref.stars=[...stars];remember();renderFx()};
      row.firstChild.ondragstart=e=>{e.dataTransfer.setData('application/x-klipe-transition',key);e.dataTransfer.effectAllowed='copy'};
      row.firstChild.onclick=()=>insert(key,state().playhead);
    }
  }
  function library(tab){
    fxOpen=tab==='fx';
    id('media-lib').classList.toggle('ke-effects',fxOpen);
    if(!fxOpen)endDemo();
    if(!ready)return;
    id('ke-fx-tab').classList.toggle('active',fxOpen);
    if(fxOpen){
      document.querySelectorAll('#media-lib .ml-tab:not(#ke-fx-tab)').forEach(b=>b.classList.remove('active'));
      id('media-lib').classList.remove('collapsed');renderFx();
    }
  }
  function fxSpec(key,anchor,frames,align,intensity){
    const part=short(),lo=part?.startSec||0;
    const times=timing(anchor-lo,frames,align,fps(),(part?.endSec||state().videoDuration)-lo);
    times.startSec+=lo;times.endSec+=lo;
    return {...times,style:'cena',text:effectName(key),
      opcoes:{klipeFX:key,align,intensity},
      cena:scene(key,times.endSec-times.startSec,part?1080:NLE.config.width||1920,part?1920:NLE.config.height||1080,intensity)};
  }
  const defaults={flash:[8,54],warm:[14,59],black:[14,100],wipe:[12,100],shutter:[10,100],strips:[16,100]};
  const preset=(key,t)=>fxSpec(key,t,Math.max(4,Math.round(defaults[key][0]*fps()/24)),'center',defaults[key][1]);
  // O teste vive apenas na configuração de visualização. Nenhum item entra no estado salvo.
  let demo;
  function windowAt(t){
    const total=state().videoDuration;
    return {start:Math.max(0,t-1),finish:Math.min(total,t+1),edge:t<1||total-t<1};
  }
  function reviewCut(t){
    if(short()||!active||!NLE.preview.ready)return;
    endDemo();
    const {start,finish,edge}=windowAt(t);
    const panel=id('ke-test'),run=demo={time:t};
    panel.hidden=false;
    id('ke-loop-cut').textContent='Parar ↻';
    panel.querySelector('span').textContent='↻ '+code(t,fps())+(edge?' · Borda da mídia':' · 2 s');
    NLE.preview.pause();jump(start);
    let waiting=performance.now();
    run.timer=setInterval(()=>{
      if(demo!==run)return;
      const p=NLE.preview.p;
      if(!active||short()||document.hidden||!p)return endDemo(true);
      if(waiting!=null){
        if(performance.now()-waiting>8000)return endDemo(true);
        if(p.video?.seeking)return;
        waiting=null;NLE.preview.play();return;
      }
      if(p.t>=finish-.015){
        NLE.preview.pause();jump(start);waiting=performance.now();
      }else if(!NLE.preview.playing||p.t<start-.12)endDemo(true);
    },28);
  }
  function scenePanel(){
    const el=document.createElement('details');
    el.id='ke-scenes';
    el.innerHTML='<summary>Detectar mudanças de plano</summary><div><button>Analisar</button><select aria-label="Sensibilidade a mudanças"><option value=".08">Fortes</option><option value=".04">Médias</option><option value=".02">Sutis</option></select></div><small role="status">Vídeo principal · sem cortes automáticos</small><section></section>';
    id('ke-fx-list').before(el);
    const b=el.querySelector('button'),s=el.querySelector('select'),note=el.querySelector('small'),rows=el.querySelector('section');
    let points;
    function show(){
      if(!points)return;
      const a=candidates(points,shots(),state().videoSrc,fps(),+s.value);
      note.textContent=a.length+' trocas · '+a.filter(v=>v.exists).length+' já cortadas';
      rows.replaceChildren();
      for(const r of a){
        const row=document.createElement('div'),jumpTo=document.createElement('button'),loop=document.createElement('button');
        jumpTo.textContent=code(r.time,fps())+(r.exists?'  ✓':'  +');
        jumpTo.title=r.exists?'Já existe corte aqui':'Selecionar plano para revisão. S divide o clipe selecionado.';
        jumpTo.onclick=()=>{
          const hit=shots().find(c=>c.id===r.id);
          if(!hit)return show();
          NLE.preview.pause();jump(r.time);select(hit);
        };
        loop.textContent='↻ 2 s';loop.title='Repetir a troca sem incluir efeitos';loop.onclick=()=>reviewCut(r.time);
        row.append(jumpTo,loop);rows.append(row);
      }
    }
    el.ontoggle=()=>{if(el.open)show()};
    s.onchange=show;
    b.onclick=async()=>{
      if(short()||document.body.classList.contains('pagina-cut')){note.textContent='Abra a montagem principal.';return}
      b.disabled=true;note.textContent='Lendo os quadros do vídeo…';
      try{
        for(;;){
          const res=await fetch('/api/preview/shots',{method:'POST',headers:{'X-Klipe-Preview':'1'},cache:'no-store'});
          if(!res.ok)throw Error();
          const job=await res.json();
          if(job.state==='ready'){points=job.shots;show();break}
          if(job.state==='failed')throw Error();
          await new Promise(done=>setTimeout(done,1200));
          if(!active||!el.open||!fxOpen){note.textContent='Clique em Analisar para retomar.';break}
        }
      }catch{note.textContent='Falha na análise. Confira o arquivo principal e o FFmpeg.'}
      finally{b.disabled=false}
    };
  }
  api.monitor=cfg=>{if(demo?.item&&cfg.titles&&!cfg.titles.includes(demo.item))cfg.titles.push(demo.item)};
  function endDemo(restore=false){
    if(!demo)return;
    const old=demo;demo=null;
    clearInterval(old.timer);NLE.preview.pause();
    id('ke-loop-cut').textContent='↻ 2 s';
    const p=NLE.preview.p;
    if(old.item&&p?.cfg?.titles)p.cfg.titles=p.cfg.titles.filter(t=>t!==old.item);
    id('ke-test').hidden=true;
    if(restore&&!short()&&active)jump(old.time);
    else if(!short())p?.desenhar();
  }
  function tryFx(key,t){
    if(!active||short()||!NLE.preview.ready)return;
    endDemo();
    const p=NLE.preview.p, item={...preset(key,t),id:'ke-preview-'+key};
    const run=demo={item,time:t};
    NLE.preview.pause();p.cfg={...p.cfg,titles:[...(p.cfg.titles||[]),item]};
    const panel=id('ke-test');panel.hidden=false;
    panel.querySelector('span').textContent='Preparando '+item.text+'…';
    const {start,finish,edge}=windowAt(t);
    jump(start);
    let began=performance.now();
    const e=p._pedirTitulo(item,true);
    run.timer=setInterval(()=>{
      if(run!==demo)return;
      if(!active||short()||document.hidden||e.erro||(!run.playing&&performance.now()-began>18000)){
        if(active&&!short())NLE.showToast('Não foi possível carregar a transição.',true);
        endDemo(true);return;
      }
      if(!run.playing){
        if(!e.pronto||p.video?.seeking)return;
        run.playing=true;panel.querySelector('span').textContent='Teste · '+item.text+(edge?' · Borda da mídia':'');
        NLE.preview.play();
      }else if(p.t>=finish-.015&&id('ke-repeat').checked){
        NLE.preview.pause();jump(start);run.playing=false;began=performance.now();
      }else if(!NLE.preview.playing||p.t>=finish-.015||p.t<start-.1)endDemo(true);
    },35);
  }
  function insert(key,t){
    endDemo(true);
    const track=NLE._getTargetTrack('title');
    if(!track||track.visible===false)return NLE.showToast('Escolha uma trilha de títulos visível e desbloqueada.',true);
    const c={id:'fx-'+crypto.randomUUID(),...preset(key,t)};
    NLE.sm.pushUndo();track.clips.push(c);NLE.preview.pause();
    NLE.renderer.buildTrackDOM();NLE.syncPlayerFromState();
    jump((c.startSec+c.endSec)/2);select(c);
    if(shorts&&innerWidth<1330)drawer=false;
    pref.right=false;layout();
    NLE.showToast('Transição adicionada à trilha de títulos.');
  }
  function transitionInspector(el,track,c){
    const meta=fxMeta(c);
    if(!meta)return false;
    const frames=Math.round((c.endSec-c.startSec)*fps());
    const align=meta.align;
    const anchor=c.startSec+(align==='start'?0:align==='end'?frames:Math.floor(frames/2))/fps();
    el.innerHTML='<div class="ke-detail"><strong>'+icon('fx')+' Transição</strong><h3>'+effectName(meta.klipeFX)+'</h3>'+
      '<label>Duração em quadros<input type="number" id="ke-length" min="3" max="'+Math.round(fps()*4)+'" value="'+frames+'"></label>'+
      '<label>Duração em segundos<input type="number" id="ke-seconds" min="0.1" step="0.01" max="4" value="'+(frames/fps()).toFixed(2)+'"></label>'+
      '<label>Intensidade <input id="ke-weight" type="range" min="1" max="100" value="'+meta.intensity+'"><output>'+meta.intensity+'%</output></label>'+
      '<p>Alinhamento no corte</p><div>'+['Início','Centro','Fim'].map((n,i)=>'<button data-side="'+['start','center','end'][i]+'">'+n+'</button>').join('')+'</div>'+
      '<p>Posição do corte　'+code(anchor,fps())+'</p><button id="ke-play-fx">Reproduzir transição</button></div>';
    const update=(len,side,power)=>{
      if(track.locked||c.locked){NLE.renderProperties();return NLE.showToast('Trilha ou clipe bloqueado.',true)}
      NLE.sm.pushUndo();
      Object.assign(c,fxSpec(meta.klipeFX,anchor,clamp(len,3,Math.round(fps()*4)),side,power));
      NLE.syncPlayerFromState();NLE.renderer.renderAll();NLE.renderProperties();jump((c.startSec+c.endSec)/2);
    };
    for(const b of el.querySelectorAll('[data-side]')){
      b.setAttribute('aria-pressed',String(b.dataset.side===align));
      b.onclick=()=>update(frames,b.dataset.side,meta.intensity);
    }
    id('ke-length').onchange=e=>update(+e.target.value||frames,align,meta.intensity);
    id('ke-seconds').onchange=e=>update(Math.round(e.target.value*fps())||frames,align,meta.intensity);
    id('ke-weight').oninput=e=>e.target.nextSibling.textContent=e.target.value+'%';
    id('ke-weight').onchange=e=>update(frames,align,+e.target.value);
    id('ke-play-fx').hidden=!!short();
    id('ke-play-fx').onclick=()=>{
      NLE.preview.pause();jump(c.startSec-.4);NLE.preview.play();
      const timer=setInterval(()=>{
        if(!NLE.preview.playing||NLE.preview.p.t>=c.endSec+.4||!active){
          clearInterval(timer);if(NLE.preview.playing&&active)NLE.preview.pause();
        }
      },40);
    };
    return true;
  }
  Object.assign(api,{header,clock,transitionInspector,library});

function studio(){
    if(ready)return;
    const main=id('main-area'),lib=id('media-lib'),pc=id('preview-column'),bar=id('kw-classic-bar');
    if(!main||!bar||!pc)return;
    bar.insertAdjacentHTML('afterbegin','<div class="ke-tools ke-start">'+btn('left','Biblioteca de mídia','left','Biblioteca')+'</div>');
    bar.insertAdjacentHTML('beforeend','<div class="ke-tools ke-end">'+btn('reset','Restaurar disposição dos painéis','reset')+btn('right','Inspetor','right','Inspetor')+'</div>');
    lib.insertAdjacentHTML('afterend','<div id="ke-split" role="separator" aria-label="Largura da biblioteca" aria-orientation="vertical" tabindex="0"></div>');
    const split=id('ke-split');
    function width(n){pref.width=clamp(n,287,590);lib.style.setProperty('--ke-width',pref.width+'px')}
    if(pref.width)width(pref.width);
    split.onpointerdown=e=>{e.preventDefault();split.setPointerCapture(e.pointerId)};
    split.onpointermove=e=>{if(split.hasPointerCapture(e.pointerId))width(e.clientX-lib.getBoundingClientRect().left)};
    split.onlostpointercapture=()=>{remember();NLE.resizeTimeline()};
    split.onkeydown=e=>{if(['ArrowLeft','ArrowRight'].includes(e.key)){e.stopPropagation();e.preventDefault();width(lib.offsetWidth+(e.key==='ArrowRight'?12:-12));remember()}};
    split.ondblclick=()=>{lib.style.removeProperty('--ke-width');delete pref.width;remember()};
    $('.ml-tabs').insertAdjacentHTML('afterbegin','<button class="ml-tab" id="ke-fx-tab" title="Transições">'+icon('fx')+'<span class="ml-tab-label">Transições</span></button>');
    $('.ml-tab[data-tab=text]').after(id('ke-fx-tab'));
    id('ke-fx-tab').onclick=()=>library('fx');
    $('.ml-header').insertAdjacentHTML('beforeend',btn('rows','Alternar grade e lista','list'));
    lib.insertAdjacentHTML('beforeend','<section id="ke-fx"><div><input id="ke-find" type="search" placeholder="Buscar transições" aria-label="Buscar transições">'+btn('fav','Somente favoritos','star')+'</div><h4>Transições de vídeo</h4><label style="display:flex;gap:6px;align-items:center;font-size:12px;padding-bottom:6px"><input type="checkbox" id="ke-repeat" style="width:auto;accent-color:#fa795b"> Repetir prévia · 2 s</label><div id="ke-fx-list"></div><small>▶ Testar sem inserir. Clique no nome ou arraste para aplicar.</small></section>');
    id('ke-find').oninput=renderFx;
    scenePanel();
    lib.querySelector('#ke-fx-list').insertAdjacentHTML('beforebegin','<div id="ke-test" hidden><span></span><button type="button">Parar</button></div>');
    id('ke-test').querySelector('button').onclick=()=>endDemo(true);
    document.addEventListener('pointerdown',e=>{if(demo&&!e.target.closest('#ke-test,#ke-loop-cut'))endDemo(true)},true);
    document.addEventListener('keydown',e=>{if(demo){endDemo(true);if(e.key==='Escape'){e.preventDefault();e.stopImmediatePropagation()}}},true);
    const dropType='application/x-klipe-transition';
    const tl=id('timeline-area'),guide=document.createElement('div');guide.id='ke-guide';tl.append(guide);
    const atDrop=e=>{
      const rect=id('ruler-wrap').getBoundingClientRect(),s=state();
      const time=NLE.renderer.xToSec(clamp(e.clientX-rect.left,0,rect.width));
      const near=shots().flatMap(c=>[c.startSec,c.endSec]).reduce((a,b)=>Math.abs(b-time)<Math.abs(a-time)?b:a,Infinity);
      return s.snapEnabled&&Math.abs(near-time)*s.zoom<16?near:clamp(time,0,s.videoDuration);
    };
    for(const name of ['dragover','drop'])tl.addEventListener(name,e=>{
      if(!active||!Array.from(e.dataTransfer.types).includes(dropType))return;
      e.preventDefault();e.stopImmediatePropagation();
      const t=atDrop(e);
      if(name==='dragover'){
        guide.style.display='block';guide.style.left=NLE.renderer.secToX(t)+id('ruler-wrap').getBoundingClientRect().left-tl.getBoundingClientRect().left+'px';
        e.dataTransfer.dropEffect='copy';return;
      }
      guide.style.display='none';
      const k=e.dataTransfer.getData(dropType);if(effectName(k))insert(k,t);
    },true);
    document.addEventListener('dragend',()=>guide.style.display='none');
    tl.addEventListener('dragleave',e=>{if(!tl.contains(e.relatedTarget))guide.style.display='none'});
    const f=fps(),s=state();
    pc.insertAdjacentHTML('afterbegin','<div id="ke-view"><select id="ke-zoom" aria-label="Ampliação do monitor">'+
      [[1,'FIT'],[.5,'50%'],[.75,'75%'],[1.25,'125%'],[1.5,'150%'],[2,'200%']].map(([v,l])=>'<option value="'+v+'">'+l+'</option>').join('')+'</select><span id="ke-format"></span><b>Principal</b><span id="ke-pos"></span>'+btn('full','Tela cheia','view')+'</div>');
    id('ke-format').textContent=NLE.config.width+' × '+NLE.config.height+'  ·  '+Number(f.toFixed(2)).toLocaleString('pt-BR')+' fps';
    id('ke-zoom').onchange=e=>{zoom=+e.target.value;applyZoom()};
    const controls=$('#preview-column .preview-controls');
    const repeat=document.createElement('button');
    repeat.id='ke-loop-cut';repeat.type='button';repeat.textContent='↻ 2 s';repeat.title='Repetir 1 segundo antes e depois do cursor';
    const visibility=document.createElement('style');
    visibility.textContent='body:not(.ke-edit) #ke-loop-cut,.ke-shorts #ke-loop-cut,.pagina-cut #ke-loop-cut{display:none!important}';
    document.head.append(visibility);
    repeat.onclick=()=>demo?endDemo(true):reviewCut(state().playhead);
    controls.append(repeat);
    controls.insertAdjacentHTML('beforebegin','<div id="ke-seek"><input type="range" min="0" step="'+(1/f)+'" max="'+s.videoDuration+'" value="0" id="ke-scrub" aria-label="Navegar no vídeo"></div>');
    const barSeek=id('ke-scrub');
    let pointer=false;
    barSeek.onpointerdown=()=>{pointer=true};
    barSeek.oninput=e=>{
      const t=+e.target.value;
      if(short()||!pointer){if(!short())NLE.preview.pause();jump(t)}
      else NLE.preview.scrubTo(t);
    };
    const finish=()=>{
      if(!pointer)return;
      pointer=false;
      if(short())return;
      NLE.preview.endScrub();
      const t=state().playhead,x=NLE.renderer.secToX(t),w=id('ruler-wrap').clientWidth;
      if(x<4||x>w-8)NLE.panBar.aplicar(t*state().zoom-w*.3);
    };
    for(const event of ['pointerup','pointercancel','lostpointercapture','blur'])barSeek.addEventListener(event,finish);
    window.addEventListener('blur',finish);
    barSeek.onchange=()=>{if(pointer){finish();barSeek.blur()}};
    controls.insertAdjacentHTML('beforeend','<select id="ke-rate" aria-label="Velocidade da prévia"><option value="0.5">0,5×</option><option value="1" selected>1×</option><option value="1.5">1,5×</option><option value="2">2×</option></select>');
    id('ke-rate').onchange=e=>{NLE.setPreviewSpeed(+e.target.value);e.target.blur()};
    const transport=controls.querySelectorAll(':scope>button');
    for(const [idx,k] of [[0,'start'],[3,'previous'],[5,'next'],[8,'end']]){
      const b=transport[idx];b.innerHTML=icon(k);b.setAttribute('aria-label',b.title);
      const original=b.onclick;
      b.onclick=e=>{
        const part=short();if(!part)return original.call(b,e);
        jump(idx===0?part.startSec:idx===8?part.endSec:state().playhead+(idx===3?-1:1)/fps());
      };
    }
    transport[3].before(Object.assign(document.createElement('button'),{className:'ke-jump',title:'Corte anterior',textContent:'❮',onclick:()=>goCut(-1)}));
    transport[5].after(Object.assign(document.createElement('button'),{className:'ke-jump',title:'Próximo corte',textContent:'❯',onclick:()=>goCut(1)}));
    function goCut(dir){
      const now=state().playhead;
      const times=shots().map(v=>v.startSec);
      const next=dir<0?times.reverse().find(t=>t<now-.5/f):times.find(t=>t>now+.5/f);
      if(next!=null){jump(next);select(shots().find(v=>v.startSec===next))}
    }
    $('.props-header').innerHTML=icon('right')+' Inspetor <span id="ke-selected"></span>';
    id('props-empty').innerHTML='<div class="ke-empty">'+icon('right')+'<b>Nenhum clipe selecionado</b><span>Selecione um clipe na timeline para ajustar suas propriedades.</span>'+btn('select','Selecionar o vídeo sob o cursor',null,'Selecionar vídeo')+'</div>';
    const rh=$('#timeline-area .ruler-header');rh.innerHTML='<span id="ke-time"></span>';
    id('tl-toolbar').insertAdjacentHTML('beforeend','<div class="ke-tools ke-timeline">'+btn('minus','Diminuir zoom da timeline',null,'−')+btn('fit','Ajustar timeline à janela',null,'FIT')+btn('plus','Aumentar zoom da timeline',null,'+')+'</div>');
    id('btn-snap').title='Encaixar nos cortes';id('btn-snap').innerHTML=icon('snap');
    for(const b of [id('ke-rate'),id('ke-zoom'),id('ke-scrub'),id('ke-find')])b.addEventListener('keydown',e=>e.stopPropagation());
    function clearSelection(){
      if(!state().selection.length&&!state().selectedTrackId)return;
      NLE.sm.dispatch('SELECT_CLIP',null);NLE.sm.dispatch('SELECT_TRACK',null);NLE.renderProperties();NLE.renderer.renderAll();
    }
    $('.props-header').insertAdjacentHTML('beforeend',btn('clear','Desmarcar clipe (Esc)',null,'×'));
    const actions={
      left(){if(shorts)drawer=!drawer;else pref.left=!pref.left;lib.classList.remove('collapsed')},
      right(){if(shorts&&drawer&&innerWidth<1330){drawer=false;pref.right=false}else pref.right=!pref.right},
      reset(){drawer=false;pref={stars:pref.stars};split.ondblclick();id('properties-panel').style.width='';main.style.height='';lib.classList.remove('collapsed');zoom=1},

      rows(){pref.rows=!pref.rows},
      fav(){onlyStars=!onlyStars;pressed('fav',onlyStars);renderFx()},
      full(){bar.querySelector('.kw-icon').click()},
      clear:clearSelection,select(){select(current())},
      plus(){timelineZoom(1.4)},minus(){timelineZoom(1/1.4)},fit(){id('zoom-fit-btn').click()}
    };
    function timelineZoom(factor){
      const s=state(),x=clamp(NLE.renderer.secToX(s.playhead),0,id('ruler-wrap').clientWidth);
      const slider=id('zoom-slider');slider.value=clamp(s.zoom*factor,.5,200);
      slider.dispatchEvent(new Event('input'));NLE.panBar.aplicar(s.playhead*+slider.value-x);
    }
    document.addEventListener('click',e=>{
      const b=e.target.closest('button[data-ke]');if(!b||!active||!Object.hasOwn(actions,b.dataset.ke))return;
      actions[b.dataset.ke]();remember();layout();
    });
    document.addEventListener('keydown',e=>{
      if(active&&e.key==='Escape'&&!e.defaultPrevented&&!e.target.closest('input,select,textarea,[contenteditable=true],dialog')&&
        !document.querySelector('dialog[open],.modal-overlay.open,.modal-overlay.show'))clearSelection();
    });
    let cut=document.body.classList.contains('pagina-cut');
    const ob=new MutationObserver(records=>{
      const now=document.body.classList.contains('pagina-cut');
      if(cut!==now||records.some(r=>r.attributeName==='aria-pressed')){
        cut=now;layout();
      }
    });
    ob.observe(id('kw-classic-edit'),{attributes:true,attributeFilter:['aria-pressed']});
    ob.observe(id('kw-shorts'),{attributes:true,attributeFilter:['aria-pressed']});
    new MutationObserver(layout).observe(main,{attributes:true,attributeFilter:['class']});
    ob.observe(document.body,{attributes:true,attributeFilter:['class']});
    window.addEventListener('resize',()=>{if(shorts)layout()});
    ready=true;layout();
    const query=new URL(location.href).searchParams;
    if(query.get('aba')==='edicao'&&!active)id('kw-classic-edit').click();
    const defaultAt=!query.has('aba')||query.get('aba')==='revisao';
    if(query.get('aba')==='revisao')id('kw-classic-review').click();
    if((defaultAt||query.get('aba')==='edicao')&&query.has('tempo')&&Number.isFinite(+query.get('tempo'))){
      const t=clamp(+query.get('tempo'),0,s.videoDuration);
      const show=()=>{
        const review=defaultAt&&document.body.classList.contains('kw-classic-review');
        if((!active&&!review)||shorts||NLE._pagina==='cut'){clearInterval(timer);return}
        if(!NLE.preview?.ready)return;
        clearInterval(timer);jump(t);
        if(defaultAt)return;
        select(shots().find(v=>v.startSec<=t&&v.endSec>t));
        if(query.get('painel')==='transicoes'){pref.left=false;library('fx');layout()}
      };
      const timer=setInterval(show,120);setTimeout(()=>clearInterval(timer),12000);
    }
    for(const row of document.querySelectorAll('#timeline-inner .track-row')){
      const track=s.tracks.find(t=>t.id===row.dataset.trackId);if(track)header(row.querySelector('.track-header'),track);
    }
  }
  if(typeof NLE!=='undefined'&&NLE.preview?.canvas)studio();
  else window.addEventListener('klipe:editor-ready',studio,{once:true});
})(typeof window==='undefined'?module.exports:window);
