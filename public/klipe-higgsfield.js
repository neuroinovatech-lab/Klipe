// Painel "Gerar cena" (Midia > Gerar cena): pede ao Higgsfield uma cena nova
// por texto, ou anima o quadro do video no cursor, e poe o resultado como
// b-roll. O servidor (higgsfield-api.js) guarda a chave, orca, gera e baixa
// o video para projects/<slug>/brolls/.
//
// Nada sai sem preco: "Ver preço" orca o pedido exato (de graca) e so o botao
// com o valor escrito gera. Mexer em qualquer campo apaga o preco mostrado.
// Nada daqui salva o projeto: a timeline muda com Ctrl+Z e grava no Save.
(function(){
  'use strict';

  // ── puras (tests/higgsfield.test.cjs) ──
  // A cena vai para a primeira trilha de b-roll livre naquele trecho (a
  // selecionada primeiro). Sem trilha livre, nasce "B-Rolls N" depois da
  // ultima: b-roll em cima de b-roll some da timeline e ninguem seleciona.
  function trilhaBroll(tracks,ini,fim,selecionada){
    const livre=t=>!t.locked&&!(t.clips||[]).some(c=>c.startSec<fim-1e-3&&c.endSec>ini+1e-3);
    const doTipo=tracks.filter(t=>t.type==='broll');
    const sel=doTipo.find(t=>t.id===selecionada);
    const achada=(sel&&livre(sel))?sel:doTipo.find(livre);
    if(achada)return achada;
    let n=doTipo.length+1;while(tracks.some(t=>t.id==='track-broll-'+n))n++;
    const nova={id:'track-broll-'+n,type:'broll',name:'B-Rolls',locked:false,muted:false,visible:true,clips:[],parentType:'broll'};
    let ultima=-1;tracks.forEach((t,i)=>{if(t.type==='broll')ultima=i;});
    tracks.splice(ultima<0?tracks.length:ultima+1,0,nova);
    const todas=tracks.filter(t=>t.type==='broll');
    todas.forEach((t,i)=>{if(/^B-Rolls( \d+)?$/.test(t.name||'B-Rolls'))t.name='B-Rolls'+(todas.length>1?' '+(i+1):'');t.laneIndex=i;});
    return nova;
  }
  // US$ 0,094 / US$ 1,20: centavo de dolar some em video barato.
  function usd(v){
    const n=Number(v);if(!Number.isFinite(n))return 'US$ ?';
    const casas=n>0&&n<0.1?3:2;
    return 'US$ '+n.toFixed(casas).replace('.',',');
  }
  if(typeof module==='object'&&module.exports){module.exports={trilhaBroll,usd};return;}

  const esc=t=>String(t).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
  const ROTULO={camera_movement:'Câmera',genre:'Gênero',era:'Época',light:'Luz',pacing:'Ritmo',
    camera_lens:'Lente',camera_model:'Câmera (filme)',camera_aperture:'Abertura',color_palette:'Paleta de cor'};
  const STATUS={'na-fila':'Na fila','gerando':'Gerando','baixando':'Baixando','pronto':'Pronta','falhou':'Falhou','cancelado':'Cancelada'};

  let estado=null,orcamento=null,ocupado=false,vigia=null;
  const panel=document.createElement('section');panel.id='cena-panel';panel.setAttribute('aria-label','Gerar cena');
  panel.innerHTML=
    '<div class="cena-chave" id="cena-chave" hidden>'+
      '<p><strong>Chave do Higgsfield</strong></p>'+
      '<p class="cena-nota">Crie em <a href="https://console.higgsfield.ai" target="_blank" rel="noopener">console.higgsfield.ai</a> (precisa de saldo em dólar) e cole aqui no formato <code>id:segredo</code>. Fica neste computador, fora do projeto; depois o Klipe mostra só os 4 últimos dígitos.</p>'+
      '<input id="cena-chave-in" type="password" autocomplete="off" spellcheck="false" placeholder="id:segredo" aria-label="Chave do Higgsfield">'+
      '<footer><button type="button" id="cena-chave-ok">Guardar chave</button></footer></div>'+
    '<p class="cena-nota" id="cena-chave-tem" hidden></p>'+

    '<div id="cena-form">'+
      '<label>Modelo<select id="cena-modelo"></select></label>'+
      '<p class="cena-nota" id="cena-resumo"></p>'+
      '<label>Descrição da cena<textarea id="cena-prompt" rows="4" placeholder="slow dolly through an empty school hallway at night, neon light, cinematic"></textarea></label>'+
      '<label>Direção de fotografia<select id="cena-direcao-fotografia"></select></label>'+
      '<button type="button" id="cena-fotografia">Inserir orientação de fotografia</button>'+
      '<span class="cena-nota" role="status" id="cena-fotografia-nota"></span>'+
    '<div id="ia-foto" hidden><label>Ou escolha uma foto do computador<input type="file" accept="image/jpeg,image/png,image/webp" id="ia-arquivo"></label>'+
        '<div id="ia-preview" hidden><img alt="Referência escolhida"><button type="button">Remover foto</button></div>'+
        '<label class="cena-check" hidden><input id="ia-direito" type="checkbox"> Tenho autorização para usar esta imagem.</label></div>'+
      '<label class="cena-check" id="cena-usar-box" hidden><input id="cena-usar" type="checkbox"> Usar o quadro do cursor como referência de estilo</label>'+
      '<div id="cena-quadro-box" hidden>'+
        '<p class="cena-nota" id="cena-quadro-diz"></p>'+
        '<img id="cena-quadro" alt="Quadro do vídeo principal no cursor">'+
        '<footer><button type="button" id="cena-quadro-at">Pegar o quadro do cursor de novo</button></footer></div>'+
      '<fieldset id="cena-pessoa-box" hidden><legend>Fotos da pessoa</legend>'+
        '<p class="cena-nota">Momentos do vídeo em que o rosto aparece bem: de frente, de lado, de perto. Mais ângulos, mais parecido. Ponha o cursor no momento e adicione.</p>'+
        '<ul id="cena-fotos" class="cena-fotos"></ul>'+
        '<footer><button type="button" id="cena-foto-add">Adicionar o quadro do cursor</button></footer>'+
        '<label class="cena-check"><input id="cena-autorizo" type="checkbox"> A pessoa é você ou autorizou o uso da imagem dela nesta cena.</label></fieldset>'+
      '<div id="ia-voz" hidden><label>Fala de referência · opcional<input id="ia-fala" type="file" accept="audio/mpeg,audio/wav,audio/x-wav,audio/mp4"></label>'+
        '<button type="button" id="ia-narrar">Criar narração local</button>'+
        '<div id="ia-ouvir" hidden><audio controls></audio><button type="button">Remover fala</button>'+
        '<label class="cena-check"><input type="checkbox" id="ia-direito-voz"> Tenho autorização para usar esta voz na Higgsfield.</label></div>'+
        '<p class="cena-nota">A fala orienta o modelo. Revise a voz e o movimento dos lábios antes de usar o vídeo.</p></div>'+
      '<div class="cena-dupla"><label>Duração (s)<input id="cena-dur" type="number" step="1"></label>'+
        '<label id="cena-res-box">Resolução<select id="cena-res"></select></label></div>'+
      '<label id="cena-asp-box">Formato<select id="cena-asp"></select></label>'+
      '<label class="cena-check"><input id="cena-audio" type="checkbox"> Gerar com som</label>'+
      '<details id="cena-direcao" hidden><summary>Direção (opcional)</summary>'+
        '<p class="cena-nota">Em branco, o próprio modelo escolhe.</p><div id="cena-direcao-campos"></div></details>'+
      '<p class="cena-nota" id="ia-aviso"></p><footer><button type="button" id="cena-orcar">Ver preço</button></footer>'+
      '<div class="cena-preco" id="cena-preco" hidden>'+
        '<p id="cena-preco-diz"></p>'+
        '<footer><button type="button" class="cena-gerar" id="cena-gerar"></button><button type="button" id="cena-desistir">Não</button></footer></div>'+
    '</div>'+
    '<p id="cena-status" role="status" aria-live="polite"></p>'+
    '<h4 id="cena-lista-tit" hidden>Cenas deste projeto</h4><ul id="cena-lista"></ul>';

  const $=id=>panel.querySelector('#'+id);
  const status=t=>{$('cena-status').textContent=t;};
  const playhead=()=>Math.max(0,Number(NLE.sm.getState().playhead)||0);
  const modelo=()=>(estado?.modelos||[]).find(m=>m.id===$('cena-modelo').value);

  async function json(url,options){
    const r=await fetch(url,options);let d={};try{d=await r.json();}catch{}
    if(!r.ok)throw Error(d.error||'Falha ao falar com o Higgsfield.');return d;
  }
  const post=(url,body)=>json(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});

  // ── preço: qualquer mudança no formulário invalida ──
  // Opção local. A descrição continua editável e só o fluxo normal envia o pedido.
  const fotografia=$('cena-fotografia');
  const direcao=$('cena-direcao-fotografia');
  const estilos=[
    ['Estúdio · cinema moderno + documentário natural','Combine o acabamento limpo do cinema moderno com a fidelidade documental. Contraste moderado, cores bem separadas e luz suave na pele. Preserve detalhes na testa e nas luminárias.'],
    ['Cinema moderno','Luz direcional, profundidade clara e contraste definido. Separe as cores do sujeito e do fundo com saturação controlada.'],
    ['Documentário natural','Preserve a luz do ambiente e a autenticidade do rosto. Use contraste suave, cores discretas e exposição coerente entre planos.'],
    ['Impressão clássica','Inspire-se na cópia em película com pretos ricos e separação entre as cores quentes e frias presentes na cena. Preserve a roupa escura.'],
    ['Vintage quente','Crie uma atmosfera nostálgica com médios acolhedores e contraste suave. Preserve brancos neutros e pele sem dominante amarela.'],
    ['Dramático em pouca luz','Use luz seletiva e sombras profundas com detalhe. Preserve o contorno do rosto e a leitura do olhar.']
  ];
  const prefixo='Fotografia cinematográfica. ';
  const final=' Gradue a passagem para as altas luzes. Mantenha profundidade, pele natural com textura e continuidade de luz, paleta e contraste. Sem grão ou difusão excessivos.';
  const textos=estilos.map(([nome,frase],i)=>{
    direcao.add(new Option(nome,String(i)));
    return prefixo+frase+final;
  });
  const nota=$('cena-fotografia-nota');
  direcao.onchange=()=>{nota.textContent='';};
  fotografia.onclick=()=>{
    const campo=$('cena-prompt');
    const texto=textos[direcao.selectedIndex];
    if(campo.value.includes(texto)){
      nota.textContent='A orientação já está na descrição.';
      campo.focus();
      return;
    }
    // Substitui somente a orientação intacta. Preserva edições manuais.
    const anterior=textos.find(t=>campo.value.includes(t));
    if(!anterior && campo.value.includes(prefixo)){
      nota.textContent='A descrição já tem uma orientação editada. Remova o trecho anterior se quiser trocá-lo.';
      return;
    }
    const inicio=anterior?campo.value.indexOf(anterior):campo.value.length;
    const fim=inicio+(anterior?.length || 0);
    const extra=(!anterior && campo.value.trim()?'\n\n':'')+texto;
    const excesso=campo.value.length+extra.length-(fim-inicio)-campo.maxLength;
    if(campo.maxLength>=0 && excesso>0){
      nota.textContent='Encurte a descrição em '+excesso+' caracteres para inserir a orientação.';
      return;
    }
    campo.setRangeText(extra,inicio,fim,'end');
    campo.dispatchEvent(new Event('input',{bubbles:true}));
    campo.focus();
  };
  $('cena-prompt').addEventListener('input',()=>{$('cena-fotografia-nota').textContent='';});
  function semPreco(){orcamento=null;$('cena-preco').hidden=true;}
  $('cena-form').addEventListener('input',e=>{if(!e.target.closest('#cena-preco'))semPreco();});
  $('cena-form').addEventListener('change',e=>{if(!e.target.closest('#cena-preco'))semPreco();});

  function setOcupado(v){
    ocupado=v;
    $('cena-form').inert=v;
    modos.inert=v;
    $('cena-orcar').disabled=v||!estado?.configurada;$('cena-gerar').disabled=v;$('cena-chave-ok').disabled=v;
  }

  // ── chave ──
  function mostrarChave(){
    const tem=!!estado?.configurada;
    $('cena-chave').hidden=tem;$('cena-chave-tem').hidden=!tem;
    $('cena-chave-tem').innerHTML=tem?'Chave do Higgsfield '+esc(estado.dica)+' · <button type="button" class="cena-link" id="cena-chave-trocar">trocar</button>':'';
    if(tem)$('cena-chave-trocar').onclick=()=>{$('cena-chave').hidden=false;$('cena-chave-tem').hidden=true;$('cena-chave-in').focus();};
    $('cena-orcar').disabled=ocupado||!tem;
  }
  $('cena-chave-ok').onclick=async()=>{
    const chave=$('cena-chave-in').value.trim();
    if(!chave){status('Cole a chave no formato id:segredo.');return;}
    setOcupado(true);status('Conferindo a chave com o Higgsfield...');
    try{
      const r=await post('/api/higgsfield/chave',{chave});
      $('cena-chave-in').value='';
      estado={...(estado||{}),configurada:true,dica:r.dica};mostrarChave();
      status(r.aviso||'Chave guardada. Agora descreva a cena e veja o preço.');
    }catch(e){status(e.message);}finally{setOcupado(false);mostrarChave();}
  };

  // ── formulário conforme o modelo ──
  const opcoes=(sel,lista,atual)=>{sel.innerHTML=lista.map(v=>'<option value="'+esc(v)+'">'+esc(v)+'</option>').join('');if(lista.includes(atual))sel.value=atual;};
  // O Higgsfield nao tem 4:5; o mais perto em pe e 3:4.
  function aspectoDoProjeto(){
    const a=(NLE.config&&NLE.config.aspectRatio)||NLE.sm.getState().aspectRatio||'9:16';
    return a==='4:5'?'3:4':a;
  }
  function montarForm(){
    const m=modelo();if(!m)return;
    referencias(m);
    if(m.quadro!=='pessoa')$('cena-resumo').textContent=m.resumo;
    const [dmin,dmax,dpad]=m.duracao,dur=$('cena-dur');
    dur.min=dmin;dur.max=dmax;
    if(!dur.value||Number(dur.value)<dmin||Number(dur.value)>dmax)dur.value=dpad;
    $('cena-res-box').hidden=!m.resolucoes;if(m.resolucoes)opcoes($('cena-res'),m.resolucoes,$('cena-res').value||m.resolucao);
    $('cena-asp-box').hidden=!m.aspectos;if(m.aspectos)opcoes($('cena-asp'),m.aspectos,$('cena-asp').value||aspectoDoProjeto());
    $('cena-prompt').maxLength=m.textoMax;
    $('cena-prompt').setAttribute('aria-required',String(m.textoObrigatorio));
    $('cena-usar-box').hidden=m.quadro!=='referencia';
    $('cena-direcao').hidden=!m.direcao;
    const pessoa=m.quadro==='pessoa';
    $('cena-pessoa-box').hidden=!pessoa;
    $('cena-prompt').placeholder=pessoa?'Descreva a cena, os gestos e o que a pessoa deve dizer.'
      :'Descreva a ação, a luz e o movimento de câmera.';
    if(pessoa&&!fotos.length&&!foto)addFoto(playhead());
    mostrarQuadro();
  }
  const usaQuadro=()=>{const m=modelo();return !!m&&(m.quadro==='inicio'||(m.quadro==='referencia'&&$('cena-usar').checked));};
  // <img> nao passa pelo fetch que poe o X-Projeto: o projeto vai na URL.
  function urlQuadro(t){
    const proj=(location.pathname.match(/^\/p\/([a-zA-Z0-9._-]+)\/?$/)||[])[1];
    return '/api/higgsfield/quadro?t='+t+(proj?'&projeto='+encodeURIComponent(proj):'')+'&_='+Date.now();
  }
  let quadroEm=null;
  function mostrarQuadro(atualizar){
    const box=$('cena-quadro-box');box.hidden=!usaQuadro()||!!foto;
    if(box.hidden)return;
    if(atualizar||quadroEm===null){
      quadroEm=Math.round(playhead()*1000)/1000;
      $('cena-quadro').src=urlQuadro(quadroEm);
    }
    const m=modelo();
    $('cena-quadro-diz').textContent=(m.quadro==='inicio'?'Primeiro quadro da cena':'Referência')+': vídeo principal em '+quadroEm.toFixed(2)+' s.';
  }
  $('cena-quadro').onerror=()=>{status('Não consegui pegar o quadro nesse ponto do vídeo.');};
  $('cena-quadro-at').onclick=()=>{semPreco();mostrarQuadro(true);};
  $('cena-modelo').onchange=()=>{limparFoto();limparVoz();montarForm();};
  $('cena-usar').onchange=()=>{limparFoto();montarForm();};

  // ── fotos da pessoa: pontos do vídeo principal ──
  let fotos=[];
  function addFoto(t){
    const m=modelo(),em=Math.round(t*1000)/1000;
    if(fotos.includes(em)){status('Esse momento já está nas fotos.');return;}
    if(m&&fotos.length>=m.maxFotos){status('No máximo '+m.maxFotos+' fotos da pessoa.');return;}
    fotos.push(em);fotos.sort((a,b)=>a-b);semPreco();desenharFotos();
  }
  function desenharFotos(){
    $('cena-autorizo').checked=false;
    $('cena-fotos').innerHTML=fotos.map(t=>'<li><img src="'+esc(urlQuadro(t))+'" alt="Quadro em '+t.toFixed(2)+' s">'+
      '<span>'+t.toFixed(1)+' s</span><button type="button" data-tirar="'+t+'" aria-label="Tirar o quadro de '+t.toFixed(1)+' s">×</button></li>').join('');
    const m=modelo();$('cena-foto-add').disabled=!!m&&fotos.length>=m.maxFotos;
  }
  $('cena-foto-add').onclick=()=>addFoto(playhead());
  $('cena-fotos').addEventListener('click',e=>{
    const b=e.target.closest('[data-tirar]');if(!b)return;
    fotos=fotos.filter(t=>t!==Number(b.dataset.tirar));semPreco();desenharFotos();
  });

  function camposDoForm(){
    const m=modelo(),c={prompt:$('cena-prompt').value.trim(),duration:Number($('cena-dur').value),audio:$('cena-audio').checked};
    if(m.resolucoes)c.resolution=$('cena-res').value;
    if(m.aspectos)c.aspect_ratio=$('cena-asp').value;
    if(m.quadro==='referencia')c.usarQuadro=$('cena-usar').checked;
    if(m.quadro==='pessoa'){c.tempos=fotos.slice();c.autorizado=$('cena-autorizo').checked;}
    if(foto&&!$('ia-foto').hidden){
      c.foto=foto;c.tempos=[];
      if(m.quadro!=='pessoa')c.autorizado=$('ia-direito').checked;
    }
    if(voz&&m.quadro==='pessoa'){c.voz=voz;c.autorizouVoz=$('ia-direito-voz').checked;c.audio=true;}
    if(m.direcao)for(const sel of panel.querySelectorAll('#cena-direcao-campos select'))if(sel.value)c[sel.dataset.campo]=sel.value;
    return c;
  }

  // ── preço e geração ──
  $('cena-orcar').onclick=async()=>{
    if(ocupado)return;
    const m=modelo();if(!m)return;
    const campos=camposDoForm();
    if(m.textoObrigatorio&&!campos.prompt){status('Descreva a cena.');$('cena-prompt').focus();return;}
    if(m.quadro==='pessoa'){
      if(!campos.foto&&!fotos.length){status('Adicione pelo menos um quadro em que o rosto apareça.');return;}
      if(campos.voz&&!campos.autorizouVoz){status('Confirme a autorização da voz.');$('ia-direito-voz').focus();return;}
      if(!campos.autorizado){status('Só dá para pôr em cena você ou quem autorizou. Marque a confirmação.');$('cena-autorizo').focus();return;}
    }
    semPreco();setOcupado(true);
    status(campos.foto||campos.voz?'Enviando referências e pedindo o preço…':m.quadro==='pessoa'?'Enviando '+fotos.length+(fotos.length>1?' quadros':' quadro')+' da pessoa e pedindo o preço...'
      :usaQuadro()?'Enviando o quadro e pedindo o preço...':'Pedindo o preço...');
    try{
      const r=await post('/api/higgsfield/estimar',{modelo:m.id,campos,t:usaQuadro()?quadroEm:undefined});
      orcamento={...r,nome:m.nome};
      const c=r.corpo||{},partes=[m.nome,c.duration+' s',c.resolution,c.aspect_ratio,campos.foto?'1 foto':m.quadro==='pessoa'?fotos.length+(fotos.length>1?' fotos':' foto'):'',campos.voz?'fala de referência':(c.generate_audio||c.sound==='on')?'com som':'sem som'].filter(Boolean);
      $('cena-preco-diz').innerHTML='<strong>'+esc(usd(r.usd))+'</strong> no Higgsfield — '+esc(partes.join(' · '))+'.<br><span class="cena-nota">Só é cobrado se a cena sair. Leva de 1 a alguns minutos.</span>';
      $('cena-gerar').textContent='Gerar por '+usd(r.usd);
      $('cena-preco').hidden=false;status('');$('cena-gerar').focus();
    }catch(e){status(e.message);}finally{setOcupado(false);}
  };
  $('cena-desistir').onclick=()=>{semPreco();status('Nada foi gerado.');};
  $('cena-gerar').onclick=async()=>{
    const o=orcamento;if(!o||ocupado)return;
    setOcupado(true);status('Enviando ao Higgsfield...');
    try{
      const j=await post('/api/higgsfield/gerar',{preparo:o.preparo,usd:o.usd});
      semPreco();status('Na fila do Higgsfield. Pode continuar editando; a cena aparece aqui embaixo quando ficar pronta.');
      estado.pedidos=[j,...(estado.pedidos||[]).filter(p=>p.id!==j.id)];desenharLista();vigiar();
    }catch(e){semPreco();status(e.message);}finally{setOcupado(false);}
  };

  // ── cenas do projeto ──
  function desenharLista(){
    galeria();
    const lista=estado?.pedidos||[],ul=$('cena-lista');
    $('cena-lista-tit').hidden=!lista.length;
    ul.innerHTML=lista.map(p=>{
      const quando=new Date(p.criado).toLocaleTimeString('pt-BR',{hour:'2-digit',minute:'2-digit'});
      let acoes='';
      if(p.status==='pronto')acoes='<video data-id="'+esc(p.id)+'" src="/'+esc(p.src)+'" muted loop playsinline preload="metadata" controls></video>'+
        '<button type="button" class="cena-por" data-por="'+esc(p.id)+'">Pôr na timeline no cursor</button>';
      else if(p.status==='na-fila')acoes='<button type="button" data-cancelar="'+esc(p.id)+'">Cancelar</button>';
      else if(p.podeBaixar)acoes='<button type="button" data-baixar="'+esc(p.id)+'">Baixar de novo</button>';
      return '<li class="cena-'+esc(p.status)+'"><div class="cena-li-topo"><span>'+esc(p.label||p.nome)+'</span><span>'+esc(usd(p.usd))+'</span></div>'+
        '<div class="cena-nota">'+esc(STATUS[p.status]||p.status)+' · '+quando+(p.baseDurationSec?' · '+Number(p.baseDurationSec).toFixed(1)+' s':p.duracao?' · '+p.duracao+' s':'')+'</div>'+
        (p.erro?'<div class="cena-erro">'+esc(p.erro)+'</div>':'')+acoes+'</li>';
    }).join('');
  }
  $('cena-lista').addEventListener('click',async e=>{
    const b=e.target.closest('button');if(!b)return;
    const id=b.dataset.por||b.dataset.cancelar||b.dataset.baixar;
    const p=(estado?.pedidos||[]).find(x=>x.id===id);if(!p)return;
    if(b.dataset.por)return montarClipes([p]);
    b.disabled=true;
    try{
      const r=await post(b.dataset.cancelar?'/api/higgsfield/cancelar':'/api/higgsfield/baixar',{id});
      Object.assign(p,r);desenharLista();vigiar();
      status(b.dataset.cancelar?'Cancelada. Não é cobrada.':'Baixando de novo...');
    }catch(err){status(err.message);b.disabled=false;}
  });

  function montarClipes(itens){
    const s=NLE.sm.getState();
    if(!itens.length||itens.some(p=>!p?.src||p.status!=='pronto'))return;
    let ini=Math.round(playhead()*1000)/1000;
    NLE.sm.pushUndo();
    for(const p of itens){
    const d=Number(p.baseDurationSec)||Number(p.duracao)||5;
    const srcStart=p.trim?.start??0, duration=(p.trim?.end??d)-srcStart;
    const fim=Math.round((ini+duration)*1000)/1000;
    const track=trilhaBroll(s.tracks,ini,fim,s.selectedTrackId);
    const clip={id:'b-hf'+Math.random().toString(36).slice(2,8),src:p.src,label:p.label||'Higgsfield',
      startSec:ini,endSec:fim,srcStart,baseDurationSec:d};
    track.clips.push(clip);track.clips.sort((a,b)=>a.startSec-b.startSec);
    if(!s.availableBrolls)s.availableBrolls=[];
    if(!s.availableBrolls.includes(p.src))s.availableBrolls.push(p.src);
    if(p.audioSrc&&NLE.som?.trilhaLivre){
      const tr=NLE.som.trilhaLivre(s.tracks,'sfx',true,ini,fim);
      tr.clips.push({...clip,id:'sfx-'+crypto.randomUUID(),src:p.audioSrc,volume:1});
      tr.clips.sort((a,b)=>a.startSec-b.startSec);
    }
    NLE.sm.dispatch('SELECT_CLIP',clip.id);NLE.sm.dispatch('SELECT_TRACK',track.id);
    ini=fim;
    }
    NLE.renderer.buildTrackDOM();NLE.renderer.renderAll();NLE.sm.notify?.();NLE.renderProperties();NLE.syncPlayerFromState();NLE.resizeTimeline?.();
    escolhidos.clear();galeria();if(studio.open)studio.close();
    status('Montagem na timeline. Alterações ainda não salvas.');
    NLE.showToast('Montagem na timeline · Ctrl+Z desfaz · Save para salvar');
  }

  // Enquanto houver cena andando, relê a lista. Para quando o painel sai da
  // tela ou nao ha nada pendente; o servidor segue acompanhando sozinho.
  function vigiar(){
    clearTimeout(vigia);
    const pendente=(estado?.pedidos||[]).some(p=>!['pronto','falhou','cancelado'].includes(p.status));
    if(!pendente||!panel.isConnected)return;
    vigia=setTimeout(async()=>{
      try{
        const antes=new Map((estado.pedidos||[]).map(p=>[p.id,p.status]));
        const r=await json('/api/higgsfield/estado');
        estado={...estado,pedidos:r.pedidos,configurada:r.configurada,dica:r.dica};
        if(r.pedidos.some(p=>antes.get(p.id)!==p.status))desenharLista();
        const pronta=r.pedidos.find(p=>p.status==='pronto'&&antes.get(p.id)&&antes.get(p.id)!=='pronto');
        if(pronta){status('Cena pronta: '+(pronta.label||pronta.nome)+'. Veja abaixo e ponha na timeline.');NLE.showToast('Cena do Higgsfield pronta');}
      }catch{}
      vigiar();
    },3000);
  }

  async function carregar(){
    try{
      const r=await json('/api/higgsfield/estado');
      const primeira=!estado?.modelos;
      estado=r;
      if(primeira){
        $('cena-modelo').innerHTML=r.modelos.map(m=>'<option value="'+esc(m.id)+'">'+esc(m.nome)+'</option>').join('');
        if(studio.open)$('cena-modelo').value='seedance-pessoa';
        $('cena-direcao-campos').innerHTML=Object.entries(r.direcao).map(([k,ops])=>
          '<label>'+esc(ROTULO[k]||k)+'<select data-campo="'+esc(k)+'" aria-label="'+esc(ROTULO[k]||k)+'"><option value="">o modelo escolhe</option>'+
          ops.map(o=>'<option value="'+esc(o)+'">'+esc(o.replace(/-/g,' '))+'</option>').join('')+'</select></label>').join('');
      }
      montarForm();mostrarChave();desenharLista();vigiar();
    }catch(e){status(e.message);}
  }

  // Espaço de geração do Klipe Studio. Reutiliza o painel do editor e os pedidos do projeto.
  let foto=null,voz=null, anterior=null, oriSom=null;
  const escolhidos=new Set();
  const studio=document.createElement('dialog');
  studio.id='ia-studio';
  studio.setAttribute('aria-label','Vídeo com IA');
  studio.innerHTML='<header><strong>Vídeo com IA</strong><span>Higgsfield</span><button type="button" id="ia-voltar">Ir para a timeline →</button></header>'+
    '<div class="ia-layout"><aside><nav aria-label="Tipo de criação"><button data-model="seedance-pessoa">Avatar</button><button data-model="seedance-quadro">Imagem</button><button data-model="seedance-texto">Texto</button><button data-model="cinema">Cinema</button></nav></aside>'+
    '<main><header><h2>Cenas do projeto</h2><span id="ia-total"></span><button id="ia-juntar" disabled>Montar sequência</button></header>'+
    '<div id="ia-grade"></div></main></div>';
  const q=s=>studio.querySelector(s), modos=q('nav');
  document.body.append(studio);
  const som=document.createElement('dialog');
  som.id='ia-som';
  som.innerHTML='<header><strong>Narração local</strong><button>Voltar</button></header><div></div><button id="ia-usar-voz">Usar última narração</button><p role="status"></p>';
  document.body.append(som);
  for(const dialog of [studio,som])dialog.addEventListener('keydown',e=>e.stopPropagation());
  const aviso=msg=>{status(msg);if(studio.open)$('cena-status').scrollIntoView({block:'nearest'});};
  function referencias(m){
    const avatar=m.quadro==='pessoa';
    for(const b of modos.children)b.setAttribute('aria-pressed',String(b.dataset.model===m.id||(m.id==='kling-quadro'&&b.dataset.model==='seedance-quadro')));
    $('ia-foto').hidden=!avatar&&!usaQuadro();
    $('ia-voz').hidden=!avatar;
    $('ia-direito').parentNode.hidden=avatar||!foto;
    $('cena-fotos').hidden=!!foto;
    $('cena-foto-add').parentNode.hidden=!!foto;
    $('cena-pessoa-box').querySelector('p').hidden=!!foto;
    $('ia-aviso').textContent=avatar||usaQuadro()?'Ao consultar o preço, a Higgsfield recebe a descrição e as referências selecionadas. Gerar é uma etapa paga à parte.':'A consulta envia a descrição à Higgsfield. Gerar é uma etapa paga à parte.';
    $('cena-orcar').textContent=avatar||usaQuadro()?'Enviar referências e ver preço':'Consultar preço';
    $('ia-foto').querySelector('label').firstChild.textContent=avatar?'Foto do avatar ou quadro abaixo':'Foto no lugar do quadro do cursor';
    if(avatar)$('cena-resumo').textContent='Use uma foto ou até seis quadros do vídeo. Acrescente a fala se quiser um avatar com voz.';
  }
  function limparFoto(){
    foto=null;$('ia-arquivo').value='';$('ia-preview').hidden=true;$('ia-preview').querySelector('img').removeAttribute('src');
    $('cena-autorizo').checked=false;$('ia-direito').checked=false;semPreco();
  }
  $('ia-preview').querySelector('button').onclick=()=>{limparFoto();montarForm();};
  $('ia-arquivo').onchange=async e=>{
    const file=e.target.files[0];if(!file)return;
    limparFoto();setOcupado(true);
    try{
      if(!['image/jpeg','image/png','image/webp'].includes(file.type)||file.size>16e6)throw Error('Use JPG, PNG ou WebP de até 16 MB.');
      const img=await createImageBitmap(file);
      const canvas=document.createElement('canvas'),scale=Math.min(1,1800/Math.max(img.width,img.height));
      canvas.width=Math.round(img.width*scale);canvas.height=Math.round(img.height*scale);
      canvas.getContext('2d').drawImage(img,0,0,canvas.width,canvas.height);img.close();
      const src=canvas.toDataURL('image/jpeg',.9);
      if(src.length>4200000)throw Error('Reduza o tamanho da imagem.');
      foto=src.split(',')[1];$('ia-preview').querySelector('img').src=src;$('ia-preview').hidden=false;
      status('Foto preparada neste computador.');
    }catch(e){aviso(e.message);}finally{setOcupado(false);montarForm();}
  };
  function limparVoz(){
    voz=null;$('ia-direito-voz').checked=false;$('ia-ouvir').hidden=true;$('ia-fala').value='';
    const player=$('ia-ouvir').querySelector('audio');player.pause();URL.revokeObjectURL(player.src);player.removeAttribute('src');
    $('cena-audio').disabled=false;semPreco();
  }
  $('ia-ouvir').querySelector('button').onclick=()=>{limparVoz();$('cena-audio').checked=false;};
  async function prepararVoz(blob){
    limparVoz();setOcupado(true);
    try{
      if(blob.size>16e6)throw Error('Use um trecho de até 16 MB.');
      const ctx=new OfflineAudioContext(1,1,24000);
      const pcm=await ctx.decodeAudioData(await blob.arrayBuffer());
      if(pcm.duration>30||pcm.duration<.3)throw Error('Escolha uma fala entre 0,3 e 30 segundos.');
      const count=pcm.length,buf=new ArrayBuffer(44+count*2), view=new DataView(buf);
      const tag=(i,t)=>[...t].forEach((c,j)=>view.setUint8(i+j,c.charCodeAt(0)));
      tag(0,'RIFF');tag(8,'WAVEfmt ');tag(36,'data');
      for(const [pos,n] of [[4,36+count*2],[16,16],[24,24000],[28,48000],[40,count*2]])view.setUint32(pos,n,true);
      for(const [pos,n] of [[20,1],[22,1],[32,2],[34,16]])view.setUint16(pos,n,true);
      const channels=Array.from({length:pcm.numberOfChannels},(_,i)=>pcm.getChannelData(i));
      for(let i=0;i<count;i++){
        let v=0;for(const channel of channels)v+=channel[i]/channels.length;
        view.setInt16(44+2*i,Math.max(-1,Math.min(1,v))*32767,true);
      }
      const wav=new Blob([buf],{type:'audio/wav'});
      voz=await new Promise((ok,no)=>{const r=new FileReader();r.onerror=no;r.onload=()=>ok(r.result.split(',')[1]);r.readAsDataURL(wav);});
      $('ia-ouvir').querySelector('audio').src=URL.createObjectURL(wav);$('ia-ouvir').hidden=false;
      $('cena-dur').value=Math.max(4,Math.ceil(pcm.duration));$('cena-audio').checked=true;$('cena-audio').disabled=true;
      status('Fala preparada localmente. Ouça antes de consultar o preço.');
    }finally{setOcupado(false);}
  }
  $('ia-fala').onchange=e=>{const f=e.target.files[0];if(f)prepararVoz(f).catch(err=>aviso(err.message));};
  $('ia-narrar').onclick=()=>{
    oriSom=document.getElementById('som-panel')?.parentNode;
    NLE.som.mount(som.querySelector('div'));
    som.querySelector('[data-som="narracao"]').click();som.lastElementChild.textContent='';
    som.showModal();
  };
  som.querySelector('header button').onclick=()=>som.close();
  som.onclose=()=>{som.querySelectorAll('audio').forEach(a=>a.pause());if(oriSom?.isConnected)NLE.som.mount(oriSom);};
  som.querySelector('#ia-usar-voz').onclick=async()=>{
    try{
      const clip=NLE.som.narracao();
      if(!clip)throw Error('Gere uma narração e confira a fala primeiro.');
      const r=await fetch('/'+clip.src);if(!r.ok)throw Error('Narração indisponível.');
      await prepararVoz(await r.blob());som.close();
    }catch(e){som.lastElementChild.textContent=e.message;}
  };
  modos.onclick=e=>{
    const id=e.target.dataset.model;if(!id||ocupado||!estado?.modelos||id===modelo()?.id)return;
    semPreco();$('cena-modelo').value=id;$('cena-modelo').onchange();status('');
  };
  function galeria(){
    if(!studio.open)return;
    const itens=estado?.pedidos||[],grade=q('#ia-grade');
    q('#ia-total').textContent=itens.length+' itens';
    const cenas=itens.filter(p=>p.status==='pronto'&&p.src);
    for(const id of escolhidos)if(!cenas.some(p=>p.id===id))escolhidos.delete(id);
    grade.innerHTML=itens.map(p=>{
      const id=esc(p.id),src='/'+esc(p.src);
      return '<article data-id="'+id+'"><div class="ia-card">'+
      (p.status==='pronto'?'<video playsinline controls loop preload="metadata" src="'+src+'"></video>':
      '<div><strong>'+esc(STATUS[p.status]||p.status)+'</strong>'+(['na-fila','gerando','baixando'].includes(p.status)?'<progress aria-label="Processando"></progress>':'')+'</div>')+
      '</div><small>'+esc(p.nome)+' · '+esc(p.duracao)+' s · '+esc(usd(p.usd))+'</small><p>'+esc(p.prompt||p.label)+'</p>'+
      (p.erro?'<p>'+esc(p.erro)+'</p>':'')+
      (p.audioSrc===null?'<p>Áudio indisponível na timeline. Confira o MP4.</p>':'')+
      (p.status==='pronto'?'<footer><button data-action="marcar"></button><a download href="'+src+'">Baixar</a><button data-action="inserir">Enviar à timeline</button></footer>':
      p.status==='na-fila'?'<button data-action="cancelar">Cancelar</button>':p.podeBaixar?'<button data-action="baixar">Baixar de novo</button>':'')+'</article>';
    }).join('')||'<section class="ia-empty"><div aria-hidden="true"><i></i><i>▷</i><i></i></div><h3>Crie sua primeira cena</h3><p>Escolha como começar. Depois da geração, revise os vídeos aqui e selecione a ordem da montagem.</p><button data-action="exemplo">Experimentar uma descrição</button></section>';
    selecionar();
  }
  function selecionar(){
    const ordem=[...escolhidos];
    studio.querySelectorAll('[data-action="marcar"]').forEach(b=>{
      const n=ordem.indexOf(b.closest('article').dataset.id);
      b.textContent=n<0?'Selecionar':'✓ '+(n+1);b.setAttribute('aria-pressed',String(n>=0));
    });
    q('#ia-juntar').disabled=!ordem.length;
    q('#ia-juntar').textContent=ordem.length?'Montar na ordem escolhida ('+ordem.length+')':'Montar sequência';
  }
  q('#ia-juntar').onclick=()=>montarClipes([...escolhidos].map(id=>estado.pedidos.find(p=>p.id===id)));
  q('#ia-grade').onclick=e=>{
    const a=e.target.dataset.action;
    if(a==='exemplo'){
      const prompt=$('cena-prompt');
      if(!prompt.value.trim()){
        prompt.value=modelo()?.quadro==='pessoa'?'A pessoa da imagem fala em português brasileiro, olhando para a câmera. Preserve o rosto e as cores naturais. Plano médio, movimentos discretos, sem legendas.':'Luz suave entra pela janela de um estúdio de podcast. A câmera se aproxima lentamente do microfone. Cores naturais, sem texto.';
        semPreco();
      }
      prompt.focus();return;
    }
    const id=e.target.closest('article')?.dataset.id;if(!id)return;
    if(a==='marcar'){escolhidos.has(id)?escolhidos.delete(id):escolhidos.add(id);selecionar();}
    if(a==='inserir')montarClipes([estado.pedidos.find(p=>p.id===id)]);
    if(['cancelar','baixar'].includes(a))$('cena-lista').querySelector('[data-'+a+'="'+CSS.escape(id)+'"]')?.click();
  };
  function abrir(){
    if(studio.open)return;
    anterior=panel.parentNode;q('aside').append(panel);studio.showModal();
    NLE.sm.getState().playing&&NLE.togglePlay?.();
    if(!ocupado)carregar();
  }
  studio.onclose=()=>{
    studio.querySelectorAll('audio,video').forEach(p=>p.pause());
    if(anterior?.isConnected&&anterior.id==='ml-list'&&!anterior.childElementCount)anterior.append(panel);
    else panel.remove();
    vigiar();
  };
  q('#ia-voltar').onclick=()=>studio.close();
  function iniciar(){
    const b=document.createElement('button');b.id='kw-ia';b.textContent='Vídeo com IA';b.onclick=abrir;
    document.querySelector('.kw-modes')?.append(b);
    if(new URLSearchParams(location.search).get('aba')==='ia')abrir();
    const aba=new URLSearchParams(location.search).get('aba');
    if(['studio','acervo'].includes(aba)&&window.parent!==window){
      const origem='http://127.0.0.1:4317';
      if(aba==='studio'){
        document.body.classList.add('klipe-integrado');
        const save=document.querySelector('.topbar-cc [onclick="NLE.save()"]');
        if(save?.lastChild?.nodeType===3){save.lastChild.textContent='Salvar';save.title='Salvar (Ctrl+S)';}
        const modo=()=>window.parent.postMessage({type:'klipe-modo',gerando:studio.open},origem);
        new MutationObserver(modo).observe(studio,{attributes:true,attributeFilter:['open']});
        window.addEventListener('beforeunload',e=>{
          const sync=NLE.liveSync;
          if(sync?.savedFingerprint&&sync.savedFingerprint!==sync.fingerprint()){
            e.preventDefault();e.returnValue=true;
          }
        });
      }
      async function receber(e){
        if(e.origin!==origem||e.source!==window.parent||e.data?.type!=='klipe-acervo')return;
        if(aba==='acervo')window.removeEventListener('message',receber);
        if(e.data.action==='pause'){
          if(NLE.sm.getState().playing)NLE.togglePlay?.();
          document.querySelectorAll('audio,video').forEach(el=>el.pause());
          return;
        }
        if(e.data.action==='resume'){
          requestAnimationFrame(()=>window.dispatchEvent(new Event('resize')));
          return;
        }
        if(e.data.action==='ia'){abrir();return;}
        if(ocupado&&!e.data.clips){NLE.showToast('Aguarde o fim da operação atual.');return;}
        if(e.data.action==='timeline'||e.data.action==='shorts'||e.data.clips){
          if(studio.open)studio.close();
          document.getElementById('kw-classic-edit')?.click();
          if(e.data.action==='shorts')document.getElementById('kw-shorts')?.click();
          if(!e.data.clips)return;
        }
        const {clips,template,portrait}=e.data;
        if(template||portrait){
          if(NLE.sm.getState().playing)NLE.togglePlay?.();
          limparFoto();limparVoz();$('cena-audio').checked=false;
        }
        if(portrait instanceof Blob&&location.pathname==='/p/mais-que-autismo-dez-02'){
          if(!studio.open){anterior=panel.parentNode;q('aside').append(panel);studio.showModal();}
          await carregar();
          if(!estado?.modelos)return;
          $('cena-modelo').value='seedance-pessoa';$('cena-modelo').onchange();
          await $('ia-arquivo').onchange({target:{files:[portrait]}});
          if(!foto)return;
          $('cena-prompt').value='A ficha mostra três ângulos da mesma pessoa. Mostre uma única apresentadora, em plano médio, olhando para a câmera. Preserve as proporções do rosto, tom de pele, cabelo ruivo preso, brincos e jaleco branco da referência. Expressão natural, luz suave, sem filtro de beleza, sem texto ou tela dividida.';
          if(typeof e.data.direction==='string'&&e.data.direction.trim()){
            $('cena-prompt').value=('Mostre uma única apresentadora. Preserve o rosto, a cor de pele e as proporções da pessoa da foto. Sem texto nem tela dividida. '+e.data.direction.trim()).slice(0,modelo().textoMax);
          }
          $('cena-asp').value=e.data.aspect==='16:9'?'16:9':'9:16';$('cena-dur').value='5';$('cena-res').value='720p';
          $('cena-prompt').focus();semPreco();return;
        }
        if(template){
          if(!studio.open){anterior=panel.parentNode;q('aside').append(panel);studio.showModal();}
          await carregar();
          if(!estado?.modelos)return;
          const cinema=template.model==='cinematic_studio_video_4_0';
          $('cena-modelo').value=cinema?'cinema':'seedance-texto';
          $('cena-modelo').onchange();
          const m=modelo(),d=Number(template.duration);
          $('cena-prompt').value=String(template.prompt||'').slice(0,m.textoMax);
          if(m.aspectos?.includes(template.ratio))$('cena-asp').value=template.ratio;
          if(Number.isInteger(d)&&d>=m.duracao[0]&&d<=m.duracao[1])$('cena-dur').value=d;
          if(m.resolucoes?.includes(template.settings?.resolution))$('cena-res').value=template.settings.resolution;
          if(cinema)for(const el of panel.querySelectorAll('[data-campo]')){
            const value=template.settings?.[el.dataset.campo];
            if(value&&[...el.options].some(x=>x.value===value))el.value=value;
          }
          semPreco();
          status('Descrição do acervo em '+m.nome+'. Confira o modelo e os ajustes. Fotos, voz e som não foram incluídos.');
          $('cena-prompt').focus();return;
        }
        const slug=location.pathname.split('/')[2];
        if(!Array.isArray(clips)||!clips.length||clips.length>12||!slug)return;
        for(const p of clips){
          const src='projects/'+slug+'/brolls/hf-'+p.id;
          if(!/^[a-f0-9-]{36}$/.test(p.id)||p.src!==src+'.mp4'||(p.audioSrc&&p.audioSrc!==src+'.m4a')||
             !(p.baseDurationSec>0&&p.baseDurationSec<36000)||p.status!=='pronto')return;
          if(p.trim&&(!Number.isFinite(p.trim.start)||!Number.isFinite(p.trim.end)||p.trim.start<0||
             p.trim.end>p.baseDurationSec||p.trim.end-p.trim.start<0.099))return;
        }
        montarClipes(clips);
      }
      window.addEventListener('message',receber);
      window.parent.postMessage('klipe-acervo-pronto',origem);
    }
  }
  if(NLE.preview?.canvas)setTimeout(iniciar,0);
  else window.addEventListener('klipe:editor-ready',()=>setTimeout(iniciar,0),{once:true});


  NLE.cena={mount(host){
    if(!host||studio.open)return;
    if(!host.contains(panel))host.append(panel);
    if(!ocupado){
      if(!orcamento)quadroEm=null;
      carregar();
    }
  }};
})();
