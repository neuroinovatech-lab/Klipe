// Espaço de cor do monitor principal. Os controles escrevem nos próprios clipes.
window.KlipeColor=(()=>{
  'use strict';
  const G=window.KlipeGrade, clamp=(v,a=0,b=1)=>Math.max(a,Math.min(v,b));
  let root,placeholder,player,clip,slot=0,mode='Misturador',scope='Forma de onda';
  let tracking,lutBrowser;
  let poll,timer,reader,previewTimer,version,lastSample=0,drag=false,selectedBand=1,channel=0,selection,stills=[],library;
  const $=s=>root.querySelector(s),all=s=>Array.from(root.querySelectorAll(s));
  const state=()=>NLE.sm.getState();
  const clips=()=>state().tracks.filter(t=>t.type==='video').flatMap(t=>t.clips).sort((a,b)=>a.startSec-b.startSec);
  const pad=n=>String(n).padStart(2,'0'),stamp=t=>pad(Math.floor(t/60))+':'+pad(Math.floor(t%60));
  const node=()=>slot?clip.colorNodes[slot-1]:clip.advancedGrade||{};
  const grade=()=>G.clean(node());
  const canvas=document.createElement('canvas'),ctx=canvas.getContext('2d',{willReadFrequently:true});
  const icon=d=>'<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round"><path d="'+d+'"/></svg>';
  const head=(path,text,rest='')=>'<header>'+icon(path)+'<strong>'+text+'</strong>'+rest+'</header>';
  const btn=(id,text,title=text)=>'<button data-act="'+id+'" title="'+title+'">'+text+'</button>';
  const tabs=(a,k,v)=>a.map((s,i)=>'<button data-'+k+'="'+i+'" aria-pressed="'+(s===v)+'">'+s+'</button>').join('');
  const modes=['Misturador','Curvas','Máscara','LUTs','Câmera','Pele'],scopes=['Forma de onda','RGB','Vetores'];
  const names=['Lift','Gamma','Gain','Offset'],bandNames=['Vermelho','Laranja','Amarelo','Verde','Ciano','Azul','Violeta','Magenta'];
  const colors=['#eee','#ff7068','#54db94','#739afa','#f3c56b'];
  const hue=i=>'hsl('+G.hues[i]+' 84% 61%)';
  const notice=s=>NLE.showToast(s);
const Batch=window.KlipeBatch;
  let dismissed=false;
  let applied=new Set(),picked=new Set(),anchorId,report=new Map(),job,scope5='current',power=80;
  const globalFields={brightness:'Brilho',contrast:'Contraste',saturation:'Saturação',temperature:'Temperatura',hue:'Matiz'};
  function toolbar(){
    dismissed=false;picked.clear();anchorId=null;report.clear();applied.clear();scope5='current';
    root.insertAdjacentHTML('afterbegin','<nav id="kc-bar" aria-label="Ferramentas de cor">'+
      btn('gallery',icon('M3 4h18v16H3z M9 4v16')+' Galeria','Mostrar ou ocultar a galeria')+
      btn('nodes',icon('M2 4h6v5H2z M16 15h6v5h-6z M8 7h4v10h4')+' Nós','Mostrar ou ocultar os nós')+
      btn('focus',icon('M3 9V3h6 M15 3h6v6 M3 15v6h6 M15 21h6v-6'),'Ampliar o monitor')+
      '<i></i>'+btn('global',icon('M12 2a10 10 0 1 0 .01 0 M12 2v20')+' Cor global','Ajustes para o vídeo inteiro')+
      '<i></i><strong>Pele</strong><select aria-label="Alcance da seleção de pele" id="kc-area"></select>'+
      '<label title="Intensidade da correção Natural"><input aria-label="Intensidade do lote" type="range" id="kc-power" min="0" max="100" value="'+power+'"><output>'+power+'%</output></label>'+
      btn('batch','Aplicar','Detectar cada rosto, rastrear e aplicar Natural. Mantém nós de pele existentes.')+
      '<span id="kc-result" role="status"></span>'+btn('review','Revisar','Ir ao próximo plano sinalizado')+'</nav>');
    $('#kc-area').onchange=e=>{scope5=e.target.value;updateBar()};
    $('#kc-power').oninput=e=>{power=+e.target.value;e.target.nextSibling.textContent=power+'%'};
    $('.kc-clips aside').insertAdjacentHTML('beforeend',btn('choose','Marcar','Marcar o clipe atual. Ctrl ou ⌘ alterna. Shift seleciona uma sequência.')+btn('clear-selection','Desmarcar','Limpar seleção (Esc). As correções ficam salvas.'));
    $('#kc-strip').title='Ctrl ou ⌘ para alternar clipes. Shift para marcar um intervalo.';
    $('[data-act=review]').hidden=true;
  }
  function batchTargets(){
    return Batch.targets(scope5,clips(),clip,picked,firstLut);
  }
  function updateBar(){
    if(!root||!player)return;
    const list=clips(),area=$('#kc-area'),button=$('[data-act=batch]');
    if(!job&&applied.size){
      const n=list.filter(c=>applied.has(c.id)&&c.colorNodes?.some(n=>n.skin)).length;
      if(!n){report.clear();applied.clear();$('#kc-result').textContent='Lote desfeito'}
      else $('#kc-result').textContent=n+' aplicados';
    }
    const opts=[['current','Clipe atual'],['camera',clip?.cameraGroup?'Mesma câmera':'Mesma LUT'],['selection','Selecionados'],['all','Vídeo completo']];
    area.replaceChildren(...opts.map(([value,label])=>{
      const n=Batch.targets(value,list,clip,picked,firstLut).length;
      const opt=new Option(label+' · '+n,value);
      opt.disabled=!n&&value!=='selection';return opt;
    }));
    area.value=scope5;
    area.disabled=$('#kc-power').disabled=!!job;
    button.disabled=!job&&!batchTargets().length;
    button.textContent=job?'Cancelar':'Aplicar pele';
    const review=$('[data-act=review]');
    review.hidden=!!job||!report.size;
    review.textContent='Revisar · '+report.size;
    const choose=$('[data-act=choose]');
    choose.textContent=picked.size?'Marcados '+picked.size:'Marcar';
    choose.disabled=!!job;
    $('[data-act=clear-selection]').disabled=!!job||(!clip&&!picked.size&&scope5==='current');
    choose.setAttribute('aria-pressed',String(scope5==='selection'));
    all('#kc-strip button').forEach((b,i)=>{
      const c=list[i];if(!c)return;
      const msg=report.get(c.id);
      b.classList.toggle('kc-mark',picked.has(c.id));
      b.classList.toggle('kc-warn',!!msg);
      b.classList.toggle('kc-tone',!!c.colorNodes?.some(n=>n.skin));
      if(!b.dataset.base)b.dataset.base=b.title;
      b.title=b.dataset.base+(b.classList.contains('kc-tone')?' • Pele aplicada':'')+(msg?' • '+msg:'')+' • Ctrl/⌘ seleciona, Shift marca um intervalo';
    });
  }
  function clearClips(){
    if(!root||job)return;
    picked.clear();anchorId=null;scope5='current';dismissed=true;drag=false;
    tick();updateBar();
    all('#kc-strip .kc-peer').forEach(b=>b.classList.remove('kc-peer'));
  }
  function clearKey(e){
    if(e.key!=='Escape'||!root||job||e.defaultPrevented||e.target.closest?.('input,textarea,select,[contenteditable=true],dialog,.klb'))return;
    e.stopImmediatePropagation();e.preventDefault();clearClips();
  }
  function chooseClip(c,e){
    if(!c)return;
    if(dismissed){dismissed=false;tick()}
    const list=clips();
    if(e.shiftKey){
      const a=Math.max(0,list.findIndex(x=>x.id===(anchorId||clip?.id))),b=list.indexOf(c);
      if(!e.metaKey&&!e.ctrlKey)picked.clear();
      list.slice(Math.min(a,b),Math.max(a,b)+1).forEach(x=>picked.add(x.id));
    }else{
      if(picked.has(c.id))picked.delete(c.id);else picked.add(c.id);
      anchorId=c.id;
    }
    scope5=picked.size?'selection':'current';updateBar();
  }
  function reviewNext(){
    const list=clips(),idx=list.indexOf(clip);
    const c=list.slice(idx+1).concat(list.slice(0,idx+1)).find(x=>report.has(x.id));
    if(!c)return;
    dismissed=false;NLE.preview.pause();mode='Pele';
    NLE.preview.seekTo((c.startSec+c.endSec)/2);
    notice('Clipe '+pad(list.indexOf(c)+1)+' • '+report.get(c.id));
    if(c===clip)extra();
  }
  async function startBatch(){
    if(job){job.abort();return}
    const selected=batchTargets();
    if(!selected.length)return notice('Marque os clipes com Ctrl ou Shift.');
    const source=state().videoSrc;
    const {ready,review,kept}=Batch.plan(selected,source,player.serial.length);
    const status=$('#kc-result');
    if(!ready.length){
      applied.clear();report=review;status.textContent=kept+' preservados';updateBar();
      return notice(kept+' com pele preservados • '+review.size+' para revisar');
    }
    if(player.bypassLuts||player.bypassColor)return notice('Volte à imagem corrigida para analisar a pele.');
    if(player.cfg.keepRanges?.length>1||player.cfg.keepRanges?.[0]?.[0]>0)return notice('Use a detecção individual nesta montagem com cortes de origem.');
    if(!power)return notice('Escolha uma intensidade acima de zero.');
    const strength=power;
    const snapshot=()=>JSON.stringify([state().videoSrc,player.cfg.zooms,player.cfg.keepRanges,state().colorCorrection,ready]);
    const before=snapshot();
    NLE.preview.pause();stopSkin();tracking?.abort();
    const task=job=new AbortController();
    updateBar();
    status.textContent='Analisando 0 / '+ready.length;
    try{
      const items=ready.map(c=>({start:c.startSec,end:c.endSec,previous:c.lutFrom,fade:c.lutFadeSec||0,
        layers:KlipeLutStack.layers(c).filter(n=>KlipeLutStack.strength(n)>0).map(n=>({key:n.key,mix:n.mix??100}))}));
      const response=await fetch('/api/assistant/skin-batch',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({source,items,zooms:player.cfg.zooms||[]}),signal:task.signal});
      const rows=await Batch.read(response,ready.length,n=>{status.textContent='Analisando '+n+' / '+ready.length});
      if(job!==task||task.signal.aborted)return;
      const now=clips();
      if(before!==snapshot()||ready.some(c=>!now.includes(c)))throw Error('A edição mudou. Repita a análise para manter a sincronia.');
      const changes=[];
      rows.forEach((row,i)=>{
        const c=ready[i],{node,issue}=Batch.build(row,G,KlipeTrack,strength);
        if(issue)review.set(c.id,issue);
        if(node)changes.push([c,node]);
      });
      applied=new Set(changes.map(([c])=>c.id));report=review;
      if(changes.length){
        NLE.sm.pushUndo();
        for(const [c,n] of changes)c.colorNodes=[...(c.colorNodes||[]),n];
        mode='Pele';slot=Math.max(0,(clip?.colorNodes||[]).findIndex(n=>n.skin)+1);
        player.inspectMask=false;player.inspectSerial=0;sync();
      }
      status.textContent=changes.length+' aplicados'+(kept?' · '+kept+' mantidos':'');
      notice('Pele em '+changes.length+' clipes • '+kept+' mantidos • '+review.size+' para revisar');
    }catch(err){
      if(task.signal.aborted)status.textContent='Cancelado';
      else{status.textContent='Sem alterações';notice(err.message)}
    }finally{if(job===task){job=null;updateBar()}}
  }
  function showGlobal(host){
    const cc=state().colorCorrection||{};
    host.innerHTML='<div class="kc-skin"><b>Vídeo completo · '+clips().length+' clipes</b> '+btn('zero-all','↺ Zerar','Zerar estes cinco ajustes globais')+
      Object.entries(globalFields).map(([k,label])=>slider(label,'g'+k,cc[k]||0,-100,100)).join('')+
      '<p>Depois das LUTs e dos nós. As rodas à esquerda continuam no nó selecionado.'+
      (cc.filterName?' Filtro ativo em '+(cc.filterIntensity??100)+'%.':'')+'</p></div>';
  }
  function globalChange(values){
    if(!drag)NLE.sm.pushUndo(['colorCorrection']);
    state().colorCorrection={...state().colorCorrection,...values};
    sync(false);
  }

  function open(){
    if(root){position();return}
    root=document.createElement('div');
    root.id='kc';mode=new URLSearchParams(location.search).get('painel')==='luts'?'LUTs':'Misturador';
    root.innerHTML='<section class="kc-gallery">'+head('M3 5h18v14H3z M3 16l5-6 6 7 3-3 4 4 M15 9h1','Galeria',btn('shot','+ Capturar','Salvar o visual do clipe nesta galeria'))+
      '<div class="kc-looks"></div><footer id="kc-lib"></footer></section>'+
      '<section class="kc-screen">'+head('M2 4h20v13H2z M12 17v4 M8 21h8','Monitor','<span id="kc-gpu"></span>'+btn('bypass','Antes / depois','Alternar as LUTs e os nós de cor'))+'</section>'+
      '<section class="kc-nodes">'+head('M2 5h6v5H2z M16 14h6v5h-6z M8 7h4v10h4','Nós',btn('add','+ Série','Criar um nó depois da última correção')+btn('parallel','+ Paralelo','Usar a mesma entrada do nó selecionado'))+'<div id="kc-graph"></div><footer id="kc-tools"></footer></section>'+
      '<section class="kc-clips"><aside><b>Clipes</b><span></span><select id="kc-filter" aria-label="Filtrar clipes por LUT"></select></aside><div id="kc-strip"></div></section>'+
      '<section class="kc-primary">'+head('M12 2a10 10 0 1 0 .01 0 M12 6v12 M6 12h12','Primárias','<span id="kc-sel"></span>'+btn('auto','Auto','Ajustar a exposição pela luminância do quadro')+btn('reset','↺','Zerar a correção do nó selecionado'))+'<div id="kc-wheels"></div></section>'+
      '<section class="kc-mid"><header id="kc-tabs"></header><div id="kc-extra"></div></section>'+
      '<section class="kc-scopes"><header>'+icon('M2 12h4l3-9 5 18 3-9h5')+tabs(scopes,'scope',scope)+'</header><div class="kc-plot"><canvas width="576" height="320"></canvas></div><footer><span>Vídeo • antes dos títulos</span><span id="kc-level"></span></footer></section>';
    document.body.append(root);toolbar();
    const area=document.createElement('select');
    area.setAttribute('aria-label','Região dos instrumentos de cor');
    for(const v of ['Quadro inteiro','Centro','Esquerda','Direita','Topo','Base'])area.add(new Option(v,v));
    area.style.cssText='max-width:55%;font:inherit;color:inherit;background:#22252b;border:1px solid #434549';
    area.id='kc-scope-area';area.onchange=plot;
    $('.kc-scopes footer span').replaceWith(area);
    reference=null;
    const holder=document.createElement('div');
    holder.style.cssText='display:flex;align-items:center;gap:5px;margin:3px 6px;font-size:11px;flex-wrap:wrap';
    holder.innerHTML=btn('reference','Fixar plano','Guardar quadro, luz e cores da região selecionada')+btn('match','Igualar luz','Ajustar gama e ganho no nó atual. Ctrl+Z desfaz.')+btn('balance','Igualar cor','Aproximar os tons neutros da região. Ctrl+Z desfaz.')+btn('compare','Comparar','Ver referência e quadro lado a lado')+'<span id="kc-delta">Sem referência</span>';
    $('.kc-scopes footer').before(holder);
    holder.style.flexShrink='0';
    const col=document.getElementById('preview-column');
    placeholder=document.createComment('monitor');
    col.before(placeholder);$('.kc-screen').append(col);
    position();
    library='klipe.color.v1:'+location.pathname;
    try{stills=JSON.parse(localStorage.getItem(library)||'[]')}catch{stills=[]}
    root.onclick=click;
    window.addEventListener('keydown',clearKey,true);
    root.ondblclick=e=>{
      if(e.target.id!=='kc-curve'||!clip)return;
      const v={...node(),...grade()},pts=v.curves[G.channels[channel]],r=e.target.getBoundingClientRect();
      const i=pts.findIndex(p=>Math.abs(p[0]-(e.clientX-r.left)/r.width)<.035);
      if(i>0&&i<pts.length-1){pts.splice(i,1);save(v,false);curve()}
    };
    root.onkeydown=e=>{
      if(e.target.matches('#kc-bar select,#kc-bar input,#kc-extra input,#kc-wheels input')&&
        ['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','Home','End'].includes(e.key))e.stopPropagation();
    };
    root.oninput=input;
    root.onpointerdown=down;
    root.onpointerup=root.onpointercancel=()=>{
      if(!drag)return;
      drag=false;
      requestAnimationFrame(()=>{if(root&&clip){if(mode==='Máscara')extra();player.desenhar()}});
    };
    window.addEventListener('pointerup',root.onpointerup);
    window.addEventListener('pointercancel',root.onpointerup);
    $('#kc-strip').onwheel=e=>{if(e.deltaY){e.preventDefault();$('#kc-strip').scrollLeft+=e.deltaY}};
    $('#kc-strip').onscroll=()=>{clearTimeout(timer);timer=setTimeout(fillStrip,150)};
    tick();poll=setInterval(tick,150);
  }
  function position(){root.style.top=document.getElementById('kw-classic-bar').getBoundingClientRect().bottom+'px'}
  function close(){
    if(!root)return;
    stopSkin();tracking?.abort();tracking=null;
    job?.abort();job=null;
    clearTimeout(previewTimer);clearInterval(poll);clearTimeout(timer);drag=false;
    lutBrowser?.destroy();lutBrowser=null;
    placeholder.replaceWith($('#preview-column'));
    window.removeEventListener('pointerup',root.onpointerup);
    window.removeEventListener('pointercancel',root.onpointerup);
    window.removeEventListener('keydown',clearKey,true);
    root.remove();root=null;clip=null;version=null;selection=null;
    if(reader){reader.removeAttribute('src');reader.load();reader=null}
    if(player){player.inspectMask=false;player.inspectSerial=0;player.bypassColor=false;player.desenhar();player=null}
  }
  function tick(){
    if(!root)return;
    if(NLE.shortsPanel?._clipMode||NLE._pagina==='cut'){
      window.KlipeWorkspace?.reset();notice('Use a aba Cor na edição principal.');return;
    }
    const p=NLE.preview?.p;
    if(!p?.gl||!state()?.tracks)return;
    const list=clips(),t=p.t||0;
    const idx=list.findIndex(c=>c.startSec<=t+.00001&&t<c.endSec);
    const v=state().videoSrc+'|'+list.map(c=>c.id+':'+c.startSec+':'+c.endSec+':'+(KlipeLutStack.layers(c)[0]?.key||'')).join(',');
    if(player!==p||v!==version){
      if(player!==p){lutBrowser?.destroy();lutBrowser=null;selection=null}
      player=p;version=v;
      const ext=p.gl.getExtension('WEBGL_debug_renderer_info');
      const info=ext?p.gl.getParameter(ext.UNMASKED_RENDERER_WEBGL):'WebGL';
      const status=$('#kc-gpu');
      status.textContent=/swiftshader|llvmpipe/i.test(info)?'WebGL • software':(info.match(/RTX \d+\w*/i)?.[0]||'WebGL');
      status.title=info;
      strip(list);
      all("#kc-strip button").forEach((b,i)=>b.setAttribute("aria-pressed",String(i===idx&&!dismissed)));
    }
    const next=dismissed?null:list[idx]||null;
    if(next!==clip||(!clip&&!root.classList.contains("kc-empty"))){
      lutBrowser?.hide();stopSkin();tracking?.abort();clip=next;slot=0;selection=null;
      if(mode==='Pele'&&clip?.colorNodes?.some(n=>n.skin))slot=clip.colorNodes.findIndex(n=>n.skin)+1;
      player.inspectMask=false;player.inspectSerial=0;
      root.classList.toggle('kc-empty',!clip);
      all('.kc-primary,.kc-mid,.kc-nodes,.kc-gallery').forEach(el=>el.inert=!clip);
      all('#kc-strip button').forEach((b,i)=>b.setAttribute('aria-pressed',String(!!clip&&i===idx)));
      const item=clip&&all('#kc-strip button')[idx];
      if(item?.hidden){const f=$('#kc-filter');f.value='*';f.onchange()}
      item?.scrollIntoView({block:'nearest',inline:'nearest'});
      $('.kc-clips aside span').textContent=(clip?pad(idx+1):'—')+' / '+pad(list.length);
      if(!clip)updateBar();
      lastSample=0;p.desenhar();
    }
    if(!clip){$('#kc-graph').textContent='Selecione um clipe de vídeo.';return}
    const sig=JSON.stringify([clip.advancedGrade,clip.colorNodes,clip.lutLayers,clip.cameraLut,clip.cameraGroup,clip.cameraGrade,state().colorCorrection]);
    if(selection!==sig&&!drag){selection=sig;slot=Math.min(slot,clip.colorNodes?.length||0);draw()}
    if(!lastSample&&!p.inspectSerial&&!p.inspectMask&&p.video?.readyState>=2)p.desenhar();
    if(mode==='Máscara'&&!drag&&node()?.keys?.length)updateMaskPosition();
  }
  function strip(list){
    if(reader){reader.removeAttribute('src');reader.load()}
    const source=player.video?.currentSrc||player.video?.src;
    const filter=$('#kc-filter'),prev=filter.value;
    const key=c=>KlipeLutStack.layers(c)[0]?.key||'';
    const labels=new Map();
    list.forEach(c=>labels.set(key(c),(labels.get(key(c))||0)+1));
    filter.replaceChildren(new Option('Todos','*'));
    for(const [id,n] of labels){
      const label=String(state().cameraLuts?.[id]||id||'Sem LUT').split(' · ').at(-1);
      filter.add(new Option(label+' ('+n+')',id));
    }
    filter.hidden=labels.size<2;
    if(prev&&labels.has(prev))filter.value=prev;
    const row=$('#kc-strip');
    row.innerHTML=list.map((c,i)=>'<button data-clip="'+i+'"><canvas width="176" height="99"></canvas><i>'+pad(i+1)+'</i><span>'+stamp(c.startSec)+'</span></button>').join('');
    filter.onchange=()=>{
      [...row.children].forEach((b,i)=>{
        b.hidden=filter.value!=='*'&&key(list[i])!==filter.value;
        b.title=(state().cameraLuts?.[key(list[i])]||key(list[i])||'Sem LUT')+' • '+list[i].startSec.toFixed(2)+' s';
      });
      row.scrollLeft=0;
      fillStrip();
    };
    if(reader)reader=null;
    filter.onchange();
    if(!source){version=null;return}
    const v=reader=document.createElement('video');
    v.muted=true;v.preload='metadata';
    v.onloadedmetadata=fillStrip;v.src=source;
    v.onseeked=()=>{
      if(v!==reader||!root||!v.item)return;
      const w=Math.min(v.videoWidth,v.videoHeight*16/9),h=w*9/16;
      v.item.getContext('2d').drawImage(v,(v.videoWidth-w)/2,(v.videoHeight-h)*.37,w,h,0,0,176,99);
      v.item.dataset.done='1';v.item=null;fillStrip();
    };
  }
  function fillStrip(){
    if(!reader||reader.readyState<1||reader.item||!root)return;
    const row=$('#kc-strip'),r=row.getBoundingClientRect();
    const b=all('#kc-strip button').find(el=>{
      const rect=el.getBoundingClientRect();
      return !el.hidden&&!el.firstChild.dataset.done&&rect.right>=r.left-100&&rect.left<=r.right+100;
    });
    if(!b)return;
    const c=clips()[+b.dataset.clip];if(!c)return;
    reader.item=b.firstChild;
    reader.currentTime=Math.min(reader.duration-.01,c.startSec+Math.min(.5,(c.endSec-c.startSec)/2));
  }
  function draw(){
    if(!clip)return;
    gallery();graph();wheels();extra();updateBar();
    const group=clip.cameraGroup,current=clips();
    all('#kc-strip button').forEach((b,i)=>b.classList.toggle('kc-peer',!!group&&group===current[i]?.cameraGroup));
    $('#kc-sel').textContent='Nó '+pad(slot+1);
    $('[data-act=bypass]').setAttribute('aria-pressed',String(!!player.bypassColor));
  }
  const looks=[
    ['Neutro',{}],
    ['Âmbar',{wheels:{gain:[10,-9,4],lift:[-4,1,-3]}}],
    ['Frio',{wheels:{gamma:[-8,8,1],gain:[0,4,3]}}],
    ['Prata',{hsl:G.hues.map(()=>[0,-100,0]),curves:{master:[[.25,.21],[.75,.79]]}}]
  ];
  function still(look){
    if(!canvas.width||!lastSample)return '';
    const c=document.createElement('canvas');c.width=canvas.width;c.height=canvas.height;
    const a=c.getContext('2d');a.drawImage(canvas,0,0);
    if(look){
      const cube=G.cube(G.clean(look)),im=a.getImageData(0,0,c.width,c.height),d=im.data;
      for(let i=0;i<d.length;i+=4){
        const j=4*(Math.round(d[i]*32/255)+33*Math.round(d[i+1]*32/255)+1089*Math.round(d[i+2]*32/255));
        d[i]=cube[j];d[i+1]=cube[j+1];d[i+2]=cube[j+2];
      }
      a.putImageData(im,0,0);
    }
    return c.toDataURL('image/jpeg',.82);
  }
  function gallery(){
    const host=$('.kc-looks');host.replaceChildren();
    [...looks.map(([name,v],i)=>({name,img:still(i?v:null)})),...stills].forEach((s,i)=>{
      const tile=document.createElement('div'),b=document.createElement('button'),img=new Image();
      b.dataset.look=i;if(s.img)img.src=s.img;
      b.append(img,document.createTextNode(s.name));
      b.title=i<4?'Aplicar ao nó selecionado':'Aplicar esta correção e LUTs ao clipe';
      tile.append(b);
      if(i>=4){const x=document.createElement('button');x.dataset.drop=i-4;x.textContent='×';x.title='Excluir captura';tile.append(x)}
      host.append(tile);
    });
    $('#kc-lib').textContent='4 visuais  ·  '+stills.length+' / 8 capturas locais';
  }
  function persist(){
    try{localStorage.setItem(library,JSON.stringify(stills))}catch{notice('Galeria cheia. A captura ficará nesta sessão.')}
    gallery();
  }
  function graph(){
    const count=1+(clip.colorNodes?.length||0),box=$('#kc-graph');
    const nodes=[clip.advancedGrade||{},...(clip.colorNodes||[])];
    const stages=[];
    nodes.forEach((n,i)=>{
      if(!i||!n.parallel)stages.push([]);
      stages.at(-1).push(i);
    });
    const h=Math.max(182,Math.max(...stages.map(s=>s.length))*83+16),paths=[],pts=[];
    let x=6;
    function line(a,b,c,d){
      paths.push('<path d="M'+a+' '+b+' L'+c+' '+d+'"/>');
    }
    for(const group of stages){
      const multi=group.length>1,cx=x+(multi?78:61),right=cx+(multi?78:61);
      group.forEach((i,r)=>{
        const y=h/2+83*(r-(group.length-1)/2);
        pts[i]=[cx,y];
        line(x,h/2,cx-43,y);line(cx+43,y,right,h/2);
      });
      x=right;
      if(multi){
        paths.push('<path fill="#29433f" stroke="#77d5b2" d="M'+x+' '+(h/2-9)+'l9 9 -9 9 -9 -9z"/><text x="'+x+'" y="'+(h/2+4)+'" fill="#affae4" stroke="none" text-anchor="middle">+</text>');
        line(x+9,h/2,x+24,h/2);x+=24;
      }
    }
    const width=x+6;
    box.innerHTML='<div style="width:'+width+'px;height:'+h+'px"><svg width="'+width+'" height="'+h+'"><g fill="none" stroke="#899699" stroke-width="1.5">'+paths.join('')+'</g><circle cx="6" cy="'+h/2+'" r="4" fill="#79d7a0"/><circle cx="'+x+'" cy="'+h/2+'" r="4" fill="#79d7a0"/></svg></div>';
    const img=still();
    nodes.forEach((n,i)=>{
      const b=document.createElement('button');
      b.dataset.node=i;b.style.left=pts[i][0]+'px';b.style.top=pts[i][1]+'px';
      b.setAttribute('aria-pressed',String(i===slot));b.classList.toggle('disabled',n.enabled===false);
      b.innerHTML='<img alt=""><span>'+pad(i+1)+'</span><small></small>';
      if(img)b.firstChild.src=img;
      b.lastChild.textContent=n.name||(i===0?'Primária':n.mask?.shape?'Máscara':'Correção');
      box.firstChild.append(b);
    });
    const max=player.serial?.length||0;
    $('[data-act=parallel]').disabled=$('[data-act=add]').disabled=count>max;
    if(count>max+1)notice('Esta GPU não exibe todos os nós. Confira o render.');
    $('#kc-tools').innerHTML=btn('toggle',node().enabled===false?'Ativar nó':'Desativar nó')+
      (slot?btn('group',node().parallel?'Separar':'Unir','Alternar entre série e paralelo')+btn('prev','←','Mover à esquerda')+btn('next','→','Mover à direita')+btn('remove','Remover'):(clip.cameraGroup?'<span>LUTs → Câmera → Primária</span>':'<span>LUTs → Primária</span>'));
    if(slot){
      $('[data-act=prev]').disabled=slot===1;$('[data-act=next]').disabled=slot===count-1;
      $('[data-node="'+slot+'"]').scrollIntoView({inline:'nearest',block:'nearest'});
    }
  }
  function slider(label,k,v,lo=-100,hi=100,step=1){
    return '<label><span>'+label+'</span><input type="range" aria-label="'+label+'" data-field="'+k+'" min="'+lo+'" max="'+hi+'" step="'+step+'" value="'+v+'"><output>'+Math.round(v*10)/10+'</output></label>';
  }
  function wheels(){
    const v=grade();
    $('#kc-wheels').innerHTML=G.zones.map((z,i)=>{
      const [x,y,l]=v.wheels[z];
      return '<div><b>'+names[i]+'<button data-zero="'+i+'" title="Zerar '+names[i]+'">↺</button></b>'+
        '<div class="kc-disc" data-wheel="'+i+'" title="Arraste para ajustar a dominante"><i style="left:'+(50+x*.45)+'%;top:'+(50+y*.45)+'%"></i></div>'+
        '<div class="kc-xy">X '+x+'　Y '+y+'</div>'+slider('Luz '+names[i],'w'+i,l)+'</div>';
    }).join('');
  }
  const firstLut=c=>KlipeLutStack.layers(c)[0]?.key;
  function candidates(){
    const key=firstLut(clip);
    // A LUT é apenas uma sugestão inicial, nunca o vínculo permanente.
    return key?clips().filter(c=>!c.cameraGroup&&!c.cameraGrade&&firstLut(c)===key):[];
  }
  function cameraSuggestions(){
    const groups=new Map(),names=new Set();
    for(const c of clips()){
      if(c.cameraGroup&&c.cameraGrade?.name)names.add(c.cameraGrade.name);
      const key=firstLut(c);
      if(!key||c.cameraGroup||c.cameraGrade)continue;
      if(!groups.has(key))groups.set(key,[]);
      groups.get(key).push(c);
    }
    return Array.from(groups,([key,members])=>{
      const label=String(state().cameraLuts?.[key]||key).split(' · ').at(-1);
      let name=label,n=2;while(names.has(name))name=label+' '+n++;
      names.add(name);
      return {members,name};
    });
  }
  function cameraPanel(host){
    const list=clips(),group=clip.cameraGroup;
    const label=String(clip.cameraGrade?.name||state().cameraLuts?.[firstLut(clip)]||firstLut(clip)||'').split(' · ').at(-1);
    if(!player.uGroupOn){host.textContent='A prévia por câmera requer pelo menos 10 texturas WebGL.';return}
    host.innerHTML='<div class="kc-cam"></div>';
    const box=host.firstChild;
    if(!group){
      const n=candidates().length;
      box.innerHTML='<b>Compartilhar cor</b><input maxlength="45" aria-label="Nome da câmera" id="kc-cam-name">'+
        '<p id="kc-suggest"></p><div class="kc-shapes">'+(n>1?btn('cam-lut','Vincular '+n+' planos'):'')+
        btn('cam-new','Só este plano')+'</div>';
      $('#kc-cam-name').value=(label||'Câmera '+(new Set(list.map(c=>c.cameraGroup).filter(Boolean)).size+1)).slice(0,45);
      $('#kc-suggest').textContent=n>1?'Mesma LUT em '+n+' planos livres. Confira se pertencem à mesma câmera.':'Crie um grupo e vincule outros planos depois.';
      const suggestions=cameraSuggestions();
      if(suggestions.length>1&&suggestions.some(g=>g.members.includes(clip))){
        const info=document.createElement('p');
        info.textContent=suggestions.map(g=>g.name+' ('+g.members.length+')').join(' · ');
        box.append(info);
        box.insertAdjacentHTML('beforeend',btn('cam-batch','Criar '+suggestions.length+' grupos por LUT','Vincular os planos livres listados acima, mantendo a cor atual'));
      }
      const choices=new Map(list.filter(c=>c.cameraGroup).map(c=>[c.cameraGroup,c]));
      if(choices.size){
        const select=document.createElement('select');select.id='kc-cam-join';select.ariaLabel='Câmera existente';
        for(const [id,c] of choices)select.add(new Option(c.cameraGrade?.name||'Câmera',id));
        box.append(select);box.insertAdjacentHTML('beforeend',btn('cam-join','Entrar no grupo'));
      }
      if(clip.cameraGrade)box.insertAdjacentHTML('beforeend','<p>A base independente será substituída ao entrar em outro grupo.</p>'+btn('cam-clear','Remover base independente'));
      return;
    }
    const raw=clip.cameraGrade||{},v=G.clean(raw),members=list.filter(c=>c.cameraGroup===group);
    box.innerHTML='<div class="kc-shapes"><b></b>'+btn('cam-toggle',v.enabled?'Desativar':'Ativar')+btn('cam-reset','↺','Zerar a base compartilhada')+'</div>'+
      slider('Exposição','c0',v.wheels.offset[2])+slider('Contraste','c1',v.wheels.gain[2])+
      slider('Calor','c2',v.wheels.offset[0])+slider('Matiz','c3',v.wheels.offset[1])+
      slider('Saturação','c4',v.hsl[0][1])+
      '<p>Os controles acima afetam o grupo. As rodas à esquerda continuam individuais.</p>'+
      '<div class="kc-shapes">'+btn('cam-leave','Separar e manter cor')+btn('cam-out','Sair sem a base')+'</div>';
    box.firstChild.firstChild.textContent=(raw.name||'Câmera')+' · '+members.length+' '+(members.length===1?'plano':'planos');
  }
  function editCamera(action,key,x){
    if(action==='cam-batch'){
      const groups=cameraSuggestions();
      if(!groups.length)return;
      NLE.sm.pushUndo();
      for(const {members,name} of groups){
        const id=crypto.randomUUID();
        for(const c of members){c.cameraGroup=id;c.cameraGrade={name}}
      }
      sync();return notice(groups.length+' grupos criados. Ajustes individuais preservados.');
    }
    const allClips=clips(),group=clip.cameraGroup,old=clip.cameraGrade||{};
    let targets=group?allClips.filter(c=>c.cameraGroup===group):[clip],id=group,next;
    if(action==='cam-lut'||action==='cam-new'){
      const name=$('#kc-cam-name').value.trim();
      if(!name)return notice('Dê um nome à câmera.');
      if(allClips.some(c=>c.cameraGroup&&c.cameraGrade?.name===name))return notice('Esse grupo já existe. Use Entrar no grupo ou escolha outro nome.');
      targets=action==='cam-lut'?candidates():[clip];
      if(!targets.length)return;
      id=crypto.randomUUID();next={...old,name};
    }else if(action==='cam-join'){
      id=$('#kc-cam-join').value;
      const peer=allClips.find(c=>c.cameraGroup===id);
      if(!peer)return;
      next=peer.cameraGrade;
    }else if(['cam-out','cam-leave','cam-clear'].includes(action)){
      targets=[clip];id=null;next=action==='cam-leave'?old:null;
    }else if(group){
      if(action==='cam-toggle')next={...old,enabled:old.enabled===false};
      else if(action==='cam-reset')next={name:old.name};
      else if(action==='cam-input'){
        const {wheels,hsl}=G.clean(old);
        if(key==='0')wheels.offset[2]=x;
        if(key==='1'){wheels.gain[2]=x;wheels.lift[2]=-x/2}
        if(key==='2')wheels.offset[0]=x;
        if(key==='3')wheels.offset[1]=x;
        if(key==='4')for(const band of hsl)band[1]=x;
        next={...old,wheels,hsl,enabled:true};
      }else return;
    }else return;
    if(!drag)NLE.sm.pushUndo();
    for(const c of targets){
      if(id)c.cameraGroup=id;else delete c.cameraGroup;
      if(next)c.cameraGrade=next;else delete c.cameraGrade;
    }
    if(action==='cam-input')$('[data-act=cam-toggle]').textContent='Desativar';
    sync(action!=='cam-input');
  }
  let detecting=null,pickFrame=null;
  function stopSkin(){
    detecting?.abort();detecting=null;pickFrame=null;
  }
  function skinPanel(host){
    const v=grade(),s=v.skin;
    host.innerHTML='<div class="kc-skin"></div>';
    const box=host.firstChild;
    if(!s){
      box.innerHTML='<b>Seleção inteligente de pele</b><p>Pause num rosto nítido. O Klipe usa o MediaPipe local para medir o tom da pele e limitar a correção ao rosto.</p>'+
        '<div class="kc-shapes">'+btn('face',detecting?'Cancelar':'Detectar rosto')+btn('pick','Amostra manual')+'</div>'+
        '<p>Cria um nó separado neste plano. Confira a seleção e use Rastrear se a pessoa se mover.</p><div id="kc-pick"></div>';
      const existing=clip.colorNodes?.findIndex(n=>n.skin)??-1;
      if(existing>=0)box.insertAdjacentHTML('afterbegin','<button data-node="'+(existing+1)+'">Editar pele existente</button>');
      if(pickFrame)showPicker();
      return;
    }
    box.innerHTML='<div class="kc-shapes">'+btn('inspect',player.inspectSerial||player.inspectMask?'Ocultar área':'Ver área')+
      btn('natural','Natural','Suavizar a dominante vermelha e abrir os meios-tons')+
      btn('skin-neutral','Zerar','Zerar os controles de pele sem perder a seleção')+
      btn('track',tracking?'Cancelar':'Rastrear','Atualizar posição, escala e rotação neste plano')+'</div>'+
      slider('Faixa do tom','srange',s.range,25,200)+slider('Intensidade','sstrength',s.strength,0,100)+
      slider('Luz','slight',s.light,-40,40)+slider('Vermelho','sred',s.red,-40,40)+
      slider('Saturação','ssaturation',s.saturation,-50,50)+
      '<p>O verde mostra a seleção. Ajuste o contorno na aba Máscara.</p>';
    if(![1,2].includes(v.mask.shape))box.querySelector('[data-act=track]').disabled=true;
  }
  function skinNode(face){
    const skin=G.skinFromSamples(face.samples);
    if(!skin)return notice('Pouca cor na amostra. Escolha uma região de pele bem iluminada.');
    if((clip.colorNodes||[]).length>=player.serial.length)return notice('Sem espaço para um novo nó. Remova um nó livre.');
    const v=G.clean({skin,mask:{shape:1,x:face.x,y:face.y,w:face.w,h:face.h,angle:face.angle,protect:face.protect,soft:25}});
    NLE.sm.pushUndo();
    clip.colorNodes=[...(clip.colorNodes||[]),{...v,skin,name:'Pele'}];
    slot=clip.colorNodes.length;player.inspectMask=false;player.inspectSerial=slot;
    pickFrame=null;sync();
    notice('Área em verde. Use Natural ou ajuste os controles de pele.');
  }
  function showPicker(){
    const pick=$('#kc-pick'),source=pickFrame;
    if(!pick||!source)return;
    const {frame,faces}=source;
    pick.innerHTML='<p>'+(faces?'Escolha o rosto pelo número.':'Clique na bochecha ou na testa. Ajuste o contorno em Máscara.')+'</p>';
    const c=document.createElement('canvas');c.width=frame.width;c.height=frame.height;
    const g=c.getContext('2d');g.drawImage(frame,0,0);pick.append(c);
    const choose=f=>{
      if(clip!==source.clip||Math.abs(source.t-player.t)>.05){
        pickFrame=null;extra();return notice('O quadro mudou. Selecione outra amostra.');
      }
      skinNode(f);
    };
    if(faces){
      faces.forEach((face,i)=>{
        const x=face.x*c.width/100,y=face.y*c.height/100;
        g.fillStyle='#66ffce';g.fillRect(x-16,y-16,32,32);g.fillStyle='#122121';g.font='bold 24px sans-serif';
        g.fillText(String(i+1),x-7,y+9);
        const b=document.createElement('button');b.textContent='Rosto '+(i+1);
        b.onclick=()=>choose(face);pick.append(b);
      });
    }else c.onclick=e=>{
      const r=c.getBoundingClientRect(),x=(e.clientX-r.left)/r.width,y=(e.clientY-r.top)/r.height;
      const rgba=g.getImageData(clamp(Math.round(x*c.width)-4,0,c.width-9),clamp(Math.round(y*c.height)-4,0,c.height-9),9,9).data;
      const samples=[];for(let i=0;i<rgba.length;i+=4)samples.push([rgba[i],rgba[i+1],rgba[i+2]]);
      choose({x:x*100,y:y*100,w:Math.min(75,43*c.height/c.width),h:56,angle:0,samples});
    };
    pick.scrollIntoView({block:'nearest'});
  }
  async function beginSkin(manual){
    if(detecting){stopSkin();extra();if(!manual)return}
    if((clip.colorNodes||[]).length>=player.serial.length)return notice('A seleção de pele precisa de um nó livre.');
    if(player.bypassColor||player.bypassLuts)return notice('Volte à imagem corrigida para selecionar a pele.');
    if(!player.video||player.video.seeking)return notice('Aguarde o vídeo parar no quadro.');
    NLE.preview.pause();player.inspectSerial=0;player.inspectMask=false;
    const t=player.t,target=clip,task=new AbortController();
    try{
      const frame=player.skinFrame();
      pickFrame=null;
      if(manual){pickFrame={frame,t,clip};return extra()}
      detecting=task;extra();
      const width=frame.width,height=frame.height,rgba=frame.getContext('2d').getImageData(0,0,width,height).data;
      const bytes=new Uint8Array(width*height*3);
      for(let i=0,j=0;i<rgba.length;i+=4){bytes[j++]=rgba[i];bytes[j++]=rgba[i+1];bytes[j++]=rgba[i+2]}
      let binary='';
      for(let i=0;i<bytes.length;i+=16384)binary+=String.fromCharCode(...bytes.subarray(i,i+16384));
      const res=await fetch('/api/assistant/skin',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({width,height,rgb:btoa(binary)}),signal:task.signal});
      const result=await res.json();
      if(detecting!==task||clip!==target||mode!=='Pele')return;
      if(Math.abs(t-player.t)>.05)return notice('O quadro mudou. Tente novamente.');
      if(!res.ok)throw Error(result.error||'Falha ao analisar a pele.');
      const faces=result.faces;
      if(!faces.length)throw Error('Nenhum rosto nítido. Escolha uma amostra manual.');
      if(faces.length===1)skinNode(faces[0]);
      else pickFrame={frame,t,clip,faces};
    }catch(err){if(!task.signal.aborted)notice(err.message)}
    finally{if(detecting===task){detecting=null;if(root&&clip&&mode==='Pele')extra()}}
  }

  function extra(){
    if(mode!=="LUTs")lutBrowser?.hide();
    $('#kc-tabs').innerHTML=tabs(modes,'mode',mode);
    const host=$('#kc-extra'),v=grade(),m=v.mask;
    $('[data-act=global]').setAttribute('aria-pressed',String(mode==='Global'));
    if(mode==='Global')return showGlobal(host);
    if(mode==='Pele'){
      skinPanel(host);
      if(report.has(clip.id)){
        const row=document.createElement('div');row.className='kc-check';
        row.innerHTML=btn('checked','Conferido','Retirar da fila de revisão');
        row.prepend(document.createTextNode(report.get(clip.id)));
        host.prepend(row);
      }
      return;
    }
    if(mode==='Câmera')return cameraPanel(host);
    if(mode==='Misturador'){
      host.innerHTML='<div class="kc-bands">'+G.hues.map((h,i)=>'<button data-band="'+i+'" title="'+bandNames[i]+'" aria-pressed="'+(i===selectedBand)+'" style="background:'+hue(i)+'"></button>').join('')+'</div>'+
        '<div class="kc-hue" style="--kc-tone:'+hue(selectedBand)+'">'+bandNames[selectedBand]+'</div>'+
        ['Matiz','Saturação','Luz'].map((s,i)=>slider(s,'h'+i,v.hsl[selectedBand][i],i?-100:-180,i?100:180)).join('');
      const q=v.rangeHsl;
      host.insertAdjacentHTML('beforeend','<div class="kc-shapes" style="margin-top:8px">'+
        (q?btn('inspect',player.inspectMask||player.inspectSerial?'Ver imagem':'Ver máscara')+
           btn('qflip',q.invert?'Normal':'Inverter')+btn('qoff','Remover faixa','Voltar a ajustar o nó inteiro'):
           btn('qon','Limitar por cor','Restringir os ajustes deste nó à faixa HSL selecionada'))+'</div>'+
        (q?slider('Tom °','qhue',q.hue,0,360)+slider('Alcance °','qwidth',q.width,1,180)+
         slider('Centro sat.','qsat',q.sat,0,100)+slider('Faixa sat.','qsatWidth',q.satWidth,1,100)+
         slider('Centro luz','qlight',q.light,0,100)+slider('Faixa luz','qlightWidth',q.lightWidth,1,100)+
         slider('Suavidade','qsoft',q.soft,1,40)+'<p>Branco recebe o ajuste do nó. Preto fica protegido.</p>':''));

    }else if(mode==='Curvas'){
      host.innerHTML='<div class="kc-channels">'+tabs(['Geral','R','G','B','Luma'],'channel',['Geral','R','G','B','Luma'][channel])+btn('flat','↺','Zerar a curva')+'</div><canvas id="kc-curve" width="512" height="252" title="Arraste para ajustar. Duplo clique remove o ponto."></canvas>';
      curve();
    }else if(mode==='Máscara'){
      host.innerHTML='<div class="kc-shapes">'+tabs(['Tudo','Elipse','Retângulo','Gradiente'],'shape',['Tudo','Elipse','Retângulo','Gradiente'][m.shape])+'</div>'+
        (m.shape?[['X','x'],['Y','y'],['Largura','w'],['Altura','h'],['Rotação °','angle'],['Escala %','scale'],['Suavidade','soft']].filter(([,k])=>m.shape!==3||['y','soft'].includes(k)).map(([s,k])=>
          k==='angle'?slider(s,'mangle',m.angle,-180,180,.1):k==='scale'?slider(s,'mscale',m.scale,10,500,.1):slider(s,'m'+k,m[k],k==='h'||k==='w'?1:0,k==='h'||k==='w'?200:100,.1)).join('')+
          '<div class="kc-shapes">'+btn('invert',m.invert?'Normal':'Inverter')+btn('inspect',(player.inspectMask||player.inspectSerial)?'Ocultar':'Ver área')+
          btn('key','◆ Quadro')+btn('clearKeys','Limpar ('+(node().keys?.length||0)+')')+'</div>'+
          '<div id="kc-keys"></div>':'<p>Escolha uma forma para limitar a correção a uma área da imagem.</p>');
      if(m.shape){
        if(m.shape!==3)host.firstChild.insertAdjacentHTML('beforeend',btn('track',tracking?'Cancelar':'Rastrear','Seguir a região a partir deste quadro nos dois sentidos do clipe'));

        (node().keys||[]).forEach((k,i)=>{
          const b=document.createElement('button');b.dataset.jump=i;b.textContent='◆ '+k.t.toFixed(2)+'s';$('#kc-keys').append(b);
        });
        updateMaskPosition();
      }
    }else{
      lutBrowser??=KlipeLutBrowser.mount({root,player,getClip:()=>clip,clips,sync,notice});
      lutBrowser.show(clip);
    }
  }
  function curve(){
    const c=$('#kc-curve'),g=c.getContext('2d'),pts=grade().curves[G.channels[channel]],f=G.sample(pts);
    g.clearRect(0,0,c.width,c.height);g.lineWidth=1;
    g.strokeStyle='#393b41';
    for(let i=0;i<=8;i++){g.beginPath();g.moveTo(i*64,0);g.lineTo(i*64,252);g.moveTo(0,i*31.5);g.lineTo(512,i*31.5);g.stroke()}
    g.strokeStyle=g.fillStyle=colors[channel];g.lineWidth=3;g.beginPath();
    for(let i=0;i<=512;i++)g.lineTo(i,(1-f(i/512))*252);
    g.stroke();
    pts.forEach(([x,y])=>{g.beginPath();g.arc(x*512,(1-y)*252,6,0,Math.PI*2);g.fill()});
  }
  async function runTrack(){
    if(tracking){tracking.abort();return}
    const job=tracking=new AbortController(),target=clip,index=slot,initial=node();
    const raw=JSON.stringify(initial),anchor=player.t;
    NLE.preview.pause();
    const m=G.position(grade().mask,initial.keys,keyTime());
    const status=s=>{const b=root?.querySelector('[data-act=track]');if(b)b.textContent=s};
    status('Cancelar 0%');
    try{
      const result=await KlipeTrack.track(player,target,m,anchor,job.signal,n=>status('Cancelar '+n+'%'));
      if(job.signal.aborted||target!==clip||slot!==index||raw!==JSON.stringify(node()))return;
      save({...initial,...grade(),keys:result.keys});
      notice(result.partial?'Rastreio parcial. Confira o ponto onde o alvo saiu de vista.':result.frames+' amostras • '+result.keys.length+' quadros de posição, rotação e escala');
    }catch(e){if(!job.signal.aborted)notice(e.message)}
    finally{if(tracking===job){tracking=null;status('Rastrear')}}
  }
  function keyTime(){return Math.max(0,Math.round((player.t-clip.startSec)*1000)/1000)}
  function updateMaskPosition(){
    const m=G.position(grade().mask,node().keys,keyTime());
    for(const axis of ['x','y','angle','scale']){
      const el=$('[data-field=m'+axis+']');
      if(el){el.value=m[axis];el.nextSibling.textContent=Number(el.value).toFixed(1)}
    }
  }
  function keyAt(v){
    const t=keyTime(),keys=(v.keys||[]).filter(k=>Math.abs(k.t-t)>.02);
    if(keys.length>=24){
      // Trocar a amostra vizinha preserva o restante do rastreamento.
      const near=keys.reduce((a,b)=>Math.abs(b.t-t)<Math.abs(a.t-t)?b:a);
      keys.splice(keys.indexOf(near),1);
    }
    v.keys=[...keys,{t,x:v.mask.x,y:v.mask.y,angle:v.mask.angle,scale:v.mask.scale}].sort((a,b)=>a.t-b.t);
  }
  function save(v,refresh=true){
    if(!drag)NLE.sm.pushUndo();
    if(slot){
      const list=clip.colorNodes.slice();
      list[slot-1]=v;clip.colorNodes=list;
    }else clip.advancedGrade=v;
    sync(refresh);
  }
  function sync(refresh=true){
    selection=JSON.stringify([clip.advancedGrade,clip.colorNodes,clip.lutLayers,clip.cameraLut,clip.cameraGroup,clip.cameraGrade,state().colorCorrection]);
    if(player.bypassColor){
      player.bypassColor=false;
      const b=$('[data-act=bypass]');b.textContent='Antes / depois';b.setAttribute('aria-pressed','false');
    }
    NLE.syncPlayerFromState();
    if(refresh)draw();
  }
  function setSlot(i){
    stopSkin();tracking?.abort();slot=i;player.inspectMask=false;player.inspectSerial=0;
    player.desenhar();draw();
  }
  function click(e){
    if(e.target.id==='kc-strip')return clearClips();
    const b=e.target.closest('button');
    if(!b||b.closest('#preview-column'))return;
    const d=b.dataset,a=d.act;
    if(a==='gallery'&&mode==='LUTs'&&clip){mode='Misturador';return extra()}
    if(a==='gallery'||a==='nodes'||a==='focus'){
      const on=root.classList.toggle(a==='focus'?'kc-focus':'kc-hide-'+a);
      b.setAttribute('aria-pressed',String(on));
      requestAnimationFrame(()=>{if(root){window.dispatchEvent(new Event('resize'));player?.desenhar();if(clip)draw()}});
      return;
    }
    if(a==='batch'){
      if(!job&&tracking){tracking.abort();return notice('Aguarde o rastreamento individual terminar.')}
      return startBatch();
    }
    if(a==='review')return reviewNext();
    if(a==='checked'&&clip){report.delete(clip.id);updateBar();return extra()}
    if(a==='clear-selection')return clearClips();
    if(a==='choose'){
      if(dismissed){dismissed=false;tick()}
      if(clip)chooseClip(clip,e);
      return;
    }
    if(d.clip!=null){
      if(e.ctrlKey||e.metaKey||e.shiftKey)return chooseClip(clips()[+d.clip],e);
      const c=clips()[+d.clip];
      if(c===clip)return clearClips();
      dismissed=false;
      NLE.preview.seekTo(c.startSec+Math.min((c.endSec-c.startSec)/2,.5/(state().fps||30)));return;
    }
    if(d.scope!=null){scope=scopes[+d.scope];all('[data-scope]').forEach(el=>el.setAttribute('aria-pressed',String(el===b)));plot();return}
    if(!clip)return;
    if(detecting&&a!=='face'&&a!=='pick')stopSkin();
    if(tracking&&a!=='track')tracking.abort();
    if(a==='global'){
      mode=mode==='Global'?'Misturador':'Global';
      player.inspectMask=false;player.inspectSerial=0;player.desenhar();return extra();
    }
    if(a==='zero-all'){globalChange(Object.fromEntries(Object.keys(globalFields).map(k=>[k,0])));return extra()}
    if(a?.startsWith('cam-'))return editCamera(a);
    if(a==='face'||a==='pick')return beginSkin(a==='pick');
    if(d.node!=null){
      if(mode==='Global')mode='Misturador';
      if(clip.colorNodes?.[+d.node-1]?.skin)mode='Pele';
      return setSlot(+d.node);
    }
    if(d.mode!=null){
      stopSkin();mode=modes[+d.mode];
      if(mode==='Pele'&&!node().skin){
        const i=(clip.colorNodes||[]).findIndex(n=>n.skin);
        if(i>=0)return setSlot(i+1);
      }
      if(mode!=='Máscara'&&mode!=='Pele'){player.inspectMask=false;player.inspectSerial=0;player.desenhar()}
      return extra();
    }
    if(d.channel!=null){channel=+d.channel;return extra()}
    if(d.band!=null){selectedBand=+d.band;return extra()}
    if(d.jump!=null)return NLE.preview.seekTo(clip.startSec+node().keys[+d.jump].t);
    if(d.drop!=null){stills.splice(+d.drop,1);return persist()}
    const v={...node(),...grade()};
    if(d.zero!=null){v.wheels[G.zones[+d.zero]]=[0,0,0];return save(v)}
    if(d.shape!=null){v.mask.shape=+d.shape;return save(v)}
    if(d.look!=null){
      const i=+d.look;
      if(i<4)return save({...v,...G.clean(looks[i][1]),mask:v.mask});
      const fields=structuredClone(stills[i-4].fields);
      NLE.sm.pushUndo();
      for(const k of ['advancedGrade','colorNodes','cameraLut','lutMix','lutLayers'])delete clip[k];
      delete fields.cameraGroup;delete fields.cameraGrade;Object.assign(clip,fields);setSlot(0);return sync();
    }
    if(a==='shot'){
      if(!lastSample||player.bypassColor||player.inspectMask||player.inspectSerial)return notice('Exiba o quadro corrigido antes de capturar.');
      if(stills.length>=8)return notice('Exclua uma captura para liberar espaço.');
      const fields=structuredClone(KlipeVideoTransform.colorFields(clip));
      for(const k of ['cameraGrade','cameraGroup','blackFadeSec','lutFrom','lutFadeSec'])delete fields[k];
      stills.push({name:'Quadro '+stamp(player.t),img:still(),fields});return persist();
    }
    if(a==='bypass'){
      if(player.inspectMask||player.inspectSerial){player.inspectMask=false;player.inspectSerial=0;extra()}
      player.bypassColor=!player.bypassColor;player.desenhar();
      b.setAttribute('aria-pressed',String(player.bypassColor));
      b.textContent=player.bypassColor?'Antes • voltar':'Antes / depois';return;
    }
    if(a==='track')return runTrack();
    if(v.skin&&(a==='natural'||a==='skin-neutral')){
      v.skin={...v.skin,...(a==='natural'?{light:10,red:-10,saturation:-7,strength:100}:
        {light:0,red:0,saturation:0,strength:100,range:100})};
      v.enabled=true;player.inspectMask=false;player.inspectSerial=0;
      return save(v);
    }
    if(a==='group'){v.parallel=!v.parallel;return save(v)}
    if(['add','parallel','remove','prev','next'].includes(a)){
      const list=(clip.colorNodes||[]).slice();
      NLE.sm.pushUndo();
      if(a==='add'){list.push(G.clean());slot=list.length}
      else if(a==='parallel'){list.splice(slot,0,{...G.clean(),parallel:true});slot++}
      else if(a==='remove'){
        const [removed]=list.splice(slot-1,1);
        if(!removed.parallel&&list[slot-1]?.parallel)list[slot-1]={...list[slot-1],parallel:false};
        slot--;
      }
      else{
        const i=slot-1,j=i+(a==='prev'?-1:1);
        // A geometria das conexões fica na posição. Movemos só a correção.
        [list[i],list[j]]=[{...list[j],parallel:!!list[i].parallel},{...list[i],parallel:!!list[j].parallel}];slot=j+1;
      }
      clip.colorNodes=list;setSlot(slot);return sync();
    }
    if(a==='reset'&&v.skin)return save({...G.clean(),name:'Pele',skin:{...v.skin,light:0,red:0,saturation:0},mask:v.mask,keys:v.keys,parallel:!!v.parallel});
    if(a==='reset')return save({...G.clean(),parallel:!!v.parallel});
    if(a==='toggle'){v.enabled=!v.enabled;return save(v)}
    if(a==='flat'){v.curves[G.channels[channel]]=[[0,0],[1,1]];return save(v)}
    if(a==='qon'){
      v.rangeHsl=G.clean({rangeHsl:{hue:G.hues[selectedBand]}}).rangeHsl;
      return save(v);
    }
    if(a==='qoff'){
      player.inspectMask=false;player.inspectSerial=0;delete v.rangeHsl;
      return save(v);
    }
    if(a==='qflip'&&v.rangeHsl){v.rangeHsl.invert=!v.rangeHsl.invert;return save(v)}
    if(a==='inspect'){
      if(player.bypassColor)return notice('Volte à imagem corrigida para ver a máscara.');
      if(slot)player.inspectSerial=player.inspectSerial?0:slot;
      else player.inspectMask=!player.inspectMask;
      player.desenhar();return extra();
    }
    if(a==='invert'){v.mask.invert=!v.mask.invert;return save(v)}
    if(a==='key'){v.mask=G.position(v.mask,v.keys,keyTime());keyAt(v);return save(v)}
    if(a==='clearKeys'){v.mask=G.position(v.mask,v.keys,keyTime());v.keys=[];return save(v)}
    if(['reference','match','balance','compare'].includes(a)){
      if(!lastSample||player.video?.seeking||player.tocando||player.bypassColor||player.inspectMask||player.inspectSerial)return notice('Pause em um quadro corrigido no monitor normal.');
      const cur=measureRegion();
      if(a==='reference'){
        reference={...cur,t:player.t,frame:compareFrame()};
        plot();return;
      }
      if(!reference||cur.region!==reference.region)return notice('Fixe um plano na mesma região dos instrumentos.');
      if(a==='compare'||(a==='balance'&&(!cur.chroma||!reference.chroma))){
        const target=clip,idx=slot,time=player.t,original=selection;
        const dialog=document.createElement('dialog');
        dialog.style.cssText='margin:auto;background:#191c20;color:#eee;border:1px solid #50545a;border-radius:7px;padding:14px;max-width:94vw';
        const pair=document.createElement('div');pair.style.cssText='display:flex;gap:10px';
        const samples=[],info=document.createElement('p'),apply=document.createElement('button');
        info.setAttribute('role','status');
        info.textContent=(a==='balance'?'Poucos tons neutros. ':'')+'Clique na mesma superfície nos dois planos para aproximar a cor.';
        apply.textContent='Igualar amostras';apply.disabled=true;
        for(const [i,[label,src,t]] of [['Referência',reference.frame,reference.t],['Atual',compareFrame(),time]].entries()){
          const card=document.createElement('div'),img=new Image(),box=document.createElement('div'),dot=document.createElement('span');
          box.style.cssText='position:relative;width:fit-content;margin:7px auto';
          dot.style.cssText='position:absolute;pointer-events:none;transform:translate(-50%,-50%);width:13px;height:13px;border:2px solid white;box-shadow:0 0 0 1px #111;border-radius:50%';
          dot.hidden=true;
          img.alt=label;img.src=src;img.draggable=false;
          img.style.cssText='width:auto;height:auto;max-width:40vw;max-height:59vh;display:block;cursor:crosshair';
          img.onclick=e=>{
            const r=img.getBoundingClientRect(),x=(e.clientX-r.left)/r.width,y=(e.clientY-r.top)/r.height;
            const part=document.createElement('canvas');part.width=part.height=11;
            const g=part.getContext('2d');
            g.drawImage(img,clamp(Math.floor(x*img.naturalWidth)-5,0,img.naturalWidth-11),clamp(Math.floor(y*img.naturalHeight)-5,0,img.naturalHeight-11),11,11,0,0,11,11);
            samples[i]=KlipeReviewTools.patchColor(g.getImageData(0,0,11,11).data);
            dot.hidden=!samples[i];dot.style.left=x*100+'%';dot.style.top=y*100+'%';
            apply.disabled=!samples[0]||!samples[1];
            info.textContent=!samples[i]?'Área muito escura ou clara. Escolha outro ponto.':apply.disabled?'Escolha o mesmo detalhe no outro plano.':'Amostras prontas. Ctrl+Z desfaz o ajuste.';
          };
          box.append(img,dot);card.append(label+' · '+KlipeEdit.code(t,state().fps),box);pair.append(card);
        }
        apply.onclick=()=>{
          if(clip!==target||slot!==idx||player.t!==time||selection!==original||player.tocando){info.textContent='O plano mudou. Abra a comparação novamente.';return}
          if(v.skin||v.mask?.shape||v.parallel||v.disabled){info.textContent='Escolha uma primária ativa sem máscara.';return}
          const delta=KlipeReviewTools.balance(samples[0],samples[1],v.wheels.offset);
          if(!delta)return;
          if(delta.every((x,i)=>x===v.wheels.offset[i])){info.textContent='As cores já estão próximas.';return}
          dialog.close();v.wheels.offset=delta;save(v);
        };
        const close=document.createElement('button');close.textContent='Voltar à cor';close.onclick=()=>dialog.close();
        close.style.marginLeft='10px';
        dialog.onclick=e=>e.stopPropagation();
        dialog.append(pair,info,apply,close);root.append(dialog);dialog.onclose=()=>dialog.remove();dialog.showModal();return;
      }
      if(v.skin||v.mask?.shape||v.parallel||v.disabled)return notice('Escolha uma primária ativa sem máscara.');
      if(a==='balance'){
        const offset=KlipeReviewTools.balance(reference.chroma,cur.chroma,v.wheels.offset);
        if(!offset)return notice('Escolha uma região com mais tons neutros em ambos os planos.');
        if(offset.every((x,i)=>x===v.wheels.offset[i]))return notice('Os tons neutros já estão próximos.');
        v.wheels.offset=offset;return save(v);
      }
      if(cur.white-cur.med<6||reference.white-reference.med<6)return notice('Escolha uma área com mais variação de luz.');
      const delta=reference.med-cur.med;
      const gamma=clamp(Math.round(delta*.35),-18,18);
      const gain=clamp(Math.round((reference.white-cur.white-.3*delta)*.4),-12,12);
      if(!gamma&&!gain)return notice('Os planos já têm luminância próxima.');
      for(const [z,diff] of [['gamma',gamma],['gain',gain]])v.wheels[z][2]=clamp(v.wheels[z][2]+diff,-100,100);
      return save(v);
    }
    if(a==='auto'&&lastSample){
      const data=ctx.getImageData(0,0,canvas.width,canvas.height).data,values=[];
      for(let i=0;i<data.length;i+=4)values.push(data[i]*.2126+data[i+1]*.7152+data[i+2]*.0722);
      values.sort((x,y)=>x-y);
      const add=(k,x)=>v.wheels[k][2]=clamp(Math.round(v.wheels[k][2]+x),-100,100);
      add('gamma',clamp((103-values[Math.floor(values.length*.5)])*.35,-18,18));
      add('gain',clamp((229-values[Math.floor(values.length*.98)])*.4,-12,12));return save(v);
    }
  }
  function input(e){
    const el=e.target,k=el.dataset.field;
    if(!clip||!k)return;
    tracking?.abort();el.nextSibling.textContent=el.value;
    const v={...node(),...grade()},i=k.slice(1),x=+el.value;
    if(k[0]==='g'&&Object.hasOwn(globalFields,i))return globalChange({[i]:x});
    if(k[0]==='q'&&v.rangeHsl){v.rangeHsl[i]=x;return save(v,false)}
    if(k[0]==='s'&&v.skin){v.skin={...v.skin,[i]:x};return save(v,false)}
    if(k[0]==='c')return editCamera('cam-input',i,x);
    if(k[0]==='w')v.wheels[G.zones[i]][2]=x;
    if(k[0]==='h')v.hsl[selectedBand][i]=x;
    if(k[0]==='m'){
      if(v.keys?.length&&['x','y','angle','scale'].includes(i)){
        v.mask=G.position(v.mask,v.keys,keyTime());v.mask[i]=x;keyAt(v);
      }else v.mask[i]=x;
    }
    save(v,false);
  }
  function down(e){
    const el=e.target.closest('[data-wheel],#kc-curve,[data-field]');
    if(!el||!clip||e.button!==0)return;
    if(detecting){stopSkin();extra()}
    tracking?.abort();NLE.sm.pushUndo(el.dataset.field?.startsWith('g')?['colorCorrection']:undefined);drag=true;
    if(el.dataset.field)return;
    el.setPointerCapture(e.pointerId);e.preventDefault();
    const r=el.getBoundingClientRect(),orig=clip;
    let choice=-1;
    const move=ev=>{
      if(!drag||clip!==orig)return;
      const v={...node(),...grade()};
      let x=clamp((ev.clientX-r.left)/r.width),y=clamp((ev.clientY-r.top)/r.height);
      if(el.dataset.wheel!=null){
        x=(x-.5)/.45;y=(y-.5)/.45;
        const q=100/Math.max(1,Math.hypot(x,y)),w=v.wheels[G.zones[el.dataset.wheel]];
        w[0]=Math.round(x*q);w[1]=Math.round(y*q);
        el.firstChild.style.left=(50+w[0]*.45)+'%';el.firstChild.style.top=(50+w[1]*.45)+'%';
        el.nextSibling.textContent='X '+w[0]+'　Y '+w[1];save(v,false);
      }else{
        const pts=v.curves[G.channels[channel]];
        if(choice===-1){
          choice=pts.findIndex(p=>Math.abs(p[0]-x)<.035);
          if(choice===-1){
            if(pts.length>=18)return;
            choice=pts.findIndex(p=>p[0]>x);pts.splice(choice,0,[x,1-y]);
          }
        }
        pts[choice]=[choice===0?0:choice===pts.length-1?1:clamp(x,pts[choice-1][0]+.001,pts[choice+1][0]-.001),1-y];
        save(v,false);curve();
      }
    };
    el.onpointermove=move;
    el.onlostpointercapture=()=>{el.onpointermove=null;drag=false};
    move(e);
  }
  // Leitura reduzida, limitada a 8 Hz durante o play. Nunca lê o framebuffer em 4K na CPU.
  let reference=null,capture=null;
  function compareFrame(){
    const frame=document.createElement('canvas');
    capture=frame;
    try{player.desenhar()}finally{capture=null}
    return frame.dataset.ready?frame.toDataURL('image/jpeg',.96):still();
  }
  function measureRegion(){
    const region=$('#kc-scope-area').selectedIndex,sw=canvas.width,sh=canvas.height;
    const rw=region&&region<=3?Math.max(1,Math.floor(sw/2)):sw;
    const rh=region===1||region>3?Math.max(1,Math.floor(sh/2)):sh;
    const sx=region===1?Math.floor(sw/4):region===3?sw-rw:0;
    const sy=region===1?Math.floor(sh/4):region===5?sh-rh:0;
    const data=ctx.getImageData(sx,sy,rw,rh).data, hist=new Uint32Array(256);
    for(let i=0;i<data.length;i+=4)hist[Math.round(.2126*data[i]+.7152*data[i+1]+.0722*data[i+2])]++;
    const pick=q=>{let n=0;for(let j=0;j<256;j++)if((n+=hist[j])>=q*rw*rh)return j;return 255};
    return {med:pick(.5),white:pick(.95),region,chroma:KlipeReviewTools.chroma(data)};
  }
  function sample(p){
    if(p.inspectSerial||p.inspectMask)return;
    if(!root||p!==player||!p.canvas.width||!p.canvas.height||!p.video||p.video.readyState<2||p.video.seeking)return;
    const now=performance.now();
    if(lastSample&&p.tocando&&now-lastSample<125)return;
    const fresh=!lastSample;
    lastSample=now;
    const h=Math.max(1,Math.min(256,Math.round(192*p.canvas.height/p.canvas.width))),w=Math.max(1,Math.round(h*p.canvas.width/p.canvas.height));
    if(canvas.width!==w||canvas.height!==h){canvas.width=w;canvas.height=h}
    ctx.drawImage(p.canvas,0,0,w,h);
    if(capture){
      const ratio=Math.min(1,1280/Math.max(p.canvas.width,p.canvas.height));
      capture.width=Math.max(1,Math.round(p.canvas.width*ratio));
      capture.height=Math.max(1,Math.round(p.canvas.height*ratio));
      capture.getContext('2d').drawImage(p.canvas,0,0,capture.width,capture.height);
      capture.dataset.ready='1';
    }
    plot();
    if(fresh||(!p.tocando&&!drag)){
      clearTimeout(previewTimer);
      previewTimer=setTimeout(()=>{
        if(!root||drag||!clip)return;
        gallery();
        const img=still();
        all('[data-node] img').forEach(el=>{el.src=img});
      },200);
    }
  }
  function plot(){
    if(!lastSample)return;
    const c=$('.kc-plot canvas'),g=c.getContext('2d'),w=c.width,h=c.height;
    const region=$('#kc-scope-area').selectedIndex;
    const sw=canvas.width,sh=canvas.height;
    const rw=region&&region<=3?Math.max(1,Math.floor(sw/2)):sw;
    const rh=region===1||region>3?Math.max(1,Math.floor(sh/2)):sh;
    const sx=region===1?Math.floor(sw/4):region===3?sw-rw:0;
    const sy=region===1?Math.floor(sh/4):region===5?sh-rh:0;
    const a=ctx.getImageData(sx,sy,rw,rh).data;
    const vector=scope==='Vetores',rgb=scope==='RGB';
    g.clearRect(0,0,w,h);
    g.strokeStyle='#36393d';g.fillStyle='#9da3af';g.font='17px monospace';g.lineWidth=1.2;
    const radius=Math.min(w,h)*.46;
    if(vector){
      for(let i=1;i<=4;i++){g.beginPath();g.arc(w/2,h/2,radius*i/4,0,2*Math.PI);g.stroke()}
      ['R','Y','G','C','B','M'].forEach((s,i)=>{
        const x=w/2+Math.cos((i*60+103)*Math.PI/180)*radius*.9,y=h/2-Math.sin((i*60+103)*Math.PI/180)*radius*.9;
        g.fillStyle='hsl('+i*60+' 80% 64%)';g.fillText(s,x-5,y+4);g.beginPath();g.moveTo(w/2,h/2);g.lineTo(x,y);g.stroke();
      });
    }else{
      for(let i=0;i<=4;i++){
        g.beginPath();g.moveTo(42,12+i*74);g.lineTo(w,12+i*74);g.stroke();
        g.fillText(100-25*i,2,18+i*74);
      }
    }
    g.globalCompositeOperation='lighter';
    let low=255,high=0;
    for(let j=0;j<(rgb?3:1);j++){
      g.fillStyle=rgb?['#ff555536','#45ec8836','#638bff36'][j]:'#96e7db52';
      for(let i=0;i<a.length;i+=4){
        const y=a[i]*.2126+a[i+1]*.7152+a[i+2]*.0722;
        low=Math.min(low,y);high=Math.max(high,y);
        const x=(i/4%rw)/rw;
        if(vector)g.fillRect(w/2+(a[i+2]-y)*radius/236,h/2-(a[i]-y)*radius/201,2,2);
        else g.fillRect(42+(w-43)*(rgb?(x+j)/3:x),308-(rgb?a[i+j]:y)*296/255,rgb?1:2,2);
      }
    }
    g.globalCompositeOperation='source-over';
    if(reference){
      const delta=reference.region===region?(measureRegion().med-reference.med)/2.55:null;
      $('#kc-delta').textContent=delta==null?'Outra região':'Ref. '+reference.t.toFixed(1)+' s · ΔY '+(delta>0?'+':'')+delta.toFixed(1)+' pp';
    }
    $('#kc-level').textContent='Y  '+Math.round(low/2.55)+' – '+Math.round(high/2.55)+' %';
  }
  return {open,close,sample,get busy(){return !!(drag||job||tracking)},refreshLive(){if(root){version=null;clip=null}}};
})();
