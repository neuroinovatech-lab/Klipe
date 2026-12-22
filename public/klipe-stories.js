(function(host){
'use strict';
const norm=t=>t.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
const end=/[.!?…]["”’)]*$/;
function suggest(input,needle='',limit=8){
 const rows=input.filter(r=>r.text&&r.end>r.start&&r.start>=0).slice().sort((a,b)=>a.start-b.start);
 const picks=[],q=norm(needle.trim());
 for(let i=0;i<rows.length;i++){
   const a=rows[i],first=norm(a.text);
   if(i&&/^[a-zá-ú]/.test(a.text))continue;
   if(i&&a.start-rows[i-1].end<.48&&!end.test(rows[i-1].text))continue;
   const question=/\?/.test(first);
   const hook=question||/\b(voce|ninguem|erro|imagine|como|sabia|por que|pare de|quando eu|uma coisa|cuidado)\b/.test(first);
   const weak=/^(e |mas |porque |entao |que |isso |por isso |tambem |ai |dai |ele |ela )/.test(first);
   let text='',best=null;
   for(let j=i;j<Math.min(rows.length,i+180);j++){
     const r=rows[j],len=r.end-a.start;
     if(len>58||(j>i&&r.start-rows[j-1].end>2.6))break;
     text+=(text?' ':'')+r.text;
     if(len<18||text.length<95||j===i||!end.test(r.text)||/[?…]["”’)]*$/.test(r.text))continue;
     const body=norm(text);
     if(!body.includes(q))continue;
     const resolution=/\b(por isso|ou seja|entao|aprendi|em vez|precisa|comeca|faca|assim|percebi|funcionou|pergunta|objetivo|resultado|de verdade|na pratica|muda)\b/.test(norm(r.text));
     const example=/\b(exemplo|imagine|historia|aconteceu|quando|na sala|porque|mas|caso)\b/.test(body);
     const pause=!rows[j+1]||rows[j+1].start-r.end>.35;
     const score=3*hook+2*resolution+example+pause-3*weak-Math.abs(34-len)/14;
     const reason=[question?'Pergunta':hook?'Gancho':'Fala',example?'contexto':'',resolution?'conclusão provável':'frase fechada'].filter(Boolean).join(' · ');
     if(!best||score>best.score)best={start:a.start,end:r.end,text,score,reason};
   }
   if(best)picks.push(best);
 }
 const out=[];
 for(const p of picks.sort((a,b)=>b.score-a.score)){
   if(out.every(r=>p.start>=r.end||p.end<=r.start))out.push(p);
   if(out.length>=limit)break;
 }
 return out;
}
if(typeof module!=='undefined')module.exports={suggest};
else host.KlipeStories={suggest};
})(globalThis);
