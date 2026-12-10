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
      '<p class="cena-nota">Em inglês o modelo entende melhor: o que aparece, a luz, o movimento.</p>'+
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
      '<div class="cena-dupla"><label>Duração (s)<input id="cena-dur" type="number" step="1"></label>'+
        '<label id="cena-res-box">Resolução<select id="cena-res"></select></label></div>'+
      '<label id="cena-asp-box">Formato<select id="cena-asp"></select></label>'+
      '<label class="cena-check"><input id="cena-audio" type="checkbox"> Gerar com som <span class="cena-nota">(o Klipe toca b-roll mudo)</span></label>'+
      '<details id="cena-direcao" hidden><summary>Direção (opcional)</summary>'+
        '<p class="cena-nota">Em branco, o próprio modelo escolhe.</p><div id="cena-direcao-campos"></div></details>'+
      '<footer><button type="button" id="cena-orcar">Ver preço</button></footer>'+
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
  function semPreco(){orcamento=null;$('cena-preco').hidden=true;}
  $('cena-form').addEventListener('input',e=>{if(!e.target.closest('#cena-preco'))semPreco();});
  $('cena-form').addEventListener('change',e=>{if(!e.target.closest('#cena-preco'))semPreco();});

  function setOcupado(v){
    ocupado=v;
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
    $('cena-resumo').textContent=m.resumo;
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
    $('cena-prompt').placeholder=pessoa?'the man walks through a busy street market at sunset, talking and smiling, handheld camera'
      :'slow dolly through an empty school hallway at night, neon light, cinematic';
    if(pessoa&&!fotos.length)addFoto(playhead());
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
    const box=$('cena-quadro-box');box.hidden=!usaQuadro();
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
  $('cena-modelo').onchange=()=>{montarForm();};
  $('cena-usar').onchange=()=>{mostrarQuadro();};

  // ── fotos da pessoa: pontos do vídeo principal ──
  let fotos=[];
  function addFoto(t){
    const m=modelo(),em=Math.round(t*1000)/1000;
    if(fotos.includes(em)){status('Esse momento já está nas fotos.');return;}
    if(m&&fotos.length>=m.maxFotos){status('No máximo '+m.maxFotos+' fotos da pessoa.');return;}
    fotos.push(em);fotos.sort((a,b)=>a-b);semPreco();desenharFotos();
  }
  function desenharFotos(){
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
      if(!fotos.length){status('Adicione pelo menos um quadro em que o rosto apareça.');return;}
      if(!campos.autorizado){status('Só dá para pôr em cena você ou quem autorizou. Marque a confirmação.');$('cena-autorizo').focus();return;}
    }
    semPreco();setOcupado(true);
    status(m.quadro==='pessoa'?'Enviando '+fotos.length+(fotos.length>1?' quadros':' quadro')+' da pessoa e pedindo o preço...'
      :usaQuadro()?'Enviando o quadro e pedindo o preço...':'Pedindo o preço...');
    try{
      const r=await post('/api/higgsfield/estimar',{modelo:m.id,campos,t:usaQuadro()?quadroEm:undefined});
      orcamento={...r,nome:m.nome};
      const c=r.corpo||{},partes=[m.nome,c.duration+' s',c.resolution,c.aspect_ratio,m.quadro==='pessoa'?fotos.length+(fotos.length>1?' fotos':' foto'):'',(c.generate_audio||c.sound==='on')?'com som':'sem som'].filter(Boolean);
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
    if(b.dataset.por)return porNaTimeline(p);
    b.disabled=true;
    try{
      const r=await post(b.dataset.cancelar?'/api/higgsfield/cancelar':'/api/higgsfield/baixar',{id});
      Object.assign(p,r);desenharLista();vigiar();
      status(b.dataset.cancelar?'Cancelada. Não é cobrada.':'Baixando de novo...');
    }catch(err){status(err.message);b.disabled=false;}
  });

  function porNaTimeline(p){
    const s=NLE.sm.getState();
    const d=Number(p.baseDurationSec)||Number(p.duracao)||5;
    const ini=Math.round(playhead()*1000)/1000,fim=Math.round((ini+d)*1000)/1000;
    NLE.sm.pushUndo();
    const track=trilhaBroll(s.tracks,ini,fim,s.selectedTrackId);
    const clip={id:'b-hf'+Math.random().toString(36).slice(2,8),src:p.src,label:p.label||'Higgsfield',
      startSec:ini,endSec:fim,srcStart:0,baseDurationSec:d};
    track.clips.push(clip);track.clips.sort((a,b)=>a.startSec-b.startSec);
    if(!s.availableBrolls)s.availableBrolls=[];
    if(!s.availableBrolls.includes(p.src))s.availableBrolls.push(p.src);
    NLE.sm.dispatch('SELECT_CLIP',clip.id);NLE.sm.dispatch('SELECT_TRACK',track.id);
    NLE.renderer.buildTrackDOM();NLE.renderer.renderAll();NLE.sm.notify?.();NLE.renderProperties();NLE.syncPlayerFromState();NLE.resizeTimeline?.();
    status('Cena em '+track.name+', de '+ini.toFixed(1)+' a '+fim.toFixed(1)+' s. Alterações ainda não salvas.');
    NLE.showToast('Cena na timeline. Save para salvar; Ctrl+Z para desfazer.');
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
        $('cena-direcao-campos').innerHTML=Object.entries(r.direcao).map(([k,ops])=>
          '<label>'+esc(ROTULO[k]||k)+'<select data-campo="'+esc(k)+'" aria-label="'+esc(ROTULO[k]||k)+'"><option value="">o modelo escolhe</option>'+
          ops.map(o=>'<option value="'+esc(o)+'">'+esc(o.replace(/-/g,' '))+'</option>').join('')+'</select></label>').join('');
      }
      montarForm();mostrarChave();desenharLista();vigiar();
    }catch(e){status(e.message);}
  }

  NLE.cena={mount(host){
    if(!host)return;
    if(!host.contains(panel))host.append(panel);
    if(!ocupado){
      if(!orcamento)quadroEm=null;
      carregar();
    }
  }};
})();
