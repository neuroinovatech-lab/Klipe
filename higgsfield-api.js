'use strict';
// Cenas geradas no Higgsfield (api.higgsfield.ai) para entrar como b-roll.
//
// Tres regras que valem explicar, porque cada uma protege dinheiro:
//
// 1. O que se gera e EXATAMENTE o que foi orcado. O /estimar monta o pedido,
//    pergunta o preco ao Higgsfield (de graca) e guarda o pedido aqui, com um
//    id. O /gerar so aceita esse id e o mesmo valor que a pessoa viu: mudar
//    qualquer campo na tela pede um preco novo. Assim o numero mostrado nao
//    tem como ser de outro pedido.
//
// 2. A chave so vai para o endereco do proprio Higgsfield. O status_url vem
//    na resposta da API; se um dia apontar para outro servidor, a chave nao
//    segue. O download do video (CDN) e o envio do quadro (URL assinada) vao
//    sem chave nenhuma.
//
// 3. O pedido fica anotado na pasta do projeto (higgsfield.json). Se o Klipe
//    fechar no meio, a geracao continua la e ja foi paga; ao reabrir o
//    projeto ele retoma o acompanhamento e baixa o video.
//
// Docs: https://docs.higgsfield.ai/docs/llms.txt
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const {spawn} = require('node:child_process');
const {Readable} = require('node:stream');
const {pipeline} = require('node:stream/promises');

const BASE_PADRAO = 'https://api.higgsfield.ai';
const SEM_CHAVE = 'Sem chave do Higgsfield. Crie uma em console.higgsfield.ai e cole aqui (formato id:segredo).';

// Valores aceitos pelo Cinema Studio 4.0, copiados do schema da API.
// Campo vazio = o "diretor" do modelo escolhe; "auto" e recusado pela API.
const DIRECAO = {
  camera_movement: ['static-shot', 'slow-zoom-in', 'slow-zoom-out', 'dolly-in', 'dolly-out', 'dolly-zoom',
    'crush-zoom', 'tracking', 'side-tracking', 'handheld', 'pov', 'snorricam', 'robot-arm', 'drone-orbit',
    'aerial-pullback', 'helicopter-shot', 'crane-up', 'crane-down', 'pedestal-up', 'pedestal-down', 'tilt-up',
    'tilt-down', 'pan-left', 'pan-right', 'whip-pan', 'arc-left', 'arc-right', 'truck-left', 'truck-right',
    'slider-left', 'slider-right', 'rack-focus', 'bullet-time'],
  genre: ['epic', 'drama', 'noir', 'comedy', 'horror', 'action'],
  era: ['1960s', '1980s', '1990s', '2000s', '2020s'],
  light: ['silhouette', 'practicals', 'window', 'overhead-fall', 'contre-jour', 'soft-cross'],
  pacing: ['chaotic', 'dynamic', 'calm', 'single-shot'],
  camera_lens: ['clean-sharp', 'anamorphic', 'vintage-anamorphic', 'warm-vintage', 'halation-vintage'],
  camera_model: ['modern', '35mm-film', '8mm-film', 'dv-camcorder'],
  camera_aperture: ['f14-wide-open', 'f4-moderate', 'f11-deep-focus'],
  color_palette: ['static-noon', 'twilight-fable', 'back-row-kissing-seats', 'on-the-other-side-of-the-porthole',
    'the-emerald-ambush', 'highway-standoff', 'the-faded-fresco', 'oil-ochre', 'the-mountain-convent',
    'ghost-in-the-code', 'pink-velvet', 'two-days-to-the-horizon', 'industrial-fog', 'stairs-go-up', 'field-post',
    'home-is-the-next-gas-station', 'glossy-flesh', 'the-crimson-ballet', 'neon-rain-at-midnight',
    'the-morning-after-rain', 'the-iron-borough', 'the-ground', 'the-investigation', 'turquoise-mirage',
    'a-dream-in-color', 'breakfast-on-schedule', 'favela-gold', 'a-hotel-for-one', 'after-dark', 'crimson-vigi',
    'the-neighbors-saw-everything', 'the-grey-channel', 'mirage-at-noon', 'bubblegum-boulevard', 'yellow-room',
    'the-earth-keeps-things-reluctantly', 'tropic-fever-dream', 'bioluminescent-night',
    'dont-turn-it-off-im-watching', 'the-silk-curtain-falls', 'the-butterfly', 'playtime', 'wallpaper-romance',
    'overtime', 'the-way-home-is-longer', 'everyone-speaks-in-whispers', 'runaway-summer', 'amber-wasteland',
    'the-circus', 'gasoline-sunset'],
};

const ASPECTOS = ['9:16', '16:9', '4:3', '1:1', '3:4', '21:9'];

// quadro: null = so texto; 'inicio' = o quadro do cursor e o primeiro quadro
// do video; 'referencia' = o quadro pode entrar como referencia de estilo;
// 'pessoa' = varios quadros da pessoa viram as fotos de referencia dela.
// duracao: [min, max, padrao] em segundos inteiros, do schema de cada modelo.
const MODELOS = {
  cinema: {
    endpoint: 'higgsfield/cinema-studio/4.0', nome: 'Cinema Studio 4.0',
    resumo: 'Cena nova a partir do texto, com direção de câmera, luz e cor.',
    quadro: 'referencia', textoObrigatorio: true, textoMax: 4000, duracao: [4, 30, 5],
    resolucoes: ['480p', '720p'], resolucao: '720p', aspectos: ASPECTOS, audio: 'generate_audio', direcao: true,
  },
  'seedance-texto': {
    endpoint: 'bytedance/seedance-2.5/text-to-video', nome: 'Seedance 2.5 — texto',
    resumo: 'Cena nova a partir do texto. Vai até 1080p.',
    quadro: null, textoObrigatorio: true, textoMax: 4000, duracao: [4, 30, 5],
    resolucoes: ['480p', '720p', '1080p'], resolucao: '720p', aspectos: ASPECTOS, audio: 'generate_audio',
  },
  'seedance-quadro': {
    endpoint: 'bytedance/seedance-2.5/image-to-video', nome: 'Seedance 2.5 — anima o quadro',
    resumo: 'Parte do quadro do vídeo no cursor e anima. O formato segue o do vídeo.',
    quadro: 'inicio', textoObrigatorio: false, textoMax: 4000, duracao: [4, 30, 5],
    resolucoes: ['480p', '720p', '1080p'], resolucao: '720p', aspectos: null, audio: 'generate_audio',
  },
  'kling-quadro': {
    endpoint: 'kling-video/v3.0/std/image-to-video', nome: 'Kling 3.0 — anima o quadro',
    resumo: 'Parte do quadro do vídeo no cursor e anima. O formato segue o do vídeo.',
    quadro: 'inicio', textoObrigatorio: true, textoMax: 2500, duracao: [3, 15, 5],
    resolucoes: null, aspectos: null, audio: 'sound',
  },
  // A API aceita ate 30 fotos; 6 quadros do mesmo video ja cobrem frente,
  // lado e perto, e cada um e um envio a mais antes do preco aparecer.
  'seedance-pessoa': {
    endpoint: 'bytedance/seedance-2.5/reference-to-video', nome: 'Seedance 2.5 — pessoa em cena nova',
    resumo: 'Põe a pessoa do vídeo num cenário novo, a partir de quadros em que o rosto aparece.',
    quadro: 'pessoa', textoObrigatorio: true, textoMax: 4000, duracao: [4, 30, 5], maxFotos: 6,
    resolucoes: ['480p', '720p', '1080p'], resolucao: '720p', aspectos: ASPECTOS, audio: 'generate_audio',
  },
};

const vazio = v => v === undefined || v === null || v === '';

/** O pedido precisa do quadro do cursor? */
function precisaQuadro(modeloId, campos = {}) {
  const m = MODELOS[modeloId];
  return !!m && (m.quadro === 'inicio' || m.quadro === 'pessoa' || (m.quadro === 'referencia' && campos.usarQuadro === true));
}

/** Os pontos do video (s) de onde saem as fotos da pessoa: 1 a maxFotos, sem repetir. */
function temposDaPessoa(modeloId, campos = {}) {
  const m = MODELOS[modeloId];
  const lista = Array.isArray(campos.tempos) ? campos.tempos.map(Number) : [];
  if (lista.some(t => !Number.isFinite(t) || t < 0 || t > 36000)) throw Error('Ponto do vídeo inválido nas fotos da pessoa.');
  const unicos = [...new Set(lista.map(t => Math.round(t * 1000) / 1000))];
  if (!unicos.length) throw Error('Escolha pelo menos um quadro em que o rosto apareça.');
  if (unicos.length > m.maxFotos) throw Error(`No máximo ${m.maxFotos} quadros da pessoa.`);
  return unicos;
}

/** Monta o corpo exato que vai para a API. Lanca com mensagem para a tela.
 *  So entra campo que o schema do modelo tem: a API recusa o resto.
 *  `imagem` e uma URL, ou a lista delas no modo pessoa. */
function montarPedido(modeloId, campos = {}, imagem = null) {
  const m = MODELOS[modeloId];
  if (!m) throw Error('Modelo desconhecido.');
  // Video que parece real de uma pessoa real: so com o sim dela, como a voz clonada.
  if (m.quadro === 'pessoa' && campos.autorizado !== true)
    throw Error('Só dá para pôr em cena você ou quem autorizou. Marque a confirmação.');
  const corpo = {};
  const texto = String(campos.prompt == null ? '' : campos.prompt).trim();
  if (m.textoObrigatorio && !texto) throw Error('Descreva a cena.');
  if (texto.length > m.textoMax) throw Error(`Descrição longa demais (até ${m.textoMax} caracteres).`);
  if (texto) corpo.prompt = texto;

  const [dmin, dmax, dpad] = m.duracao;
  const dur = vazio(campos.duration) ? dpad : Number(campos.duration);
  if (!Number.isInteger(dur) || dur < dmin || dur > dmax)
    throw Error(`Duração entre ${dmin} e ${dmax} segundos, em segundos inteiros.`);
  corpo.duration = dur;

  if (m.resolucoes) {
    const r = vazio(campos.resolution) ? m.resolucao : String(campos.resolution);
    if (!m.resolucoes.includes(r)) throw Error('Resolução não disponível neste modelo.');
    corpo.resolution = r;
  }
  if (m.aspectos) {
    const a = vazio(campos.aspect_ratio) ? '9:16' : String(campos.aspect_ratio);
    if (!m.aspectos.includes(a)) throw Error('Formato não disponível neste modelo.');
    corpo.aspect_ratio = a;
  }
  // O padrao da API e COM som. Aqui e sem: o Klipe toca b-roll mudo, e som
  // pedido a toa e cena mais cara que ninguem ouve.
  if (m.audio === 'generate_audio') corpo.generate_audio = campos.audio === true;
  else if (m.audio === 'sound') corpo.sound = campos.audio === true ? 'on' : 'off';

  if (m.direcao) {
    for (const [k, ops] of Object.entries(DIRECAO)) {
      if (vazio(campos[k])) continue;
      if (!ops.includes(campos[k])) throw Error(`Valor inválido em ${k}.`);
      corpo[k] = campos[k];
    }
  }
  if (m.quadro === 'pessoa') {
    const fotos = Array.isArray(imagem) ? imagem.filter(Boolean) : [];
    if (!fotos.length || fotos.length > m.maxFotos) throw Error('Faltam as fotos da pessoa.');
    corpo.image_urls = fotos;
  } else if (precisaQuadro(modeloId, campos)) {
    const url = Array.isArray(imagem) ? imagem[0] : imagem;
    if (!url) throw Error('Falta o quadro do vídeo.');
    if (m.quadro === 'inicio') corpo.image_url = url;
    else corpo.image_urls = [url];
  }
  return {endpoint: m.endpoint, corpo};
}

/** id:segredo, como o console do Higgsfield entrega. */
function chaveValida(k) {
  return typeof k === 'string' && k.length <= 400 && /^[^\s:]+:[^\s:]+$/.test(k.trim());
}

function catalogo() {
  return Object.entries(MODELOS).map(([id, m]) => ({
    id, nome: m.nome, resumo: m.resumo, quadro: m.quadro, textoObrigatorio: m.textoObrigatorio,
    textoMax: m.textoMax, duracao: m.duracao, resolucoes: m.resolucoes, resolucao: m.resolucao,
    aspectos: m.aspectos, direcao: !!m.direcao, maxFotos: m.maxFotos || 0,
  }));
}

function mensagemErro(status, d, txt) {
  let det = d && (d.detail !== undefined ? d.detail : d.error !== undefined ? d.error : d.message);
  if (det && typeof det !== 'string') {
    det = Array.isArray(det) ? det.map(x => (x && (x.msg || x.message)) || JSON.stringify(x)).join('; ') : JSON.stringify(det);
  }
  det = String(det || txt || '').slice(0, 400);
  if (status === 401 || status === 403) return 'O Higgsfield recusou a chave. Confira o id e o segredo em console.higgsfield.ai.';
  if (status === 402) return 'Sem saldo no Higgsfield para isso. ' + det;
  if (status === 404 || status === 423 || status === 503) return `Modelo indisponível no Higgsfield agora (HTTP ${status}). Tente outro.`;
  if (status === 422 || status === 400) return 'O Higgsfield recusou o pedido: ' + det;
  if (status === 429) return 'Muitos pedidos seguidos ao Higgsfield. Espere um pouco.';
  return `Higgsfield respondeu HTTP ${status}. ${det}`.trim();
}

// O navegador normaliza a imagem e a fala antes de solicitar um orçamento.
function referencia(valor, voz, duracao) {
  if (valor == null) return null;
  if (typeof valor !== 'string' || !valor || valor.length > (voz ? 2000000 : 4200000))
    throw Error('Referência inválida ou muito grande.');
  const b = Buffer.from(valor, 'base64');
  if (!voz) {
    if (b.length < 100 || b.readUInt16BE(0)!==0xffd8 || b.readUInt16BE(b.length-2)!==0xffd9)
      throw Error('Foto inválida.');
  } else {
    if (b.length<=44 || b.toString('ascii',0,4)!=='RIFF' || b.toString('ascii',8,16)!=='WAVEfmt ' ||
        b.readUInt32LE(16)!==16 || b.readUInt16LE(20)!==1 || b.readUInt16LE(22)!==1 ||
        b.readUInt32LE(24)!==24000 || b.readUInt16LE(34)!==16 || b.toString('ascii',36,40)!=='data' ||
        b.readUInt32LE(40)!==b.length-44 || (b.length-44)%2) throw Error('Fala inválida.');
    if ((b.length-44)/48000>duracao) throw Error('Aumente a duração para incluir toda a fala.');
  }
  return b;
}
async function readBody(req, limite=1e6) {
  let size = 0; const chunks = [];
  for await (const c of req) { size += c.length; if (size > limite) throw Error('Pedido grande demais.'); chunks.push(c); }
  return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
}

const FINAL = new Set(['pronto', 'falhou', 'cancelado']);
const dormir = ms => new Promise(r => setTimeout(r, ms));

function createHiggsfieldAPI({root, ffbin, obterChave, gravarChave, registrarGasto,
  base = process.env.HIGGSFIELD_BASE || BASE_PADRAO, fetchFn = fetch,
  espera = {inicial: 2000, max: 10000}, maxSimultaneas = 3, extrairQuadro = null}) {
  const publicDir = path.join(root, 'public');
  const origem = new URL(base).origin;
  const preparos = new Map();      // id -> pedido orcado, ainda nao enviado
  const jobs = new Map();          // id -> pedido enviado
  const seguindo = new Set();
  const retomados = new Set();     // projetos cujos pedidos ja foram relidos
  let parado = false;              // parar(): encerra o acompanhamento (testes)

  // ── chamada autenticada: so para o endereco do Higgsfield ──
  async function hf(metodo, alvo, corpo, {extra = {}, chave} = {}) {
    const url = new URL(alvo, base);
    if (url.origin !== origem) {
      const e = Error('O Higgsfield indicou um endereço de outro servidor; a chave não vai para lá.');
      e.fatal = true; throw e;
    }
    const k = (chave || obterChave() || '').trim();
    if (!k) throw Error(SEM_CHAVE);
    const headers = {Authorization: 'Key ' + k, Accept: 'application/json', ...extra};
    if (corpo !== undefined) headers['Content-Type'] = 'application/json';
    let r;
    try {
      r = await fetchFn(url, {method: metodo, headers, body: corpo === undefined ? undefined : JSON.stringify(corpo),
        signal: AbortSignal.timeout(60000)});
    } catch (e) {
      const err = Error('Sem conexão com o Higgsfield (' + (e.cause && e.cause.code || e.message) + ').');
      err.rede = true; throw err;
    }
    const txt = await r.text();
    let d = null; try { d = JSON.parse(txt); } catch {}
    if (!r.ok) { const e = Error(mensagemErro(r.status, d, txt)); e.status = r.status; throw e; }
    return d || {};
  }

  async function estimar(endpoint, corpo) {
    const d = await hf('POST', '/estimate/' + endpoint, corpo);
    const usd = Number(d.usd);
    if (!Number.isFinite(usd) || usd < 0) throw Error('O Higgsfield não informou o preço; nada foi gerado.');
    return usd;
  }

  // ── quadro do video principal no cursor ──
  function videoDoProjeto(slug) {
    let cfg;
    try { cfg = JSON.parse(fs.readFileSync(path.join(publicDir, 'projects', slug, 'edit_config.json'), 'utf8')); }
    catch { throw Error('Não consegui ler o projeto.'); }
    const src = cfg.videoSrc;
    if (typeof src !== 'string' || !src || src.includes('\0') || path.isAbsolute(src) || src.includes('\\'))
      throw Error('O projeto não tem vídeo principal.');
    const raiz = path.join(publicDir, 'projects', slug);
    const abs = path.resolve(publicDir, src);
    if (!abs.startsWith(raiz + path.sep) || !fs.existsSync(abs)) throw Error('Vídeo principal não encontrado.');
    const real = fs.realpathSync(abs);
    if (!real.startsWith(fs.realpathSync(raiz) + path.sep) || !fs.statSync(real).isFile())
      throw Error('Vídeo principal fora da pasta de projetos.');
    return real;
  }

  function quadro(slug, t) {
    const em = Number(t);
    if (!Number.isFinite(em) || em < 0 || em > 36000) throw Error('Ponto do vídeo inválido.');
    const video = videoDoProjeto(slug);
    return new Promise((ok, no) => {
      const p = spawn(ffbin('ffmpeg'), ['-v', 'error', '-ss', em.toFixed(3), '-i', video, '-frames:v', '1',
        '-q:v', '2', '-f', 'image2pipe', '-vcodec', 'mjpeg', '-'], {windowsHide: true});
      const partes = []; let err = '';
      p.stdout.on('data', b => partes.push(b));
      p.stderr.on('data', b => { err = (err + b).slice(-800); });
      p.on('error', no);
      p.on('close', c => {
        const buf = Buffer.concat(partes);
        if (c === 0 && buf.length > 100) ok(buf);
        else no(Error('Não há quadro nesse ponto do vídeo. ' + err.trim()));
      });
    });
  }

  // Envio em duas etapas (docs: concepts/file-uploads). O PUT vai para a URL
  // assinada SEM a chave do Higgsfield.
  async function subirQuadro(jpg, tipo='image/jpeg') {
    const u = await hf('POST', '/files/generate-upload-url', {content_type: tipo});
    if (!u.upload_url || !u.public_url) throw Error('O Higgsfield não devolveu onde enviar o quadro.');
    const headers = {...(u.upload_headers || {})};
    if (!Object.keys(headers).some(h => h.toLowerCase() === 'content-type')) headers['Content-Type'] = u.content_type || tipo;
    let r;
    try { r = await fetchFn(u.upload_url, {method: 'PUT', headers, body: jpg, signal: AbortSignal.timeout(120000)}); }
    catch (e) { throw Error('Envio do quadro falhou (' + e.message + ').'); }
    if (!r.ok) throw Error('Envio do quadro falhou: HTTP ' + r.status + '.');
    return u.public_url;
  }

  // ── pedidos anotados no projeto ──
  const arquivoPedidos = slug => path.join(publicDir, 'projects', slug, 'higgsfield.json');
  function gravarPedidos(slug) {
    const lista = [...jobs.values()].filter(j => j.slug === slug).sort((a, b) => a.criado - b.criado).slice(-200);
    const alvo = arquivoPedidos(slug), tmp = alvo + '.tmp';
    try { fs.writeFileSync(tmp, JSON.stringify({pedidos: lista}, null, 2)); fs.renameSync(tmp, alvo); }
    catch (e) { console.log(`[Higgsfield] nao consegui anotar o pedido (${e.message})`); }
  }
  function retomar(slug) {
    if (retomados.has(slug)) return;
    retomados.add(slug);
    let salvo = [];
    try { salvo = JSON.parse(fs.readFileSync(arquivoPedidos(slug), 'utf8')).pedidos || []; } catch {}
    for (const j of salvo) {
      if (!j || !j.id || jobs.has(j.id)) continue;
      j.slug = slug;
      jobs.set(j.id, j);
      if (!FINAL.has(j.status)) acompanhar(j);
    }
  }
  const publico = j => {
    const {statusUrl, cancelUrl, videoUrl, corpo, ...resto} = j;
    return {...resto, prompt: corpo && corpo.prompt || '', duracao: corpo && corpo.duration,
      podeBaixar: j.status === 'falhou' && !!videoUrl && !j.src};
  };
  function mudar(j, status, extra = {}) {
    Object.assign(j, {status, ...extra});
    if (FINAL.has(status)) j.terminado = Date.now();
    gravarPedidos(j.slug);
  }

  async function duracao(file) {
    const p = spawn(ffbin('ffprobe'), ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file], {windowsHide: true});
    let out = ''; p.stdout.on('data', b => { out += b; });
    await new Promise(ok => { p.on('close', ok); p.on('error', ok); });
    const d = Number(out.trim());
    return Number.isFinite(d) && d > 0 ? Math.round(d * 1000) / 1000 : null;
  }

  // O video ja foi pago quando chega aqui: tenta baixar algumas vezes antes
  // de desistir, e mesmo desistindo guarda o endereco para "baixar de novo".
  async function extrairSom(abs, rel) {
    const audioSrc=rel.replace(/\.mp4$/, '.m4a');
    const saida=path.join(publicDir,audioSrc);
    const ok=await new Promise(resolve=>{
      const proc=spawn(ffbin('ffmpeg'),['-nostdin','-v','error','-y','-i',abs,'-map','0:a:0','-vn','-c:a','aac','-b:a','192k',saida],
        {windowsHide:true,stdio:'ignore',timeout:45000});
      proc.on('error',()=>resolve(false));
      proc.on('close',code=>resolve(code===0));
    });
    if(ok) return audioSrc;
    fs.rmSync(saida,{force:true});
    return null;
  }
  async function baixar(j) {
    mudar(j, 'baixando');
    const nome = `higgsfield-${j.modelo}-${crypto.randomUUID().slice(0, 8)}.mp4`;
    const rel = `projects/${j.slug}/brolls/${nome}`;
    const abs = path.join(publicDir, rel), tmp = abs + '.parte';
    fs.mkdirSync(path.dirname(abs), {recursive: true});
    let ultimo = null;
    for (let tentativa = 0; tentativa < 4; tentativa++) {
      if (tentativa) await dormir(espera.inicial * 2 ** tentativa);
      try {
        const r = await fetchFn(j.videoUrl, {signal: AbortSignal.timeout(10 * 60000)});
        if (!r.ok || !r.body) throw Error('HTTP ' + r.status);
        await pipeline(Readable.fromWeb(r.body), fs.createWriteStream(tmp));
        if (fs.statSync(tmp).size < 1000) throw Error('arquivo vazio');
        fs.renameSync(tmp, abs);
        const d = await duracao(abs);
        const audioSrc=(j.corpo.generate_audio || j.corpo.sound==='on') ? await extrairSom(abs,rel).catch(()=>null) : undefined;
        mudar(j, 'pronto', {src: rel, audioSrc, baseDurationSec: d || j.corpo.duration, erro: undefined});
        console.log(`[Higgsfield] salvo: ${rel}`);
        return;
      } catch (e) { ultimo = e; fs.rmSync(tmp, {force: true}); }
    }
    const ate = j.expiraEm ? ' Ele fica no Higgsfield até ' + new Date(j.expiraEm).toLocaleString('pt-BR') + '.' : '';
    mudar(j, 'falhou', {erro: `O vídeo ficou pronto (e foi cobrado), mas o download falhou: ${ultimo && ultimo.message}.${ate} Use "Baixar de novo".`});
  }

  async function acompanhar(j) {
    if (seguindo.has(j.id)) return;
    seguindo.add(j.id);
    let intervalo = espera.inicial, falhas = 0;
    try {
      while (!FINAL.has(j.status)) {
        await dormir(intervalo * (0.8 + Math.random() * 0.4));
        if (parado) return;
        intervalo = Math.min(espera.max, intervalo * 1.5);
        let st;
        try { st = await hf('GET', j.statusUrl); falhas = 0; }
        catch (e) {
          // 401/404 e endereco estranho nao melhoram esperando; rede e 5xx sim.
          if (e.fatal || e.status === 401 || e.status === 403 || e.status === 404) { mudar(j, 'falhou', {erro: e.message}); break; }
          if (++falhas >= 40) { mudar(j, 'falhou', {erro: 'Perdi o contato com o Higgsfield: ' + e.message + ' Reabra o projeto para tentar de novo.'}); retomados.delete(j.slug); break; }
          continue;
        }
        const s = st.status;
        if (s === 'queued') { if (j.status !== 'na-fila') mudar(j, 'na-fila'); }
        else if (s === 'in_progress') { if (j.status !== 'gerando') mudar(j, 'gerando'); }
        else if (s === 'completed') {
          // Cobrado so o que deu certo (docs: billing-and-retention): anota aqui, uma vez.
          if (!j.cobrado) {
            j.cobrado = true;
            try { j.gasto = registrarGasto({modelo: j.endpoint, segundos: j.corpo.duration, usd: j.usd, projeto: j.slug}); } catch {}
          }
          j.videoUrl = st.video && st.video.url;
          j.expiraEm = st.expires_at || null;
          if (!j.videoUrl) { mudar(j, 'falhou', {erro: 'O Higgsfield terminou mas não mandou o vídeo.'}); break; }
          await baixar(j);
        }
        else if (s === 'failed') {
          const det = st.error ? (typeof st.error === 'string' ? st.error : JSON.stringify(st.error)).slice(0, 300) : '';
          mudar(j, 'falhou', {erro: 'O Higgsfield não conseguiu gerar' + (det ? ': ' + det : '.') + ' Falha não é cobrada.'});
        }
        else if (s === 'nsfw') mudar(j, 'falhou', {erro: 'O filtro de conteúdo do Higgsfield barrou a cena. Não é cobrado.'});
        else if (s === 'canceled') mudar(j, 'cancelado');
      }
    } finally { seguindo.delete(j.id); }
  }

  async function higgsfield(req, res, url, slug) {
    if (!url.pathname.startsWith('/api/higgsfield/')) return false;
    const send = (status, data) => { res.writeHead(status, {'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store'}); res.end(JSON.stringify(data)); };
    try {
      if (req.headers.origin && new URL(req.headers.origin).host !== req.headers.host) throw Error('Origem da requisição inválida.');
      const k = (obterChave() || '').trim();

      // A chave e da maquina, nao do projeto: da para configurar sem projeto aberto.
      if (url.pathname === '/api/higgsfield/chave' && req.method === 'POST') {
        const body = await readBody(req);
        if (body.apagar === true) { gravarChave(''); send(200, {configurada: !!(obterChave() || '').trim(), dica: ''}); return true; }
        const nova = String(body.chave || '').trim();
        if (!chaveValida(nova)) throw Error('A chave tem o formato id:segredo (os dois valores do console.higgsfield.ai, separados por dois-pontos).');
        // Confere antes de guardar com um orcamento, que nao cobra nada.
        let aviso = '';
        try {
          await hf('POST', '/estimate/' + MODELOS.cinema.endpoint, {prompt: 'teste', duration: 4, resolution: '480p'}, {chave: nova});
        } catch (e) {
          if (e.status === 401 || e.status === 403) throw Error('O Higgsfield recusou essa chave. Confira o id e o segredo.');
          aviso = 'Guardei, mas não consegui conferir agora: ' + e.message;
        }
        gravarChave(nova);
        send(200, {configurada: true, dica: '•••' + nova.slice(-4), aviso});
        return true;
      }

      if (!slug || !/^[a-zA-Z0-9_.-]+$/.test(slug) || slug === '.' || slug === '..' ||
          !fs.existsSync(path.join(publicDir, 'projects', slug, 'edit_config.json')))
        throw Error('Abra um projeto existente antes de gerar cenas.');
      retomar(slug);

      if (req.method === 'GET' && url.pathname === '/api/higgsfield/estado') {
        send(200, {configurada: !!k, dica: k ? '•••' + k.slice(-4) : '', modelos: catalogo(), direcao: DIRECAO,
          pedidos: [...jobs.values()].filter(j => j.slug === slug).sort((a, b) => b.criado - a.criado).slice(0, 30).map(publico)});
        return true;
      }
      if (req.method === 'GET' && url.pathname === '/api/higgsfield/quadro') {
        const jpg = await (extrairQuadro || quadro)(slug, url.searchParams.get('t'));
        res.writeHead(200, {'Content-Type': 'image/jpeg', 'Cache-Control': 'no-store'}); res.end(jpg);
        return true;
      }
      if (req.method === 'GET' && url.pathname === '/api/higgsfield/job') {
        const j = jobs.get(url.searchParams.get('id'));
        if (!j || j.slug !== slug) { send(404, {error: 'Pedido não encontrado neste projeto.'}); return true; }
        send(200, publico(j)); return true;
      }
      if (req.method !== 'POST') { send(405, {error: 'Método não permitido.'}); return true; }
      const body = await readBody(req, url.pathname==='/api/higgsfield/estimar'?6500000:1e6);

      if (url.pathname === '/api/higgsfield/estimar') {
        if (!k) throw Error(SEM_CHAVE);
        const modelo = String(body.modelo || '');
        const campos = body.campos && typeof body.campos === 'object' ? body.campos : {};
        const pessoa = MODELOS[modelo] && MODELOS[modelo].quadro === 'pessoa';
        const foto = referencia(campos.foto, false);
        if (foto && !precisaQuadro(modelo,campos)) throw Error('Esse modelo não usa a foto selecionada.');
        if (foto && campos.autorizado!==true) throw Error('Confirme o uso autorizado da imagem.');
        const tempos = pessoa ? (foto ? [] : temposDaPessoa(modelo, campos)) : null;
        // valida tudo antes de subir quadro: erro de digitacao nao custa envio
        const validado = montarPedido(modelo, campos, pessoa ? ['https://quadro.invalid/x.jpg'] : 'https://quadro.invalid/x.jpg');
        const voz=referencia(campos.voz,true,validado.corpo.duration);
        if (voz && (!pessoa || campos.autorizouVoz!==true || campos.audio!==true))
          throw Error('Use o modo Avatar e confirme a autorização da voz.');
        const extrair = extrairQuadro || quadro;
        let imagem = null;
        if (foto) {
          const urlFoto=await subirQuadro(foto);
          imagem=pessoa?[urlFoto]:urlFoto;
        } else if (pessoa) {
          imagem = [];
          for (const t of tempos) imagem.push(await subirQuadro(await extrair(slug, t)));
        } else if (precisaQuadro(modelo, campos)) imagem = await subirQuadro(await extrair(slug, body.t));
        const {endpoint, corpo} = montarPedido(modelo, campos, imagem);
        if (voz) corpo.audio_urls=[await subirQuadro(voz,'audio/wav')];
        const usd = await estimar(endpoint, corpo);
        const agora = Date.now();
        for (const [id, p] of preparos) if (agora - p.criado > 30 * 60000) preparos.delete(id);
        const id = crypto.randomUUID();
        preparos.set(id, {id, slug, modelo, endpoint, corpo, usd, criado: agora,
          t: imagem && !pessoa ? Number(body.t) : null,
          // quem confirmou a autorizacao, e de quais quadros saiu a pessoa: fica no pedido anotado
          pessoa: pessoa || foto ? {tempos, autorizado:true, ...(foto?{foto:true}:{}), ...(voz?{autorizouVoz:true}:{})} : undefined});
        send(200, {preparo: id, usd, corpo: {...corpo, image_url: undefined, image_urls: undefined, audio_urls:undefined}});
        return true;
      }

      if (url.pathname === '/api/higgsfield/gerar') {
        const p = preparos.get(String(body.preparo || ''));
        if (!p || p.slug !== slug) throw Error('Esse preço expirou ou já foi usado. Peça o preço de novo.');
        if (Date.now() - p.criado > 30 * 60000) { preparos.delete(p.id); throw Error('O preço expirou (30 min). Peça de novo.'); }
        if (Number(body.usd) !== p.usd) throw Error('O valor confirmado não é o do orçamento. Peça o preço de novo.');
        const ativos = [...jobs.values()].filter(j => !FINAL.has(j.status)).length;
        if (ativos >= maxSimultaneas) throw Error(`Já há ${ativos} cenas sendo geradas. Espere uma terminar.`);
        preparos.delete(p.id);   // uso unico: clique duplo nao paga duas vezes
        // Idempotency-Key: se a resposta se perder e o pedido for repetido, o
        // Higgsfield reconhece e nao cobra de novo.
        const r = await hf('POST', '/' + p.endpoint, p.corpo, {extra: {'Idempotency-Key': p.id}});
        if (!r.request_id || !r.status_url) throw Error('O Higgsfield aceitou mas não devolveu como acompanhar.');
        const m = MODELOS[p.modelo];
        const j = {id: p.id, requestId: r.request_id, slug, modelo: p.modelo, nome: m.nome, endpoint: p.endpoint,
          corpo: p.corpo, usd: p.usd, t: p.t, pessoa: p.pessoa, status: 'na-fila', criado: Date.now(),
          statusUrl: r.status_url, cancelUrl: r.cancel_url || `/requests/${r.request_id}/cancel`,
          label: m.nome.split(' — ')[0] + ': ' + String(p.corpo.prompt || 'quadro animado').slice(0, 30)};
        jobs.set(j.id, j);
        gravarPedidos(slug);
        console.log(`[Higgsfield] gerando ${p.endpoint} (US$ ${p.usd}): "${String(p.corpo.prompt || '').slice(0, 60)}"`);
        acompanhar(j);
        send(202, publico(j));
        return true;
      }

      if (url.pathname === '/api/higgsfield/cancelar') {
        const j = jobs.get(String(body.id || ''));
        if (!j || j.slug !== slug) throw Error('Pedido não encontrado neste projeto.');
        if (FINAL.has(j.status)) { send(200, publico(j)); return true; }
        try { await hf('POST', j.cancelUrl, undefined); }
        catch (e) {
          if (e.status === 400 || e.status === 409) throw Error('Já está sendo gerado: o Higgsfield só cancela enquanto está na fila.');
          throw e;
        }
        mudar(j, 'cancelado');
        send(200, publico(j)); return true;
      }

      if (url.pathname === '/api/higgsfield/baixar') {
        const j = jobs.get(String(body.id || ''));
        if (!j || j.slug !== slug) throw Error('Pedido não encontrado neste projeto.');
        if (!j.videoUrl || j.src) throw Error('Não há vídeo pendente de download nesse pedido.');
        baixar(j);
        send(202, publico(j)); return true;
      }
      send(404, {error: 'Operação desconhecida.'});
    } catch (e) { send(400, {error: e.message}); }
    return true;
  }
  higgsfield.parar = () => { parado = true; };
  return higgsfield;
}

module.exports = {createHiggsfieldAPI, montarPedido, precisaQuadro, temposDaPessoa, chaveValida, catalogo, MODELOS, DIRECAO, mensagemErro};
