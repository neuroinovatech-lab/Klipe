'use strict';
const fs=require('node:fs'),path=require('node:path'),{randomUUID}=require('node:crypto');
function atomicSave(file,data){
 const dir=path.dirname(file),tmp=path.join(dir,'.save-'+randomUUID()+'.tmp');
 fs.mkdirSync(dir,{recursive:true});
 const serialized=JSON.stringify(data,null,2);
 if(fs.existsSync(file)&&fs.readFileSync(file,'utf8')===serialized)return;
 const fd=fs.openSync(tmp,'wx',0o600);
 try{
   try{fs.writeFileSync(fd,serialized,'utf8');fs.fsyncSync(fd)}finally{fs.closeSync(fd)}
   fs.renameSync(tmp,file);
 }finally{try{fs.unlinkSync(tmp)}catch(e){if(e.code!=='ENOENT')throw e}}
}
function rate(fps){
 const f=Number(fps);
 if(!(f>0&&f<=1000))throw Error('Taxa de quadros inválida.');
 for(const base of [24000,30000,48000,60000,120000])if(Math.abs(f-base/1001)<.0005)return [1001,base];
 return Number.isInteger(f)?[1,f]:[1000000,Math.round(f*1000000)];
}
function timecodeFrames(tc,fps){
 if(!tc)return 0;
 const m=/^(\d{2}):(\d{2}):(\d{2})([:;])(\d{2,3})$/.exec(tc);
 const hz=Math.round(fps);
 if(!m||+m[2]>=60||+m[3]>=60||+m[5]>=hz)throw Error('Timecode de origem inválido: '+tc);
 const minutes=(+m[1])*60+(+m[2]);
 const drop=m[4]===';'?Math.round(hz/15):0;
 if(drop&&(![30,60,120].includes(hz)||Math.abs(fps-hz*1000/1001)>.001))
   throw Error('Confira a cadência drop-frame da mídia.');
 return (minutes*60+(+m[3]))*hz+(+m[5])-drop*(minutes-Math.floor(minutes/10));
}
async function origin(file,fps,probe=require('./klipe-binaries.cjs').resolveBinary('ffprobe')){
 const exec=require('node:util').promisify(require('node:child_process').execFile);
 const {stdout}=await exec(probe,['-v','error','-select_streams','v:0','-show_entries','stream=avg_frame_rate,r_frame_rate:stream_tags=timecode:format_tags=timecode','-of','json',file],{windowsHide:true,timeout:15000});
 const info=JSON.parse(stdout),v=info.streams?.[0];
 if(!v)throw Error('Vídeo ausente em '+path.basename(file));
 const tc=v.tags?.timecode||info.format?.tags?.timecode;
 if(!tc)return 0;
 const [n,den]=String(v.r_frame_rate||v.avg_frame_rate).split('/').map(Number);
 const rate=den&&n?n/den:fps;
 const start=timecodeFrames(tc,rate);
 if(start&&Math.abs(rate-fps)>.001)throw Error('A cadência do timecode difere da montagem em '+path.basename(file));
 return start;
}
function spine(config,time,esc,connections,sourceOrigin=0,frameDur='1/24s'){
 const list=(config.videoClips||[]).slice().sort((a,b)=>a.startSec-b.startSec);
 const warn=[];
 if(!list.length)list.push({startSec:0,endSec:config.videoDuration});
 let end=0;
 for(const c of list){
   if(c.src&&c.src!==config.videoSrc||Math.abs(c.startSec-end)>.00001||c.endSec<=c.startSec||Number(c.speed??1)!==1)
     throw Error('Confira as fontes, lacunas e velocidades da faixa principal antes de exportar o XML.');
   end=c.endSec;
 }
 if(Math.abs(end-config.videoDuration)>1/config.fps)throw Error('A duração da montagem diverge da faixa principal.');
 const rows=list.map((c,i)=>{
   const start=(c.srcStart??c.startSec)+sourceOrigin;
   const markers=new Map();
   let inside='';
   for(const x of connections){
     if(!(x.at>=c.startSec&&x.at<c.endSec))continue;
     const at=time(start+x.at-c.startSec);
     if(x.marker){
       if(at===time(start+c.endSec-c.startSec))continue;
       markers.set(at,markers.has(at)?markers.get(at)+' / '+x.marker:x.marker);
     }else inside+=x.xml.replace('offset="@time"','offset="'+at+'"');
   }
   for(const [at,value] of markers)
     inside+='              <marker start="'+at+'" duration="'+frameDur+'" value="'+esc(value)+'"/>\n';
   return '            <asset-clip ref="r1" offset="'+time(c.startSec)+'" name="'+esc(c.label||c.id||'Plano '+(i+1))+'" duration="'+time(c.endSec,c.startSec)+'" start="'+time(start)+'" format="r0" tcFormat="NDF">\n'+inside+'            </asset-clip>\n';
 });
 if((config.sfx||[]).length||(config.musicTracks||[]).length)warn.push('SFX e música separados não seguem no XML.');
 if((config.zooms||[]).length||(config.titles||[]).length)warn.push('Confira marcadores e composições de título e zoom.');
 if((config.brolls||[]).some(b=>b.alpha||b.surface))warn.push('Camadas com máscara ou superfície devem ser compostas à parte.');
 if(list.some(c=>c.cameraLut||c.colorNodes||c.advancedGrade||c.cameraGrade))warn.push('A correção de cor deve ser refeita no destino.');
 return {xml:rows.join(''),warn};
}
module.exports={atomicSave,rate,spine,timecodeFrames,origin};
