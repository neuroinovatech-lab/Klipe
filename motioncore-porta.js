/* Quem está respondendo na porta do MotionCore?
 *
 * Os títulos do preview são desenhados por um processo Python
 * (motioncore.preview_server) numa porta local, 3011 por padrão. O editor só
 * subia esse processo quando a conexão era RECUSADA. Se outro programa já
 * estava na porta (o Cove usa a 3011), o pedido chegava nele, voltava 404 e os
 * títulos sumiam do preview sem erro nenhum na tela.
 *
 * Agora a porta é conferida antes de usar: o MotionCore responde GET /saude
 * com {ok: true, estilos: [...]}; qualquer outra resposta é de outro programa,
 * e o editor sobe o seu MotionCore numa porta livre, avisando no console.
 */
"use strict";
const http = require("http");
const net = require("net");

/** "motioncore", "livre" (ninguém ouvindo) ou "outro" (programa que não é o MotionCore). */
function sondar(porta, { host = "127.0.0.1", espera = 1500 } = {}) {
  return new Promise((resolve) => {
    const r = http.get({ host, port: porta, path: "/saude", timeout: espera }, (resp) => {
      const partes = [];
      resp.on("data", (c) => partes.push(c));
      resp.on("error", () => resolve("outro"));
      resp.on("end", () => {
        try {
          const j = JSON.parse(Buffer.concat(partes).toString("utf8"));
          resolve(resp.statusCode === 200 && j && j.ok === true && Array.isArray(j.estilos)
            ? "motioncore" : "outro");
        } catch {
          resolve("outro");
        }
      });
    });
    // aceitou a conexão e não respondeu: tem alguém lá, e não é o MotionCore
    r.on("timeout", () => r.destroy(new Error("sem resposta")));
    r.on("error", (e) => resolve(e && e.code === "ECONNREFUSED" ? "livre" : "outro"));
  });
}

/** Uma porta que o sistema garante livre agora. */
function portaLivre(host = "127.0.0.1") {
  return new Promise((ok, no) => {
    const s = net.createServer();
    s.unref();
    s.on("error", no);
    s.listen(0, host, () => {
      const { port } = s.address();
      s.close(() => ok(port));
    });
  });
}

/**
 * Guarda a porta do MotionCore e garante que é ele quem está nela.
 *
 * `subir(porta)` sobe o processo e resolve quando ele está ouvindo.
 * `garantir()` confere uma vez e depois só devolve a porta; `esquecer()` faz a
 * próxima chamada conferir de novo (a conexão caiu, ou veio um 404 que o
 * MotionCore não dá para as rotas que o editor pede).
 */
function criarPorta({ pedida, subir, avisar = console.warn, sondarFn = sondar, livreFn = portaLivre }) {
  let porta = pedida;
  let conferida = false;
  let conferindo = null;

  async function conferir() {
    const quem = await sondarFn(porta);
    if (quem === "motioncore") return;
    if (quem === "outro") {
      const ocupada = porta;
      porta = await livreFn();
      avisar(`[MotionCore] A porta ${ocupada} está ocupada por outro programa, que não é o MotionCore. ` +
             `O preview dos títulos vai usar a porta ${porta}. Para fixar uma porta, defina MOTIONCORE_PORT.`);
    }
    await subir(porta);
  }

  return {
    get porta() { return porta; },
    get pedida() { return pedida; },
    garantir() {
      if (conferida) return Promise.resolve(porta);
      if (!conferindo) {
        conferindo = conferir()
          .then(() => { conferida = true; return porta; })
          .finally(() => { conferindo = null; });
      }
      return conferindo;
    },
    esquecer() { conferida = false; },
  };
}

module.exports = { sondar, portaLivre, criarPorta };
