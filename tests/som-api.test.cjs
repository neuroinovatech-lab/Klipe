// Som local (Audio > Criar): validacao da API sem depender de PyTorch nem de
// modelo baixado, a conta do drop e a escolha de trilha do painel.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const {createSomAPI, runJson} = require('../som-api');
const {planoDrop, trilhaLivre} = require('../public/klipe-som');

const SLUG = 'demo';

function raizFalsa({voz = false} = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'klipe-som-'));
  const proj = path.join(root, 'public', 'projects', SLUG);
  fs.mkdirSync(path.join(proj, 'audio'), {recursive: true});
  fs.mkdirSync(path.join(root, 'public', 'projects', 'outro'), {recursive: true});
  fs.writeFileSync(path.join(proj, 'edit_config.json'), '{}');
  fs.writeFileSync(path.join(proj, 'minha-voz.m4a'), 'x');
  fs.writeFileSync(path.join(proj, 'audio', 'narracao-1234.wav'), 'x');   // gerado: fica fora
  fs.writeFileSync(path.join(proj, 'audio', 'efeito-impacto-1.wav'), 'x');
  fs.writeFileSync(path.join(root, 'public', 'projects', 'outro', 'voz.wav'), 'x');
  if (voz) fs.mkdirSync(path.join(root, 'models', 'voz', 'Qwen3-TTS-12Hz-0.6B-Base'), {recursive: true});
  return root;
}

async function servidor(root, slug = SLUG) {
  const api = createSomAPI({root, pythonExe: () => process.execPath, ffbin: n => n});
  const srv = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    if (!(await api(req, res, url, slug))) { res.writeHead(404); res.end(); }
  });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const pedir = async (rota, corpo, headers = {}) => {
    const r = await fetch(base + rota, corpo === undefined ? {headers} :
      {method: 'POST', headers: {'Content-Type': 'application/json', ...headers}, body: JSON.stringify(corpo)});
    return {status: r.status, data: await r.json()};
  };
  return {pedir, fechar: () => new Promise(r => srv.close(r))};
}

test('nada e gerado fora de um projeto aberto', async () => {
  const root = raizFalsa();
  const s = await servidor(root, 'nao-existe');
  try {
    const r = await s.pedir('/api/som/efeito', {receita: 'whoosh'});
    assert.equal(r.status, 400);
    assert.match(r.data.error, /Abra um projeto/);
  } finally { await s.fechar(); }
});

test('pedido de outra origem e recusado', async () => {
  const s = await servidor(raizFalsa());
  try {
    const r = await s.pedir('/api/som/referencias', undefined, {Origin: 'http://evil.example'});
    assert.equal(r.status, 400);
    assert.match(r.data.error, /Origem/);
  } finally { await s.fechar(); }
});

test('musica e voz nao instaladas respondem com o comando que instala', async () => {
  const s = await servidor(raizFalsa());
  try {
    const m = await s.pedir('/api/som/musica', {descricao: 'x', segundos: 30});
    assert.match(m.data.error, /setup_musica\.py/);
    const v = await s.pedir('/api/som/voz', {texto: 'oi', modo: 'pronta'});
    assert.match(v.data.error, /setup_voz\.py/);
  } finally { await s.fechar(); }
});

test('clonar exige a confirmacao de autorizacao e o texto da referencia', async () => {
  process.env.KLIPE_VOZ_PYTHON = process.execPath;
  const s = await servidor(raizFalsa({voz: true}));
  try {
    const base = {texto: 'oi', modo: 'clone', refSrc: `projects/${SLUG}/minha-voz.m4a`, refTexto: 'ola eu sou eu'};
    const semOk = await s.pedir('/api/som/voz', base);
    assert.equal(semOk.status, 400);
    assert.match(semOk.data.error, /autoriza/);
    const semTexto = await s.pedir('/api/som/voz', {...base, refTexto: '', autorizado: true});
    assert.match(semTexto.data.error, /falado no audio de referencia/);
    // "autorizado" precisa ser true de verdade, nao qualquer coisa verdadeira
    const string = await s.pedir('/api/som/voz', {...base, autorizado: 'sim'});
    assert.match(string.data.error, /autoriza/);
  } finally { await s.fechar(); delete process.env.KLIPE_VOZ_PYTHON; }
});

test('a voz de referencia nao pode vir de outro projeto', async () => {
  process.env.KLIPE_VOZ_PYTHON = process.execPath;
  const s = await servidor(raizFalsa({voz: true}));
  try {
    for (const refSrc of ['projects/outro/voz.wav', `projects/${SLUG}/../outro/voz.wav`, 'C:/Windows/win.ini']) {
      const r = await s.pedir('/api/som/voz', {texto: 'oi', modo: 'clone', refSrc, refTexto: 'x', autorizado: true});
      assert.equal(r.status, 400, refSrc);
      assert.match(r.data.error, /fora do projeto|invalido|aponta para fora/i, refSrc);
    }
  } finally { await s.fechar(); delete process.env.KLIPE_VOZ_PYTHON; }
});

test('referencias lista a midia do projeto sem o que o proprio painel gerou', async () => {
  const s = await servidor(raizFalsa());
  try {
    const r = await s.pedir('/api/som/referencias');
    assert.deepEqual(r.data.arquivos.map(a => a.src), [`projects/${SLUG}/minha-voz.m4a`]);
  } finally { await s.fechar(); }
});

test('validacao de musica: duracao, drop e bpm', async () => {
  const root = raizFalsa();
  fs.mkdirSync(path.join(root, 'models', 'musica', 'acestep-v15-turbo'), {recursive: true});
  process.env.KLIPE_MUSICA_PYTHON = process.execPath;
  const s = await servidor(root);
  try {
    const casos = [
      [{descricao: 'x', segundos: 5}, /entre 10 e 240/],
      [{descricao: 'x', segundos: 30, drop: 1}, /drop precisa cair/],
      [{descricao: 'x', segundos: 30, drop: 28}, /drop precisa cair/],
      [{descricao: 'x', segundos: 30, bpm: 300}, /BPM/],
      [{descricao: '', segundos: 30}, /Descreva/],
    ];
    for (const [corpo, erro] of casos) assert.match((await s.pedir('/api/som/musica', corpo)).data.error, erro);
  } finally { await s.fechar(); delete process.env.KLIPE_MUSICA_PYTHON; }
});

test('runJson le a ultima linha JSON e repassa o progresso enquanto roda', async () => {
  const progresso = [];
  const codigo = 'console.log("log qualquer do modelo");' +
    'console.log(JSON.stringify({progresso:0.5}));console.log(JSON.stringify({progresso:1}));' +
    'console.log("mais log");console.log(JSON.stringify({ok:true,arquivo:"a.wav"}))';
  const r = await runJson(process.execPath, ['-e', codigo], {onJson: m => progresso.push(m.progresso)});
  assert.deepEqual(r, {ok: true, arquivo: 'a.wav'});
  assert.deepEqual(progresso, [0.5, 1]);
});

test('drop: a conta em segundos do video vira segundo da trilha e posicao do riser', () => {
  assert.equal(planoDrop(5, 20, ''), null);
  assert.deepEqual(planoDrop(5, 20, 17, 2.2), {rel: 12, riserEm: 14.8, riserSeg: 2.2, impactoEm: 17});
  // riser nunca comeca antes da trilha
  assert.equal(planoDrop(5, 20, 7.5, 4).riserSeg, 2.5);
  assert.throws(() => planoDrop(5, 20, 6), /entre 7\.0 s e 22\.0 s/);
  assert.throws(() => planoDrop(5, 20, 23));
});

test('clipe novo vai para trilha livre; sem trilha livre nasce outra', () => {
  const tracks = [
    {id: 'm1', type: 'music', name: 'Música 1', locked: false, clips: [{startSec: 0, endSec: 60}]},
    {id: 'm2', type: 'music', name: 'Música 2', locked: true, clips: []},
    {id: 's1', type: 'sfx', name: 'SFX 1', locked: false, clips: [{startSec: 13.8, endSec: 14.9}]},
    {id: 's2', type: 'sfx', name: 'SFX 2', locked: false, clips: []},
    {id: 'n1', type: 'sfx', name: 'Narração', locked: false, clips: [{startSec: 0, endSec: 10}]},
  ];
  // musica: m1 ocupada, m2 travada -> cria "Música 3"
  const nova = trilhaLivre(tracks, 'music', false, 5, 25, null);
  assert.equal(nova.name, 'Música 3');
  assert.equal(tracks.length, 6);
  // efeito: s1 ocupada no trecho -> s2; encostar no fim de outro clipe nao conta como sobrepor
  assert.equal(trilhaLivre(tracks, 'sfx', false, 14.8, 17, null).id, 's2');
  assert.equal(trilhaLivre(tracks, 'sfx', false, 14.9, 16, null).id, 's1');
  // a trilha selecionada tem preferencia quando esta livre
  assert.equal(trilhaLivre(tracks, 'sfx', false, 20, 21, 's2').id, 's2');
  // efeito nunca cai na trilha de narracao, e narracao nunca cai em trilha de efeito
  assert.notEqual(trilhaLivre(tracks, 'sfx', false, 0, 1, 'n1').id, 'n1');
  assert.equal(trilhaLivre(tracks, 'sfx', true, 12, 15, null).id, 'n1');
  assert.equal(trilhaLivre(tracks, 'sfx', true, 5, 8, null).name, 'Narração 2');
});

test('o editor carrega o painel em Audio > Criar, sem reabrir o painel de IA', () => {
  const html = fs.readFileSync(path.join(__dirname, '../editor.html'), 'utf8');
  assert.match(html, /<script src="\/klipe-som\.js"><\/script>/);
  assert.match(html, /<link rel="stylesheet" href="\/klipe-som\.css">/);
  assert.match(html, /switchSubtab\('criar'\)/);
  assert.match(html, /NLE\.som\.mount\(list\)/);
  assert.doesNotMatch(html, /onclick="NLE\.ia\.abrir\(\)"/);
  const server = fs.readFileSync(path.join(__dirname, '../editor-server.js'), 'utf8');
  assert.match(server, /somAPI\(req, res, url, _projeto\)/);
});

test('o gerador antigo de Configuracoes > Sons saiu e a aba leva para Audio > Criar', () => {
  const html = fs.readFileSync(path.join(__dirname, '../editor.html'), 'utf8');
  const server = fs.readFileSync(path.join(__dirname, '../editor-server.js'), 'utf8');
  for (const velho of [/api\/sfx\/gerar/, /api\/sfx\/modelos/, /gerador_sfx/, /sfx_gerador/]) {
    assert.doesNotMatch(html, velho);
    assert.doesNotMatch(server, velho);
  }
  const painel = html.slice(html.indexOf('data-painel="sons"'), html.indexOf('<!-- INSTRUÇÕES -->'));
  assert.match(painel, /NLE\.ajustes\.fechar\(\);NLE\.mediaLib\.switchSubtab\('criar'\)/);
});
