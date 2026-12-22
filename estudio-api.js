'use strict';
// Cria uma mídia derivada dentro do próprio projeto. Apenas o editor decide
// quando trocar a fonte da timeline e o usuário decide quando salvar.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const {spawn} = require('node:child_process');
const {createInterface} = require('node:readline');

function fail(status, message) {
  throw Object.assign(new Error(message), {status});
}

function sourceFile(publicDir, slug, src, reference=false) {
  if (typeof src !== 'string' || src.length > 4096) fail(400, 'Selecione um vídeo local.');
  const parts = src.replace(/^\//, '').split('/');
  if (parts.length < 3 || parts[0] !== 'projects' || parts[1] !== slug ||
      parts.some(s => !s || s === '.' || s === '..' || /[\\:\x00-\x1f]/.test(s))) {
    fail(400, 'Importe o vídeo para a pasta deste projeto.');
  }
  const name = parts.at(-1);
  if (!/\.(mp4|mov|m4v|mkv|avi|mts|m2ts|mxf|webm)$/i.test(name))
    fail(400, 'Escolha um vídeo compatível.');
  if (!reference && /^estudio-azul-[a-f0-9]{24}\.mp4$/i.test(name))
    fail(409, 'Restaure a fonte original antes de aplicar o tratamento de novo.');

  const root = fs.realpathSync(publicDir);
  const folder = path.join(root, 'projects', slug);
  const config = path.join(folder, 'edit_config.json');
  if (!fs.lstatSync(config).isFile()) fail(404, 'Projeto não encontrado.');
  let file = root, stat;
  for (const part of parts) {
    file = path.join(file, part);
    stat = fs.lstatSync(file);
    if (stat.isSymbolicLink()) fail(400, 'Importe uma cópia local do vídeo, sem links simbólicos.');
  }
  if (!stat.isFile() || !stat.size || !fs.realpathSync(file).startsWith(folder + path.sep))
    fail(400, 'A fonte deve ser um vídeo deste projeto.');
  const signature = JSON.stringify([file, stat.dev, stat.ino, stat.size, stat.mtimeMs, stat.ctimeMs]);
  return {file, folder, signature};
}

async function readBody(req) {
  if (!/^application\/json\b/i.test(req.headers['content-type'] || ''))
    fail(415, 'Envie os parâmetros do vídeo em JSON.');
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    if ((size += chunk.length) > 16384) fail(413, 'Pedido muito grande.');
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { fail(400, 'Pedido inválido.'); }
}

module.exports = function createStudioAPI({PUBLIC_DIR, pythonExe, ffbin}) {
  const root = path.dirname(PUBLIC_DIR);
  const tools = path.join(root, 'tools', 'estudio');
  const jobs = new Map();
  function environment() {
    const probe = ffbin('ffprobe');
    let ff = ffbin('ffmpeg');
    if (process.platform === 'darwin' && path.basename(path.dirname(ff)) === 'mac-previa') {
      const real = path.join(path.dirname(probe), 'ffmpeg');
      if (path.isAbsolute(real) && fs.existsSync(real)) ff = real;
    }
    const dirs = [ff, probe].filter(p => path.isAbsolute(p)).map(p => path.dirname(p));
    return {...process.env, PYTHONUTF8: '1', PYTHONUNBUFFERED: '1', PYTHONIOENCODING: 'utf-8',
      KLIPE_FFMPEG: ff, KLIPE_FFPROBE: probe,
      PATH: [...new Set(dirs), process.env.PATH || ''].join(path.delimiter)};
  }

  function run(job, input, temp, h264) {
    const args = [path.join(tools, 'processar.py'), input, temp];
    if (h264) args.push('--h264');
    const child = spawn(pythonExe(), args, {
      cwd: root, env: environment(), stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
    });
    return new Promise((resolve, reject) => {
      let err = '';
      child.on('error', reject);
      child.stderr.setEncoding('utf8').on('data', s => { err = (err + s).slice(-4096); });
      createInterface({input: child.stdout}).on('line', line => {
        let data;
        try { data = JSON.parse(line); } catch { return; }
        if (Number.isFinite(data?.progress))
          job.progress = Math.max(job.progress, Math.min(99, Math.round(data.progress)));
        if (typeof data?.message === 'string') job.message = data.message.slice(0, 350);
      });
      child.on('close', code => {
        if (code === 0) return resolve();
        reject(new Error(err.trim().split(/\r?\n/).pop().slice(-500) || 'Tratamento interrompido.'));
      });
    });
  }

  function start(slug, src, h264) {
    const {file, folder, signature} = sourceFile(PUBLIC_DIR, slug, src);
    if (/^base-camera-[a-f0-9]{24}\.mp4$/i.test(path.basename(file)))
      fail(409, 'Volte ao original antes de aplicar outro tratamento.');
    const hash = crypto.createHash('sha256').update(JSON.stringify(['azul-v1', signature, h264]));
    // Uma mudança no tratamento invalida o cache, sem ler todo o vídeo.
    for (const f of fs.readdirSync(tools).filter(n => /\.(py|m|metal|cl)$/.test(n)).sort())
      hash.update(f).update(fs.readFileSync(path.join(tools, f)));
    const id = hash.digest('hex').slice(0, 24);
    const name = 'estudio-azul-' + id + '.mp4';
    const output = path.join(folder, name);
    const rel = 'projects/' + slug + '/' + name;
    if (jobs.get(id)?.status === 'running') return jobs.get(id);
    const job = {id, slug, status:'running', progress:0, message:'Preparando o vídeo…'};
    const cached = fs.lstatSync(output, {throwIfNoEntry:false});
    if (cached && (!cached.isFile() || !cached.size)) fail(409, 'O destino do vídeo não está disponível.');
    if (!cached && api.isBusy()) fail(409, 'Há um vídeo em processamento. Aguarde o término e tente de novo.');
    jobs.set(id, job);
    const finish = error => {
      if (error) Object.assign(job, {status:'error', message:error.message});
      else Object.assign(job, {status:'done', progress:100, message:'Tratamento concluído.', src:rel});
      setTimeout(() => { if (jobs.get(id) === job) jobs.delete(id); }, 3600000).unref();
    };
    if (cached) { finish(); return job; }
    (async () => {
      const tempDir = fs.mkdtempSync(path.join(folder, '.estudio-'));
      const temp = path.join(tempDir, 'saida.mp4');
      try {
        await run(job, file, temp, h264);
        if (sourceFile(PUBLIC_DIR, slug, src).signature !== signature)
          throw new Error('O vídeo original mudou. Inicie o tratamento novamente.');
        const result = fs.lstatSync(temp);
        if (!result.isFile() || !result.size) throw new Error('O tratamento não produziu um vídeo.');
        // Publica o arquivo inteiro de uma vez, sem sobrescrever um destino já ocupado.
        fs.linkSync(temp, output);
      } finally {
        fs.rm(tempDir, {force:true, recursive:true}, () => {});
      }
    })().then(() => finish(), finish);
    return job;
  }

  async function api(req, res, url, project) {
    if (url.pathname !== '/api/estudio' && !url.pathname.startsWith('/api/estudio/')) return false;
    const send = (status, body) => {
      res.writeHead(status, {'Content-Type':'application/json; charset=utf-8', 'Cache-Control':'no-store'});
      res.end(JSON.stringify(body));
      return true;
    };
    try {
      const post = req.method === 'POST' && url.pathname === '/api/estudio';
      const body = post ? await readBody(req) : null;
      const slug = post ? body?.slug : url.searchParams.get('slug');
      if (typeof slug !== 'string' || !/^[\w.-]+$/.test(slug) || slug === '.' || slug === '..' ||
          (project && project !== slug) || (req.headers['x-projeto'] && req.headers['x-projeto'] !== slug))
        fail(400, 'Abra o projeto do vídeo e tente novamente.');
      if (post) {
        const job = start(slug, body.src, body.h264 === true);
        return send(job.status === 'running' ? 202 : 200, job);
      }
      const match = /^\/api\/estudio\/([a-f0-9]{24})$/.exec(url.pathname);
      const job = req.method === 'GET' && match && jobs.get(match[1]);
      if (!job || job.slug !== slug) fail(404, 'Tratamento não encontrado. Tente aplicar novamente.');
      return send(200, job);
    } catch (e) {
      const message = e.status ? e.message : e.code === 'ENOENT'
        ? 'Projeto, vídeo ou ferramenta de tratamento ausente.' : 'Não foi possível iniciar o tratamento.';
      return send(e.status || 422, {status:'error', message, error:message});
    }
  }
  api.isBusy = () => [...jobs.values()].some(j => j.status === 'running');
  api.source=(slug,src,reference=false)=>sourceFile(PUBLIC_DIR,slug,src,reference);
  api.environment=environment;
  return api;
};
