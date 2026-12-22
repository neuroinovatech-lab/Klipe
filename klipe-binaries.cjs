'use strict';
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
function readConfig(file){
  try{return JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,''))||{}}catch{return {}}
}
function resolveBinary(name,{root=__dirname,settings,env=process.env,platform=process.platform,dirs,home=os.homedir()}={}){
  if(!['ffmpeg','ffprobe'].includes(name))throw Error('Binário de mídia inválido');
  const win=platform==='win32',mac=platform==='darwin';
  const valid=p=>{
    if(typeof p!=='string'||!path.isAbsolute(p)||(!win&&/\.exe$/i.test(p)))return false;
    try{fs.accessSync(p,win?fs.constants.F_OK:fs.constants.X_OK);return fs.statSync(p).isFile()}catch{return false}
  };
  const bin=name+(win?'.exe':'');
  const runtime=readConfig(path.join(root,'.klipe-runtime.json'));
  if(!settings){
    settings={};
    for(const dir of [path.join(env.LOCALAPPDATA||home,'Klipe'),root]){
      const saved=readConfig(path.join(dir,'klipe_settings.json'));
      for(const key of ['ffmpeg_path','ffprobe_path']){
        if(!settings[key]&&typeof saved[key]==='string')settings[key]=saved[key].trim();
      }
    }
  }
  for(const [candidate,ff] of [[env['KLIPE_'+name.toUpperCase()],env.KLIPE_FFMPEG],
    [settings[name+'_path'],settings.ffmpeg_path],[runtime[name],runtime.ffmpeg]]){
    if(valid(candidate))return candidate;
    if(name==='ffprobe'&&valid(ff)){
      const sibling=path.join(path.dirname(ff),bin);
      if(valid(sibling))return sibling;
    }
  }
  const locations=dirs??[path.join(env.LOCALAPPDATA||home,'Klipe','ffmpeg','bin'),
    ...(win?['C:/ffmpeg/bin']:[]),...(env.PATH||env.Path||'').split(path.delimiter),
    ...(mac?['/opt/homebrew/bin','/usr/local/bin','/opt/homebrew/opt/ffmpeg/bin','/usr/local/opt/ffmpeg/bin']:[])];
  return locations.filter(p=>path.isAbsolute(p)).map(p=>path.join(p,bin)).find(valid)||name;
}
module.exports={resolveBinary};
