'use strict';
const {promisify}=require('node:util');
const run=promisify(require('node:child_process').execFile);
const {KlipeMovimento:M}=require('./public/klipe-movimento');
const fs=require('node:fs/promises'),path=require('node:path');
async function scan(file,ff){
  // Analyze the saved sample, not any material outside the style library.
  const {stdout:b}=await run(ff,['-nostdin','-v','error','-i',file,'-t','8','-vf','fps=24,scale=72:128:flags=area','-pix_fmt','rgb24','-f','rawvideo','-'],{encoding:'buffer',maxBuffer:8*1024*1024,timeout:20000,windowsHide:true});
  const size=72*128*3,n=Math.floor(b.length/size),levels=[],colors=[];
  for(let f=0;f<n;f++){
    let l=0,col=0;
    for(let i=f*size;i<(f+1)*size;i+=3){
      l+=.3*b[i]+.59*b[i+1]+.11*b[i+2];col+=b[i]-b[i+2];
    }
    levels.push(l*3/size);colors.push(col*3/size);
  }
  const fx=[];
  for(let i=5;i<n-5;i++){
    if(levels[i]!==Math.max(...levels.slice(i-4,i+5)))continue;
    const base=Math.max(Math.min(...levels.slice(Math.max(0,i-10),i-3)),Math.min(...levels.slice(i+4,i+11)));
    const diff=levels[i]-base;
    if(diff<37)continue;
    let a=i,z=i;
    while(a>0&&levels[a-1]>base+diff*.16)a--;
    while(z<n-1&&levels[z+1]>base+diff*.16)z++;
    if(z-a>16)continue;
    fx.push({type:colors[i]>45?'warm':'flash',len:Math.max(5,z-a+3)/24,at:i/n,power:Math.min(74,Math.round(100*diff/(235-base))),align:'center'});
    i=z+5;
  }
  return fx;
}
async function save(dir,data,ff,detect=true){
  const obj=M.validate(data);
  if(!obj.fx.length&&detect){
    obj.fx=await scan(path.join(dir,'preview.mp4'),ff);obj.measured=true;
  }
  const file=path.join(dir,'moves.json');
  const tmp=file+'.'+require('crypto').randomUUID();
  await fs.writeFile(tmp,JSON.stringify(obj));
  await fs.rename(tmp,file);
  return obj;
}
async function read(dir){
  try{
    const data=JSON.parse(await fs.readFile(path.join(dir,'moves.json'),'utf8'));
    return {...M.validate(data),measured:!!data.measured};
  }catch{return M.validate(null);}
}
module.exports={scan,save,read};
