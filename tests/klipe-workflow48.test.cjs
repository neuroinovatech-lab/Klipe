const {test}=require('node:test'),assert=require('node:assert/strict');
const {angles,remember,switchAt,realign}=require('../public/klipe-multi.js');
const {adapt}=require('../public/klipe-monitor.js');
const {move,sample}=require('../public/klipe-keys.js');
const {suggest}=require('../public/klipe-stories.js');
test('monitor ignora pico isolado e só recupera depois de seis amostras boas',()=>{
 let q={bad:0,good:0,level:0};
 for(const ratio of [.12,0,.08,.09,.24,.28])q=adapt(q,ratio);
 assert.equal(q.level,2);
 for(let i=0;i<5;i++)q=adapt(q,.001);
 assert.equal(q.level,2);assert.equal(adapt(q,0).level,1);
});
test('três câmeras, revisões sem histórico recursivo nem alteração de outro ângulo',()=>{
 const b={src:'b',offset:.1,durationB:93},c={...b,src:'c',offset:.5};
 let group=remember(b,c);
 for(let i=0;i<25;i++)group=remember(group,{...b,offset:.2});
 assert.deepEqual(angles(group).map(a=>a.src),['b','c']);
 assert.ok(!group.angles.some(a=>'angles' in a));
 const track=switchAt(switchAt([],0,true,b,60,30,'1'),12,true,c,60,30,'2');
 const out=realign(track,group,30);
 assert.deepEqual(out.map(a=>[a.srcStart,a.endSec]),[[.2,12],[12.5,60]]);
 assert.equal(track[0].srcStart,.1);
});
test('editor gráfico limita quadro, vizinhos e valor',()=>{
 const p=[[0,0],[1,.5],[2,1]],field=['Opacidade',0,1,.01,1];
 assert.deepEqual(move(p,1,3,2,3,30,field)[1],[59/30,1]);
 assert.deepEqual(move(p,1,-2,-1,3,30,field)[1],[1/30,0]);
 assert.equal(sample(p,1.5,t=>t),.75);
 assert.deepEqual(p[1],[1,.5]);
});
test('histórias priorizam fala completa e não cruzam pausa longa',()=>{
 let a='Você sabe identificar quando um aluno tem dificuldade na sala de aula?';
 const b='Por isso a equipe precisa conferir se ele entendeu o que a turma combinou.';
 const rows=[a,b,a,b].map((text,i)=>({text,start:i*13,end:i*13+12}));
 assert.equal(suggest(rows,'dificuldade').length,2);
 assert.equal(suggest(rows,'outra').length,0);
 assert.equal(suggest([rows[0],rows[3]]).length,0);
 assert.equal(suggest([rows[0],{...rows[1],text:b.slice(0,-1)}]).length,0);
});
