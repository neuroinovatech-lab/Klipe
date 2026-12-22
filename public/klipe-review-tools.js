(function(host){
  'use strict';
  // Mesma história com margens de fala diferentes. Não substitui o corte existente.
  function existing(clips,a,b,fps){
    if(!Number.isFinite(a)||!Number.isFinite(b)||b<=a)return;
    const tol=Math.max(1/(fps||24),Math.min(1.25,(b-a)*.045));
    return clips.find(c=>Math.abs(c.startSec-a)<=tol&&Math.abs(c.endSec-b)<=tol);
  }
  // Estime a dominante nas partes menos saturadas dos meios-tons.
  function chroma(data){
    let n=0,r=0,g=0,b=0;
    for(let i=0;i<data.length;i+=4){
      const R=data[i],G=data[i+1],B=data[i+2];
      const hi=Math.max(R,G,B),lo=Math.min(R,G,B);
      if(data[i+3]<230||lo<40||hi>226||hi-lo>36)continue;
      const avg=(R+G+B)/3;
      r+=R-avg;g+=G-avg;b+=B-avg;n++;
    }
    return n>=Math.max(20,.008*data.length/4)?[r/n,g/n,b/n]:null;
  }
  function balance(ref,cur,offset){
    if(!ref||!cur)return null;
    const dx=(ref[0]-cur[0])/(255*.0032);
    const dy=((ref[2]-cur[2])-(ref[1]-cur[1]))/(255*.0032*Math.sqrt(3));
    const k=Math.min(1,12/Math.max(.001,Math.hypot(dx,dy)));
    const limit=v=>Math.max(-100,Math.min(100,Math.round(v)));
    return [limit(offset[0]+k*dx),limit(offset[1]+k*dy),offset[2]];
  }
  function patchColor(data){
    const values=[[],[],[]];
    for(let i=0;i<data.length;i+=4){
      if(data[i+3]<230||Math.min(data[i],data[i+1],data[i+2])<10||Math.max(data[i],data[i+1],data[i+2])>248)continue;
      const y=(data[i]+data[i+1]+data[i+2])/3;
      for(let j=0;j<3;j++)values[j].push(data[i+j]-y);
    }
    if(!values[0].length||values[0].length<data.length/8)return null;
    const med=values.map(v=>v.sort((a,b)=>a-b)[Math.floor(v.length/2)]);
    const mean=(med[0]+med[1]+med[2])/3;
    return med.map(v=>v-mean);
  }
  const api={existing,chroma,balance,patchColor};
  if(typeof module!=='undefined'&&module.exports)module.exports=api;
  else host.KlipeReviewTools=api;
})(globalThis);
