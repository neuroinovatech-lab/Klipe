/* klipe-efeitos.js — os efeitos de video (zoom digital, tela verde, adesivo...)
 * como itens editaveis da timeline.
 *
 * Um efeito e um titulo com style "efeito" e opcoes = {tipo, textos}. Quem
 * desenha e o MotionCore (motioncore/efeitos/), o mesmo no preview e no render;
 * aqui fica so o painel de propriedades e o "adicionar" da biblioteca.
 * Os ids e padroes dos campos repetem motioncore/efeitos/__init__.py.
 */
(function () {
  'use strict';

  const L = (id, rotulo, padrao, dica) => ({ id, rotulo, padrao, tipo: 'linhas', dica });
  const T = (id, rotulo, padrao, dica) => ({ id, rotulo, padrao, tipo: 'texto', dica });
  const M = (id, rotulo, padrao, dica) => ({ id, rotulo, padrao, tipo: 'midia', dica });
  const N = (id, rotulo, padrao, dica) => ({ id, rotulo, padrao, tipo: 'numero', dica });
  // de que segundos do video saem as fotos dos cartoes/miniaturas
  const F = () => T('fotos', 'Fotos (segundos do vídeo)', '', 'ex.: 19 22 26 — vazio = escolhe sozinho');

  const MANCHETE = [
    L('recorte1', 'Recorte atrás (esquerda)', 'CABEÇALHO\nTexto do\n*recorte*', '1ª linha = cabeçalho · *palavra* = marca-texto'),
    L('reel', 'Card de vídeo atrás (direita)', 'Título do vídeo\nsubtítulo', 'título / subtítulo'),
    L('recorte2', 'Recorte atrás (direita)', 'CABEÇALHO\nsegundo\nrecorte', '1ª linha = cabeçalho'),
    L('comentario', 'Comentário', 'usuario\ncomentário aqui', 'nome / mensagem'),
    L('manchete', 'Manchete da frente', 'CABEÇALHO / HOJE\nSua\n*manchete*', '1ª linha = cabeçalho · *palavra* = marca-texto'),
    F(),
  ];

  const TIPOS = [
    { id: 'manchetes', num: '01', nome: 'parede de manchetes', opaco: true, desc: 'recortes de jornal e cards entram atrás e na frente da pessoa', campos: MANCHETE },
    { id: 'atravessa', num: '02', nome: 'zoom que atravessa', opaco: true, desc: 'mergulha na palavra marcada da manchete e sai do outro lado (sem manchete: mergulha no rosto)', campos: MANCHETE },
    { id: 'vertigem', num: '03', nome: 'vertigem', opaco: true, desc: 'o fundo avança e a pessoa fica do mesmo tamanho (dolly zoom) — pede câmera parada', campos: [] },
    { id: 'tela_verde', num: '04', nome: 'tela verde', opaco: true, desc: 'pisca o verde e troca o fundo atrás da pessoa', campos: [
      M('fundo', 'Vídeo de fundo', '', 'caminho dentro de public/, ex.: projects/<projeto>/broll/x.mp4'),
      N('fundo_inicio', 'Fundo começa no segundo', '0'),
      N('verde', 'Piscar verde antes (s)', '0', '0 = troca o fundo direto; 0.1 = pisca o verde da tela antes') ] },
    { id: 'celular', num: '05', nome: 'mockup de celular', opaco: false, desc: 'celular ao vivo com comentários subindo', campos: [
      T('selo', 'Selo', 'AO VIVO'), T('publico', 'Público', '1,2 mil'),
      L('comentarios', 'Comentários', 'ana: comentário 1\nbeto: comentário 2\ncarla: comentário 3\ndavi: comentário 4', 'nome: mensagem — um por linha'),
      M('tela', 'Vídeo na tela', '', 'vazio = o próprio vídeo do projeto'),
      N('tela_inicio', 'Tela começa no segundo', '0') ] },
    { id: 'zoom_digital', num: '06', nome: 'zoom digital', opaco: true, desc: 'zoom de câmera na mão que segue a cabeça, com REC e régua', campos: [T('rotulo', 'Rótulo', 'REC')] },
    { id: 'recorte_papel', num: '07', nome: 'recorte de papel', opaco: true, desc: 'pessoa recortada sobre colagem, letras de revista', campos: [L('texto', 'Letras recortadas', 'SUA\nPALAVRA', 'uma linha por fileira')] },
    { id: 'interface', num: '08', nome: 'mundo de interface', opaco: false, desc: 'cartões de interface flutuando em 3D', campos: [
      T('chat', 'Balão de chat', 'balão de chat'), T('progresso', 'Barra de progresso', 'título · subtítulo'),
      L('painel', 'Painel', 'TÍTULO\nsubtítulo\n100 contando', 'título / subtítulo / número que conta'),
      T('faixa', 'Faixa de baixo', 'FAIXA DE BAIXO'), F() ] },
    { id: 'orbita', num: '09', nome: 'órbita', opaco: true, desc: 'cartões girando em volta da pessoa (passam atrás e na frente)', campos: [
      L('cartoes', 'Cartões', 'cartão 1\ncartão 2\ncartão 3\ncartão 4', 'um por linha, até 6'), F() ] },
    { id: 'quebra_moldura', num: '10', nome: 'quebra de moldura', opaco: true, desc: 'o vídeo vira um post e a cabeça sai por cima da moldura', campos: [
      T('usuario', 'Usuário', 'seu.perfil'), T('legenda', 'Legenda do post', 'Legenda do post.') ] },
    { id: 'rabisco', num: '11', nome: 'rabisco tremido', opaco: false, desc: 'contorno desenhado à mão em volta da pessoa, com rabiscos', campos: [] },
    { id: 'adesivo', num: '12', nome: 'texto adesivo', opaco: true, desc: 'adesivo cai, bate (a imagem treme) e gruda', campos: [
      T('texto', 'Texto', 'Seu texto'), T('selo', 'Selo', 'SELO') ] },
    { id: 'antes_depois', num: '13', nome: 'antes e depois', opaco: true, desc: 'imagem lavada vira colorida numa cortina de luz', campos: [
      T('antes', 'Antes', 'antes'), T('depois', 'Depois', 'depois') ] },
    { id: 'recuo', num: '14', nome: 'recuo que revela', opaco: true, desc: 'a imagem recua e revela um editor em volta; volta no fim', campos: [
      T('titulo', 'Título de cima', 'Klipe  ·  projeto'),
      L('checklist', 'Checklist', 'passo 1\npasso 2\npasso 3', 'a 1ª já vem marcada, a 2ª marca durante'),
      T('lista_titulo', 'Título da lista', 'lista'),
      L('lista', 'Lista', 'item 1\nitem 2\nitem 3\n*item em destaque*', '*item* = destacado'), F() ] },
    { id: 'profundidade', num: '15', nome: 'profundidade', opaco: true, desc: 'palavra gigante atrás da pessoa e texto na frente no fim', campos: [
      T('atras', 'Palavra atrás da pessoa', 'palavra'), T('frente', 'Texto na frente', 'texto na frente') ] },
    { id: 'balao', num: '16', nome: 'balão de comentário', opaco: false, desc: 'comentários estourando com curtida', campos: [
      L('comentario1', 'Comentário 1', 'usuario\n2 min\nComentário aqui.', 'nome / quando / mensagem'),
      L('comentario2', 'Comentário 2', 'outro.usuario\nagora\nSegundo comentário.', 'nome / quando / mensagem (vazio = só um)') ] },
  ];
  const POR_ID = Object.fromEntries(TIPOS.map(t => [t.id, t]));

  // O editor declara `const NLE` no escopo global do script: ele NAO vira
  // propriedade de window. Testar window.NLE dava sempre falso e o painel
  // mudava o item sem avisar o player (a previa ficava com o texto velho).
  const nle = () => (typeof NLE !== 'undefined' ? NLE : null);

  const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const rotuloDe = t => `${t.num} ${t.nome}`;

  function textosPadrao(tipo, antigos) {
    const t = POR_ID[tipo];
    const out = {};
    for (const c of (t ? t.campos : [])) out[c.id] = (antigos && antigos[c.id] != null) ? antigos[c.id] : c.padrao;
    return out;
  }

  function novo(tipo, inicio, id) {
    const t = POR_ID[tipo] || TIPOS[5];
    return {
      id, startSec: inicio, endSec: Math.round((inicio + 2) * 100) / 100,
      text: rotuloDe(t), style: 'efeito',
      opcoes: { tipo: t.id, textos: textosPadrao(t.id) },
    };
  }

  function painel(clip) {
    const op = clip.opcoes || {};
    const t = POR_ID[op.tipo];
    const tx = op.textos || {};
    let h = `<div class="props-section">
      <div class="props-section-title">EFEITO</div>
      <div class="prop-field"><label>Efeito</label>
        <select data-efeito-tipo style="width:100%">
          ${TIPOS.map(x => `<option value="${x.id}" ${t && t.id === x.id ? 'selected' : ''}>${x.num} · ${esc(x.nome)}</option>`).join('')}
        </select>
      </div>`;
    if (t) {
      h += `<div style="font-size:10px;color:#888;margin:-2px 0 8px;line-height:1.4">${esc(t.desc)}.
        ${t.opaco ? 'Desenha o quadro inteiro a partir do vídeo do trecho — mover o item muda o que ele mostra.'
                  : 'Vai por cima do vídeo; zoom e cor do Klipe continuam valendo por baixo.'}</div>`;
      if (!t.campos.length) h += `<div style="font-size:11px;color:#aaa;margin-bottom:6px">Este efeito não tem texto.</div>`;
      for (const c of t.campos) {
        const v = tx[c.id] != null ? tx[c.id] : c.padrao;
        const dica = c.dica ? `<div style="font-size:9px;color:#777;margin-top:2px">${esc(c.dica)}</div>` : '';
        if (c.tipo === 'linhas') {
          const n = Math.min(6, Math.max(2, String(v).split('\n').length));
          h += `<div class="prop-field"><label>${esc(c.rotulo)}</label><textarea data-efeito-campo="${c.id}" rows="${n}" style="width:100%;resize:vertical">${esc(v)}</textarea>${dica}</div>`;
        } else {
          const tp = c.tipo === 'numero' ? 'number' : 'text';
          const st = c.tipo === 'numero' ? ' step="0.1"' : '';
          h += `<div class="prop-field"><label>${esc(c.rotulo)}</label><input type="${tp}"${st} data-efeito-campo="${c.id}" value="${esc(v)}" style="width:100%">${dica}</div>`;
        }
      }
      if (!t.opaco) {
        const cfg = (nle() && nle().config) || {};
        const w = Math.round((cfg.width || 1080) / 2);
        const hh = Math.round((cfg.height || 1920) / 2);
        h += `<div class="props-section-title" style="margin-top:8px">POSIÇÃO</div>
          <div class="prop-field"><label>X</label><div style="display:flex;gap:4px;align-items:center"><input type="range" min="${-w}" max="${w}" value="${clip.posX || 0}" data-prop="posX" style="flex:1"><input type="number" value="${clip.posX || 0}" data-prop="posX" style="width:55px"></div></div>
          <div class="prop-field"><label>Y</label><div style="display:flex;gap:4px;align-items:center"><input type="range" min="${-hh}" max="${hh}" value="${clip.posY || 0}" data-prop="posY" style="flex:1"><input type="number" value="${clip.posY || 0}" data-prop="posY" style="width:55px"></div></div>
          <div class="prop-row">
            <div class="prop-field"><label>Escala</label><input type="number" step="0.1" min="0.1" max="5" value="${clip.scale || 1}" data-prop="scale"></div>
            <div class="prop-field"><label>Opacidade</label><input type="number" step="0.05" min="0" max="1" value="${clip.opacity !== undefined ? clip.opacity : 1}" data-prop="opacity"></div>
          </div>`;
      }
      h += `<div style="font-size:9px;color:#777;margin-top:6px">A prévia do efeito é desenhada pelo motor: depois de mudar, leva alguns segundos pra aparecer.</div>`;
    }
    return h + `</div>`;
  }

  function aplicar(clip, mudar) {
    const n = nle();
    if (n && n.sm && n.sm.pushUndo) n.sm.pushUndo();
    const op = clip.opcoes || {};
    clip.opcoes = mudar({ ...op, textos: { ...(op.textos || {}) } });
    if (n) {
      n.renderer && n.renderer.renderAll();
      n.syncPlayerFromState && n.syncPlayerFromState();
    }
  }

  function ligar(el, clip) {
    const sel = el.querySelector('[data-efeito-tipo]');
    if (sel) sel.addEventListener('change', () => {
      const t = POR_ID[sel.value];
      if (!t) return;
      aplicar(clip, op => ({ ...op, tipo: t.id, textos: textosPadrao(t.id, op.textos) }));
      clip.text = rotuloDe(t);
      const n = nle();
      if (n && n.renderer) n.renderer.renderAll();
      if (n && n.renderProperties) n.renderProperties();
    });
    el.querySelectorAll('[data-efeito-campo]').forEach(inp => {
      inp.addEventListener('change', () => {
        const k = inp.dataset.efeitoCampo;
        aplicar(clip, op => { op.textos[k] = inp.value; return op; });
      });
    });
  }

  // itens da aba "Texto" da biblioteca
  function itensDaBiblioteca() {
    return TIPOS.map(t => ({
      name: `✦ ${t.num} ${t.nome}`, src: t.id, style: 'efeito', preview: 'EFEITO',
      desc: t.desc, uso: 'efeito de vídeo', portado: true, type: 'efeito-novo',
    }));
  }

  window.KlipeEfeitos = { TIPOS, novo, painel, ligar, itensDaBiblioteca, textosPadrao };
})();
