/* Base de imagem local. Apenas importações registradas disparam uma troca.
   O registro de análise é separado do projeto e a escolha é salva pelo editor. */
window.KlipeBase=(()=>{
 'use strict';
 const byId=id=>document.getElementById(id);
 const state=()=>NLE.sm.getState(),project=()=>NLE.projectManager._getActiveSlug();
 async function ready(slug){
   const url='/api/base-camera';
   const response=await fetch(url,{headers:{'X-Projeto':slug},cache:'no-store'}).catch(()=>null);

   const data=await response?.json().catch(()=>null);
   if(data?.version!==1)throw Error('Servidor antigo. Salve o projeto e abra pelo atalho Iniciar Klipe.');
 }
 const hasHEVC=()=>!!document.createElement('video').canPlayType('video/mp4; codecs="hvc1.2.4.L153.B0"');
 const isDerived=src=>/(^|\/)base-camera-[a-f0-9]{24}\.mp4$/.test(src||'');
 let rows=[],slug='',token=0,timer,stamp='',uploading=false;
 const current=r=>r.role==='main'?state().videoSrc===r.output:state().autoBase?.[r.id]==='treated';
 const mapsTo=(r,path)=>[r.src,r.output].includes(path);
 function options(){
   const s=state();
   return rows.filter(r=>r.role!=='main'||mapsTo(r,s.videoSrc));
 }
 function find(src){return rows.find(r=>mapsTo(r,src))}
 function available(src){
   const r=find(src);
   if(!r||r.role==='main'||r.status!=='done')return src;
   return current(r)?r.output:r.src;
 }
 function name(src){return find(src)?.name}
 function clips(r){
   const s=state(),all=s.tracks.filter(t=>t.type==='video'||t.type==='broll');
   return all.flatMap(t=>t.clips.filter(c=>mapsTo(r,c.src)||(!c.src&&r.role==='main'&&t.type==='video')).map(c=>({t,c})));
 }
 function protectedGrade(r){
   const s=state(),cs=clips(r);
   if(r.role==='main'){
     if(!mapsTo(r,s.videoSrc))return 'A fonte foi trocada.';
     if(s.studioGrade&&!s.studioGrade.autoId)return 'Tratamento anterior preservado.';
     if(s.tracks.some(t=>t.type==='video'&&t.clips.some(c=>c.src&&!mapsTo(r,c.src))))return 'Fontes diferentes na V1. Confira os cortes.';
     if(s.videoNoise||Object.entries(s.colorCorrection||{}).some(([k,v])=>k!=='filterIntensity'&&v&&v!=='0'))return 'Ajustes manuais preservados.';
   }
   if(cs.some(({t})=>t.locked))return 'Faixa bloqueada.';
   if(cs.some(({c})=>c.cameraLut||c.lutLayers?.length||c.cameraGrade||c.colorNodes?.length||c.advancedGrade||c.colorCorrection||c.filterName))return 'Ajustes manuais preservados.';
   return '';
 }
 function swap(r,on,automatic=false){
   if(project()!==slug||NLE.shortsPanel?._clipMode||!r||r.status!=='done')return;
   const s=state(),main=r.role==='main',cs=clips(r);
   if(main&&!mapsTo(r,s.videoSrc))return;
   if(cs.some(({t})=>t.locked)){if(!automatic)NLE.showToast('Desbloqueie a faixa antes de alternar.',true);return}
   if(automatic&&(s.autoBase?.[r.id]||protectedGrade(r)||current(r)))return;
   const target=on?r.output:r.src;
   // Estado explícito para que Desfazer não religue a automação na próxima consulta.
   if(!s.autoBase?.[r.id])s.autoBase={...s.autoBase,[r.id]:current(r)?'treated':'original'};
   NLE.sm.pushUndo(['videoSrc','studioGrade','autoBase','availableBrolls']);
   s.autoBase={...s.autoBase,[r.id]:on?'treated':'original'};
   if(main){
     s.videoSrc=target;
     if(on&&r.info.profile==='Estúdio azul e âmbar'){
       s.studioGrade={autoId:r.id,originalSrc:r.src,treatedSrc:target,clips:[]};
     }else if(s.studioGrade?.autoId===r.id)delete s.studioGrade;
   }
   for(const {c} of cs)c.src=target;
   if(!main)s.availableBrolls=[...new Set([...(s.availableBrolls||[]).map(a=>typeof a==='string'?available(a):a),target])];
   NLE.sm.notify();NLE.syncPlayerFromState();NLE.renderer.renderAll();NLE.renderProperties();
   if(NLE.mediaLib?._currentTab==='media')NLE.mediaLib.render();
   paint();
   NLE.showToast((on?r.name+' · '+r.info.profile:'Original de '+r.name)+' · Salve para manter.');
 }
 function label(r){
   if(r.status!=='done')return r.status==='running'?r.message+' · '+r.progress+'%':r.message;
   return (current(r)?(r.info.profile==='Natural'?'Natural · cores vivas':r.info.profile):protectedGrade(r)||'Original')+' · '+r.info.signal+' · '+r.info.shots+(r.info.shots===1?' plano':' planos')+(r.info.reference?' · Referência da V1':'');
 }
 // A revisão abre a própria mídia, sem proxy, títulos, cortes ou efeitos do projeto.
 function inspect(r){
   if(!r||slug!==project())return;
   const dialog=document.createElement('dialog');
   dialog.id='base-inspecao';
   dialog.setAttribute('aria-label','Revisão da imagem limpa');
   dialog.style.cssText='margin:auto;box-sizing:border-box;padding:14px;width:94vw;max-width:94vw;background:#151922;color:#f0f4ff;border:1px solid #4d5668;border-radius:12px;font:14px/1.45 system-ui';
   dialog.innerHTML='<div style="display:flex;gap:9px;align-items:center;flex-wrap:wrap;margin-bottom:10px"><strong style="flex:1;overflow-wrap:anywhere"></strong>'+
     '<button type="button" data-compare-base>Ver original</button><button type="button" data-fit-base>Ajustar à janela</button><button type="button" data-play-base>Reproduzir</button><button type="button" data-close-base>Fechar</button></div>'+
     '<div data-window-base style="width:100%;height:64vh;overflow:auto;background:#080a0e;overscroll-behavior:contain"><video playsinline muted preload="auto" style="display:block;max-width:none;max-height:none;margin:auto"></video></div>'+
     '<div style="display:flex;gap:10px;align-items:center;margin:10px 0"><span data-state-base></span><input type="range" aria-label="Posição no vídeo" min="0" max="1" step="0.001" style="flex:1;min-width:70px"><span data-time-base></span></div>'+
     '<div style="font-size:12px;color:#c6d1e2">Confira exposição, pele, fios, mãos e fundo. Role a imagem a 100% para ver os detalhes. A comparação mantém a posição e o tempo.</div>';
   for(const b of dialog.querySelectorAll('button'))b.style.cssText='color:#f0f4ff;background:#2b374b;border:1px solid #4b5972;border-radius:6px;padding:7px 12px;font:inherit;cursor:pointer';
   const q=sel=>dialog.querySelector(sel),v=q('video'),port=q('[data-window-base]'),seek=q('input');
   let full=true,treated=true,at=Math.max(0,Number(state().playhead)||0),x=.5,y=.36,play=false;
   q('strong').textContent='Imagem limpa · '+r.name;
   NLE.preview?.pause?.();
   const remember=()=>{
     if(full&&v.videoWidth){x=(port.scrollLeft+port.clientWidth/2)/port.scrollWidth;y=(port.scrollTop+port.clientHeight/2)/port.scrollHeight}
   };
   const size=()=>{
     if(!v.videoWidth)return;
     const k=full?1/(window.devicePixelRatio||1):Math.min(port.clientWidth/v.videoWidth,port.clientHeight/v.videoHeight);
     v.style.width=v.videoWidth*k+'px';v.style.height=v.videoHeight*k+'px';
     v.style.marginTop=Math.max(0,(port.clientHeight-v.videoHeight*k)/2)+'px';
     port.scrollLeft=x*port.scrollWidth-port.clientWidth/2;
     port.scrollTop=y*port.scrollHeight-port.clientHeight/2;
     q('[data-state-base]').textContent=(treated?'Tratada':'Original')+(full?' · 100%':' · Ajustada');
   };
   const load=()=>{
     const src=treated?r.output:r.src;
     if(!src.startsWith('projects/'+slug+'/')||src.includes('..'))return;
     v.src='/'+src;v.muted=true;
     q('[data-compare-base]').textContent=treated?'Ver original':'Ver tratada';
   };
   v.onloadedmetadata=()=>{
     seek.max=String(v.duration||1);v.currentTime=Math.min(at,Math.max(0,v.duration-.05));size();
     if(play)v.play().catch(()=>{});
   };
   v.onplay=()=>{q('[data-play-base]').textContent='Pausar'};
   v.onpause=()=>{q('[data-play-base]').textContent='Reproduzir'};
   v.ontimeupdate=()=>{seek.value=String(v.currentTime);q('[data-time-base]').textContent=v.currentTime.toFixed(2)+' s'};
   v.onerror=()=>{q('[data-state-base]').textContent='Vídeo incompatível com a prévia deste navegador.'};
   q('[data-play-base]').onclick=()=>v.paused?v.play().catch(()=>{}):v.pause();
   q('[data-fit-base]').onclick=e=>{remember();full=!full;size();e.target.textContent=full?'Ajustar à janela':'Ver a 100%'};
   q('[data-compare-base]').onclick=()=>{remember();play=!v.paused;at=v.currentTime;treated=!treated;load()};
   seek.oninput=()=>{v.currentTime=Number(seek.value)};
   q('[data-close-base]').onclick=()=>dialog.close();
   dialog.onclose=()=>{window.removeEventListener('resize',size);v.pause();v.removeAttribute('src');v.load();dialog.remove()};
   document.body.append(dialog);dialog.showModal();window.addEventListener('resize',size);load();
 }
 function paint(){
   const wrap=byId('base-tomadas');if(!wrap||!slug)return;
   const items=options(),running=items.filter(r=>['pending','running'].includes(r.status));
   const unknown=items.filter(r=>r.status==='review'||(r.status==='done'&&!current(r)&&!state().autoBase?.[r.id]));
   const count=items.filter(r=>r.status==='done'&&current(r)).length;
   byId('base-resumo').style.opacity='0.95';
   byId('base-resumo').textContent=uploading?'Importando…':running.length?'Tratando '+running.length+' · '+(running.find(r=>r.progress)?.progress||0)+'%':unknown.length?'Revisar '+unknown.length:items.length?count+' de '+items.length+' com ajuste':'Automática';
   const visible=document.querySelector('[data-base-clip] div');
   const main=items.find(r=>r.role==='main');
   if(visible&&main)visible.textContent=label(main);
   wrap.replaceChildren();
   for(const r of items){
     const box=document.createElement('div'),strong=document.createElement('strong'),p=document.createElement('div');
     box.style.cssText='padding:7px 0;border-top:1px solid var(--border,#383a44);overflow-wrap:anywhere';
     strong.textContent=(r.role==='main'?'V1 · ':'')+r.name;
     p.textContent=label(r);
     box.append(strong,p);
     if(r.status==='done'){
       const btn=document.createElement('button');
       btn.type='button';btn.className='ml-header-btn';btn.style.cssText='margin:5px 0 0;min-height:24px';
       btn.textContent=current(r)?'Voltar ao original':'Usar tratamento';
       btn.onclick=()=>swap(r,!current(r));box.append(btn);
       const view=btn.cloneNode(false);view.dataset.revisar='';view.textContent='Conferir a 100%';
       view.style.marginLeft='5px';view.onclick=()=>inspect(r);box.append(view);
     }
     wrap.append(box);
   }
   stamp=state().videoSrc+JSON.stringify(state().autoBase);
 }
 function panel(host,src){
   const r=find(src);
   if(!r||!host)return false;
   if(host.querySelector('[data-base-clip]'))return true;
   const el=document.createElement('section');
   el.dataset.baseClip='';el.style.cssText='font-size:11px;line-height:1.55;padding:9px 0;overflow-wrap:anywhere';
   const title=document.createElement('strong');title.textContent='Base de imagem · '+r.name;
   const msg=document.createElement('div');msg.textContent=label(r);el.append(title,msg);
   if(r.status==='done'){
     const btn=document.createElement('button');btn.className='prop-btn accent';btn.type='button';
     btn.textContent=current(r)?'Voltar ao original':'Usar tratamento';btn.onclick=()=>swap(r,!current(r));el.append(btn);
   }
   host.prepend(el);
   return true;
 }
 async function watch(){
   clearTimeout(timer);
   const mine=++token,here=project();
   if(!here)return;
   if(NLE.shortsPanel?._clipMode){timer=setTimeout(watch,2000);return}
   if(slug!==here){rows=[];slug=here}
   try{
     const res=await fetch('/api/base-camera?slug='+encodeURIComponent(here),{cache:'no-store'});
     const data=await res.json();
     if(mine!==token||here!==project())return;
     if(!res.ok||!Array.isArray(data.cameras))throw Error('Servidor desatualizado');
     if(NLE.shortsPanel?._clipMode){timer=setTimeout(watch,2000);return}
     const seen=new Set(rows.filter(r=>r.status!=='pending'&&r.status!=='running').map(r=>r.id));
     rows=data.cameras;
     for(const r of options()){
       if(r.status==='done'&&!seen.has(r.id))swap(r,true,true);
       if(r.status==='review'&&!seen.has(r.id))NLE.showToast(r.name+' · '+r.message,true);
     }
     paint();
     if(rows.some(r=>r.status==='pending'||r.status==='running'))timer=setTimeout(watch,1250);
     else if(rows.length){
       if(NLE.mediaLib?._currentTab==='media')NLE.mediaLib.render();
       NLE.renderProperties();
     }
   }catch(err){
     if(mine===token&&byId('base-resumo')){
       byId('base-resumo').textContent='Aguardando conexão';
       timer=setTimeout(watch,5000);
     }
   }
 }
 async function add(files){
   if(!files?.length||uploading||!project())return;
   const here=project();uploading=true;paint();
   try{
     for(const f of files){
       if(project()!==here)return;
       const v=await NLE.projectManager._uploadVideo(here,f,()=>{},true);
       if(here!==project())return;
       const s=state();s.availableBrolls=[...new Set([...(s.availableBrolls||[]),v.videoSrc])];
       NLE.mediaLib.render();watch();
     }
   }catch(e){NLE.showToast('Falha ao importar câmera. '+e.message,true)}
   finally{uploading=false;watch()}
 }
 async function more(slug,files){
   const errors=[];
   for(const f of Array.from(files||[]).slice(1)){
     try{await NLE.projectManager._uploadVideo(slug,f,()=>{},true)}
     catch(e){errors.push(f.name+' · '+e.message)}
   }
   if(errors.length)window.alert('Confira as câmeras que não entraram no projeto.\n'+errors.join('\n'));
 }
 function visibility(){
   const el=byId('base-caixa');
   if(el)el.hidden=!project()||NLE.mediaLib._currentTab!=='media'||NLE.mediaLib._mediaSubtab==='cena';
 }
 function boot(){
   const header=document.querySelector('#media-lib .ml-header');
   if(!header||byId('base-caixa'))return;
   const el=document.createElement('details');el.id='base-caixa';
   el.style.cssText='margin:0 8px 6px;flex:none;font-size:11px;line-height:1.48;border:1px solid var(--border,#353846);border-radius:7px;background:var(--s2,#1e222c);color:var(--text,#e3e7f0)';
   el.innerHTML='<summary style="padding:8px;cursor:pointer;font-weight:600">Base de imagem <span id="base-resumo" role="status" style="float:right;color:var(--text,#d3e6ff)">Automática</span></summary>'+
     '<div style="padding:0 8px 8px;max-height:34vh;overflow:auto"><div id="base-tomadas"></div>'+
     '<button type="button" id="base-mais" class="ml-header-btn">+ Câmera</button><input type="file" accept="video/*" multiple hidden id="base-arquivos">'+
     '<p style="margin:6px 0 0;opacity:.86">Primeiro a base, depois os enfeites. Confira luz e contraste, cores entre as câmeras, ruído e nitidez. Reveja a 100% e em movimento antes de acrescentar títulos e efeitos. Salve para manter sua escolha.</p></div>';
   header.after(el);visibility();
   byId('base-mais').onclick=()=>byId('base-arquivos').click();
   byId('base-arquivos').onchange=e=>{const files=Array.from(e.target.files);e.target.value='';add(files)};
   NLE.sm.subscribe(()=>{
     if(!rows.length||NLE.shortsPanel?._clipMode)return;
     if(stamp!==state().videoSrc+JSON.stringify(state().autoBase)){
       paint();if(NLE.mediaLib._currentTab==='media')NLE.mediaLib.render();
     }
   });
   watch();
 }
 window.addEventListener('klipe:editor-ready',boot,{once:true});
 return {watch,ready,visibility,more,available,hasHEVC,isDerived,name,panel};
})();
