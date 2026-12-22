/* Classic workspace controls; preferences never modify project data. */
(function () {
  'use strict';
  const KEY = 'klipe.workspace.v1';
  function normalize(value) {
    return {mode: value && value.mode === 'review' ? 'review' : 'edit', enabled: false};
  }
  function reviewHeight(height) {
    return Math.min(Math.max(180, height - 270), Math.max(180, height * 0.78));
  }
  if (typeof module !== 'undefined' && module.exports) module.exports = {normalize, reviewHeight};
  if (typeof document === 'undefined') return;

  const $ = id => document.getElementById(id);
  const toolbar = document.querySelector('.toolbar.topbar-cc');
  if (!toolbar || !$('main-area')) return;
  let stored;
  try { stored = JSON.parse(localStorage.getItem(KEY)); } catch (_) { /* Storage is optional. */ }
  const embeddedShort=window!==parent && new URLSearchParams(location.search).get('painel')==='short';
  let prefs = normalize(embeddedShort?null:stored);
  let editHeight = null, resizeFrame = 0;
  function remember() {
    if(embeddedShort)return;
    try { localStorage.setItem(KEY, JSON.stringify(prefs)); } catch (_) { /* Storage is optional. */ }
  }
  function resize() {
    cancelAnimationFrame(resizeFrame);
    resizeFrame = requestAnimationFrame(() => {
      if (typeof NLE !== 'undefined' && NLE.renderer) NLE.resizeTimeline();
    });
  }
  function button(label, action, icon) {
    const el = document.createElement('button');
    el.type = 'button'; el.title = label; el.setAttribute('aria-label', label);
    if (icon) {
      el.className = 'kw-icon';
      const img = document.createElement('img');
      img.src = '/vendor/lucide/' + icon + '.svg'; img.alt = ''; img.width = img.height = 16;
      el.append(img);
    } else el.textContent = label;
    el.addEventListener('click', async () => {
      try { await action(); }
      catch (error) { if (typeof NLE !== 'undefined') NLE.showToast(error.message, true); }
    });
    return el;
  }
  const bar = document.createElement('div'); bar.id = 'kw-classic-bar';
  const modes = document.createElement('div'); modes.className = 'kw-modes';
  modes.setAttribute('role', 'group'); modes.setAttribute('aria-label', 'Espa\u00e7o de trabalho');
  const edit = button('Edi\u00e7\u00e3o', () => setMode('edit'));
  const review = button('Revis\u00e3o', () => setMode('review'));
  const cuts = button('MP4 prontos', () => setMode('cuts'));
  cuts.id = 'kw-classic-cuts';
  cuts.disabled = true;
  const viewer = window.KlipeCortes.create(() => setMode('edit'));
  edit.id = 'kw-classic-edit'; review.id = 'kw-classic-review';
  const full = button('Preview em tela cheia', fullscreen, 'maximize');
  const shorts=button('Shorts',()=>{
    if(prefs.mode!=='edit'||NLE._pagina==='cut') setMode('edit');
    NLE.shortsPanel.toggleSidebar();
    resize();
  });
  shorts.id='kw-shorts';
  shorts.disabled=true;
  const color=button('Cor',()=>setMode('cor'));
  color.id='kw-color';color.disabled=true;
  const mix=button('Áudio',()=>setMode('audio'));
  mix.id='kw-audio';mix.disabled=true;
  const cut=button('Corte',()=>{if(NLE._pagina!=='cut'){setMode('edit');NLE.irParaPagina('cut')}});
  cut.id='kw-cut';cut.disabled=true;
  const fusion=button('Fusion',()=>setMode('fusion'));
  fusion.id='kw-fusion';fusion.disabled=true;
  modes.append(cut,edit,fusion,color,mix,review,shorts);
  function reflectCut(){
    const raw=document.body.classList.contains('pagina-cut');
    cut.setAttribute('aria-pressed',String(raw));
    if(raw)edit.setAttribute('aria-pressed','false');
    if(!raw&&prefs.mode==='edit'&&!$('shorts-sidebar-main')?.classList.contains('open'))edit.setAttribute('aria-pressed','true');
    const u=new URL(location.href);
    if(raw)u.searchParams.set('aba','corte');
    else if(u.searchParams.get('aba')==='corte')u.searchParams.delete('aba');
    if(u.href!==location.href)history.replaceState(history.state,'',u);
  }
  let lastRaw=false;
  cut.setAttribute('aria-pressed','false');
  new MutationObserver(()=>{
    const raw=document.body.classList.contains('pagina-cut');
    if(raw!==lastRaw){lastRaw=raw;reflectCut()}
  }).observe(document.body,{attributes:true,attributeFilter:['class']});
   bar.append(modes, full); toolbar.after(bar);
  $('shorts-sidebar-main')?.querySelector('.ssm-header')?.append(cuts);
  function syncShorts() {
    const open = $('shorts-sidebar-main')?.classList.contains('open') || false;
    edit.setAttribute('aria-pressed', String(!open && prefs.mode === 'edit'&&!document.body.classList.contains('pagina-cut')));
    shorts.setAttribute('aria-pressed', String(open));
    const current = new URL(location.href);
    if (open) current.searchParams.set('aba', 'shorts');
    else if (current.searchParams.get('aba') === 'shorts') current.searchParams.delete('aba');
    else return;
    if (current.href !== location.href) history.replaceState(history.state, '', current);
  }
  const sidebar = $('shorts-sidebar-main');
  if (sidebar) new MutationObserver(syncShorts).observe(sidebar, {attributes: true, attributeFilter: ['class']});
  window.dispatchEvent(new Event('klipe:workspace'));

  function apply() {
    color.setAttribute('aria-pressed',String(prefs.mode==='cor'));
    if(prefs.mode==='cor') window.KlipeColor.open();
    else window.KlipeColor.close();
    mix.setAttribute('aria-pressed',String(prefs.mode==='audio'));
    window.KlipeAudio?.show(prefs.mode==='audio');
    fusion.setAttribute('aria-pressed',String(prefs.mode==='fusion'));
    window.KlipeFusion.show(prefs.mode==='fusion');
    const reviewing = prefs.mode === 'review';
    edit.setAttribute('aria-pressed', String(prefs.mode === 'edit' && !document.body.classList.contains('pagina-cut') && !$('shorts-sidebar-main')?.classList.contains('open')));
    review.setAttribute('aria-pressed', String(reviewing));
    cuts.setAttribute('aria-pressed', String(prefs.mode === 'cuts'));
    document.body.classList.toggle('kw-classic-review', reviewing);
    if (reviewing) {
      if (editHeight === null) editHeight = $('main-area').style.height;
      $('main-area').style.height = reviewHeight(innerHeight) + 'px';
    } else if (editHeight !== null) {
      $('main-area').style.height = editHeight; editHeight = null;
    }
    resize();
  }
  function setMode(mode) {
    if(NLE._pagina==='cut')NLE.irParaPagina('edit');
    if ($('shorts-sidebar-main')?.classList.contains('open') && NLE.shortsPanel.toggleSidebar()===false)return;
    if (mode === 'cuts') {
      if (prefs.mode === 'cuts' || cuts.disabled) return;
      viewer.open();
      prefs = {...prefs, mode};
    } else {
      if (prefs.mode === 'cuts') viewer.close();
      prefs = ['cor','audio','fusion'].includes(mode)?{mode,enabled:false}:normalize({mode});
      remember();
    }
    apply();
    const current = new URL(location.href);
    if (mode === 'cuts') current.searchParams.set('aba', 'cortes');
    else if(['cor','audio','fusion'].includes(mode)) current.searchParams.set('aba',mode);
    else if(['cor','audio','fusion','cortes','corte'].includes(current.searchParams.get('aba'))) current.searchParams.delete('aba');
    history.replaceState(history.state, '', current);
  }
  async function fullscreen() {
    if (document.fullscreenElement) await document.exitFullscreen();
    else if ($('preview-column').requestFullscreen) await $('preview-column').requestFullscreen();
    else throw new Error('Tela cheia indisponivel nesta janela. Use o modo Revisao.');
  }
  document.addEventListener('fullscreenchange', () => {
    const active = document.fullscreenElement === $('preview-column');
    full.querySelector('img').src = '/vendor/lucide/' + (active ? 'minimize' : 'maximize') + '.svg';
    full.title = active ? 'Sair da tela cheia' : 'Preview em tela cheia';
    full.setAttribute('aria-label', full.title); resize();
  });
  // Retire saved desktop preferences and old links without reloading the editor.
  const url = new URL(location.href);
  if (url.searchParams.has('workspace')) {
    url.searchParams.delete('workspace'); history.replaceState(history.state, '', url);
  }
  window.addEventListener('resize', apply);
  window.KlipeWorkspace = {reset: () => setMode('edit'), getState: () => ({...prefs})};
  remember(); apply();
  function ready() {
    // A configuracao em cache pode terminar antes dos scripts do editor.
    if(document.readyState==='loading'){
      document.addEventListener('DOMContentLoaded',ready,{once:true});return;
    }
    shorts.disabled = false;
    color.disabled=false;
    mix.disabled=false;fusion.disabled=false;cut.disabled=false;
    if(url.searchParams.get('aba')==='fusion')setMode('fusion');
    if(url.searchParams.get('aba')==='corte')cut.click();
    if(url.searchParams.get('aba')==='audio')setMode('audio');
    if(url.searchParams.get('aba')==='cor') setMode('cor');
    cuts.disabled = false;
    if (url.searchParams.get('aba') === 'cortes') setMode('cuts');
    else if (url.searchParams.get('aba') === 'shorts' && !sidebar?.classList.contains('open')) shorts.click();
  }
  if (typeof NLE !== 'undefined' && NLE.preview?.canvas) ready();
  else window.addEventListener('klipe:editor-ready', ready, {once:true});
})();
