(function(host){
'use strict';
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
function move(points,i,t,v,len,fps,field){
  const [,lo,hi,inc]=field;
  if(!points[i]||![t,v,len,fps].every(Number.isFinite)||fps<=0||len<=0)throw Error('Ponto inválido');
  const left=i?Math.floor(points[i-1][0]*fps+1e-6)+1:0;
  const right=i+1<points.length?Math.ceil(points[i+1][0]*fps-1e-6)-1:Math.floor(len*fps+1e-6);
  const time=left<=right?clamp(Math.round(t*fps),left,right)/fps:points[i][0];
  const val=clamp(+(Math.round(v/inc)*inc).toFixed(6),lo,hi);
  return points.map((p,j)=>i===j?[time,val]:p);
}
function sample(points,u,ease){
  if(u<=points[0][0])return points[0][1];
  let i=1;while(i<points.length&&points[i][0]<u)i++;
  if(i===points.length)return points.at(-1)[1];
  const [a,v]=points[i-1],[b,w]=points[i];
  return v+(w-v)*ease((u-a)/(b-a));
}
let selected;
function mount(panel,c,step,props,fields,edit,seek,now,fps,read,write){
 if(!props?.length)return;
 const len=c.endSec-c.startSec;
 if(!(len>0))return;
 const el=document.createElement('div');
 el.style.cssText='margin:10px 0;padding:8px;border:1px solid #3c4149;background:#1b1e23;border-radius:5px';
 el.innerHTML='<div style="display:flex;align-items:center;gap:6px"><b>Chaves</b><select aria-label="Parâmetro animado" style="min-width:65px;flex:1;background:#242831;color:#fff"></select><button title="Incluir ou remover no quadro atual">± ◆</button></div><canvas width="540" height="208" style="display:block;width:100%;height:108px;touch-action:none;cursor:crosshair;margin:6px 0"></canvas><output style="display:block;font:11px monospace;color:#b9c6cf"></output>';
 const sel=el.querySelector('select'),cv=el.querySelector('canvas'),g=cv.getContext('2d'),msg=el.querySelector('output');
 for(const k of props)sel.add(new Option(fields[k][0]+(c.fusion?.keys?.[k]?.length?' ◆':''),k));
 sel.value=props.includes(selected)?selected:props.find(k=>c.fusion?.keys?.[k]?.length)||props[0];
 let k,pts,drag,lo,hi;
 const X=t=>12+t/len*516,Y=v=>196-184*(v-lo)/(hi-lo);
 function plot(a,index=-1){
   g.clearRect(0,0,540,208);g.strokeStyle='#373d46';g.lineWidth=1;
   for(let i=0;i<=4;i++)g.strokeRect(12,12,516,i*46);
   g.strokeStyle='#fa855e';g.beginPath();g.moveTo(X(now()),0);g.lineTo(X(now()),208);g.stroke();
   g.strokeStyle='#55ddd5';g.lineWidth=3;g.beginPath();
   for(let i=0;i<=172;i++){
     const t=i*len/172,v=a.length?sample(a,t,u=>KlipeMotion.ease(c.fusion,u)):read(c,k,t);
     g.lineTo(X(t),Y(v));
   }
   g.stroke();
   a.forEach(([t,v],i)=>{g.fillStyle=i===index?'#ffc36d':'#d7f5ff';g.beginPath();g.arc(X(t),Y(v),7,0,Math.PI*2);g.fill()});
   msg.textContent=index<0?(a.length?a.length+' chaves · arraste um ponto':'Clique em ± ◆ para iniciar'):'Quadro '+Math.round(a[index][0]*fps)+' · '+a[index][1];
 }
 function refresh(){
   selected=k=sel.value;pts=c.fusion?.keys?.[k]||[];
   const [,min,max,inc]=fields[k],vs=pts.length?pts.map(p=>p[1]):[read(c,k,now())];
   const bottom=Math.min(...vs),top=Math.max(...vs),pad=Math.max(3*inc,(top-bottom)*.18,(max-min)*.04);
   lo=Math.min(bottom,Math.max(min,bottom-pad));hi=Math.max(top,Math.min(max,top+pad));
   plot(pts);
 }
 const loc=e=>{const r=cv.getBoundingClientRect();return [(e.clientX-r.left)*540/r.width,(e.clientY-r.top)*208/r.height]};
 cv.onpointerdown=e=>{
   if(drag||e.button!==0)return;
   const [x,y]=loc(e),i=pts.findIndex(([t,v])=>Math.hypot(x-X(t),y-Y(v))<19);
   if(i<0){seek(clamp((x-12)*len/516,0,Math.max(0,len-1/fps)));plot(pts);return}
   drag={id:e.pointerId,i,x,y,original:JSON.stringify(c.fusion)};cv.setPointerCapture(e.pointerId);plot(pts,i);
 };
 cv.onpointermove=e=>{
   if(!drag||drag.id!==e.pointerId)return;
   const [x,y]=loc(e),{i}=drag;
   if(!drag.a&&Math.hypot(x-drag.x,y-drag.y)<4)return;
   drag.a=move(pts,i,pts[i][0]+(x-drag.x)*len/516,pts[i][1]-(y-drag.y)*(hi-lo)/184,len,fps,fields[k]);
   plot(drag.a,i);
 };
 cv.onpointerup=e=>{
   if(drag?.id!==e.pointerId)return;
   const {a,i,original}=drag;drag=null;
   if(!el.isConnected||original!==JSON.stringify(c.fusion))return;
   if(a)edit(f=>{f.keys[k]=a});
   else {seek(Math.min(pts[i][0],Math.max(0,len-1/fps)));plot(pts,i)}
 };
 cv.onpointercancel=()=>{drag=null;refresh()};
 el.querySelector('button').onclick=()=>edit(f=>write(f,k,now(),read(c,k,now()),true));
 sel.onchange=refresh;refresh();panel.append(el);
 const presets={
   cam3d:[['Órbita curta',{camYaw:[-28,28],camPitch:[8,15],camSpin:[0,0]}],['Aproximação',{camDist:[10,6],camRoll:[-4,0]}]],
   lamp3d:[['Luz lateral',{keyAz:[-65,55],keyEl:[24,48],lightRim:[.45,1.3]}],['Entardecer',{lightTemp:[5700,3400],keyPower:[1.9,1.25]}]]
 };
 for(const [name,set] of presets[step]||[]){
   const b=document.createElement('button');b.textContent=name;b.title='Substitui as chaves de '+Object.keys(set).map(p=>fields[p][0]).join(', ');
   b.onclick=()=>edit(f=>{for(const [key,[a,z]] of Object.entries(set))f.keys[key]=[[0,a],[len,z]]});
   el.append(b);
 }
}
if(typeof module!=='undefined')module.exports={move,sample};
else host.KlipeKeys={mount};
})(globalThis);
