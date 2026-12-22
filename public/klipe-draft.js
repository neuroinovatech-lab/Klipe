(()=>{
  if(!PROJETO||!window.indexedDB)return;
  const live=NLE.liveSync,seq=JSON.stringify([PROJETO,KLIPE_REEL||'']),id=crypto.randomUUID();
  let db,busy=false,previous='',timer,warned=false,recovered;
  const request=indexedDB.open('klipe-recovery',1);
  request.onupgradeneeded=()=>request.result.createObjectStore('draft',{keyPath:'id'}).createIndex('seq','seq');
  function warn(){if(!warned){warned=true;NLE.showToast('Rascunho local indisponível. Salve com Ctrl+S.',true)}}
  const store=()=>db.transaction('draft','readwrite').objectStore('draft');
  const blocked=()=>busy||!db||!live.savedFingerprint||!live.revision||live.saving||live.applyingRemote||NLE._pagina==='cut'||NLE.shortsPanel._clipMode||NLE.preview?.playing;
  async function update(){
    if(blocked())return;
    const fp=live.fingerprint();
    if(fp===previous)return;
    if(fp===live.savedFingerprint){if(previous)store().delete(id);previous=fp;return}
    const revision=live.revision;
    try{
      const config=await NLE.save({draft:true,automatic:true,silent:true});
      if(!config||live.revision!==revision)return;
      const req=store().put({id,seq,config,revision,time:Date.now()});
      req.transaction.oncomplete=()=>{previous=fp};req.transaction.onabort=warn;
    }catch(e){warn()}
  }
  function schedule(){clearTimeout(timer);timer=setTimeout(update,900)}
  function offer(d){
    const el=document.createElement('div');
    el.style.cssText='position:fixed;top:70px;right:18px;padding:14px;background:#24282e;color:white;z-index:50000;box-shadow:0 4px 25px #0009;border:1px solid #536981;border-radius:7px;font:13px system-ui';
    el.className='klipe-draft-offer';
    const label=KLIPE_REEL?.startsWith('short-')?'Rascunho do Short':KLIPE_REEL?'Rascunho do Reel':'Rascunho da edição';
    el.textContent=label+' de '+new Date(d.time).toLocaleString('pt-BR')+'  ';
    function button(label,handler){const b=document.createElement('button');b.textContent=label;b.style.cssText='margin-left:8px;background:#385469;color:white;padding:6px 10px;border-radius:4px';b.onclick=handler;el.append(b)}
    button('Recuperar',async()=>{
      if(blocked()||live.revision!==d.revision||live.savedFingerprint!==live.fingerprint())return NLE.showToast('O projeto já mudou. Recuperação suspensa.');
      const base=live.savedFingerprint;busy=true;
      try{
        await NLE.loadConfig({...NLE.config,...d.config,_revision:d.revision});
        live.savedFingerprint=base;recovered=d.id;NLE.renderer.buildTrackDOM();NLE.renderer.renderAll();NLE.renderProperties();NLE._doSync();KlipeAudio.refresh();
        NLE.showToast('Recuperado apenas nesta aba. Ctrl+S para salvar.');el.remove();schedule();
      }finally{busy=false}
    });
    button('Agora não',()=>el.remove());
    button('Excluir rascunho',()=>{if(confirm('Excluir este rascunho local?')){store().delete(d.id);el.remove()}});
    document.body.append(el);
  }
  request.onerror=warn;
  request.onsuccess=()=>{
    db=request.result;
    const wait=setInterval(()=>{
      if(blocked())return;
      clearInterval(wait);
      const q=store().index('seq').getAll(seq);
      q.onsuccess=()=>{
        const d=q.result.filter(x=>x.id!==id&&x.revision===live.revision).sort((a,b)=>b.time-a.time)[0];
        if(d)offer(d);
        for(const r of q.result)if(Date.now()-r.time>14*86400000&&r.revision!==live.revision)store().delete(r.id)
      };
      setInterval(update,7500);
      addEventListener('pagehide',update);
      document.addEventListener('visibilitychange',()=>{if(document.hidden)update()});
      for(const e of ['change','pointerup','keyup'])addEventListener(e,schedule,true)
    },500)
  };
  window.KlipeDraft={schedule,get busy(){return busy},saved(){if(db){store().delete(id);if(recovered)store().delete(recovered)}recovered=null;previous='';schedule()}};
})();
