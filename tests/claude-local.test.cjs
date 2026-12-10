// Claude via CLIProxy: a conversa com o proxy, sem proxy de verdade — um
// servidor falso na mesma maquina responde no formato dele.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const {createClaudeLocal, createClaudeAPI, soLocal, limparJson} = require('../claude-local');

// proxy falso: `responder(corpo)` devolve [status, json]; guarda os pedidos
function proxyFalso(responder) {
  const pedidos = [];
  const srv = http.createServer(async (req, res) => {
    let b = ''; for await (const c of req) b += c;
    const corpo = JSON.parse(b || '{}');
    pedidos.push({url: req.url, auth: req.headers.authorization, corpo});
    const [status, data] = responder(corpo, pedidos.length);
    res.writeHead(status, {'Content-Type': 'application/json'});
    res.end(typeof data === 'string' ? data : JSON.stringify(data));
  });
  return new Promise(ok => srv.listen(0, '127.0.0.1', () => ok({srv, porta: srv.address().port, pedidos})));
}
const resposta = (texto, fim = 'stop') => ({choices: [{message: {content: texto}, finish_reason: fim}], usage: {}});

test('texto: manda o pedido no formato do proxy e tira a cerca do JSON', async () => {
  const p = await proxyFalso(() => [200, resposta('```json\n{"a":1}\n```')]);
  try {
    const c = createClaudeLocal({porta: p.porta, chave: 'sk-local'});
    const r = await c.texto('oi', {json: true});
    assert.equal(r.texto, '{"a":1}');
    assert.equal(r.modelo, 'claude-opus-5-5');
    const {url, auth, corpo} = p.pedidos[0];
    assert.equal(url, '/v1/chat/completions');
    assert.equal(auth, 'Bearer sk-local');
    assert.equal(corpo.messages[0].role, 'system', 'modo JSON vai com a instrucao de sistema');
    assert.equal(corpo.messages[1].content, 'oi');
    assert.ok(!('temperature' in corpo), 'modelo atual recusa temperature fora do padrao');
  } finally { p.srv.close(); }
});

test('texto: modelo recusado pelo conector cai no anterior e lembra disso', async () => {
  const p = await proxyFalso(c => c.model === 'claude-opus-5-5'
    ? [400, {error: {message: 'claude-opus-5-5 does not support this model'}}] : [200, resposta('ok')]);
  try {
    const c = createClaudeLocal({porta: p.porta});
    assert.equal((await c.texto('a')).modelo, 'claude-opus-5');
    assert.equal((await c.texto('b')).modelo, 'claude-opus-5');
    assert.deepEqual(p.pedidos.map(x => x.corpo.model), ['claude-opus-5-5', 'claude-opus-5', 'claude-opus-5'],
      'a segunda chamada ja vai direto no anterior');
  } finally { p.srv.close(); }
});

test('texto: erros viram frase que a pessoa entende', async () => {
  for (const [status, corpo, espera] of [
    [429, {error: 'rate'}, /Limite de uso/],
    [401, {error: 'x'}, /conectada de novo/],
    [500, {error: 'token expired'}, /conectada de novo/],
    [500, {error: 'boom'}, /HTTP 500/],
  ]) {
    const p = await proxyFalso(() => [status, corpo]);
    try { await assert.rejects(createClaudeLocal({porta: p.porta}).texto('x'), espera); }
    finally { p.srv.close(); }
  }
  const cortada = await proxyFalso(() => [200, resposta('{"a":', 'length')]);
  try { await assert.rejects(createClaudeLocal({porta: cortada.porta}).texto('x'), /cortada/); }
  finally { cortada.srv.close(); }
});

test('estado: proxy desligado nao e conectado; ligado testa de verdade e guarda o resultado', async () => {
  const p = await proxyFalso(() => [200, resposta('ok')]);
  const porta = p.porta;
  try {
    const c = createClaudeLocal({porta, pastas: [fs.mkdtempSync(path.join(os.tmpdir(), 'klipe-sem-proxy-'))]});
    const e1 = await c.estado();
    assert.equal(e1.proxy, true);
    assert.equal(e1.conectado, true);
    assert.equal(p.pedidos[0].corpo.model, 'claude-haiku-5-5');
    await c.estado();
    assert.equal(p.pedidos.length, 1, 'o teste fica guardado por 5 minutos');
    await c.estado(true);
    assert.equal(p.pedidos.length, 2, 'forcar testa de novo');
  } finally { p.srv.close(); }
  await new Promise(r => setTimeout(r, 50));
  const fechado = await createClaudeLocal({porta}).estado();
  assert.equal(fechado.proxy, false);
  assert.equal(fechado.conectado, false);
  await assert.rejects(createClaudeLocal({porta}).texto('x'), /desligado/);
});

test('soLocal: so liga o conector se o config prende o proxy na propria maquina', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'klipe-cfg-'));
  const cfg = t => fs.writeFileSync(path.join(d, 'config.yaml'), t);
  assert.equal(soLocal(d), false, 'sem config');
  cfg('host: "127.0.0.1" # so a propria maquina\nport: 8317\n'); assert.equal(soLocal(d), true);
  cfg("port: 8317\nhost: 'localhost'\n"); assert.equal(soLocal(d), true);
  cfg('host: "0.0.0.0"\n'); assert.equal(soLocal(d), false);
  cfg('host: ""\n'); assert.equal(soLocal(d), false);
  cfg('port: 8317\n'); assert.equal(soLocal(d), false, 'sem host o proxy escuta em tudo');
  fs.rmSync(d, {recursive: true, force: true});
});

test('limparJson aceita com e sem cerca', () => {
  assert.equal(limparJson('{"a":1}'), '{"a":1}');
  assert.equal(limparJson('```\n{"a":1}\n```'), '{"a":1}');
});

test('rotas: pagina de outro site nao liga nem abre login', async () => {
  const chamadas = [];
  const falso = {estado: async f => ({conectado: true, forcar: f}), ligar: async () => { chamadas.push('ligar'); return {}; },
    conectar: () => { chamadas.push('conectar'); return {ok: true}; }};
  const api = createClaudeAPI(falso);
  const srv = http.createServer(async (req, res) => {
    if (!(await api(req, res, new URL(req.url, 'http://x')))) { res.writeHead(404); res.end('{}'); }
  });
  await new Promise(ok => srv.listen(0, '127.0.0.1', ok));
  const base = `http://127.0.0.1:${srv.address().port}`;
  try {
    const alheio = await fetch(base + '/api/claude/conectar', {method: 'POST', headers: {Origin: 'https://exemplo.com'}});
    assert.equal(alheio.status, 400);
    assert.deepEqual(chamadas, []);
    const meu = await fetch(base + '/api/claude/conectar', {method: 'POST', headers: {Origin: base}});
    assert.equal(meu.status, 200);
    assert.deepEqual(chamadas, ['conectar']);
    assert.deepEqual(await (await fetch(base + '/api/claude/estado?forcar=1')).json(), {conectado: true, forcar: true});
    assert.equal((await fetch(base + '/api/outra')).status, 404, 'rota de fora passa adiante');
  } finally { srv.close(); }
});
