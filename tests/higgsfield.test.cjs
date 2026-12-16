// Cenas do Higgsfield (Midia > Gerar cena): o pedido que vai para a API, a
// chave que so vai para o Higgsfield, o preco que trava o que e gerado e o
// video que desce para o projeto. Tudo contra um Higgsfield de mentira: o
// teste nao gasta nada nem precisa de rede.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');

// custos grava em %LOCALAPPDATA%/Klipe: aponta para uma pasta de teste ANTES
// de carregar, para nao sujar o livro de gastos de verdade.
process.env.LOCALAPPDATA = fs.mkdtempSync(path.join(os.tmpdir(), 'klipe-gastos-'));
const custos = require('../custos');
const {createHiggsfieldAPI, montarPedido, precisaQuadro, temposDaPessoa, chaveValida, DIRECAO} = require('../higgsfield-api');
const {trilhaBroll, usd} = require('../public/klipe-higgsfield');

const SLUG = 'demo';
const CHAVE = 'id123:segredo456';
const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(400, 7)]);
const VIDEO = Buffer.alloc(5000, 9);
const ouvir = srv => new Promise(r => srv.listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${srv.address().port}`)));
const fechar = srv => new Promise(r => { srv.closeAllConnections?.(); srv.close(r); });
const esperar = ms => new Promise(r => setTimeout(r, ms));

/** Higgsfield de mentira. `roteiro` diz o que cada request_id responde a cada consulta. */
async function higgsfieldFalso({roteiro = {}, statusUrl} = {}) {
  const log = [];
  let n = 0, subidos = 0;
  const srv = http.createServer(async (req, res) => {
    const partes = []; for await (const c of req) partes.push(c);
    const corpo = Buffer.concat(partes);
    const u = new URL(req.url, 'http://x');
    const entrada = {metodo: req.method, rota: u.pathname, auth: req.headers.authorization || null,
      idem: req.headers['idempotency-key'] || null, tipo: req.headers['content-type'] || null,
      corpo: /json/.test(req.headers['content-type'] || '') ? JSON.parse(corpo.toString() || '{}') : corpo};
    log.push(entrada);
    const json = (st, d) => { res.writeHead(st, {'Content-Type': 'application/json'}); res.end(JSON.stringify(d)); };
    const autorizado = req.headers.authorization === 'Key ' + CHAVE;
    if (u.pathname.startsWith('/cdn/')) { res.writeHead(200, {'Content-Type': 'video/mp4'}); return res.end(VIDEO); }
    if (u.pathname.startsWith('/upload/')) { res.writeHead(200); return res.end(); }
    if (!autorizado) return json(401, {detail: 'Invalid credentials'});
    if (u.pathname.startsWith('/estimate/')) return json(200, {usd: '0.25'});
    if (u.pathname === '/files/generate-upload-url')
      return json(200, {public_url: `${base}/pub/q${++subidos}.${entrada.corpo.content_type==='audio/wav'?'wav':'jpg'}`, upload_url: `${base}/upload/q${subidos}?sig=1`, content_type: entrada.corpo.content_type,
        upload_headers: {'Content-Type': entrada.corpo.content_type, 'x-amz-acl': 'private'}});
    let m = /^\/requests\/([^/]+)\/status$/.exec(u.pathname);
    if (m) {
      const passos = roteiro[m[1]] || [{status: 'queued'}];
      const st = passos.length > 1 ? passos.shift() : passos[0];
      return json(200, {request_id: m[1], ...st});
    }
    m = /^\/requests\/([^/]+)\/cancel$/.exec(u.pathname);
    if (m) return (roteiro[m[1]] || [{}])[0].status === 'queued' ? json(202, {}) : json(400, {detail: 'not queued'});
    if (req.method === 'POST') {
      const id = 'r' + (++n);
      return json(200, {status: 'queued', request_id: id, status_url: statusUrl || `${base}/requests/${id}/status`,
        cancel_url: `${base}/requests/${id}/cancel`, expires_after: 604800});
    }
    json(404, {detail: 'not found'});
  });
  const base = await ouvir(srv);
  return {base, log, roteiro, fechar: () => fechar(srv)};
}

function raizFalsa() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'klipe-hf-'));
  const proj = path.join(root, 'public', 'projects', SLUG);
  fs.mkdirSync(proj, {recursive: true});
  fs.writeFileSync(path.join(proj, 'edit_config.json'), JSON.stringify({videoSrc: `projects/${SLUG}/video.mp4`}));
  return root;
}

/** O Klipe com a API do Higgsfield, como o editor-server a liga. */
async function klipe(root, hfBase, {chave = '', slug = SLUG} = {}) {
  const gastos = [];
  const quadros = [];   // pontos do video de onde o Klipe tirou quadro, em ordem
  const cofre = {chave};
  const api = createHiggsfieldAPI({root, base: hfBase, ffbin: n => 'nao-existe-' + n,
    obterChave: () => cofre.chave, gravarChave: v => { cofre.chave = v; },
    registrarGasto: g => { gastos.push(g); return g; },
    espera: {inicial: 5, max: 20}, extrairQuadro: async (s, t) => { quadros.push(Number(t)); return JPG; }});
  const srv = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    if (!(await api(req, res, url, slug))) { res.writeHead(404); res.end(); }
  });
  const base = await ouvir(srv);
  const pedir = async (rota, corpo, headers = {}) => {
    const r = await fetch(base + rota, corpo === undefined ? {headers} :
      {method: 'POST', headers: {'Content-Type': 'application/json', ...headers}, body: JSON.stringify(corpo)});
    return {status: r.status, data: await r.json()};
  };
  const ate = async (id, final = ['pronto', 'falhou', 'cancelado']) => {
    for (let i = 0; i < 400; i++) {
      const r = await pedir('/api/higgsfield/job?id=' + id);
      if (final.includes(r.data.status)) return r.data;
      await esperar(10);
    }
    throw Error('pedido nao terminou');
  };
  return {pedir, ate, gastos, quadros, cofre, fechar: () => { api.parar(); return fechar(srv); }};
}

// ── o pedido ──────────────────────────────────────────────────────────

test('Cinema Studio sai em pe, 720p, sem som e sem campo de direcao vazio', () => {
  const {endpoint, corpo} = montarPedido('cinema', {prompt: '  corredor de escola a noite  ', camera_movement: 'dolly-in', genre: ''});
  assert.equal(endpoint, 'higgsfield/cinema-studio/4.0');
  assert.deepEqual(corpo, {prompt: 'corredor de escola a noite', duration: 5, resolution: '720p', aspect_ratio: '9:16',
    generate_audio: false, camera_movement: 'dolly-in'});
});

test('valor fora do schema nao chega a API', () => {
  assert.throws(() => montarPedido('cinema', {prompt: 'x', light: 'auto'}), /inválido em light/);
  assert.throws(() => montarPedido('cinema', {prompt: 'x', duration: 31}), /entre 4 e 30/);
  assert.throws(() => montarPedido('cinema', {prompt: 'x', duration: 4.5}), /inteiros/);
  assert.throws(() => montarPedido('cinema', {prompt: 'x', resolution: '1080p'}), /Resolução/);
  assert.throws(() => montarPedido('seedance-texto', {prompt: 'x', aspect_ratio: '4:5'}), /Formato/);
  assert.throws(() => montarPedido('cinema', {prompt: '   '}), /Descreva/);
  assert.throws(() => montarPedido('nada', {}), /desconhecido/);
  assert.ok(DIRECAO.camera_movement.includes('crush-zoom'), 'nome exato do schema, nao "crash"');
});

test('animar o quadro: imagem de partida, sem formato, e o Kling exige texto', () => {
  assert.equal(precisaQuadro('seedance-quadro', {}), true);
  assert.equal(precisaQuadro('cinema', {}), false);
  assert.equal(precisaQuadro('cinema', {usarQuadro: true}), true);
  assert.throws(() => montarPedido('seedance-quadro', {}), /quadro/);
  assert.deepEqual(montarPedido('seedance-quadro', {}, 'https://h/q.jpg').corpo,
    {duration: 5, resolution: '720p', generate_audio: false, image_url: 'https://h/q.jpg'});
  assert.throws(() => montarPedido('kling-quadro', {}, 'https://h/q.jpg'), /Descreva/);
  assert.deepEqual(montarPedido('kling-quadro', {prompt: 'ela vira o rosto', duration: 3, audio: true}, 'https://h/q.jpg').corpo,
    {prompt: 'ela vira o rosto', duration: 3, sound: 'on', image_url: 'https://h/q.jpg'});
  assert.throws(() => montarPedido('kling-quadro', {prompt: 'x'.repeat(2501)}, 'https://h/q.jpg'), /2500/);
  assert.deepEqual(montarPedido('cinema', {prompt: 'x', usarQuadro: true}, 'https://h/q.jpg').corpo.image_urls, ['https://h/q.jpg']);
});

test('chave no formato id:segredo', () => {
  assert.equal(chaveValida('abc:def'), true);
  assert.equal(chaveValida(' abc:def '), true);
  for (const k of ['abc', 'abc:', ':def', 'a b:c', 'a:b:c', '', null]) assert.equal(chaveValida(k), false, String(k));
});

// ── a chave ───────────────────────────────────────────────────────────

test('chave recusada pelo Higgsfield nao e guardada; a boa vira mascara', async () => {
  const hf = await higgsfieldFalso();
  const k = await klipe(raizFalsa(), hf.base);
  try {
    let r = await k.pedir('/api/higgsfield/estado');
    assert.equal(r.data.configurada, false);
    r = await k.pedir('/api/higgsfield/chave', {chave: 'sem-dois-pontos'});
    assert.equal(r.status, 400); assert.match(r.data.error, /id:segredo/);
    r = await k.pedir('/api/higgsfield/chave', {chave: 'outro:errado'});
    assert.equal(r.status, 400); assert.match(r.data.error, /recusou/);
    assert.equal(k.cofre.chave, '');
    r = await k.pedir('/api/higgsfield/chave', {chave: CHAVE});
    assert.equal(r.status, 200);
    assert.deepEqual([r.data.configurada, r.data.dica], [true, '•••o456']);
    assert.equal(k.cofre.chave, CHAVE);
    const estado = await k.pedir('/api/higgsfield/estado');
    assert.ok(!JSON.stringify(estado.data).includes('segredo456'), 'a chave nunca volta inteira para a tela');
    // a conferencia foi um orcamento: nao gera nada
    assert.ok(hf.log.every(e => e.rota.startsWith('/estimate/')));
  } finally { await k.fechar(); await hf.fechar(); }
});

// ── preco, geracao e download ─────────────────────────────────────────

test('so gera o que foi orcado, uma vez, e o video desce para o projeto', async () => {
  const hf = await higgsfieldFalso({roteiro: {r1: [{status: 'queued'}, {status: 'in_progress'},
    {status: 'completed', expires_at: '2026-12-14T00:00:00Z', video: {url: 'CDN'}}]}});
  hf.roteiro.r1[2].video.url = hf.base + '/cdn/v.mp4';
  const root = raizFalsa();
  const k = await klipe(root, hf.base, {chave: CHAVE});
  try {
    const est = await k.pedir('/api/higgsfield/estimar', {modelo: 'seedance-texto',
      campos: {prompt: 'chuva neon', duration: 6, resolution: '1080p', aspect_ratio: '9:16'}});
    assert.equal(est.status, 200, JSON.stringify(est.data));
    assert.equal(est.data.usd, 0.25);

    let r = await k.pedir('/api/higgsfield/gerar', {preparo: est.data.preparo, usd: 0.5});
    assert.equal(r.status, 400); assert.match(r.data.error, /não é o do orçamento/);
    r = await k.pedir('/api/higgsfield/gerar', {preparo: est.data.preparo, usd: 0.25});
    assert.equal(r.status, 202, JSON.stringify(r.data));
    const dup = await k.pedir('/api/higgsfield/gerar', {preparo: est.data.preparo, usd: 0.25});
    assert.equal(dup.status, 400, 'clique duplo nao paga duas vezes');

    const fim = await k.ate(r.data.id);
    assert.equal(fim.status, 'pronto', fim.erro);
    assert.match(fim.src, /^projects\/demo\/brolls\/higgsfield-seedance-texto-[0-9a-f]{8}\.mp4$/);
    assert.deepEqual(fs.readFileSync(path.join(root, 'public', fim.src)), VIDEO);
    assert.equal(fim.baseDurationSec, 6, 'sem ffprobe, vale a duracao pedida');

    // o corpo gerado e o mesmo que foi orcado, com chave de idempotencia
    const orcado = hf.log.find(e => e.rota === '/estimate/bytedance/seedance-2.5/text-to-video');
    const gerado = hf.log.filter(e => e.rota === '/bytedance/seedance-2.5/text-to-video');
    assert.equal(gerado.length, 1);
    assert.deepEqual(gerado[0].corpo, orcado.corpo);
    assert.deepEqual(gerado[0].corpo, {prompt: 'chuva neon', duration: 6, resolution: '1080p', aspect_ratio: '9:16', generate_audio: false});
    assert.equal(gerado[0].idem, r.data.id);

    // a chave so foi ao Higgsfield; a CDN recebeu o pedido sem ela
    assert.equal(hf.log.find(e => e.rota === '/cdn/v.mp4').auth, null);
    assert.ok(hf.log.filter(e => !e.rota.startsWith('/cdn/')).every(e => e.auth === 'Key ' + CHAVE));

    // cobrado uma vez, com o preco do orcamento
    assert.deepEqual(k.gastos, [{modelo: 'bytedance/seedance-2.5/text-to-video', segundos: 6, usd: 0.25, projeto: 'demo'}]);

    // anotado no projeto, sem chave
    const anotado = fs.readFileSync(path.join(root, 'public', 'projects', SLUG, 'higgsfield.json'), 'utf8');
    assert.ok(!anotado.includes('segredo456'));
    assert.equal(JSON.parse(anotado).pedidos[0].status, 'pronto');
  } finally { await k.fechar(); await hf.fechar(); }
});

test('animar o quadro: o quadro sobe pela URL assinada, sem a chave', async () => {
  const hf = await higgsfieldFalso();
  const k = await klipe(raizFalsa(), hf.base, {chave: CHAVE});
  try {
    const est = await k.pedir('/api/higgsfield/estimar', {modelo: 'kling-quadro', t: 12.5,
      campos: {prompt: 'ela vira o rosto devagar', duration: 5}});
    assert.equal(est.status, 200, JSON.stringify(est.data));
    const put = hf.log.find(e => e.metodo === 'PUT');
    assert.equal(put.auth, null);
    assert.equal(put.tipo, 'image/jpeg');
    assert.deepEqual(put.corpo, JPG);
    const orcado = hf.log.find(e => e.rota === '/estimate/kling-video/v3.0/std/image-to-video');
    assert.deepEqual(orcado.corpo, {prompt: 'ela vira o rosto devagar', duration: 5, sound: 'off', image_url: hf.base + '/pub/q1.jpg'});
    assert.deepEqual(k.quadros, [12.5]);
    assert.equal(est.data.corpo.image_url, undefined, 'a tela nao precisa do endereco do quadro');
  } finally { await k.fechar(); await hf.fechar(); }
});

test('pessoa em cena nova: so com autorizacao, e as fotos vao como referencia', () => {
  const urls = ['https://h/q1.jpg', 'https://h/q2.jpg'];
  assert.throws(() => montarPedido('seedance-pessoa', {prompt: 'ele anda na praia'}, urls), /autorizou/);
  assert.throws(() => montarPedido('seedance-pessoa', {prompt: 'ele anda na praia', autorizado: 'sim'}, urls), /autorizou/,
    'so o booleano true conta como confirmacao');
  const {endpoint, corpo} = montarPedido('seedance-pessoa', {prompt: 'ele anda na praia', autorizado: true, tempos: [1, 2]}, urls);
  assert.equal(endpoint, 'bytedance/seedance-2.5/reference-to-video');
  assert.deepEqual(corpo, {prompt: 'ele anda na praia', duration: 5, resolution: '720p', aspect_ratio: '9:16',
    generate_audio: false, image_urls: urls}, 'autorizado e tempos sao do Klipe e nao vao para a API');
  assert.throws(() => montarPedido('seedance-pessoa', {prompt: 'x', autorizado: true}, []), /fotos/);
  assert.equal(precisaQuadro('seedance-pessoa', {}), true);
});

test('fotos da pessoa: de 1 a 6 pontos do video, sem repetir', () => {
  assert.deepEqual(temposDaPessoa('seedance-pessoa', {tempos: [4, 1.0004, 1, '2.5']}), [4, 1, 2.5]);
  assert.throws(() => temposDaPessoa('seedance-pessoa', {}), /pelo menos um/);
  assert.throws(() => temposDaPessoa('seedance-pessoa', {tempos: [1, 2, 3, 4, 5, 6, 7]}), /máximo 6/);
  assert.throws(() => temposDaPessoa('seedance-pessoa', {tempos: [1, -2]}), /inválido/);
  assert.throws(() => temposDaPessoa('seedance-pessoa', {tempos: ['x']}), /inválido/);
});

test('pessoa em cena nova: sem confirmacao nada sobe; com ela, cada quadro sobe e vai no pedido', async () => {
  const hf = await higgsfieldFalso();
  const k = await klipe(raizFalsa(), hf.base, {chave: CHAVE});
  try {
    const campos = {prompt: 'he walks through a street market at sunset', tempos: [4, 1, 2.5], duration: 6};
    const sem = await k.pedir('/api/higgsfield/estimar', {modelo: 'seedance-pessoa', campos});
    assert.equal(sem.status, 400); assert.match(sem.data.error, /autorizou/);
    assert.equal(hf.log.length, 0, 'nem quadro sobe sem a confirmacao');
    assert.deepEqual(k.quadros, []);

    const est = await k.pedir('/api/higgsfield/estimar', {modelo: 'seedance-pessoa', campos: {...campos, autorizado: true}});
    assert.equal(est.status, 200, JSON.stringify(est.data));
    assert.deepEqual(k.quadros, [4, 1, 2.5], 'um quadro por foto, na ordem escolhida');
    const puts = hf.log.filter(e => e.metodo === 'PUT');
    assert.equal(puts.length, 3);
    assert.ok(puts.every(p => p.auth === null), 'a URL assinada nao recebe a chave');
    const orcado = hf.log.find(e => e.rota === '/estimate/bytedance/seedance-2.5/reference-to-video');
    assert.deepEqual(orcado.corpo, {prompt: 'he walks through a street market at sunset', duration: 6, resolution: '720p',
      aspect_ratio: '9:16', generate_audio: false, image_urls: [1, 2, 3].map(i => `${hf.base}/pub/q${i}.jpg`)});

    const r = await k.pedir('/api/higgsfield/gerar', {preparo: est.data.preparo, usd: est.data.usd});
    assert.equal(r.status, 202);
    assert.deepEqual(r.data.pessoa, {tempos: [4, 1, 2.5], autorizado: true}, 'a autorizacao fica anotada no pedido');
    const gerado = hf.log.find(e => e.rota === '/bytedance/seedance-2.5/reference-to-video');
    assert.deepEqual(gerado.corpo, orcado.corpo);
  } finally { await k.fechar(); await hf.fechar(); }
});

test('avatar com foto e fala: valida antes do upload, separa voz e imagem, protege orçamento',async()=>{
  const hf=await higgsfieldFalso(), k=await klipe(raizFalsa(),hf.base,{chave:CHAVE});
  try{
    const wav=Buffer.alloc(44+48000*5);
    wav.write('RIFF');wav.writeUInt32LE(wav.length-8,4);wav.write('WAVEfmt ',8);wav.writeUInt32LE(16,16);
    wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22);wav.writeUInt32LE(24000,24);
    wav.writeUInt16LE(16,34);wav.write('data',36);wav.writeUInt32LE(wav.length-44,40);
    const foto=Buffer.concat([Buffer.from([255,216]),Buffer.alloc(152),Buffer.from([255,217])]).toString('base64');
    const campos={prompt:'teste',foto,voz:wav.toString('base64'),duration:5,audio:true,autorizado:true,autorizouVoz:true};
    const estimar=extra=>k.pedir('/api/higgsfield/estimar',{modelo:'seedance-pessoa',campos:{...campos,...extra}});
    for(const extra of [{autorizado:false},{autorizouVoz:false},{duration:4},{voz:'bad'},{foto:'bad'}])
      assert.equal((await estimar(extra)).status,400);
    assert.equal(hf.log.length,0);
    const est=await estimar({});
    assert.equal(est.status,200);assert.equal(est.data.corpo.audio_urls,undefined);
    assert.deepEqual(hf.log.filter(r=>r.metodo==='PUT').map(r=>[r.tipo,r.auth]),[['image/jpeg',null],['audio/wav',null]]);
    assert.deepEqual(k.quadros,[]);
    const corpo=hf.log.at(-1).corpo;
    assert.deepEqual(corpo.audio_urls,[hf.base+'/pub/q2.wav']);assert.deepEqual(corpo.image_urls,[hf.base+'/pub/q1.jpg']);
    assert.equal(corpo.generate_audio,true);assert.equal(k.gastos.length,0);
    const res=await k.pedir('/api/higgsfield/gerar',{preparo:est.data.preparo,usd:est.data.usd});
    assert.equal(res.status,202);assert.equal(res.data.pessoa.autorizouVoz,true);
    assert.deepEqual(hf.log.find(e=>e.rota==='/bytedance/seedance-2.5/reference-to-video').corpo,corpo);
  }finally{await k.fechar();await hf.fechar();}
});

test('status_url de outro servidor nao recebe a chave', async () => {
  const intruso = http.createServer((q, s) => { intruso.pedidos = (intruso.pedidos || 0) + 1; s.end('{}'); });
  const fora = await ouvir(intruso);
  const hf = await higgsfieldFalso({statusUrl: fora + '/roubar'});
  const k = await klipe(raizFalsa(), hf.base, {chave: CHAVE});
  try {
    const est = await k.pedir('/api/higgsfield/estimar', {modelo: 'cinema', campos: {prompt: 'x'}});
    const r = await k.pedir('/api/higgsfield/gerar', {preparo: est.data.preparo, usd: est.data.usd});
    const fim = await k.ate(r.data.id);
    assert.equal(fim.status, 'falhou');
    assert.match(fim.erro, /outro servidor/);
    assert.equal(intruso.pedidos || 0, 0);
    assert.deepEqual(k.gastos, []);
  } finally { await k.fechar(); await hf.fechar(); await fechar(intruso); }
});

test('falha e filtro nao sao cobrados; fila cancela', async () => {
  const hf = await higgsfieldFalso({roteiro: {r1: [{status: 'failed', error: 'boom'}], r2: [{status: 'nsfw'}], r3: [{status: 'queued'}]}});
  const k = await klipe(raizFalsa(), hf.base, {chave: CHAVE});
  try {
    const gerar = async () => {
      const est = await k.pedir('/api/higgsfield/estimar', {modelo: 'cinema', campos: {prompt: 'x'}});
      return (await k.pedir('/api/higgsfield/gerar', {preparo: est.data.preparo, usd: est.data.usd})).data.id;
    };
    const f1 = await k.ate(await gerar());
    assert.match(f1.erro, /boom.*não é cobrada/);
    const f2 = await k.ate(await gerar());
    assert.match(f2.erro, /filtro de conteúdo/);
    const id3 = await gerar();
    const c = await k.pedir('/api/higgsfield/cancelar', {id: id3});
    assert.equal(c.data.status, 'cancelado');
    assert.deepEqual(k.gastos, []);
  } finally { await k.fechar(); await hf.fechar(); }
});

test('Klipe reaberto acha as cenas anotadas e retoma a que ainda andava', async () => {
  const hf = await higgsfieldFalso({roteiro: {r1: [{status: 'queued'}]}});
  const root = raizFalsa();
  const k1 = await klipe(root, hf.base, {chave: CHAVE});
  let id;
  try {
    const est = await k1.pedir('/api/higgsfield/estimar', {modelo: 'cinema', campos: {prompt: 'x'}});
    id = (await k1.pedir('/api/higgsfield/gerar', {preparo: est.data.preparo, usd: est.data.usd})).data.id;
  } finally { await k1.fechar(); }
  // "fechou o Klipe" com a cena na fila; ela termina enquanto ele esta fechado
  hf.roteiro.r1 = [{status: 'completed', video: {url: hf.base + '/cdn/v.mp4'}}];
  const k2 = await klipe(root, hf.base, {chave: CHAVE});
  try {
    const e = await k2.pedir('/api/higgsfield/estado');
    assert.ok(e.data.pedidos.some(p => p.id === id));
    const fim = await k2.ate(id);
    assert.equal(fim.status, 'pronto');
    assert.equal(k2.gastos.length, 1);
  } finally { await k2.fechar(); await hf.fechar(); }
});

test('nada e gerado fora de um projeto aberto, e outra origem e recusada', async () => {
  const hf = await higgsfieldFalso();
  const k = await klipe(raizFalsa(), hf.base, {chave: CHAVE, slug: 'nao-existe'});
  try {
    const r = await k.pedir('/api/higgsfield/estimar', {modelo: 'cinema', campos: {prompt: 'x'}});
    assert.equal(r.status, 400); assert.match(r.data.error, /Abra um projeto/);
    const o = await k.pedir('/api/higgsfield/chave', {chave: CHAVE}, {Origin: 'http://evil.example'});
    assert.equal(o.status, 400); assert.match(o.data.error, /Origem/);
    assert.equal(k.cofre.chave, CHAVE, 'pagina de fora nao troca a chave');
    assert.equal(hf.log.length, 0);
  } finally { await k.fechar(); await hf.fechar(); }
});

// ── gasto e painel ────────────────────────────────────────────────────

test('o livro de gastos anota o preco exato quando ele e conhecido', () => {
  const l = custos.registrar({tipo: 'higgsfield', modelo: 'cinema', segundos: 5, usd: 0.25, projeto: 'demo'});
  assert.equal(l.custo, 0.25);
  assert.equal(l.tarifa, 0.05);
  const v = custos.registrar({tipo: 'veo', segundos: 8, ajustes: {tarifa_veo_seg: 0.4}});
  assert.equal(v.custo, 3.2, 'o resto continua pela tarifa');
});

test('a cena vai para a trilha de b-roll livre, ou nasce uma nova depois da ultima', () => {
  const tracks = [
    {id: 'track-video-1', type: 'video', clips: []},
    {id: 'track-broll-1', type: 'broll', name: 'B-Rolls', clips: [{startSec: 0, endSec: 10}]},
    {id: 'track-sfx-1', type: 'sfx', clips: []},
  ];
  const nova = trilhaBroll(tracks, 5, 10, null);
  assert.equal(nova.id, 'track-broll-2');
  assert.deepEqual(tracks.map(t => t.id), ['track-video-1', 'track-broll-1', 'track-broll-2', 'track-sfx-1']);
  assert.deepEqual(tracks.filter(t => t.type === 'broll').map(t => [t.name, t.laneIndex]), [['B-Rolls 1', 0], ['B-Rolls 2', 1]]);
  assert.equal(trilhaBroll(tracks, 10, 15, null).id, 'track-broll-1', 'encostar no fim nao e sobrepor');
  assert.equal(trilhaBroll(tracks, 10, 15, 'track-broll-2').id, 'track-broll-2', 'a selecionada primeiro');
  tracks[1].locked = true;
  assert.equal(trilhaBroll(tracks, 20, 25, null).id, 'track-broll-2', 'trilha travada fica de fora');
});

test('preco na tela', () => {
  assert.equal(usd(0.094), 'US$ 0,094');
  assert.equal(usd('0.25'), 'US$ 0,25');
  assert.equal(usd(1.2), 'US$ 1,20');
  assert.equal(usd('x'), 'US$ ?');
});
