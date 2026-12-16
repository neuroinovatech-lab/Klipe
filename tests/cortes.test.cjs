const test = require('node:test');
const assert = require('node:assert/strict');
const {clipsFor,clock} = require('../public/klipe-cortes.js');
const state = {videoDuration:100, shortsClips:[{id:'a',topic:'Teste',startSec:15,endSec:26.256}]};
const render = {startSec:15,endSec:26.2561,file:'Reels/01 final.mp4',poster:'Reels/01.jpg',duration:13.72};

test('Cortes associa por ID e intervalo e mantém o tempo final separado do original',()=>{
  const original=JSON.stringify(state);
  const [clip]=clipsFor(state,'minha-aula',{a:render});
  assert.equal(clip.url,'/projects/minha-aula/renders/Reels/01%20final.mp4');
  assert.equal(clip.poster,'/projects/minha-aula/renders/Reels/01.jpg');
  assert.deepEqual([clip.title,clip.start,clip.end,clip.duration],['Teste',15,26.256,13.72]);
  assert.equal(JSON.stringify(state),original);
});
test('Cortes usa o trecho se o render faltar ou se a edição mudar',()=>{
  for (const rows of [{},{other:render},{a:{...render,endSec:25}},{a:{...render,startSec:14}}]) {
    const [clip]=clipsFor(state,'aula',rows);
    assert.equal(clip.url,'');
    assert.equal(clip.poster,'');
    assert.equal(clip.duration,null);
  }
});
test('Cortes só aceita mídia relativa à pasta de renders do projeto',()=>{
  for(const file of ['../externo.mp4','https://exemplo.org/x.mp4','/foo.mp4','foo\\..\\x.mp4','%2e%2e/x.mp4','out.json']) {
    assert.equal(clipsFor(state,'teste',{a:{...render,file}})[0].url,'');
  }
  assert.equal(clipsFor(state,null,{a:render})[0].url,'');
});
test('Cortes tolera listas vazias, limita os intervalos e formata aulas longas',()=>{
  assert.deepEqual(clipsFor({},'teste',{}),[]);
  const clips=clipsFor({videoDuration:20,shortsClips:[null,{startSec:22,endSec:30},{startSec:5,endSec:4},...state.shortsClips]},'teste',{});
  assert.equal(clips.length,1);
  assert.equal(clips[0].end,20);
  assert.equal(clock(3800.3),'01:03:20');
});
test('Cortes liga o SFX ao tempo local do MP4 e rejeita fontes ou tempos inválidos',()=>{
  const sound={start:.6,at:.8,end:1,label:'Flash',file:'sfx/efeito 01.wav'};
  const timeline={titles:[{start:1,end:3,label:'Meta'}],voice:[1,80,10],
    sfx:[sound,{...sound,at:1.1},{...sound,end:20},{...sound,file:'../voz.wav'},
      {...sound,file:'https://site/audio.wav'},null]};
  const [item]=clipsFor(state,'teste',{a:{...render,timeline}});
  assert.equal(item.timeline.sfx.length,1);
  assert.equal(item.timeline.sfx[0].url,'/projects/teste/renders/sfx/efeito%2001.wav');
  assert.equal(item.timeline.sfx[0].at,.8);
  assert.equal(item.timeline.titles[0].start,1);
  assert.equal(clipsFor(state,'teste',{a:{...render,timeline,startSec:0}})[0].timeline,null);
  assert.equal(clipsFor(state,'teste',{a:render})[0].timeline,null);
});
