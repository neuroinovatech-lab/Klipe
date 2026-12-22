// Mesa da sequência principal. O solo é de escuta e nunca entra no projeto.
(() => {
  'use strict';
  const {normalize}=KlipeMix,names=[...KlipeMix.names];
  const labels=['Voz','Efeitos','Música','Master'], codes=['A1','A2','A3','B1'];
  const paint=['#59cdac','#75b4fa','#bf98f5','#ebbb67'];
  const $=id=>document.getElementById(id), state=()=>NLE.sm.getState();
  const mix=()=>normalize(state().audioMix);
  const solo=new Set(), routed=new WeakMap();
  const db=v=>v<=-60?'−∞':(v>0?'+':'')+v.toFixed(1).replace('.',',');
  const stamp=t=>KlipeEdit.code(t,state().fps);
  let ctx,node,loading,lastMix='',visible=false,picked=0,root,levels,view=16,offset=0,monitor;
  let lastTime=0,raf,dirty=true,probes=[],tracks=[],wave,stage,gesture,dragging=false;
  const player=()=>NLE.preview?.p;
  function release(el){
    const r=routed.get(el);r?.source.disconnect();r?.gain.disconnect();routed.delete(el);
  }
  function needsGain(p){return ['sfx','musicTracks','videoClips'].some(k=>p.cfg[k]?.some(c=>c.sfxGainDb||c.audioKeys?.length))}
  function sync(p){
    if(!p||p!==player())return;
    const conf={mix:p.cfg.audioMix,solo:[...solo]},key=JSON.stringify(conf);
    if(!node&&p.tocando&&needsGain(p))start(p);
    if(key===lastMix)return;
    lastMix=key;
    if(node)node.port.postMessage(conf);
    else if(conf.mix&&p.tocando)start(p);
  }
  function route(p,el,bus,clip){
    if(!node||!el||p!==player())return false;
    let r=routed.get(el);
    if(bus==='voice')clip=p.cfg.videoClips?.find(c=>p.t>=c.startSec&&p.t<c.endSec);
    const factor=KlipeMix.factor(clip,p.t-(clip?.startSec||0));
    const input=KlipeMix.slot(p.cfg.audioMix,clip,names.indexOf(bus));
    if(!r){
      const source=ctx.createMediaElementSource(el),gain=ctx.createGain();
      gain.gain.value=factor;
      source.connect(gain);gain.connect(node,0,input);
      r={source,gain,factor,input};routed.set(el,r);
    }
    if(input!==r.input){r.gain.disconnect();r.gain.connect(node,0,input);r.input=input}
    if(r.factor!==factor){
      r.gain.gain.setTargetAtTime(factor,ctx.currentTime,.004);r.factor=factor;
    }
    return true;
  }
  function start(p){
    if(!window.AudioContext||!window.AudioWorkletNode||!window.isSecureContext){
      if(visible)NLE.showToast('Use o Klipe local ou HTTPS para ouvir a mesa.',true);
      return;
    }
    if(!p||p!==player()||(!visible&&!p.cfg.audioMix&&!needsGain(p)&&!node&&!p.endurance))return;
    if(!ctx)ctx=new AudioContext({sampleRate:48000,latencyHint:'interactive'});
    if(ctx.state==='suspended')ctx.resume().catch(()=>{});
    if(node||loading)return loading;
    loading=ctx.audioWorklet.addModule('/klipe-mix.js?v=36').then(()=>{
      node=new AudioWorkletNode(ctx,'klipe-mix',{numberOfInputs:3+3*KlipeMix.maxGroups,numberOfOutputs:1,
        channelCount:2,channelCountMode:'explicit',outputChannelCount:[2],
        processorOptions:{mix:p.cfg.audioMix,solo:[...solo]}});
      monitor=ctx.createGain();monitor.gain.value=p.endurance?0:1;
      node.connect(monitor);monitor.connect(ctx.destination);
      node.port.onmessage=e=>{if(visible){levels=e.data;lastTime=performance.now()}if(p.endurance)p.endurance.mix++};
      route(p,p.video,'voice');
      lastMix='';sync(p);
    }).catch(e=>{
      loading=null;
      NLE.showToast('Mesa indisponível na prévia. Verifique o áudio antes de exportar. '+e.message,true);
    });
    return loading;
  }
  function update(next){
    const s=state();
    s.audioMix=JSON.stringify(next)===JSON.stringify(normalize())?null:next;
    if(player()){player().cfg.audioMix=s.audioMix;sync(player())}
    NLE.showStatus('Mixagem alterada · Ctrl+S para salvar');
    refresh();
  }
  const channelFor=(m,i)=>i<4?m[names[i]]:m.groups?.[i-4];
  function setValue(key,field,value){
    const next=mix();
    if(key)channelFor(next,names.indexOf(key))[field]=value;else next[field]=value;
    update(next);
  }
  function select(i){
    picked=i;
    if(i===3)root.querySelector('[data-control="pan"]').closest('label').hidden=true;
    refresh();
  }
  function refresh(){
    if(!root)return;
    const m=mix();showBuses(m);
    $('ka-drop').disabled=picked<4;
    const ch=channelFor(m,picked);
    root.querySelectorAll('[data-bus]').forEach((el,i)=>{
      const key=names[i],c=channelFor(m,i);
      el.classList.toggle('chosen',i===picked);
      el.querySelector('button').setAttribute('aria-pressed',String(i===picked));
      el.querySelector('[data-mute]').setAttribute('aria-pressed',String(c.mute));
      el.querySelector('[data-solo]')?.setAttribute('aria-pressed',String(solo.has(key)));
      el.querySelector('input').value=c.gain;
      el.querySelector('output').textContent=db(c.gain);
      el.querySelector('.ka-tag').textContent=[c.low||c.mid||c.high?'EQ':'',c.comp?'COMP':'',c.pan?'BAL':'',i===3&&m.limit?'LIM':'',i===2&&m.duck?'DUCK':''].filter(Boolean).join('  ')||'—';
    });
    $('ka-channel').textContent=labels[picked];
    $('ka-channel').style.color=paint[picked];
    for(const input of root.querySelectorAll('[data-control]')){
      const k=input.dataset.control,v=k.startsWith('duck')?m[k]:ch[k];
      input.value=v;
      input.closest('label').hidden=k==='pan'&&picked===3;
      input.previousElementSibling.textContent=k==='duckThreshold'?Math.round(v)+' dBFS':
        k==='duckAttack'||k==='duckRelease'?v+' ms':k==='pan'?(v===0?'Centro':Math.abs(v)+(v<0?' E':' D')):k==='comp'?v+'%':k==='duck'?(v?'−'+v+' dB':'Desligada'):db(v)+' dB';
    }
    $('ka-duck-curve').hidden=!m.duck;
    if(m.duck){
      const cv=$('ka-duck-curve'),ctx=cv.getContext('2d');
      ctx.clearRect(0,0,480,104);
      ctx.fillStyle='#303e40';ctx.fillRect(52,0,136,104);
      ctx.fillStyle='#b9e4dc';ctx.font='18px Segoe UI';ctx.fillText('Fala',93,21);
      ctx.fillText('Retorno',302,96);
      ctx.strokeStyle='#77d7b9';ctx.lineWidth=3;ctx.beginPath();
      const depth=1-10**(-m.duck/20);
      for(let x=0;x<480;x++){
        const u=(x-52)*8;
        const gain=1-depth*(1-Math.exp(-Math.max(0,Math.min(u,1088))/m.duckAttack))*Math.exp(-Math.max(0,u-1088)/m.duckRelease);
        ctx.lineTo(x,12-20*Math.log10(gain)*3.4);
      }
      ctx.stroke();
    }
    $('ka-limit').checked=m.limit;
    $('ka-reset').title='Restaurar '+labels[picked];
    $('ka-undo-solo').disabled=!solo.size;
    dirty=true;
  }
  function slider(k,name,min,max,step=1){
    return '<label>'+name+'<output></output><input type="range" aria-label="'+name+'" data-control="'+k+'" min="'+min+'" max="'+max+'" step="'+step+'"></label>';
  }
  function channel(k,i){
    return '<section data-bus="'+k+'" style="--ch:'+paint[i]+'">'+
    '<button class="ka-name" title="Ajustar '+labels[i]+'"><b>'+codes[i]+'</b>'+labels[i]+'</button>'+
    '<div class="ka-tag"></div><div class="ka-ms">'+
    '<button data-mute title="Silenciar '+labels[i]+'" aria-label="Silenciar '+labels[i]+'">M</button>'+
    (i===3?'':'<button data-solo title="Ouvir apenas '+labels[i]+' na prévia" aria-label="Solo '+labels[i]+'">S</button>')+
    '</div><div class="ka-rail"><input type="range" min="-60" max="12" step="0.5" aria-label="Ganho de '+labels[i]+' em dB">'+
    '<div class="ka-scale">'+[12,6,0,-6,-12,-24,-36,-48,-60].map(n=>'<span style="top:'+((12-n)/72*100)+'%">'+(n===-60?'−∞':n)+'</span>').join('')+'</div>'+
    '<div class="ka-stereo"><i></i><i></i></div></div>'+
    '<div class="ka-value"><output></output> dB</div><small>−∞</small></section>';
  }
  // The blue lane can contain clips from several tracks. Keep selection independent
  // of the video selection, and resolve by ID after every undo / live update.
  const selectedFX=new Set();
  let gainDrag=null,fxOptions='';
  const trimDB=c=>bound(Number(c?.sfxGainDb)||0,-60,12);

  const selectedClips=()=>allAudio().filter(c=>selectedFX.has(c.id));
  const lockedFX=c=>c.locked||NLE.sm.findClip(c.id)?.track?.locked;
  function pickFX(c,add=false,individual=false){
    gainDrag=null;activeKey=null;
    const items=c.sfxGroup&&!individual?allAudio().filter(o=>o.sfxGroup===c.sfxGroup):[c];
    const unselect=add&&items.every(o=>selectedFX.has(o.id));
    if(!add)selectedFX.clear();
    for(const o of items)unselect?selectedFX.delete(o.id):selectedFX.add(o.id);
    select(Math.max(0,laneOf(c)));syncFX();
  }
  function clearFX(){
    selectedFX.clear();gainDrag=null;syncFX();dirty=true;
  }
  function syncFX(){
    const items=allAudio(),cs=items.filter(c=>selectedFX.has(c.id));
    if(cs.length!==selectedFX.size){
      selectedFX.clear();for(const c of cs)selectedFX.add(c.id);
    }
    const first=cs[0],n=cs.length;
    const key=groupKey+JSON.stringify(items.map(c=>[c.id,c.startSec,c.src,c.sfxGroup]));
    if(fxOptions!==key){
      fxOptions=key;
      const groups=new Map();
      const opts=items.map(c=>{
        if(c.sfxGroup&&!groups.has(c.sfxGroup))groups.set(c.sfxGroup,groups.size+1);
        const prefix='A'+(laneOf(c)+1)+' · '+(c.sfxGroup?'G'+(names.indexOf(c.sfxGroup)>=4?names.indexOf(c.sfxGroup)-3:groups.get(c.sfxGroup))+' · ':'');
        return new Option(prefix+stamp(c.startSec)+' · '+audioLabel(c),c.id);
      });
      $('ka-fx-pick').replaceChildren(new Option('Selecionar clipes…',''),...opts);
    }
    $('ka-fx-pick').disabled=!items.length;
    const linked=n&&first.sfxGroup&&cs.every(c=>c.sfxGroup===first.sfxGroup)&&
      n===items.filter(c=>c.sfxGroup===first.sfxGroup).length;
    const blocked=cs.some(lockedFX);
    const summary=cs.map(c=>audioLabel(c)+' · '+stamp(c.startSec)).join('\n');
    $('ka-fx-count').title=summary;
    $('ka-fx-count').textContent=!n?'Ctrl ou Shift soma clipes':blocked?'Seleção bloqueada':
      n===1?audioLabel(first):linked?'Subgrupo · '+n+' clipes':n+' selecionados';
    $('ka-send').disabled=!n||blocked||names.length<5;
    pointUI();
    $('ka-fx-group').disabled=n<1||blocked||!!linked||names.length>=4+KlipeMix.maxGroups;
    $('ka-fx-ungroup').disabled=blocked||!cs.some(c=>c.sfxGroup);
    $('ka-fx-clear').disabled=!n;
    const input=$('ka-fx-level'),v=trimDB(first);
    if(!gainDrag)input.value=v;
    for(const id of ['ka-fx-level','ka-fx-less','ka-fx-more','ka-fx-reset'])$(id).disabled=!n||blocked;
    const lo=Math.min(...cs.map(trimDB)),hi=Math.max(...cs.map(trimDB));
    $('ka-fx-val').textContent=!n?'—':(lo===hi?db(lo):db(lo)+' a '+db(hi))+' dB';
    input.setAttribute('aria-valuetext',$('ka-fx-val').textContent);
  }
  function changeFX(action,drag=false){
    const cs=selectedClips();
    if(!cs.length||cs.some(lockedFX)||NLE.liveSync?.applyingRemote||NLE.liveSync?.saving)return;
    if(!drag||!gainDrag)NLE.sm.pushUndo();
    action(cs);
    dirty=true;
    NLE.syncPlayerFromState();
    NLE.renderer.renderAll();
    syncFX();NLE.showStatus('Áudio alterado · Ctrl+Z desfaz · Ctrl+S salva');
  }
  function adjustFX(cs,delta,start){
    for(const c of cs){
      const v=bound(Math.round(10*((start?.get(c.id)??trimDB(c))+delta))/10,-60,12);
      if(v)c.sfxGainDb=v;else delete c.sfxGainDb;
    }
  }
  function buildFX(){
    const bar=document.createElement('div');
    bar.id='ka-fx-strip';
    bar.innerHTML='<strong>Clipes</strong><select id="ka-fx-pick" aria-label="Selecionar clipes de áudio" title="Adicione ou retire voz, efeito ou música da seleção"></select>'+
      '<span id="ka-fx-count" role="status"></span><button id="ka-fx-group" title="Criar subgrupo com os clipes selecionados">Agrupar</button><select id="ka-send" aria-label="Enviar para subgrupo"></select>'+
      '<button id="ka-fx-ungroup" title="Remover vínculo e preservar o ganho">Desagrupar</button>'+
      '<label for="ka-fx-level">Ganho</label><button id="ka-fx-less" aria-label="Reduzir seleção em 1 dB">−</button>'+
      '<input id="ka-fx-level" type="range" aria-label="Ganho dos clipes selecionados" min="-60" max="12" step="0.5" title="Variação em dB a partir do primeiro efeito. Preserva a diferença de volumes.">'+
      '<button id="ka-fx-more" aria-label="Aumentar seleção em 1 dB">+</button><output id="ka-fx-val"></output>'+
      '<button id="ka-fx-reset" title="Restaurar ganho original dos sons selecionados">Zerar ganho</button><button id="ka-fx-clear" aria-label="Limpar seleção de áudio" title="Limpar seleção (Esc)">×</button>';
    $('ka-zone').before(bar);
    wave.title='Clique para selecionar · Ctrl, ⌘ ou Shift soma clipes · Clique na faixa do subgrupo para selecionar juntos · Esc limpa';
    $('ka-fx-pick').onchange=e=>{
      const c=allAudio().find(o=>o.id===e.target.value);e.target.value='';
      if(!c)return;
      pickFX(c,true,true);NLE.preview.pause();NLE.preview.seekTo(c.startSec);
      if(c.startSec<offset||c.startSec>offset+view)scroll(c.startSec-view*.35);
      $('ka-event').textContent=title(c)+' · '+stamp(c.startSec);
    };
    $('ka-fx-group').onclick=()=>groupAction(true,true);
    $('ka-fx-ungroup').onclick=()=>changeFX(cs=>{for(const c of cs)delete c.sfxGroup});
    $('ka-fx-clear').onclick=clearFX;
    $('ka-fx-less').onclick=()=>changeFX(cs=>adjustFX(cs,-1));
    $('ka-fx-more').onclick=()=>changeFX(cs=>adjustFX(cs,1));
    $('ka-fx-reset').onclick=()=>changeFX(cs=>{for(const c of cs)delete c.sfxGainDb});
    const slider=$('ka-fx-level');
    slider.oninput=()=>changeFX(cs=>{
      gainDrag??=new Map(cs.map(c=>[c.id,trimDB(c)]));
      adjustFX(cs,+slider.value-gainDrag.get(cs[0].id),gainDrag);
    },true);
    slider.onchange=slider.onblur=slider.onpointercancel=()=>{gainDrag=null;syncFX()};
    bar.onkeydown=e=>{if(!e.ctrlKey&&!e.metaKey&&e.key!=='Escape')e.stopPropagation()};
    window.addEventListener('keydown',e=>{
      if(visible&&e.key==='Escape'&&!document.querySelector('dialog[open]')&&selectedFX.size){
        e.stopPropagation();clearFX();
      }
    },true);
  }

  const allAudio=()=>['video','sfx','music'].flatMap(list);
  const laneOf=c=>['video','sfx','music'].indexOf(NLE.sm.findClip(c.id)?.track?.type);
  const audioLabel=c=>laneOf(c)===0?'Voz '+String(list('video').indexOf(c)+1).padStart(2,'0'):title(c);
  let points=[],pointMove=null,activeKey=null,groupKey='',focusClip='';
  function showBuses(m){
    const groups=m.groups||[],key=JSON.stringify(groups.map(g=>g.id));
    if(groupKey===key)return;
    groupKey=key;
    names.length=paint.length=labels.length=codes.length=4;
    groups.forEach((g,i)=>{
      names.push(g.id);labels.push('Grupo '+(i+1));codes.push('A'+(i+4));paint.push(['#ffc779','#76dbdb','#f190bd'][i%3]);
    });
    for(const k of solo)if(!names.includes(k))solo.delete(k);
    if(picked>=names.length)picked=0;
    const strips=root.querySelector('.ka-strips');
    strips.innerHTML=names.map(channel).join('');
    bindBuses();
    $('ka-send').replaceChildren(new Option('Enviar para…',''),...groups.map((g,i)=>new Option('A'+(i+4)+' · Grupo '+(i+1),g.id)));
    $('ka-new').disabled=groups.length>=KlipeMix.maxGroups;
    $('ka-drop').disabled=picked<4;
    $('ka-zone').style.setProperty('--rows',4+groups.length);
    dirty=true;
  }
  function groupAction(create,assign,id){
    const cs=assign?selectedClips():[],next=mix();
    if(cs.some(lockedFX)||NLE.liveSync?.applyingRemote||NLE.liveSync?.saving)return;
    const groups=next.groups??=[];
    if(create){
      if(groups.length>=KlipeMix.maxGroups){NLE.showToast('Limite de 8 subgrupos. Use um grupo existente.');return}
      id=crypto.randomUUID();
      groups.push({id,...normalize().voice});
    }
    NLE.sm.pushUndo(['audioMix']);
    for(const c of cs)c.sfxGroup=id;
    picked=4+groups.findIndex(g=>g.id===id);
    update(next);NLE.syncPlayerFromState();syncFX();
    root.querySelectorAll('[data-bus]')[picked]?.scrollIntoView({block:'nearest',inline:'nearest'});
  }
  function dropGroup(){
    if(picked<4||NLE.liveSync?.saving||NLE.liveSync?.applyingRemote)return;
    const m=mix(),id=names[picked],cs=allAudio().filter(c=>c.sfxGroup===id);
    if(cs.some(lockedFX)){NLE.showToast('Grupo com clipe bloqueado.');return}
    NLE.sm.pushUndo(['audioMix']);
    for(const c of cs)delete c.sfxGroup;
    m.groups.splice(picked-4,1);
    if(!m.groups.length)delete m.groups;
    picked=0;solo.delete(id);update(m);NLE.syncPlayerFromState();syncFX();
  }
  function keyClip(){
    if(selectedFX.size!==1)return;
    return NLE.sm.findClip(selectedFX.values().next().value)?.clip;
  }
  function local(c){return bound(state().playhead-c.startSec,0,Math.max(0,c.endSec-c.startSec))}
  function near(c,t){return c.audioKeys?.find(p=>Math.abs(p.t-t)<.001)}
  function pointUI(force=false){
    const c=keyClip(),a=c?.audioKeys||[],t=c?local(c):0;
    if(!c||NLE.preview.playing||activeKey&&!a.includes(activeKey))activeKey=null;
    const current=activeKey||c&&near(c,t),v=current?.db??KlipeMix.value(c,t);
    const off=!c||!!lockedFX(c),at=$('ka-at');
    if(force||document.activeElement!==at)at.value=c?(current?.t??t).toFixed(3):'';
    at.max=c?c.endSec-c.startSec:0;
    at.disabled=$('ka-add-key').disabled=off;
    $('ka-add-key').textContent='◆ Ponto'+(a.length?' ('+a.length+')':'');
    $('ka-key-prev').disabled=$('ka-key-next').disabled=!a.length;
    $('ka-key-del').disabled=off||!current;
    for(const k of ['ka-db','ka-db-up','ka-db-down'])$(k).disabled=off;
    if(force||document.activeElement!==$('ka-db'))$('ka-db').value=c?v.toFixed(1):'';
    $('ka-points').classList.toggle('has-key',!!current);
  }
  function seekLocal(c,t){
    NLE.preview.pause();activeKey=near(c,t);
    const pos=c.startSec+t;
    NLE.preview.seekTo(pos);
    if(pos<offset||pos>offset+view)scroll(pos-view*.35);
    dirty=true;pointUI(true);
  }
  function editPoint(delta,absolute=false,remove=false,time=null){
    const c=keyClip();if(!c||lockedFX(c))return;
    NLE.preview.pause();
    const t=bound(time??activeKey?.t??local(c),0,c.endSec-c.startSec),p=near(c,t);
    if(remove&&!p||!remove&&p&&delta===null)return;
    changeFX(()=>{
      const a=c.audioKeys??=[];
      if(remove){
        a.splice(a.indexOf(p),1);activeKey=null;
        if(!a.length)delete c.audioKeys;
      }else{
        const v=(absolute?0:KlipeMix.value(c,t))+(delta??0);
        activeKey=p||{t,db:0};
        activeKey.db=bound(Math.round(v*10)/10,-60,12);
        if(!p){a.push(activeKey);a.sort((a,b)=>a.t-b.t)}
      }
    });
    pointUI(true);
  }
  function buildPoints(){
    const bar=document.createElement('div');
    bar.id='ka-points';
    bar.innerHTML='<strong>Volume</strong><button id="ka-key-prev" aria-label="Ponto anterior">‹</button><button id="ka-add-key" title="Adicionar keyframe na posição atual">◆ Ponto</button><button id="ka-key-next" aria-label="Próximo ponto">›</button>'+
      '<label>Tempo no clipe <input aria-label="Tempo no clipe em segundos" type="number" min="0" step="0.001" id="ka-at"> s</label>'+
      '<button id="ka-db-down" aria-label="Reduzir ponto em 1 dB">−</button><label><input type="number" aria-label="Volume do ponto em dB" min="-60" max="12" step=".1" id="ka-db"> dB</label><button id="ka-db-up" aria-label="Aumentar ponto em 1 dB">+</button>'+
      '<button id="ka-key-del" title="Excluir keyframe atual">Excluir ponto</button><span>Duplo clique cria um ponto · Arraste para ajustar</span>'+
      '<button id="ka-new" title="Criar canal de subgrupo vazio">＋ Subgrupo</button><button id="ka-drop" title="Excluir o subgrupo do mixer e devolver os clipes às faixas de origem">Excluir grupo</button>';
    $('ka-zone').before(bar);
    $('ka-drop').onclick=dropGroup;$('ka-new').onclick=()=>groupAction(true,false);
    $('ka-send').onchange=e=>{const id=e.target.value;e.target.value='';if(id)groupAction(false,true,id)};
    $('ka-add-key').onclick=()=>editPoint(null);
    $('ka-key-del').onclick=()=>editPoint(null,false,true);
    $('ka-db-up').onclick=()=>editPoint(1);$('ka-db-down').onclick=()=>editPoint(-1);
    $('ka-db').onchange=e=>{if(Number.isFinite(e.target.valueAsNumber))editPoint(+e.target.value,true);else pointUI(true)};
    $('ka-at').onchange=e=>{
      const c=keyClip();if(c)seekLocal(c,bound(+e.target.value,0,c.endSec-c.startSec));
    };
    for(const [id,dir] of [['ka-key-prev',-1],['ka-key-next',1]])$(id).onclick=()=>{
      const c=keyClip(),a=c?.audioKeys;if(!a?.length)return;
      const t=activeKey?.t??local(c),b=dir<0?[...a].reverse():a;
      seekLocal(c,(b.find(p=>(p.t-t)*dir>.001)||b[0]).t);
    };
    bar.onkeydown=e=>{
      if(e.key==='Enter'&&e.target.matches('input')){e.preventDefault();e.target.blur()}
      if(!e.ctrlKey&&!e.metaKey&&e.key!=='Escape')e.stopPropagation();
    };
    pointUI();
  }
  const keyY=(v,h)=>5+(h-10)*(v>=0?.34*(1-v/12):.34-.66*v/60);
  function drawCurve(g,c,y,h,x,end,on){
    if(h<15||(!on&&!c.audioKeys?.length))return;
    g.save();g.strokeStyle=on?'#ffda80':'#f6f6e8b8';g.lineWidth=1.6;
    const a=c.audioKeys||[],yy=v=>y+keyY(v,h);
    g.beginPath();g.moveTo(x,yy(a[0]?.db||0));
    for(const p of a)g.lineTo(px(c.startSec+p.t),yy(p.db));
    g.lineTo(end,yy(a.at(-1)?.db||0));g.stroke();
    for(const p of a){
      const u=px(c.startSec+p.t),v=yy(p.db);
      points.push({x:u,y:v,p,c,top:y,h});
      g.fillStyle=p===activeKey?'#ff9863':'#ffda80';g.strokeStyle='#15191e';
      g.beginPath();g.moveTo(u,v-5);g.lineTo(u+5,v);g.lineTo(u,v+5);g.lineTo(u-5,v);g.closePath();g.fill();g.stroke();
    }
    g.restore();
  }
  function pointHit(e){
    const r=wave.getBoundingClientRect();
    return points.find(a=>Math.hypot(a.x+r.left-e.clientX,a.y+r.top-e.clientY)<8);
  }
  function dragPoint(e){
    const {c,p,h,top}=pointMove,r=wave.getBoundingClientRect(),a=c.audioKeys,i=a.indexOf(p);
    if(i<0||lockedFX(c)||state().tracks!==pointMove.tracks)return;
    if(!pointMove.edited){
      if(Math.hypot(e.clientX-pointMove.cx,e.clientY-pointMove.cy)<3)return;
      NLE.sm.pushUndo();pointMove.edited=true;
    }
    const y=bound((e.clientY-r.top-top-5)/(h-10),0,1);
    p.db=Math.round(10*(y<.34?12*(1-y/.34):60*(.34-y)/.66))/10;
    p.t=bound(when(e.clientX-r.left)-c.startSec,i?a[i-1].t+.001:0,i<a.length-1?a[i+1].t-.001:c.endSec-c.startSec);
    $('ka-event').textContent=stamp(c.startSec+p.t)+' · '+db(p.db)+' dB';
    dirty=true;pointUI(true);
  }

  function build(){
    root=document.createElement('aside');root.id='ka-desk';
    root.innerHTML='<div class="ka-stripbox"><header><strong>Mixer</strong><button id="ka-undo-solo">Limpar solo</button></header><div class="ka-strips">'+names.map(channel).join('')+'</div></div>'+
    '<div class="ka-inspect"><header><strong id="ka-channel"></strong><button id="ka-reset">Restaurar</button></header>'+
    '<div class="ka-fx"><canvas id="ka-curve" aria-label="Curva do equalizador"></canvas>'+
    slider('low','Graves · 125 Hz',-12,12,.5)+slider('mid','Médios · 1,25 kHz',-12,12,.5)+slider('high','Agudos · 6,4 kHz',-12,12,.5)+
    slider('pan','Balanço',-100,100)+slider('comp','Compressor',0,100)+
    '<div class="ka-sub">Saída geral</div>'+slider('duck','Baixar música na fala',0,24)+
    '<details><summary style="cursor:pointer;margin:8px 0;color:#9cecd8">Curva da música na fala</summary>'+
    '<canvas id="ka-duck-curve" width="480" height="104" style="width:100%;background:#171b1d" aria-label="Exemplo da redução com voz acima do limiar"></canvas>'+
    slider('duckAttack','Ataque',5,300,5)+slider('duckRelease','Retorno',50,1800,25)+slider('duckThreshold','Limiar da voz',-60,-10)+
    '<small>Ajuste a redução acima de zero para ativar. Só a música é reduzida.</small></details>'+
    '<label class="ka-check"><input type="checkbox" id="ka-limit"> Limitar picos a −1 dBFS</label></div></div>';
    $('main-area').append(root);
    const preview=$('preview-column');
    preview.insertAdjacentHTML('afterbegin','<div id="ka-info"><strong>Klipe Audio</strong><span id="ka-tc"></span><span class="ka-loud">LUFS-M <b id="ka-lufs">−∞</b></span><span>Pico <b id="ka-peak">−∞</b> dBFS</span></div>');
    stage=document.createElement('section');stage.id='ka-stage';
    stage.innerHTML='<header><strong>Timeline de áudio</strong><span id="ka-sum"></span><span id="ka-event" role="status"></span><button id="ka-split" title="Dividir o vídeo na posição atual">✂ Cortar V1</button><button id="ka-move">Mover SFX</button><button id="ka-undo" title="Desfazer a última alteração">↶ Desfazer</button><button id="ka-prev" title="Efeito anterior">‹ SFX</button><button id="ka-next" title="Próximo efeito">SFX ›</button><button id="ka-minus" aria-label="Afastar">−</button><button id="ka-fit" title="Mostrar a sequência inteira">FIT</button><button id="ka-plus" aria-label="Aproximar">+</button></header><div id="ka-zone"><canvas id="ka-wave" aria-label="Régua de tempo. Clique para ouvir a partir de um ponto."></canvas><div id="ka-head"></div><div id="ka-ghost" hidden></div></div><input id="ka-scroll" type="range" min="0" step=".01" aria-label="Rolar a timeline de áudio">';
    $('timeline-area').after(stage);wave=$('ka-wave');bindMixer();

  }
  function bindBuses(){
    root.querySelectorAll('[data-bus]').forEach((el,i)=>{
      const key=names[i];
      el.onpointerdown=()=>select(i);
      el.querySelector('.ka-name').onclick=()=>select(i);
      el.querySelector('[data-mute]').onclick=()=>{NLE.sm.pushUndo(['audioMix']);setValue(key,'mute',!channelFor(mix(),i).mute)};
      const b=el.querySelector('[data-solo]');
      if(b)b.onclick=()=>{solo.has(key)?solo.delete(key):solo.add(key);sync(player());refresh()};
    });
  }
  function bindMixer(){
    root.oninput=e=>{
      const input=e.target;
      if(!input.matches('input'))return;
      if(input!==gesture){NLE.sm.pushUndo(['audioMix']);gesture=input}
      const field=input.dataset.control||(input.id==='ka-limit'?'limit':'gain');
      const key=field==='limit'||field.startsWith('duck')?null:input.closest('[data-bus]')?.dataset.bus||names[picked];
      setValue(key,field,field==='limit'?input.checked:+input.value);
    };
    root.onchange=()=>{gesture=null};
    root.ondblclick=e=>{if(e.target.type==='range'){e.target.value=normalize()[e.target.dataset.control]??0;e.target.dispatchEvent(new Event('input',{bubbles:true}));gesture=null}};
    root.onkeydown=e=>{
      if(!e.target.matches('input'))return;
      if(e.ctrlKey||e.metaKey){
        const k=e.key.toLowerCase();
        if(['s','z','y'].includes(k)){
          e.preventDefault();e.stopPropagation();gesture=null;
          if(k==='s')NLE.save();else if(k==='y'||e.shiftKey)NLE.redo();else NLE.undo();
        }
      }else if(e.key===' '){e.preventDefault();NLE.togglePlay()}
    };
    $('ka-reset').onclick=()=>{NLE.sm.pushUndo(['audioMix']);const m=mix();Object.assign(channelFor(m,picked),normalize().voice);update(m)};
    $('ka-undo-solo').onclick=()=>{solo.clear();sync(player());refresh()};
    $('ka-scroll').oninput=e=>{offset=+e.target.value;dirty=true};
    $('ka-prev').onclick=()=>step(-1);$('ka-next').onclick=()=>step(1);
    $('ka-minus').onclick=()=>zoom(view*1.6);$('ka-plus').onclick=()=>zoom(view/1.6);
    $('ka-fit').onclick=()=>zoom(state().videoDuration);
    buildActions();buildFX();buildPoints();
    wave.onwheel=e=>{e.preventDefault();if(e.ctrlKey)zoom(view*(e.deltaY>0?1.25:.8));else scroll(offset+(e.deltaX||e.deltaY)*view/1400)};
    let move;
    wave.ondblclick=e=>{
      const o=hit(e);if(!o||lockedFX(o.c)||pointHit(e))return;
      pickFX(o.c,false,true);seekLocal(o.c,o.t-o.c.startSec);editPoint(null,false,false,o.t-o.c.startSec);
    };
    function hit(e){
      const rect=wave.getBoundingClientRect(),x=e.clientX-rect.left;
      const lane=Math.floor((e.clientY-rect.top-26)/rowH());
      if(x<gutter||lane<1||lane>=names.length)return;
      const t=when(x),type=['','video','sfx','music'][lane];
      if(lane>=4){
        const c=allAudio().find(q=>q.sfxGroup===names[lane]&&q.startSec<=t&&q.endSec>t);
        if(c)return {c,t,lane};
        return;
      }
      const c=list(type).reverse().find(q=>q.startSec<=t&&q.endSec>t);
      if(c)return {c,t,lane};
    }
    wave.onpointerdown=e=>{
      if(e.button!==0)return;
      wave.setPointerCapture(e.pointerId);NLE.preview.pause();
      const pt=pointHit(e);
      if(pt&&!lockedFX(pt.c)){
        pickFX(pt.c,false,true);seekLocal(pt.c,pt.p.t);activeKey=pt.p;
        pointMove={...pt,cx:e.clientX,cy:e.clientY,tracks:state().tracks};return;
      }
      const hitClip=hit(e);
      if(!hitClip){clearFX();dragging=true;scrub(e);return}
      const {c,lane}=hitClip,track=NLE.sm.findClip(c.id)?.track;
      if(!track||track.locked||c.locked){NLE.showToast('Trilha ou clipe bloqueado');return}
      pickFX(c,e.ctrlKey||e.metaKey||e.shiftKey,e.altKey||lane<4);
      if(lane===1||lane>=4){if(lane>=4)select(lane);NLE.preview.seekTo(hitClip.t);return}
      move={...hitClip,x:e.clientX,to:c.startSec,tracks:state().tracks};
      $('ka-event').textContent=title(c)+' · '+stamp(c.startSec);
    };
    wave.onpointermove=e=>{
      if(pointMove){dragPoint(e);return}
      if(dragging){scrub(e);return}
      if(!move&&pointHit(e)){wave.style.cursor='move';return}
      if(!move){wave.style.cursor=hit(e)?'grab':'crosshair';return}
      const {c,x,lane}=move,dx=e.clientX-x;
      if(!move.moving&&Math.abs(dx)<3)return;
      move.moving=true;
      move.to=bound(Math.round((c.startSec+dx*view/(wave.clientWidth-gutter))*1000)/1000,0,state().videoDuration-(c.endSec-c.startSec));
      const ghost=$('ka-ghost');ghost.hidden=false;ghost.style.transition='none';
      ghost.style.left=px(move.to)+'px';ghost.style.top=26+rowH()*(lane+.22)+'px';
      ghost.textContent=title(c)+' · '+stamp(move.to);wave.style.cursor='grabbing';
    };
    wave.onpointerup=()=>{
      if(!move)return;
      const {c,to,tracks:original,moving}=move;
      if(original!==state().tracks)return;
      if(moving&&to!==c.startSec){
        NLE.sm.pushUndo();c.endSec=to+(c.endSec-c.startSec);c.startSec=to;
        NLE.renderer.renderAll();NLE.syncPlayerFromState();dirty=true;
        NLE.showStatus('Áudio reposicionado · Ctrl+S para salvar');
      }
      $('ka-event').textContent=title(c)+' · '+stamp(c.startSec);
      NLE.preview.seekTo(c.startSec);
    };
    wave.onlostpointercapture=()=>{
      if(pointMove?.edited&&pointMove.tracks===state().tracks){
        NLE.syncPlayerFromState();NLE.renderer.renderAll();seekLocal(pointMove.c,pointMove.p.t);
        NLE.showStatus('Curva de volume alterada · Ctrl+S para salvar');
      }
      pointMove=null;dragging=false;move=null;$('ka-ghost').hidden=true};
    new ResizeObserver(()=>dirty=true).observe(stage);
    NLE.sm.subscribe(s=>{if(visible&&s.tracks!==tracks){gainDrag=null;tracks=s.tracks;refresh();syncFX()}});
  }
  function curve(){
    const c=$('ka-curve'),g=c.getContext('2d'),w=c.width=c.clientWidth*2,h=c.height=c.clientHeight*2;
    if(!w||!h||!ctx)return;
    const ch=channelFor(mix(),picked),freq=Float32Array.from({length:w},(_,i)=>20*1000**(i/w)),sum=new Float32Array(w);
    [ch.low,ch.mid,ch.high].forEach((v,i)=>{
      const f=probes[i]??=ctx.createBiquadFilter();f.type='peaking';f.gain.value=v;
      f.Q.value=[.65,.95,.62][i];f.frequency.value=[125,1250,6400][i];
      const mag=new Float32Array(w);f.getFrequencyResponse(freq,mag,new Float32Array(w));
      for(let j=0;j<w;j++)sum[j]+=20*Math.log10(mag[j]);
    });
    g.fillStyle='#303338';
    for(let i=1;i<8;i++)g.fillRect(i*w/8,0,1,h);
    for(let i=1;i<4;i++)g.fillRect(0,i*h/4,w,1);
    g.beginPath();for(let j=0;j<w;j++)g.lineTo(j,h/2-sum[j]*h/30);
    g.strokeStyle=paint[picked];g.lineWidth=3;g.stroke();
  }
  const list=type=>tracks.filter(t=>t.type===type).flatMap(t=>t.clips).sort((a,b)=>a.startSec-b.startSec);
  const title=c=>String(c?.src||'').split('/').pop().replace(/\.[^.]+$/,'').replace(/^\d+[-_]/,'').replace(/[-_]/g,' ');
  const bound=(v,a,b)=>Math.max(a,Math.min(b,v));
  const gutter=124;
  const px=t=>gutter+(t-offset)/view*(wave.clientWidth-gutter);
  const when=x=>offset+view*(x-gutter)/(wave.clientWidth-gutter);
  const rowH=()=>(wave.clientHeight-26)/names.length;
  function scroll(t){offset=bound(t,0,state().videoDuration-view);dirty=true}
  function zoom(n){view=bound(n,Math.min(2,state().videoDuration),state().videoDuration);scroll(state().playhead-view*.38)}
  function scrub(e){
    const t=when(e.clientX-wave.getBoundingClientRect().left);
    if(t>=offset)NLE.preview.seekTo(t);
  }
  function step(dir){

    const t=state().playhead,a=list('sfx');
    const clip=dir>0?a.find(c=>c.startSec>t+.04):a.reverse().find(c=>c.startSec<t-.04);
    if(!clip)return;
    pickFX(clip);NLE.preview.pause();NLE.preview.seekTo(clip.startSec);scroll(clip.startSec-view*.36);
    $('ka-event').textContent=title(clip);
  }
  function draw(){
    const w=wave.clientWidth,h=wave.clientHeight;
    if(w<=gutter||h<64)return;
    const scale=window.devicePixelRatio||1;
    wave.width=w*scale;wave.height=h*scale;
    const g=wave.getContext('2d');g.scale(scale,scale);g.textBaseline='middle';
    const rh=rowH(),a=list('video'),fx=list('sfx'),music=list('music');
    $('ka-sum').textContent=a.length+' clipes  ·  '+fx.length+' SFX  ·  '+music.length+' músicas';
    $('ka-scroll').max=Math.max(0,state().videoDuration-view);$('ka-scroll').value=offset;
    $('ka-prev').disabled=$('ka-next').disabled=!fx.length;
    $('ka-move').disabled=!fx.length;
    g.font='11px Consolas,monospace';
    const tick=[.1,.2,.5,1,2,5,10,15,30,60,120,300,600,1200,3600].find(x=>x>=view*87/(w-gutter))||3600;
    for(let t=Math.ceil(offset/tick)*tick;t<=offset+view;t+=tick){
      const x=Math.round(px(t));g.fillStyle='#37393e';g.fillRect(x,20,1,h);
      g.fillStyle='#a9adb5';g.fillText(stamp(t).slice(tick<1?3:0,tick<1?11:8),x+3,13);
    }
    syncFX();
    points=[];
    const lanes=[a,a,fx,music,...names.slice(4).map(id=>[...a,...fx,...music].filter(c=>c.sfxGroup===id))];
    lanes.forEach((clips,j)=>{
      const y=26+rh*j,color=j>=4?paint[j]:['#81bdea',...paint][j];
      g.fillStyle='#232529';g.fillRect(0,y,gutter,rh-1);
      g.fillStyle=color;g.fillRect(0,y,3,rh-1);
      g.font='bold 11px Segoe UI';g.fillText(j>=4?codes[j]:['V1','A1','A2','A3'][j],12,y+rh/2);
      g.fillStyle='#eaebec';g.fillText(j>=4?labels[j]:['Montagem',...labels][j],39,y+rh/2);
      g.fillStyle='#101114';g.fillRect(0,y-1,w,1);
      if(!clips.length){g.fillStyle='#858990';g.font='12px Segoe UI';g.fillText('Faixa vazia',gutter+14,y+rh/2)}
      g.save();g.beginPath();g.rect(gutter,y,w-gutter,rh);g.clip();
      clips.forEach((c,n)=>{
        if(c.endSec<offset||c.startSec>offset+view)return;
        const x=px(c.startSec),x2=px(c.endSec),left=Math.max(gutter,x),span=Math.max(2,x2-x-1);
        const half=j===2&&clips[n-1]?.endSec>c.startSec;
        const yy=y+3+(half?rh*.45:0),ht=(half?rh*.55:rh)-6;
        if(j>=4){
          g.fillStyle='#3a3734';g.fillRect(x,yy,span,ht);
          g.fillStyle=color;g.fillRect(x,yy,span,2);
          if(span>38)g.fillText(audioLabel(c),left+3,yy+ht/2,span-6);
          return;
        }
        g.fillStyle=['#305674','#1e5345','#294b73','#513869'][j];g.fillRect(x,yy,span,ht);
        g.fillStyle=color;g.fillRect(x,yy,span,2);
        if(j===0){
          if(x2-left>50){
            g.fillStyle='#e4eef9';g.font='600 11px Segoe UI';g.fillText('V1   /   '+String(n+1).padStart(2,'0'),left+8,y+rh/2);
          }
          return;
        }

        const peaks=c.peaks;
        if(peaks?.length){
          const start=j===1&&c.src===state().videoSrc?c.startSec:(c.srcStart??0);
          const d=c.baseDurationSec||state().videoDuration;
          for(let k=Math.ceil(left);k<Math.min(w,x2-1);k++){
            const at=(start+when(k)-c.startSec)%d;
            const pair=peaks[Math.floor(at/d*peaks.length)];
            if(!pair)continue;
            const strength=KlipeMix.factor(c,when(k)-c.startSec);
            const top=Math.min(.48,Math.abs(pair[1])*.68*strength),bot=Math.min(.48,Math.abs(pair[0])*.68*strength);
            g.fillRect(k,yy+ht*(.5-top),1,Math.max(1,ht*(top+bot)));
          }
        }
        {
          const on=selectedFX.has(c.id);
          if(on){
            g.fillStyle='#77d4ff30';g.fillRect(x,yy,span,ht);
            g.strokeStyle='#ffcd76';g.lineWidth=2;g.strokeRect(x+1,yy+1,Math.max(1,span-2),ht-2);
          }
          if(c.sfxGroup){g.fillStyle='#6fe4c3';g.fillRect(x+1,yy+ht-6,Math.max(1,span-2),3)}
          if(span>40&&ht>38&&(on||trimDB(c))){
            g.fillStyle='#0f1b2bda';g.fillRect(x+3,yy+ht-23,Math.min(59,span-6),15);
            g.fillStyle='#ffe1a3';g.font='bold 10px Consolas';g.fillText(db(trimDB(c))+' dB',x+5,yy+ht-15,span-10);
          }
        }
        drawCurve(g,c,yy,ht,x,x2,selectedFX.has(c.id));
        if(j===2&&x2-left>75&&ht>32){
          g.font='11px Segoe UI';g.fillStyle='#f1f4fa';
          g.fillText(title(c),left+3,yy+10,x2-left-8);
        }
      });
      g.restore();
    });
    curve();dirty=false;
  }
  function tick(now){
    if(!visible)return;
    const s=state(),t=s.playhead;
    if(NLE.preview.playing&&(t>offset+view||t<offset))scroll(t-view*.15);
    if(dirty||(!NLE.preview.playing&&now-(tick.lastDraw||0)>1500)){draw();tick.lastDraw=now}
    if(t!==tick.time||dirty){tick.time=t;pointUI()}
    $('ka-tc').textContent=stamp(t);
    const x=px(t);
    $('ka-head').style.left=x+'px';$('ka-head').hidden=x<gutter||x>wave.clientWidth;
    if(levels&&now-lastTime<240){
      root.querySelectorAll('[data-bus]').forEach((el,i)=>{
        const pair=levels.peak[i]||[-120,-120],peak=Math.max(...pair);
        el.querySelectorAll('i').forEach((bar,k)=>bar.style.setProperty('--top',bound(-pair[k]/60*100,0,100)+'%'));
        const m=el.querySelector('small');m.textContent=peak<-60?'−∞':db(peak);m.classList.toggle('ka-over',peak>=0);
      });
      const peak=Math.max(...levels.peak[3]);
      $('ka-lufs').textContent=levels.lufs<-70?'−∞':db(levels.lufs);
      $('ka-peak').textContent=peak<-60?'−∞':db(peak);
    }
    raf=requestAnimationFrame(tick);
  }
  // Cada comando opera no estado aberto. O histórico só é criado na confirmação.
  function buildActions(){
    const add=document.createElement('button');
    add.id='ka-insert';add.textContent='＋ SFX';add.title='Inserir efeito da biblioteca no cursor';
    $('ka-move').after(add);
    const library=document.createElement('dialog');
    library.className='ka-library';
    library.innerHTML='<form><header><strong>Inserir efeito</strong><button type="button" aria-label="Fechar">×</button></header><label>Buscar<input type="search" placeholder="Nome do som"></label><label>Efeitos da biblioteca<select size="7" required></select></label><footer><audio controls preload="none"></audio><button type="submit">Inserir no cursor</button></footer></form>';
    document.body.append(library);
    const choices=library.querySelector('select'),search=library.querySelector('input'),audio=library.querySelector('audio');
    const submit=library.querySelector('button[type=submit]');
    const preview=()=>{audio.pause();audio.removeAttribute('src');if(choices.value)audio.src='/'+choices.value.replace(/^\//,'');audio.load()};
    let files=[];
    const filter=()=>{
      const q=search.value.toLocaleLowerCase();
      choices.replaceChildren(...files.filter(c=>c.label.toLocaleLowerCase().includes(q)).map(c=>new Option(c.label,c.src)));
      choices.selectedIndex=choices.length?0:-1;
      submit.disabled=!choices.length;preview();
    };
    add.onclick=()=>{
      NLE.preview.pause();
      const sources=new Map();
      for(const f of [...list('sfx'),...state().availableSfx]){
        const src=typeof f==='string'?f:f?.src;
        if(src)sources.set(src,{src,label:f.name||title({src})});
      }
      files=[...sources.values()].sort((a,b)=>a.label.localeCompare(b.label));
      search.value='';filter();library.showModal();search.focus();
    };
    choices.onchange=preview;search.oninput=filter;
    library.onkeydown=e=>e.stopPropagation();
    library.querySelector('header button').onclick=()=>library.close();
    library.onclose=()=>audio.pause();
    library.querySelector('form').onsubmit=async e=>{
      e.preventDefault();
      const src=choices.value,t=state().playhead;
      const track=tracks.find(q=>q.type==='sfx'&&!q.locked&&!q.muted&&q.visible!==false);
      if(!track||!src||state().videoDuration<=t){NLE.showToast('Confira a faixa de efeitos e a posição do cursor.');return}
      audio.pause();submit.disabled=true;
      const data=await NLE.mediaLib.analyzeAudio(src);
      submit.disabled=false;
      if(!library.open||src!==choices.value||!state().tracks.includes(track))return;
      library.close();
      if(!(data?.duration>0)){NLE.showToast('Não foi possível medir o efeito.',true);return}
      const clip={id:'sfx-'+crypto.randomUUID(),src,volume:.5,srcStart:0,peaks:data.peaks,baseDurationSec:data.duration,
        startSec:t,endSec:Math.min(t+data.duration,state().videoDuration)};
      command({clip,track},t,false,true);
    };
    const dlg=document.createElement('dialog');
    dlg.id='ka-picker';
    dlg.innerHTML='<form method="dialog"><header><strong>Mover efeito</strong><button value="cancel" type="button" aria-label="Fechar">×</button></header><label>Efeito na montagem<select name="fx"></select></label><label>Início em segundos<input type="number" min="0" step=".001" required name="at"></label><footer><button type="button">Usar cursor</button><button type="submit">Mover na timeline</button></footer></form>';
    document.body.append(dlg);
    const form=dlg.firstElementChild,fx=form.elements.fx,at=form.elements.at;
    const setTime=t=>at.value=String(Math.round(1000*t)/1000);
    function choose(){
      const c=NLE.sm.findClip(fx.value)?.clip;if(!c)return;
      setTime(c.startSec);at.max=String(Math.max(0,Math.floor((state().videoDuration-c.endSec+c.startSec)*1000)/1000));
    }
    dlg.querySelector('header button').onclick=()=>dlg.close();
    dlg.querySelector('footer button').onclick=()=>setTime(state().playhead);
    dlg.onkeydown=e=>e.stopPropagation();
    fx.onchange=choose;
    $('ka-move').onclick=()=>{
      NLE.preview.pause();
      const options=list('sfx'),t=state().playhead;
      if(!options.length)return;
      fx.replaceChildren(...options.map(c=>new Option(stamp(c.startSec)+'    '+title(c),c.id)));
      fx.value=options.reduce((a,c)=>Math.abs(c.startSec-t)<Math.abs(a.startSec-t)?c:a).id;
      choose();dlg.showModal();
    };
    form.onsubmit=e=>{
      e.preventDefault();
      const found=NLE.sm.findClip(fx.value),to=at.valueAsNumber;
      if(!found||found.track.type!=='sfx'||!Number.isFinite(to))return;
      dlg.close();
      const {clip:c}=found;
      if(Math.abs(c.startSec-to)<.0005)return;
      command(found,to,false);
    };
    $('ka-split').onclick=()=>{
      const s=state(),fps=s.fps||30,t=Math.round(s.playhead*fps)/fps;
      const c=list('video').find(c=>t>c.startSec+.5/fps&&t<c.endSec-.5/fps);
      if(!c){NLE.showToast('Posicione o cursor dentro de um plano.');return}
      command(NLE.sm.findClip(c.id),t,true);
    };
    $('ka-undo').onclick=()=>{
      if(!NLE.sm.undoSystem.canUndo()){NLE.showToast('Nenhuma alteração para desfazer.');return}
      NLE.preview.pause();NLE.undo();dirty=true;
      $('ka-event').textContent='Alteração desfeita';
    };
  }
  function command(found,t,cut,insert=false){
    if(!found||!visible||NLE._pagina==='cut'||NLE.shortsPanel._clipMode||NLE.liveSync.applyingRemote||NLE.liveSync.saving)return;
    const {clip:c,track}=found,s=state();
    if(c.locked||track.locked){NLE.showToast('Trilha ou clipe bloqueado');return}
    if(!cut&&(t<0||t+c.endSec-c.startSec>s.videoDuration+.00001))return;
    NLE.preview.pause();
    const start=c.startSec,end=c.endSec;
    const source=insert?Math.max(0,t-1.6):cut?Math.max(c.startSec,t-1.6):start;
    view=Math.min(s.videoDuration,Math.max(7,Math.abs(t-source)*1.7));
    scroll(Math.min(source,t)-(view-Math.abs(t-source))/2);
    NLE.preview.seekTo(t);dirty=true;
    const status=$('ka-event');
    try{
      if(cut){
        s.selection=[c.id];s.selectedTrackId=track.id;
        NLE.splitAtPlayhead();
        status.textContent='V1 dividida em '+stamp(t);
      }else{
        NLE.sm.pushUndo();
        if(insert)track.clips.push(c);
        c.startSec=t;c.endSec=t+(end-start);
        track.clips.sort((a,b)=>a.startSec-b.startSec);
        s.selection=[c.id];s.selectedTrackId=track.id;
        status.textContent=title(c)+' · '+stamp(t);
      }
      NLE.renderer.renderAll();NLE.renderProperties();NLE.syncPlayerFromState();dirty=true;
      NLE.showStatus('Edição local · Ctrl+Z desfaz · Ctrl+S salva');
    }catch(err){if(err.name!=='AbortError')NLE.showToast(err.message,true)}
  }

  function show(on){
    if(on===visible)return;
    visible=on;document.body.classList.toggle('ka-open',on);
    if(!on){clearFX();$('ka-event').textContent='';cancelAnimationFrame(raf);solo.clear();sync(player());NLE.resizeTimeline();return}
    if(!root)build();
    tracks=state().tracks;groupKey='';
    const url=new URL(location.href);
    if(url.searchParams.get('aba')==='audio'&&url.searchParams.has('tempo')&&!stage.dataset.opened){
      stage.dataset.opened='1';NLE.preview.seekTo(+url.searchParams.get('tempo')||0);
    }
    start(player());zoom(view);refresh();tick(performance.now());
    Promise.all([...new Set(tracks.filter(t=>['video','sfx','music'].includes(t.type)).flatMap(t=>t.clips.map(c=>c.src)))].map(src=>NLE.mediaLib.analyzeAudio(src))).then(()=>{dirty=true});
  }
  window.KlipeAudio={show,start,route,release,sync,refresh,
    monitorAudible(on){if(!monitor||ctx.state!=='running')return false;monitor.gain.value=on?1:0;return true},
    get busy(){return !!pointMove||!!gainDrag||!!dragging||!!document.querySelector('#ka-picker[open],.ka-library[open]')},
    follow(t,item){
      if(!visible)return;
      scroll(t-view*.44);refresh();
      $('ka-event').textContent=item.label+' · '+stamp(t);
    }};
})();
