// The monitor gets a transient stack. Only Apply or a layer edit touches the timeline.
window.KlipeLutBrowser=(()=>{
  const stack=window.KlipeLutStack;
  const label=k=>k.replace(/^User_(.*)_[a-f0-9]{12}$/,'$1').replaceAll('_',' ');
  const keyOK=k=>/^[\w-]+$/.test(k);
  const group=k=>!stack.shared(k)?'Projeto':/^KLlib_(Chroma_|Natural$|Calido$|Suave$|Contraste$|HLG_)/.test(k)?'Câmera':'Acabamento';
  function mount({root,player,getClip,clips,sync,notice}){
    const host=root.querySelector('.kc-gallery'), $=s=>host.querySelector(s);
    const pane=document.createElement('div');
    pane.className='klb';
    pane.innerHTML='<header><strong>Biblioteca de LUTs</strong><button class="klb-import">+ Importar .cube</button><input type="file" accept=".cube" hidden></header>'+
      '<div class="klb-tools"><input type="search" aria-label="Buscar LUT" placeholder="Buscar LUT…"><select aria-label="Filtrar LUTs"><option value="">Todas</option><option>Projeto</option><option>Acabamento</option><option>Câmera</option></select></div>'+
      '<div class="klb-grid"></div><footer><span role="status">Carregando LUTs…</span></footer>';
    host.append(pane);
    const grid=$('.klb-grid'),status=$('.klb footer span'),q=$('.klb input[type=search]'),filter=$('.klb select'),file=$('.klb input[type=file]');
    const worker=new Worker('/klipe-lut-thumbs.js?v=1'),pending=new Map(),visible=new Set();
    let uid=0,disposed=false,chosen='',over='',epoch=0,scope='clip',mix=100,active=null,prevClip,previewTimer;
    let catalog=new Map(),scroll=0,cacheTime=-1;
    const state=()=>NLE.sm.getState(), current=()=>getClip()===active&&active&&!disposed&&root.classList.contains('kc-lut-open');
    function tip(s){status.textContent=s;status.title=s}
    const idle=()=>tip((grid.childElementCount===catalog.size?'':grid.childElementCount+' de ')+catalog.size+' LUTs · Passe o mouse para comparar');
    function stop(){
      ++epoch;clearTimeout(previewTimer);over='';
      if(player.previewLut){player.previewLut=null;player.desenhar()}
      if(catalog.size)idle();
    }
    function next(c,key){
      const list=stack.layers(c).map(l=>({...l}));
      const idx=list.findIndex(l=>l.key===key);
      const n={key,mix,enabled:true};
      if(idx<0)list.push(n);else list[idx]={...list[idx],...n};
      return list;
    }
    function preview(key,delay=0){
      stop();
      if(!key||!current())return;
      if(player.bypassColor||player.bypassLuts){tip('Volte à imagem corrigida para testar');return}
      const c=active,id=epoch;
      over=key;
      previewTimer=setTimeout(async()=>{
        try{
          const layers=next(c,key);
          if(layers.length>stack.limit)throw Error('Máximo de 6 LUTs por clipe');
          tip('Carregando '+catalog.get(key)+'…');
          await player.prepareLut(key);
          if(id!==epoch||!current()||active!==c)return;
          player.previewLut={start:c.startSec,end:c.endSec,layers};
          player.desenhar();tip('Prévia · '+catalog.get(key)+' · '+mix+'%');
        }catch(e){if(epoch===id)tip(e.message)}
      },delay);
    }
    const frame=document.createElement('canvas');frame.width=192;frame.height=108;
    const ctx=frame.getContext('2d',{willReadFrequently:true});
    function thumb(tile){
      if(!current()||!tile.isConnected||tile.dataset.sent)return;
      const v=player.video;
      if(!v?.videoWidth||v.seeking||v.readyState<2)return;
      if(cacheTime!==v.currentTime){
        const w=Math.min(v.videoWidth,v.videoHeight*16/9),h=w*9/16;
        ctx.drawImage(v,(v.videoWidth-w)/2,Math.max(0,(v.videoHeight-h)*.33),w,h,0,0,192,108);
        cacheTime=v.currentTime;
      }
      const pixels=ctx.getImageData(0,0,192,108).data;
      const id=++uid;pending.set(id,tile);tile.dataset.sent=String(id);
      const urls=stack.urls(player.cfg.videoSrc,tile.dataset.key);
      worker.postMessage({id,url:urls[0],fallback:urls[1],pixels},[pixels.buffer]);
    }
    const io=new IntersectionObserver(events=>{
      for(const e of events){
        if(e.isIntersecting){visible.add(e.target);thumb(e.target)}else visible.delete(e.target);
      }
    },{root:grid,rootMargin:'45px'});
    worker.onmessage=({data})=>{
      const tile=pending.get(data.id);pending.delete(data.id);
      if(!tile?.isConnected||tile.dataset.sent!==String(data.id))return;
      if(data.error){tile.title+=' · Miniatura indisponível';return}
      tile.querySelector('canvas').getContext('2d').putImageData(new ImageData(data.pixels,192,108),0,0);
    };
    function refresh(){
      if(!current()||player.video?.seeking||player.video?.readyState<2)return;
      if(active===prevClip&&Math.abs(player.video.currentTime-cacheTime)<.5)return;
      prevClip=active;
      for(const tile of grid.children)delete tile.dataset.sent;
      for(const tile of visible)thumb(tile);
    }
    const redraw=()=>{if(!player.tocando)refresh()};
    player.video.addEventListener('seeked',redraw);player.video.addEventListener('pause',redraw);
    function mark(){
      const used=stack.layers(active);
      for(const el of grid.children){
        el.setAttribute('aria-pressed',String(el.dataset.key===chosen));
        el.classList.toggle('klb-used',used.some(x=>x.key===el.dataset.key&&x.enabled!==false));
      }
    }
    function drawTiles(){
      stop();io.disconnect();pending.clear();visible.clear();grid.replaceChildren();
      const norm=s=>s.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[_ -]/g,'');
      for(const [key,name] of catalog){
        if(filter.value&&filter.value!==group(key)||!norm(name+' '+key).includes(norm(q.value)))continue;
        const b=document.createElement('button');
        b.type='button';b.dataset.key=key;b.title=name+' · '+group(key)+'\n'+key;
        b.innerHTML='<canvas width="192" height="108"></canvas><span></span><small></small>';
        b.querySelector('span').textContent=name;b.querySelector('small').textContent=group(key);
        b.onpointerenter=()=>preview(key,75);
        b.onpointerleave=()=>{if(over===key&&chosen!==key)preview(chosen)};
        b.onfocus=()=>{if(b.matches(':focus-visible'))preview(key)};
        b.onblur=()=>{if(over===key&&chosen!==key)preview(chosen)};
        b.onclick=()=>{
          chosen=key;mark();panel();preview(key);
        };
        grid.append(b);io.observe(b);
      }
      mark();grid.scrollTop=scroll;
      if(!grid.children.length)tip('Nenhuma LUT encontrada');else idle();
    }
    async function load(){
      try{
        const [lib,local]=await Promise.all([fetch('/klipe_lut_library/catalog.json').then(r=>r.json()),fetch('/api/color/luts').then(r=>r.ok?r.json():{keys:[]})]);
        if(disposed)return;
        const profiles=state().cameraLuts||{};
        catalog=new Map();
        for(const k of new Set([...Object.keys(profiles),...local.keys]))
          if(keyOK(k)&&!stack.shared(k))catalog.set(k,profiles[k]||label(k));
        for(const category of ['Acabamento','Câmera'])
          for(const [k,name] of Object.entries(lib))if(stack.shared(k)&&group(k)===category)catalog.set(k,name);
        drawTiles();if(current())panel();
      }catch{tip('Falha ao carregar a biblioteca')}
    }
    const targets=()=>scope==='camera'&&active.cameraGroup?clips().filter(c=>c.cameraGroup===active.cameraGroup):[active];
    function put(c,layers){
      c.lutLayers=layers;c.cameraLut=layers[0]?.enabled===false?'':layers[0]?.key||'';c.lutMix=layers[0]?.mix??100;
    }
    async function apply(){
      if(!chosen||!current())return;
      const key=chosen,c=active,groupId=scope;
      stop();
      try{
        await player.prepareLut(key);
        if(!current()||active!==c||key!==chosen||scope!==groupId)return;
        const list=targets(),sets=list.map(a=>next(a,key));
        if(sets.some(s=>s.length>stack.limit))return notice('Um dos clipes já tem seis LUTs.');
        NLE.sm.pushUndo(['cameraLuts']);
        if(!stack.shared(key))state().cameraLuts={...state().cameraLuts,[key]:catalog.get(key)};
        list.forEach((t,i)=>put(t,sets[i]));
        player.bypassLuts=false;chosen='';scope='clip';sync();
        notice('LUT aplicada em '+list.length+(list.length===1?' clipe':' clipes')+' · Ctrl+Z para desfazer');
      }catch(e){notice(e.message)}
    }
    function panel(){
      if(!current())return;
      const el=root.querySelector('#kc-extra'),layers=stack.layers(active);
      el.innerHTML='<div class="klb-panel"><div class="klb-line"><strong></strong><button class="klb-clear">Limpar escolha</button></div>'+
      '<label><span>Intensidade</span><input type="range" aria-label="Intensidade da prévia" min="0" max="100"><output></output></label>'+
      '<div class="klb-line"><select aria-label="Aplicar LUT em"></select><button class="klb-apply">Aplicar LUT</button></div>'+
      '<div class="klb-stack"></div></div>';
      const controls=el.firstChild, sel=controls.querySelector('select'),amount=controls.querySelector('input');
      controls.querySelector('strong').textContent=chosen?catalog.get(chosen):'Escolha uma LUT na biblioteca';
      const clear=controls.querySelector('.klb-clear');clear.hidden=!chosen;
      clear.onclick=()=>{stop();chosen='';scope='clip';mark();panel()};
      sel.add(new Option('Clipe atual','clip'));
      if(active.cameraGroup){
        const count=clips().filter(c=>c.cameraGroup===active.cameraGroup).length;
        sel.add(new Option('Câmera '+(active.cameraGrade?.name||'atual')+' · '+count+(count===1?' plano':' planos'),'camera'));
      }else scope='clip';
      sel.value=scope;sel.onchange=()=>{scope=sel.value};
      const ok=controls.querySelector('.klb-apply');ok.disabled=!chosen;ok.onclick=apply;
      amount.value=mix;amount.nextSibling.textContent=mix+'%';
      amount.oninput=()=>{mix=+amount.value;amount.nextSibling.textContent=mix+'%';preview(chosen)};
      const box=controls.querySelector('.klb-stack');
      box.textContent=layers.length?'Camadas do clipe · '+layers.length+'/6':'Nenhuma LUT aplicada neste clipe';
      layers.forEach((layer,i)=>{
        const row=document.createElement('div');
        row.innerHTML='<button></button><b></b><input type="range" min="0" max="100"><output></output><button>×</button>';
        const [toggle,name,level,out,del]=row.children;
        name.textContent=name.title=catalog.get(layer.key)||layer.key||'Vazia';
        toggle.textContent=layer.enabled===false?'○':'●';
        toggle.title=(layer.enabled===false?'Ativar ':'Desativar ')+name.textContent;
        del.title='Remover '+name.textContent;
        level.value=layer.mix??100;out.textContent=level.value+'%';level.setAttribute('aria-label','Intensidade de '+name.textContent);
        let gesture=false;
        const edit=(change,redraw=true)=>{
          if(!current())return;
          stop();
          if(!gesture)NLE.sm.pushUndo();
          const arr=stack.layers(active).map(n=>({...n}));change(arr);put(active,arr);sync(redraw);
        };
        toggle.onclick=()=>edit(a=>a[i].enabled=a[i].enabled===false);
        del.onclick=()=>edit(a=>a.splice(i,1));
        level.oninput=()=>{edit(a=>a[i].mix=+level.value,false);gesture=true;out.textContent=level.value+'%'};
        level.onchange=level.onblur=()=>{gesture=false};
        box.append(row);
      });

    }

    q.oninput=filter.onchange=()=>{scroll=0;chosen='';scope='clip';drawTiles();panel()};
    pane.onkeydown=e=>{
      if(e.key==='Escape'){e.preventDefault();stop();chosen='';scope='clip';q.value='';drawTiles();panel()}
      if(e.target===q||e.target===filter||(!e.metaKey&&!e.ctrlKey))e.stopPropagation();
    };
    $('.klb-import').onclick=()=>file.click();
    file.onchange=async()=>{
      const f=file.files[0];file.value='';if(!f)return;
      if(f.size>16*1024*1024)return notice('O limite por LUT é 16 MB.');
      try{
        const r=await fetch('/api/color/luts?name='+encodeURIComponent(f.name),{method:'POST',headers:{'Content-Type':'application/octet-stream','X-Klipe-Cube':'1'},body:f});
        const result=await r.json();
        if(!r.ok)throw Error(result.error);
        if(disposed)return;
        chosen=result.key;filter.value='Projeto';q.value='';scope='clip';scroll=0;await load();
        [...grid.children].find(b=>b.dataset.key===chosen)?.scrollIntoView({block:'nearest'});
        notice('LUT importada no projeto. Clique em Aplicar LUT para usá-la.');
      }catch(e){notice(e.message)}
    };
    return {
      show(c){
        if(active!==c){chosen='';scope='clip';stop();active=c}
        if(!root.classList.contains('kc-lut-open')){
          root.classList.add('kc-lut-open');root.classList.remove('kc-hide-gallery');
          root.querySelector('[data-act=gallery]').setAttribute('aria-pressed','false');
        }
        mark();panel();if(!catalog.size)load();else refresh();
      },
      hide(){stop();chosen='';scope='clip';root.classList.remove('kc-lut-open')},
      destroy(){disposed=true;stop();io.disconnect();worker.terminate();pane.remove();player.video.removeEventListener('seeked',redraw);player.video.removeEventListener('pause',redraw)}
    };
  }
  return {mount};
})();
