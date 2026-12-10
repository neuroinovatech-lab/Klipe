/* Ordem das camadas de b-roll entre salvar e reabrir.
 *
 * O edit_config guarda os b-rolls numa lista só. Ao reabrir, o editor
 * redistribuía essa lista pelas trilhas por horário de início, e a trilha de
 * cada clipe é o que decide quem fica por cima: o player desenha por Z e,
 * dentro do mesmo Z, na ordem das trilhas. Um recorte de pessoa que estava
 * acima do cenário voltava abaixo dele e sumia da tela, sem erro nenhum.
 *
 * Agora o save grava a disposição (trilha, nome, Z e os clipes de cada uma)
 * e a carga remonta igual. Projeto salvo antes disto ainda é redistribuído,
 * mas separado pelo Z gravado em cada clipe, para que nenhum clipe troque de
 * camada com outro de Z diferente.
 */
(function (raiz) {
  'use strict';

  /** Disposição das trilhas de b-roll, na ordem em que estão no estado. */
  function disposicao(tracks) {
    return (tracks || []).filter(t => t && t.type === 'broll').map(t => {
      const d = { id: t.id, name: t.name, clips: (t.clips || []).map(c => c.id) };
      if (typeof t.zOrder === 'number' && t.zOrder !== 0) d.zOrder = t.zOrder;
      return d;
    });
  }

  /**
   * Remonta as trilhas de b-roll.
   *
   * `distribuir(clipes)` é o empacotador por horário que o editor já tinha;
   * devolve trilhas `track-broll-N`. Serve para projeto sem disposição e para
   * clipe que entrou na lista por fora do editor (script, outra ferramenta).
   *
   * Trilha devolvida com `zOrder` numérico já tem o Z certo e não deve
   * receber o do mapa `trackZOrders`, que é por id de trilha e não sabe que
   * a redistribuição mudou o que há dentro de cada id.
   */
  function remontar(clipes, disp, distribuir) {
    clipes = clipes || [];
    const tracks = [];
    const ocupados = new Set();
    // id repetido não pode engolir clipe: cada referência tira um da fila
    const filas = new Map();
    for (const c of clipes) {
      if (!filas.has(c.id)) filas.set(c.id, []);
      filas.get(c.id).push(c);
    }
    const tirar = id => { const f = filas.get(id); return f && f.length ? f.shift() : null; };

    for (const d of (Array.isArray(disp) ? disp : [])) {
      if (!d || !d.id || ocupados.has(d.id)) continue;
      const ids = Array.isArray(d.clips) ? d.clips : [];
      const clips = ids.map(tirar).filter(Boolean);
      // A lista foi reescrita por fora e nenhum clipe desta trilha existe
      // mais: não volta uma trilha vazia que ninguém criou.
      if (ids.length && !clips.length) continue;
      ocupados.add(d.id);
      tracks.push({
        id: d.id, type: 'broll', name: d.name || 'B-Rolls',
        locked: false, muted: false, visible: true, clips,
        parentType: 'broll', zOrder: typeof d.zOrder === 'number' ? d.zOrder : 0,
      });
    }

    const resto = [...filas.values()].flat();
    if (resto.length || !tracks.length) {
      let n = 1;
      const novoId = () => { while (ocupados.has('track-broll-' + n)) n++; return 'track-broll-' + n; };
      const juntar = (lanes, z) => {
        for (const t of lanes) {
          if (ocupados.has(t.id)) t.id = novoId();
          ocupados.add(t.id);
          if (z !== undefined) t.zOrder = z;
          tracks.push(t);
        }
      };
      const comZ = resto.some(c => typeof c.z === 'number');
      if (!comZ) {
        // Projeto anterior ao Z por clipe: o mapa por trilha decide, como antes.
        juntar(distribuir(resto), tracks.length ? 0 : undefined);
      } else {
        // Clipe sem `z` gravado é Z 0 (o save só grava Z diferente de zero).
        const zs = [...new Set(resto.map(c => typeof c.z === 'number' ? c.z : 0))].sort((a, b) => a - b);
        const antes = tracks.length;
        for (const z of zs) juntar(distribuir(resto.filter(c => (typeof c.z === 'number' ? c.z : 0) === z)), z);
        // cada grupo numerou as suas trilhas do 1; numera as novas em sequência
        const novas = tracks.slice(antes);
        if (novas.length > 1) {
          novas.forEach((t, i) => { t.name = String(t.name || 'B-Rolls').replace(/ \d+$/, '') + ' ' + (i + 1); });
        }
      }
    }
    tracks.forEach((t, i) => { t.laneIndex = i; });
    return tracks;
  }

  const api = { disposicao, remontar };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else raiz.KlipeBrollTracks = api;
})(typeof window !== 'undefined' ? window : globalThis);
