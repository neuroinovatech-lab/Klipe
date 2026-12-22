const {test}=require('node:test'),assert=require('node:assert/strict');
const {existing,chroma,balance,patchColor}=require('../public/klipe-review-tools.js');
test('amostras manuais ignoram reflexos, recortes e pontos discrepantes',()=>{
 const rgb=(v,n)=>Array(n).fill([...v,255]).flat();
 assert.deepEqual(patchColor([...rgb([204,156,120],80),...rgb([200,90,55],21),...rgb([255,238,185],20)]),[44,-4,-40]);
 assert.equal(patchColor([...rgb([7,9,12],70),...rgb([120,130,140],51)]),null);
 assert.equal(patchColor([]),null);
});
test('direção localiza uma história já montada mesmo com respiro',()=>{
 const old={startSec:492.742,endSec:517.851};
 assert.equal(existing([old],492.23,517.77,24),old);
 assert.equal(existing([old],492.23,512,24),undefined);
 assert.equal(existing([old],470,517.85,24),undefined);
 assert.equal(existing([old],NaN,517,24),undefined);
});
test('a análise de neutros exclui cores fortes, preto, transparência e altas luzes',()=>{
 const samples=Array(35).fill([126,120,114,255,255,0,0,255,12,18,14,255,251,236,222,255,125,135,145,0]).flat();
 assert.deepEqual(chroma(samples),[6,0,-6]);
 assert.equal(chroma(Array(100).fill([255,70,50,255]).flat()),null);
});
test('equilíbrio limita a correção por vez e preserva a luz do offset',()=>{
 const original=[0,0,17],d=balance([0,0,0],[6,0,-6],original);
 assert.ok(d[0]<0&&d[1]>0&&Math.hypot(...d.slice(0,2))<13);
 assert.equal(d[2],17);
 assert.deepEqual(original,[0,0,17]);
 assert.equal(balance(null,[0,0,0],original),null);
 assert.equal(balance([0,0,0],[-12,0,12],[98,0,5])[0],100);
});
