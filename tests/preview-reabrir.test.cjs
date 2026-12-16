// Preview e camadas de b-roll ao reabrir: os quatro defeitos achados montando
// o projeto clone-crise. Os tempos e ids abaixo são os do projeto real.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const vm = require('node:vm');

const raiz = path.join(__dirname, '..');
const fontePlayer = fs.readFileSync(path.join(raiz, 'public/klipe_player.js'), 'utf8');
const html = fs.readFileSync(path.join(raiz, 'editor.html'), 'utf8');
const depois = () => new Promise(r => setImmediate(r));

// ── 1. Porta do MotionCore ────────────────────────────────────────────────
const { sondar, portaLivre, criarPorta } = require('../motioncore-porta.js');

function servidor(responder) {
  return new Promise(ok => {
    const s = http.createServer(responder);
    s.listen(0, '127.0.0.1', () => ok(s));
  });
}
// O Cove (ou qualquer outro programa) na porta: responde, mas não é o MotionCore.
const outroPrograma = () => servidor((req, res) => {
  res.writeHead(404, { 'Content-Type': 'text/html' });
  res.end('<!doctype html><title>Cove</title>');
});
// MotionCore de mentira: /saude como o preview_server.py e um quadro qualquer.
function motionCoreFalso(porta) {
  return new Promise((ok, no) => {
    const s = http.createServer((req, res) => {
      if (req.method === 'GET' && req.url === '/saude') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ ok: true, estilos: ['cena'] }));
      }
      res.writeHead(200, { 'Content-Type': 'image/png' });
      res.end('PNG');
    });
    s.on('error', no);
    s.listen(porta, '127.0.0.1', () => ok(s));
  });
}
const fechar = s => new Promise(r => s.close(r));
function postar(porta, rota) {
  return new Promise((ok, no) => {
    const r = http.request({ host: '127.0.0.1', port: porta, path: rota, method: 'POST' }, resp => {
      const p = [];
      resp.on('data', c => p.push(c));
      resp.on('end', () => ok({ status: resp.statusCode, corpo: Buffer.concat(p).toString() }));
    });
    r.on('error', no);
    r.end('{}');
  });
}

test('sondar distingue o MotionCore, outro programa e porta vazia', async () => {
  const cove = await outroPrograma();
  const mc = await motionCoreFalso(0);
  const vazia = await portaLivre();
  try {
    assert.equal(await sondar(cove.address().port), 'outro');
    assert.equal(await sondar(mc.address().port), 'motioncore');
    assert.equal(await sondar(vazia), 'livre');
  } finally { await fechar(cove); await fechar(mc); }
});

test('porta ocupada por outro programa: sobe o MotionCore numa porta livre e avisa', async () => {
  const cove = await outroPrograma();
  const ocupada = cove.address().port;
  const subidos = [], avisos = [], servidores = [];
  const porta = criarPorta({
    pedida: ocupada,
    subir: async p => { subidos.push(p); servidores.push(await motionCoreFalso(p)); },
    avisar: m => avisos.push(m),
  });
  try {
    // Antes: o proxy mandava direto para a porta pedida e repassava o 404.
    assert.equal((await postar(ocupada, '/frame')).status, 404);
    const usada = await porta.garantir();
    assert.notEqual(usada, ocupada);
    assert.deepEqual(subidos, [usada]);
    assert.equal(avisos.length, 1);
    assert.match(avisos[0], new RegExp(`porta ${ocupada} .*ocupada.*porta ${usada}`));
    // Depois: o pedido chega num MotionCore.
    assert.deepEqual(await postar(porta.porta, '/frame'), { status: 200, corpo: 'PNG' });
    // conferido uma vez, não confere nem sobe de novo
    assert.equal(await porta.garantir(), usada);
    assert.equal(subidos.length, 1);
  } finally { await fechar(cove); for (const s of servidores) await fechar(s); }
});

test('porta vazia sobe ali mesmo; MotionCore já de pé é usado sem subir outro', async () => {
  const vazia = await portaLivre();
  const subidos = [], avisos = [], servidores = [];
  const subir = async p => { subidos.push(p); servidores.push(await motionCoreFalso(p)); };
  try {
    const a = criarPorta({ pedida: vazia, subir, avisar: m => avisos.push(m) });
    assert.equal(await a.garantir(), vazia);
    assert.deepEqual(subidos, [vazia]);
    // outro editor (o da 3002, por exemplo) já deixou o MotionCore de pé
    const b = criarPorta({ pedida: vazia, subir, avisar: m => avisos.push(m) });
    assert.equal(await b.garantir(), vazia);
    assert.deepEqual(subidos, [vazia]);
    assert.deepEqual(avisos, []);
  } finally { for (const s of servidores) await fechar(s); }
});

test('depois de esquecer, confere de novo e sobe se o MotionCore caiu', async () => {
  const vazia = await portaLivre();
  const subidos = [], servidores = [];
  const porta = criarPorta({ pedida: vazia, subir: async p => { subidos.push(p); servidores.push(await motionCoreFalso(p)); }, avisar() {} });
  await porta.garantir();
  await fechar(servidores.pop());
  porta.esquecer();
  assert.equal(await porta.garantir(), vazia);
  assert.deepEqual(subidos, [vazia, vazia]);
  await fechar(servidores.pop());
});

test('o proxy do editor confere a porta antes de pedir e não usa mais a porta fixa', () => {
  const srv = fs.readFileSync(path.join(raiz, 'editor-server.js'), 'utf8');
  assert.match(srv, /require\("\.\/motioncore-porta"\)\.criarPorta\(/);
  assert.match(srv, /await _mc\.garantir\(\);\s*try \{\s*r = await pedir\(\);/);
  assert.match(srv, /if \(r\.status === 404\)/);
  assert.doesNotMatch(srv, /port: MC_PORTA/);
});

// ── 2. Seek pausado com a aba escondida ───────────────────────────────────
const escopo = { window: {}, setTimeout() {} };
vm.runInNewContext(fontePlayer, escopo);
const KlipePlayer = escopo.window.KlipePlayer;

test('cartão entra antes do carimbo mesmo quando a timeline entrega as pistas invertidas', () => {
  const titles = [
    {id:'carimbo', startSec:88.83875, endSec:91.216125},
    {id:'cartao', startSec:84.501, endSec:91.216125},
    {id:'borda', startSec:84.501, endSec:91.216125},
  ];
  const draw = [];
  const player = Object.assign(Object.create(KlipePlayer.prototype), {
    cfg:{titles}, t:89.2, gl:{clearColor(){},clear(){}}, _tituloPronto:new Map(),
    _tocarAudios(){}, _pedirTitulo(){return {};}, _pedirQuadroTitulo(){return {bitmap:{}};},
    _camada(id){draw.push(id);}, _anteciparCenas(){}, _pedirOverlay(){}, _velhos:new Map()
  });
  player.desenhar();
  assert.deepEqual(draw,['tcartao','tborda','tcarimbo']);
  assert.equal(titles[0].id,'carimbo');
  draw.length=0;
  player.t=88;
  player.desenhar();
  assert.deepEqual(draw,['tcartao','tborda']);
});

test('Play após seek: a chegada do quadro não pausa nem silencia o vídeo principal', async () => {
  let entregar;
  const video = {
    muted: true, pausas: 0, play() {}, pause() { this.pausas++; },
    requestVideoFrameCallback(fn) { entregar = fn; },
  };
  const p = Object.assign(Object.create(KlipePlayer.prototype), {video, tocando:false});
  const busca = p._cutucar(video, 12);
  video.muted = false;
  p.tocando = true;
  entregar(0, {mediaTime:12});
  await busca;
  assert.equal(video.pausas, 0);
  assert.equal(video.muted, false);
});

function jogador({ brolls = [] } = {}) {
  const video = {
    _t: 0, buscas: [],
    get currentTime() { return this._t; },
    set currentTime(x) { this._t = x; this.buscas.push(x); },
    addEventListener() {},
  };
  const aquecimentos = [];
  const p = Object.assign(Object.create(KlipePlayer.prototype), {
    cfg: { fps: 30, brolls }, duracao: 60, tocando: false, video, _pedido: 0,
    desenhar() {}, _redesenhar() {},
    // O aquecimento toca o vídeo. Aqui o teste decide quanto ele andou:
    // 2 s é o teto quando o rVFC não dispara (aba escondida).
    _cutucar(v) {
      return new Promise(resolve => aquecimentos.push({
        acabar(andou) { v._t += andou; resolve(); },
      }));
    },
  });
  return { p, video, aquecimentos };
}
const perto = (a, b) => Math.abs(a - b) < 1e-9;

test('aba escondida: o aquecimento corre 2 s e o vídeo volta ao quadro pedido', async () => {
  const { p, video, aquecimentos } = jogador();
  p.seek(20);
  assert.ok(perto(video.currentTime, 20 + 1 / 30));
  aquecimentos[0].acabar(2);
  await depois();
  // antes da correção ficava em 22,03 s: a fala 2 s à frente dos títulos
  assert.ok(perto(video.currentTime, 20 + 1 / 30), `ficou em ${video.currentTime}`);
});

test('com recorte de pessoa a volta é exata', async () => {
  // a cabeça recortada do "está sofrendo." (29,7 a 30,87 s)
  const { p, video, aquecimentos } = jogador({ brolls: [
    { id: 'bgremove-cabeca-89facd3d', alpha: true, foreground: true, startSec: 29.7, endSec: 30.866667 },
  ] });
  p.seek(30.2);
  aquecimentos[0].acabar(2);
  await depois();
  assert.equal(video.currentTime, 30.2);
});

test('aba visível: um quadro a mais não provoca busca extra', async () => {
  const { p, video, aquecimentos } = jogador();
  p.seek(20);
  aquecimentos[0].acabar(1 / 30);
  await depois();
  assert.equal(video.buscas.length, 1);
});

test('seek novo no meio do aquecimento: só o último devolve, e para o tempo novo', async () => {
  const { p, video, aquecimentos } = jogador();
  p.seek(10);
  p.seek(25);
  aquecimentos[0].acabar(2);
  await depois();
  assert.ok(!perto(video.currentTime, 10 + 1 / 30), 'voltou para o seek velho');
  aquecimentos[1].acabar(2);
  await depois();
  assert.ok(perto(video.currentTime, 25 + 1 / 30), `ficou em ${video.currentTime}`);
});

test('seek que cai perto do vídeo andando não aquece de novo, mas é respeitado', async () => {
  const { p, video, aquecimentos } = jogador();
  p.seek(10);
  video._t = 10.5;          // o aquecimento está tocando
  p.seek(10.5);             // perto demais para buscar: não abre outro aquecimento
  assert.equal(aquecimentos.length, 1);
  aquecimentos[0].acabar(1.5);
  await depois();
  assert.ok(perto(video.currentTime, 10.5 + 1 / 30), `ficou em ${video.currentTime}`);
});

test('play no meio do aquecimento: o vídeo é o relógio e não volta', async () => {
  const { p, video, aquecimentos } = jogador();
  p.seek(10);
  p.tocando = true;
  aquecimentos[0].acabar(2);
  await depois();
  assert.ok(perto(video.currentTime, 12 + 1 / 30));
});

// ── 3. Ordem das camadas de b-roll ao salvar e reabrir ────────────────────
const { disposicao, remontar } = require('../public/klipe-broll-tracks.js');
// O empacotador por horário, tirado do próprio editor.html.
const metodo = html.match(/\n  _distributeToLanes\(clips, type, baseName, baseId\) \{[\s\S]*?\n  \},\r?\n/);
assert.ok(metodo, '_distributeToLanes não encontrado no editor.html');
const NLE = vm.runInThisContext('({' + metodo[0].trim() + '})');
const distribuir = clips => NLE._distributeToLanes(clips, 'broll', 'B-Rolls', 'track-broll');

// O que o save grava (editor.html, save()): lista chata na ordem das trilhas,
// Z por clipe, mapa de Z por id de trilha e, agora, a disposição.
function salvar(tracks) {
  const brolls = tracks.filter(t => t.type === 'broll')
    .flatMap(t => t.clips.map(c => ({ ...c, ...(t.zOrder ? { z: t.zOrder } : {}) })));
  const trackZOrders = {};
  for (const t of tracks) if (typeof t.zOrder === 'number' && t.zOrder !== 0) trackZOrders[t.id] = t.zOrder;
  return JSON.parse(JSON.stringify({ brolls, trackZOrders, brollTracks: disposicao(tracks) }));
}
const aplicarZ = mapa => t => { if (mapa[t.id] !== undefined) t.zOrder = mapa[t.id]; return t; };
// A carga de antes e a de agora (editor.html, loadConfig()).
const reabrirAntes = cfg => distribuir(cfg.brolls).map(aplicarZ(cfg.trackZOrders));
const reabrir = cfg => remontar(cfg.brolls, cfg.brollTracks, distribuir)
  .map(t => typeof t.zOrder === 'number' ? t : aplicarZ(cfg.trackZOrders)(t));
// Ordem em que o player desenha os b-rolls de fundo no instante t: Z da trilha,
// depois a ordem das trilhas (o `sort` estável do _doSync).
function pilha(tracks, t) {
  return tracks.filter(x => x.type === 'broll' && x.visible !== false)
    .flatMap(x => x.clips.map(c => ({ ...c, _z: typeof x.zOrder === 'number' ? x.zOrder : 0 })))
    .sort((a, b) => a._z - b._z)
    .filter(c => !c.foreground && t >= c.startSec && t < c.endSec)
    .map(c => c.id);
}

// clone-crise como estava quando a pessoa sumiu aos 17,7 s
const pessoaFrente = { id: 'bgremove-a8bcc070', startSec: 0, endSec: 5.7, src: 'projects/clone-crise/assistant/person-5358cc60.mp4', alpha: true, foreground: true };
const escola = { id: 'broll-escola-ff1a4d4b', startSec: 17.666667, endSec: 24.333333, src: 'projects/clone-crise/broll/escola-patio-pexels-34125223.mp4' };
const meninas = { id: 'broll-meninas-39a6bd34', startSec: 24.333333, endSec: 30.866667, src: 'projects/clone-crise/broll/meninas-celular-pexels-5887016.mp4' };
const pessoa = { id: 'bgremove-2fdfd974', startSec: 17.666666666666668, endSec: 30.866667, src: 'projects/clone-crise/assistant/person-dda61aa2.mp4', alpha: true };
const cabeca = { id: 'bgremove-cabeca-89facd3d', startSec: 29.7, endSec: 30.866667, src: 'projects/clone-crise/assistant/cabeca-sofrendo-4.mp4', alpha: true, foreground: true };
const trilhasCloneCrise = () => [
  { id: 'track-video-1', type: 'video', clips: [] },
  { id: 'track-broll-1', type: 'broll', name: 'B-Rolls', clips: [] },
  { id: 'track-bgremove-1', type: 'broll', name: 'Pessoa recortada', clips: [pessoaFrente] },
  { id: 'track-bgremove-2', type: 'broll', name: 'Fundo do recorte', clips: [escola, meninas] },
  { id: 'track-bgremove-3', type: 'broll', name: 'Pessoa recortada', clips: [pessoa] },
  { id: 'track-bgremove-4', type: 'broll', name: 'Pessoa recortada', clips: [cabeca] },
];

test('clone-crise: a pessoa continua na frente do pátio depois de salvar e reabrir', () => {
  const tracks = trilhasCloneCrise();
  for (const t of [18, 25.6, 30.2]) assert.equal(pilha(tracks, t).at(-1), pessoa.id, `antes de salvar, ${t} s`);
  const cfg = salvar(tracks);
  // Antes: a carga redistribuía por horário e a pessoa ia para baixo do b-roll.
  assert.deepEqual(pilha(reabrirAntes(cfg), 18), [pessoa.id, escola.id]);
  // Agora: cada clipe volta para a sua trilha, na mesma ordem e com o mesmo nome.
  const reaberto = reabrir(cfg);
  for (const t of [18, 25.6, 30.2]) assert.deepEqual(pilha(reaberto, t), pilha(tracks, t), `${t} s`);
  assert.deepEqual(reaberto.map(t => [t.id, t.name, t.clips.map(c => c.id)]),
    tracks.filter(t => t.type === 'broll').map(t => [t.id, t.name, t.clips.map(c => c.id)]));
  // e reabrir de novo não muda nada
  assert.deepEqual(salvar([tracks[0], ...reaberto]), cfg);
});

test('Z da trilha sobrevive ao salvar e reabrir', () => {
  const tracks = trilhasCloneCrise();
  tracks[3].zOrder = 2;                       // fundo por cima de tudo
  const reaberto = reabrir(salvar(tracks));
  assert.deepEqual(pilha(reaberto, 18), pilha(tracks, 18));
  assert.equal(reaberto.find(t => t.id === 'track-bgremove-2').zOrder, 2);
});

test('projeto salvo antes da disposição: vale o Z gravado em cada clipe', () => {
  // o edit_config do clone-crise hoje: a pessoa com z=1 e o mapa por trilha
  // apontando para track-broll-1, que a redistribuição enche com outros clipes
  const cfg = {
    brolls: [{ ...pessoa, z: 1 }, { ...escola, startSec: 17.6 }, meninas, pessoaFrente, cabeca],
    trackZOrders: { 'track-broll-1': 1 },
  };
  assert.deepEqual(pilha(reabrirAntes(cfg), 18), [pessoa.id, escola.id]);   // sumia
  const reaberto = reabrir(cfg);
  assert.deepEqual(pilha(reaberto, 18), [escola.id, pessoa.id]);
  assert.equal(new Set(reaberto.map(t => t.id)).size, reaberto.length);
  assert.deepEqual(reaberto.map(t => t.name), ['B-Rolls 1', 'B-Rolls 2', 'B-Rolls 3']);
});

test('projeto sem Z nenhum abre como antes', () => {
  const cfg = { brolls: [escola, meninas, pessoa], trackZOrders: { 'track-broll-2': 3 } };
  const strip = ts => ts.map(t => [t.id, t.zOrder, t.clips.map(c => c.id)]);
  assert.deepEqual(strip(reabrir(cfg)), strip(reabrirAntes(cfg)));
  assert.deepEqual(strip(reabrir({ brolls: [], trackZOrders: {} })), [['track-broll-1', undefined, []]]);
});

test('clipe que entrou por fora do editor ganha trilha própria, sem roubar id', () => {
  const tracks = trilhasCloneCrise();
  const cfg = salvar(tracks);
  const novo = { id: 'b-script', startSec: 40, endSec: 42, src: 'projects/clone-crise/broll/x.mp4' };
  cfg.brolls.push(novo);
  cfg.brollTracks.push({ id: 'track-sumiu', name: 'Velha', clips: ['nao-existe-mais'] });
  const reaberto = reabrir(cfg);
  const ids = reaberto.map(t => t.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(!ids.includes('track-sumiu'), 'trilha cujos clipes sumiram não volta vazia');
  assert.ok(ids.includes('track-broll-1'), 'trilha vazia criada no editor volta');
  const dele = reaberto.find(t => t.clips.some(c => c.id === novo.id));
  assert.notEqual(dele.id, 'track-broll-1');
  assert.equal(dele.zOrder, 0);
  assert.deepEqual(pilha(reaberto, 18), pilha(tracks, 18));
});

test('o editor grava a disposição no save e remonta por ela na carga', () => {
  assert.match(html, /<script src="\/klipe-broll-tracks\.js"><\/script>/);
  assert.match(html, /brollTracks: KlipeBrollTracks\.disposicao\(s\.tracks\)/);
  assert.match(html, /KlipeBrollTracks\.remontar\(brollClips, config\.brollTracks,/);
  assert.doesNotMatch(html, /this\._distributeToLanes\(brollClips/);
});

// ── 4. Trocar o arquivo de um b-roll sem trocar o id ──────────────────────
test('b-roll com src novo e mesmo id ganha um <video> novo', () => {
  const criados = [];
  const doc = { body: null, createElement() {
    const v = { style: {}, readyState: 0, src: '', addEventListener() {}, pause() { this.pausado = true; }, remove() { this.removido = true; } };
    criados.push(v);
    return v;
  } };
  const escopo2 = { window: {}, setTimeout() {}, document: doc };
  vm.runInNewContext(fontePlayer, escopo2);
  const p = Object.assign(Object.create(escopo2.window.KlipePlayer.prototype), {
    _brolls: new Map(), _vel: 1, _redesenhar() {}, _cutucar() { return Promise.resolve(); },
  });
  const clipe = { id: 'broll-meninas-39a6bd34', src: 'projects/clone-crise/broll/meninas-celular-pexels-5704769.mp4' };
  const v1 = p._pedirBroll(clipe);
  assert.equal(p._pedirBroll({ ...clipe }), v1, 'mesmo arquivo reaproveita o elemento');
  // o clipe certo das meninas, trocado no painel: o id fica, o arquivo muda
  const v2 = p._pedirBroll({ ...clipe, src: 'projects/clone-crise/broll/meninas-celular-pexels-5887016.mp4' });
  assert.notEqual(v2, v1);
  assert.equal(v2.src, '/projects/clone-crise/broll/meninas-celular-pexels-5887016.mp4');
  assert.equal(p._brolls.get(clipe.id), v2);
  assert.equal(p._brolls.size, 1);
  assert.ok(v1.pausado && v1.removido && v1.src === '', 'o elemento velho é descartado');
});

test('janela da câmera em 23,976 fps não busca o primeiro quadro da próxima cena',async()=>{
  const {p,video,aquecimentos}=jogador();
  const fps=p.cfg.fps=24000/1001;
  p.cfg.videoClips=[{endSec:873/fps},{startSec:873/fps}];
  p.seek(872/fps);
  assert.equal(Math.floor(video.currentTime*fps),872);
  aquecimentos[0].acabar(1/fps);
  await depois();
  assert.equal(Math.floor(video.currentTime*fps),872);
  p.tocando=true;
  p.t=873.1/fps;
  p._quadro={video,time:872/fps};
  assert.ok(p._tempoDoQuadro()<873/fps);
  p._quadro={video,time:873/fps};
  assert.ok(p._tempoDoQuadro()>=873/fps);
  p._quadro={video:{},time:872/fps};
  assert.equal(p._tempoDoQuadro(),p.t);
});

test('apoio é pedido antes do corte e não usa a imagem antiga durante a busca',()=>{
  const {p}=jogador({brolls:[{src:'a',startSec:10,endSec:14},{src:'b',startSec:20,endSec:24}]});
  const requests=[];
  const v={readyState:4,currentTime:2,paused:true,addEventListener(){}};
  p._pedirBroll=b=>{requests.push(b.src);return v;};
  p._anteciparApoios(8);
  assert.deepEqual(requests,['a']);
  assert.equal(p._sincronizarApoio(v,0,1),false);
  assert.equal(v.currentTime,0);
  v.seeking=true;
  assert.equal(p._sincronizarApoio(v,0,1),false);
  v.seeking=false;
  assert.equal(p._sincronizarApoio(v,0,1),true);
});
