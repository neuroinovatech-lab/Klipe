(() => {
'use strict';
function command(data){
 const [status,note,value]=data;
 if((status&240)!==144||!value)return null;
 return ['home','play','prev','next'][note-60]||null;
}
if(typeof document==='undefined'){module.exports={command};return}
if(!PROJETO)return;
const $=s=>document.getElementById('kd-'+s);
const parent=document.querySelector('button[title="Render Video"]');
if(!parent)return;
const btn=document.createElement('button');
btn.className='tb-btn';btn.id='kd-open';btn.textContent='Entrega';parent.before(btn);
const panel=document.createElement('aside');
panel.id='kd-panel';panel.hidden=true;
panel.innerHTML='<header><strong>Entrega</strong><button id="kd-close" aria-label="Fechar entrega">×</button></header>'+
 '<div class="kd-screen"><canvas id="kd-image" width="640" height="360"></canvas><small id="kd-time"></small></div>'+
 '<div class="kd-row"><button id="kd-clean">Monitor limpo ↗</button><button id="kd-midi">Conectar MIDI</button></div>'+
 '<div class="kd-row"><button data-cmd="home" title="Nota MIDI 60">Início</button><button data-cmd="prev" title="Nota MIDI 62">−1 q</button><button data-cmd="play" title="Nota MIDI 61">Play / pausa</button><button data-cmd="next" title="Nota MIDI 63">+1 q</button></div><p id="kd-notice"></p>'+
 '<nav><button data-tab="video">Vídeo</button><button data-tab="color">Cor</button><button data-tab="audio">Áudio</button><button data-tab="pack">Pacote</button></nav>'+
 '<div id="kd-state" role="status"></div><small id="kd-quality"></small>'+
 '<section id="kd-exchange"><details><summary style="cursor:pointer;padding:8px 0">Intercâmbio com o Resolve</summary><p>Exporta a montagem salva. Confira máscaras, cor, áudio adicional e efeitos no destino.</p><button id="kd-xml">Gerar FCPXML</button><output id="kd-response" style="overflow-wrap:anywhere"></output></details></section>'+
 '<section id="kd-video"><b>Master + revisão</b><p>MOV ProRes 422 HQ · 10 bits · PCM 24 bits<br>MP4 H.264 · até 1280 px de largura · AAC</p>'+
 '<button data-job="master">Gerar master e revisão</button><button id="kd-compare" hidden>Comparar quadro com o MP4</button><output id="kd-diff"></output><p>A entrega usa a montagem salva. Fontes de 8 bits mantêm o detalhe de origem.</p><details><summary style="cursor:pointer;margin:8px 0">Ruído temporal · GPU</summary><p>Filtra o master já composto, incluindo letreiros. A esquerda mostra o original e a direita mostra o ajuste.</p><label>Intensidade (%)<input id="kd-denoise" type="number" value="55" min="1" max="100" step="1"></label><button data-job="testnr">Comparar 4 s no cursor</button><button data-job="temporal">Exportar cópia ProRes 10 bits</button><p>Precisa de OpenGL 3.3. Mantém o master e o áudio originais.</p></details><button data-job="levels">Normalizar níveis da prévia</button><p id="kd-levels">Para MP4 SDR de faixa completa com sombras escuras no navegador. Gera cópias locais só para exibição.</p></section>'+
 '<section id="kd-color" hidden><b>Prova HDR</b><p>Master SDR interpretado como Rec.709 → ACEScg → Rec.2100 PQ · 1.000 nits. A tela acima continua em SDR.</p><button data-job="pq">Gerar prova PQ de 10 bits</button>'+
 '<b>Revelar foto RAW</b><p>Coloque um DNG, NEF, ARW, CR2 ou CR3 na pasta do projeto. Gera TIFF linear ACEScg e provas SDR e PQ.</p><select id="kd-raw" aria-label="Negativo digital"></select><button data-job="raw">Revelar negativo</button></section>'+
 '<section id="kd-audio" hidden><b>Volume do programa</b><p>Mix completo do master · alvo −16 LUFS · teto −1,5 dBTP. O ganho fixo preserva a dinâmica e prioriza o teto.</p><button data-job="loudness">Medir programa</button> <button data-job="levelmix">Gerar WAV nivelado</button><hr><b>Mixagem 5.1.2</b><p>WAV de 8 canais · PCM 24 bits · 48 kHz</p><label>Mix do master<select id="kd-mode"><option value="stereo">Estéreo frontal · L e R</option><option value="center">Central · somar L e R em mono</option></select></label>'+
 '<label>Faixa adicional desde o início<select id="kd-extra"></select></label><div id="kd-route"><label>Canal de destino<select id="kd-channel"><option value="SL">Surround esquerdo</option><option value="SR">Surround direito</option><option value="TFL">Teto esquerdo</option><option value="TFR">Teto direito</option><option value="FL">Frontal esquerdo</option><option value="FR">Frontal direito</option><option value="FC">Centro</option><option value="LFE">Subgrave</option></select></label><label>Ganho (dB)<input id="kd-gain" type="number" value="-9" min="-60" max="0"></label></div><p>Canais sem sinal ficam em silêncio. A prévia do editor continua estéreo.</p><button data-job="audio">Exportar WAV 5.1.2</button></section>'+
 '<section id="kd-pack" hidden><b>Projeto portátil</b><p>ZIP local com a montagem salva e um manifesto SHA-256. Leva apenas mídias referenciadas. Confira as fontes do texto no destino.</p><button data-job="pack">Empacotar com mídia</button><button data-job="offline">Somente projeto e referências</button><p>Nenhum envio externo. Extraia em uma pasta vazia e leia o arquivo LEIA-ME.</p></section>'+
 '<footer id="kd-files"></footer>';
document.getElementById('main-area').prepend(panel);
const buttons=s=>[...panel.querySelectorAll(s)];
const note=t=>$('notice').textContent=t;
let monitor,display,midi,player,model,tab='video',timer,serial=0;
$('xml').onclick=async()=>{
 const live=NLE.liveSync;
 if(!model||live.conflicted||live.fingerprint()!==live.savedFingerprint||live.revision!==model.revision){
    $('response').textContent='Salve a montagem e reabra Entrega.';return;
 }
 $('xml').disabled=true;
 try{
   const r=await fetch('/api/export-davinci',{method:'POST',headers:{'X-Config-Revision':model.revision}});
   const res=await r.json();
   $('response').textContent=res.ok?[res.path,...res.warnings].join(' · '):res.error;
 }catch{$('response').textContent='Falha ao exportar XML.'}
 finally{$('xml').disabled=false}
};
let lastMeasure=-Infinity;
function paint(canvas,t){
 const inline=!panel.hidden;
 if(!inline&&(!monitor||monitor.closed)){detach();return}
 if(inline){
   const v=$('image');v.getContext('2d').drawImage(canvas,0,0,v.width,v.height);
   $('time').textContent=KlipeEdit.code(t,NLE.sm.getState().fps);
   if(performance.now()-lastMeasure>350||!player?.tocando){
     lastMeasure=performance.now();
     const video=player?.video,q=video?.getVideoPlaybackQuality?.();
     $('quality').textContent=video?.videoWidth?'Base '+video.videoWidth+' × '+video.videoHeight+(q?' · '+q.droppedVideoFrames+' de '+q.totalVideoFrames+' quadros perdidos no decodificador':''):'';
   }
 }
 if(monitor&&!monitor.closed&&display){
   if(display.width!==canvas.width||display.height!==canvas.height){display.width=canvas.width;display.height=canvas.height}
   display.getContext('2d').drawImage(canvas,0,0);
 }
}
function attach(){
 const p=NLE.preview?.p;if(!p)return;
 if(player!==p)detach();
 player=p;p.onCleanFrame=paint;
 const v=$('image');v.height=Math.round(v.width*p.canvas.height/p.canvas.width);
 p.desenhar();
}
function detach(){if(player?.onCleanFrame===paint)delete player.onCleanFrame;player=null}
function transport(cmd){
 if(!NLE.preview.ready)return;
 if(cmd==='play')NLE.preview.togglePlay();
 if(cmd==='home'){NLE.preview.pause();NLE.preview.seekTo(0)}
 if(cmd==='prev'||cmd==='next')NLE.preview.stepFrame(cmd==='next'?1:-1);
}
for(const b of buttons('[data-cmd]'))b.onclick=()=>transport(b.dataset.cmd);
$('clean').onclick=()=>{
 if(monitor&&!monitor.closed){monitor.focus();return}
 monitor=window.open('about:blank','_blank','popup,width=960,height=540');
 if(!monitor)return note('Janela bloqueada. Use a tela cheia do monitor do Klipe.');
 const d=monitor.document;d.title='Klipe · Monitor limpo';
 d.body.style='background:black;margin:0;overflow:hidden';
 display=d.createElement('canvas');display.style='width:100vw;height:100vh;object-fit:contain';d.body.append(display);
 display.ondblclick=()=>d.fullscreenElement?d.exitFullscreen():display.requestFullscreen();
 monitor.onpagehide=()=>{display=null;if(panel.hidden)detach()};
 note('Mova a janela para a segunda tela. Dois cliques alternam a tela cheia.');attach();
};
function disconnect(){
 if(!midi)return;
 for(const input of midi.inputs.values())input.onmidimessage=null;
 midi.onstatechange=null;midi=null;$('midi').textContent='Conectar MIDI';note('');
}
$('midi').onclick=async()=>{
 if(midi)return disconnect();
 try{
   if(!navigator.requestMIDIAccess)return note('Web MIDI indisponível neste navegador.');
   const access=await navigator.requestMIDIAccess({sysex:false});
   if(panel.hidden)return;
   midi=access;
   const wire=()=>{
     for(const input of midi.inputs.values())input.onmidimessage=ev=>transport(command(ev.data));
     $('midi').textContent='Desligar MIDI';
     note(midi.inputs.size+' entradas MIDI · 60 início · 61 play · 62 e 63 quadro anterior e seguinte.');
   };
   midi.onstatechange=wire;wire();
 }catch{note('Não foi possível conectar o controlador MIDI.')}
};
const names={temporal:'ProRes temporal',testnr:'Comparação temporal',loudness:'Medição',levelmix:'Mix nivelado',levels:'Normalização da prévia',master:'Master e revisão',pq:'Prova HDR',audio:'Áudio 5.1.2',raw:'Foto RAW',pack:'Projeto portátil',offline:'Projeto sem mídia'};
const safe=/^(Temporal\.mov|Comparar\.mp4|Niveis\.json|Mix-nivelado\.wav|Master\.mov|Revisao\.mp4|Mix-512\.wav|Prova-PQ\.mp4|Projeto\.zip|ACEScg\.tif|Rec709\.tif|Rec2100-PQ\.tif|entrega\.json)$/;
async function api(action,args={}){
 const r=await fetch('/api/entrega',{method:'POST',headers:{'Content-Type':'application/json','X-Klipe-Delivery':'1'},body:JSON.stringify({action,...args})});
 if(!r.ok&&r.status===403)throw Error('Use a montagem principal do projeto local.');
 const data=await r.json();if(data.error)throw Error(data.error);return data;
}
function pick(id,items,fallback){
 const el=$(id),old=el.value;
 el.replaceChildren(...items.map(n=>new Option(n,n)));
 if(fallback)el.prepend(new Option(fallback,''));
 if(items.includes(old)||fallback&&!old)el.value=old;
}
const master=()=>model?.results.find(m=>m.action==='master');
function sample(source,w,h){
 const c=document.createElement('canvas');c.width=w;c.height=h;
 const ctx=c.getContext('2d');ctx.imageSmoothingQuality='high';
 ctx.drawImage(source,0,0,w,h);
 return ctx.getImageData(0,0,w,h).data;
}
function delta(a,b){
 let sum=0;
 for(let i=0;i<a.length;i++)if(i%4!==3)sum+=Math.abs(a[i]-b[i]);
 return (sum/(a.length*.75)).toFixed(2);
}
function proof(a,b,p,w,h){
 const pair=document.createElement('div');
 pair.style.cssText='display:flex;gap:6px;margin-top:8px';
 const mean=x=>Math.round(x.reduce((s,v,i)=>i%4===3?s:s+v,0)/(x.length*.75));
 for(const [label,data] of [['Prévia',a],['MP4',b]]){
   const item=document.createElement('div'),pic=document.createElement('canvas');
   item.style.cssText='flex:1;min-width:0';
   pic.width=w;pic.height=h;pic.style.cssText='width:100%;display:block';
   pic.getContext('2d').putImageData(new ImageData(data,w,h),0,0);
   item.append(pic,label+' · média '+mean(data));pair.append(item);
 }
 $('diff').append(pair);
 if(p.video?.readyState>=2){
   const src=sample(p.video,w,h);
   const diag=document.createElement('small');
   diag.textContent='Base · '+(p.video.currentSrc.includes('/levels-')?'níveis normalizados':'original')+' · média '+mean(src);
   $('diff').append(diag);
 }
}
$('compare').onclick=async()=>{
 const result=$('diff'),m=master(),p=NLE.preview.p;
 if(!m||!p||!NLE.preview.ready)return;
 const live=NLE.liveSync;
 if(live.revision!==model.revision||live.fingerprint()!==live.savedFingerprint){
   result.textContent='O MP4 é de outra montagem.';return;
 }
 NLE.preview.pause();
 const fps=NLE.sm.getState().fps;
 const frame=Math.max(0,Math.min(m.frames-1,Math.floor(p.t*fps+1e-6)));
 const v=document.createElement('video');v.muted=true;v.playsInline=true;
 $('compare').disabled=true;result.textContent='Alinhando o mesmo quadro…';
 let timeout;
 try{
   await new Promise((resolve,reject)=>{
    timeout=setTimeout(reject,12000);v.onerror=reject;v.onseeked=resolve;
    v.onloadedmetadata=()=>{v.currentTime=(frame+.5)/fps};
    v.src='/projects/'+encodeURIComponent(PROJETO)+'/renders/'+m.id+'/Revisao.mp4';
   });
   if(p.video?.seeking||NLE.preview.playing||Math.abs(p.t*fps-frame)>1.01)throw Error();
   p.desenhar();
   const scale=160/Math.max(p.canvas.width,p.canvas.height);
   const w=Math.max(1,Math.round(p.canvas.width*scale)),h=Math.max(1,Math.round(p.canvas.height*scale));
   const a=sample(p.canvas,w,h),b=sample($('image'),w,h),c=sample(v,w,h);
   result.textContent='Quadro '+frame+' · diferença média RGB em 255 · monitor interno '+delta(a,b)+' · MP4 '+delta(a,c);
   proof(a,c,p,w,h);
 }catch{result.textContent='Pause em um quadro estável e repita a comparação.'}
 finally{clearTimeout(timeout);v.removeAttribute('src');v.load();$('compare').disabled=false}
};
function draw(){
 $('exchange').hidden=tab!=='video';
 const busy=model.job?.running;
 const levels=model.results.find(r=>r.action==='levels');
 if(levels){
   const count=Object.keys(levels.copies).length;
   const active=Object.values(NLE.preview.p?.previewSources||{}).some(url=>url.includes('/'+levels.id+'/'));
   $('levels').textContent=count?(count===1?'Uma cópia de prévia. ':count+' cópias de prévia. ')+(active?'Níveis normalizados. Render com originais.':'Reabra o projeto para usar as cópias.'):'Nenhum MP4 de faixa completa compatível nesta montagem.';
 }
 $('compare').hidden=!master();
 $('denoise').closest('details').title=master()?'':'Gere um master antes da comparação.';
 for(const b of buttons('[data-tab]')){
   $(b.dataset.tab).hidden=b.dataset.tab!==tab;
   b.setAttribute('aria-pressed',String(b.dataset.tab===tab));
 }
 for(const b of buttons('[data-job]'))b.disabled=busy||(['pq','audio','loudness','levelmix','temporal','testnr'].includes(b.dataset.job)&&!master())||(b.dataset.job==='raw'&&!$('raw').value);
 $('route').hidden=!$('extra').value;
 const state=$('state');
 state.textContent=busy?names[model.job.action]+' em andamento…':model.job?.error||(!master()&&['color','audio'].includes(tab)?'Gere o master em Vídeo para exportar o áudio ou a prova PQ.':'Versão salva · '+model.revision.slice(0,8));
 state.classList.toggle('error',!!model.job?.error);
 $('files').replaceChildren();
 for(const entry of model.results.filter(x=>({master:'video',temporal:'video',testnr:'video',pq:'color',raw:'color',audio:'audio',loudness:'audio',levelmix:'audio',pack:'pack',offline:'pack'})[x.action]===tab).slice(0,4)){
    const block=document.createElement('div');
    if(!/^entrega-[a-f0-9]{12}$/.test(entry.id))continue;
    const label=document.createElement('p');label.textContent=names[entry.action]+' · '+new Date(entry.time).toLocaleTimeString('pt-BR');
    if(entry.checked)label.textContent+=' · '+entry.checked+' verificados · '+entry.omitted+' omitidos';
    if(entry.fonts?.length)label.textContent+=' · Confira fontes: '+entry.fonts.join(', ');
    block.append(label);
    if(entry.temporal){
      const data=entry.temporal,info=document.createElement('p');
      info.textContent=data.renderer+' · '+data.strength+'% · '+data.frames+' quadros'+(entry.action==='testnr'?' · Original | Filtrado':'');
      block.append(info);
    }
    if(entry.meter){
      for(const k of ['input','output']){
        const m=entry.meter[k];if(!m)continue;
        const row=document.createElement('p');
        row.textContent=(k==='input'?'Master':'WAV')+' · '+(m.lufs??'−∞')+' LUFS · '+(m.dbtp??'−∞')+' dBTP · '+m.lra+' LU de faixa dinâmica';
        if(m.dbtp!=null&&m.dbtp>entry.meter.ceilingDBTP)row.style.color='#ffb471';
        if(k==='input'&&m.gain!=null)row.textContent+=' · Ganho '+(m.gain>0?'+':'')+m.gain+' dB';
        block.append(row);
      }
    }
    for(const f of [...Object.keys(entry.files),'entrega.json']){
      if(!safe.test(f))continue;
      const a=document.createElement('a');a.textContent=f;a.href='/projects/'+encodeURIComponent(PROJETO)+'/renders/'+entry.id+'/'+f;
      a.download=f;block.append(a);
      if(f==='Revisao.mp4'||f==='Comparar.mp4'){const v=document.createElement('video');v.controls=true;v.preload='metadata';v.src=a.href;block.append(v)}
    }
    $('files').append(block);
 }
}
async function refresh(){
 clearTimeout(timer);const token=++serial;
 if(!model){
   $('state').textContent='Lendo versão salva…';
   buttons('[data-job]').forEach(x=>x.disabled=true);
 }
 try{
   const data=await api('list');
   if(panel.hidden||token!==serial)return;
   model=data;
   pick('extra',data.sources.filter(s=>/\.(wav|flac|mp3|m4a)$/i.test(s)),'Sem faixa adicional');
   pick('raw',data.sources.filter(s=>/\.(dng|arw|nef|cr2|cr3)$/i.test(s)));
   draw();
   if(data.job?.running)timer=setTimeout(refresh,1200);
 }catch(e){$('state').textContent=e.message}
}
$('extra').onchange=()=>{ $('route').hidden=!$('extra').value };
for(const b of buttons('[data-tab]'))b.onclick=()=>{tab=b.dataset.tab;if(model)draw();else refresh()};
for(const b of buttons('[data-job]'))b.onclick=async()=>{
 const live=NLE.liveSync;
 if(!model||live.conflicted||live.fingerprint()!==live.savedFingerprint||live.revision!==model.revision){
    $('state').textContent='Salve a montagem e reabra Entrega antes de exportar.';return;
 }
 const action=b.dataset.job;
 if(['testnr','temporal'].includes(action)){
   if(!$('denoise').reportValidity()||!$('denoise').value){$('state').textContent='Escolha de 1 a 100%.';return}
   if(action==='testnr')NLE.preview.pause();
 }
 $('state').textContent=names[action]+' em andamento…';
 $('state').classList.remove('error');
 buttons('[data-job]').forEach(x=>x.disabled=true);
 try{
  await api(action,{revision:model.revision,strength:Number($('denoise').value),at:NLE.preview.p?.t||0,master:master()?.id,center:$('mode').value==='center',source:action==='raw'?$('raw').value:$('extra').value,channel:$('channel').value,db:Number($('gain').value)});
  refresh();
 }catch(e){draw();$('state').textContent=e.message}
};
function toggle(on){
 panel.hidden=!on;document.body.classList.toggle('kd-show',on);btn.setAttribute('aria-pressed',String(on));
 if(on){
   if(document.body.classList.contains('km-show'))document.getElementById('km-x').click();
   attach();refresh();
 }else{
   serial++;clearTimeout(timer);disconnect();model=null;
   $('diff').textContent='';
   $('response').textContent='';
   $('files').replaceChildren();
   if(!monitor||monitor.closed)detach();
 }
 requestAnimationFrame(()=>NLE.resizeTimeline());
}
btn.onclick=()=>toggle(panel.hidden);
$('close').onclick=()=>toggle(false);
panel.addEventListener('keydown',e=>e.stopPropagation());
document.getElementById('kw-classic-bar').addEventListener('click',()=>{if(!panel.hidden)toggle(false)},true);
window.addEventListener('pagehide',()=>{disconnect();if(monitor&&!monitor.closed)monitor.close()});
if(new URLSearchParams(location.search).get('painel')==='entrega'){
 const until=performance.now()+20000;
 const start=setInterval(()=>{
   if(!panel.hidden||performance.now()>until)return clearInterval(start);
   if(NLE.preview?.ready&&document.body.classList.contains('ke-edit')){clearInterval(start);toggle(true)}
 },180);
}
})();
