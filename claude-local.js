'use strict';
// Claude pela assinatura, via CLIProxyAPI local — o mesmo conector do Lumio.
//
// O proxy escuta so em 127.0.0.1:8317 (config.yaml dele) e fala o formato
// OpenAI (/v1/chat/completions). Nada de chave da Anthropic aqui: o login da
// conta Claude e feito pela PESSOA, no navegador, pelo proprio proxy
// (-claude-login), e o token fica em ~/.cli-proxy-api — nunca passa pelo Klipe.
//
// E opcional: sem o proxy instalado, o AutoEdit escolhe os destaques pelas
// regras de sempre. Nada aqui sobe processo sozinho: ligar o conector e abrir
// o login sao botoes.
const fs = require('node:fs');
const os = require('node:os');
const net = require('node:net');
const path = require('node:path');
const {spawn} = require('node:child_process');

const HOST = '127.0.0.1';
const MODELOS = {opus: 'claude-opus-5-5', sonnet: 'claude-sonnet-5-5', haiku: 'claude-haiku-5-5'};
// O conector recusa o modelo novo ("does not support this model") enquanto se
// apresenta como uma versao antiga do Claude Code: cai no anterior da mesma
// familia. NAO falsificar a versao do cliente para passar.
const RESERVA = {'claude-opus-5-5': 'claude-opus-5', 'claude-sonnet-5-5': 'claude-sonnet-5'};
const JSON_SISTEMA = 'Responda APENAS com JSON válido, no formato que o pedido descreve. Sem markdown, sem cercas ```, ' +
  'sem texto antes ou depois. Português do Brasil com todos os acentos.';

class ClaudeFalhou extends Error {}

function erroLegivel(code, corpo) {
  if (code === 429) return 'Limite de uso da assinatura Claude atingido (429). Espere um pouco.';
  if (code === 401 || code === 403 || /expired|authentication|auth_unavailable/.test(corpo))
    return 'A conta Claude precisa ser conectada de novo (login vencido).';
  return `Claude respondeu HTTP ${code}: ${String(corpo).slice(0, 200)}`;
}

function limparJson(t) {
  t = String(t || '').trim();
  const m = t.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/);
  return m ? m[1] : t;
}

// Onde esta o cli-proxy-api: env do Klipe > env do Lumio > os lugares onde ele
// ja mora nesta maquina. A primeira pasta que TEM o executavel ganha.
function acharPasta(extra = []) {
  const exe = process.platform === 'win32' ? 'cli-proxy-api.exe' : 'cli-proxy-api';
  const casa = os.homedir();
  const candidatas = [...extra, process.env.KLIPE_CLIPROXY_DIR, process.env.LUMIO_CLIPROXY_DIR,
    path.join(casa, 'Downloads', 'zero-one', 'tools', 'cliproxy'),
    path.join(casa, 'Downloads', 'lumio', 'tools', 'cliproxy')].filter(Boolean);
  for (const d of candidatas) if (fs.existsSync(path.join(d, exe))) return {pasta: d, exe: path.join(d, exe)};
  return null;
}

// O config do proxy tem que prender o servidor na propria maquina. Se alguem
// trocou o host, o Klipe nao liga o processo (seria a assinatura aberta na rede).
function soLocal(pasta) {
  try {
    const m = fs.readFileSync(path.join(pasta, 'config.yaml'), 'utf8').match(/^\s*host\s*:\s*["']?([^"'\s#]*)/m);
    return !!m && ['127.0.0.1', 'localhost', '::1'].includes(m[1]);
  } catch { return false; }
}

function createClaudeLocal({porta = 8317, chave = process.env.CLIPROXY_KEY || 'sk-local', pastas = [], modelo = 'opus'} = {}) {
  const URL_CHAT = `http://${HOST}:${porta}/v1/chat/completions`;
  const recusado = new Map();          // modelo -> quando foi recusado (1 h sem pedir de novo)
  const teste = {quando: 0, ok: false, erro: ''};
  const login = {proc: null, inicio: 0, aberto: false};

  const portaAberta = () => new Promise(ok => {
    const s = net.connect({host: HOST, port: porta});
    const fim = v => { s.destroy(); ok(v); };
    s.setTimeout(1000, () => fim(false));
    s.once('connect', () => fim(true));
    s.once('error', () => fim(false));
  });

  function rodar(args) {
    const onde = acharPasta(pastas);
    if (!onde) throw new ClaudeFalhou('O CLIProxyAPI não foi encontrado nesta máquina.');
    if (!soLocal(onde.pasta)) throw new ClaudeFalhou('O config.yaml do CLIProxyAPI não está preso ao 127.0.0.1; o Klipe não liga o conector assim.');
    const p = spawn(onde.exe, [...args, '-config', 'config.yaml'],
      {cwd: onde.pasta, detached: true, stdio: 'ignore', windowsHide: true});
    p.on('error', () => {});
    p.unref();
    return p;
  }

  let subindo = null;
  async function garantirProxy() {
    if (await portaAberta()) return true;
    if (!subindo) subindo = (async () => {
      rodar([]);
      for (let i = 0; i < 20; i++) {
        await new Promise(r => setTimeout(r, 500));
        if (await portaAberta()) return true;
      }
      return false;
    })().finally(() => { subindo = null; });
    return subindo;
  }

  async function chamar(mensagens, modeloId, maxTokens, timeoutMs) {
    let r;
    try {
      r = await fetch(URL_CHAT, {method: 'POST', signal: AbortSignal.timeout(timeoutMs),
        headers: {'Content-Type': 'application/json', Authorization: 'Bearer ' + chave},
        body: JSON.stringify({model: modeloId, max_tokens: maxTokens, messages: mensagens})});
    } catch (e) {
      throw new ClaudeFalhou(e.name === 'TimeoutError' ? 'O Claude demorou demais para responder.' : `O conector do Claude não respondeu (${e.message}).`);
    }
    const corpo = await r.text();
    if (!r.ok) throw new ClaudeFalhou(erroLegivel(r.status, corpo));
    let d;
    try { d = JSON.parse(corpo); } catch { throw new ClaudeFalhou('O conector devolveu algo que não é JSON.'); }
    const esc = (d.choices || [{}])[0] || {};
    return {texto: String((esc.message || {}).content || '').trim(), fim: esc.finish_reason || '', modelo: modeloId};
  }

  // Chamada minima de verdade: /v1/models responde ate com token vencido.
  async function testar(forcar = false) {
    if (!forcar && Date.now() - teste.quando < 300000) return {...teste};
    let ok = false, erro = '';
    if (!(await portaAberta())) erro = 'O conector do Claude está desligado.';
    else try { await chamar([{role: 'user', content: 'Responda só: ok'}], MODELOS.haiku, 8, 30000); ok = true; }
    catch (e) { erro = e.message; }
    Object.assign(teste, {quando: Date.now(), ok, erro});
    return {...teste};
  }

  async function estado(forcar = false) {
    const onde = acharPasta(pastas);
    const proxy = await portaAberta();
    // proxy de pe sem o exe aqui (outro sistema subiu) tambem serve
    const t = proxy ? await testar(forcar) : {ok: false, erro: onde ? 'O conector do Claude está desligado.' : 'O CLIProxyAPI não foi encontrado nesta máquina.'};
    return {instalado: !!onde, proxy, conectado: t.ok, erro: t.ok ? '' : t.erro,
      loginAberto: login.aberto && Date.now() - login.inicio < 600000, modelo: MODELOS[modelo] || MODELOS.opus};
  }

  async function ligar() {
    if (!(await garantirProxy())) throw new ClaudeFalhou('O conector do Claude não subiu.');
    return estado(true);
  }

  // Abre a pagina de login da conta Claude no navegador. A pessoa entra e
  // autoriza; senha nenhuma passa por aqui.
  function conectar() {
    if (login.aberto && Date.now() - login.inicio < 600000) return {ok: true, msg: 'O login já está aberto no navegador.'};
    const p = rodar(['-claude-login']);
    Object.assign(login, {proc: p, inicio: Date.now(), aberto: true});
    p.on('exit', () => { login.aberto = false; teste.quando = 0; });
    teste.quando = 0;
    return {ok: true, msg: 'Abri a página de login do Claude no navegador. Entre com a conta e autorize.'};
  }

  // `imagens`: [{mime, base64}] — vao junto do texto, no formato OpenAI que o
  // proxy entende (image_url com data URL). Sem imagens, o pedido e o de antes.
  async function texto(prompt, {json = false, maxTokens = 16000, timeoutMs = 180000, imagens = null} = {}) {
    if (!(await portaAberta())) throw new ClaudeFalhou('O conector do Claude está desligado.');
    const conteudo = imagens && imagens.length
      ? [{type: 'text', text: prompt}, ...imagens.map(i => ({type: 'image_url', image_url: {url: `data:${i.mime};base64,${i.base64}`}}))]
      : prompt;
    const msgs = [...(json ? [{role: 'system', content: JSON_SISTEMA}] : []), {role: 'user', content: conteudo}];
    let id = MODELOS[modelo] || MODELOS.opus;
    if (RESERVA[id] && Date.now() - (recusado.get(id) || 0) < 3600000) id = RESERVA[id];
    let r;
    try { r = await chamar(msgs, id, maxTokens, timeoutMs); }
    catch (e) {
      if (!RESERVA[id] || !/does not support this model/.test(e.message)) throw e;
      recusado.set(id, Date.now());
      r = await chamar(msgs, RESERVA[id], maxTokens, timeoutMs);
    }
    if (r.fim === 'length') throw new ClaudeFalhou('A resposta do Claude veio cortada.');
    return {texto: json ? limparJson(r.texto) : r.texto, modelo: r.modelo};
  }

  return {estado, ligar, conectar, texto, testar};
}

// Rotas da conexao (sem projeto: a conta e da maquina, nao do video).
function createClaudeAPI(claude) {
  return async function claudeApi(req, res, url) {
    if (!url.pathname.startsWith('/api/claude/')) return false;
    const send = (status, data) => { res.writeHead(status, {'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store'}); res.end(JSON.stringify(data)); };
    try {
      // ligar e conectar sobem processo: pagina de outro site nao pode pedir
      if (req.headers.origin && new URL(req.headers.origin).host !== req.headers.host) throw new ClaudeFalhou('Origem da requisicao invalida.');
      if (req.method === 'GET' && url.pathname === '/api/claude/estado') send(200, await claude.estado(url.searchParams.get('forcar') === '1'));
      else if (req.method === 'POST' && url.pathname === '/api/claude/ligar') send(200, await claude.ligar());
      else if (req.method === 'POST' && url.pathname === '/api/claude/conectar') send(200, claude.conectar());
      else send(404, {error: 'Operacao desconhecida.'});
    } catch (e) { send(e instanceof ClaudeFalhou ? 400 : 500, {error: e.message}); }
    return true;
  };
}

module.exports = {createClaudeLocal, createClaudeAPI, ClaudeFalhou, erroLegivel, limparJson, acharPasta, soLocal, MODELOS, RESERVA};
