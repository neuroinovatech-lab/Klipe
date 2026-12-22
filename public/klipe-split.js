(function(host){
  'use strict';
  // Chaves são relativas ao início da tomada. Preservar a pose exata na emenda.
  function splitMask(a,b,t,grade){
    if(!Array.isArray(a?.keys)||!a.keys.length||!b)return;
    const src=a.keys,prev=src.filter(k=>k.t<t),next=src.filter(k=>k.t>t);
    const {x,y,angle,scale}=grade.position(a.mask||{},src,t);
    const cut={x,y,angle,scale};
    // Fora da área animada a posição já é constante. Evitar uma 25ª chave.
    a.keys=next.length||src.at(-1).t===t?[...prev,{t,...cut}]:prev;
    b.keys=next.map(k=>({...k,t:k.t-t}));
    if(src[0].t<=t)b.keys.unshift({t:0,...cut});
  }
  function split(clip,right,mix=KlipeMix,grade=KlipeGrade){
    const t=right.startSec-clip.startSec;
    if(!(t>0&&right.startSec<clip.endSec))throw Error('Corte fora da tomada');
    mix.split(clip,right);
    splitMask(clip.advancedGrade,right.advancedGrade,t,grade);
    clip.colorNodes?.forEach((n,i)=>splitMask(n,right.colorNodes?.[i],t,grade));
  }
  host.KlipeSplit={split};
})(typeof window==='undefined'?module.exports:window);
