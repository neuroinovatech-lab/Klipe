// Só parâmetros numéricos e conexões válidas. Nenhum texto, imagem ou caminho do projeto.
(function(host){
'use strict';
const limit=(v,a,b)=>Math.max(a,Math.min(b,v)),round=n=>+n.toFixed(5);
const bounds={posX:[-20000,20000],posY:[-20000,20000],scale:[.01,20],opacity:[0,1],rotation:[-3600,3600],mAngle:[-1080,1080],mx:[0,100],my:[0,100],mw:[0,200],mh:[0,200],count:[0,200],radius:[.5,24],speed:[0,100],amount:[0,1]};
const types=['warm','flash','shutter','wipe','strips','black'];
const inputs=['transform','merge','mask','out','over'];
const base=k=>k.replace(/[2-6]$/,'');
for(const k of Object.keys(bounds))for(let i=2;i<=6;i++)bounds[k+i]=bounds[k];
for(let i=2;i<=6;i++)inputs.push('merge'+i,'mask'+i,'over'+i,'transform'+i);
const defaultLinks={out:'merge',merge:'transform',transform:'layer'};
Object.assign(bounds,{"camAperture":[0,1],"camFocus":[-1,1],"camYaw": [-360, 360], "camPitch": [-90, 90], "camRoll": [-180, 180], "camLens": [18, 120], "camDist": [3, 14], "camSpin": [-180, 180], "keyAz": [-180, 180], "keyEl": [-90, 90], "keyPower": [0, 5], "lightTemp": [2400, 10000], "lightFill": [0, 3], "lightRim": [0, 3]});
const props=Object.keys(bounds);
const clean=(k,v)=>round(limit(v,...bounds[k]));
function graph(g,d,w,h){
  if(!g||!(d>0))return;
  const keys={},values={},links={};
  for(const k of props){
    const scale=base(k)==='posX'?w:base(k)==='posY'?h:1;
    if(Number.isFinite(g.values?.[k]))values[k]=round(clean(k,g.values[k])/scale);
    if(!Array.isArray(g.keys?.[k]))continue;
    const seq=[];
    for(const row of g.keys[k].slice(0,256)){
      if(!Array.isArray(row)||!row.slice(0,2).every(Number.isFinite)||row.length<2)continue;
      const u=round(limit(row[0]/d,0,1));
      if(seq.length&&u<=seq.at(-1)[0])continue;
      seq.push([u,round(clean(k,row[1])/scale)]);
    }
    if(seq.length)keys[k]=seq;
  }
  for(const k of inputs){
    const v=(g.links||defaultLinks)[k];
    if(typeof v==='string'&&/^(layer|(transform|merge|mask|particles)[2-6]?)$/.test(v))links[k]=v;
  }
  const used=new Set();
  function visit(node,path=[]){
    if(!node||path.includes(node))return false;
    if(used.has(node))return true;
    used.add(node);
    if(node==='layer'||base(node)==='particles')return true;
    const other=links['over'+node.slice(5)];
    return visit(links[node],[...path,node])&&!(base(node)==='merge'&&other&&!visit(other,[...path,node]));
  }
  const lettering=['words','letters','rise','wave','stamp'].includes(g.typeIn);
  if(!visit('out')||!used.has('layer')||(!lettering&&!Object.keys(keys).length&&![...used].some(k=>base(k)==='mask'||base(k)==='particles')&&!Object.keys(values).length))return;
  const extra={};
  if(lettering){
    extra.typeIn=g.typeIn;
    if(Number.isFinite(g.tempo))extra.tempo=limit(g.tempo,.4,2);
    if(['studio','editorial','limbios'].includes(g.typeFace))extra.typeFace=g.typeFace;
  }
  for(let i=2;i<=6;i++){
    if(used.has('mask'+i)){
      const pts=g['outline'+i];
      if(g['shape'+i]==='path'&&Array.isArray(pts)&&pts.length>=3&&pts.length<=16&&pts.every(p=>Array.isArray(p)&&p.length===2&&p.every(Number.isFinite))){
        extra['shape'+i]='path';extra['outline'+i]=pts.map(p=>p.map(x=>limit(x,0,1)));
      }else extra['shape'+i]=g['shape'+i]==='rect'?'rect':'ellipse';
      extra['invert'+i]=!!g['invert'+i];
    }
    if(used.has('particles'+i)&&/^#[0-9a-f]{6}$/i.test(g['color'+i]))extra['color'+i]=g['color'+i];
  }
  return {...extra,keys,values,links,ease:['smooth','bezier','bounce','elastic'].includes(g.ease)?g.ease:'linear',
    ...(g.curve?.length===4&&Array.isArray(g.curve)&&g.curve.every(Number.isFinite)?{curve:g.curve.slice()}:{}),
    ...(g.shadow?{shadow:limit(+g.shadow,0,1)}:{}),...(g.shutter?{shutter:limit(+g.shutter,0,1)}:{}),
    ...(g.shape==='path'&&Array.isArray(g.outline)&&g.outline.length>=3&&g.outline.length<=16&&g.outline.every(v=>Array.isArray(v)&&v.length===2&&v.every(Number.isFinite))?{shape:'path',outline:structuredClone(g.outline)}:{shape:g.shape==='rect'?'rect':'ellipse'}),invert:!!g.invert,
    ...(/^#[0-9a-f]{6}$/i.test(g.color)?{color:g.color}:{})};
}
const isFX=c=>types.includes(c.opcoes?.klipeFX);
const free=t=>!t.locked&&t.visible!==false&&!t.muted;
const lines=c=>c.cena?.camadas?.filter(l=>l.tipo==='texto'&&l.cor!=='rgba(0,0,0,0)')||[];
function area(c,h){
  const y=lines(c)[0]?.y??c.posY??0;
  const v=Array.isArray(y)?y.at(-1)?.[1]:y;
  return limit(.5-(+v||0)/h,0,1);
}
function read(s,w,h){
  const clips=t=>s.tracks.filter(x=>x.type===t&&x.visible!==false).flatMap(t=>t.clips);
  const titles=clips('title').slice().sort((a,b)=>a.startSec-b.startSec);
  const moves=[],fx=[],dur=s.videoDuration;
  for(const t of titles){
    const d=t.endSec-t.startSec;
    if(!(d>0&&dur>0))continue;
    if(isFX(t)){
      const o=t.opcoes,align=['start','end'].includes(o.align)?o.align:'center';
      const sec=t.startSec+(align==='start'?0:align==='end'?d:d/2);
      fx.push({at:round(sec/dur),len:round(d),type:o.klipeFX,align,power:o.intensity});
      continue;
    }
    const g=graph(t.fusion,d,w,h);
    if(g)moves.push({at:round(t.startSec/dur),y:round(area(t,h)),g});
  }
  const front=clips('broll').filter(c=>c.foreground&&c.alpha).map(c=>[round(c.startSec/dur),round(c.endSec/dur)]);
  return {moves,fx,front};
}
function validate(m){
  if(!m||!Array.isArray(m.moves)||!Array.isArray(m.fx)||!Array.isArray(m.front))return {moves:[],fx:[],front:[]};
  const unit=v=>Number.isFinite(v)&&v>=0&&v<=1;
  return {
    moves:m.moves.slice(0,96).filter(a=>a&&unit(a.at)&&unit(a.y)).map(a=>({at:a.at,y:a.y,g:graph(a.g,1,1,1)})).filter(a=>a.g),
    fx:m.fx.slice(0,96).filter(a=>a&&unit(a.at)&&types.includes(a.type)&&Number.isFinite(a.len)&&Number.isFinite(a.power))
     .map(a=>({at:a.at,len:limit(a.len,.1,4),type:a.type,power:limit(a.power,1,100),align:['start','end'].includes(a.align)?a.align:'center'})),
    front:m.front.slice(0,96).filter(a=>Array.isArray(a)&&a.length===2&&a.every(unit)&&a[0]<a[1])
  };
}
function apply(s,m,opt,edit,w,h){
  const titles=s.tracks.filter(t=>t.type==='title'),dur=s.videoDuration,fps=s.fps||30;
  const all=titles.flatMap(t=>t.clips),changed=[],added=[];
  if(!m||!dur)return {changed,added};
  const targets=titles.filter(free).flatMap(t=>t.clips).filter(t=>!t.locked&&!t.opcoes?.klipeVolume&&!isFX(t)&&
    (t.text||lines(t).length)&&t.endSec-t.startSec>.24).sort((a,b)=>a.startSec-b.startSec);
  const masks=m.moves.filter(x=>x.g.links.mask);
  const moves=m.moves.filter(x=>x.g.typeIn||Object.keys(x.g.keys).some(k=>!['mx','my','mw','mh'].includes(k))||Object.keys(x.g.links).some(k=>base(k)==='over')||(!x.g.links.mask&&Object.keys(x.g.values).length));
  const at=c=>c.startSec/dur;
  function rank(c,a,y){return Math.abs(at(c)-a.at)+1.8*Math.abs(y-a.y);}
  const near=(list,c,y)=>list.slice().sort((a,b)=>rank(c,a,y)-rank(c,b,y))[0];
  const pick=(list,c,y)=>near(list.filter(a=>Math.abs(a.y-y)<.19),c,y)||near(list,c,y);
  for(const c of targets){
    const y=area(c,h),d=c.endSec-c.startSec;
    const old=c.fusion;
    if(old?.links&&Object.entries(old.links).flat().some(k=>/[2-6]$/.test(k)))continue;
    const words=lines(c);
    const spoken=words.length===2&&words[1]?.italico&&!words[0]?.italico;
    const local=m.moves.find(a=>Math.abs(at(c)-a.at)<.001&&Math.abs(y-a.y)<.035);
    if(words.length>2&&!local)continue;
    const mask=opt.mask&&masks.length&&!old?.links?.mask && (!local||old||local.g.links.mask) && !spoken && (c.style!=='cena'||words.length) && pick(masks,c,y);
    const move=opt.motion&&moves.length&&!old&&!spoken&&(local?moves.includes(local)&&local:pick(moves,c,y));
    if(!mask&&!move)continue;
    // Não substituir arte composta nem deixar a camada vazia por falta de texto.
    if(move?.g.typeIn&&(!c.text?.trim()||words.length>1||c.style==='efeito'||c.style==='livre'))continue;
    if(move&&Object.entries(move.g.links).flat().some(k=>/[2-6]$/.test(k))){
      const g=structuredClone(move.g);
      if(!opt.mask&&Object.keys(g.links).some(k=>base(k)==='mask'))continue;
      for(const k of props){
        const factor=base(k)==='posX'?w:base(k)==='posY'?h:1;
        const adapt=v=>clean(k,base(k)==='my'?v+100*(y-move.y):v*factor);
        if(k in g.values)g.values[k]=adapt(g.values[k]);
        if(g.keys[k])g.keys[k]=g.keys[k].map(([u,v])=>[round(u*d),adapt(v)]);
      }
      if(Object.hasOwn(g.links,'transform'))for(const k of ['posX','posY','scale','rotation','opacity']){
        if(!Number.isFinite(c[k]))continue;
        const sum=v=>clean(k,k==='opacity'||k==='scale'?c[k]*v:c[k]+v);
        g.values[k]=k in g.values?sum(g.values[k]):c[k];
        if(g.keys[k])g.keys[k]=g.keys[k].map(([t,v])=>[t,sum(v)]);
        delete c[k];
      }
      c.fusion=g;changed.push({clip:c,mask:Object.keys(g.links).some(k=>base(k)==='mask'),motion:true});continue;
    }
    // Preserve existing compositions. Only insert a screen-space mask on simple graphs.
    if(old&&(!old.links?.out||old.links.over||old.links.mask||!old.links.transform))continue;
    if(old&&mask&&old.keys?.posY?.length&&!local?.g.links.mask)continue;
    const g=old?structuredClone(old):{links:{...defaultLinks},values:{},keys:{},ease:'smooth',shape:'rect',invert:false};
    g.values??={};g.keys??={};
    const put=(sample,isMask)=>{
      const src=sample.g;
      for(const k of props){
        if(['mx','my','mw','mh','mAngle'].includes(base(k))!==isMask)continue;
        const factor=base(k)==='posX'?w:base(k)==='posY'?h:1;
        const adapt=v=>clean(k,k==='my'?v+100*(y-sample.y):v*factor);
        if(k in src.values)g.values[k]=adapt(src.values[k]);
        if(src.keys[k])g.keys[k]=src.keys[k].map(([u,v])=>[round(u*d),adapt(v)]);
      }
      if(!isMask){
        g.ease=src.ease;
        for(const k of ['curve','shadow','shutter','typeIn','tempo','typeFace'])if(src[k]!=null)g[k]=structuredClone(src[k]);
        if(src.color)g.color=src.color;
        if(!src.links.mask||opt.mask)g.links={...src.links};
        else if(src.links.over==='particles')g.links.over='particles';
      }else{
        g.shape=src.shape;if(src.outline)g.outline=structuredClone(src.outline);g.invert=src.invert;
        if(!g.links.mask){g.links.mask=g.links.merge||'transform';g.links.merge='mask';}
        if(g.values.my==null&&!g.keys.my)g.values.my=limit(50+100*(y-sample.y),0,100);
      }
    };
    if(move)put(move,false);
    if(mask)put(mask,true);
    if(!mask&&g.links.mask)continue;
    if(!old)for(const k of ['posX','posY','scale','rotation','opacity']){
      if(Number.isFinite(c[k])){
        const base=c[k],sum=v=>clean(k,k==='opacity'||k==='scale'?base*v:base+v);
        g.values[k]=k in g.values?sum(g.values[k]):base;
        if(g.keys[k])g.keys[k]=g.keys[k].map(([t,v])=>[t,sum(v)]);
        delete c[k];
      }
    }
    c.fusion=g;
    changed.push({clip:c,mask:!!mask,motion:!!move});
  }
  if(opt.transitions&&m.fx.length&&(!titles.length||titles.some(free))){
    const cuts=[...new Set(s.tracks.filter(t=>t.type==='video'&&free(t)).flatMap(t=>t.clips.filter(c=>!c.locked).map(c=>c.startSec)))].filter(t=>t>.25&&t<dur-.25);
    const used=all.filter(isFX).slice();
    for(const x of m.fx){
      const anchor=cuts.slice().sort((a,b)=>Math.abs(a/dur-x.at)-Math.abs(b/dur-x.at))[0];
      if(anchor==null||Math.abs(anchor/dur-x.at)>.19)continue;
      const times=edit.timing(anchor,Math.max(3,Math.round(x.len*fps)),x.align,fps,dur);
      if(used.some(c=>c.startSec<times.endSec+1.1&&c.endSec>times.startSec-1.1))continue;
      const c={...times,id:'fx-'+crypto.randomUUID(),style:'cena',text:edit.effects.find(e=>e[0]===x.type)[1],
        opcoes:{klipeFX:x.type,align:x.align,intensity:x.power},
        cena:edit.scene(x.type,times.endSec-times.startSec,w,h,x.power)};
      let track=titles.find(t=>free(t)&&!t.clips.some(o=>o.startSec<c.endSec&&o.endSec>c.startSec));
      if(!track){
        track={id:'track-title-'+crypto.randomUUID(),type:'title',name:'Transições',locked:false,visible:true,muted:false,clips:[]};
        s.tracks.push(track);titles.push(track);
      }
      track.clips.push(c);track.clips.sort((a,b)=>a.startSec-b.startSec);
      added.push(c);used.push(c);
    }
  }
  return {changed,added};
}
host.KlipeMovimento={read,apply,validate};
})(typeof window==='undefined'?module.exports:window);
