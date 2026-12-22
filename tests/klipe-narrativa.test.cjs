const test=require('node:test'),assert=require('node:assert/strict');
const {validate,analyze}=require('../klipe-narrativa.cjs');
const rows=['Como incluir?','Pense no aluno.','Mude a tarefa.','O que falta?','Escute.','Abra espaço.'].map((text,i)=>({text,start:i*8,end:i*8+7.7}));
const p={inicio:0,meio:1,fim:2,gancho:'uma pergunta',titulo:'Incluir',desfecho:'ajustar'};
test('IA local preserva a fala e devolve tempos da timeline',()=>{
 const [x]=validate(rows,{historias:[{...p,text:'fora da aula'}]});
 assert.equal(x.text,rows.slice(0,3).map(r=>r.text).join(' '));
 assert.equal(x.end,23.7);assert.deepEqual(x.beats.map(b=>b.start),[0,8,16]);
});
test('bloqueia índices inventados, intervalos sobrepostos, incompletos e pausas longas',()=>{
 const q=validate(rows,{historias:[null,{...p,fim:9},{...p,fim:3},{...p,meio:-1},{...p,fim:1},p,p,{...p,inicio:1,meio:2,fim:4}]});
 assert.equal(q.length,1);assert.equal(q[0].start,0);
 assert.equal(validate(rows.map((r,i)=>i===0?{...r,end:1}:r),{historias:[p]}).length,0);
});
test('sem dados suficientes não aciona o modelo',async()=>{await assert.rejects(analyze(rows.slice(0,2)))});
