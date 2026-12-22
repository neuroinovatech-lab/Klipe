const {test}=require('node:test');
const assert=require('node:assert/strict');
const {KlipePlayer}=require('../public/klipe_player.js');
function create(t,proxy=true) {
  const queue=new Map(),frames=[],requests=[];
  let n=0;
  global.requestAnimationFrame=f=>{queue.set(++n,f);return n};
  global.cancelAnimationFrame=k=>queue.delete(k);
  function tick(){const jobs=[...queue.values()];queue.clear();for(const f of jobs)f()}
  class Video extends EventTarget{
    readyState=4; duration=100; seeking=false; time=0;
    get currentTime(){return this.time}
    set currentTime(v){this.seeking=true;this.time=v;requests.push(v)}
    done(){this.seeking=false;this.dispatchEvent(new Event('seeked'))}
  }
  const video=new Video(),copy=proxy?new Video():null;
  const p=Object.assign(Object.create(KlipePlayer.prototype),{video,_scrubProxy:copy,
    _proxySource:'source',cfg:{videoSrc:'source',fps:24},duracao:100,
    prepareScrub(){},desenhar(f){frames.push(f)}});
  t.after(()=>{p._stopScrub();delete global.requestAnimationFrame;delete global.cancelAnimationFrame});
  return {p,video,copy,frames,requests,tick};
}
test('um pedido por quadro de tela, sem reiniciar a decodificação a cada movimento',t=>{
  const {p,copy,frames,requests,tick,video}=create(t);
  p.scrub(1);p.scrub(2);p.scrub(3);tick();
  p.scrub(20);tick();p.scrub(5);tick();
  assert.deepEqual(requests,[3]);copy.done();tick();copy.done();
  assert.deepEqual(requests,[3,5]);assert.deepEqual(frames.map(f=>f.time),[3,5]);
  assert.equal(video.currentTime,0);
});
test('ao soltar, um quadro atrasado da cópia não substitui o original',t=>{
  const {p,copy,frames,tick}=create(t);
  p.scrub(50);tick();p._stopScrub();copy.done();tick();
  assert.equal(frames.length,0);
});
test('sem cópia leve, usa a fonte e respeita a janela de um Short',t=>{
  const {p,video,requests,tick,frames}=create(t,false);
  p.janelaShort={inicio:12};p.scrub(30);tick();video.done();p.scrub(2);tick();video.done();
  assert.deepEqual(requests,[42,14]);assert.deepEqual(frames.map(f=>f.time),[30,2]);
});
test('parar o mouse sem soltar refina a última posição do cursor',async t=>{
  const {p}=create(t);
  let exact;
  p.seek=time=>{p._stopScrub();exact=time};
  p.scrub(22);p.scrub(42.4321);
  await new Promise(ok=>setTimeout(ok,240));
  assert.equal(exact,42.4321);assert.equal(p._scrub,null);
});
