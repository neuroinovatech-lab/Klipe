const {test}=require('node:test'),assert=require('node:assert/strict');
const {KlipePlayer}=require('../public/klipe_player.js');
test('pré-aquecimento só prepara títulos que tocam o intervalo e deduplica',()=>{
 const p=Object.create(KlipePlayer.prototype);
 const t={startSec:1,endSec:4,text:'A'};
 Object.assign(p,{t:2,cfg:{titles:[t,{...t,startSec:5,endSec:8},{...t,startSec:12,endSec:19}]},_titulos:new Map()});
 p._titulos.set(p._chaveTitulo(t),{pronto:true});
 let report;
 p.warmTitles(2,10,msg=>report=msg);assert.equal(report,'1/1 prontos');
 p.t=10;p.warmTitles(2,10,msg=>report=msg);assert.match(report,/Pausado/);
});
test('cache descarta decodificadores fora do trecho sem apagar os ativos',()=>{
 const p=Object.create(KlipePlayer.prototype);
 const t={startSec:0,endSec:1,text:'A'};
 Object.assign(p,{cfg:{titles:[t]},_titulos:new Map(),_tituloPronto:new Map()});
 let released=0;
 const make=()=>({pronto:true,video:{pause(){},removeAttribute(){},load(){},remove(){released++}}});
 p._titulos.set(p._chaveTitulo(t),make());p._titulos.set('old',make());
 p._trimTitles(0,1);
 assert.equal(released,1);assert.equal(p._titulos.size,1);assert.ok(p._titulos.has(p._chaveTitulo(t)));
})
