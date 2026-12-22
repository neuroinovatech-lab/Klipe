(function(host){
'use strict';
const frame=(t,fps)=>Math.round(t*fps)/fps;
function switchAt(list,at,b,m,d,fps,id){
  const t=frame(at,fps),eps=.4/fps;
  const next=Math.min(d,...list.flatMap(c=>[c.startSec,c.endSec]).filter(k=>k>t+eps));
  if(t<0||next-t<eps)throw Error('Escolha um quadro dentro da montagem.');
  const out=list.filter(c=>Math.abs(c.startSec-t)>eps).map(c=>c.startSec<t-eps&&c.endSec>t+eps?{...c,endSec:t}:c);
  if(b){
    const start=frame(t+m.offset,fps);
    if(start<0||start>=m.durationB-.5/fps)throw Error('A câmera escolhida não cobre este quadro.');
    out.push({id,src:m.src,multicam:true,label:(m.angleLabel||'B')+' · '+m.src.split('/').pop(),srcStart:start,baseDurationSec:m.durationB,startSec:t,endSec:Math.min(next,t+frame(m.durationB-start,fps))});
  }
  return out.sort((a,b)=>a.startSec-b.startSec)
}
function realign(clips,m,fps){
 return clips.map(c=>{
    if(!c.multicam||c.src!==m.src)return c;
    const srcStart=frame(c.startSec+m.offset,fps);
    if(srcStart<0||srcStart+c.endSec-c.startSec>m.durationB+.5/fps)throw Error('A câmera escolhida não cobre os cortes com este ajuste.');
    return {...c,srcStart};
 });
}
function angles(root){
 const bySrc=new Map();
 for(const m of [...(Array.isArray(root?.angles)?root.angles:[]),root]){
   if(!m?.src||!Number.isFinite(m.offset)||!(m.durationB>0))continue;
   const {angles:unused,...a}=m;
   bySrc.set(a.src,a);
 }
 return [...bySrc.values()];
}
function remember(root,m){
 const list=angles(root),i=list.findIndex(v=>v.src===m.src);
 const {angles:unused,...next}=m;
 if(i<0)list.push(next);else list[i]=next;
 return {...next,angles:list};
}
const label=i=>i<0?'Nova':i<25?String.fromCharCode(66+i):'Câm. '+(i+2);
// Projeta o ponto da fonte na janela do player. X positivo à direita, Y positivo para cima.
function projectKeys(keys,zooms,at,w,h,player){
 if(!zooms.length)return keys;
 const out=structuredClone(keys),ctx={cfg:{zooms},w,h};
 for(let i=0;i<keys.scale.length;i++){
   const t=at+keys.scale[i][0];
   const crop=player._recorteZoom.call(ctx,t);
   if(!crop)continue;
   const z=crop[2];
   out.posX[i][1]=(keys.posX[i][1]-(crop[5]||0)*w)*z;
   out.posY[i][1]=(keys.posY[i][1]+(crop[4]||0)*h)*z;
   out.scale[i][1]*=z;
   if(![out.posX[i][1],out.posY[i][1],out.scale[i][1]].every(Number.isFinite)||out.scale[i][1]>4)
     throw Error('Reduza o zoom ou a escala do objeto.');
 }
 return out;
}
if(typeof document==='undefined'){module.exports={switchAt,realign,remember,angles,projectKeys};return}
if(!PROJETO)return;
const $=id=>document.getElementById(id),state=()=>NLE.sm.getState(), body=document.body;
const panel=document.createElement('aside'),btn=document.createElement('button');
btn.id='km-open';btn.textContent='Multicâmera';btn.title='Multicâmera e rastreamento de superfície';
panel.id='km-panel';panel.innerHTML='<header><strong>Multicâmera</strong><button id="km-x" aria-label="Fechar multicâmera">×</button></header>'+
 '<div class="km-row"><button id="km-cam">Câmeras</button><button id="km-track">Superfície</button></div>'+
 '<section id="km-pair"><div class="km-row"><button id="km-a"><video muted playsinline></video>A · Principal</button><button id="km-b"><video muted playsinline></video><span id="km-angle-name">Alternativa</span></button></div>'+
 '<div id="km-angles" style="display:flex;gap:5px;flex-wrap:wrap"></div><label>Ângulo alternativo<select id="km-src"></select></label><button class="km-primary" id="km-sync">Sincronizar pelo áudio</button>'+
 '<canvas width="640" height="108" id="km-waves"></canvas><div id="km-metrics"></div>'+
 '<div class="km-row"><button id="km-before">−1 q</button><input type="number" id="km-offset" aria-label="Deslocamento B em segundos" step=".001" value="0"><button id="km-after">+1 q</button></div>'+
 '<div class="km-row"><label>Ir para (s)<input type="number" min="0" step=".01" id="km-time" value="0"></label><button id="km-go">Ir ao tempo</button></div>'+
 '<p>Escolha o ângulo clicando no monitor principal ou alternativo. A voz da câmera A continua. O novo ângulo vale até a próxima troca.</p></section>'+
 '<section hidden id="km-plane"><select id="km-clip" aria-label="Clipe de superfície"></select><div id="km-stage"><video muted playsinline></video><canvas width="960" height="540" id="km-quad"></canvas></div>'+
 '<p>Arraste os cantos da placa ou clique em quatro pontos em sentido horário, começando no alto à esquerda.</p>'+
 '<div class="km-row"><label>Início no clipe<input id="km-in" type="number" step=".01" min="0" value="0"></label><label>Duração (s)<input type="number" step=".01" min=".25" max="12" id="km-len" value="2.75"></label></div>'+
 '<label>Texto · use | para quebrar a linha<input id="km-text" maxlength="70" placeholder="Texto da placa"></label>'+
 '<button class="km-primary" id="km-apply">Rastrear e aplicar</button><details style="margin-top:9px"><summary style="cursor:pointer">Objeto 3D · Plano ou cena livre</summary><label>Rastreio<select id="km-space"><option value="pose">Plano com quatro cantos</option><option value="scene">Cena livre · câmera 3D</option></select></label><div hidden id="km-free"><p>Escolha um detalhe fixo no cenário. Use um plano contínuo com paralaxe, de até 45 s ou 1.440 quadros. Zoom digital e enquadramento da faixa entram na projeção ao inserir. Se alterá-los, refaça o rastreio.</p><label>Lente · focal em larguras<input type="number" min=".45" max="3" step=".05" value="1.05" id="km-focal"></label><label>Escala<input type="number" min=".08" max="2" step=".02" value=".44" id="km-size"></label><button id="km-test" class="km-primary">Analisar sem inserir</button><output id="km-report" style="display:block;color:#82e7cb;margin:8px 0"></output></div><p id="km-rule">Marque um retângulo real no vídeo, sem zoom ou reenquadramento. A perspectiva estima a rotação e a distância com uma lente aproximada.</p><label>Modelo<select id="km-model"></select></label><label>Largura ÷ altura da superfície<input id="km-aspect" type="number" value="1.6" step="0.01" min="0.25" max="4"></label><button id="km-pose" class="km-primary">Rastrear e inserir no Fusion</button></details><div id="km-result"></div></section>'+
 '<div id="km-status" role="status"></div>';
$('main-area').prepend(panel);$('kw-classic-bar').querySelector('.kw-modes').append(btn);
const [a,b,plane]=panel.querySelectorAll('video'),src=$('km-src'),clip=$('km-clip'),offset=$('km-offset'),cv=$('km-quad');
const status=t=>$('km-status').textContent=t;
const both=()=>state().tracks.filter(t=>t.type==='broll');
const all=()=>both().flatMap(t=>t.clips);
const uid=()=>crypto.randomUUID().slice(0,12);
const paths=()=>[...new Set([...state().availableBrolls.map(v=>typeof v==='string'?v:v.src),...angles(state().multicam).map(m=>m.src),...all().filter(v=>!v.alpha).map(c=>c.src)])].filter(v=>v&&v!==state().videoSrc);
const video=(v,url)=>{v.muted=true;if(url&&v.getAttribute('src')!=='/'+url)v.src='/'+url};
function options(el,arr,pick){
  el.replaceChildren(...arr.map(([value,label])=>new Option(label,value)));
  if(arr.some(x=>x[0]===pick))el.value=pick;
}
function draw(m){
 const c=$('km-waves'),ctx=c.getContext('2d');ctx.clearRect(0,0,c.width,c.height);
 $('km-metrics').textContent=m?.points?.length?m.points.length+' medições · variação '+m.driftMs+' ms · correlação '+m.score:'Ajuste manual em segundos';
 if(!m?.waves)return;
 m.waves.forEach((w,j)=>{
  ctx.fillStyle=j?'#f6ab69':'#52d6bf';
  for(let x=0;x<640;x+=2){
   const t=x*state().videoDuration/640+(j?m.offset:0),v=w[Math.floor(t*w.length/(j?m.durationB:m.durationA))]||0;
   ctx.fillRect(x,26+54*j-v*24,1.7,48*v);
  }
 });
}
let busy=false,timer,prior,point=0,drag=-1,pts;
function change(){
 if(!src.value){b.pause();b.removeAttribute('src');b.load()}
 const list=angles(state().multicam),index=list.findIndex(m=>m.src===src.value),m=list[index];
 $('km-angle-name').textContent=label(index)+' · Alternativa';
 $('km-angles').replaceChildren(...list.map((v,i)=>{
   const btn=document.createElement('button');
   btn.textContent=label(i)+' · '+(v.offset>=0?'+':'')+v.offset.toFixed(3)+' s';
   btn.setAttribute('aria-pressed',String(i===index));
   btn.title=v.src+' · Pré-visualizar sem cortar';
   btn.style.borderColor=i===index?'#4cd9bf':'';
   btn.onclick=()=>{src.value=v.src;change();tick()};
   return btn;
 }));
 video(b,src.value);offset.value=m?.src===src.value?m.offset.toFixed(4):0;draw(m?.src===src.value?m:null);
 $('km-sync').disabled=!src.value;
}
function tick(){
 if(!body.classList.contains('km-show')||$('km-pair').hidden)return;
 const s=state(),t=s.playhead,play=NLE.preview.playing;
 if(prior!==s.multicam){prior=s.multicam;options(src,paths().map(v=>[v,v.split('/').pop()]),prior?.src);change()}
 for(const [v,target] of [[a,t],[b,t+Number(offset.value)]]){
   if(!v.readyState)continue;
   const ok=target>=0&&target<v.duration;
   v.style.opacity=ok?1:.2;
   if(!v.seeking&&ok&&Math.abs(v.currentTime-target)>(play?.09:.009))v.currentTime=target;
   if(play&&ok&&!$('km-pair').hidden){v.playbackRate=s.playbackRate||1;if(v.paused)v.play().catch(()=>{})}else if(!v.paused)v.pause()
 }
 const on=all().find(c=>c.multicam&&c.startSec<=t&&c.endSec>t);
 $('km-a').classList.toggle('on',!on);$('km-b').classList.toggle('on',!!on&&on.src===src.value);
}
function toggle(on){
 body.classList.toggle('km-show',on);btn.setAttribute('aria-pressed',String(on));clearInterval(timer);
 if(on){
   if(!$('km-plane').hidden)planes();else openPair();
   timer=setInterval(tick,70);
 }else for(const v of [a,b,plane]){v.pause();v.removeAttribute('src');v.load()}
 requestAnimationFrame(()=>{NLE.resizeTimeline();NLE.preview.p?.desenhar()})
}
btn.onclick=()=>toggle(!body.classList.contains('km-show'));$('km-x').onclick=()=>toggle(false);
new MutationObserver(()=>{if(body.classList.contains('km-show')&&$('kw-classic-edit').getAttribute('aria-pressed')!=='true')toggle(false)}).observe($('kw-classic-edit'),{attributes:true,attributeFilter:['aria-pressed']});
function commit(id){
 const s=state();s.tracks=s.tracks.slice();
 if(id){s.selection=[id];s.selectedTrackId=NLE.sm.findClip(id)?.track.id}
 else s.selection=s.selection.filter(v=>NLE.sm.findClip(v));
 NLE.renderer.buildTrackDOM();NLE.renderer.renderAll();NLE.renderProperties();NLE._doSync();KlipeAudio.refresh();window.KlipeDraft?.schedule();
}
function lane(id,name,z){
 let track=both().find(t=>t.id===id);
 if(track)return track;
 const s=state();track={id,name,type:'broll',locked:false,muted:false,visible:true,zOrder:z,clips:[]};
 s.tracks.splice(s.tracks.findIndex(t=>t.type==='video')+1,0,track);
 return track;
}
async function request(q){
 const res=await fetch('/api/multicamera',{method:'POST',headers:{'X-Klipe-Multi':'1','Content-Type':'application/json'},body:JSON.stringify(q)});
 const r=await res.json();if(!res.ok)throw Error(r.error);return r
}
function action(fn){
 return async()=>{
   if(busy){status('Análise em andamento. Aguarde o resultado antes de cortar.');return}
   try{
    if(NLE._pagina==='cut'||NLE.shortsPanel._clipMode||NLE.liveSync.saving||NLE.liveSync.applyingRemote)throw Error('Volte à montagem principal.');
    busy=true;panel.setAttribute('aria-busy','true');await fn()
   }catch(e){status(e.message)}finally{busy=false;panel.removeAttribute('aria-busy')}
 }
}
function update(m){
 const s=state();
 const entries=both().filter(t=>t.clips.some(c=>c.multicam&&c.src===m.src));
 if(entries.some(t=>t.locked||t.clips.some(c=>c.multicam&&c.locked)))throw Error('Desbloqueie a faixa de câmeras.');
 const arrays=entries.map(t=>realign(t.clips,m,s.fps));
 NLE.sm.pushUndo(['multicam']);s.multicam=remember(s.multicam,m);entries.forEach((t,i)=>t.clips=arrays[i]);
 change();commit();status(label(angles(s.multicam).findIndex(a=>a.src===m.src))+' '+(m.offset>=0?'+':'')+m.offset.toFixed(4)+' s · áudio A preservado');
}
src.onchange=change;
$('km-sync').onclick=action(async()=>{
 NLE.preview.pause();const s=state(),file=src.value;
 status('Comparando as formas de onda…');
 const m=await request({action:'sync',src:file});
 if(s!==state()||src.value!==file||!body.classList.contains('km-show'))throw Error('A fonte mudou. Repita a análise.');
 if(Math.abs(m.driftMs)>500/s.fps)throw Error('Variação acima de meio quadro. Sincronize trechos menores.');
 update({...m,src:file,offset:frame(m.offset,s.fps)});
});
function manual(n){
 const s=state(),m=angles(s.multicam).find(a=>a.src===src.value)??{src:src.value,durationB:b.duration};
 if(!src.value)throw Error('Escolha uma câmera.');
 const val=Number(offset.value)+n/s.fps;
 if(!Number.isFinite(m.durationB)||!Number.isFinite(val)||val>=m.durationB||val<=-s.videoDuration)throw Error('Sem sobreposição.');
 update({...m,offset:frame(val,s.fps)})
}
offset.onchange=action(()=>manual(0));$('km-before').onclick=action(()=>manual(-1));$('km-after').onclick=action(()=>manual(1));
$('km-go').onclick=()=>{NLE.preview.pause();NLE.preview.seekTo(Math.min(state().videoDuration,Math.max(0,+$('km-time').value)))};
for(const useB of [true,false]){
 $(useB?'km-b':'km-a').onclick=action(()=>{
   const s=state(),listCam=angles(s.multicam),i=listCam.findIndex(a=>a.src===src.value),m=i<0?null:{...listCam[i],angleLabel:label(i)},t=s.playhead;
   if(useB&&(!m||m.src!==src.value))throw Error('Sincronize o ângulo escolhido primeiro.');
   const tr=both().find(v=>v.id==='km-cams');
   if(tr?.locked||tr?.clips.some(c=>c.locked||!c.multicam))throw Error('Confira a faixa de câmeras e o bloqueio.');
   const id='cam-'+uid(),list=switchAt(tr?.clips||[],t,useB,m,s.videoDuration,s.fps,id);
   NLE.sm.pushUndo();lane('km-cams','Câmera B',1).clips=list;
   commit(useB?id:null);status((useB?label(i):'A')+' · '+KlipeEdit.code(t,s.fps)+' · Ctrl+Z desfaz');
 })
}
function release(v){v.pause();v.removeAttribute('src');v.load()}
function openPair(){
 const s=state();prior=s.multicam;video(a,s.videoSrc);
 options(src,paths().map(v=>[v,v.split('/').pop()]),src.value||s.multicam?.src);
 change();tick();
}
$('km-cam').onclick=()=>{$('km-plane').hidden=true;$('km-pair').hidden=false;release(plane);openPair();status('')};
$('km-track').onclick=()=>{$('km-plane').hidden=false;$('km-pair').hidden=true;NLE.preview.pause();release(a);release(b);planes();status('')};
function planes(){
 options($('km-model'),KlipeColecao.cards.filter(v=>v.model).map(v=>[v.mode,v.name]),$('km-model').value||'camera');
 const s=state(),arr=[...all().filter(c=>!c.alpha),...s.tracks.filter(t=>t.type==='video').flatMap(t=>t.clips)];
 const under=arr.filter(c=>c.startSec<=s.playhead&&s.playhead<c.endSec);
 const chosen=all().find(c=>c.surface&&s.selection.includes(c.id))?.surface.parent
    ||arr.find(c=>s.selection.includes(c.id))?.id||clip.value
    ||under.find(c=>all().some(v=>v.surface?.parent===c.id))?.id||under[0]?.id||all().find(c=>c.surface)?.surface.parent;
 options(clip,arr.map(c=>[c.id,(c.label||c.src.split('/').pop())+' · '+c.startSec.toFixed(2)+' s']),chosen);
 loadPlane();
}
const selected=()=>NLE.sm.findClip(clip.value)?.clip;
function loadPlane(){
 const c=selected();if(!c)return;
 status('');plane.preload='auto';video(plane,c.src);
 const old=all().find(v=>v.surface?.parent===c.id)?.surface;
 pts=structuredClone(old?.points||[[.26,.28],[.74,.28],[.74,.72],[.26,.72]]);
 $('km-text').value=old?.text||'';$('km-in').value=old?.offset?.toFixed(4)||0;
 $('km-len').value=old?.seconds?.toFixed(4)||Math.min(2.75,c.endSec-c.startSec).toFixed(2);
 reset();point=0;paint();position();
}
function position(){
 const c=selected();if(!c||!plane.readyState)return;
 plane.currentTime=KlipeEdit.sourceStart(c,state())+Number($('km-in').value)
}
plane.onloadeddata=position;clip.onchange=loadPlane;$('km-in').onchange=position;
const free=()=>$('km-space').value==='scene';
let anchor=[.5,.46],analysis;
const reset=()=>{analysis=null;$('km-report').textContent=''};
$('km-space').onchange=()=>{
 $('km-free').hidden=!free();
 $('km-len').max=free()?Math.min(45,1440/state().fps):12;
 $('km-rule').hidden=$('km-aspect').parentElement.hidden=free();
 cv.parentElement.nextElementSibling.textContent=free()?'Clique no vídeo para posicionar a âncora 3D.':'Marque quatro cantos em sentido horário, começando no alto à esquerda.';
 reset();if(pts)paint()
};
for(const id of ['km-in','km-len','km-size','km-focal','km-clip'])$(id).addEventListener('input',reset);
function paint(){if(!pts)return;
 const g=cv.getContext('2d');g.clearRect(0,0,960,540);g.beginPath();
 if(free()){
   const x=anchor[0]*960,y=anchor[1]*540;
   g.arc(x,y,20,0,Math.PI*2);g.moveTo(x-32,y);g.lineTo(x+32,y);g.moveTo(x,y-32);g.lineTo(x,y+32);
   g.strokeStyle='#13282c';g.lineWidth=7;g.stroke();g.strokeStyle='#71ffe1';g.lineWidth=3;g.stroke();return;
 }
 pts.forEach(([x,y])=>g.lineTo(960*x,540*y));g.closePath();g.strokeStyle='#6bf4d0';g.lineWidth=5;g.stroke();
 g.fillStyle='#2fcfa52b';g.fill();g.font='bold 29px system-ui';
 pts.forEach(([x,y],i)=>{g.fillStyle='#68f6d5';g.beginPath();g.arc(960*x,540*y,20,0,Math.PI*2);g.fill();g.fillStyle='#101d22';g.fillText(i+1,x*960-9,y*540+10)})
}
function xy(e){
 const r=cv.getBoundingClientRect();return [(e.clientX-r.x)/r.width,(e.clientY-r.y)/r.height].map(v=>Math.max(0,Math.min(1,v)))
}
cv.onpointerdown=e=>{
 if(free()){anchor=xy(e);cv.setPointerCapture(e.pointerId);reset();paint();return}
 const [x,y]=xy(e);drag=pts.findIndex(([u,v])=>Math.hypot(x-u,(y-v)*.5625)<.024);
 if(drag<0)drag=point;
 point=(drag+1)%4;cv.setPointerCapture(e.pointerId);pts[drag]=[x,y];paint()
};
cv.onpointermove=e=>{if(free()&&cv.hasPointerCapture(e.pointerId)){anchor=xy(e);reset();paint();return}if(drag>=0){pts[drag]=xy(e);paint()}};
cv.onlostpointercapture=()=>drag=-1;
$('km-space').onchange();
$('km-test').onclick=action(()=>pose(true));
$('km-pose').onclick=action(()=>pose(false));
async function pose(preview){
 const s=state(),c=selected(),fps=s.fps,mode=$('km-model').value;
 const start=frame(+$('km-in').value,fps),seconds=frame(+$('km-len').value,fps),ratio=+$('km-aspect').value;
 if(!c||!mode||!Number.isFinite(start)||start<0||seconds<.25||seconds>(free()?Math.min(45,1440/fps):12)+.000001||start+seconds>c.endSec-c.startSec+.4/fps)throw Error('Ajuste o início e a duração dentro do plano.');
 const at=frame(c.startSec+start,fps),end=at+seconds;
 const zooms=()=>s.tracks.filter(r=>r.type==='zoom'&&r.visible!==false).flatMap(r=>r.clips).filter(z=>z.startSec<end&&z.endSec>at);
 if(c.speed&&c.speed!==1||c.scale&&c.scale!==1||c.posX||c.posY||c.rotation||c.scaleY&&c.scaleY!==1||
   (!free()&&zooms().length))throw Error('Use a fonte sem transformação de clipe. O zoom da faixa está disponível em Cena livre.');
 if(!plane.videoWidth||!plane.videoHeight){
   status('Aguardando a leitura do vídeo…');
   await new Promise((ok,fail)=>{
     const done=()=>{
       clearTimeout(wait);plane.removeEventListener('loadedmetadata',done);plane.removeEventListener('error',done);
       if(!plane.videoWidth||!plane.videoHeight)fail(Error('Não foi possível abrir a fonte. Confira a mídia.'));
       else ok();
     };
     const wait=setTimeout(done,12000);
     plane.addEventListener('loadedmetadata',done);plane.addEventListener('error',done);
   });
   if(c!==selected()||s!==state()||$('km-plane').hidden||!body.classList.contains('km-show'))throw Error('O plano mudou. Reabra o rastreio.');
 }
 const aspect=plane.videoWidth/plane.videoHeight,target=NLE.config.width/NLE.config.height;
 if(!Number.isFinite(aspect)||Math.abs(aspect/target-1)>.01)throw Error('O plano e a montagem precisam ter a mesma proporção.');
 const model=KlipeColecao.create(mode,'',at,seconds,{spin:0});
 if(!model?.opcoes.klipeVolume.model)throw Error('Escolha um modelo 3D.');
 const original=JSON.stringify(c),scene=free(),points=structuredClone(scene?[anchor]:pts);
 const options=()=>JSON.stringify([$('km-space').value,pts,anchor,zooms(),...['km-clip','km-in','km-len','km-size','km-focal','km-aspect','km-model'].map(id=>$(id).value)]);
 const originalOptions=options();
 NLE.preview.pause();status(scene?'Reconstruindo a cena em 3D…':'Calculando a pose da superfície…');
 const job={action:scene?'scene':'pose',src:c.src,start:KlipeEdit.sourceStart(c,s)+start,seconds,points,ratio,focal:+$('km-focal').value,size:+$('km-size').value};
 const key=JSON.stringify(job);
 const r=analysis?.key===key?analysis.result:await request(job);
 if(state()!==s||JSON.stringify(selected())!==original||originalOptions!==options()||$('km-plane').hidden||!body.classList.contains('km-show'))throw Error('O plano mudou. Tente novamente.');
 if(scene){
   if(r.suggestion){
     const hint=r.suggestion,report=$('km-report');
     const use=document.createElement('button');
     const offset=frame(start+hint.offset,fps);
     use.type='button';
     use.textContent='Rever trecho de '+offset.toFixed(2)+' s a '+(offset+hint.seconds).toFixed(2)+' s';
     use.onclick=()=>{
       if(options()!==originalOptions||selected()!==c)return reset();
       $('km-in').value=offset.toFixed(5);
       $('km-len').value=hint.seconds.toFixed(5);
       reset();position();status('Confira a âncora no novo trecho e analise de novo.');
     };
     report.replaceChildren(r.message+' Trecho alternativo com '+hint.points+' pontos e erro mediano de '+hint.errorPx+' px. ',use);
     status('Nenhum objeto inserido.');return;
   }
   analysis={key,result:r};
   $('km-report').textContent=r.points+' pontos 3D · '+r.frames+' quadros · '+r.gaps+' interpolados · erro mediano '+r.errorPx+' px em '+r.width+' × '+r.height;
   if(preview){status('Análise pronta. A montagem foi preservada.');return}
 }
 const list=s.tracks.filter(t=>t.type==='title'&&t.visible!==false&&!t.locked);
 if(!list.length&&s.tracks.some(t=>t.type==='title'))throw Error('Desbloqueie uma faixa de título.');
 let lane=list.find(t=>!t.clips.some(o=>o.startSec<end&&o.endSec>at));
 model.text='';model.fusion.ease='linear';
 model.fusion.keys={...projectKeys(r.keys,zooms(),at,NLE.config.width,NLE.config.height,host.KlipePlayer.prototype),opacity:[[0,1],[seconds,1]]};
 model.fusion.values.camSpin=0;model.fusion.values.lightRim=1;
 model.opcoes.klipeVolume.followPlane=true;
 if(scene)model.opcoes.klipeVolume.sceneTrack={anchor:points[0],focal:job.focal,points:r.points,errorPx:r.errorPx};
 NLE.sm.pushUndo();
 if(!lane){lane={type:'title',id:'track-title-'+uid(),name:'Fusion 3D',locked:false,visible:true,muted:false,clips:[]};s.tracks.push(lane)}
 lane.clips=[...lane.clips,model].sort((a,b)=>a.startSec-b.startSec);
 commit(model.id);NLE.preview.seekTo(at+seconds*.45);
 status(r.keys.posX.length+' chaves por canal · '+r.gaps+' quadros interpolados · Ctrl+Z desfaz');
}
$('km-apply').onclick=action(async()=>{
 if(free())throw Error('Para uma placa de texto escolha o modo Plano com quatro cantos.');
 const s=state(),c=selected(),text=$('km-text').value.trim(),fps=s.fps;
 if(!c||!text)throw Error('Selecione o plano e escreva a placa.');
 if(c.speed&&c.speed!==1||c.scale&&c.scale!==1||c.posX||c.posY||c.rotation)throw Error('Use um plano em tamanho original e velocidade normal.');
 const start=frame(+$('km-in').value,fps),seconds=frame(+$('km-len').value,fps);
 const t=frame(c.startSec+start,fps);
 if(start<0||t+seconds>c.endSec+.4/fps||seconds<.25)throw Error('A placa precisa caber no plano.');
 const spec={parent:c.id,text,points:structuredClone(pts),seconds,offset:start};
 const original=JSON.stringify(c);status('Seguindo os quatro cantos…');
 const r=await request({action:'track',src:c.src,start:KlipeEdit.sourceStart(c,s)+start,...spec});
 if(state()!==s||JSON.stringify(selected())!==original)throw Error('O plano foi alterado. Confira a posição.');
 const old=all().find(v=>v.surface?.parent===c.id),dest=both().find(v=>v.id==='km-surface');
 if(dest?.locked||old?.locked||old&&!dest?.clips.includes(old))throw Error('Confira a trilha de superfície.');
 const id=old?.id||'pin-'+uid();
 const item={id,label:'Placa · '+text.replace('|',' '),startSec:t,endSec:t+seconds,baseDurationSec:r.duration,src:r.src,alpha:true,surface:{...spec,poses:r.poses}};
 NLE.sm.pushUndo();
 const layer=lane('km-surface','Superfície',Math.max(3,...both().map(v=>(v.zOrder||0)+1)));
 layer.clips=[...layer.clips.filter(v=>v.id!==id),item].sort((a,b)=>a.startSec-b.startSec);
 commit(id);NLE.preview.pause();NLE.preview.seekTo(t+seconds*.45);
 status(r.poses.length+' quadros · '+r.poses.filter(p=>p.mode==='gap').length+' interpolados · Ctrl+Z desfaz')
});
panel.addEventListener('keydown',e=>{if(e.target.matches('input,select'))e.stopPropagation()});
if(new URLSearchParams(location.search).get('multi')==='1'){
 const deadline=performance.now()+15000;
 const init=setInterval(()=>{
   if(performance.now()>deadline||body.classList.contains('km-show'))return clearInterval(init);
   if(body.classList.contains('ke-edit')&&NLE.sm?.getState()?.videoSrc&&NLE.preview?.seekTo){
      clearInterval(init);toggle(true);
   }
 },200);
}
})(typeof window==='undefined'?module.exports:window);
