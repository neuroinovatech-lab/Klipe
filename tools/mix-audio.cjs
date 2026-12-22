// Ponte para os três WAV PCM16 do ForgeRender. A saída é PCM f32le intercalado.
const fs=require('node:fs');
const {Mixer,factor,slot}=require('../public/klipe-mix.js');
function reader(path){
  const fd=fs.openSync(path,'r'),head=Buffer.alloc(36);
  const read=(n,pos)=>{if(fs.readSync(fd,head,0,n,pos)!==n)throw Error('WAV incompleto')};
  read(12,0);
  if(head.toString('ascii',0,4)!=='RIFF'||head.toString('ascii',8,12)!=='WAVE')throw Error('Formato de áudio inválido');
  let pos=12,ok=false;
  for(;;){
    read(8,pos);
    const tag=head.toString('ascii',0,4),len=head.readUInt32LE(4);
    pos+=8;
    if(tag==='fmt '){
      read(16,pos);
      ok=head.readUInt16LE(0)===1&&head.readUInt16LE(2)===2&&head.readUInt32LE(4)===48000&&head.readUInt16LE(14)===16;
    }
    if(tag==='data'){
      if(!ok||len%4)throw Error('O stem precisa ser PCM estéreo 16 bits / 48 kHz');
      return {fd,pos,frames:len/4};
    }
    pos+=len+(len&1);
  }
}
const {paths,output,mix,gain,seconds,voice=[],routes}=JSON.parse(fs.readFileSync(0,'utf8'));
const dsp=new Mixer(48000,mix),sources=paths.map(reader),target=fs.openSync(output,'wx');
const block=8192,pcm=Buffer.alloc(block*4),result=Buffer.alloc(block*8);
const ins=Array.from({length:3+3*(dsp.mix.groups?.length||0)},()=>[new Float32Array(block),new Float32Array(block)]);
const left=new Float32Array(block),right=new Float32Array(block);
let vi=0;
for(let t=0;t<Math.round(seconds*48000);t+=block){
  const n=Math.min(block,Math.round(seconds*48000)-t);
  for(const [l,r] of ins){l.fill(0);r.fill(0)}
  sources.forEach(({fd,pos,frames},k)=>{
    const size=Math.min(n,Math.max(0,frames-t)),g=(k===0?gain:1)/32768;
    let [l,r]=ins[routes?.[k]??k];
    if(size&&fs.readSync(fd,pcm,0,size*4,pos+t*4)!==size*4)throw Error('Stem incompleto');
    for(let i=0;i<size;i++){
      let scale=g;
      if(k===0&&voice.length){
        const time=(t+i)/48000;
        while(vi<voice.length&&time>=voice[vi].endSec)vi++;
        const clip=voice[vi];
        if(clip&&time>=clip.startSec){
          [l,r]=ins[slot(dsp.mix,clip,0)];
          scale*=factor(clip,time-clip.startSec);
        }else [l,r]=ins[0];
      }
      l[i]+=pcm.readInt16LE(i*4)*scale;r[i]+=pcm.readInt16LE(i*4+2)*scale;
    }
  });
  dsp.process(ins,left,right);
  for(let i=0;i<n;i++){result.writeFloatLE(left[i],8*i);result.writeFloatLE(right[i],8*i+4)}
  fs.writeSync(target,result,0,8*n);
}
for(const {fd} of sources)fs.closeSync(fd);
fs.closeSync(target);
