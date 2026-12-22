const {test}=require('node:test'),assert=require('node:assert/strict');
const {learn,accents}=require('../public/klipe-estilos');
test('estilo aprende só números e ignora áudio mudo',()=>{
 const p=learn({tracks:[{type:'zoom',clips:[{intensity:1.12}]},{type:'sfx',muted:true,clips:[{volume:.9}]},{type:'sfx',clips:[0,6,12].map(startSec=>({src:'privado.wav',volume:.21,startSec}))}]});
 assert.deepEqual(p,{scale:1.12,gain:.21,gap:6});
});
test('espaço para o flash e a pergunta sem sobreposição de acentos',()=>{
 const p=accents([{startSec:0,text:'Início'},{startSec:6,text:'Primeiro'},{startSec:7,opcoes:{klipeFX:'flash'}},{startSec:16,text:'Funcionou?'}],[],[],20,5);
 assert.deepEqual(p.map(e=>e.at),[0,7,16]);
 assert.equal(p[1].cue,'camera');assert.equal(p[2].cue,'click');
});
