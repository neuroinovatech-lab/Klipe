// Teste voluntário da timeline aberta. Sem alterações na montagem ou no volume do sistema.
(()=>{
 if(new URLSearchParams(location.search).get('diagnostico')!=='resistencia'||window!==top)return;
 addEventListener('klipe:editor-ready',()=>{
  const bar=document.createElement('aside');
  bar.style.cssText='position:fixed;left:50%;transform:translateX(-50%);top:3px;display:flex;align-items:center;gap:10px;padding:6px 12px;font:12px system-ui;color:#dbf8ed;background:#122c2c;border:1px solid #4a9;border-radius:6px;z-index:45000;white-space:nowrap';
  bar.innerHTML='<b>Resistência</b><output>1 volta · montagem completa · saída silenciosa</output><button>Iniciar 1 volta</button><button hidden>Relatório</button>';
  document.body.append(bar);
  const [info,btn,report]=bar.querySelectorAll('output,button');
  for(const el of [btn,report])el.style.cssText='color:white;border:1px solid #469882;padding:4px 8px;background:#1a554d;border-radius:4px';
  const clock=t=>[Math.floor(t/3600),Math.floor(t/60)%60,Math.floor(t)%60].map(x=>String(x).padStart(2,'0')).join(':');
  btn.onclick=async()=>{
   const c=NLE.preview,p=c.p,v=p?.video;
   if(!c.ready||!v||!p.cfg.videoClips?.length||c.playing||v.playbackRate!==1||p.janelaShort){info.textContent='Aguarde o vídeo e pause na aula em 1×.';return}
   const duration=NLE.sm.getState().videoDuration;
   if(!(duration>1&&Number.isFinite(duration)))return;
   btn.disabled=true;
   const evidence={started:new Date().toISOString(),duration,log:[],status:'iniciando'};
   const events={titles:new Set(),shots:new Set(),sounds:new Set(),mix:0,frames:0,draw(){}};
   p.endurance=events;
   await KlipeAudio.start(p);
   if(!KlipeAudio.monitorAudible(false)){
    delete p.endurance;btn.disabled=false;info.textContent='Ative o áudio do editor para medir a mixagem.';return;
   }
   let lock,done=false,begin=performance.now(),last=begin,prev=0,media=0,loops=0,worst=0,gaps=0,tick,lastSaved=-10,previous=-1;
   const acquire=async()=>{try{const l=await navigator.wakeLock?.request('screen');if(done)await l?.release();else lock=l}catch{}};
   const visible=()=>{if(!document.hidden&&(!lock||lock.released))acquire()};
   document.addEventListener('visibilitychange',visible);acquire();
   const origin=v.getVideoPlaybackQuality?.();
   const failures=()=>finish('erro na mídia ou no WebGL');
   const snapshot=()=>{
    const q=v.getVideoPlaybackQuality?.(),now=performance.now();
    return {elapsed:+((now-begin)/1000).toFixed(2),played:+media.toFixed(2),loops,frames:events.frames,
     decoded:q?q.totalVideoFrames-origin.totalVideoFrames:null,dropped:q?q.droppedVideoFrames-origin.droppedVideoFrames:null,
     maxGapMs:Math.round(worst),gapsOver1s:gaps,titles:events.titles.size,broll:events.shots.size,sfx:events.sounds.size,mix:events.mix,
     heapMiB:performance.memory?Math.round(performance.memory.usedJSHeapSize/1048576):null,cache:[p._titulos.size,p._brolls.size,p._audios.size,p._texturas.size],visible:!document.hidden};
   };
   const update=(end=false)=>{
    const snap=snapshot();
    if(end||snap.elapsed-lastSaved>=30){evidence.log.push(snap);lastSaved=snap.elapsed}
    evidence.current=snap;
    info.textContent=[end?evidence.status:clock(media)+' / '+clock(duration),'volta 1',snap.frames+' quadros',snap.dropped+(snap.dropped===1?' perda':' perdas'),snap.titles+' títulos',snap.broll+' apoios',snap.sfx+' sons',snap.mix+' blocos de áudio'].join(' · ');
    try{sessionStorage.setItem('klipe-test-'+PROJETO,JSON.stringify(evidence))}catch{}
   };
   const finish=reason=>{
    if(done)return;done=true;clearInterval(tick);c.pause();delete p.endurance;KlipeAudio.monitorAudible(true);
    document.removeEventListener('visibilitychange',visible);lock?.release().catch(()=>{});
    p.canvas.removeEventListener('webglcontextlost',failures);v.removeEventListener('error',failures);
    btn.hidden=true;report.hidden=false;evidence.status=reason;update(true);
    report.onclick=()=>{let a=document.createElement('a');a.href=URL.createObjectURL(new Blob([JSON.stringify(evidence,null,2)],{type:'application/json'}));a.download='Klipe-resistencia.json';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),30000)};
   };
   p.canvas.addEventListener('webglcontextlost',failures);v.addEventListener('error',failures);
   events.draw=t=>{
    if(t===previous||done||v.seeking)return;
    const now=performance.now(),gap=now-last;
    if(events.frames){worst=Math.max(worst,gap);if(gap>1000)gaps++}
    const dt=t-prev;
    if(dt>=0&&dt<1.1)media+=Math.min(dt,gap/1000+.08);
    prev=t;previous=t;last=now;events.frames++;
   };
   tick=setInterval(()=>{
    if(c.p!==p||p.video!==v||v.playbackRate!==1||p.janelaShort)return finish('fonte ou velocidade alterada');
    if(c._atEnd){loops++;return finish(media>=duration-1?'Volta concluída':'Fim com lacunas')}
    else if(!c.playing)return finish('interrompido');
    if(performance.now()-last>15000)return finish('sem quadros por 15 s');
    update();
   },250);
   btn.onclick=()=>finish('interrompido');btn.disabled=false;btn.textContent='Encerrar';
   c.seekTo(0);c.play();evidence.status='em curso';update();
  };
 },{once:true});
})();
