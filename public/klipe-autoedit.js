// AutoEdit: um clique, as etapas marcadas rodam em ordem.
//
// Duas metades. O que mexe em arquivo (transcrever, cortar pausas e
// tentativas refeitas) roda no servidor (autoedit-api.js -> tools/autoedit.py)
// e termina recarregando a pagina, porque o video foi regravado. O que e
// criativo (legenda, zoom, som) acontece aqui, em memoria, numa entrada so do
// Ctrl+Z — nada disso salva o projeto: quem salva e o Save, como sempre.
//
// O pedido sobrevive ao recarregamento pelo sessionStorage da aba.
(function(){
  'use strict';

  const r3=n=>Math.round(n*1000)/1000;
  const norm=s=>String(s||'').normalize('NFD').replace(/[̀-ͯ]/g,'').toLowerCase();

  // ── Contas puras (testadas em tests/autoedit.test.cjs) ─────────────────

  // Tempo do original -> tempo do video cortado (null = caiu num corte).
  // Mesma conta do "Restaurar do Audio".
  function mapa(keeps){
    return t=>{
      if(!keeps||!keeps.length)return t;
      let acc=0;
      for(const [a,b] of keeps){
        if(t<a-0.001)return null;
        if(t<=b+0.001)return r3(acc+(t-a));
        acc+=b-a;
      }
      return null;
    };
  }

  // Onde ficaram as emendas, no tempo do video cortado.
  function emendas(keeps){
    const out=[];let acc=0;
    (keeps||[]).forEach(([a,b],i)=>{if(i>0)out.push(r3(acc));acc+=b-a;});
    return out;
  }

  // Palavra curta no fim de uma legenda partida ("dentro do") vai para a
  // seguinte: legenda terminando em artigo le como frase cortada.
  const LIGA=new Set(['a','o','as','os','um','uma','de','do','da','dos','das','e','que','em','no','na','nos','nas','com','pra','para','por','se','ao','eu','me','te']);

  // Legendas de reel: no maximo `maxPalavras` e `maxSeg` segundos, quebrando
  // em ponto, em virgula (com 3+ palavras) e em pausa. Cada uma leva as
  // palavras com tempo, que e o que faz o destaque palavra a palavra.
  function legendas(transcricao,keeps,{maxPalavras=6,maxSeg=2.8}={}){
    const segs=Array.isArray(transcricao)?transcricao:(transcricao&&transcricao.segments)||[];
    const o2n=mapa(keeps);
    const temPalavras=segs.some(s=>s.words&&s.words.length);
    const caps=[];
    if(!temPalavras){
      for(const s of segs){
        const a=o2n(s.start),b=o2n(s.end);
        if(a===null||b===null||b<=a)continue;
        caps.push({startSec:a,endSec:b,text:String(s.text||'').trim()});
      }
    }else{
      const ws=[];
      for(const s of segs)for(const w of (s.words||[])){
        const a=o2n(w.start),b=o2n(w.end),text=String(w.text??w.word??'').trim();
        if(a===null||b===null||b<a||!text)continue;
        ws.push({start:a,end:b,text});
      }
      let cur=[];
      const fecha=()=>{
        if(!cur.length)return;
        caps.push({startSec:cur[0].start,endSec:cur[cur.length-1].end,
          text:cur.map(w=>w.text).join(' '),words:cur.map(w=>({...w}))});
        cur=[];
      };
      for(const w of ws){
        if(cur.length){
          const ult=cur[cur.length-1];
          const fimDeFrase=/[.!?…]$/.test(ult.text);
          const virgula=cur.length>=3&&/[,;:]$/.test(ult.text);
          const pausa=w.start-ult.end>0.6;
          const cheia=cur.length>=maxPalavras||w.end-cur[0].start>maxSeg;
          if(fimDeFrase||virgula||pausa){fecha();}
          else if(cheia){
            const passa=[];
            while(cur.length>2&&LIGA.has(norm(cur[cur.length-1].text).replace(/[^a-z]/g,'')))passa.unshift(cur.pop());
            fecha();cur=passa;
          }
        }
        cur.push(w);
      }
      fecha();
    }
    // vao curto entre duas legendas some: a anterior fica ate a proxima entrar
    for(let i=0;i<caps.length-1;i++){
      const vao=caps[i+1].startSec-caps[i].endSec;
      if(vao>0&&vao<0.35)caps[i].endSec=caps[i+1].startSec;
    }
    return caps.filter(c=>c.endSec>c.startSec&&c.text)
      .map((c,i)=>({id:'cap-'+String(i+1).padStart(3,'0'),...c,startSec:r3(c.startSec),endSec:r3(c.endSec)}));
  }

  // Destaques sem modelo: a abertura (gancho), numero, pergunta/exclamacao e
  // palavras que carregam tese. Um a cada `espaco` segundos no maximo.
  const TERMOS=/\b(importante|atencao|cuidado|segredo|erro|verdade|nunca|sempre|ninguem|existe|melhor|pior|principal|dica|resultado|primeiro|preco|gratis|dinheiro|problema|solucao|facil|rapido|simples|errado|certo)\b/;
  const limiteDestaques=dur=>Math.max(1,Math.ceil(dur/8));
  // Da lista em ordem de preferencia para as janelas de zoom: no maximo
  // `limite`, um a cada `espaco` segundos, cada um com ate `maxDur`.
  // `forca`: 0 = o mais forte. A lista sai em ordem de tempo, e quem precisa
  // do mais forte (a pancada grave da referencia) olha a forca.
  function escolher(lista,limite,{espaco=5,maxDur=2.5}={}){
    const escolhidos=[];
    for(const {c,motivo} of lista){
      if(escolhidos.length>=limite)break;
      if(c.endSec-c.startSec<0.4)continue;
      if(escolhidos.some(e=>Math.abs(e.a-c.startSec)<espaco))continue;
      escolhidos.push({a:c.startSec,b:r3(Math.min(c.endSec,c.startSec+maxDur)),texto:c.text,forca:escolhidos.length,...(motivo?{motivo}:{})});
    }
    return escolhidos.sort((p,q)=>p.a-q.a);
  }
  // `limite` em opcoes: quantos a referencia pede (senao, um a cada 8 s).
  const limiteDe=(dur,opcoes)=>Number.isFinite(opcoes.limite)?Math.min(opcoes.limite,limiteDestaques(dur)):limiteDestaques(dur);
  function destaques(caps,dur,opcoes={}){
    const notas=caps.map((c,i)=>{
      const t=norm(c.text);let n=0;
      if(i===0)n+=2;
      if(TERMOS.test(t))n+=2;
      if(/\d/.test(t))n+=2;
      if(/[!?]$/.test(c.text.trim()))n+=1;
      return {c,n};
    }).filter(x=>x.n>=2);
    return escolher(notas.sort((a,b)=>b.n-a.n||a.c.startSec-b.c.startSec),limiteDe(dur,opcoes),opcoes);
  }
  // Os que o Claude escolheu (ids das legendas, do mais forte ao menos forte),
  // nas mesmas janelas e com o mesmo espaco das regras.
  function destaquesEscolhidos(caps,dur,escolhas,opcoes={}){
    const por=new Map(caps.map(c=>[c.id,c]));
    const lista=(escolhas||[]).map(e=>({c:por.get(e.id),motivo:e.motivo})).filter(x=>x.c);
    return escolher(lista,limiteDe(dur,opcoes),opcoes);
  }

  // ── Copiar o estilo de um video ────────────────────────────────────────
  // A ficha vem do servidor: `medidas` (cortes, aproximacoes, flashes, som,
  // medidos no video) e `leitura` (a legenda, lida pelo Claude; pode faltar).
  // Daqui sai so o que o AutoEdit sabe aplicar; o resto vira nota, para a
  // pessoa saber o que ficou de fora em vez de achar que foi copiado.
  //
  // Onde fica o pe da legenda com captionY = 0, em fracao da altura: as
  // legendas comuns assentam o bloco em bottom:20%; a Duas Vozes tem a linha
  // de cima em 65,3% e a de baixo uns 84 px (em 1920) abaixo.
  const PE_FLEX=0.80,PE_DUAS_VOZES=0.697;
  const IMPACTO={src:'sfx/transition_impacts/woven-impacto-grave.wav',dur:2.461};
  const dec1=n=>Number(n).toFixed(1).replace('.',',');
  function planoDoEstilo(ficha,{dur=0,altura=1920}={}){
    const m=(ficha&&ficha.medidas)||{},l=(ficha&&ficha.leitura)||null;
    const prop=m.duracao>0&&dur>0?dur/m.duracao:1;
    const p={copiado:[],fora:[],etapas:{}};
    // legenda
    if(l&&l.legenda&&l.legenda.tem===false){
      p.etapas.legendas=false;
      p.copiado.push('Legenda: a referência não tem; o AutoEdit não põe.');
    }else if(l&&l.legenda){
      const L=l.legenda,leg={};
      if(L.estilo)leg.captionStyle=L.estilo;
      if(L.cor)leg.captionColor=L.cor;
      if(L.cor_destaque)leg.captionHighlightColor=L.cor_destaque;
      if(typeof L.segue_a_fala==='boolean')leg.captionKaraoke=L.segue_a_fala;
      if(Number.isFinite(L.pe)){
        const base=(L.estilo||'')==='duas-vozes'?PE_DUAS_VOZES:PE_FLEX;
        leg.captionY=Math.round(Math.max(-0.45,Math.min(0.45,base-L.pe))*altura);
      }
      p.legenda=leg;
      if(L.palavras)p.palavras=L.palavras;
      p.etapas.legendas=true;
      p.copiado.push('Legenda'+(L.estilo?' no estilo '+L.estilo:'')+(L.cor?', cor '+L.cor:'')+(L.cor_destaque?' com destaque '+L.cor_destaque:'')+
        (L.palavras?', até '+L.palavras+' palavra(s) por vez':'')+(Number.isFinite(L.pe)?', pé a '+Math.round(L.pe*100)+'% da altura':'')+'.');
      if(L.por_que)p.copiado.push('  '+L.por_que);
    }else{
      p.fora.push('Legenda: '+((ficha&&ficha.semLeitura)||'sem a leitura do Claude.').replace(/\.+$/,'')+' — fica o estilo que o projeto já usa.');
    }
    // ritmo: o mesmo plano aberto e fechado se alternando
    const r=m.ritmo||{};
    if(r.aproximacoes>0&&r.escala_aprox){
      const ritmo=Math.max(2.5,Math.min(15,r.plano_mediano||6));
      p.zoom={ritmo,escala:Math.max(1.06,Math.min(1.6,r.escala_aprox)),originY:Number.isFinite(r.origemY)?r.origemY:40};
      p.etapas.zoomCortes=true;
      p.copiado.push('Aberto e fechado se alternando a cada '+dec1(ritmo)+' s, fechado em '+dec1(p.zoom.escala)+'x.');
    }else if(r.viradas>0){
      p.copiado.push('A referência não aproxima o mesmo plano: o zoom só disfarça as emendas.');
    }
    // destaques
    if(l&&l.destaques){
      const q=l.destaques.quantos||0;
      if(q>0){
        p.destaques={limite:Math.max(1,Math.round(q*prop)),zoom:l.destaques.como==='zoom'};
        p.etapas.destaques=true;
        p.copiado.push(q+' destaque(s) em '+dec1(m.duracao||0)+' s ('+l.destaques.como+'): aqui, até '+p.destaques.limite+'.');
      }else{
        p.etapas.destaques=false;
        p.copiado.push('A referência não tem destaques.');
      }
    }
    // som
    const s=m.som||{};
    if(s.tem){
      const n=(s.pancadas||[]).length;
      if(n){
        p.sfx={tipo:'impacto',quantos:Math.max(1,Math.round(n*prop))};
        p.etapas.sfx=true;
        p.copiado.push(n+' pancada(s) grave(s) nos destaques mais fortes: aqui, '+p.sfx.quantos+'.');
      }
      if(s.musica)p.fora.push('Música baixa por baixo da fala: o AutoEdit não põe música (Áudio → Música).');
    }
    const fl=(m.flashes||[]).length;
    if(fl)p.fora.push(fl+' flash(es) de luz nas viradas: o Klipe ainda não faz.');
    if((m.pb||[]).length)p.fora.push('Trecho em preto e branco ('+m.pb.map(x=>dec1(x.ini)+'–'+dec1(x.fim)+' s').join(', ')+'): os filtros do Klipe valem para o vídeo todo.');
    if(r.trocas>0)p.fora.push(r.trocas+' troca(s) de imagem (b-roll ou fundo trocado): o AutoEdit não busca b-roll.');
    for(const n of ((l&&l.imagem&&l.imagem.notas)||[]))p.fora.push('  '+n);
    return p;
  }

  // Onde o plano troca entre aberto e fechado, no ritmo da referencia. Para
  // cada multiplo do ritmo: uma emenda perto (a troca de plano esconde o pulo
  // dela), senao o inicio de frase mais perto (trocar no meio da frase chama
  // atencao), senao o proprio multiplo.
  function pontosRitmo(caps,dur,ritmo,emendasVideo=[]){
    const inicios=(caps||[]).map(c=>c.startSec).filter(t=>t>0.5&&t<dur-1);
    const perto=(lista,ult,alvo,raio)=>lista.filter(t=>t>ult+ritmo*0.6&&t<ult+ritmo*1.5&&Math.abs(t-alvo)<=raio)
      .sort((a,b)=>Math.abs(a-alvo)-Math.abs(b-alvo))[0];
    const out=[];let ult=0;
    for(let guarda=0;guarda<500;guarda++){
      const alvo=ult+ritmo;
      if(alvo>dur-ritmo*0.4)break;
      let t=perto(emendasVideo,ult,alvo,ritmo*0.35);
      if(t===undefined)t=perto(inicios,ult,alvo,ritmo*0.5);
      if(t===undefined)t=alvo;
      out.push(r3(t));ult=t;
    }
    return out;
  }

  // Zoom no ritmo da referencia: os trechos entre `pontos` alternam aberto
  // (1) e fechado (`escala`). A emenda que cai no meio de um trecho ganha um
  // ajuste pequeno de nivel (o plano continua aberto ou fechado, mas o pulo do
  // corte some); os destaques em `alto` por cima. Particao, como o planoZoom:
  // nunca dois zooms no mesmo instante.
  function planoRitmo(pontos,emendasVideo,dur,dests,{escala=1.28,alto=1.4,originY=40,ajuste=0.08}={}){
    const dentro=t=>t>0.05&&t<dur-0.05;
    const lim=[0,...[...new Set(pontos)].filter(dentro).sort((a,b)=>a-b),dur];
    const usados=new Set(lim.map(t=>r3(t)));
    const restantes=(emendasVideo||[]).filter(t=>dentro(t)&&!usados.has(r3(t)));
    const xs=[...new Set([...lim,...restantes,...dests.flatMap(d=>[d.a,d.b])])].filter(x=>x>=0&&x<=dur).sort((a,b)=>a-b);
    const out=[];
    for(let k=0;k<xs.length-1;k++){
      const a=xs[k],b=xs[k+1];
      if(b-a<1e-3)continue;
      const m=(a+b)/2;
      let i=0;while(i<lim.length-2&&m>=lim[i+1])i++;
      const pulos=restantes.filter(t=>t>lim[i]&&t<m).length;
      let nivel=r3((i%2?escala:1)+(pulos%2?ajuste:0));
      if(dests.some(d=>m>=d.a&&m<d.b))nivel=alto;
      const ult=out[out.length-1];
      if(ult&&ult.nivel===nivel&&Math.abs(ult.b-a)<1e-3)ult.b=b;
      else out.push({a,b,nivel});
    }
    return out.filter(o=>o.nivel>1&&o.b-o.a>=0.2)
      .map(o=>({startSec:r3(o.a),endSec:r3(o.b),direction:'hardIn',intensity:o.nivel,originY}));
  }

  // Zoom sem sobreposicao: com dois zooms no mesmo instante o primeiro da
  // lista vence (preview e render), e o destaque sumiria debaixo do trecho.
  // Entao a linha do tempo vira uma particao: cada pedaco com UM nivel —
  // trechos entre emendas alternando 1 e `base` (disfarca o pulo do corte),
  // e os destaques em `alto` por cima, recortados dentro deles.
  function planoZoom(pontosDeCorte,dur,dests,{base=1.12,alto=1.25,originY=40}={}){
    const cortes=(pontosDeCorte||[]).filter(b=>b>0.05&&b<dur-0.05).sort((a,b)=>a-b);
    const limites=[0,...cortes,dur];
    const trechos=limites.slice(0,-1).map((a,i)=>({a,b:limites[i+1],nivel:i%2?base:1}));
    const xs=[...new Set([...limites,...dests.flatMap(d=>[d.a,d.b])])].filter(x=>x>=0&&x<=dur).sort((a,b)=>a-b);
    const out=[];
    for(let k=0;k<xs.length-1;k++){
      const a=xs[k],b=xs[k+1];
      if(b-a<1e-3)continue;
      const m=(a+b)/2;
      let nivel=(trechos.find(t=>m>=t.a&&m<t.b)||{nivel:1}).nivel;
      if(dests.some(d=>m>=d.a&&m<d.b))nivel=alto;
      const ult=out[out.length-1];
      if(ult&&ult.nivel===nivel&&Math.abs(ult.b-a)<1e-3)ult.b=b;
      else out.push({a,b,nivel});
    }
    return out.filter(o=>o.nivel>1&&o.b-o.a>=0.2)
      .map(o=>({startSec:r3(o.a),endSec:r3(o.b),direction:'hardIn',intensity:o.nivel,originY}));
  }

  const sobrepoe=(p,q)=>p.startSec<q.endSec-1e-3&&q.startSec<p.endSec-1e-3;
  // O que o AutoEdit pos leva "ae-" no id (o Save guarda o id e descarta campo
  // desconhecido). Rodar de novo troca o que ele pos, sem empilhar nem tocar
  // no que a pessoa fez.
  const doAutoEdit=c=>String(c.id||'').startsWith('ae-');

  if(typeof module==='object'&&module.exports){module.exports={mapa,emendas,legendas,destaques,destaquesEscolhidos,limiteDestaques,planoZoom,planoDoEstilo,pontosRitmo,planoRitmo};return;}

  // ── Editor ───────────────────────────────────────────────────────────
  const PROJETO=(location.pathname.match(/^\/p\/([a-zA-Z0-9._-]+)\/?$/)||[])[1]||null;
  const CHAVE='klipe-autoedit:'+(PROJETO||'');
  const WHOOSH={src:'sfx/whooshes/woven-whoosh-rapido.wav',dur:0.395};
  const ETAPAS=[
    ['pausas','Cortar pausas longas','corta o vídeo',true],
    ['repeticoes','Cortar repetições (a frase dita de novo)','corta o vídeo',true],
    ['legendas','Legendas a partir da fala','refaz as legendas',true],
    ['zoomCortes','Zoom alternado nos cortes','disfarça o pulo da emenda',true],
    ['destaques','Zoom nos destaques','abertura, números, palavras fortes',true],
    ['sfx','Som nos destaques','whoosh curto da biblioteca',true],
    ['audio','Tratar a voz','filtro de ruído e volume — só aparece no render',false],
  ];
  const esc=t=>String(t).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
  const dec=(n,c=1)=>Number(n).toFixed(c).replace('.',',');
  const fmt=s=>{s=Math.max(0,s);const m=Math.floor(s/60);return m+':'+dec(s-m*60).padStart(4,'0');};

  async function api(url,opts){
    const r=await fetch(url,opts);let d={};try{d=await r.json();}catch{}
    if(!r.ok||d.error)throw Error(d.error||('Falha '+r.status));
    return d;
  }

  // Quem escolhe os destaques: o Claude (assinatura, pelo CLIProxy) ou as
  // regras. So fica marcavel com a conexao testada; sem ela, regras.
  const LINHA_CLAUDE='<div class="ae-linha ae-filha" id="ae-claude"><input type="checkbox" id="ae-claude-on" disabled aria-describedby="ae-claude-st">'+
    '<span><label for="ae-claude-on">Escolher os destaques com o Claude</label><small id="ae-claude-st">verificando a conexão…</small>'+
    '<button type="button" class="ae-mini" id="ae-claude-bt" hidden></button></span></div>';
  // As legendas novas no estilo Duas Vozes (linha branca que segue a fala e o
  // fim do pedaco em serifa na cor de destaque). Desmarcado, ficam no estilo
  // que o projeto ja usa.
  const LINHA_ESTILO='<div class="ae-linha ae-filha" id="ae-estilo"><input type="checkbox" id="ae-duas-vozes" checked>'+
    '<span><label for="ae-duas-vozes">No estilo Duas Vozes</label><small>linha branca que segue a fala e o fim da frase em serifa; nos destaques, a palavra cresce</small></span></div>';
  // Copiar o estilo de um video ja editado. A ficha (o que foi medido e lido)
  // e deste projeto e so vale quando a caixa esta marcada.
  const BLOCO_REF='<fieldset id="ae-ref"><legend>Estilo <span>(opcional)</span></legend>'+
    '<div class="ae-linha ae-ref-linha"><input type="checkbox" id="ae-ref-on" disabled aria-describedby="ae-ref-st">'+
    '<span><label for="ae-ref-on">Copiar o estilo de um vídeo</label>'+
    '<small id="ae-ref-st">escolha um reel já editado: o Klipe mede os cortes, o zoom e o som, e o Claude lê a legenda</small>'+
    '<button type="button" class="ae-mini" id="ae-ref-bt">Escolher vídeo…</button> '+
    '<button type="button" class="ae-mini" id="ae-ref-ler" hidden>Ler a legenda com o Claude</button> '+
    '<a class="ae-mini" id="ae-ref-ver" target="_blank" rel="noopener" hidden>Ver os quadros lidos</a>'+
    '<input type="file" id="ae-ref-arq" accept="video/*" hidden></span></div>'+
    '<ul id="ae-ref-ficha" hidden></ul></fieldset>';
  const dlg=document.createElement('dialog');dlg.id='ae-dialog';dlg.setAttribute('aria-labelledby','ae-titulo');
  dlg.innerHTML=
    '<form method="dialog" class="ae-cab"><h2 id="ae-titulo">AutoEdit</h2><button class="ae-x" aria-label="Fechar">×</button></form>'+
    '<div id="ae-etapas"><p class="ae-nota">Marque o que entra. Roda em ordem, de cima para baixo.</p>'+BLOCO_REF+
      '<fieldset><legend>No vídeo</legend>'+ETAPAS.slice(0,2).map(linha).join('')+'</fieldset>'+
      '<fieldset><legend>Na timeline <span>(Ctrl+Z desfaz tudo de uma vez)</span></legend>'+ETAPAS.slice(2).map(e=>linha(e)+(e[0]==='legendas'?LINHA_ESTILO:'')+(e[0]==='destaques'?LINHA_CLAUDE:'')).join('')+'</fieldset>'+
      '<p class="ae-nota" id="ae-aviso"></p>'+
      '<footer><button type="button" class="ae-antigo" id="ae-antigo">Só detectar e sugerir</button><button type="button" class="ae-rodar" id="ae-rodar">Rodar</button></footer></div>'+
    '<div id="ae-rodando" hidden><p id="ae-etapa">Começando…</p><progress id="ae-prog" max="1" value="0"></progress>'+
      '<p class="ae-nota">Pode continuar olhando o vídeo; não edite até terminar.</p></div>'+
    '<div id="ae-fim" hidden><ul id="ae-resumo"></ul><p class="ae-nota" id="ae-salvar"></p>'+
      '<footer><button type="button" class="ae-rodar" id="ae-ok">Fechar</button></footer></div>';
  function linha([id,nome,nota,on]){
    return '<label class="ae-linha"><input type="checkbox" data-etapa="'+id+'"'+(on?' checked':'')+'><span>'+esc(nome)+'<small>'+esc(nota)+'</small></span></label>';
  }
  document.body.append(dlg);
  const $=id=>dlg.querySelector('#'+id);
  const mostrar=qual=>{for(const s of ['ae-etapas','ae-rodando','ae-fim'])$(s).hidden=s!==qual;};
  const lerEtapas=()=>{
    const et=Object.fromEntries([...dlg.querySelectorAll('[data-etapa]')].map(i=>[i.dataset.etapa,i.checked]));
    const c=$('ae-claude-on');et.claude=et.destaques&&!c.disabled&&c.checked;
    et.ref=ficha&&$('ae-ref-on').checked?ficha:null;
    et.duasVozes=et.legendas&&!refDecideLegenda()&&$('ae-duas-vozes').checked;
    return et;
  };

  // ── A referencia ────────────────────────────────────────────────────
  let ficha=null,pastaRef='';
  const altura=()=>(NLE.config&&NLE.config.height)||1920;
  function mostrarFicha(){
    const on=$('ae-ref-on'),st=$('ae-ref-st'),ul=$('ae-ref-ficha');
    on.disabled=!ficha;
    $('ae-ref-ver').hidden=!ficha;
    $('ae-ref-ler').hidden=!ficha||!!ficha.leitura;
    $('ae-ref-bt').textContent=ficha?'Trocar vídeo…':'Escolher vídeo…';
    if(!ficha){on.checked=false;ul.hidden=true;marcarEstilo();return;}
    if(ficha.medidas.folhas&&ficha.medidas.folhas[0])$('ae-ref-ver').href='/'+pastaRef+'/'+ficha.medidas.folhas[0];
    const p=planoDoEstilo(ficha,{dur:(NLE.sm.getState().videoDuration)||0,altura:altura()});
    st.textContent='“'+ficha.nome+'”, '+dec1(ficha.medidas.duracao||0)+' s'+(ficha.leitura&&ficha.leitura.resumo?': '+ficha.leitura.resumo:'.');
    ul.innerHTML=p.copiado.map(l=>'<li'+(l.startsWith('  ')?' class="ae-sub"':'')+'>'+esc(l.trim())+'</li>').join('')+
      p.fora.map(l=>'<li class="ae-fora'+(l.startsWith('  ')?' ae-sub':'')+'">'+esc(l.trim())+'</li>').join('');
    ul.hidden=!on.checked;
    marcarEstilo();
  }
  // Marcar a referencia ajusta as etapas ao que ela faz (sem legenda, sem
  // destaque, com pancada...). A pessoa ainda pode mudar qualquer uma.
  function aplicarEtapasDaRef(){
    if(!ficha||!$('ae-ref-on').checked)return;
    const p=planoDoEstilo(ficha,{dur:(NLE.sm.getState().videoDuration)||0,altura:altura()});
    for(const [id,v] of Object.entries(p.etapas)){const i=dlg.querySelector('[data-etapa="'+id+'"]');if(i)i.checked=v;}
    marcarClaude();marcarEstilo();
  }
  async function esperar(id,cada){
    for(;;){
      await new Promise(r=>setTimeout(r,700));
      const j=await api('/api/autoedit/job?id='+encodeURIComponent(id));
      cada(j);
      if(j.status==='done')return j.result;
      if(j.status==='error')throw Error(j.error||'falhou');
    }
  }
  function enviar(arq,cada){
    return new Promise((ok,falha)=>{
      const x=new XMLHttpRequest();
      x.open('POST','/api/autoedit/referencia');
      if(PROJETO)x.setRequestHeader('X-Projeto',PROJETO);
      x.setRequestHeader('X-Nome',encodeURIComponent(arq.name||'referencia.mp4'));
      x.setRequestHeader('Content-Type','application/octet-stream');
      x.upload.onprogress=e=>{if(e.lengthComputable)cada(e.loaded/e.total);};
      x.onload=()=>{let d={};try{d=JSON.parse(x.responseText);}catch{}
        if(x.status>=400||d.error)falha(Error(d.error||('Falha '+x.status)));else ok(d);};
      x.onerror=()=>falha(Error('O envio falhou.'));
      x.send(arq);
    });
  }
  async function trabalharRef(fazer){
    const st=$('ae-ref-st'),bts=['ae-ref-bt','ae-ref-ler','ae-rodar'].map($);
    bts.forEach(b=>b.disabled=true);
    try{
      const {id}=await fazer();
      ficha=await esperar(id,j=>{st.textContent=(j.etapa||'Trabalhando')+'… '+Math.round((j.progresso||0)*100)+'%';});
      $('ae-ref-on').checked=true;
      mostrarFicha();aplicarEtapasDaRef();
    }catch(err){st.textContent='Falhou: '+err.message;}
    finally{bts.forEach(b=>b.disabled=false);}
  }
  async function carregarRef(){
    try{const r=await api('/api/autoedit/referencia');ficha=r.ficha||null;pastaRef=r.pasta||'';}
    catch{ficha=null;}
    mostrarFicha();
  }

  // Estado da conexao. `acao` = ligar | conectar | verificar (botao).
  let claudeOk=false,claudeQuer=null,claudeVez=0;
  function marcarClaude(){
    const c=$('ae-claude-on'),dest=dlg.querySelector('[data-etapa="destaques"]').checked;
    c.disabled=!claudeOk||!dest;
    c.checked=claudeOk&&dest&&claudeQuer!==false;
    $('ae-claude').classList.toggle('ae-off',c.disabled);
  }
  async function verClaude(acao){
    const vez=++claudeVez,st=$('ae-claude-st'),bt=$('ae-claude-bt');
    bt.hidden=true;claudeOk=false;marcarClaude();
    st.textContent=acao==='ligar'?'ligando o conector…':acao==='conectar'?'abrindo o login…':'verificando a conexão…';
    let e;
    try{
      e=acao==='ligar'||acao==='conectar'?await api('/api/claude/'+acao,{method:'POST'}):await api('/api/claude/estado'+(acao?'?forcar=1':''));
    }catch(err){e={erro:err.message,instalado:true,proxy:acao!=='ligar'};}
    if(vez!==claudeVez)return;
    if(acao==='conectar'&&e.ok){st.textContent='Entre com a conta Claude no navegador; depois clique em Verificar.';bt.textContent='Verificar';bt.dataset.acao='verificar';bt.hidden=false;return;}
    claudeOk=!!e.conectado;marcarClaude();
    if(claudeOk){st.textContent='Conectado. Usa a sua assinatura Claude (conta no limite dela, sem custo por chamada).';return;}
    st.textContent=(e.erro||'Sem conexão')+' Os destaques saem pelas regras.';
    const prox=!e.instalado&&!e.proxy?null:!e.proxy?['Ligar o conector','ligar']:/conectada de novo|login/i.test(e.erro||'')?['Conectar a conta','conectar']:['Verificar de novo','verificar'];
    if(prox){bt.textContent=prox[0];bt.dataset.acao=prox[1];bt.hidden=false;}
  }
  const precisaFala=e=>e.legendas||e.destaques||e.sfx;
  // Com a referencia marcada e lida pelo Claude, quem decide o estilo da
  // legenda e ela. Sem a leitura, a legenda fica como a pessoa escolher aqui.
  const refDecideLegenda=()=>!!(ficha&&$('ae-ref-on').checked&&ficha.leitura&&ficha.leitura.legenda);
  function marcarEstilo(){
    const leg=dlg.querySelector('[data-etapa="legendas"]').checked,d=$('ae-duas-vozes');
    const ref=refDecideLegenda();
    d.disabled=!leg||ref;$('ae-estilo').classList.toggle('ae-off',!leg||ref);
    $('ae-estilo').querySelector('small').textContent=ref?'com a referência marcada, a legenda segue o estilo dela':
      'linha branca que segue a fala e o fim da frase em serifa; nos destaques, a palavra cresce';
  }

  async function abrir(){
    mostrar('ae-etapas');
    $('ae-aviso').textContent='';
    $('ae-rodar').disabled=false;
    if(!PROJETO){$('ae-aviso').textContent='Abra o projeto pela lista (Abrir projeto) para usar o AutoEdit.';$('ae-rodar').disabled=true;}
    else try{
      const e=await api('/api/autoedit/estado');
      const partes=[];
      partes.push(e.palavras?'Fala já transcrita ('+e.palavras+' palavras).':'A fala ainda não foi transcrita: a primeira vez leva cerca de metade da duração do vídeo.');
      if(e.cortes)partes.push(e.cortes+' cortes já aplicados continuam.');
      if(e.rodando){partes.push('Já está rodando neste projeto.');$('ae-rodar').disabled=true;}
      $('ae-aviso').textContent=partes.join(' ');
    }catch(err){$('ae-aviso').textContent=err.message;}
    if(!dlg.open)dlg.showModal();
    verClaude();
    if(PROJETO)carregarRef();
  }

  async function rodar(){
    const et=lerEtapas();
    if(!ETAPAS.some(([id])=>et[id])){NLE.showToast('Marque pelo menos uma etapa',true);return;}
    let estado;
    try{estado=await api('/api/autoedit/estado');}catch(err){NLE.showToast(err.message,true);return;}
    const cortar=et.pausas||et.repeticoes;
    const transcrever=precisaFala(et)&&!estado.palavras;
    let resultado=null;
    if(cortar||transcrever){
      if(cortar){
        // Como o "Aplicar cortes": salva antes, porque o corte regrava o
        // video e recarrega a pagina. (Saber se ha alteracao pendente nao e
        // confiavel: so medir a duracao do video ao abrir ja conta como uma.)
        if(!confirm('O vídeo vai ser recortado de verdade: o original fica guardado, e a página Cut mostra e desfaz cada corte.\n\nO projeto é salvo antes. Continuar?'))return;
        if(!(await NLE.save()))return;
      }
      mostrar('ae-rodando');
      try{resultado=await servidor({transcrever:'auto',pausas:!!et.pausas,repeticoes:!!et.repeticoes});}
      catch(err){mostrar('ae-etapas');$('ae-aviso').textContent='Falhou: '+err.message;return;}
      if(resultado.aplicado){
        sessionStorage.setItem(CHAVE,JSON.stringify({etapas:et,resultado}));
        $('ae-etapa').textContent='Vídeo cortado. Recarregando…';
        setTimeout(()=>location.reload(),600);
        return;
      }
    }
    await criativo(et,resultado);
  }

  async function servidor(pedido){
    const {id}=await api('/api/autoedit/preparar',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(pedido)});
    for(;;){
      await new Promise(r=>setTimeout(r,700));
      const j=await api('/api/autoedit/job?id='+encodeURIComponent(id));
      $('ae-prog').value=j.progresso||0;
      $('ae-etapa').textContent=(j.etapa||'Trabalhando')+'…';
      if(j.status==='done')return j.result;
      if(j.status==='error')throw Error(j.error||'falhou');
    }
  }

  async function transcricao(){
    const s=NLE.sm.getState();
    const dir=s.videoSrc&&s.videoSrc.includes('/')?s.videoSrc.slice(0,s.videoSrc.lastIndexOf('/')):'';
    const r=await fetch('/'+dir+'/transcription.json?t='+Date.now());
    if(!r.ok)return null;
    try{return await r.json();}catch{return null;}
  }

  function trilha(s,tipo,nome,ini,fim){
    const livre=t=>!t.locked&&!(t.name||'').startsWith('Narração')&&!t.clips.some(c=>c.startSec<fim-1e-3&&c.endSec>ini+1e-3);
    const achada=s.tracks.find(t=>t.type===tipo&&livre(t));
    if(achada)return achada;
    const nova={id:'track-'+tipo+'-'+crypto.randomUUID(),type:tipo,name:nome,visible:true,muted:false,locked:false,clips:[]};
    s.tracks.push(nova);return nova;
  }

  async function criativo(et,resultado){
    mostrar('ae-rodando');
    $('ae-etapa').textContent='Montando na timeline…';
    const linhas=[];
    if(resultado){
      const cs=resultado.cortes||[];
      if(resultado.transcricao)linhas.push('Fala transcrita: '+resultado.transcricao.palavras+' palavras'+(resultado.transcricao.refeitas?' ('+resultado.transcricao.refeitas+' trecho(s) engolido(s) refeito(s))':'')+'.');
      if(cs.length){
        linhas.push(cs.length+' corte(s), −'+dec(resultado.removido||0)+' s. O vídeo agora tem '+fmt(resultado.aplicado.duracao)+'.');
        for(const c of cs)linhas.push('  '+(c.tipo==='repeticao'?'Repetição':'Pausa')+' '+fmt(c.startSec)+'–'+fmt(c.endSec)+' do original'+(c.tipo==='repeticao'&&c.info?': “'+c.info+'”':''));
      }else if(et.pausas||et.repeticoes)linhas.push('Nenhuma pausa ou repetição para cortar.');
    }
    const s=NLE.sm.getState();
    const dur=s.videoDuration||0,keeps=s.keepRanges||[];
    const precisa=precisaFala(et);
    const fala=precisa?await transcricao():null;
    if(precisa&&!fala)linhas.push('Sem transcrição: legendas e destaques ficaram de fora.');
    let mexeu=false;
    // Estilo copiado de outro video: o plano diz o que muda em cada etapa.
    const ref=et.ref?planoDoEstilo(et.ref,{dur,altura:altura()}):null;
    // o estilo e o liga/desliga da legenda ficam fora das trilhas: o passo leva
    // os dois, senao o Ctrl+Z voltava as legendas e deixava o estilo novo
    // (com referencia, tambem a cor, a altura e o karaoke que ela traz)
    NLE.sm.pushUndo(ref?['captionStyle','showCaptions','captionColor','captionHighlightColor','captionY','captionKaraoke']:['captionStyle','showCaptions']);

    let caps=null,postas=false;
    if(fala){
      // a Duas Vozes reparte a frase sozinha (ate 5 palavras por bloco)
      const porVez=ref&&ref.palavras&&!(ref.legenda&&ref.legenda.captionStyle==='duas-vozes')?
        {maxPalavras:ref.palavras,maxSeg:Math.max(1.2,ref.palavras*0.7)}:undefined;
      caps=legendas(fala,keeps,porVez).filter(c=>c.startSec<dur);
      if(et.legendas){
        const t=s.tracks.find(x=>x.type==='caption');
        if(t){const antes=t.clips.length;t.clips=caps;s.showCaptions=true;mexeu=true;postas=true;
          const comRef=ref&&ref.legenda;
          linhas.push(caps.length+' legendas'+(antes?' (no lugar das '+antes+' que havia)':'')+
            (comRef?', no estilo da referência'+(ref.legenda.captionStyle?' ('+ref.legenda.captionStyle+')':''):et.duasVozes?', no estilo Duas Vozes':'')+'.');
          if(comRef)Object.assign(s,ref.legenda);
          else if(et.duasVozes)s.captionStyle='duas-vozes';}
      }
    }
    const usaDuasVozes=ref&&ref.legenda?s.captionStyle==='duas-vozes':et.duasVozes;
    const opDest=ref&&ref.destaques?{limite:ref.destaques.limite}:{};

    let dests=[],quem='',motivoRegras='';
    if(et.destaques&&caps&&caps.length){
      if(et.claude){
        $('ae-etapa').textContent='O Claude está escolhendo os destaques…';
        try{
          const r=await api('/api/autoedit/destaques',{method:'POST',headers:{'Content-Type':'application/json'},
            body:JSON.stringify({duracao:dur,legendas:caps.map(c=>({id:c.id,startSec:c.startSec,endSec:c.endSec,text:c.text}))})});
          dests=destaquesEscolhidos(caps,dur,r.destaques,opDest);quem='escolhidos pelo Claude';
        }catch(err){motivoRegras=String(err.message).replace(/\.+$/,'');}
        $('ae-etapa').textContent='Montando na timeline…';
      }
      if(!quem){dests=destaques(caps,dur,opDest);quem='pelas regras'+(motivoRegras?' (o Claude não respondeu: '+motivoRegras+')':'');}
    }
    // Duas Vozes: a legenda de cada destaque ganha a palavra de impacto
    // (a ultima palavra forte dela, grande, no lugar da linha de baixo).
    if(usaDuasVozes&&postas&&dests.length){
      let n=0;
      for(const d of dests){const c=caps.find(x=>x.startSec===d.a);if(c){c.enfase=true;n++;}}
      if(n)linhas.push(n+' palavra(s) de impacto nas legendas dos destaques.');
    }
    if(et.zoomCortes||et.destaques){
      for(const t of s.tracks)if(t.type==='zoom')t.clips=t.clips.filter(c=>!doAutoEdit(c));
      const dosOutros=s.tracks.filter(t=>t.type==='zoom').flatMap(t=>t.clips);
      const emd=et.zoomCortes?emendas(keeps):[];
      // na referencia o destaque e texto, nao zoom: o destaque nao aproxima
      const semZoomDest=!!(ref&&ref.destaques&&!ref.destaques.zoom);
      const destZ=semZoomDest?[]:dests;
      // referencia que alterna aberto/fechado: o plano troca no ritmo dela,
      // no nivel de aproximacao dela
      let zopts={},pontos=[];
      if(ref&&ref.zoom&&et.zoomCortes){
        pontos=pontosRitmo(caps||[],dur,ref.zoom.ritmo,emd);
        zopts={escala:ref.zoom.escala,alto:r3(ref.zoom.escala+0.12),originY:ref.zoom.originY};
      }
      const plano=(zopts.escala?planoRitmo(pontos,emd,dur,destZ,zopts):planoZoom(emd,dur,destZ))
        .filter(z=>!dosOutros.some(o=>sobrepoe(o,z)));
      if(plano.length){
        const alvo=s.tracks.find(x=>x.type==='zoom'&&!x.locked)||trilha(s,'zoom','Zoom',0,0);
        for(const z of plano)alvo.clips.push({id:'ae-z'+Math.random().toString(36).slice(2,8),...z});
        alvo.clips.sort((a,b)=>a.startSec-b.startSec);
        mexeu=true;
      }
      const alto=zopts.alto||1.25;
      const nCortes=plano.filter(z=>z.intensity!==alto).length,nDest=plano.filter(z=>z.intensity===alto).length;
      if(et.zoomCortes){
        if(zopts.escala){
          const naEmenda=pontos.filter(t=>emd.some(e=>Math.abs(e-t)<1e-3)).length,soltas=emd.length-naEmenda;
          linhas.push('Aberto e fechado ('+dec1(zopts.escala)+'x) trocando a cada ~'+dec1(ref.zoom.ritmo)+' s, como na referência: '+pontos.length+' troca(s) de plano'+
            (naEmenda?', '+naEmenda+' delas numa emenda':'')+(soltas?'; '+soltas+' emenda(s) no meio de um plano, disfarçada(s) com um ajuste pequeno de zoom':'')+'.');
        }
        else linhas.push(emendas(keeps).length?nCortes+' zoom(s) alternado(s) nas emendas.':'Sem emendas para disfarçar.');
      }
      if(et.destaques){
        linhas.push((semZoomDest?dests.length:nDest)+' destaque(s)'+(quem?', '+quem:'')+(semZoomDest?', sem zoom (na referência o destaque é '+((et.ref.leitura||{}).destaques||{}).como+')':'')+'.');
        for(const d of dests)linhas.push('  '+fmt(d.a)+' “'+d.texto+'”'+(d.motivo?' — '+d.motivo:''));
      }
    }

    if(et.sfx&&dests.length&&ref&&ref.sfx){
      // a referencia usa pancada grave, so nos destaques mais fortes
      for(const t of s.tracks)if(t.type==='sfx')t.clips=t.clips.filter(c=>!doAutoEdit(c));
      const fortes=[...dests].sort((a,b)=>a.forca-b.forca).slice(0,ref.sfx.quantos);
      for(const d of fortes){
        const ini=r3(Math.max(0,d.a-0.05)),fim=r3(Math.min(dur,ini+IMPACTO.dur));
        trilha(s,'sfx','SFX',ini,fim).clips.push({id:'ae-s'+Math.random().toString(36).slice(2,8),startSec:ini,endSec:fim,
          src:IMPACTO.src,volume:0.45,srcStart:0,baseDurationSec:IMPACTO.dur});
      }
      if(fortes.length){mexeu=true;linhas.push(fortes.length+' pancada(s) grave(s) no(s) destaque(s) mais forte(s), como na referência.');}
    }else if(et.sfx&&dests.length){
      for(const t of s.tracks)if(t.type==='sfx')t.clips=t.clips.filter(c=>!doAutoEdit(c));
      let n=0;
      for(const d of dests){
        const ini=r3(Math.max(0,d.a-0.08)),fim=r3(Math.min(dur,ini+WHOOSH.dur));
        trilha(s,'sfx','SFX',ini,fim).clips.push({id:'ae-s'+Math.random().toString(36).slice(2,8),startSec:ini,endSec:fim,
          src:WHOOSH.src,volume:0.35,srcStart:0,baseDurationSec:WHOOSH.dur});
        n++;
      }
      if(n){mexeu=true;linhas.push(n+' som(ns) de destaque.');}
    }

    if(et.audio){
      const vcs=s.tracks.filter(t=>t.type==='video').flatMap(t=>t.clips);
      let n=0;
      for(const c of vcs){
        if(c.denoise||c.highpass||c.loudnorm)continue;   // quem ja mexeu decidiu
        c.highpass=80;c.denoise=8;c.loudnorm=1;n++;
      }
      if(n){mexeu=true;linhas.push('Voz tratada em '+n+' clipe(s) (aparece no render).');}
      else linhas.push('A voz já tinha tratamento; nada mudou.');
    }

    if(ref&&ref.fora.length){
      linhas.push('Da referência, ficou de fora:');
      for(const l of ref.fora)linhas.push('  '+l.trim());
    }

    if(mexeu){
      NLE.renderer.buildTrackDOM();NLE.renderer.renderAll();NLE.sm.notify?.();
      NLE.renderProperties();NLE.syncPlayerFromState();NLE.resizeTimeline?.();
    }
    $('ae-resumo').innerHTML=linhas.map(l=>'<li'+(l.startsWith('  ')?' class="ae-sub"':'')+'>'+esc(l.trim())+'</li>').join('');
    $('ae-salvar').textContent=mexeu?'A timeline mudou e ainda não está salva: Save para guardar, Ctrl+Z para desfazer tudo.':
      (resultado&&resultado.aplicado?'O corte já está gravado no projeto.':'');
    mostrar('ae-fim');
    if(!dlg.open)dlg.showModal();
  }

  $('ae-rodar').onclick=rodar;
  $('ae-ok').onclick=()=>dlg.close();
  $('ae-claude-bt').onclick=e=>verClaude(e.currentTarget.dataset.acao);
  $('ae-claude-on').onchange=e=>{claudeQuer=e.currentTarget.checked;};
  dlg.querySelector('[data-etapa="destaques"]').addEventListener('change',marcarClaude);
  dlg.querySelector('[data-etapa="legendas"]').addEventListener('change',marcarEstilo);
  $('ae-ref-bt').onclick=()=>{if(PROJETO)$('ae-ref-arq').click();};
  $('ae-ref-arq').onchange=e=>{
    const arq=e.currentTarget.files&&e.currentTarget.files[0];e.currentTarget.value='';
    if(!arq)return;
    trabalharRef(()=>enviar(arq,f=>{$('ae-ref-st').textContent='Enviando… '+Math.round(f*100)+'%';}));
  };
  $('ae-ref-ler').onclick=()=>trabalharRef(()=>api('/api/autoedit/referencia/ler',{method:'POST'}));
  $('ae-ref-on').onchange=()=>{$('ae-ref-ficha').hidden=!$('ae-ref-on').checked;aplicarEtapasDaRef();marcarEstilo();};
  $('ae-antigo').onclick=()=>{dlg.close();NLE.autoEdit.open();};
  dlg.addEventListener('cancel',e=>{if(!$('ae-rodando').hidden)e.preventDefault();});

  // Volta do recarregamento depois do corte: espera o editor carregar o
  // projeto e termina as etapas da timeline.
  (function retomar(){
    const bruto=sessionStorage.getItem(CHAVE);
    if(!bruto)return;
    sessionStorage.removeItem(CHAVE);
    let pedido;try{pedido=JSON.parse(bruto);}catch{return;}
    const inicio=Date.now();
    const espera=setInterval(()=>{
      // NLE e `const` no script do editor: existe pelo nome, nao em window.NLE
      const pronto=NLE.sm&&NLE.preview&&NLE.liveSync&&NLE.liveSync.savedFingerprint;
      if(!pronto&&Date.now()-inicio<30000)return;
      clearInterval(espera);
      if(pronto)criativo(pedido.etapas,pedido.resultado);
      else NLE.showToast('AutoEdit: o vídeo foi cortado, mas o editor não terminou de carregar. Rode de novo para as etapas da timeline.',true);
    },200);
  })();

  NLE.autoEditar={abrir};
})();
