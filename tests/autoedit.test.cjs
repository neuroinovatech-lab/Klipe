// AutoEdit: as contas do painel (legenda, zoom, destaques) e a API, sem
// Whisper e sem ffmpeg — o worker e trocado por um Python falso.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const {mapa, emendas, legendas, destaques, destaquesEscolhidos, limiteDestaques, planoZoom} = require('../public/klipe-autoedit');
const {createAutoEditAPI} = require('../autoedit-api');

const w = (start, end, text) => ({start, end, text});

test('mapa leva o tempo do original para o cortado e devolve null dentro do corte', () => {
  const o2n = mapa([[1.967, 5.633], [6.567, 8.633]]);
  assert.equal(o2n(1.0), null);
  assert.equal(o2n(2.0), 0.033);
  assert.equal(o2n(6.0), null);
  assert.equal(o2n(7.0), 4.099);
  assert.equal(mapa([])(3.2), 3.2);
});

test('emendas ficam no tempo do video cortado', () => {
  assert.deepEqual(emendas([[1.967, 5.633], [6.567, 8.633], [9.167, 16.167]]), [3.666, 5.732]);
  assert.deepEqual(emendas([[0, 10]]), []);
});

test('legenda de uma frase que comecou num corte nao some inteira', () => {
  // a tentativa refeita (0-1,04) foi cortada; o resto da frase continua
  const fala = [{start: 0, end: 5.3, text: 'A escola foi pensada A escola foi pensada pra a média.', words: [
    w(0, 0.14, 'A'), w(0.14, 0.4, 'escola'), w(0.4, 0.6, 'foi'), w(0.6, 1.04, 'pensada'),
    w(2.05, 2.19, 'A'), w(2.19, 2.43, 'escola'), w(2.43, 2.67, 'foi'), w(2.67, 3.13, 'pensada'),
    w(3.13, 3.24, 'pra'), w(3.24, 3.36, 'a'), w(3.36, 3.6, 'média.')]}];
  const caps = legendas(fala, [[1.967, 5.633]]);
  assert.equal(caps.map(c => c.text).join(' '), 'A escola foi pensada pra a média.');
  assert.ok(caps[0].startSec < 0.1, 'comeca logo no inicio do video cortado');
  assert.ok(caps.every(c => c.words.length && c.words.every(p => p.start >= c.startSec - 1e-6)));
});

test('legendas quebram em ponto, em virgula com 3+ palavras e no limite, sem terminar em artigo', () => {
  const textos = 'Pensando nisso, eu vou trazer a palestra dentro do Conei, como ensinar alunos.'.split(' ');
  const fala = [{start: 0, end: 6, text: '', words: textos.map((t, i) => w(i * 0.4, i * 0.4 + 0.35, t))}];
  const caps = legendas(fala, []);
  assert.deepEqual(caps.map(c => c.text), ['Pensando nisso, eu vou trazer', 'a palestra dentro do Conei,', 'como ensinar alunos.']);
  // vao curto entre legendas some: uma emenda na outra
  for (let i = 0; i < caps.length - 1; i++) assert.equal(caps[i].endSec, caps[i + 1].startSec);
});

test('transcricao sem palavras cai no trecho inteiro', () => {
  const caps = legendas([{start: 1, end: 2, text: ' Oi '}, {start: 3, end: 4, text: 'cortado'}], [[0, 2.5]]);
  assert.deepEqual(caps.map(c => [c.startSec, c.endSec, c.text]), [[1, 2, 'Oi']]);
});

test('destaques: gancho e palavra forte, espacados', () => {
  const caps = [
    {startSec: 0, endSec: 1.5, text: 'A escola foi pensada'},
    {startSec: 1.6, endSec: 3, text: 'a média não existe.'},
    {startSec: 3.1, endSec: 4, text: 'e isso é verdade'},
    {startSec: 9, endSec: 10.5, text: 'são 3 passos'},
    {startSec: 11, endSec: 12, text: 'tudo bem'},
  ];
  const d = destaques(caps, 16);
  assert.deepEqual(d.map(x => x.a), [0, 9]);
  assert.ok(d.every(x => x.b - x.a <= 2.5));
});

test('planoZoom: alterna nos trechos, destaque recortado por cima, nada se sobrepoe', () => {
  const z = planoZoom([3, 6], 9, [{a: 4, b: 5}]);
  assert.deepEqual(z.map(c => [c.startSec, c.endSec, c.intensity]), [[3, 4, 1.12], [4, 5, 1.25], [5, 6, 1.12]]);
  for (let i = 1; i < z.length; i++) assert.ok(z[i].startSec >= z[i - 1].endSec);
  assert.ok(z.every(c => c.direction === 'hardIn' && c.originY === 40));
  // destaque num trecho sem zoom e sem emenda nenhuma
  assert.deepEqual(planoZoom([], 9, [{a: 1, b: 2}]).map(c => [c.startSec, c.endSec, c.intensity]), [[1, 2, 1.25]]);
  // emenda colada no fim nao gera pedaco de zoom minusculo
  assert.deepEqual(planoZoom([8.99], 9, []), []);
});

test('destaques do Claude: mesma janela e mesmo espaco das regras, na ordem de preferencia dele', () => {
  const caps = [
    {id: 'cap-001', startSec: 0, endSec: 1.5, text: 'A escola foi pensada'},
    {id: 'cap-002', startSec: 1.6, endSec: 5, text: 'a média não existe.'},
    {id: 'cap-003', startSec: 5.2, endSec: 5.4, text: 'é'},
    {id: 'cap-004', startSec: 9, endSec: 10.5, text: 'são 3 passos'},
  ];
  const d = destaquesEscolhidos(caps, 16, [
    {id: 'cap-002', motivo: 'tese'}, {id: 'cap-001', motivo: 'perto demais do anterior'},
    {id: 'cap-003'}, {id: 'cap-999'}, {id: 'cap-004', motivo: 'número'}]);
  assert.deepEqual(d.map(x => [x.a, x.b, x.motivo]), [[1.6, 4.1, 'tese'], [9, 10.5, 'número']]);
  assert.equal(limiteDestaques(16), 2);
  assert.equal(destaquesEscolhidos(caps, 16, [{id: 'cap-002'}, {id: 'cap-004'}, {id: 'cap-001'}]).length, 2, 'limite vale para o Claude tambem');
  assert.deepEqual(destaquesEscolhidos(caps, 16, null), []);
});

function raizFalsa() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'klipe-ae-'));
  fs.mkdirSync(path.join(root, 'public', 'projects', 'demo'), {recursive: true});
  fs.writeFileSync(path.join(root, 'public', 'projects', 'demo', 'edit_config.json'), JSON.stringify({appliedCutMarks: [{startSec: 1, endSec: 2}]}));
  fs.writeFileSync(path.join(root, 'public', 'projects', 'demo', 'transcription.json'), JSON.stringify([{start: 0, end: 1, words: [w(0, .5, 'oi'), w(.5, 1, 'tudo')]}]));
  fs.mkdirSync(path.join(root, 'tools'));
  // worker falso: ecoa o pedido, com uma linha de progresso antes
  fs.writeFileSync(path.join(root, 'tools', 'autoedit.py'), [
    'import json,sys,time',
    'print(json.dumps({"progresso":0.5,"etapa":"Cortando"}),flush=True)',
    'time.sleep(0.3)',
    'print(json.dumps({"ok":True,"pedido":json.loads(sys.argv[2]),"cfg":sys.argv[1]}))',
  ].join('\n'));
  return root;
}

function servidor(root, claude = null) {
  const api = createAutoEditAPI({root, pythonExe: () => process.env.PYTHON || 'python', claude});
  const srv = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    if (!(await api(req, res, url, req.headers['x-projeto']))) { res.writeHead(404); res.end(); }
  });
  return new Promise(ok => srv.listen(0, '127.0.0.1', () => ok(srv)));
}

async function chamar(srv, metodo, caminho, corpo, projeto = 'demo') {
  const {port} = srv.address();
  const r = await fetch(`http://127.0.0.1:${port}${caminho}`, {method: metodo,
    headers: {'Content-Type': 'application/json', ...(projeto ? {'X-Projeto': projeto} : {})},
    body: corpo ? JSON.stringify(corpo) : undefined});
  return {status: r.status, data: await r.json()};
}

test('API: estado, um job por projeto, pedido limpo e projeto obrigatorio', async () => {
  const root = raizFalsa();
  const srv = await servidor(root);
  try {
    const e = await chamar(srv, 'GET', '/api/autoedit/estado');
    assert.deepEqual(e.data, {palavras: 2, cortes: 1, rodando: false});

    const sem = await chamar(srv, 'GET', '/api/autoedit/estado', null, null);
    assert.equal(sem.status, 400);
    const outro = await chamar(srv, 'GET', '/api/autoedit/estado', null, '../demo');
    assert.equal(outro.status, 400);

    const p = await chamar(srv, 'POST', '/api/autoedit/preparar', {pausas: true, repeticoes: 'sim', transcrever: 'rm -rf'});
    assert.equal(p.status, 202);
    const dobro = await chamar(srv, 'POST', '/api/autoedit/preparar', {pausas: true});
    assert.equal(dobro.status, 400, 'segundo pedido no mesmo projeto espera o primeiro');

    let j;
    for (let i = 0; i < 50; i++) {
      j = (await chamar(srv, 'GET', '/api/autoedit/job?id=' + p.data.id)).data;
      if (j.status !== 'running') break;
      await new Promise(r => setTimeout(r, 100));
    }
    assert.equal(j.status, 'done', JSON.stringify(j));
    assert.deepEqual(j.result.pedido, {transcrever: 'auto', pausas: true, repeticoes: false});
    assert.ok(j.result.cfg.endsWith(path.join('projects', 'demo', 'edit_config.json')));

    const alheio = await chamar(srv, 'GET', '/api/autoedit/job?id=' + p.data.id, null, 'outro');
    assert.equal(alheio.status, 400, 'projeto que nao existe nao ve job nenhum');
  } finally { srv.close(); fs.rmSync(root, {recursive: true, force: true}); }
});

test('API destaques: manda as legendas, aceita so ids que existem, e falha do Claude volta como 502', async () => {
  const root = raizFalsa();
  let prompt = '', resposta = '';
  const claude = {texto: async p => { prompt = p; if (resposta instanceof Error) throw resposta; return {texto: resposta, modelo: 'claude-opus-5-5'}; }};
  const srv = await servidor(root, claude);
  const legendas = [{id: 'cap-001', startSec: 0, endSec: 1.5, text: 'A escola\n foi pensada'},
    {id: 'cap-002', startSec: 9, endSec: 10, text: 'são 3 passos'}, {id: 5, text: 'sem id'}];
  try {
    resposta = JSON.stringify({destaques: [{id: 'cap-002', motivo: 'número'}, {id: 'cap-002'}, {id: 'inventado'}, {id: 'cap-001', motivo: 'gancho'}]});
    const r = await chamar(srv, 'POST', '/api/autoedit/destaques', {duracao: 16, legendas});
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.deepEqual(r.data.destaques, [{id: 'cap-002', motivo: 'número'}, {id: 'cap-001', motivo: 'gancho'}]);
    assert.equal(r.data.modelo, 'claude-opus-5-5');
    assert.match(prompt, /cap-001 0\.00–1\.50 A escola foi pensada/);
    assert.match(prompt, /No máximo 2 destaques/);
    assert.doesNotMatch(prompt, /sem id/);

    resposta = 'isto nao e json';
    assert.equal((await chamar(srv, 'POST', '/api/autoedit/destaques', {duracao: 16, legendas})).status, 502);
    resposta = new Error('Limite de uso da assinatura Claude atingido (429).');
    const lim = await chamar(srv, 'POST', '/api/autoedit/destaques', {duracao: 16, legendas});
    assert.equal(lim.status, 502);
    assert.match(lim.data.error, /429/);
    assert.equal((await chamar(srv, 'POST', '/api/autoedit/destaques', {duracao: 16, legendas: []})).status, 400);
  } finally { srv.close(); fs.rmSync(root, {recursive: true, force: true}); }
  const semClaude = await servidor(raizFalsa());
  try { assert.equal((await chamar(semClaude, 'POST', '/api/autoedit/destaques', {duracao: 16, legendas})).status, 400); }
  finally { semClaude.close(); }
});
