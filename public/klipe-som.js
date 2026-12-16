// Painel "Som" das Ferramentas de IA: cria efeito, musica e narracao no
// proprio computador e poe na timeline. Os arquivos sao gravados DENTRO do
// projeto (projects/<slug>/audio/) pelo servidor (som-api.js).
//
// Nada daqui salva o projeto: a timeline muda com Ctrl+Z disponivel e o
// projeto so grava quando a pessoa aperta Save, como todo o resto do editor.
(function(){
  'use strict';

  // Numeros puros, testaveis sem navegador (tests/som-api.test.cjs).
  function planoDrop(inicio, segundos, dropVideo, riserSeg){
    if(dropVideo===null||dropVideo===undefined||dropVideo==='')return null;
    const rel=Number(dropVideo)-Number(inicio);
    if(!Number.isFinite(rel)||rel<2||rel>Number(segundos)-3)
      throw Error('O drop precisa cair entre '+(Number(inicio)+2).toFixed(1)+' s e '+(Number(inicio)+Number(segundos)-3).toFixed(1)+' s do video.');
    const riser=Math.min(Number(riserSeg)||2.2,rel);
    return {rel:Math.round(rel*1000)/1000,riserEm:Math.round((Number(dropVideo)-riser)*1000)/1000,riserSeg:riser,impactoEm:Number(dropVideo)};
  }
  // Cada clipe vai para a primeira trilha do tipo que esteja LIVRE naquele
  // trecho (a selecionada primeiro). Sem trilha livre, nasce uma nova — clipe
  // em cima de clipe toca no render, mas some na timeline e ninguem seleciona.
  // Narracao usa as trilhas "Narracao" (tipo sfx: entra na mixagem do render
  // como qualquer efeito, a volume cheio). Tudo numa so entrada do Ctrl+Z.
  function trilhaLivre(tracks,tipo,narracao,ini,fim,selecionada){
    const livre=t=>!t.locked&&!t.clips.some(c=>c.startSec<fim-1e-3&&c.endSec>ini+1e-3);
    const doTipo=tracks.filter(t=>t.type===tipo&&(narracao?/^Narração/.test(t.name||''):!/^Narração/.test(t.name||'')));
    const sel=doTipo.find(t=>t.id===selecionada);
    const achada=(sel&&livre(sel))?sel:doTipo.find(livre);
    if(achada)return achada;
    const base=narracao?'Narração':(tipo==='music'?'Música':'SFX');
    const nova={id:'track-'+(narracao?'narracao':tipo)+'-'+crypto.randomUUID(),type:tipo,
      name:doTipo.length?base+' '+(doTipo.length+1):base,visible:true,muted:false,locked:false,clips:[]};
    tracks.push(nova);return nova;
  }
  if(typeof module==='object'&&module.exports){module.exports={planoDrop,trilhaLivre};return;}

  // Medidas de 2026-12 (Whisper transcrevendo cada voz em portugues):
  // eric e ryan sairam sem erro; as outras trocam uma palavra.
  const VOZES=[['eric','Eric — masculina, a mais clara em português'],['ryan','Ryan — masculina, clara'],
    ['aiden','Aiden — masculina'],['dylan','Dylan — masculina, mais solta'],['uncle_fu','Uncle Fu — masculina, grave'],
    ['serena','Serena — feminina'],['vivian','Vivian — feminina'],['ono_anna','Ono Anna — feminina'],['sohee','Sohee — feminina']];
  const esc=t=>String(t).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));

  let estado=null,ocupado=false;
  const pronto={efeito:null,musica:null,narracao:null};
  const panel=document.createElement('section');panel.id='som-panel';panel.setAttribute('aria-label','Som');
  panel.innerHTML=
    '<div class="som-seg" role="tablist">'+
      '<button type="button" role="tab" data-som="efeito" aria-selected="true">Efeito</button>'+
      '<button type="button" role="tab" data-som="musica" aria-selected="false">Música</button>'+
      '<button type="button" role="tab" data-som="narracao" aria-selected="false">Narração</button></div>'+

    '<div class="som-sec" data-sec="efeito">'+
      '<p class="som-nota">Sintetizado aqui mesmo, sem modelo e sem placa. Sai na hora.</p>'+
      '<label>Som<select id="som-receita"></select></label>'+
      '<div class="som-dupla"><label>Duração (s)<input id="som-ef-seg" type="number" min="0.05" max="30" step="0.05"></label>'+
      '<label>Variação<span class="som-linha"><input id="som-ef-semente" type="number" min="0" step="1" value="7"><button type="button" id="som-ef-outra" title="Outra variação do mesmo som">↻</button></span></label></div>'+
      '<footer><button type="button" id="som-ef-criar">Criar</button></footer>'+
      '<audio id="som-ef-ouvir" controls hidden></audio>'+
      '<footer><button type="button" class="som-por" id="som-ef-por" disabled>Pôr na timeline no cursor</button></footer></div>'+

    '<div class="som-sec" data-sec="musica" hidden>'+
      '<div class="som-falta" id="som-mu-falta" hidden></div>'+
      '<label>Clima da trilha<textarea id="som-mu-desc" rows="3" maxlength="500" placeholder="dark cinematic electronic, synth bass, tense"></textarea></label>'+
      '<p class="som-nota">Em inglês o modelo entende melhor: estilo, instrumentos, clima. Sai sempre instrumental.</p>'+
      '<div class="som-dupla"><label>Começa em (s do vídeo)<input id="som-mu-ini" type="number" min="0" step="0.1"></label>'+
      '<label>Duração (s)<input id="som-mu-seg" type="number" min="10" max="240" step="1" value="30"></label></div>'+
      '<label class="som-check"><input id="som-mu-temdrop" type="checkbox"> Drop num segundo exato</label>'+
      '<div class="som-dupla" id="som-mu-dropbox" hidden><label>Drop em (s do vídeo)<input id="som-mu-drop" type="number" min="0" step="0.1"></label>'+
      '<label class="som-check som-baixo"><input id="som-mu-fx" type="checkbox" checked> Riser + impacto no drop</label></div>'+
      '<div class="som-dupla"><label>BPM (opcional)<input id="som-mu-bpm" type="number" min="40" max="220" step="1"></label>'+
      '<label>Variação (opcional)<input id="som-mu-semente" type="number" min="0" step="1"></label></div>'+
      '<footer><button type="button" id="som-mu-criar">Compor</button></footer>'+
      '<audio id="som-mu-ouvir" controls hidden></audio>'+
      '<footer><button type="button" class="som-por" id="som-mu-por" disabled>Pôr na timeline</button></footer></div>'+

    '<div class="som-sec" data-sec="narracao" hidden>'+
      '<div class="som-falta" id="som-na-falta" hidden></div>'+
      '<label>Texto<textarea id="som-na-texto" rows="5" maxlength="2000" placeholder="O que a narração vai falar."></textarea></label>'+
      '<fieldset><legend>Voz</legend>'+
        '<label class="som-check"><input type="radio" name="som-na-modo" value="pronta" checked> Voz pronta</label>'+
        '<label class="som-check"><input type="radio" name="som-na-modo" value="clone"> Minha voz (clonada de uma gravação)</label></fieldset>'+
      '<div id="som-na-pronta"><label>Qual<select id="som-na-voz">'+VOZES.map(([v,n])=>'<option value="'+v+'">'+esc(n)+'</option>').join('')+'</select></label>'+
        '<p class="som-nota">Nenhuma é nativa de português: falam com sotaque leve. A sua voz clonada soa natural.</p></div>'+
      '<div id="som-na-clone" hidden>'+
        '<label>Gravação de referência<select id="som-na-ref"></select></label>'+
        '<div class="som-dupla"><label>A partir de (s)<input id="som-na-refini" type="number" min="0" step="0.1" value="0"></label>'+
        '<p class="som-nota som-baixo">Usa até 15 s a partir daí. De 5 a 10 s de fala limpa bastam.</p></div>'+
        '<label>O que é falado nesse trecho, palavra por palavra<textarea id="som-na-reftexto" rows="2" maxlength="500"></textarea></label>'+
        '<label class="som-check"><input id="som-na-autorizo" type="checkbox"> A voz é minha, ou tenho autorização de quem fala.</label></div>'+
      '<footer><button type="button" id="som-na-criar">Narrar</button></footer>'+
      '<progress id="som-na-prog" max="1" value="0" hidden></progress>'+
      '<audio id="som-na-ouvir" controls hidden></audio>'+
      '<footer><button type="button" class="som-por" id="som-na-por" disabled>Pôr na timeline no cursor</button></footer></div>'+

    '<p id="som-status" role="status" aria-live="polite"></p>';

  const $=id=>panel.querySelector('#'+id);
  const status=t=>{$('som-status').textContent=t;};
  const playhead=()=>Math.max(0,Number(NLE.sm.getState().playhead)||0);

  async function json(url,options){
    const r=await fetch(url,options);let d={};try{d=await r.json();}catch{}
    if(!r.ok)throw Error(d.error||'Falha ao gerar o som.');return d;
  }
  const post=(url,body)=>json(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});

  async function esperar(job,rotulo,prog){
    const t0=Date.now();
    for(;;){
      await new Promise(r=>setTimeout(r,1000));
      const j=await json('/api/som/job?id='+encodeURIComponent(job.id));
      if(j.status==='error')throw Error(j.error);
      if(j.status==='done')return j.result;
      if(prog&&Number.isFinite(j.progresso)){prog.hidden=false;prog.value=j.progresso;}
      status(rotulo+' '+Math.round((Date.now()-t0)/1000)+' s');
    }
  }

  function setOcupado(v){
    ocupado=v;
    for(const b of panel.querySelectorAll('button[id$="-criar"]'))
      b.disabled=v||(b.id==='som-mu-criar'&&!estado?.musica?.instalada)||(b.id==='som-na-criar'&&!estado?.voz?.instalada);
    for(const k of Object.keys(pronto))$('som-'+{efeito:'ef',musica:'mu',narracao:'na'}[k]+'-por').disabled=v||!pronto[k];
  }
  function ouvir(id,clip){const a=$(id);a.src='/'+clip.src;a.hidden=false;a.load();}

  // ── seções ──
  for(const b of panel.querySelectorAll('[data-som]'))b.onclick=()=>{
    for(const o of panel.querySelectorAll('[data-som]'))o.setAttribute('aria-selected',String(o===b));
    for(const s of panel.querySelectorAll('.som-sec'))s.hidden=s.dataset.sec!==b.dataset.som;
    // A trilha comeca onde o cursor esta AGORA, nao onde estava quando o painel abriu.
    if(b.dataset.som==='musica'&&!pronto.musica&&!ocupado)$('som-mu-ini').value=playhead().toFixed(1);
    status('');
  };

  // ── efeito ──
  $('som-receita').onchange=()=>{const r=estado?.receitas?.[$('som-receita').value];if(r)$('som-ef-seg').value=r.segundos;};
  $('som-ef-outra').onclick=()=>{$('som-ef-semente').value=Math.floor(Math.random()*100000);$('som-ef-criar').click();};
  $('som-ef-criar').onclick=async()=>{
    if(ocupado)return;setOcupado(true);status('Criando...');
    try{
      const r=await post('/api/som/efeito',{receita:$('som-receita').value,segundos:Number($('som-ef-seg').value),semente:Number($('som-ef-semente').value)});
      pronto.efeito=r;ouvir('som-ef-ouvir',r.clip);status('Pronto: '+r.clip.baseDurationSec.toFixed(2)+' s. Ouça e ponha na timeline.');
    }catch(e){status(e.message);}finally{setOcupado(false);}
  };
  $('som-ef-por').onclick=()=>{if(pronto.efeito)porNaTimeline([{tipo:'sfx',clip:pronto.efeito.clip,em:playhead(),volume:0.7}],'Efeito na timeline.');};

  // ── música ──
  $('som-mu-temdrop').onchange=()=>{
    $('som-mu-dropbox').hidden=!$('som-mu-temdrop').checked;
    if($('som-mu-temdrop').checked&&!$('som-mu-drop').value)
      $('som-mu-drop').value=(Number($('som-mu-ini').value||0)+Math.min(Number($('som-mu-seg').value||30)*0.5,20)).toFixed(1);
  };
  $('som-mu-criar').onclick=async()=>{
    if(ocupado)return;
    try{
      const inicio=Number($('som-mu-ini').value)||0,segundos=Number($('som-mu-seg').value);
      const drop=$('som-mu-temdrop').checked?planoDrop(inicio,segundos,$('som-mu-drop').value,estado?.receitas?.riser?.segundos):null;
      const corpo={descricao:$('som-mu-desc').value.trim(),segundos};
      if(!corpo.descricao){status('Descreva o clima da trilha.');return;}
      if(drop)corpo.drop=drop.rel;
      if($('som-mu-bpm').value)corpo.bpm=Number($('som-mu-bpm').value);
      if($('som-mu-semente').value)corpo.semente=Number($('som-mu-semente').value);
      setOcupado(true);pronto.musica=null;status('Compondo...');
      const r=await esperar(await post('/api/som/musica',corpo),'Compondo (uns 20 s numa RTX 5070)...');
      pronto.musica={...r,inicio,drop,fx:$('som-mu-fx').checked};
      ouvir('som-mu-ouvir',r.clip);
      const i=r.info||{},salto=i.salto_drop?' Drop: grave sobe '+i.salto_drop.grave_db+' dB.':'';
      status('Pronta em '+(i.geracao_s??'?')+' s (variação '+i.semente+').'+salto+' Ouça e ponha na timeline.');
    }catch(e){status(e.message);}finally{setOcupado(false);}
  };
  $('som-mu-por').onclick=async()=>{
    const m=pronto.musica;if(!m||ocupado)return;
    const itens=[{tipo:'music',clip:m.clip,em:m.inicio,volume:0.1}];
    if(m.drop&&m.fx){
      setOcupado(true);status('Criando riser e impacto...');
      try{
        const riser=await post('/api/som/efeito',{receita:'riser',segundos:m.drop.riserSeg});
        const imp=await post('/api/som/efeito',{receita:'impacto'});
        itens.push({tipo:'sfx',clip:riser.clip,em:m.drop.riserEm,volume:0.6},{tipo:'sfx',clip:imp.clip,em:m.drop.impactoEm,volume:0.8});
      }catch(e){status(e.message);setOcupado(false);return;}
      setOcupado(false);
    }
    porNaTimeline(itens,itens.length>1?'Música, riser e impacto na timeline.':'Música na timeline.');
  };

  // ── narração ──
  for(const r of panel.querySelectorAll('input[name="som-na-modo"]'))r.onchange=()=>{
    const clone=modo()==='clone';$('som-na-clone').hidden=!clone;$('som-na-pronta').hidden=clone;
    if(clone)carregarReferencias();
  };
  const modo=()=>panel.querySelector('input[name="som-na-modo"]:checked').value;
  async function carregarReferencias(){
    try{
      const {arquivos}=await json('/api/som/referencias');
      const sel=$('som-na-ref'),antes=sel.value;
      sel.innerHTML=arquivos.length?arquivos.map(a=>'<option value="'+esc(a.src)+'">'+esc(a.nome)+'</option>').join('')
        :'<option value="">Nenhum áudio no projeto. Grave um com o gravador do Klipe.</option>';
      if(arquivos.some(a=>a.src===antes))sel.value=antes;
    }catch(e){status(e.message);}
  }
  $('som-na-criar').onclick=async()=>{
    if(ocupado)return;
    const corpo={texto:$('som-na-texto').value.trim(),modo:modo()};
    if(!corpo.texto){status('Escreva o texto da narração.');return;}
    if(corpo.modo==='clone'){
      Object.assign(corpo,{refSrc:$('som-na-ref').value,refInicio:Number($('som-na-refini').value)||0,
        refTexto:$('som-na-reftexto').value.trim(),autorizado:$('som-na-autorizo').checked});
      if(!corpo.refSrc){status('Escolha a gravação de referência.');return;}
      if(!corpo.refTexto){status('Escreva o que é falado no trecho de referência.');return;}
      if(!corpo.autorizado){status('Só dá para clonar a sua voz ou a de quem autorizou. Marque a confirmação.');return;}
    }else corpo.voz=$('som-na-voz').value;
    setOcupado(true);pronto.narracao=null;$('som-na-prog').value=0;status('Narrando...');
    try{
      const r=await esperar(await post('/api/som/voz',corpo),'Narrando...',$('som-na-prog'));
      pronto.narracao=r;ouvir('som-na-ouvir',r.clip);
      status('Pronta: '+r.clip.baseDurationSec.toFixed(1)+' s de fala em '+(r.info?.geracao_s??'?')+' s. Ouça e ponha na timeline.');
    }catch(e){status(e.message);}finally{$('som-na-prog').hidden=true;setOcupado(false);}
  };
  $('som-na-por').onclick=()=>{if(pronto.narracao)porNaTimeline([{tipo:'narracao',clip:pronto.narracao.clip,em:playhead(),volume:1}],'Narração na timeline.');};

  // ── timeline ──
  function porNaTimeline(itens,msg){
    const s=NLE.sm.getState();NLE.sm.pushUndo();
    let ultimo=null;
    for(const it of itens){
      const tipo=it.tipo==='narracao'?'sfx':it.tipo;
      const d=it.clip.baseDurationSec,em=Math.max(0,Math.round(it.em*1000)/1000);
      const track=trilhaLivre(s.tracks,tipo,it.tipo==='narracao',em,em+d,s.selectedTrackId);
      const clip={id:(tipo==='music'?'mus':'sfx')+Math.random().toString(36).slice(2,8),startSec:em,endSec:Math.round((em+d)*1000)/1000,
        src:it.clip.src,volume:it.volume,srcStart:0,baseDurationSec:d};
      track.clips.push(clip);ultimo={clip,track};
      NLE.mediaLib?.analyzeAudio?.(clip.src).then(a=>{if(a?.peaks){clip.peaks=a.peaks;NLE.renderer.renderAll();}}).catch(()=>{});
    }
    if(ultimo){NLE.sm.dispatch('SELECT_CLIP',ultimo.clip.id);NLE.sm.dispatch('SELECT_TRACK',ultimo.track.id);}
    NLE.renderer.buildTrackDOM();NLE.renderer.renderAll();NLE.sm.notify?.();NLE.renderProperties();NLE.syncPlayerFromState();NLE.resizeTimeline?.();
    status(msg+' Alterações ainda não salvas.');NLE.showToast(msg+' Save para salvar; Ctrl+Z para desfazer.');
  }

  function falta(id,info,nome){
    const el=$(id);el.hidden=!!info?.instalada;
    if(info&&!info.instalada)el.innerHTML='<strong>'+nome+' não está instalada neste computador.</strong><br>'+esc(info.resumo)+
      '<br>Ocupa ~'+info.disco_gb+' GB em disco e usa até ~'+info.vram_gb+' GB da placa enquanto gera. Para instalar, rode na pasta do Klipe:<code>'+esc(info.instalar)+'</code>';
    $(id.replace('-falta','-criar')).disabled=!info?.instalada||ocupado;
  }

  async function carregarEstado(){
    try{
      estado=await json('/api/som/estado');
      const sel=$('som-receita'),antes=sel.value;
      sel.innerHTML=Object.entries(estado.receitas).map(([k,r])=>'<option value="'+esc(k)+'">'+esc(k.replace(/_/g,' '))+' — '+esc(r.descricao)+'</option>').join('');
      if(estado.receitas[antes])sel.value=antes;
      if(!$('som-ef-seg').value)$('som-receita').onchange();
      falta('som-mu-falta',estado.musica,'A música');falta('som-na-falta',estado.voz,'A narração');
    }catch(e){status(e.message);}
  }

  NLE.som={trilhaLivre, narracao:()=>pronto.narracao?.clip, mount(host){
    if(!host)return;
    if(!host.contains(panel))host.append(panel);
    if(!ocupado){
      if(!pronto.musica)$('som-mu-ini').value=playhead().toFixed(1);
      if(!estado||!estado.musica.instalada||!estado.voz.instalada)carregarEstado();
      if(modo()==='clone')carregarReferencias();
    }
  }};
})();
