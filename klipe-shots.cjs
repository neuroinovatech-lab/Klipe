'use strict';
const {sourceFile}=require('./desktop-proxy');
const {promisify}=require('node:util');
const exec=promisify(require('node:child_process').execFile);
const fs=require('node:fs');
const cache=new Map();
let busy=false;
function parse(log){
  const list=[];
  for(const match of log.matchAll(/pts_time:\s*([\d.]+)[^\r\n]*\r?\n\s*lavfi\.scene_score=([\d.]+)/g)){
    const at=+match[1],score=+match[2];
    if(at>=.1&&score>=.02&&score<=1&&Number.isFinite(at))list.push({at,score});
  }
  return list;
}
function detect(root,slug,source,ffbin){
  const file=sourceFile(root,slug,source.replace(/^\/+/,''));
  const {size,mtimeMs}=fs.statSync(file);
  const key=JSON.stringify([file,size,mtimeMs]);
  if(cache.has(key))return cache.get(key);
  if(busy)return {state:'busy'};
  busy=true;
  const job={state:'running'};
  if(cache.size>=20)cache.delete(cache.keys().next().value);
  cache.set(key,job);
  exec(ffbin('ffmpeg'),['-nostdin','-v','error','-threads','4','-i',file,'-map','0:v:0','-an','-sn','-dn',
    '-vf',"scale=192:108:flags=fast_bilinear,select='gte(scene,0.02)',metadata=mode=print:file=-",
    '-f','null','-'],{windowsHide:true,timeout:1800000,maxBuffer:12*1024*1024})
    .then(({stdout})=>{job.shots=parse(stdout);job.state='ready'})
    .catch(()=>{job.state='failed';setTimeout(()=>cache.delete(key),30000).unref()})
    .finally(()=>{busy=false});
  return job;
}
module.exports={detect,parse};
