// O mesmo DSP roda no AudioWorklet e no ForgeRender (PCM estéreo a 48 kHz).
(function(scope){
'use strict';
const names=['voice','sfx','music','master'];
const limit=(x,a,b)=>Math.max(a,Math.min(b,Number(x)||0));
const amp=db=>10**(db/20);
const db=x=>20*Math.log10(Math.max(x,1e-6));
const maxGroups=8;
function keys(c){
  return (Array.isArray(c?.audioKeys)?c.audioKeys:[]).filter(p=>Number.isFinite(p?.t)&&Number.isFinite(p.db))
    .map(p=>({t:Math.max(0,p.t),db:limit(p.db,-60,12)})).sort((a,b)=>a.t-b.t);
}
function fields(c){
  const points=keys(c);
  return {...(points.length?{audioKeys:points}:{}),...(c.sfxGainDb?{sfxGainDb:c.sfxGainDb}:{}),
    ...(c.sfxGroup?{sfxGroup:c.sfxGroup}:{})};
}
function value(c,t){
  const a=c?.audioKeys;
  if(!a?.length)return 0;
  if(t<=a[0].t)return a[0].db;
  let lo=0,hi=a.length-1;
  if(t>=a[hi].t)return a[hi].db;
  while(hi-lo>1){const mid=(hi+lo)>>1;if(a[mid].t<=t)lo=mid;else hi=mid}
  const p=a[lo],q=a[hi];
  return p.db+(q.db-p.db)*((t-p.t)/(q.t-p.t));
}
function factor(c,t){
  const g=limit(c?.sfxGainDb,-60,12),v=value(c,t);
  return g<=-60||v<=-60?0:amp(g+v);
}
function split(c,next){
  if(!c.audioKeys?.length)return;
  const t=next.startSec-c.startSec,db=value(c,t);
  next.audioKeys=[{t:0,db},...c.audioKeys.filter(k=>k.t>t).map(k=>({t:k.t-t,db:k.db}))];
  c.audioKeys=[...c.audioKeys.filter(k=>k.t<t),{t,db}];
}
function slot(mix,c,bus){
  const g=c?.sfxGroup?mix?.groups?.findIndex(o=>o.id===c.sfxGroup)??-1:-1;
  return g<0||g>=maxGroups?bus:3+g*3+bus;
}
function normalize(config={}){
  const mix={};
  for(const name of names){
    const c=config?.[name]||{};
    mix[name]={gain:limit(c.gain,-60,12),pan:limit(c.pan,-100,100),mute:c.mute===true,
      low:limit(c.low,-12,12),mid:limit(c.mid,-12,12),high:limit(c.high,-12,12),
      comp:limit(c.comp,0,100)};
  }
  mix.duck=limit(config?.duck,0,24);
  mix.duckAttack=limit(config?.duckAttack??25,5,300);
  mix.duckRelease=limit(config?.duckRelease??350,50,1800);
  mix.duckThreshold=limit(config?.duckThreshold??-32.395775,-60,-10);
  mix.limit=config?.limit===true;
  if(Array.isArray(config?.groups)&&config.groups.length){
    mix.groups=config.groups.slice(0,maxGroups).filter(o=>typeof o?.id==='string'&&o.id)
      .map(o=>({id:o.id,...normalize({voice:o}).voice}));
  }
  return mix;
}
// Biquad transposto. Uma memória por lado para preservar o estéreo.
class Filter{
  constructor(){this.l=this.r=this.l2=this.r2=0}
  set(b,c,d,e,f){this.b=b;this.c=c;this.d=d;this.e=e;this.f=f;return this}
  peak(rate,f,q,g){
    const a=10**(g/40), w=2*Math.PI*f/rate, s=Math.sin(w)/(2*q), h=1+s/a;
    return this.set((1+s*a)/h,-2*Math.cos(w)/h,(1-s*a)/h,-2*Math.cos(w)/h,(1-s/a)/h);
  }
  left(x){const y=this.b*x+this.l;this.l=this.c*x-this.e*y+this.l2;this.l2=this.d*x-this.f*y;return y}
  right(x){const y=this.b*x+this.r;this.r=this.c*x-this.e*y+this.r2;this.r2=this.d*x-this.f*y;return y}
}
class Strip{
  constructor(rate){
    this.rate=rate;this.filters=[new Filter(),new Filter(),new Filter()];
    this.env=0;this.l=0;this.r=0;this.reset();
    this.attack=1-Math.exp(-1/(.006*rate));this.release=1-Math.exp(-1/(.135*rate));
  }
  reset(){this.pl=this.pr=0}
  setup(c,solo){
    this.g=c.mute||!solo||c.gain<=-60?0:amp(c.gain);
    this.gl=this.g*(1-Math.max(0,c.pan/100));this.gr=this.g*(1+Math.min(0,c.pan/100));
    this.fx=[];
    [c.low,c.mid,c.high].forEach((g,i)=>{if(g)this.fx.push(this.filters[i].peak(this.rate,[125,1250,6400][i],[.65,.95,.62][i],g))});
    this.ratio=.75*c.comp/100;
    if(this.a===undefined){this.a=this.gl;this.b=this.gr}
  }
  push(l,r,attenuation=1){
    for(let j=0;j<this.fx.length;j++){const f=this.fx[j];l=f.left(l);r=f.right(r)}
    const peak=Math.max(Math.abs(l),Math.abs(r));
    this.env+=(peak-this.env)*(peak>this.env?this.attack:this.release);
    if(this.ratio&&this.env>.126)attenuation*=(.126/this.env)**this.ratio;
    this.a+=(this.gl-this.a)*.008;this.b+=(this.gr-this.b)*.008;
    this.l=l*this.a*attenuation;this.r=r*this.b*attenuation;
  }
  meter(){this.pl=Math.max(this.pl,Math.abs(this.l));this.pr=Math.max(this.pr,Math.abs(this.r))}
}
class Mixer{
  constructor(rate=48000,config={},solo=[]){
    this.rate=rate;this.channels=names.map(()=>new Strip(rate));this.set(config,solo);
    this.drop=0;
    // ITU-R BS.1770, filtros K para 48 kHz e janela móvel de 400 ms.
    this.k1=new Filter().set(1.53512485958697,-2.69169618940638,1.19839281085285,-1.69065929318241,.73248077421585);
    this.k2=new Filter().set(1,-2,1,-1.99004745483398,.99007225036621);
    this.energy=new Float64Array(Math.round(rate*.4));this.sum=0;this.idx=0;
  }
  set(config,solo=[]){
    const m=this.mix=normalize(config);
    const groups=m.groups||[],only=groups.some(g=>solo.includes(g.id));
    this.channels.forEach((s,i)=>s.setup(m[names[i]],i===3||only||!solo.length||solo.includes(names[i])));
    this.direct=names.map((k,i)=>!only||solo.includes(k));
    this.groups=groups.map(g=>{
      const entry=this.groups?.find(b=>b.id===g.id)||{id:g.id,parts:names.slice(0,3).map(()=>new Strip(this.rate))};
      entry.parts.forEach((s,i)=>s.setup(g,!only||solo.includes(g.id)||solo.includes(names[i])));
      return entry;
    });
    this.depth=1-amp(-m.duck);
    this.duckIn=1-Math.exp(-1000/(this.rate*m.duckAttack));
    this.duckOut=1-Math.exp(-1000/(this.rate*m.duckRelease));
    this.threshold=amp(m.duckThreshold);
  }
  process(inputs,left,right,measure=false){
    const [v,x,m,out]=this.channels;
    const [vl,vr=vl]=inputs[0]||[],[xl,xr=xl]=inputs[1]||[],[ml,mr=ml]=inputs[2]||[];
    for(let i=0;i<left.length;i++){
      let a=this.direct[0]?vl?.[i]||0:0,b=this.direct[0]?vr?.[i]||0:0;
      let c=this.direct[1]?xl?.[i]||0:0,d=this.direct[1]?xr?.[i]||0:0;
      let e=this.direct[2]?ml?.[i]||0:0,f=this.direct[2]?mr?.[i]||0:0;
      // A shared fader processes each parent separately so ducking and parent EQ stay intact.
      for(let g=0;g<this.groups.length;g++){
        const parts=this.groups[g].parts;
        for(let k=0;k<3;k++){
          const ch=parts[k],buf=inputs[3+3*g+k];
          ch.push(buf?.[0]?.[i]||0,(buf?.[1]||buf?.[0])?.[i]||0);
          if(measure)ch.meter();
        }
        a+=parts[0].l;b+=parts[0].r;c+=parts[1].l;d+=parts[1].r;e+=parts[2].l;f+=parts[2].r;
      }
      v.push(a,b);x.push(c,d);
      const target=v.g>0&&v.env>this.threshold?this.depth:0;
      this.drop+=(target-this.drop)*(target>this.drop?this.duckIn:this.duckOut);
      m.push(e,f,1-this.drop);
      out.push(v.l+x.l+m.l,v.r+x.r+m.r);
      if(this.mix.limit){
        const reduction=Math.max(1,Math.abs(out.l)/.89125,Math.abs(out.r)/.89125);
        out.l/=reduction;out.r/=reduction;
      }
      left[i]=out.l;right[i]=out.r;
      if(measure){
        v.meter();x.meter();m.meter();out.meter();
        const l=this.k2.left(this.k1.left(out.l)),r=this.k2.right(this.k1.right(out.r));
        const e=l*l+r*r;this.sum+=e-this.energy[this.idx];this.energy[this.idx]=e;
        if(++this.idx===this.energy.length)this.idx=0;
      }
    }
  }
  levels(){
    const peak=this.channels.map(c=>{const p=[db(c.pl),db(c.pr)];c.reset();return p});
    for(const {parts} of this.groups){
      peak.push([db(Math.max(...parts.map(s=>s.pl))),db(Math.max(...parts.map(s=>s.pr)))]);
      parts.forEach(s=>s.reset());
    }
    return {peak,lufs:-.691+10*Math.log10(Math.max(1e-12,this.sum/this.energy.length)),drop:db(1-this.drop)};
  }
}
if(typeof registerProcessor==='function'){
  registerProcessor('klipe-mix',class extends AudioWorkletProcessor{
    constructor(options){
      super();const o=options.processorOptions;this.dsp=new Mixer(sampleRate,o.mix,o.solo);this.count=0;
      this.port.onmessage=({data})=>this.dsp.set(data.mix,data.solo);
    }
    process(input,output){
      this.dsp.process(input,output[0][0],output[0][1],true);
      if((this.count+=output[0][0].length)>=2048){this.count=0;this.port.postMessage(this.dsp.levels())}
      return true;
    }
  });
}else if(typeof module!=='undefined')module.exports={Mixer,normalize,names,fields,value,factor,slot,split,maxGroups};
else scope.KlipeMix={normalize,names,fields,value,factor,slot,split,maxGroups};
})(globalThis);
