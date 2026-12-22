'use strict';
// Prévia local. Nunca grava o caminho da cópia no projeto.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFile } = require('node:child_process');
const run = require('node:util').promisify(execFile);
const jobs = new Map();
const limits = {720:1280, 1080:1920, 1440:2560, 2160:3840};

function sourceFile(root, slug, source) {
  if (!/^[\w.-]+$/.test(slug) || slug === '.' || slug === '..' || !source) throw Error('Projeto inválido');
  const dir = path.join(fs.realpathSync(root), 'projects', slug);
  const file = fs.realpathSync(path.resolve(root, source));
  if (!file.startsWith(dir + path.sep) || !/\.(mp4|m4v|mov|mkv|avi|webm|mts|mxf|m2ts)$/i.test(file))
    throw Error('Mídia fora do projeto');
  return file;
}

async function encode(ffbin, file, temp, size, job) {
  const {stdout} = await run(ffbin('ffprobe'), ['-v','error','-show_entries','format=duration',
    '-of','csv=p=0',file], {windowsHide:true,timeout:30000});
  const duration = Number(stdout.trim());
  const long = limits[size];
  const scale = "scale=w='if(gte(iw,ih),min(iw,"+long+"),min(iw,"+size+"))':"
    + "h='if(gte(iw,ih),min(ih,"+size+"),min(ih,"+long+"))':"
    + 'force_original_aspect_ratio=decrease:force_divisible_by=2:flags=fast_bilinear,format=yuv420p';
  const args = ['-hide_banner','-nostdin','-loglevel','error','-y','-progress','pipe:1','-i',file,
    '-map','0:v:0','-map','0:a:0?','-vf',scale,'-fps_mode','passthrough','-g','24',
    '-c:a','aac','-b:a','160k','-movflags','+faststart'];
  async function attempt(options) {
    const process = run(ffbin('ffmpeg'), [...args,...options,temp], {windowsHide:true,maxBuffer:32*1024*1024});
    process.child.stdout.on('data', chunk => {
      const us = /out_time_us=(\d+)/.exec(chunk);
      if (us && duration>0) job.percent = Math.min(99,Math.floor(+us[1]/duration/10000));
    });
    await process;
  }
  try {
    await attempt(process.platform==='darwin'
      ? ['-c:v','h264_videotoolbox','-allow_sw','0','-b:v',Math.max(3,Math.round(long*size*.004))+'M']
      : ['-c:v','h264_nvenc','-preset','p3','-cq','20','-b:v','0']);
  } catch (error) {
    if (process.platform!=='darwin' && !/nvenc|cuda|no capable devices|nvcuda/i.test(error.stderr || '')) throw error;
    await attempt(['-c:v','libx264','-preset','veryfast','-crf','19','-threads','4']);
  }
}

async function preview(root, slug, source, ffbin, size, create) {
  if (!Object.hasOwn(limits,size)) throw Error('Resolução inválida');
  const file = sourceFile(root, slug, source);
  const stat = fs.statSync(file);
  const key = crypto.createHash('sha256').update(JSON.stringify([1,file,stat.size,stat.mtimeMs,size])).digest('hex');
  const folder = path.join(fs.realpathSync(root),'.preview_cache','proxy');
  const output = path.join(folder,key+'.mp4');
  if (fs.existsSync(output)) return {state:'ready',url:'/.preview_cache/proxy/'+key+'.mp4'};
  if (create && !jobs.get(key)?.running) {
    if ([...jobs.values()].some(j => j.running)) return {state:'busy'};
    fs.mkdirSync(folder,{recursive:true});
    if (fs.realpathSync(folder) !== folder) throw Error('Diretório de cache inválido');
    const temp = path.join(folder,key+'.'+process.pid+'.part.mp4');
    const job = {running:true,percent:0};
    jobs.set(key,job);
    encode(ffbin,file,temp,size,job).then(()=>{
      fs.renameSync(temp,output);
      jobs.delete(key);
    }).catch(error=>{
      console.warn('[Proxy]',String(error.message).slice(-400));
      fs.rm(temp,{force:true},()=>{});
      job.running=false;
    });
  }
  const job = jobs.get(key);
  return !job ? {state:'idle'} : job.running ? {state:'running',percent:job.percent} : {state:'failed'};
}

module.exports = {preview,sourceFile};
