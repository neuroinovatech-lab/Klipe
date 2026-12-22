// Segue versões salvas no mesmo projeto, sem salvar a sessão do usuário.
(()=>{
  'use strict';
  if(!PROJETO)return;
  const live=NLE.liveSync, $=id=>document.getElementById(id);
  const btn=document.createElement('button');
  btn.id='ka-live';
  $('tb-project-title').before(btn);
  const box=document.createElement('div');box.id='ka-live-note';box.hidden=true;document.body.append(box);
  let enabled=localStorage.getItem('klipe.follow')!=='off',checking=false,drag=false,pending=false,flash;
  const state=()=>NLE.sm.getState();
  const blocked=()=>!enabled||document.hidden||drag||live.saving||live.applyingRemote||
    KlipeAudio.busy||NLE.preview?.playing||!NLE.preview?.ready||NLE.shortsPanel._clipMode||NLE._pagina==='cut'||
    !['edit','audio','fusion','cor'].includes(window.KlipeWorkspace?.getState().mode)||
    $('shorts-sidebar-main')?.classList.contains('open')||window.KlipeColor?.busy||window.KlipeMotion?.busy||window.KlipeDraft?.busy||
    !!document.activeElement?.matches('input:not([type=range]),textarea,[contenteditable=true],select');
  function status(note){
    btn.textContent=note||(enabled?'Ao vivo':'Pausado');
    btn.classList.toggle('waiting',!!note);
    btn.setAttribute('aria-pressed',String(enabled));
    btn.title=enabled?'Receber cortes, títulos, Fusion, cor e áudio na montagem pausada. Clique para pausar.':'Ativar acompanhamento ao vivo';
  }
  status();
  btn.onclick=()=>{
    if(pending){conflict();return}
    listeningSince=Date.now();enabled=!enabled;localStorage.setItem('klipe.follow',enabled?'on':'off');status();poll();
  };
  addEventListener('pointerdown',()=>drag=true,true);
  for(const e of ['pointerup','pointercancel','blur'])addEventListener(e,()=>drag=false,true);
  function conflict(){
    pending=true;status('Revisar');
    box.hidden=false;
    box.innerHTML='Outra versão foi salva. Suas alterações estão nesta aba. Qual versão você quer manter?<br><button>Decidir depois</button><button>Usar a salva</button><button>Salvar a minha</button>';
    const [later,load,save]=box.querySelectorAll('button');
    later.onclick=()=>box.hidden=true;
    load.onclick=async()=>{
      if(!confirm('Descartar suas mudanças locais e carregar a versão salva?'))return;
      if(!enabled){enabled=true;localStorage.setItem('klipe.follow','on')}
      if(blocked()){NLE.showToast('Pause a reprodução e volte à montagem para conferir.');return}
      pending=false;box.hidden=true;await poll(true);
    };
    save.onclick=async()=>{
      if(live.saving||live.applyingRemote)return;
      const ver=await get('/api/config/version');
      if(!ver.revision||!confirm('Substituir a versão no disco pelas suas alterações desta aba?'))return;
      const old=live.revision;live.revision=ver.revision;
      if(await NLE.save()){pending=false;box.hidden=true;status()}else live.revision=old;
    };
  }
  async function get(url){
    const r=await fetch(url,{cache:'no-store'});
    if(!r.ok)throw Error('Falha ao ler o projeto');
    return r.json();
  }
  function changes(before,after){
    const result=[];
    for(const [list,kind,label] of [['videoClips','video','Corte'],['sfx','sfx','Efeito'],['musicTracks','music','Música'],['titles','title','Título'],['brolls','broll','B-roll'],['zooms','zoom','Zoom']]){
      const old=new Map((before[list]||[]).map(c=>[c.id,c]));
      for(const c of after[list]||[]){
        const prev=old.get(c.id);
        if(!prev||prev.startSec!==c.startSec||prev.endSec!==c.endSec||prev.text!==c.text||prev.volume!==c.volume||prev.src!==c.src||JSON.stringify(prev.fusion)!==JSON.stringify(c.fusion)||JSON.stringify(prev.colorNodes)!==JSON.stringify(c.colorNodes)||JSON.stringify(prev.advancedGrade)!==JSON.stringify(c.advancedGrade))
          result.push({kind,label,c,prev});
        old.delete(c.id);
      }
    }
    return result.sort((a,b)=>Number(!!a.prev)-Number(!!b.prev));
  }
  // Só consome lotes novos nesta sessão. O estado local conserva o seu Undo.
  let listeningSince=Date.now(),appliedFingerprint='';
  function applyBatch(batch){
    const s=state(),fps=s.fps||30;
    if(!Array.isArray(batch.ops)||!batch.ops.length||batch.ops.length>100)throw Error('Lote inválido');
    const copy=new Map();
    function clips(track){
      if(!copy.has(track))copy.set(track,track.clips.slice());
      return copy.get(track);
    }
    const writable=t=>!t.locked&&t.visible!==false;
    const snap=t=>Math.round(t*fps)/fps;
    let item;
    for(const op of batch.ops){
      const t=snap(op.at);
      if(!Number.isFinite(op.at)||t<0||t>=s.videoDuration)throw Error('Tempo fora da montagem');
      let track,c,label;
      if(op.type==='cut'){
        track=s.tracks.find(r=>r.type==='video'&&writable(r)&&clips(r).some(v=>v.startSec<t&&v.endSec>t));
        const a=track&&clips(track),i=a?.findIndex(v=>v.startSec<t&&v.endSec>t),v=a?.[i];
        if(!v||v.locked||Math.min(t-v.startSec,v.endSec-t)<.5/fps)throw Error('Corte fora do plano ou bloqueado');
        c={...structuredClone(v),id:'v-'+crypto.randomUUID(),startSec:t};
        if(v.baseDurationSec>0)c.srcStart=+((v.srcStart??(v.src===s.videoSrc?v.startSec:0))+(t-v.startSec)*Math.max(.1,v.speed||1)).toFixed(6);
        const left=structuredClone(v);KlipeSplit.split(left,c);left.endSec=t;
        a.splice(i,1,left,c);label='Corte';
      }else if(op.type==='sfx'||op.type==='move'){
        track=s.tracks.find(r=>r.type==='sfx'&&writable(r)&&!r.muted&&clips(r).some(v=>v.id===op.id));
        const a=track&&clips(track),i=a?.findIndex(v=>v.id===op.id),v=a?.[i];
        if(!v||v.locked||op.at+v.endSec-v.startSec>s.videoDuration+.00001)throw Error('Confira o SFX e a duração');
        c={...v,startSec:op.at,endSec:op.at+(v.endSec-v.startSec)};
        if(op.type==='move')a.splice(i,1);
        else c.id='sfx-'+crypto.randomUUID();
        a.push(c);label=op.type==='move'?'SFX movido':'SFX inserido';
      }else if(op.type==='zoom'){
        const end=snap(t+op.duration);
        if(!Number.isFinite(op.duration)||!Number.isFinite(op.scale)||op.scale<1||op.scale>4||end<=t||end>s.videoDuration+.00001)throw Error('Confira a duração e a escala do zoom');
        track=s.tracks.find(r=>r.type==='zoom'&&writable(r));
        if(!track||s.tracks.some(r=>r.type==='zoom'&&clips(r).some(v=>v.startSec<end-.00001&&v.endSec>t+.00001)))throw Error('Zoom sobreposto ou trilha bloqueada');
        c={id:'z-'+crypto.randomUUID(),startSec:t,endSec:end,direction:'framing',intensity:op.scale,fromScale:1,fromX:0,fromY:0,toX:0,toY:0,moveSec:Math.min(.45,end-t),easing:'smooth'};
        clips(track).push(c);label='Zoom';
      }else if(['model','title','motion'].includes(op.type)){
        const isEdit=op.type==='motion';
        track=s.tracks.find(r=>r.type==='title'&&writable(r)&&(!isEdit||clips(r).some(v=>v.id===op.id)));
        if(!track)throw Error('Confira a camada de título');
        const a=clips(track);
        if(isEdit){
          const i=a.findIndex(v=>v.id===op.id);
          if(i<0||a[i].locked||!a[i].fusion)throw Error('Selecione uma composição editável');
          c=a[i]=structuredClone(a[i]);
        }else{
          if(!Number.isFinite(op.duration)||op.duration<.25||op.duration>60||t+op.duration>s.videoDuration)throw Error('Duração inválida');
          c=KlipeColecao.create(op.mode,String(op.text||'').slice(0,220),t,op.duration);
          if(!c)throw Error('Modelo ausente');
          if(!op.text&&op.type==='model')c.text='';
          if(op.type==='model'&&op.model){
            if(!/^local-[a-f0-9]{64}$/.test(op.model))throw Error('GLB local inválido');
            Object.assign(c.opcoes.klipeVolume,{version:3,model:op.model,label:String(op.label||'Modelo local').slice(0,50)});
          }
          if(op.id&&/^[a-z0-9-]{1,80}$/.test(op.id)&&!NLE.sm.findClip(op.id)&&!a.some(v=>v.id===op.id))c.id=op.id;
          a.push(c)
        }
        KlipeMotion.patch(c,op);
        label=isEdit?'Motion':op.type==='model'?'Modelo 3D':'Título';
      }else if(op.type==='grade'){
        track=s.tracks.find(r=>r.type==='video'&&writable(r)&&clips(r).some(v=>v.startSec<=t&&v.endSec>t));
        if(!track)throw Error('Vídeo indisponível');
        const a=clips(track),i=a.findIndex(v=>v.startSec<=t&&v.endSec>t);
        if(a[i].locked||!KlipeGrade.zones.includes(op.zone)||!Number.isFinite(op.light)||Math.abs(op.light)>100)throw Error('Confira a faixa de luz');
        c=a[i]=structuredClone(a[i]);const g=KlipeGrade.clean(c.advancedGrade||{});
        g.wheels[op.zone][2]=op.light;c.advancedGrade={...c.advancedGrade,...g};label='Cor · '+op.zone;
      }else if(op.type==='sound'){
        const src=s.availableSfx?.map(v=>v.src||v).find(v=>v===op.src);
        track=s.tracks.find(r=>r.type==='sfx'&&writable(r)&&!r.muted);
        if(!src||!track||!Number.isFinite(op.duration)||op.duration<.02||op.duration>60||t+op.duration>s.videoDuration||!Number.isFinite(op.volume)||op.volume<0||op.volume>1)throw Error('Confira o áudio da biblioteca');
        c={id:'sfx-'+crypto.randomUUID(),src,volume:op.volume,startSec:t,endSec:t+op.duration,baseDurationSec:op.duration,srcStart:0,fadeOut:Math.min(.12,op.duration*.2)};
        clips(track).push(c);label='SFX · '+src.split('/').pop();

      }else throw Error('Operação desconhecida');
      item={kind:track.type,c,label,track,at:op.view??op.at,step:op.step};
    }
    NLE.sm.pushUndo();
    for(const [track,a] of copy)track.clips=a.sort((a,b)=>a.startSec-b.startSec);
    s.tracks=s.tracks.slice();s.selection=[item.c.id];s.selectedTrackId=item.track.id;
    NLE.renderer.buildTrackDOM();NLE.renderer.renderAll();NLE.renderProperties();
    NLE._doSync();KlipeAudio.refresh();
    appliedFingerprint=live.fingerprint();
    follow(item);window.KlipeDraft?.schedule();
    NLE.showStatus('Ao vivo · '+batch.ops.length+(batch.ops.length===1?' alteração':' alterações')+' · Ctrl+Z desfaz · Ctrl+S salva');
  }
  function consume(batches,base){
    for(const batch of batches||[]){
      if(batch.time<=listeningSince||batch.revision!==base||Date.now()-batch.time>30000)continue;
      const k='klipe.seen.'+PROJETO+'@'+(KLIPE_REEL||'');
      const seen=JSON.parse(localStorage.getItem(k)||'[]').filter(e=>Date.now()-e.time<30000);
      if(seen.some(e=>e.id===batch.id))continue;
      const fp=live.fingerprint();
      if(fp!==live.savedFingerprint&&fp!==appliedFingerprint){
        listeningSince=Date.now();NLE.showToast('Lote ignorado para preservar sua edição local. Salve e reenvie.');return;
      }
      localStorage.setItem(k,JSON.stringify([...seen,{id:batch.id,time:batch.time}]));
      try{applyBatch(batch);status()}catch(err){NLE.showToast(err.message,true);status('Conferir')}
    }
  }
  function follow(item){
    if(!item||NLE.preview.playing)return;
    const t=Number.isFinite(item.at)&&item.at>=0&&item.at<state().videoDuration?item.at:item.c.startSec;
    if(document.body.classList.contains('kf-open')||$('kc')){
      NLE.preview.seekTo(t);
      window.KlipeFusion?.follow(item.c.id,item.step);window.KlipeColor?.refreshLive();
      NLE.showToast('Ao vivo · '+item.label);return
    }
    if(!Number.isFinite(t))return;
    if(document.body.classList.contains('ka-open')){
      NLE.preview.seekTo(t);KlipeAudio.follow(t,item);return;
    }
    if(!document.body.classList.contains('ke-edit'))return;
    const found=NLE.sm.findClip(item.c.id);if(!found)return;
    const row=Array.from($('timeline-inner').querySelectorAll('.track-row')).find(r=>r.dataset.trackId===found.track.id);
    if(!row)return;
    NLE.preview.seekTo(t);
    const w=$('ruler-wrap').clientWidth;
    NLE.panBar.aplicar(Math.max(0,t*state().zoom-w*.38));
    const sc=$('timeline-scroll');
    sc.scrollTop+=row.getBoundingClientRect().top-sc.getBoundingClientRect().top-sc.clientHeight*.33;
  }

  async function poll(force=false){
    if(blocked()||pending||checking||!live.revision)return;
    checking=true;
    const base=live.revision;
    try{
      const {revision,batches}=await get('/api/config/version');
      if(blocked()||live.revision!==base||!revision)return;
      if(!force&&revision===base){if(btn.textContent!=='Ao vivo')status();consume(batches,base);return}
      const fingerprint=live.fingerprint();
      if(!force&&fingerprint!==live.savedFingerprint)return conflict();
      const cfg=await get('/api/config');
      if(blocked()||live.revision!==base||cfg._revision!==revision)return;
      if(live.fingerprint()!==fingerprint)return conflict();
      const prev=NLE.config;
      if(!['titles','sfx','musicTracks','videoClips','zooms','brolls','captions','shapes','shortsClips','cutMarks'].every(k=>cfg[k]==null||Array.isArray(cfg[k])))throw Error('Edição incompleta');
      if(cfg.videoSrc!==prev.videoSrc||cfg.width!==prev.width||cfg.height!==prev.height||!cfg.videoDuration){
        status('Reabrir');btn.title='Fonte ou formato alterado. Reabra a página para trocar o vídeo.';return;
      }
      const items=changes(prev,cfg),s=state(),t=s.playhead;
      live.applyingRemote=true;
      await NLE.loadConfig(cfg);
      if(live.revision!==revision)throw Error('Não foi possível aplicar esta versão.');
      NLE.sm.undoSystem=new UndoSystem();
      s.selection=[];s.selectedTrackId=null;
      NLE.shortsPanel._clips=s.shortsClips||[];
      NLE.renderer.buildTrackDOM();NLE.renderer.renderAll();NLE.renderProperties();
      NLE._doSync();NLE.preview.seekTo(t);
      KlipeAudio.refresh();
      const change=items.find(i=>!i.prev)||items[0];
      if(KLIPE_REEL && change){
        s.selection=[change.c.id];s.selectedTrackId=NLE.sm.findClip(change.c.id)?.track.id;
        NLE.renderer.renderAll();NLE.renderProperties();
      }
      follow(change);
      clearTimeout(flash);status();
      btn.textContent='Atualizado';
      flash=setTimeout(()=>{if(!pending)status()},1000);
      NLE.showToast(KLIPE_REEL&&change?change.label+' · '+(change.c.text||change.c.src?.split('/').pop()||KlipeEdit.code(change.c.startSec,s.fps)):items.length?'Ao vivo · '+items.length+' alterações na timeline':'Ao vivo · projeto atualizado');
    }catch(e){status('Reconectar');btn.title=e.message}
    finally{checking=false;live.applyingRemote=false}
  }
  window.KlipeLive={conflict};
  setInterval(()=>poll(),400);
  document.addEventListener('visibilitychange',()=>poll());
})();
