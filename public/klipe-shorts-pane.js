/* A aula mantém seu player, histórico e relógio. Só a montagem ativa recebe comandos. */
(()=>{
  const byId=id=>document.getElementById(id);
  const panel=NLE.shortsPanel;
  const params=new URLSearchParams(location.search);
  const embedded=window!==parent && params.get('painel')==='short' && KLIPE_REEL;
  const ready=fn=>NLE.preview?.canvas?fn():window.addEventListener('klipe:editor-ready',fn,{once:true});
  if(embedded){
    document.body.classList.add('short-interno');
    ready(()=>{
      const live=NLE.liveSync;
      window.shortEditor={
        follow:()=>byId('ka-live')?.click(),
        busy:()=>live.saving||live.applyingRemote,
        changed:()=>!!live.savedFingerprint && live.fingerprint()!==live.savedFingerprint,
        pause:()=>NLE.preview.pause(),
        save:()=>NLE.save(),
        undo:()=>NLE.undo(),redo:()=>NLE.redo(),
        render:()=>NLE.renderPanel.open(),
        play:()=>NLE.togglePlay(),
        key:e=>document.body.dispatchEvent(new KeyboardEvent('keydown',{key:e.key,code:e.code,
          ctrlKey:e.ctrlKey,metaKey:e.metaKey,shiftKey:e.shiftKey,altKey:e.altKey,bubbles:true,cancelable:true}))
      };
      requestAnimationFrame(()=>{
        if(!document.body.classList.contains('ke-no-left'))document.querySelector('[data-ke=left]')?.click();
        byId('zoom-fit-btn')?.click();
        NLE.resizeTimeline();
      });
    });
    return;
  }
  const side=byId('shorts-sidebar-main');
  const bar=document.createElement('div');
  bar.className='short-toolbar';
  bar.innerHTML='<span class="brand-name">Klipe</span><span class="short-ratio">9:16</span><strong></strong><button data-short="follow" hidden>Ao vivo</button><button data-short="undo" title="Desfazer no Short">↶</button><button data-short="redo" title="Refazer no Short">↷</button><button data-short="save">Salvar Short</button><button data-short="render">Renderizar Short</button>';
  document.querySelector('.toolbar.topbar-cc').after(bar);
  let current=null;
  const active=()=>current?.frame.contentWindow?.shortEditor;
  function blocked(){
    const api=active();
    if(!api)return false;
    if(api.busy()){NLE.showToast('Aguarde o salvamento do Short.');return true}
    if(!api.changed())return false;
    api.pause();
    NLE.showToast('Há alterações no Short. Salve antes de sair ou desfaça as alterações.',true);
    return true;
  }
  function setUrl(id){
    const url=new URL(location.href);
    if(id)url.searchParams.set('short',id);
    else url.searchParams.delete('short');
    history.replaceState(history.state,'',url);
  }
  function leave(){
    if(!current)return true;
    if(blocked())return false;
    active()?.pause();
    current.observer?.disconnect();
    current.frame.remove();
    current=null;
    document.body.classList.remove('short-aberto');
    side.querySelector('.ssm-clip.active')?.classList.remove('active');
    byId('ssm-back-btn').style.display='none';
    setUrl(null);
    requestAnimationFrame(()=>NLE.resizeTimeline());
    return true;
  }
  function show(clip,url){
    if(current?.id===clip.id){current.frame.focus();return}
    if(!leave())return;
    if(panel._clipMode)panel.exitClipMode();
    NLE.preview.pause();
    const frame=document.createElement('iframe');
    const src=new URL(url);
    src.searchParams.set('painel','short');
    src.searchParams.set('aba','edicao');
    frame.src=src.href;
    frame.title='Short '+clip.index+' · '+clip.topic;
    frame.className='short-timeline';
    frame.allow='fullscreen';
    current={id:clip.id,frame};
    const follow=bar.querySelector('[data-short=follow]');
    follow.hidden=true;
    frame.onload=()=>{
      if(current?.frame!==frame)return;
      frame.focus();
      const btn=frame.contentDocument?.getElementById('ka-live');
      if(!btn)return;
      function status(){
        follow.textContent=btn.textContent;
        follow.title=btn.title;
        follow.setAttribute('aria-pressed',btn.getAttribute('aria-pressed'));
        follow.style.color=btn.getAttribute('aria-pressed')==='true'?'#90e6cb':'#ffa993';
        follow.hidden=false;
      }
      current.observer?.disconnect();
      current.observer=new MutationObserver(status);
      current.observer.observe(btn,{childList:true,attributes:true,characterData:true,subtree:true});status();
    };
    bar.querySelector('strong').textContent=frame.title;
    document.body.classList.add('short-aberto');
    side.after(frame);
    side.querySelector('.ssm-clip[data-index="'+clip.index+'"]')?.classList.add('active');
    byId('ssm-back-btn').style.display='';
    setUrl(clip.id);
  }
  bar.addEventListener('click',e=>{
    const action=e.target.closest('[data-short]')?.dataset.short;
    if(action && active())active()[action]();
  });
  // O foco pode ficar no cartão logo após trocar de Short.
  window.addEventListener('keydown',e=>{
    if(!current||e.target.closest('input,select,textarea,dialog,[contenteditable=true]'))return;
    if(e.key==='Enter'||e.key==='Tab'||e.key==='Escape'||e.key===' '&&e.target.closest('button,[role=button]'))return;
    const api=active();
    e.stopImmediatePropagation();
    if(!api)return;
    if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='s'){e.preventDefault();api.save();return}
    if(!api.key(e))e.preventDefault();
  },true);
  // Os botões de outras páginas sempre se referem à aula.
  document.addEventListener('click',e=>{
    if(!current)return;
    if(e.target.closest('#kw-classic-bar .ke-tools,#kw-classic-bar .kw-icon')){
      const b=e.target.closest('button');
      if(!b)return;
      e.preventDefault();e.stopImmediatePropagation();
      const target=b.dataset.ke?'[data-ke="'+b.dataset.ke+'"]':'#kw-classic-bar .kw-icon';
      current.frame.contentDocument?.querySelector(target)?.click();
      return;
    }
    if(e.target.closest('.kw-modes button,#kw-classic-cuts,.ssm-actions button:not(#ssm-back-btn):not([data-mark]),.ssm-meta button,.ssm-clip button[data-prepare]')&&!leave()){
      e.preventDefault();e.stopImmediatePropagation();
    }
  },true);
  window.addEventListener('beforeunload',e=>{
    if(active()?.changed()){e.preventDefault();e.returnValue=true}
  });
  window.KlipeShortPane={show,leave,blocked,isOpen:()=>!!current};
  function restore(){
    const wanted=params.get('short');
    if(!wanted||KLIPE_REEL||params.get('aba')!=='shorts')return;
    const clip=panel._clips.find(c=>c.id===wanted);
    if(clip && panel._vertical(clip) && side.classList.contains('open'))panel._previewClip(clip.index);
  }
  ready(()=>{if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',restore,{once:true});else restore()});
})();
