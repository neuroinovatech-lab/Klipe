'use strict';
const test=require('node:test'), assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
test('resistência encerra ao fim da primeira volta e devolve a saída de áudio',async()=>{
  const info={},button={style:{}},report={style:{}},editor={},self={},audio=[],store=[];
  const media={playbackRate:1,addEventListener(){},removeEventListener(){}};
  const p={cfg:{videoClips:[{}]},video:media,canvas:media,_titulos:[],_brolls:[],_audios:[],_texturas:new Map()};
  let plays=0,tick,cleared=false,ready;
  const preview={p,ready:true,seekTo(t){assert.equal(t,0)},play(){plays++;this.playing=true},pause(){this.playing=false}};
  const doc={body:{append(){}},createElement(){return {style:{},querySelectorAll(){return [info,button,report]}}},addEventListener(){},removeEventListener(){}};
  const env={URLSearchParams,location:{search:'?diagnostico=resistencia'},window:self,top:self,document:doc,
    addEventListener(_,fn){ready=fn},NLE:{preview,sm:{getState(){return {videoDuration:3}}}},
    KlipeAudio:{start(){},monitorAudible(on){audio.push(on);return true}},navigator:{},PROJETO:'teste',
    performance:{now:()=>editor.time||0},sessionStorage:{setItem(k,s){store.push(JSON.parse(s))}},
    setInterval(fn){tick=fn;return 7},clearInterval(id){assert.equal(id,7);cleared=true}};
  vm.runInNewContext(fs.readFileSync(require.resolve('../public/klipe-resistencia.js'),'utf8'),env);
  ready();await button.onclick();
  for(let i=0;i<=72;i++){editor.time=i*1000/24;p.endurance.draw(i/24)}
  preview.playing=false;preview._atEnd=true;tick();
  assert.equal(plays,1);assert.equal(cleared,true);assert.equal(report.hidden,false);
  assert.deepEqual(audio,[false,true]);assert.equal(p.endurance,undefined);
  assert.equal(store.at(-1).status,'Volta concluída');assert.equal(store.at(-1).current.loops,1);
});
