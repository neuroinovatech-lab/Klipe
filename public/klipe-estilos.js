(function(){
'use strict';
const profiles={
  limbios:{label:'Limbios',cap:'duas-vozes',sounds:['impact','air','click'],note:'Branco e dourado, ênfase em itálico e aproximações marcadas.'},
  editorial:{label:'Editorial',cap:'serif-mista',sounds:['camera','click','air'],note:'Serifa em dois tons, com movimentos suaves e cliques pontuais.'},
  conei:{label:'Congresso',cap:'duas-vozes',sounds:['air','camera','impact'],note:'Contraste em duas linhas, destaque compacto e ritmo ágil.'}
};
const library={
  impact:['whooshes/woven-whoosh-grande.wav',.789,.24],
  camera:['foley/woven-camera-analogica.wav',.859,.23],
  click:['pop_click/woven-clique-mouse-1.wav',.766,.32],
  air:['whooshes/woven-whoosh-rapido.wav',.394,.23]
};
const fxMixkit=[
  ['Mixkit - whoosh/MK 1492 - Cinematic whoosh fast transition.wav',1.334,.19],
  ['Mixkit - zoom/MK 2625 - Fast air zoom.wav',1.282,.21],
  ['Mixkit - cinematic/MK 1469 - Flying fast swoosh.wav',1.631,.18]
];
// Local per-style preferences contain numbers only. Never carry a client's media.
const median=values=>values.slice().sort((a,b)=>a-b)[Math.floor(values.length/2)];
function learn(state){
 const all=type=>state.tracks.filter(t=>t.type===type&&!t.muted&&t.visible!==false).flatMap(t=>t.clips);
 const sfx=all('sfx').filter(c=>c.volume>0&&c.volume<=1);
 const zooms=all('zoom').map(z=>z.intensity).filter(z=>z>1&&z<=1.5);
 const times=sfx.map(c=>c.startSec).filter(Number.isFinite).sort((a,b)=>a-b);
 const gaps=times.slice(1).map((t,i)=>t-times[i]).filter(x=>x>=1&&x<40);
 const p={};
 if(zooms.length)p.scale=+median(zooms).toFixed(3);
 if(sfx.length)p.gain=+Math.min(.42,Math.max(.04,median(sfx.map(c=>c.volume)))).toFixed(3);
 if(gaps.length)p.gap=+Math.max(4,Math.min(18,median(gaps))).toFixed(2);
 return p;
}
function preferences(id){
 try{
  const p=JSON.parse(localStorage.getItem('klipe.style.tuning.'+id)||'{}'),out={};
  for(const [key,min,max] of [['scale',1,1.5],['gain',.04,.42],['gap',4,18]]){
    if(Number.isFinite(p[key])&&p[key]>=min&&p[key]<=max)out[key]=p[key];
  }
  return out;
 }catch{return {}}
}
function accents(phrases,cuts,points,duration,gap){
 const items=[];
 for(const t of phrases){
   const at=t.startSec;
   if(t.opcoes?.klipeFX){items.push({at,score:6,cue:/flash|shutter/.test(t.opcoes.klipeFX)?'camera':'air'});continue}
   const str=t.text||t.cena?.camadas?.map(a=>a.texto||'').join(' ')||'';
   if(!str.trim()&&!t.opcoes?.klipeVolume)continue;
   const nearCut=cuts.some(x=>Math.abs(x-at)<.25),strong=/[?!]|\d|\b(pare|erro|nunca|atenção|primeir[ao])\b/i.test(str);
   items.push({at,score:at<.3?7:strong?5:nearCut?4:t.fusion?3:1,cue:strong?'click':null});
 }
 for(const at of points)items.push({at,score:2,cue:'air'});
 if(!items.length)items.push({at:0,score:1});
 const accepted=[];
 for(const e of items.sort((a,b)=>b.score-a.score||a.at-b.at)){
   if(!Number.isFinite(e.at)||e.at<0||e.at>=duration-.25||accepted.some(v=>Math.abs(v.at-e.at)<gap))continue;
   accepted.push(e);
 }
 return accepted.sort((a,b)=>a.at-b.at);
}
const globals=['captionStyle','captionColor','captionHighlightColor','captionKaraoke','showCaptions'];
function pair(clip){
  const lines=clip.cena?.camadas?.filter(l=>l.tipo==='texto' && l.cor!=='rgba(0,0,0,0)');
  return lines?.length===2 && !lines[0].italico && lines[1].italico && lines.every(l=>typeof l.tamanho==='number') ? lines:null;
}
function formatTitle(clip,style){
  const lines=pair(clip);
  if(!lines)return false;
  const [first,last]=lines,editorial=style.kind==='editorial';
  const size=Math.round(first.tamanho*(editorial?1.19:style.kind==='conei'?2.06:2.27));
  for(const l of clip.cena.camadas){
    const shadow=l!==last && l.tipo==='texto' && l.texto===last.texto && l.cor==='rgba(0,0,0,0)';
    if(!shadow && !lines.includes(l))continue;
    const upper=l===first;
    if(!shadow)l.cor=upper?style.base:style.accent;
    l.fonte=upper&&!editorial?'Inter Black Limbios':'Source Serif Limbios';
    l.peso=upper&&!editorial?900:700;
    if(!upper)l.tamanho=size;
    l.sombra=editorial?[]:shadow?[{x:0,y:6,blur:27,cor:'#13090195'}]:[{x:0,y:3,blur:9,cor:'#100704A8'}];
  }
  return true;
}
// Prepare only a copy. A failed plan must not disturb playback or consume undo.
function plan(state,style,opts,auto,speech){
  const s={tracks:structuredClone(state.tracks)},changes={},result=[];
  const dur=state.videoDuration,p=profiles[style.kind],tune=opts.tune||{};
  if(tune.scale)style={...style,scale:tune.scale};
  const tracks=type=>s.tracks.filter(t=>t.type===type);
  const clips=type=>tracks(type).flatMap(t=>t.clips);
  const open=t=>!t.locked && !t.muted && t.visible!==false;
  const titles=clips('title');
  const count=type=>tracks(type).filter(open).flatMap(t=>t.clips).filter(c=>!c.locked&&!c.opcoes?.klipeVolume);
  const add=(type,name,clip)=>{
    let t=tracks(type).find(t=>open(t)&&!t.clips.some(x=>x.startSec<clip.endSec&&x.endSec>clip.startSec));
    if(!t){t={type,name,id:'ks-'+crypto.randomUUID(),locked:false,muted:false,visible:true,clips:[]};s.tracks.push(t);}
    t.clips.push({...clip,id:'ks-'+crypto.randomUUID()});
    t.clips.sort((a,b)=>a.startSec-b.startSec);
  };
  if(opts.text){
    const n=count('title').filter(t=>formatTitle(t,style)).length;
    if(n)result.push(n+' títulos');
    const ct=tracks('caption');
    if(ct.every(open)){
      if(!titles.length && !clips('caption').length && speech){
        const caps=auto.legendas(speech,state.keepRanges||[],{maxPalavras:5,maxSeg:2.45})
          .filter(c=>c.startSec<dur).map(c=>({...c,endSec:Math.min(c.endSec,dur)}));
        if(caps.length){
          if(ct.length)ct[0].clips=caps;
          else s.tracks.push({type:'caption',name:'Legendas',id:'ks-'+crypto.randomUUID(),visible:true,locked:false,muted:false,clips:caps});
        }
      }
      if(clips('caption').length){
        Object.assign(changes,{captionStyle:p.cap,captionColor:style.base,captionHighlightColor:style.accent,captionKaraoke:!('editorial'===style.kind),showCaptions:true});
        result.push(clips('caption').length+' legendas');
      }
    }
  }
  const phrases=clips('caption').length?clips('caption'):titles;
  const points=auto.pontosRitmo(phrases,dur,style.tempo,clips('video').map(c=>c.startSec));
  if(opts.zoom){
    const existing=clips('zoom');
    const moves=count('zoom').filter(c=>['framing','hardIn'].includes(c.direction)&&c.intensity>1);
    if(moves.length){
      const max=Math.max(...moves.map(m=>m.intensity));
      const scaled=v=>+(1+(v-1)*(style.scale-1)/(max-1)).toFixed(4);
      for(const m of moves){
        m.intensity=scaled(m.intensity);
        if(m.fromScale>1 && m.fromScale<=max)m.fromScale=scaled(m.fromScale);
      }
      result.push(moves.length+' zooms');
    }else if(!existing.length && tracks('zoom').every(open)){
      const seq=auto.planoRitmo(points,[],dur,[],{escala:style.scale});
      for(const z of seq)add('zoom','Zoom',style.kind==='editorial'?{...z,direction:'framing',fromScale:1,fromX:0,fromY:0,toX:0,toY:0,moveSec:Math.min(2,z.endSec-z.startSec),easing:'smooth'}:z);
      if(seq.length)result.push(seq.length+' zooms');
    }
  }
  if(opts.sound&&(!tracks('sfx').length || tracks('sfx').some(open))){
    let n=0;
    const gap=tune.gap||Math.max(4.5,style.tempo*1.6);
    const events=accents([...new Set([...phrases,...titles])],clips('video').map(c=>c.startSec),points,dur,gap);
    let last=-Infinity,previous;
    for(const {at,cue:match} of events){
      if(at-last<gap-.001)continue;
      let cue=match||p.sounds[n%p.sounds.length];
      if(cue===previous)cue=cue==='click'?'air':'click';
      const available=(state.availableSfx||[]).map(a=>a.src||a);
      const choices=fxMixkit.filter(([name])=>available.includes('sfx/'+name));
      const localClick='pop_click/Limbios - Clique seco.wav';
      const [src,len,vol]=cue==='click'&&available.includes('sfx/'+localClick)?[localClick,.116,.32]:cue==='impact'&&choices.length?choices[Math.floor(n/p.sounds.length)%choices.length]:library[cue];
      if(available.length&&!available.includes('sfx/'+src))continue;
      const a=Math.max(0,at-(cue==='air'?.12:.015)),b=Math.min(dur,a+len);
      if(b-a<len-.001||clips('sfx').some(c=>c.startSec<b+1.3 && c.endSec>a-1.3))continue;
      add('sfx','SFX',{startSec:a,endSec:b,src:'sfx/'+src,volume:tune.gain??vol,baseDurationSec:len,srcStart:0,fadeOut:Math.min(.07,len/5)});
      last=at;previous=cue;n++;
    }
    if(n)result.push(n+' SFX');
  }
  return {tracks:s.tracks,changes,result};
}
if(typeof module==='object'&&module.exports){module.exports={plan,pair,learn,accents};return;}
const dialog=document.createElement('dialog');
dialog.id='ks-styles';
dialog.innerHTML=`<header><div><small>Biblioteca local</small><h2>Klipe Estilos</h2></div>
<button data-id="save">＋ Salvar estilo</button><button data-id="close" aria-label="Fechar estilos">✕</button></header>
<section data-id="gallery"><div data-id="filters"></div><div data-id="cards"></div>
<div data-id="settings">
<div class="ks-intro"><div><strong data-id="title"></strong><p data-id="note"></p></div>
<div data-id="palette"></div></div>
<div class="ks-actions">
<label><input type="checkbox" data-id="text" checked> Textos</label>
<label><input type="checkbox" data-id="zoom" checked> Zoom</label>
<label><input type="checkbox" data-id="sound" checked> SFX</label>
<button class="ks-primary" data-id="apply">Aplicar na timeline</button></div>
<p data-id="hint"></p><div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap"><button data-id="remember">Aprender ajustes</button><button data-id="forget">Esquecer ajustes</button><small data-id="tuning"></small></div><p>Prévia da referência. Os recortes de pessoas usam apenas a mídia do destino. Os cortes e a cor são preservados. Ctrl+Z desfaz.</p>
</div></section>
<form hidden><h3>Novo estilo</h3>
<div class="ks-fields">
<label>Cliente<input name="client" required maxlength="60" placeholder="Nome do cliente"></label>
<label>Nome do estilo<input name="name" required maxlength="60" placeholder="Ex. Entrevista vertical"></label>
<label>Composição<select name="kind"><option value="limbios">Limbios</option><option value="editorial">Editorial</option><option value="conei">Congresso</option></select></label>
<label>Texto principal<input type="color" name="base"></label><label>Destaque<input type="color" name="accent"></label>
<label>Zoom máximo<input type="number" name="scale" min="1.01" max="1.5" step=".01" required></label>
<label>Ritmo em segundos<input type="number" name="tempo" min="2" max="20" step=".5" required></label>
<label>Início da prévia (s)<input type="number" name="at" value="0" step=".1" min="0" max="36000" required></label>
</div>
<label>Vídeo de exemplo • até 600 MB<input type="file" accept=".mp4,.mov,.webm" required name="sample"></label>
<p>O Klipe guarda até 7,6 s do vídeo. Confira os ajustes acima antes de salvar. A prévia ilustra o estilo e não extrai os efeitos do arquivo.</p>
<div class="ks-actions"><button type="button" data-id="back">Voltar</button><button type="submit" class="ks-primary">Salvar na biblioteca</button></div></form>
<div role="status"></div>`;
const item=id=>dialog.querySelector('[data-id="'+id+'"]');
const form=dialog.querySelector('form'),status=dialog.querySelector('[role=status]');
const button=(label,fn)=>{
  const b=document.createElement('button');b.type='button';b.textContent=label;b.onclick=fn;return b;
};
const MC=window.KlipeMovimento,pack=window.KlipeColecao;
const box=document.createElement('nav');
box.className='kv-nav';
const extras=document.createElement('section');
extras.hidden=true;extras.id='kv-collections';
const libraryBtn=button('Meus estilos',()=>{extras.hidden=true;show(active?.id);tab(false);});
const galleryBtn=button('Motion e 3D',()=>collection(false));
function tab(on){
  libraryBtn.setAttribute('aria-pressed',String(!on));galleryBtn.setAttribute('aria-pressed',String(on));
}
box.append(libraryBtn,galleryBtn);dialog.querySelector('header').after(box);box.after(extras);tab(false);
const edits=document.createElement('div');edits.className='kv-options';
edits.innerHTML='<label><input type="checkbox" data-id="mask" checked> Máscaras</label><label><input type="checkbox" data-id="motion" checked> Fusion</label><label><input type="checkbox" data-id="transitions" checked> Transições</label><small data-id="measure"></small>';
item('settings').querySelector('.ks-actions').before(edits);
const learnBox=document.createElement('label');
learnBox.innerHTML='<input type="checkbox" data-id="learn" checked> Aprender máscaras, movimentos do Fusion e transições desta montagem';
learnBox.className='kv-learn';
form.querySelector('.ks-fields').after(learnBox);
const dims=s=>[NLE.config?.width||s.width||1920,NLE.config?.height||s.height||1080];
function measure(style){
  const m=style.motion||{moves:[],fx:[],front:[]};
  const masks=m.moves.reduce((n,q)=>n+Object.keys(q.g.links).filter(k=>/^mask[2-6]?$/.test(k)).length,0);
  const count=m.moves.length;
  for(const [key,n] of Object.entries({mask:masks,motion:count,transitions:m.fx.length})){
    item(key).disabled=!n;item(key).checked=n>0;
  }
  item('measure').textContent=masks+' máscaras  ·  '+count+' composições  ·  '+m.fx.length+(m.measured?' flashes medidos':' transições')+
   (m.front.length?'  ·  '+m.front.length+' recortes locais preservados':'');
}
function refresh(){
  NLE.renderer.buildTrackDOM();NLE.renderer.renderAll();NLE.sm.notify?.();
  NLE.renderProperties();NLE.syncPlayerFromState();NLE.resizeTimeline?.();
}
let pickMode='camera',only3=false;
function collection(filter3){
  stop();only3=filter3;tab(true);
  item('gallery').hidden=form.hidden=item('save').hidden=true;
  status.textContent='';extras.hidden=false;
  extras.innerHTML=`<div class="kv-picker"><div><div class="kv-tabs"></div><div class="kv-list"></div></div>
    <video muted loop playsinline controls></video></div>
    <div class="kv-fields">
      <label>Texto • separe as linhas com |<input maxlength="92" data-id="words"></label>
      <label>Cor<input data-id="tone" type="color"></label>
      <label>Segundos<input data-id="seconds" type="number" value="3.6" step=".1" min=".5" max="20"></label>
      <label>Giro<select data-id="turn"><option value="1">Direita</option><option value="-1">Esquerda</option><option value="0">Fixo</option></select></label>
      <label>Posição<select data-id="place"><option value="corner">Canto</option><option value="0.22">Topo</option><option value="0.5">Centro</option><option value="0.75">Base</option></select></label>
    </div><label style="margin-top:10px"><input type="checkbox" data-id="object"> Só o objeto, sem texto</label><div class="ks-actions"><p>Insere no cursor. No Fusion, ajuste câmera, luz e posição com keyframes.</p>
    <button class="ks-primary" data-id="insert">Inserir na timeline</button></div>`;
  const grid=extras.querySelector('.kv-list'),v=extras.querySelector('video'),tabs=extras.querySelector('.kv-tabs');
  for(const [n,on] of [['Todos · '+pack.cards.length,false],['Objetos 3D · '+pack.cards.filter(c=>c.model).length,true]]){
    const btn=button(n,()=>collection(on));btn.setAttribute('aria-pressed',String(on===filter3));tabs.append(btn);
  }
  let last;
  const selectCard=p=>{
    pickMode=p.mode;
    if(!last||!item('words').value||item('words').value===last.example)item('words').value=p.example;
    last=p;item('turn').disabled=!p.model;
    item('object').disabled=!p.model;item('object').checked=!!p.model;
    item('place').value=p.model?'corner':'0.22';
    item('object').onchange=()=>{item('words').disabled=item('object').checked;};
    item('object').onchange();item('tone').value=p.accent;
    for(const b of grid.children)b.setAttribute('aria-pressed',String(b.dataset.mode===p.mode));
    v.src='/estilos-klipe/'+p.mode+'.mp4?v=26';v.poster='/estilos-klipe/'+p.mode+'.jpg?v=26';play(v);
    v.play().catch(()=>{});
  };
  const choices=pack.cards.filter(p=>!filter3||p.model);
  for(const p of choices){
    const b=button(p.name,()=>selectCard(p));b.dataset.mode=p.mode;
    const img=document.createElement('img');img.src='/estilos-klipe/'+p.mode+'.jpg?v=26';img.alt='';
    b.prepend(img);grid.append(b);
  }
  selectCard(choices.find(p=>p.mode===pickMode)||choices[0]);
  grid.querySelector('[aria-pressed=true]')?.scrollIntoView({block:'nearest'});
  item('insert').onclick=()=>{
    if(NLE._pagina==='cut')return status.textContent='Abra a montagem antes de inserir.';
    const s=NLE.sm.getState(),[w,h]=dims(s);
    const at=Math.max(0,s.playhead||0),len=Math.min(Number(item('seconds').value),s.videoDuration-at);
    if(!(len>=.5&&len<=20))return status.textContent='Escolha entre 0,5 e 20 segundos e confira a posição do cursor.';
    const c=pack.create(pickMode,item('words').value,at,len,{accent:item('tone').value,spin:Number(item('turn').value)});
    if(item('object').checked)c.text='';
    if(item('place').value==='corner'){
      c.posX=Math.round(-w*.313);c.posY=Math.round(h*.335);
      c.scale=Math.min(.62,w*.295/((item('object').checked?528:922)*Math.min(w/1080,h/1150)));
    }else{
    c.posY=Math.round(h*(.5-Number(item('place').value)));
    c.scale=Number(item('place').value)===.5?1:Math.min(.86,h*.39/(705*Math.min(w/1080,h/1150)));
    }
    const titles=s.tracks.filter(t=>t.type==='title');
    let t=titles.find(t=>!t.locked&&t.visible!==false&&!t.clips.some(o=>o.startSec<c.endSec&&o.endSec>at));
    if(titles.length&&titles.every(x=>x.locked||x.visible===false))return status.textContent='Desbloqueie uma faixa de títulos.';
    NLE.sm.pushUndo();
    if(!t){t={type:'title',id:'track-title-'+crypto.randomUUID(),name:'Motion e 3D',locked:false,visible:true,muted:false,clips:[]};s.tracks.push(t);}
    // Keep position and scaling in the same editable transform as the animation.
    c.fusion.values.posX=c.posX||0;c.fusion.values.posY=c.posY||0;
    c.fusion.keys.scale=c.fusion.keys.scale.map(([u,k])=>[u,+(k*c.scale).toFixed(5)]);
    delete c.posX;delete c.posY;delete c.scale;
    s.tracks=s.tracks.slice();
    t.clips.push(c);t.clips.sort((a,b)=>a.startSec-b.startSec);
    s.selection=[c.id];s.selectedTrackId=t.id;refresh();dialog.close();
    NLE.preview.seekTo(at+Math.min(.7,len*.5));
    if(c.opcoes.klipeVolume.model)window.KlipeFusion?.focusModel?.(c.id);
    NLE.showToast('Motion adicionado · Ctrl+Z para desfazer');
  };
}


let catalog=[],active,filter='',current,loading=false;
function stop(){if(current){current.pause();current.muted=true;}current=null;}
function play(v){
  if(v===current&&!v.paused)return;
  stop();current=v;
  dialog.querySelectorAll('.ks-audio').forEach(b=>{b.textContent='Sem som';b.setAttribute('aria-pressed','false');});
  v.muted=true;v.play().catch(err=>{if(err.name!=='AbortError'&&current===v)status.textContent='Use o botão de reprodução para iniciar.';});
}
function showTune(id){
 const p=preferences(id);
 item('forget').disabled=!Object.keys(p).length;
 item('tuning').textContent=Object.keys(p).length?'Neste navegador · '+[p.scale&&'Zoom '+p.scale+'×',p.gain&&'SFX '+Math.round(p.gain*100)+'%',p.gap&&'Intervalo '+p.gap+' s'].filter(Boolean).join(' · '):'Usar o zoom, o volume e o intervalo de SFX da timeline neste estilo.';
}
item('remember').onclick=()=>{
 if(!active)return;
 const p=learn(NLE.sm.getState());
 if(!Object.keys(p).length){status.textContent='Sem zoom ou efeitos sonoros para aprender.';return}
 try{localStorage.setItem('klipe.style.tuning.'+active.id,JSON.stringify(p));showTune(active.id);status.textContent='Preferências salvas neste navegador. A montagem permanece igual.'}
 catch{status.textContent='Não foi possível gravar as preferências locais.'}
};
item('forget').onclick=()=>{
 if(!active)return;
 try{localStorage.removeItem('klipe.style.tuning.'+active.id);showTune(active.id);status.textContent='Ajustes originais restaurados.'}
 catch{status.textContent='Armazenamento local indisponível.'}
};
function select(style){
  showTune(style.id);
  active=style;measure(style);status.textContent='';
  const cards=[...item('cards').children];
  cards.forEach(c=>c.firstChild.setAttribute('aria-pressed',String(c.dataset.key===style.id)));
  const card=cards.find(c=>c.dataset.key===style.id);
  play(card.querySelector('video'));
  item('title').textContent=style.client+'  /  '+style.name;
  item('note').textContent=profiles[style.kind].note;
  item('palette').replaceChildren(...[style.base,style.accent].map(color=>{
    const dot=document.createElement('i');dot.style.background=color;dot.title=color;return dot;
  }),document.createTextNode('  '+style.scale.toFixed(2).replace('.',',')+'×  ·  '+style.tempo+' s'));
  const s=NLE.sm.getState(),all=type=>s.tracks.filter(t=>t.type===type).flatMap(t=>t.clips);
  const num=all('title').filter(pair).length,cap=all('caption').length;
  item('hint').textContent=(num||cap?num+' títulos compatíveis e '+cap+' legendas. ':all('title').length?'Sem títulos compatíveis nesta montagem. ':'Legendas precisam de transcrição. ')+
  (all('zoom').length?'Mantém os tempos dos zooms. ':'Novos zooms seguem o ritmo indicado. ')+'SFX entram só nos espaços livres.';
}
function show(chosen){
  stop();
  extras.hidden=true;box.hidden=false;tab(false);form.hidden=true;item('gallery').hidden=false;item('save').hidden=false;
  item('filters').replaceChildren(...['',...new Set(catalog.map(c=>c.client))].map(client=>{
    const b=button(client||'Todos',()=>{filter=client;show();});
    b.setAttribute('aria-pressed',String(client===filter));return b;
  }));
  const cards=catalog.filter(c=>!filter||c.client===filter);
  item('cards').replaceChildren(...cards.map(style=>{
    const url='/api/estilos/'+style.id+'/';
    const card=document.createElement('article');card.dataset.key=style.id;
    const b=button('',()=>select(style));b.className='ks-card';
    b.setAttribute('aria-label',style.client+' • '+style.name);
    const v=document.createElement('video');v.src=url+'preview.mp4';v.poster=url+'poster.jpg';
    v.loop=true;v.playsInline=true;v.muted=true;v.preload='none';
    const label=document.createElement('span'),name=document.createElement('strong');
    name.textContent=style.name;label.append(style.client,name);b.append(v,label);
    const sound=button('Sem som',()=>{select(style);v.muted=!v.muted;sound.textContent=v.muted?'Sem som':'Com som';sound.setAttribute('aria-pressed',String(!v.muted));});
    sound.className='ks-audio';sound.setAttribute('aria-label','Som de '+style.name);
    const toggle=button('▶',()=>{if(v===current&&!v.paused)v.pause();else select(style);});
    toggle.setAttribute('aria-label','Reproduzir ou pausar '+style.name);toggle.className='ks-toggle';
    v.onplaying=()=>toggle.textContent='Ⅱ';v.onpause=()=>toggle.textContent='▶';
    card.onmouseenter=()=>{if(current?.muted!==false)play(v);};
    card.onmouseleave=()=>{if(current===v && v.muted && active.id!==style.id)play(item('cards').querySelector('[aria-pressed="true"] video'));};
    card.append(b,sound,toggle);return card;
  }));
  item('settings').hidden=!cards.length;
  if(cards.length)select(cards.find(c=>c.id===chosen)||cards[0]);
  else status.textContent='Salve o primeiro estilo da biblioteca.';
}
window.KlipeModels={open:()=>open(true)};
async function open(models=false){
  if(dialog.open)return;
  NLE.preview?.pause?.();extras.hidden=true;box.hidden=false;dialog.showModal();
  status.textContent='Carregando estilos…';item('gallery').hidden=form.hidden=true;
  if(models===true)collection(true);
  try{
    const response=await fetch('/api/estilos',{cache:'no-store'});
    if(!response.ok)throw Error();
    catalog=await response.json();filter='';
    if(dialog.open&&models!==true){show(active?.id);if(new URLSearchParams(location.search).get('estilos')==='3d')collection(true);}
  }catch{if(models===true)return;status.textContent='Não foi possível abrir a biblioteca local.';}
}
item('save').onclick=()=>{
  stop();box.hidden=true;form.reset();status.textContent='';item('gallery').hidden=item('save').hidden=true;form.hidden=false;
  const state=NLE.sm.getState(),source=active||{kind:'limbios',base:'#fffdfa',accent:'#f8a809',scale:1.14,tempo:4};
  for(const key of ['kind','base','accent','scale','tempo'])form.elements[key].value=source[key];
  const zooms=state.tracks.filter(t=>t.type==='zoom').flatMap(t=>t.clips);
  const peak=Math.max(0,...zooms.map(z=>Number(z.intensity)||0));
  if(peak>1&&peak<=1.5)form.elements.scale.value=peak.toFixed(2);
  const title=state.tracks.filter(t=>t.type==='title').flatMap(t=>t.clips).map(pair).find(Boolean);
  for(const [i,k] of ['base','accent'].entries()){
    const val=title?.[i]?.cor || (state.showCaptions && (i?state.captionHighlightColor:state.captionColor));
    if(/^#[a-f0-9]{6}$/i.test(val))form.elements[k].value=val;
  }
  form.elements.client.focus();
};
item('back').onclick=()=>show(active?.id);
form.onsubmit=async e=>{
  e.preventDefault();if(loading)return;
  const d=new FormData(form),file=d.get('sample');d.delete('sample');
  if(file.size>600*1024**2){status.textContent='Escolha um trecho de até 600 MB.';return;}
  const obj=Object.fromEntries(d);
  for(const k of ['scale','tempo','at'])obj[k]=Number(obj[k]);
  loading=true;status.textContent='Gerando prévia local…';
  try{
    const s=NLE.sm.getState(),headers={'X-Klipe-Style':encodeURIComponent(JSON.stringify(obj))};
    let body=file;
    if(item('learn').checked){
      const data=JSON.stringify(MC.read(s,...dims(s)));
      if(data.length>512000)throw Error('Montagem muito complexa. Desmarque a leitura para salvar só a prévia.');
      headers['X-Klipe-Moves']=String(data.length);
      body=new Blob([data,file]);
    }
    const res=await fetch('/api/estilos',{method:'POST',headers,body});
    const data=await res.json();
    if(!res.ok)throw Error(data.error||'Não foi possível salvar.');
    catalog.push(data);filter=data.client;form.reset();
    if(dialog.open)show(data.id);
  }catch(err){status.textContent=err.message;}finally{loading=false;}
};
item('apply').onclick=async()=>{
  if(loading||!active)return;
  if(NLE._pagina==='cut'){status.textContent='Abra Montagem antes de aplicar um estilo.';return;}
  const state=NLE.sm.getState(),style=active,auto=NLE.autoEditar;
  const opts={tune:preferences(style.id),text:item('text').checked,zoom:item('zoom').checked,sound:item('sound').checked};
  loading=true;
  try{
    const needs=opts.text&&!state.tracks.some(t=>['caption','title'].includes(t.type)&&t.clips.length);
    const speech=needs&&!new URLSearchParams(location.search).has('reel')?await auto.transcricao().catch(()=>null):null;
    if(!dialog.open||active!==style||state!==NLE.sm.getState())return;
    const work=plan(state,style,opts,auto,speech);
    for(const key of ['mask','motion','transitions'])opts[key]=item(key).checked&&!item(key).disabled;
    const {changed,added}=MC.apply({...state,tracks:work.tracks},style.motion,opts,window.KlipeEdit,...dims(state));
    if(changed.length)work.result.push(changed.length+' títulos no Fusion');
    if(added.length)work.result.push(added.length+' transições');
    const focus=changed[0]?.clip||added[0];
    if(!work.result.length){status.textContent='Nenhuma mudança disponível. Confira as opções, a transcrição e as faixas bloqueadas.';return;}
    NLE.sm.pushUndo(globals);
    Object.assign(state,work.changes,{tracks:work.tracks});
    if(focus){
      state.selection=[focus.id];state.selectedTrackId=work.tracks.find(t=>t.clips.includes(focus)).id;
    }
    refresh();
    if(focus)NLE.preview.seekTo(focus.startSec+Math.min(.22,(focus.endSec-focus.startSec)/2));
    dialog.close();NLE.showToast?.(work.result.join(' · ')+' — Ctrl+Z para desfazer');
  }catch(e){console.error(e);status.textContent='Não foi possível aplicar o estilo. Confira a timeline.';}
  finally{loading=false;}
};
item('close').onclick=()=>dialog.close();
dialog.onclose=stop;
dialog.addEventListener('keydown',e=>e.stopPropagation());
document.addEventListener('visibilitychange',()=>{if(document.hidden)current?.pause();});
function init(){
  const modes=document.querySelector('#kw-classic-bar .kw-modes');
  if(!modes||document.getElementById('ks-open'))return;
  document.body.append(dialog);
  const b=button('Estilos',open);b.id='ks-open';b.title='Klipe Estilos';
  modes.insertBefore(b,modes.querySelector('#kw-shorts'));
  if(new URLSearchParams(location.search).has('estilos'))open();
}
window.addEventListener('klipe:editor-ready',init);
if(typeof NLE!=='undefined'&&NLE.preview?.canvas)init();
})();
