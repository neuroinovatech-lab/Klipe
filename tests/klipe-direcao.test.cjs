'use strict';
const test=require('node:test'), assert=require('node:assert/strict');
const n=require('../klipe-narrativa.cjs');
const {KlipePlayer}=require('../public/klipe_player.js');
const {projectKeys}=require('../public/klipe-multi.js');
test('plano independente de provedor cobre 2h, valida fim, origem, revisão e recusa respostas parciais',()=>{
 const rows=Array.from({length:3600},(_,i)=>({start:2*i,end:2*i+1.96,text:'Exemplo de fala no minuto '+Math.floor(i/30)+'.'}));
 const args=[rows,'projeto','r1',7200],ctx=n.context(...args);
 assert.equal(ctx.falas.length,3600);
 const all=ctx.blocos.flatMap(b=>ctx.falas.slice(b.inicio,b.fim+1).map(r=>r[0]));
 assert.deepEqual(all,rows.map((_,i)=>i));
 const plan=ctx.resposta;
 plan.historias=[0,171,3589].map(inicio=>({inicio,meio:inicio+6,fim:inicio+10,titulo:'Teste',gancho:'Pergunta',desfecho:'Resposta'}));
 assert.equal(n.check(plan,...args).at(-1).end,7199.96);
 assert.throws(()=>n.check({...plan,projeto:'outra'},...args));
 assert.throws(()=>n.check({...plan,revisao:'r2'},...args));
 assert.throws(()=>n.check({...plan,historias:[...plan.historias,{}]},...args));
 rows[9].text='Mudou.';assert.throws(()=>n.check(plan,...args));
});
test('câmera acompanha zoom de enquadramento sem acumular a transformação',()=>{
 const keys={posX:[[0,100],[1,100]],posY:[[0,50],[1,50]],scale:[[0,.4],[1,.4]]};
 const f=()=>projectKeys(keys,[{startSec:5,endSec:7,direction:'framing',intensity:1.5,moveSec:1,toX:30,toY:20}],5,1920,1080,KlipePlayer.prototype);
 assert.equal(f().posX[1][1],180);assert.ok(Math.abs(f().posY[1][1]-55)<1e-8);
 assert.ok(Math.abs(f().scale[1][1]-.6)<.001);assert.equal(keys.scale[1][1],.4);
});
test('apoio em atraso inicia seu relógio e não exibe o quadro anterior',()=>{
 const p=Object.create(KlipePlayer.prototype);p.cfg={fps:24};p.tocando=true;
 const v={paused:true,currentTime:0,readyState:4,play(){this.paused=false;return Promise.resolve()},addEventListener(){}};
 assert.equal(p._sincronizarApoio(v,2,1),false);assert.equal(v.paused,false);assert.equal(v.currentTime,2);
 assert.equal(p._sincronizarApoio(v,2.01,1),true);
});
test('buscas em 2 horas mantêm os vídeos ativos e limitam a retenção de decoders',()=>{
 const p=Object.create(KlipePlayer.prototype);
 p._brolls=new Map();p.cfg={brolls:Array.from({length:3600},(_,i)=>({id:'b'+i,src:'v',startSec:2*i,endSec:2*i+2}))};
 let released=0;
 p._pedirBroll=b=>{if(!p._brolls.has(b.id))p._brolls.set(b.id,{pause(){},removeAttribute(){},load(){},remove(){released++}})};
 for(let i=0;i<7200;i++){
   const t=i%2?7200-i:i;
   p._anteciparApoios(t);
   assert.ok(p._brolls.has('b'+Math.floor(t/2)));assert.ok(p._brolls.size<=8);
 }
 assert.ok(released>3000);
});
