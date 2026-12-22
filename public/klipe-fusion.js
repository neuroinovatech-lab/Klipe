// Composição de títulos. Os nós manipulam os próprios campos da timeline.
(()=>{
  'use strict';
  const $=id=>document.getElementById(id),state=()=>NLE.sm.getState();
  const fields={posX:['Posição X',-1920,1920,1,0],posY:['Posição Y',-1080,1080,1,0],scale:['Escala',.05,4,.01,1],rotation:['Rotação',-180,180,.1,0],opacity:['Opacidade',0,1,.01,1]};
  let pane,graph,active=false,chosen,step='transform',gesture,last,raf,prevTracks;
  const layers=()=>state().tracks.filter(t=>t.type==='title').flatMap(t=>t.clips).sort((a,b)=>a.startSec-b.startSec);
  const current=()=>NLE.sm.findClip(chosen);
  const time=t=>KlipeEdit.code(t,state().fps);
  const key=c=>c?.id;
  const text=c=>(c.text||c.opcoes?.klipeVolume?.label||window.KlipeColecao?.cards.find(p=>p.mode===c.opcoes?.klipeVolume?.mode)?.name||c.id||'Título').replace(/\s+/g,' ').slice(0,58);
  function render(){
    NLE.renderer.renderAll();NLE.syncPlayerFromState();NLE.renderProperties();
    NLE.showStatus('Composição alterada · Ctrl+S para salvar');
  }
  function update(prop,value,source){
    const f=current();
    if(!f||f.track.locked||f.clip.locked||f.clip[prop]===value)return;
    if(!gesture||gesture!==source)NLE.sm.pushUndo();
    gesture=source;f.clip[prop]=value;render();
  }
  function choose(c,seek){
    if(!c)return;
    chosen=c.id;gesture=null;
    if(seek){
      NLE.preview.pause();NLE.preview.seekTo(c.startSec+Math.min(.75,(c.endSec-c.startSec)*.55));
      state().selection=[chosen];state().selectedTrackId=current().track.id;
      NLE.renderProperties();NLE.renderer.renderAll();
    }
    inspector();
  }
  const nodes={source:'Vídeo 01',layer:'Título',transform:'Transformar',mask:'Máscara',particles:'Partículas',merge:'Mesclar',out:'Saída'};
  const inputs={transform:['transform'],mask:['mask'],merge:['merge','over'],out:['out']};
  const conn={transform:'layer',merge:'transform',out:'merge'};
  const propsByNode={transform:['posX','posY','scale','rotation'],merge:['opacity'],mask:['mx','my','mw','mh','mAngle'],particles:['count','radius','speed','amount']};
  Object.assign(fields,{mAngle:['Giro da máscara °',-1080,1080,.1,0],mx:['Centro X %',0,100,.1,50],my:['Centro Y %',0,100,.1,50],mw:['Largura %',0,200,.1,90],mh:['Altura %',0,200,.1,90],count:['Quantidade',0,200,1,42],radius:['Raio',.5,24,.1,3],speed:['Velocidade',0,100,1,12],amount:['Intensidade',0,1,.01,.8]});
  const model=c=>c?.opcoes?.klipeVolume?.model;
  const glb=c=>model(c)&&c.opcoes.klipeVolume.version===3;
  const is3D=()=>step==='cam3d'||step==='lamp3d';
  Object.assign(fields,{"camYaw": ["Órbita °", -360, 360, 1, 22], "camPitch": ["Altura °", -90, 90, 1, 10], "camRoll": ["Inclinação °", -180, 180, 1, 0], "camLens": ["Lente mm", 18, 120, 1, 50], "camDist": ["Distância", 3, 14, 0.1, 7], "camSpin": ["Giro °/s", -180, 180, 1, 0], "keyAz": ["Direção °", -180, 180, 1, 42], "keyEl": ["Elevação °", -90, 90, 1, 38], "keyPower": ["Potência", 0, 5, 0.05, 1.8], "lightTemp": ["Tom K", 2400, 10000, 100, 4800], "lightFill": ["Preencher", 0, 3, 0.05, 0.9], "lightRim": ["Recorte", 0, 3, 0.05, 0.7]});
  fields.camAperture=['Abertura',0,1,.01,0];fields.camFocus=['Plano focal',-1,1,.01,0];
  propsByNode.cam3d=["camYaw", "camPitch", "camRoll", "camLens", "camDist", "camSpin", "camAperture", "camFocus"];
  propsByNode.lamp3d=["keyAz", "keyEl", "keyPower", "lightTemp", "lightFill", "lightRim"];
  const dest=k=>k.replace(/^over/,'merge');
  const kind=k=>k.replace(/[2-6]$/,'');
  for(const type of ['transform','mask','merge','particles']){
    for(let i=2;i<=6;i++){
      const id=type+i;
      nodes[id]=nodes[type]+' '+i;
      inputs[id]=(inputs[type]||[]).map(k=>k+i);
      propsByNode[id]=propsByNode[type].map(k=>{fields[k+i]=fields[k];return k+i});
    }
  }
  function removeNode(g,id){
    const net=g.links,suffix=id.slice(-1);
    const base=net[id]||(kind(id)==='merge'?net['over'+suffix]:null);
    for(const k of Object.keys(net))if(net[k]===id){
      if(base)net[k]=base;else delete net[k]
    }
    for(const input of inputs[id]||[])delete net[input];
    for(const k of propsByNode[id]){delete g.keys[k];delete g.values[k]}
    if(kind(id)==='mask')for(const k of ['shape','invert','outline'])delete g[k+suffix];
    if(kind(id)==='particles')delete g['color'+suffix];
    if(g.layout)delete g.layout[id];
    g.extra=KlipeMotion.extra(g).filter(k=>k!==id);
  }
  const links=c=>c?.fusion?.links||conn;
  function reaches(net,target,node,seen=new Set()){
    if(!node||seen.has(node))return false;
    if(target===node)return true;
    seen.add(node);
    return (inputs[node]||[]).some(input=>reaches(net,target,net[input],seen));
  }
  function init(c){
    if(!c.fusion){
      const values={};
      for(const k of ['posX','posY','scale','rotation','opacity']){
        if(c[k]!=null){values[k]=c[k];delete c[k]}
      }
      c.fusion={links:{...conn},values,keys:{}};
    }
    c.fusion.keys??={};c.fusion.values??={};
    return c.fusion;
  }
  function edit(fn){
    const f=current();
    if(!f||f.track.locked||f.clip.locked)return;
    NLE.preview.pause();NLE.sm.pushUndo();
    const g=init(f.clip);fn(g);gesture=null;render();inspector();
  }
  function connect(from,input){
    if(!input||!current())return;
    const net={...links(current().clip)};
    if(from===net[input])return;
    if(from && (from==='out'||from==='source'||!Object.hasOwn(nodes,from)||reaches(net,dest(input),from))){
      NLE.showToast('Ligação circular. Desconecte a entrada antes de inverter a ordem.');return
    }
    if(from)net[input]=from;else delete net[input];
    step=dest(input);edit(g=>g.links=net);
  }
  let cable=null;
  function graphUI(c){
    const net=links(c),grid=graph.querySelector('.kf-grid');
    cable=null;
    const extras=KlipeMotion.extra(c?.fusion||{});
    if(kind(step)!==step&&!extras.includes(step))step='transform';
    grid.classList.toggle('extended',!!extras.length);
    const positions=['source','layer','transform','mask','particles','merge',...extras,'out'];
    if(extras.length){
      const chain=[],seen=new Set();
      const visit=id=>{
        if(!id||seen.has(id)||!positions.includes(id))return;
        seen.add(id);
        for(const port of inputs[id]||[])visit(net[port]);
        chain.push(id);
      };
      visit('out');
      const idle=positions.filter(id=>!seen.has(id));
      positions.splice(0,positions.length,...chain,...idle);
    }
    const cols=Math.max(5,Math.min(8,Math.floor(grid.clientWidth/168))),rows=Math.ceil(positions.length/cols),width=Math.max(590,grid.clientWidth),height=Math.max(rows*78,grid.clientHeight);
    for(const el of grid.querySelectorAll('[data-node]')){
      const id=el.dataset.node,used=id==='source'||reaches(net,id,'out');
      const i=positions.indexOf(id);
      el.style.width=extras.length?Math.min(160,width/cols-26)+'px':'';
      el.hidden=i<0;
      if(el.hidden)continue;
      const custom=c?.fusion?.layout?.[id];
      el.style.left=el.style.top='';
      if(extras.length||custom){
        el.style.left=(custom?Math.max(56,Math.min(width-56,custom[0]*width)):(i%cols+.5)*width/cols)+'px';
        el.style.top=(custom?Math.max(30,Math.min(height-30,custom[1]*height)):(Math.floor(i/cols)+.5)*height/rows)+'px';
      }
      el.classList.toggle('off',!used);
      el.setAttribute('aria-pressed',String(step===id));
      el.querySelector('small').textContent=({source:'Fundo fixo',layer:glb(c)?'Modelo GLB':c?.style==='cena'?'MotionCore':c?.style||'Texto',transform:'Posição · Escala',mask:({rect:'Retângulo',path:'Polígono'})[c?.fusion?.['shape'+id.slice(4)]]||'Elipse',particles:'Emissor 2D',merge:'Base + Frente',out:'Monitor'})[kind(id)];
    }
    for(const port of grid.querySelectorAll('[data-input]')){
      const k=port.dataset.input;
      port.classList.toggle('wired',!!net[k]);
      port.title=(kind(k)==='over'?'Frente':kind(k)==='merge'?'Base':'Entrada')+' · '+(nodes[net[k]]||'Livre')+' · Clique para conectar ou soltar';
    }
    wires();
  }
  function wires(){
    if(!active||!graph)return;
    const grid=graph.querySelector('.kf-grid'),svg=grid.querySelector('svg'),net=links(current()?.clip);
    const pos=e=>{const r=e.getBoundingClientRect(),b=grid.getBoundingClientRect();return [grid.scrollLeft+r.x-b.x+r.width/2,grid.scrollTop+r.y-b.y+r.height/2]};
    svg.replaceChildren();
    svg.style.width=svg.style.height='100%';
    svg.style.width=grid.scrollWidth+'px';svg.style.height=grid.scrollHeight+'px';
    const base=grid.querySelector('[data-node=source]'),output=grid.querySelector('[data-node=out]');
    const [bx,by]=pos(base),[ox,oy]=pos(output);
    const wire=document.createElementNS(svg.namespaceURI,'path'),bottom=grid.clientHeight-9;
    wire.setAttribute('d','M'+bx+' '+by+' V'+bottom+' H'+ox+' V'+oy);
    wire.style.stroke='#5385af';wire.style.strokeDasharray='5 4';svg.append(wire);
    for(const [k,src] of Object.entries(net)){
      if(!Object.hasOwn(nodes,src)||!Object.values(inputs).flat().includes(k))continue;
      const a=grid.querySelector('[data-output="'+src+'"]'),b=grid.querySelector('[data-input="'+k+'"]');
      if(!a||!b)continue;
      const [x,y]=pos(a),[u,v]=pos(b),d=Math.max(36,Math.abs(u-x)*.48);
      const p=document.createElementNS(svg.namespaceURI,'path');
      const detour=(u-x)>grid.clientWidth*.26&&y<grid.clientHeight*.4;
      p.setAttribute('d',detour?'M'+x+' '+y+' h12 V9 H'+(u-16)+' V'+v+' H'+u:'M'+x+' '+y+' C'+(x+d)+' '+y+' '+(u-d)+' '+v+' '+u+' '+v);
      p.style.stroke=kind(k)==='over'?'#f7be71':reaches(net,dest(k),'out')?'#ac97e0':'#626574';
      svg.append(p);
    }
  }
  function buildGraph(){
    const grid=graph.querySelector('.kf-grid');
    grid.innerHTML='<svg aria-hidden="true"></svg>';
    const hint=document.createElement('div');hint.className='kf-hint';
    const menu=document.createElement('select');menu.setAttribute('aria-label','Adicionar nó');
    menu.add(new Option('＋ Nó',''));
    for(const type of ['transform','mask','merge','particles'])menu.add(new Option(nodes[type],type));
    menu.onchange=()=>{
      const type=menu.value;menu.value='';
      if(!type||!current())return;
      try{
        const next=structuredClone(current().clip.fusion||{links:{...conn}});
        const id=KlipeMotion.addNode(next,type);
        edit(g=>{g.links=next.links;g.extra=next.extra;delete g.layout;step=id});
        grid.querySelector('[data-node="'+id+'"]')?.scrollIntoView({block:'nearest',inline:'nearest'});
      }catch(e){NLE.showToast(e.message)}
    };
    const arrange=document.createElement('button');arrange.textContent='Organizar';
    arrange.onclick=()=>edit(g=>{delete g.layout});
    hint.append(menu,arrange,'Arraste os nós ou ligue os pontos. Clique na entrada para soltar.');
    grid.after(hint);
    for(const [id,label] of Object.entries(nodes)){
      const el=document.createElement('button');el.className='kf-node';el.dataset.node=id;
      el.innerHTML='<b>'+label+'</b><small></small>';
      let drag;
      el.onpointerdown=e=>{
        if(e.button!==0||e.target.closest('i')||!current()||current().track.locked||current().clip.locked)return;
        drag={x:e.clientX,y:e.clientY,left:el.offsetLeft,top:el.offsetTop,clip:current().clip};
        el.setPointerCapture(e.pointerId);
      };
      el.onpointermove=e=>{
        if(!drag||(!drag.moved&&Math.hypot(e.clientX-drag.x,e.clientY-drag.y)<4))return;
        drag.moved=true;
        const w=Math.max(590,grid.clientWidth),h=Math.max(78*Math.ceil((7+KlipeMotion.extra(drag.clip.fusion||{}).length)/Math.max(5,Math.min(8,Math.floor(grid.clientWidth/168)))),grid.clientHeight);
        const x=Math.min(w-56,Math.max(56,drag.left+e.clientX-drag.x)),y=Math.min(h-30,Math.max(30,drag.top+e.clientY-drag.y));
        drag.pos=[x/w,y/h];el.style.left=x+'px';el.style.top=y+'px';wires();
      };
      el.onpointerup=()=>{
        const d=drag;drag=null;
        if(!d?.moved||current()?.clip!==d.clip)return;
        // Deslocar uma caixa não muda os pixels da composição.
        NLE.sm.pushUndo();
        const g=init(d.clip);(g.layout??={})[id]=d.pos;step=id;
        inspector();window.KlipeDraft?.schedule();
      };
      el.onpointercancel=()=>{drag=null;graphUI(current()?.clip)};
      el.onclick=()=>{step=id;inspector()};
      grid.append(el);
      const port=(k,out)=>{
        const pin=document.createElement('i');pin.dataset[out?'output':'input']=k;
        pin.title=out?'Saída de '+label:'Entrada';pin.draggable=out;
        pin.onclick=e=>{
          e.stopPropagation();
          if(out){
            grid.querySelector('.pending')?.classList.remove('pending');
            cable=cable===k?null:k;pin.classList.toggle('pending',!!cable);
          }else{connect(cable,k);cable=null;grid.querySelector('.pending')?.classList.remove('pending')}
        };
        pin.ondragstart=e=>{e.stopPropagation();cable=k;e.dataTransfer.setData('text/plain',k)};
        pin.ondragend=()=>cable=null;
        if(!out){
          pin.ondragover=e=>{if(cable)e.preventDefault()};
          pin.ondrop=e=>{e.preventDefault();if(cable)connect(cable,k);cable=null};
        }
        el.append(pin);
      };
      if(!['out','source'].includes(id))port(id,true);
      for(const k of inputs[id]||[])port(k,false);
    }
    new ResizeObserver(()=>{if(active)graphUI(current()?.clip)}).observe(grid);
  }
  const frame=c=>Math.max(0,Math.min(Math.round((state().playhead-c.startSec)*state().fps),Math.max(0,Math.round((c.endSec-c.startSec)*state().fps)-1)));
  const seconds=c=>frame(c)/state().fps;
  const at=(keys,t)=>keys.findIndex(p=>Math.abs(p[0]-t)<.49/state().fps);
  function read(c,k,t){
    const a=c.fusion?.keys?.[k];
    if(!a?.length)return c.fusion?.values?.[k]??c[k]??fields[k][4];
    if(t<=a[0][0])return a[0][1];
    for(let i=1;i<a.length;i++){
      const [r,b]=a[i],[l,v]=a[i-1];
      if(t>r)continue;
      let u=(t-l)/(r-l);
      u=KlipeMotion.ease(c.fusion,u);
      return v+(b-v)*u;
    }
    return a.at(-1)[1];
  }
  function write(g,k,t,v,toggle=false){
    const a=g.keys[k]||[],i=at(a,t);
    if(toggle||a.length){
      if(i>=0)a.splice(i,1);
      if(!toggle||i<0)a.push([t,v]);
      if(a.length){g.keys[k]=a.sort((a,b)=>a[0]-b[0]);return}
      delete g.keys[k];
    }
    g.values[k]=v;
  }
  let shown=-1,showPath=false,guide;
  function path(c){
    if(!guide)return;
    guide.hidden=true;
    if(!showPath||!active||!c||step!=='transform'||!c.fusion)return;
    const pts=[...new Set(['posX','posY'].flatMap(k=>(c.fusion.keys?.[k]||[]).map(p=>p[0])))].sort((a,b)=>a-b);
    if(pts.length<2)return;
    const w=NLE.config.width,h=NLE.config.height;
    if(guide.width!==w||guide.height!==h){guide.width=w;guide.height=h}
    guide.hidden=false;
    const ctx=guide.getContext('2d'),size=Math.max(1,w/700);
    ctx.clearRect(0,0,w,h);
    const xy=t=>[w/2+read(c,'posX',t),h/2-read(c,'posY',t)];
    ctx.beginPath();ctx.moveTo(...xy(pts[0]));
    for(let i=1;i<pts.length;i++)for(let j=1;j<=8;j++)ctx.lineTo(...xy(pts[i-1]+(pts[i]-pts[i-1])*j/8));
    ctx.lineWidth=3*size;ctx.strokeStyle='#141823a6';ctx.stroke();ctx.lineWidth=size;ctx.strokeStyle='#69f9e6';ctx.stroke();
    function dot(t,r,color){ctx.beginPath();ctx.arc(...xy(t),r*size,0,2*Math.PI);ctx.fillStyle=color;ctx.fill();ctx.strokeStyle='#16171d';ctx.stroke()}
    for(let i=0;i<pts.length;i+=Math.ceil(pts.length/10))dot(pts[i],2,'#c4fff2');
    dot(pts.at(-1),2,'#c4fff2');dot(seconds(c),4,'#ffb467');
  }
  let copied;

  function syncFrame(c,force=false){
    const f=frame(c);if(!force&&shown===f)return;shown=f;
    const t=seconds(c),bar=$('kf-frame');
    if(!bar)return;
    path(c);bar.value=f;$('kf-now').textContent=time(t);
    for(const row of pane.querySelectorAll('[data-param]')){
      const k=row.dataset.param,a=c.fusion?.keys?.[k]||[],b=row.querySelector('button');
      const here=at(a,t)>=0;
      b.textContent=here?'◆':'◇';b.classList.toggle('keyed',!!a.length);b.setAttribute('aria-pressed',String(here));
      b.title=(here?'Remover':'Adicionar')+' keyframe de '+fields[k][0];
      const [range,num]=row.querySelectorAll('input');
      if(document.activeElement===num&&!force)continue;
      range.value=read(c,k,t);num.value=range.value;
    }
  }
  function params(panel,c,info){
    const props=propsByNode[step],net=links(c),suffix=step.slice(kind(step).length);
    const button=(title,fn)=>{const b=document.createElement('button');b.textContent=title;b.onclick=fn;panel.append(b);return b};
    if(suffix)button('Remover nó',()=>edit(g=>{removeNode(g,step);step='transform'}));
    if(!is3D()&&!reaches(net,step,'out')){
      button('＋ Conectar '+nodes[step],()=>edit(g=>{
        if(kind(step)==='particles'){
          const free=Object.keys(inputs).find(id=>kind(id)==='merge'&&reaches(g.links,id,'out')&&!g.links['over'+id.slice(5)]);
          if(!free){
            if(reaches(g.links,'merge','out')||g.links.over)return NLE.showToast('Ligue a saída a uma entrada frontal livre.');
            g.links.merge=g.links.out||'layer';g.links.out='merge'
          }
          g.links['over'+(free||'merge').slice(5)]=step;
        }else{
          const prev=g.links.out||'layer';
          if(reaches(g.links,step,prev))return;
          g.links[step]=prev;g.links.out=step;
        }
      })).className='kf-enable';
    }
    if(kind(step)==='mask'){
      button(c.fusion?.['shape'+suffix]==='rect'?'▭ Retângulo':'◯ Elipse',()=>edit(g=>g['shape'+suffix]=g['shape'+suffix]==='rect'?'ellipse':'rect'));
      button(c.fusion?.['invert'+suffix]?'Usar interior':'Inverter',()=>edit(g=>g['invert'+suffix]=!g['invert'+suffix]));
    }
    if(kind(step)==='particles'){
      const color=document.createElement('input');color.type='color';color.value=c.fusion?.['color'+suffix]||'#ffbd59';color.title='Cor das partículas';
      color.onchange=()=>edit(g=>g['color'+suffix]=color.value);panel.append(color);
    }
    if(step==='lamp3d'){
      for(const [name,settings] of [['Estúdio',[42,38,1.8,4800,.9,.7]],['Âmbar',[-57,29,2.65,3100,.54,1.15]],['Fria',[69,23,2.3,8500,.78,1.35]]]){
        button(name,()=>edit(g=>props.forEach((k,i)=>write(g,k,seconds(c),settings[i]))));
      }
    }
    if(step==='cam3d'){
      button('Frontal',()=>edit(g=>[0,0,0,50,7,0].forEach((v,i)=>write(g,props[i],seconds(c),v))));
      button('¾',()=>edit(g=>[35,15,0,52,7,0].forEach((v,i)=>write(g,props[i],seconds(c),v))));
      button('Puxar foco',()=>edit(g=>{
        const d=c.endSec-c.startSec;
        g.values.camAperture=.46;delete g.keys.camAperture;
        g.keys.camFocus=[[0,-.65],[d*.7,.55],[d,.55]];
      })).title='Anima o foco no GLB. Abertura zero desliga o desfoque de lente.';
      button('Foco total',()=>edit(g=>{delete g.keys.camAperture;g.values.camAperture=0}));
      button('Parar giro',()=>edit(g=>{
        const t=seconds(c),yaw=read(c,'camYaw',t)+t*read(c,'camSpin',t);
        write(g,'camYaw',t,yaw%360);write(g,'camSpin',t,0);
      }));
    }
    const tl=document.createElement('div');tl.className='kf-timing';
    tl.innerHTML='<b id="kf-now"></b><input type="range" id="kf-frame" aria-label="Quadro do título" min="0" step="1">';
    panel.append(tl);
    const bar=$('kf-frame');bar.max=Math.max(0,Math.round((c.endSec-c.startSec)*state().fps)-1);
    const seek=t=>{NLE.preview.pause();NLE.preview.seekTo(c.startSec+t);syncFrame(c,true)};
    bar.oninput=()=>seek(+bar.value/state().fps);
    for(const k of props){
      const [name,min,max,inc]=fields[k],row=document.createElement('label');
      row.dataset.param=k;
      row.innerHTML='<span>'+name+'</span><input type="range" aria-label="'+name+'" min="'+min+'" max="'+max+'" step="'+inc+'"><input type="number" aria-label="'+name+' em valor" step="'+inc+'" min="'+min+'" max="'+max+'"><button aria-label="Keyframe de '+name+'">◇</button>';
      const [slider,num]=row.querySelectorAll('input');
      const apply=()=>{
        if(!c.fusion&&step!=='mask'&&step!=='particles')update(k,+slider.value);
        else edit(g=>write(g,k,seconds(c),+slider.value));
      };
      let lastSync=-Infinity;
      const drag3D=()=>{
        const f=current();
        if(!f||f.clip!==c||f.track.locked||c.locked)return;
        if(gesture!==slider){
          NLE.preview.pause();NLE.sm.pushUndo();gesture=slider;
        }
        write(init(c),k,seconds(c),+slider.value);
        // Durante o arraste, pedir só o quadro atual. Assar o movimento ao soltar.
        if(performance.now()-lastSync>155){
          lastSync=performance.now();NLE.syncPlayerFromState();
        }
      };
      slider.oninput=()=>{num.value=slider.value;if(is3D())return drag3D();if(!c.fusion&&step!=='mask'&&step!=='particles')update(k,+slider.value,slider)};
      const finish=()=>{
        if(gesture!==slider||!is3D())return;
        gesture=null;slider.onblur=null;render();inspector();
      };
      slider.onpointercancel=finish;slider.onblur=finish;
      slider.onchange=()=>{if(gesture===slider&&is3D())return finish();gesture=null;if(c.fusion||kind(step)==='mask'||kind(step)==='particles')apply()};
      num.onchange=()=>{if(!Number.isFinite(num.valueAsNumber)){num.value=slider.value;return}slider.value=num.value;num.value=slider.value;apply()};
      row.querySelector('button').onclick=()=>edit(g=>write(g,k,seconds(c),read(c,k,seconds(c)),true));
      panel.append(row);
    }
    const points=[...new Set(props.flatMap(k=>(c.fusion?.keys?.[k]||[]).map(p=>p[0])))].sort((a,b)=>a-b);
    if(points.length){
      button('‹ Anterior',()=>seek(points.filter(t=>t<seconds(c)-.001).at(-1)??points.at(-1)));
      button('Próximo ›',()=>seek(points.find(t=>t>seconds(c)+.001)??points[0]));

    }
    if(points.length)button('Copiar chaves',()=>{
      copied={kind:kind(step),duration:c.endSec-c.startSec,keys:props.map(k=>structuredClone(c.fusion.keys[k]||[])),ease:c.fusion.ease,curve:c.fusion.curve?.slice()};
      inspector();NLE.showToast('Chaves de '+nodes[step]+' copiadas');
    });
    if(copied?.kind===kind(step))button('Colar chaves',()=>edit(g=>{
      const factor=(c.endSec-c.startSec)/copied.duration;
      props.forEach((k,i)=>{if(copied.keys[i].length)g.keys[k]=copied.keys[i].map(([t,v])=>[t*factor,v])});
      g.ease=copied.ease||'linear';if(copied.curve)g.curve=copied.curve.slice();
    })).title='Ajusta o tempo à duração do título e aplica a curva à camada';
    KlipeKeys.mount(panel,c,step,props,fields,edit,seek,()=>seconds(c),state().fps,read,write);
    KlipeMotion.mount(panel,c,step,edit,read);
    button('Restaurar nó',()=>{
      if(!c.fusion){NLE.sm.pushUndo();for(const k of props)delete c[k];gesture=null;inspector();render();return}
      edit(g=>{
        for(const k of props){delete g.values[k];delete g.keys[k]}
        if(kind(step)==='mask'){delete g['shape'+suffix];delete g['invert'+suffix]}
        if(kind(step)==='particles')delete g['color'+suffix];
      });
    });
    info(points.length?points.length+' quadros marcados neste nó.':'Clique em ◇, avance no tempo e ajuste o valor para animar.');
    syncFrame(c,true);
  }

  function inspector(){
    const f=current(),c=f?.clip,prior=last;last=c;
    const panel=$('kf-properties');panel.replaceChildren();
    $('kf-choice').value=chosen||'';
    $('kf-label').textContent=c?text(c):'Sem título';
    if(!glb(c)&&is3D())step='transform';
    if(glb(c)&&prior?.id!==c.id)step='cam3d';
    graphUI(c);path(c);
    $('kf-time').textContent=c?time(c.startSec)+' — '+time(c.endSec):'Adicione um título';
    $('kf-name').textContent=({cam3d:'Câmera 3D',lamp3d:'Luz 3D'})[step]||nodes[step];
    const info=str=>{const p=document.createElement('p');p.textContent=str;panel.append(p)};
    if(step==='source'||step==='out'){
      info(step==='source'?String(state().videoSrc).split('/').pop():'Composição da montagem');
      info(NLE.config.width+' × '+NLE.config.height+'  ·  '+Number(state().fps.toFixed(2))+' fps');
      info(step==='source'?'Use Cor para corrigir a imagem da câmera.':'Os ajustes dos nós acompanham o título na timeline e na exportação.');
      return;
    }
    if(!c){info('Adicione um título no ponto atual para começar.');return}
    if(f.track.locked||c.locked){info('Camada bloqueada na montagem.');return}
    if(model(c)){
      const nav=document.createElement('div');nav.className='kf-3d';panel.append(nav);
      const option=(name,click,pressed)=>{
        const b=document.createElement('button');b.textContent=name;b.onclick=click;
        b.setAttribute('aria-pressed',String(!!pressed));nav.append(b);
      };
      if(!glb(c)){
        option('Converter para GLB',()=>edit(g=>{
          const o=c.opcoes.klipeVolume;o.version=3;
          Object.assign(g.values,KlipeColecao.setup3D(o.model,o.spin));step='cam3d';
        }));
      }else{
        const menu=document.createElement('select');menu.setAttribute('aria-label','Modelo GLB');
        const cards=KlipeColecao.cards.filter(p=>p.model);
        if(model(c).startsWith('local-'))cards.unshift({mode:'camera',name:c.opcoes.klipeVolume.label||'GLB local',model:model(c)});
        for(const p of cards)menu.add(new Option(p.name,p.model));
        menu.value=model(c);nav.append(menu);
        menu.onchange=()=>edit(g=>{
          const p=cards.find(p=>p.model===menu.value);
          delete c.opcoes.klipeVolume.label;Object.assign(c.opcoes.klipeVolume,{mode:p.mode,model:p.model});
          relist();
        });
        for(const [id,name] of [['cam3d','Câmera'],['lamp3d','Luz'],['transform','Posição']]){
          option(name,()=>{step=id;inspector()},step===id);
        }
      }
    }
    if(step==='layer'){
      if(model(c))info('Use Câmera e Luz para ajustar o objeto, ou Posição para mover todo o conjunto.');
      else if(!c.fusion?.typeIn&&(c.style==='cena'||c.style==='livre'||c.style==='efeito'))info('Esta camada usa uma composição própria. Use Transformar e Mesclar para ajustar o conjunto.');
      else{
        const a=document.createElement('textarea');a.value=c.text||'';a.setAttribute('aria-label','Texto do título');
        a.onchange=()=>{update('text',a.value);relist();inspector()};panel.append(a);
      }
      info('Duração de '+(c.endSec-c.startSec).toFixed(2)+' s');
      const jump=document.createElement('button');jump.textContent='Ver na montagem';jump.onclick=()=>{choose(c,true);$('kw-classic-edit').click();NLE.panBar.aplicar(Math.max(0,state().playhead*state().zoom-180))};panel.append(jump);return;
    }
    params(panel,c,info);
  }
  function relist(){
    const all=layers(),sel=$('kf-choice');
    prevTracks=state().tracks;
    sel.replaceChildren(...all.map(c=>new Option(time(c.startSec)+'    '+text(c),c.id)));
    const id=state().selection[0],t=state().playhead;
    const c=all.find(c=>c.id===id)||all.filter(c=>c.startSec<=t&&t<c.endSec).sort((a,b)=>b.startSec-a.startSec)[0]||all.find(c=>c.startSec>=t)||all.at(-1);
    chosen=key(c);sel.disabled=!c;$('kf-count').textContent=all.length+(all.length===1?' camada':' camadas');
  }
  function build(){
    pane=document.createElement('aside');pane.id='kf-side';pane.className='kf';
    pane.innerHTML='<header>Inspetor <strong id="kf-name"></strong></header><section><b id="kf-label"></b><small id="kf-time"></small><div id="kf-properties"></div></section>';
    $('main-area').append(pane);
    graph=document.createElement('section');graph.id='kf-graph';graph.className='kf';
    graph.innerHTML='<header><strong>Klipe Fusion</strong><span id="kf-count"></span><select id="kf-choice" aria-label="Título da composição"></select><button id="kf-go">Ir ao título</button><button id="kf-models">＋ Modelos 3D</button><button id="kf-import">Importar GLB</button><button id="kf-motion">Motion</button><button aria-pressed="false" id="kf-path-toggle">Trajetória</button><button id="kf-add">＋ Texto</button><button id="kf-undo">↶ Desfazer</button></header><div class="kf-grid"></div>';
    $('timeline-area').after(graph);buildGraph();
    $('kf-choice').onchange=e=>choose(NLE.sm.findClip(e.target.value)?.clip,true);
    $('kf-go').onclick=()=>choose(current()?.clip,true);
    const local=document.createElement('input');local.type='file';local.accept='.glb';
    $('kf-import').onclick=()=>{local.value='';local.click()};
    local.onchange=async()=>{
      const file=local.files[0],t=state().playhead;
      if(!file)return;
      if(file.size>20*1024**2)return NLE.showToast('Limite de 20 MB.',true);
      const b=$('kf-import');b.disabled=true;b.textContent='Validando…';
      try{
        const r=await fetch('/api/fusion/glb',{method:'POST',headers:{'Content-Type':'model/gltf-binary'},body:file});
        const data=await r.json();if(r.status===422)throw Error('Use GLB 2 estático com até 64 partes trianguladas e imagens internas PNG/JPEG.');if(!r.ok)throw Error(data.error);
        const row=state().tracks.find(v=>v.type==='title'&&!v.locked&&v.visible!==false);
        const c=KlipeColecao.create('camera','',t,Math.min(3,state().videoDuration-t));
        if(!active||!row||!c)throw Error('Confira a trilha de título e a posição do cursor.');
        c.text='';c.opcoes.klipeVolume.model=data.model;c.opcoes.klipeVolume.label=file.name.slice(0,55);
        NLE.sm.pushUndo();row.clips.push(c);relist();choose(c,true);render()
      }catch(e){NLE.showToast(e.message,true)}finally{b.disabled=false;b.textContent='Importar GLB'}
    };
    guide=document.createElement('canvas');guide.hidden=true;guide.id='kf-path';guide.setAttribute('aria-hidden','true');$('preview-area').append(guide);
    $('kf-path-toggle').onclick=e=>{
      showPath=!showPath;e.currentTarget.setAttribute('aria-pressed',String(showPath));step='transform';inspector();
      if(showPath&&guide.hidden)NLE.showToast('Crie duas chaves de posição ou escolha Arco em Motion.');
    };
    $('kf-motion').onclick=()=>{step='transform';inspector();pane.querySelector('.km')?.scrollIntoView({block:'nearest'})};
    $('kf-models').onclick=()=>window.KlipeModels.open();
    $('kf-add').onclick=()=>{
      const s=state(),t=s.tracks.find(t=>t.type==='title'&&!t.locked&&t.visible!==false);
      if(!t||s.playhead>=s.videoDuration-.2){NLE.showToast('Confira a trilha de títulos e a posição do cursor.');return}
      NLE.preview.pause();NLE.sm.pushUndo();
      const c={id:'t-'+crypto.randomUUID(),startSec:s.playhead,endSec:Math.min(s.videoDuration,s.playhead+3),text:'Novo título',style:'lower3rd'};
      t.clips.push(c);step='layer';relist();choose(c,true);render();$('kf-properties').querySelector('textarea')?.select();
    };
    $('kf-undo').onclick=()=>{NLE.undo();relist();inspector()};
    for(const el of [graph,pane])el.addEventListener('keydown',e=>{if(e.target.matches('input,textarea,select')&&!e.ctrlKey&&!e.metaKey)e.stopPropagation()});
  }
  function watch(){
    if(!active)return;
    if(prevTracks!==state().tracks||last!==current()?.clip){relist();inspector()}
    if(last)syncFrame(last);
    $('kf-go').disabled=!last;
    raf=requestAnimationFrame(watch);
  }
  window.KlipeFusion={follow(id,node){
    if(!active)return;
    relist();const c=layers().find(v=>v.id===id);
    if(c){choose(c,false);step=Object.hasOwn(propsByNode,node)?node:'transform';inspector()}
  },moving(id){return active&&chosen===id&&is3D()&&!!gesture},focusModel(id){
    if(!active||!pane)return;
    relist();step='cam3d';choose(NLE.sm.findClip(id)?.clip,false);
  },show(on){
    if(on===active)return;
    active=on;document.body.classList.toggle('kf-open',on);
    if(!on){if(guide)guide.hidden=true;cancelAnimationFrame(raf);if(gesture)NLE.syncPlayerFromState();gesture=null;return}
    if(!pane)build();
    const u=new URL(location.href);
    if(!graph.dataset.opened&&u.searchParams.get('aba')==='fusion'&&u.searchParams.has('tempo'))NLE.preview.seekTo(+u.searchParams.get('tempo')||0);
    graph.dataset.opened='1';relist();inspector();watch();
  }};
})();
