'use strict';
// Som e voz gerados no proprio computador: efeitos por sintese (sempre
// disponivel, so numpy), musica (ACE-Step 1.5) e narracao (Qwen3-TTS).
//
// Musica e voz sao OPCIONAIS e pesam GB: cada uma mora no seu ambiente
// (vendor/ace-step-1.5/.venv e .venv-voz), instalado so por quem quiser
// (tools/setup_musica.py, tools/setup_voz.py). O editor nunca importa PyTorch.
//
// Tudo que e gerado vai para DENTRO do projeto (projects/<slug>/audio/): um
// projeto distribuido nao pode apontar para arquivo que so existe nesta maquina.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const {spawn} = require('node:child_process');
const {resolveMedia} = require('./assistant-api');

const WIN = process.platform === 'win32';
const venvPython = dir => path.join(dir, WIN ? 'Scripts/python.exe' : 'bin/python');

// Le a ULTIMA linha JSON do stdout. O ACE-Step e o Qwen imprimem log no
// stdout; um JSON.parse do stdout inteiro falharia sempre.
function runJson(binary, args, {timeout = 60000, cwd, env, onJson} = {}) {
  return new Promise((resolve, reject) => {
    const p = spawn(binary, args, {cwd, env: {...process.env, PYTHONIOENCODING: 'utf-8', ...env},
      windowsHide: true, stdio: ['ignore', 'pipe', 'pipe']});
    let out = '', err = '', done = false;
    const finish = (e, v) => { if (done) return; done = true; clearTimeout(timer); e ? reject(e) : resolve(v); };
    const timer = setTimeout(() => { p.kill(); finish(Error('A geracao excedeu o tempo limite.')); }, timeout);
    p.on('error', e => finish(e));
    let resto = '';
    p.stdout.on('data', b => {
      out = (out + b).slice(-200000);
      if (!onJson) return;
      // Linhas JSON intermediarias (ex.: {"progresso": 0.5}) chegam enquanto roda.
      const linhas = (resto + b).split(/\r?\n/); resto = linhas.pop();
      for (const l of linhas) if (l.startsWith('{"progresso"')) { try { onJson(JSON.parse(l)); } catch {} }
    });
    p.stderr.on('data', b => { err = (err + b).slice(-12000); });
    p.on('close', code => {
      const linha = out.trim().split(/\r?\n/).reverse().find(l => l.trim().startsWith('{'));
      let data = null;
      try { data = linha ? JSON.parse(linha) : null; } catch {}
      if (data) return finish(null, data);
      finish(Error((err || out).trim().slice(-1500) || `Processo terminou com codigo ${code}.`));
    });
  });
}

async function readBody(req) {
  let size = 0; const chunks = [];
  for await (const c of req) { size += c.length; if (size > 1e6) throw Error('Pedido grande demais.'); chunks.push(c); }
  return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
}

function createSomAPI({root, pythonExe, ffbin}) {
  const publicDir = path.join(root, 'public'), jobs = new Map();
  const synth = path.join(root, 'tools', 'sintetizar_sfx.py');
  const voz = {
    python: () => process.env.KLIPE_VOZ_PYTHON || venvPython(path.join(root, '.venv-voz')),
    instalada: () => fs.existsSync(voz.python()) &&
      fs.existsSync(path.join(root, 'models', 'voz', 'Qwen3-TTS-12Hz-0.6B-Base')),
    custos: {disco_gb: 9.7, vram_gb: 2.5, instalar: 'python tools/setup_voz.py',
      resumo: 'Narracao em portugues com voz clonada (Qwen3-TTS, Apache 2.0). Usa a placa so enquanto gera.'},
  };
  const musica = {
    python: () => process.env.KLIPE_MUSICA_PYTHON || venvPython(path.join(root, 'vendor', 'ace-step-1.5', '.venv')),
    instalada: () => fs.existsSync(musica.python()) &&
      fs.existsSync(path.join(root, 'models', 'musica', 'acestep-v15-turbo')),
    custos: {disco_gb: 16.6, vram_gb: 6.5, instalar: 'python tools/setup_musica.py',
      resumo: 'Trilha instrumental a partir de uma descricao (ACE-Step 1.5, MIT). Precisa de placa NVIDIA.'},
  };
  let receitas = null;

  async function duracao(file) {
    const p = spawn(ffbin('ffprobe'), ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file], {windowsHide: true});
    let out = ''; p.stdout.on('data', b => { out += b; });
    await new Promise((ok, no) => { p.on('close', ok); p.on('error', no); });
    const d = Number(out.trim());
    if (!Number.isFinite(d) || d <= 0) throw Error('Nao consegui medir o audio gerado.');
    return Math.round(d * 1000) / 1000;
  }

  function saidaDoProjeto(slug, nome) {
    const rel = `projects/${slug}/audio/${nome}-${crypto.randomUUID().slice(0, 8)}.wav`;
    const abs = path.join(publicDir, rel);
    fs.mkdirSync(path.dirname(abs), {recursive: true});
    return {rel, abs};
  }

  // Arquivos do projeto que podem servir de voz de referencia. O que o
  // proprio painel gerou (efeito-, musica-, narracao-) fica de fora.
  const MIDIA = /\.(wav|mp3|m4a|aac|ogg|flac|mp4|mov|mkv|webm)$/i;
  function referencias(slug) {
    const base = path.join(publicDir, 'projects', slug), out = [];
    const andar = (dir, nivel) => {
      let itens = [];
      try { itens = fs.readdirSync(dir, {withFileTypes: true}); } catch { return; }
      for (const it of itens) {
        if (out.length >= 300 || it.name.startsWith('.')) continue;
        const abs = path.join(dir, it.name);
        if (it.isDirectory() && nivel < 3) andar(abs, nivel + 1);
        else if (it.isFile() && MIDIA.test(it.name) && !/^(efeito|musica|narracao)-/.test(it.name))
          out.push({src: path.relative(publicDir, abs).split(path.sep).join('/'), nome: path.relative(base, abs).split(path.sep).join('/')});
      }
    };
    andar(base, 0);
    return out.sort((a, b) => a.nome.localeCompare(b.nome));
  }

  function launch(slug, kind, task) {
    for (const [id, j] of jobs) if (j.finished && Date.now() - j.finished > 3600000) jobs.delete(id);
    // Uma geracao pesada por vez: musica e voz disputam a mesma placa.
    if ([...jobs.values()].some(j => j.status === 'running')) throw Error('Aguarde a geracao atual terminar.');
    const id = crypto.randomUUID(), job = {id, slug, kind, status: 'running', started: Date.now()};
    jobs.set(id, job);
    task(job).then(r => { job.result = r; job.status = 'done'; }, e => { job.error = e.message; job.status = 'error'; })
      .finally(() => { job.finished = Date.now(); });
    return {id, status: job.status};
  }

  function falhaLegivel(r) {
    // Falha prevista do gerador (nao instalado, sem placa...) vem com a receita do conserto.
    if (r && r.ok === false) throw Error([r.erro, r.detalhe, r.comofazer].filter(Boolean).join('\n'));
  }

  return async function som(req, res, url, slug) {
    if (!url.pathname.startsWith('/api/som/')) return false;
    const send = (status, data) => { res.writeHead(status, {'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store'}); res.end(JSON.stringify(data)); };
    try {
      if (req.headers.origin && new URL(req.headers.origin).host !== req.headers.host) throw Error('Origem da requisicao invalida.');
      if (!slug || !/^[a-zA-Z0-9_.-]+$/.test(slug) || slug === '.' || slug === '..' ||
          !fs.existsSync(path.join(publicDir, 'projects', slug, 'edit_config.json')))
        throw Error('Abra um projeto existente antes de gerar som.');

      if (req.method === 'GET' && url.pathname === '/api/som/estado') {
        if (!receitas) receitas = await runJson(pythonExe(), [synth, '--lista', '--json'], {cwd: root});
        send(200, {receitas,
          voz: {instalada: voz.instalada(), ...voz.custos},
          musica: {instalada: musica.instalada(), ...musica.custos}});
        return true;
      }
      if (req.method === 'GET' && url.pathname === '/api/som/referencias') {
        send(200, {arquivos: referencias(slug)}); return true;
      }
      if (req.method === 'GET' && url.pathname === '/api/som/job') {
        const job = jobs.get(url.searchParams.get('id'));
        if (!job || job.slug !== slug) { send(404, {error: 'Geracao nao encontrada neste projeto.'}); return true; }
        send(200, job); return true;
      }
      if (req.method !== 'POST') { send(405, {error: 'Metodo nao permitido.'}); return true; }
      const body = await readBody(req);

      if (url.pathname === '/api/som/efeito') {
        if (!receitas) receitas = await runJson(pythonExe(), [synth, '--lista', '--json'], {cwd: root});
        const receita = String(body.receita || '');
        if (!Object.prototype.hasOwnProperty.call(receitas, receita)) throw Error('Efeito desconhecido.');
        const seg = body.segundos === undefined ? receitas[receita].segundos : Number(body.segundos);
        const semente = body.semente === undefined ? 7 : Number(body.semente);
        if (!Number.isFinite(seg) || seg < 0.05 || seg > 30) throw Error('Duracao entre 0,05 e 30 segundos.');
        if (!Number.isInteger(semente) || semente < 0 || semente > 1e9) throw Error('Semente invalida.');
        const out = saidaDoProjeto(slug, `efeito-${receita}`);
        const r = await runJson(pythonExe(), [synth, receita, '--saida', out.abs, '--duracao', String(seg),
          '--semente', String(semente), '--json'], {cwd: root, timeout: 60000});
        falhaLegivel(r);
        const d = await duracao(out.abs);
        send(200, {clip: {src: out.rel, label: receitas[receita].descricao, baseDurationSec: d}});
        return true;
      }

      if (url.pathname === '/api/som/musica') {
        if (!musica.instalada()) throw Error('Musica nao instalada. Rode: ' + musica.custos.instalar);
        const descricao = String(body.descricao || '').trim();
        if (!descricao || descricao.length > 500) throw Error('Descreva a trilha (ate 500 caracteres).');
        const seg = Number(body.segundos);
        if (!Number.isFinite(seg) || seg < 10 || seg > 240) throw Error('Duracao da trilha entre 10 e 240 segundos.');
        const drop = body.drop === undefined || body.drop === null || body.drop === '' ? null : Number(body.drop);
        if (drop !== null && (!Number.isFinite(drop) || drop < 2 || drop > seg - 3)) throw Error('O drop precisa cair entre 2 s e (duracao - 3 s).');
        const bpm = body.bpm ? Number(body.bpm) : null;
        if (bpm !== null && (!Number.isInteger(bpm) || bpm < 40 || bpm > 220)) throw Error('BPM entre 40 e 220.');
        const semente = body.semente === undefined ? Math.floor(Math.random() * 1e6) : Number(body.semente);
        const out = saidaDoProjeto(slug, 'musica');
        const args = [path.join(root, 'tools', 'gerar_musica.py'), '--descricao', descricao,
          '--segundos', String(seg), '--saida', out.abs, '--semente', String(semente)];
        if (drop !== null) args.push('--drop', String(drop));
        if (body.descricaoDrop) args.push('--descricao-drop', String(body.descricaoDrop).slice(0, 500));
        if (bpm !== null) args.push('--bpm', String(bpm));
        send(202, launch(slug, 'musica', async () => {
          const r = await runJson(musica.python(), args, {cwd: root, timeout: 20 * 60000});
          falhaLegivel(r);
          const d = await duracao(out.abs);
          return {clip: {src: out.rel, label: 'Musica: ' + descricao.slice(0, 40), baseDurationSec: d},
            info: {semente: r.semente, drop: r.drop, salto_drop: r.salto_drop, carga_s: r.carga_s,
              geracao_s: r.geracao_s, vram_pico_gb: r.vram_pico_gb}};
        }));
        return true;
      }

      if (url.pathname === '/api/som/voz') {
        if (!voz.instalada()) throw Error('Narracao nao instalada. Rode: ' + voz.custos.instalar);
        const texto = String(body.texto || '').trim();
        if (!texto || texto.length > 2000) throw Error('Escreva o texto da narracao (ate 2000 caracteres).');
        const modo = body.modo === 'pronta' ? 'pronta' : 'clone';
        const args = [path.join(root, 'tools', 'narrar.py'), '--texto', texto, '--modo', modo];
        let referencia = null, refInicio = 0;
        if (modo === 'clone') {
          referencia = resolveMedia(publicDir, slug, body.refSrc);
          refInicio = body.refInicio === undefined ? 0 : Number(body.refInicio);
          if (!Number.isFinite(refInicio) || refInicio < 0 || refInicio > 36000) throw Error('Inicio da referencia invalido.');
          const refTexto = String(body.refTexto || '').trim();
          if (!refTexto || refTexto.length > 500) throw Error('Escreva o que e falado no audio de referencia.');
          if (body.autorizado !== true) throw Error('Confirme que a voz e sua ou que voce tem autorizacao da pessoa.');
          args.push('--ref-texto', refTexto);
        } else {
          // Eric e Ryan foram as mais inteligiveis em portugues (Whisper, 2026-12).
          args.push('--voz', String(body.voz || 'eric').replace(/[^A-Za-z_]/g, '').slice(0, 30));
        }
        if (body.instrucao) args.push('--instrucao', String(body.instrucao).slice(0, 200));
        const out = saidaDoProjeto(slug, 'narracao');
        args.push('--saida', out.abs);
        send(202, launch(slug, 'voz', async job => {
          if (referencia) {
            // Referencia vira WAV mono 24 kHz de no maximo 15 s: o modelo so
            // precisa de poucos segundos, e video/mp3 nao abrem no soundfile.
            const wav = out.abs.replace(/\.wav$/, '-ref.wav');
            await new Promise((ok, no) => {
              const p = spawn(ffbin('ffmpeg'), ['-v', 'error', '-y', '-ss', String(refInicio), '-i', referencia, '-t', '15', '-vn', '-ac', '1', '-ar', '24000', wav], {windowsHide: true});
              p.on('error', no); p.on('close', c => c === 0 ? ok() : no(Error('Nao consegui ler o audio de referencia.')));
            });
            args.push('--ref-audio', wav);
          }
          try {
            const r = await runJson(voz.python(), args, {cwd: root, timeout: 10 * 60000,
              onJson: m => { job.progresso = m.progresso; }});
            falhaLegivel(r);
            const d = await duracao(out.abs);
            return {clip: {src: out.rel, label: 'Narracao: ' + texto.slice(0, 40), baseDurationSec: d},
              info: {carga_s: r.carga_s, geracao_s: r.geracao_s, vram_pico_gb: r.vram_pico_gb}};
          } finally {
            if (referencia) fs.rmSync(out.abs.replace(/\.wav$/, '-ref.wav'), {force: true});
          }
        }));
        return true;
      }
      send(404, {error: 'Operacao desconhecida.'});
    } catch (e) { send(400, {error: e.message}); }
    return true;
  };
}

module.exports = {createSomAPI, runJson};
