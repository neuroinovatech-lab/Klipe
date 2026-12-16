(() => {
  const modal=document.createElement('dialog');
  modal.id='kcena';
  modal.innerHTML=`
  <style>
    #kcena{background:#18191e;color:#fafafa;border:1px solid #41434b;border-radius:14px;padding:22px;width:min(680px,90vw);font:13px system-ui}
    #kcena::backdrop{background:#070812b8}
    #kcena h2{font-size:18px;margin:0 0 18px}
    #kcena .painel{display:grid;grid-template-columns:1fr 1fr;gap:22px}
    #kcena label{display:grid;gap:5px;color:#c6c9d0;font-size:12px;margin-bottom:12px}
    #kcena :is(input,textarea,select,button){box-sizing:border-box;color:inherit;background:#26292f;border:1px solid #41434b;border-radius:6px;padding:7px;font:13px system-ui;width:100%}
    #kcena input[type=color]{padding:2px;height:32px}
    #kcena [hidden]{display:none!important}
    #kcena .fontes{background:#20232b;border-radius:10px;padding:12px;margin-bottom:14px}
    #kcena .fontes p{margin:0;color:#c1c7d5;line-height:1.5}
    #kcena .painel>*{min-width:0}
    #kcena select{min-width:0}
    #kcena iframe{display:block;border:0;width:100%;height:100%}
    #kcena .frame{align-self:center;justify-self:center;max-height:340px;max-width:100%;width:100%;overflow:hidden;border-radius:7px}
    #kcena .row{display:flex;gap:12px}
    #kcena .row>*{flex:1;min-width:0}
    #kcena output{display:block;min-height:22px;color:#bbbfc7;margin:6px 0}
    #kcena button{cursor:pointer;font-weight:600}
    #kcena button[type=submit]{background:#ff995e;color:#18191e}
    #kcena button:disabled{opacity:.55;cursor:wait}
  </style>
  <form><h2>Nova cena HTML</h2><div class="painel"><div>
    <div class="row"><label>Movimento<select name="tipo"><optgroup label="Texto"><option value="subir">Subir</option><option value="aproximar">Aproximar</option><option value="palavras">Palavra a palavra</option><option value="perspectiva">Perspectiva</option><option value="revelar">Revelar</option></optgroup>
      <optgroup label="GSAP · Tipografia">
        <option value="gs-salto">Salto elástico</option><option value="gs-cascata">Cascata</option>
        <option value="gs-giro">Giro em perspectiva</option><option value="gs-foco">Foco</option><option value="gs-trilho">Trilhos opostos</option>
      </optgroup>
      <optgroup label="Lottie · Vetores">
        <option value="lt-anel">Arcos</option><option value="lt-flor">Rosácea</option><option value="lt-raios">Raios</option>
      </optgroup>
      <optgroup label="Three.js · 3D">
        <option value="orbita">Órbita</option><option value="3d-no">Nó metálico</option><option value="3d-helice">Dupla hélice</option>
        <option value="3d-blocos">Blocos suspensos</option><option value="3d-cristal">Cristal</option>
      </optgroup>
      <optgroup label="Shaders · Transições">
        <option value="fx-iris">Íris</option><option value="fx-onda">Onda líquida</option>
        <option value="fx-prisma">Prisma RGB</option><option value="fx-tunel">Túnel</option><option value="fx-cortina">Cortina diagonal</option>
      </optgroup></select></label>
    <label>Segundos<input type="number" name="segundos" min=".25" max="15" step="any" required></label></div>
    <div class="fontes" hidden>
      <label>Vídeo de saída<select id="kc-a"></select></label>
      <label>Início no arquivo (s)<input type="number" id="kc-ta" step="any" min="0" value="0" required></label>
      <label>Vídeo de entrada<select id="kc-b"></select></label>
      <label>Início no arquivo (s)<input type="number" id="kc-tb" step="any" min="0" value="0" required></label>
      <p>Usa os MP4 originais, preenchendo a tela. Posicione o cursor onde a transição começa. O áudio da timeline continua.</p>
    </div><div id="kc-textos">
    <label>Identificação<input name="selo" maxlength="24"></label>
    <label>Título<textarea name="titulo" rows="3" maxlength="100" required></textarea></label>
    <div class="row"><label>Fundo<input name="fundo" type="color"></label><label>Destaque<input name="cor" type="color"></label></div>
  <div class="row"><label>Identidade do projeto<select id="kc-marca"><option value="">Usar cores atuais</option></select></label>
  <label style="display:flex;align-items:center"><input id="kc-fixar" style="width:auto" type="checkbox">Reutilizar selo e cores</label></div>
  </div></div><div class="frame"><iframe title="Prévia da cena"></iframe></div></div>
  <output></output><div class="row"><button type="button">Cancelar</button><button type="submit">Inserir na timeline</button></div></form>`;
  document.body.append(modal);
  const form=modal.querySelector('form'), frame=modal.querySelector('iframe');
  const status=form.querySelector('output'), submit=form.querySelector('[type=submit]');
  const marca=modal.querySelector('#kc-marca'),fixar=modal.querySelector('#kc-fixar');
  const fontes=modal.querySelector('.fontes'),textos=modal.querySelector('#kc-textos');
  const pares=['a','b'].map(id=>[modal.querySelector('#kc-'+id),modal.querySelector('#kc-t'+id)]);
  const shader=()=>form.elements.tipo.value.startsWith('fx-');
  function atualizar(){
    fontes.hidden=!shader();textos.hidden=shader();
    form.elements.titulo.required=!shader();
    for(const [,t] of pares)t.required=shader();
    for(const [,t] of pares)if(!shader())t.value=Math.max(0,t.valueAsNumber||0);
  }
  let fala,seq=0;
  const dados=()=>{
    const d={...Object.fromEntries(new FormData(form)),segundos:form.elements.segundos.valueAsNumber};
    if(shader()){
      d.fontes=pares.map(([v,t])=>({src:v.value,inicio:t.valueAsNumber}));
      if(!d.titulo.trim())d.titulo=form.elements.tipo.selectedOptions[0].text;
    }
    if(fala?.marcas && d.tipo==='palavras' && d.titulo===fala.titulo && d.segundos===fala.segundos)d.marcas=fala.marcas;
    return d;
  };
  const marcas=()=>{try{return JSON.parse(localStorage.getItem('klipe.identidades.v1')||'[]').filter(m=>m?.selo)}catch{return []}};
  marca.onchange=()=>{
    const m=marcas()[Number(marca.value)];
    if(marca.value && m){for(const k of ['selo','fundo','cor'])form.elements[k].value=m[k];preview();}
  };
  let atual,track,inicio,raf,ocupado=false;
  async function preview(){
    atualizar();
    const id=++seq;
    cancelAnimationFrame(raf);
    if(ocupado || !modal.open || !frame.contentWindow.configurar)return;
    const d=dados();
    if(shader()&&d.fontes.some(f=>!f.src||!Number.isFinite(f.inicio)||f.inicio<0)){
      status.textContent='Selecione os vídeos do projeto e os tempos de início.';return;
    }
    if(shader())status.textContent='Transição na faixa de apoio. Use Ctrl+S para salvar.';
    else if(!ocupado)status.textContent=d.marcas?'Sincronizado às palavras.':'A cena fica na faixa de apoio. Use Ctrl+S para salvar.';
    try{await frame.contentWindow.configurar(d)}catch(e){if(id===seq&&!ocupado)status.textContent=e.message;return;}
    if(id!==seq||!modal.open)return;
    const base=performance.now();
    const animar=async agora=>{
      const seconds=d.segundos || 1;
      const fps=NLE.config.fps||30;
      const t=Math.max(0,(agora-base)/1000)%seconds;
      try{await frame.contentWindow.quadro(Math.floor(t*fps)/fps,{seconds,fps});}
      catch(e){if(id===seq&&!ocupado)status.textContent=e.message;return;}
      if(id!==seq||!modal.open)return;
      raf=requestAnimationFrame(animar);
    };
    raf=requestAnimationFrame(animar);
  }
  frame.onload=preview;
  form.oninput=preview;
  modal.onclose=()=>{seq++;cancelAnimationFrame(raf);frame.removeAttribute('src')};
  modal.oncancel=e=>{if(ocupado)e.preventDefault()};
  form.querySelector('[type=button]').onclick=()=>{if(!ocupado)modal.close()};
  modal.onkeydown=e=>e.stopPropagation();
  function abrir(trecho=null){
    if(!NLE.sm || !PROJETO || NLE.shortsPanel._clipMode || NLE._pagina==='cut' ||
       window.KlipeWorkspace.getState().mode!=='edit')
      return NLE.showToast('Abra um projeto no modo Edição.',true);
    const s=NLE.sm.getState();
    track=trecho?null:s.tracks.find(t=>t.type==='broll'&&t.clips.some(c=>c.id===s.selection[0]&&c.cenaHtml));
    atual=track?.clips.find(c=>c.id===s.selection[0]);
    track=track||NLE._getTargetTrack('broll');
    if(!track || track.locked)return NLE.showToast('Escolha uma faixa de apoio desbloqueada.',true);
    inicio=trecho?.inicio??atual?.startSec??s.playhead;
    marca.length=1;fixar.checked=false;
    marcas().forEach((m,i)=>marca.add(new Option(m.selo,String(i))));
    marca.value='';
    const d=atual?.cenaHtml||{titulo:'NO SEU\nRITMO.',selo:'KLIPE',fundo:'#191628',cor:'#ff995e',tipo:'subir',segundos:Math.min(2,Math.floor((s.videoDuration-inicio)*1000)/1000),...s.identidadeCena,...trecho};
    fala=d;
    const videos=new Set([NLE.config.videoSrc,...s.tracks.flatMap(t=>t.clips.map(c=>c.src)),...(d.fontes||[]).map(f=>f.src)]
      .filter(v=>typeof v==='string'&&v.startsWith('projects/'+PROJETO+'/')&&/\.mp4$/i.test(v)));
    pares.forEach(([v,t],i)=>{
      v.replaceChildren();
      for(const src of videos)v.add(new Option(src.split('/').slice(2).join('/'),src));
      v.value=d.fontes?.[i]?.src||Array.from(videos)[i]||Array.from(videos)[0]||'';
      t.value=d.fontes?.[i]?.inicio||0;
    });
    if(d.segundos<.25)return NLE.showToast('Posicione o cursor antes do fim do vídeo.',true);
    for(const [k,v] of Object.entries(d))if(form.elements.namedItem(k)?.matches('input,select,textarea'))form.elements.namedItem(k).value=v;
    const w=NLE.config.width||1920,h=NLE.config.height||1080;
    frame.parentElement.style.aspectRatio=w+'/'+h;
    frame.parentElement.style.width='min(100%, '+340*w/h+'px)';
    form.querySelector('h2').textContent=atual?'Editar cena HTML':'Nova cena HTML';
    submit.textContent=atual?'Atualizar cena':'Inserir na timeline';
    status.textContent=d.marcas?'Movimento sincronizado às palavras. Mudar texto ou duração redistribui o tempo.':'A cena fica na faixa de apoio. Use Ctrl+S para salvar.';
    atualizar();
    if(!frame.hasAttribute('src'))frame.src='/cena-cartela.html';
    modal.showModal();preview();
  };
  window.KlipeCena={abrir};
  form.onsubmit=async e=>{
    e.preventDefault();
    if(ocupado)return;
    const d=dados(),s=NLE.sm.getState();
    const manter=atual && d.segundos===atual.cenaHtml.segundos;
    const fim=manter?atual.endSec:inicio+d.segundos/(atual?.speed||1);
    if(fim>s.videoDuration+.000001){status.textContent='A cena passa do fim do vídeo. Reduza a duração.';return;}
    seq++;cancelAnimationFrame(raf);
    ocupado=submit.disabled=true;
    form.querySelectorAll('input,select,textarea,button').forEach(el=>el.disabled=true);
    status.textContent='Preparando os quadros da cena…';
    try{
      const r=await fetch('/api/cena-html',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(d)});
      const result=await r.json();
      if(!r.ok)throw Error(result.error);
      if(!s.tracks.includes(track)||track.locked||(atual&&!track.clips.includes(atual)))throw Error('A faixa mudou. Abra a cena outra vez.');
      NLE.sm.pushUndo();
      if(fixar.checked&&!shader()){
        const m={selo:d.selo,fundo:d.fundo,cor:d.cor};
        s.identidadeCena=m;
        if(m.selo)try{localStorage.setItem('klipe.identidades.v1',JSON.stringify([m,...marcas().filter(a=>a.selo!==m.selo)].slice(0,50)))}catch{}
      }
      const c=atual||{id:'b'+crypto.randomUUID(),startSec:inicio};
      Object.assign(c,{src:result.src,label:shader()?'Transição · '+form.elements.tipo.selectedOptions[0].text:'HTML · '+d.titulo.replace(/\s+/g,' '),cenaHtml:result.dadosCena,
        baseDurationSec:d.segundos,srcStart:manter?(c.srcStart||0):0,endSec:fim});
      if(!atual)track.clips.push(c);
      NLE.sm.dispatch('SELECT_CLIP',c.id);NLE.sm.dispatch('SELECT_TRACK',track.id);
      NLE.renderer.buildTrackDOM();NLE.renderer.renderAll();NLE.renderProperties();NLE.syncPlayerFromState();
      modal.close();
      NLE.showToast((result.cache?'Cena reutilizada':'Cena pronta')+' · Ctrl+S para salvar');
    }catch(err){status.textContent=err.message}
    finally{ocupado=false;form.querySelectorAll('input,select,textarea,button').forEach(el=>el.disabled=false);}
  };
})();
