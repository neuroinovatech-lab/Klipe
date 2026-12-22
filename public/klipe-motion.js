(()=>{
'use strict';
const clamp=(x,a=0,b=1)=>Math.max(a,Math.min(b,x));
const modes={linear:'Linear',smooth:'Suave',bezier:'Bézier',elastic:'Elástico',bounce:'Quique'};
const cubic=(a,b,t)=>t*(3*(1-t)**2*a+3*(1-t)*t*b+t*t);
function ease(g,u){
  if(u<=0||u>=1)return clamp(u);
  if(g.ease==='elastic')return 1-2**(-10*u)*Math.cos(u*6.5*Math.PI);
  if(g.ease==='smooth')return u*u*(3-2*u);
  if(g.ease==='bounce'){
    for(const [l,o,b] of [[1,0,0],[2,1.5,.75],[2.5,2.25,.9375],[3,2.625,.984375]])if(u<l/2.75)return 7.5625*(u-o/2.75)**2+b
  }
  if(g.ease==='bezier'&&Array.isArray(g.curve)&&g.curve.length===4&&g.curve.every(Number.isFinite)){
    const [x,y,X,Y]=g.curve;let a=0,b=1;
    for(let i=0;i<16;i++){const t=(a+b)/2;if(cubic(clamp(x),clamp(X),t)<u)a=t;else b=t}
    return cubic(clamp(y,-1,2),clamp(Y,-1,2),(a+b)/2)
  }
  return u
}
const kinds=['transform','mask','merge','particles'];
function extra(g){
  return [...new Set([...(Array.isArray(g.extra)?g.extra:[]),...Object.keys(g.links||{}),...Object.values(g.links||{})].filter(k=>/^(transform|mask|merge|particles)[2-6]$/.test(k)))];
}
function addNode(g,type){
  if(!kinds.includes(type))throw Error('Tipo de nó inválido');
  const ids=extra(g),id=[2,3,4,5,6].map(i=>type+i).find(k=>!ids.includes(k));
  if(!id)throw Error('Limite de seis nós deste tipo');
  const net=g.links;
  if(type==='particles'){
    if(!/^merge[2-6]?$/.test(net.out)||net['over'+net.out.slice(5)])addNode(g,'merge');
    net['over'+net.out.slice(5)]=id;
  }else{
    if(net.out)net[id]=net.out;
    net.out=id;
  }
  g.extra=[...extra(g).filter(k=>k!==id),id];
  return id;
}
// Amostrar uma timeline pausada em chaves nativas. O render nunca depende do relógio do navegador.
const recipes={arc:'Arco',drift:'Flutuar',pulse:'Ênfase'};
function sequence(g,name,d,fps,height,speed=1){
  if(!Object.hasOwn(recipes,name)||!window.gsap||!(d>0&&fps>0))throw Error('Sequência de movimento indisponível');
  const tl=window.gsap.timeline({paused:true,defaults:{ease:'power2.out'}});
  const x=g.keys.posX?.at(-1)?.[1]??g.values.posX??0,y=g.keys.posY?.at(-1)?.[1]??g.values.posY??0;
  const scale=g.values.scale??g.keys.scale?.at(-1)?.[1]??1;
  const v={posX:x,posY:y,scale},h=height*.065;
  const props=name==='pulse'?['scale']:['posX','posY'];
  try{
    if(name==='arc'){
      v.posX=x-h*1.55;v.posY=y-h;
      tl.to(v,{posX:x,duration:.82},0).to(v,{posY:y+.16*h,duration:.35},0)
        .to(v,{posY:y,duration:.47,ease:'sine.inOut'},'>');
    }else if(name==='drift'){
      tl.to(v,{posX:x+h*.33,posY:y+h*.45,duration:1.1,ease:'sine.inOut'})
        .to(v,{posX:x,posY:y,duration:1.1,ease:'sine.inOut'});
    }else{
      v.scale=scale*.76;
      tl.to(v,{scale:scale*1.055,duration:.24}).to(v,{scale,duration:.31,ease:'sine.inOut'});
    }
    const n=clamp(Math.round(Math.min(d*.88,tl.duration()/speed)*fps),1,72);
    const len=Math.min(d,n/fps);
    for(const k of props)g.keys[k]=[];
    for(let i=0;i<=n;i++){
      tl.progress(i/n,true);
      for(const k of props)g.keys[k].push([+(len*i/n).toFixed(6),+v[k].toFixed(5)]);
    }
  }finally{tl.kill()}
}
function patch(c,op){
  const g=c.fusion;
  for(const type of op.nodes||[])addNode(g,type);
  if(Object.hasOwn(modes,op.ease))g.ease=op.ease;
  if(g.ease==='bezier')g.curve=Array.isArray(op.curve)&&op.curve.length===4&&op.curve.every(Number.isFinite)?op.curve.map((v,i)=>i%2?clamp(v,-1,2):clamp(v)):g.curve||[.17,.8,.3,1];
  for(const k of ['shadow','shutter'])if(Number.isFinite(op[k]))g[k]=clamp(op[k]);
  if(['letters','words','rise','wave','stamp',''].includes(op.typeIn)&&!c.opcoes?.klipeVolume?.model)g.typeIn=op.typeIn;
  if(['studio','limbios','editorial'].includes(op.typeFace))g.typeFace=op.typeFace;
  if(Number.isFinite(op.tempo))g.tempo=clamp(op.tempo,.4,2);
  for(const [k,a] of Object.entries(op.keys||{})){
    if(!['posX','posY','rotation','opacity','scale','camYaw','camDist','camPitch','camRoll','camAperture','camFocus','keyAz','keyEl','lightTemp','lightFill','lightRim','keyPower','camLens','camSpin','mw','mh','mx','my','mAngle','count','radius','speed','amount'].includes(k.replace(/[2-6]$/,''))||!Array.isArray(a)||a.length>80||!a.every((v,i)=>Array.isArray(v)&&v.length===2&&v.every(Number.isFinite)&&v[0]>=0&&v[0]<=c.endSec-c.startSec+.001&&(!i||v[0]>a[i-1][0])&&Math.abs(v[1])<=20000))throw Error('Keyframe inválido');
    g.keys[k]=a
  }
  if(op.motionPreset){
    sequence(g,op.motionPreset,c.endSec-c.startSec,NLE.sm.getState().fps,NLE.config.height,g.tempo)
  }
}
let task;
function mount(panel,c,step,edit,read){
  const g=c.fusion||{},box=document.createElement('div');
  box.className='km';box.style.cssText='border:1px solid #41434b;background:#1a1b20;border-radius:6px;margin:12px 0;padding:9px;color:#e0d4fe';
  box.innerHTML='<div style="display:flex;align-items:center;justify-content:space-between"><strong>Motion</strong><select aria-label="Curva de velocidade"></select></div><canvas style="width:100%;height:122px;touch-action:none;cursor:crosshair;display:block" width="520" height="244"></canvas>';
  panel.append(box);
  const sel=box.querySelector('select'),cv=box.querySelector('canvas'),ctx=cv.getContext('2d');
  for(const [k,n] of Object.entries(modes))sel.add(new Option(n,k));
  sel.value=g.ease||'linear';
  const curve=(g.curve||[.18,.86,.32,1]).slice();
  sel.onchange=()=>edit(f=>{f.ease=sel.value;f.curve=curve});
  const X=t=>10+t*240,Y=y=>93-y*64;
  function plot(bez=false){
    ctx.setTransform(2,0,0,2,0,0);ctx.clearRect(0,0,260,122);
    const line=(x,y,u,v,color)=>{ctx.strokeStyle=color;ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(u,v);ctx.stroke()};
    for(let n=0;n<=4;n++){line(X(n/4),8,X(n/4),114,'#30323a');line(10,Y(n/4),250,Y(n/4),'#30323a')}
    ctx.strokeStyle='#b795ff';ctx.lineWidth=2;ctx.beginPath();
    for(let i=0;i<=180;i++)ctx.lineTo(X(i/180),Y(ease(bez?{ease:'bezier',curve}:g,i/180)));
    ctx.stroke();ctx.lineWidth=1;
    if(bez||g.ease==='bezier')for(const i of [0,2]){
      const x=X(curve[i]),y=Y(curve[i+1]);
      line(X(i/2),Y(i/2),x,y,'#9b8ab9');ctx.fillStyle='#69dfcc';ctx.beginPath();ctx.arc(x,y,4,0,Math.PI*2);ctx.fill()
    }
  }
  plot();let handle;
  cv.title='Arraste no gráfico para ajustar a aceleração da camada';
  const coords=e=>{const r=cv.getBoundingClientRect();return [clamp(((e.clientX-r.left)*260/r.width-10)/240),clamp((93-(e.clientY-r.top)*122/r.height)/64,-.38,1.38)]};
  cv.onpointermove=e=>{if(handle==null)return;const [x,y]=coords(e);curve[handle]=x;curve[handle+1]=y;plot(true)};
  cv.onpointerdown=e=>{const [x,y]=coords(e),d=i=>Math.hypot((curve[i]-x)*240,(curve[i+1]-y)*64);handle=d(0)<d(2)?0:2;cv.setPointerCapture(e.pointerId);cv.onpointermove(e)};
  cv.onpointercancel=()=>{handle=null;plot()};
  cv.onpointerup=()=>{if(handle!=null){handle=null;edit(f=>{f.ease='bezier';f.curve=curve})}};
  const btn=(name,fn)=>{const b=document.createElement('button');b.textContent=name;b.onclick=fn;box.append(b);return b};
  const d=c.endSec-c.startSec,u=Math.min(.56,d*.4);
  if(step==='transform'){
    for(const [name,k,start,end] of [['Aproximar','scale',.68,1],['Subir','posY',-125,0],['Girar','rotation',-22,0]]){
      btn(name,()=>edit(f=>{f.ease='bezier';f.curve=[.16,.87,.24,1];f.keys[k]=[[0,start],[u,end]]}))
    }
    const group=label=>{
      const f=document.createElement('fieldset'),l=document.createElement('legend');l.textContent=label;f.append(l);box.append(f);return f;
    };
    const pick=(parent,title,options,value,change)=>{
      const el=document.createElement('select');el.setAttribute('aria-label',title);
      for(const [key,label] of Object.entries(options))el.add(new Option(label,key));
      el.value=value;el.onchange=()=>change(el.value);parent.append(el);
    };
    const motion=group('Trajetória · GSAP');
    let speed=1;
    pick(motion,'Velocidade do movimento',{'0.65':'Lenta','1':'Normal','1.6':'Rápida'},'1',v=>speed=+v);
    for(const [name,label] of Object.entries(recipes)){
      const b=btn(label,()=>edit(f=>sequence(f,name,d,NLE.sm.getState().fps,NLE.config.height,speed)));
      b.title='Substitui as chaves de '+(name==='pulse'?'escala':'posição')+' deste nó. Ctrl+Z desfaz.';motion.append(b);
    }
    if(!c.opcoes?.klipeVolume?.model&&c.text?.trim()){
      const type=group('Tipografia · Entrada e saída');
      pick(type,'Entrada do título',{'':'Arte original',rise:'Palavras em sequência',wave:'Onda de letras',stamp:'Ênfase por linha',words:'Palavras clássicas',letters:'Letras clássicas'},g.typeIn||'',v=>edit(f=>f.typeIn=v));
      if(['rise','wave','stamp'].includes(g.typeIn)){
        pick(type,'Fonte do modelo',{limbios:'Limbios · Montserrat',studio:'Studio · Poppins',editorial:'Editorial · Playfair'},g.typeFace||'limbios',v=>edit(f=>f.typeFace=v));
        pick(type,'Ritmo do texto',{'0.65':'Suave','1':'Normal','1.6':'Rápido'},String(g.tempo||1),v=>edit(f=>f.tempo=+v));
        const tip=document.createElement('small');tip.textContent='Use | para destacar a segunda linha em dourado.';type.append(tip);
      }
    }
  }
  if(step==='transform'||/^mask[2-6]?$/.test(step)){
    const mask=step.startsWith('mask'),suffix=step.slice(4),label=mask?'Rastrear máscara':'Rastrear posição';
    const b=btn(task?'Cancelar rastreio':label,async()=>{
      if(task){task.abort();return}
      const p=NLE.preview.p,t=NLE.sm.getState().playhead;
      if(!p||t<c.startSec||t>=c.endSec)return NLE.showToast('Posicione o cursor dentro do título.');
      const shots=NLE.sm.getState().tracks.filter(r=>r.type==='video'&&r.visible!==false).flatMap(r=>r.clips);
      const shot=shots.find(r=>t>=r.startSec&&t<r.endSec);
      if(!shot)return NLE.showToast('Escolha um quadro do vídeo principal.');
      const range={startSec:Math.max(c.startSec,shot.startSec),endSec:Math.min(c.endSec,shot.endSec)};
      const seed=t-c.startSec,W=p.cfg.width,H=p.cfg.height;
      const x=read(c,'posX',seed),y=read(c,'posY',seed),a=read(c,'rotation',seed),z=read(c,'scale',seed);
      const val=k=>read(c,k+suffix,seed);
      const m=mask?{x:val('mx'),y:val('my'),w:val('mw'),h:val('mh'),scale:100,angle:0}
        :{x:50+x*100/W,y:50-y*100/H,w:17,h:17,scale:100,angle:0};
      if(mask){
        if(!g.links?.[step])return NLE.showToast('Conecte a máscara à saída antes de rastrear.');
        if(!(m.w>0&&m.h>0))return NLE.showToast('Ajuste o tamanho da máscara.');
        const visited=new Set();
        function active(node,shift){
          if(!node||visited.has(node))return false;
          if(node===step)return shift?'local':'screen';
          visited.add(node);
          const n=node.slice(5);
          return active(g.links[node],shift||node.startsWith('transform'))||(node.startsWith('merge')&&active(g.links['over'+n],shift));
        }
        const space=active(g.links.out,false);
        if(space!=='screen')return NLE.showToast('Conecte a máscara depois das transformações, antes da saída.');
      }
      const rotation=mask?val('mAngle'):0;
      const props=mask?{['mx'+suffix]:q=>q.x,['my'+suffix]:q=>q.y,
        ['mw'+suffix]:q=>Math.min(200,m.w*q.scale/100),['mh'+suffix]:q=>Math.min(200,m.h*q.scale/100),
        ['mAngle'+suffix]:q=>clamp(rotation+q.angle,-1080,1080)}
        :{posX:q=>(q.x-50)*W/100,posY:q=>(50-q.y)*H/100,rotation:q=>a+q.angle,scale:q=>z*q.scale/100};
      if([m.x,m.y].some(v=>v<3||v>97))return NLE.showToast('Posicione a camada dentro da imagem.');
      const snap=JSON.stringify(c.fusion);
      task=new AbortController();NLE.preview.pause();
      try{
        const r=await KlipeTrack.track(p,range,m,t,task.signal,n=>b.textContent='Cancelar '+n+'%');
        if(task.signal.aborted||!b.isConnected||NLE.sm.findClip(c.id)?.clip!==c||snap!==JSON.stringify(c.fusion)||r.keys.length<2)return NLE.showToast('Rastreio interrompido. A camada foi preservada.');
        edit(f=>{
          const left=range.startSec-c.startSec,right=range.endSec-c.startSec;
          if(!mask&&left===0&&range.endSec===c.endSec)f.ease='linear';
          for(const [key,calc] of Object.entries(props)){
            const outside=(f.keys[key]||[]).filter(([s])=>s<left||s>=right);
            const inside=r.keys.map(q=>[q.t+left,calc(q)]);
            if(left>0&&(!outside.length||!outside.some(([s])=>s>=left-1/p.cfg.fps&&s<left)))outside.push([Math.max(0,left-1/p.cfg.fps),read(c,key,Math.max(0,left-1/p.cfg.fps))]);
            if(range.endSec<c.endSec&&!outside.some(([s])=>s===right))outside.push([right,read(c,key,right)]);
            f.keys[key]=[...outside,...inside].sort((a,b)=>a[0]-b[0]);
          }
        });
        NLE.showToast((r.partial?'Rastreio parcial · ':'Rastreio · ')+r.keys.length+' keyframes');
      }catch(e){if(e.name!=='AbortError')NLE.showToast(e.message,true)}
      finally{task=null;b.textContent=label;for(const el of panel.querySelectorAll('.km button'))if(el.textContent==='Cancelar rastreio')el.textContent=el.dataset.trackLabel||label}
    });
    b.dataset.trackLabel=label;
    b.title='Segue a textura até os limites do plano atual. Substitui posição, escala e rotação. Ctrl+Z desfaz.';
  }
  if(/^mask[2-6]?$/.test(step)){
    const suffix=step.slice(4);
    btn('Polígono',()=>edit(f=>{f['shape'+suffix]='path';f['outline'+suffix]=[[.25,.05],[.75,.05],[1,.5],[.75,.95],[.25,.95],[0,.5]]}));
    if(g['shape'+suffix]==='path'&&g['outline'+suffix]){
      const pts=structuredClone(g['outline'+suffix]),v=document.createElement('canvas');v.width=260;v.height=130;v.style.cssText='width:100%;touch-action:none;cursor:move';box.append(v);
      const a=v.getContext('2d');let j;
      function draw(){a.clearRect(0,0,260,130);a.strokeStyle='#ab90eb';a.beginPath();for(const [x,y] of pts)a.lineTo(6+x*248,6+y*118);a.closePath();a.stroke();a.fillStyle='#71e6d2';for(const [x,y] of pts)a.fillRect(2+x*248,2+y*118,8,8)}
      const xy=e=>[clamp((e.offsetX*260/v.clientWidth-6)/248),clamp((e.offsetY*130/v.clientHeight-6)/118)];
      v.onpointerdown=e=>{v.setPointerCapture(e.pointerId);const [x,y]=xy(e),ds=pts.map(([u,r])=>Math.hypot(u-x,r-y));j=ds.indexOf(Math.min(...ds))};
      v.onpointermove=e=>{if(j!=null){pts[j]=xy(e);draw()}};
      v.onpointerup=()=>{if(j!=null)edit(f=>f['outline'+suffix]=pts);j=null};v.onpointercancel=()=>{j=null};draw()
    }
  }
  for(const [prop,name] of [['shadow','Sombra'],['shutter','Desfoque de movimento']])btn(name+' '+(g[prop]?'✓':'+'),()=>edit(f=>f[prop]=f[prop]?0:.66));
}
window.KlipeMotion={sequence,addNode,extra,patch,ease,mount,get busy(){return !!task}};
})();
