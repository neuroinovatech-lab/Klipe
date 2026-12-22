window.KlipeGradeUI=(()=>{
  const G=window.KlipeGrade;
  const labels=['Vermelho','Laranja','Amarelo','Verde','Ciano','Azul','Violeta','Magenta'];
  const lines=['#e7e8f6','#ff777e','#4ee0a8','#6cafff','#ffd074'];
  const clamp=(x,lo=0,hi=1)=>Math.min(hi,Math.max(lo,x));
  // Orientação de fotografia da instalação. Não grava nem altera a timeline.
  function photography(host,clip,sm) {
    const basic=host.querySelector('[data-ccsubpanel2="basico"]');
    if(!basic || basic.querySelector('[data-fotografia]')) return;
    const guide=document.createElement('details');
    guide.dataset.fotografia='';
    guide.style.cssText='margin:0 0 12px;border:1px solid var(--border,#353b49);border-radius:6px;padding:9px 10px;font-size:11px;line-height:1.55';
    guide.innerHTML='<summary style="cursor:pointer;font-weight:600">Fotografia e cor</summary>'+
      '<div data-orientacao></div>'+
      '<a href="/guia-shootify.html" target="_blank" rel="noopener noreferrer" style="display:block;padding:8px 10px;border:1px solid var(--border,#353b49);border-radius:5px;margin:10px 0;color:var(--accent,#78c2ff);font-weight:600">Guia de edição · 30 artigos com busca ↗</a>'+
      '<a href="https://shootify.store/blogs/guide/how-to-make-videos-look-cinematic" target="_blank" rel="noopener noreferrer" style="color:var(--accent,#78c2ff);text-decoration:underline">Guia de fotografia da Shootify ↗</a><br>'+
      '<a href="https://shootify.store/blogs/guide/best-film-luts" target="_blank" rel="noopener noreferrer" style="color:var(--accent,#78c2ff);text-decoration:underline">Guia de LUTs da Shootify ↗</a>';
    const body=guide.querySelector('[data-orientacao]');
    function refresh() {
      const s=sm.getState();
      const studio=!!s.studioGrade && s.studioGrade.treatedSrc===s.videoSrc;
      const cuts=(s.tracks||[]).filter(t=>t.type==='video').flatMap(t=>t.clips||[]);
      const lut=Array.isArray(clip.lutLayers)
        ? clip.lutLayers.some(layer=>layer?.enabled!==false && layer?.key && layer.mix!==0)
        : !!clip.cameraLut && clip.lutMix!==0;
      body.replaceChildren();
      const note=(label,text)=>{
        const p=document.createElement('p'), b=document.createElement('strong');
        p.style.margin='8px 0'; b.textContent=label+' ';
        p.append(b,document.createTextNode(text)); body.append(p);
      };
      if(studio) note('Estúdio ativo.', 'Confira os fios de cabelo e as mãos contra a luz. Compare a parede azul e a luminária com a fonte original antes de acrescentar outros ajustes.');
      else note('Luz e profundidade.', 'Confirme o perfil gravado. S-Log3, HLG e S-Cinetone exigem cuidados diferentes. Equilibre a exposição e o branco antes de estilizar. Preserve as sombras e a luz que separa a pessoa do fundo.');
      note('Em estúdio.', 'Combine cinema moderno e documentário natural. Suavize a passagem para o brilho da testa e das luminárias sem fechar as sombras.');
      note('Pele natural.', 'Observe poros e fios a 100%. Reduza o ruído com cuidado e dê nitidez só aos detalhes que precisam de definição.');
      if(cuts.length>1 || s.keepRanges?.length>1) note('Continuidade nos cortes.', 'Compare os dois lados de cada corte com um plano de referência. Confira pele, direção da luz, contraste e paleta.');
      if(lut || s.colorCorrection?.filterName) note('Cor já aplicada.', 'Compare antes e depois. Confirme a entrada da LUT. Ajuste a intensidade criativa sem enfraquecer ou repetir a conversão de câmera. Uma emulação de cópia pode exigir Cineon Film Log.');
      else note('Acabamento.', 'Use a paleta da cena. Teste uma gradação sutil e confira os degradês na prévia e na exportação.');
      note('Textura de película.', 'Grão, difusão e halo nas luzes são efeitos opcionais, separados da LUT. Mantenha a imagem limpa por padrão. Se usar grão, confira a pele e as sombras na exportação comprimida.');
    }
    guide.addEventListener('toggle',()=>{if(guide.open)refresh();});
    basic.prepend(guide);
  }
  function mount(host,clip,sm,editor,panel) {
    const all=['hsl','curvas','roda','mascarar'].map(name=>host.querySelector('[data-ccsubpanel2="'+name+'"]'));
    if(!all[0])return;
    photography(host,clip,sm);
    const prefs=panel.gradePrefs ||= {band:1,ch:0,zone:1};
    const v=G.clean(clip.advancedGrade),defaults=G.clean();
    let drag=false,view=false;
    const p=()=>editor.preview?.p;
    const showMask=on=>{
      view=on;
      if(p()){p().inspectMask=on;p().desenhar();}
      host.querySelector('[data-view-mask]')?.setAttribute('aria-pressed',String(on));
    };
    function save(){
      if(!drag)sm.pushUndo();
      const keys=clip.advancedGrade?.keys;
      clip.advancedGrade=JSON.parse(JSON.stringify(v));
      if(keys?.length&&v.mask.shape)clip.advancedGrade.keys=keys;
      editor.syncPlayerFromState();
    }
    function start(){if(!drag)sm.pushUndo();drag=true;}
    function stop(){drag=false;}
    function top(name,tip){
      return '<div class="kg-head"><strong>'+name+'</strong><button data-reset>Redefinir</button></div><p>'+tip+'</p>';
    }
    function tabs(names,id,active){
      return '<div class="kg-tabs">'+names.map((n,i)=>'<button data-'+id+'="'+i+'" aria-pressed="'+(i===active)+'">'+n+'</button>').join('')+'</div>';
    }
    function row(label,k,min,max,value){
      return '<label class="kg-row"><span>'+label+'</span><input type="range" min="'+min+'" max="'+max+'" value="'+value+'" data-grade="'+k+'"><input type="number" aria-label="'+label+'" min="'+min+'" max="'+max+'" value="'+value+'" data-grade="'+k+'"></label>';
    }
    function frame(box,html,reset) {
      box.classList.add('kg');
      box.innerHTML=html+'<div class="kg-footer"><button data-enable aria-pressed="'+v.enabled+'">'+(v.enabled?'Ajustes ativos':'Ajustes desligados')+'</button><span>Neste clipe</span></div>';
      box.querySelector('[data-enable]').onclick=()=>{v.enabled=!v.enabled;showMask(false);save();draw();};
      box.querySelector('[data-reset]').onclick=()=>{reset();save();draw();};
    }
    function curveSVG(){
      const i=prefs.ch,k=G.channels[i],points=v.curves[k],fn=G.sample(points);
      const line=Array.from({length:201},(_,j)=>j+','+((1-fn(j/200))*200).toFixed(2)).join(' ');
      return '<path d="M0 50H200 M0 100H200 M0 150H200 M50 0V200 M100 0V200 M150 0V200" stroke="#ffffff24" fill="none" stroke-width=".7"/><path d="M0 200L200 0" stroke="#ffffff55" stroke-width="1" stroke-dasharray="3 3"/><polyline points="'+line+'" fill="none" stroke="'+lines[i]+'" stroke-width="2"/>'+points.map(([x,y])=>'<circle cx="'+(x*200)+'" cy="'+(200-y*200)+'" r="4" stroke="#14141d" fill="'+lines[i]+'"/>').join('');
    }
    function pointer(el,down,move){
      const xy=e=>{
        const r=el.getBoundingClientRect();
        return [clamp((e.clientX-r.left)/r.width),clamp((e.clientY-r.top)/r.height)];
      };
      el.onpointerdown=e=>{
        if(e.button!==0)return;
        e.preventDefault();el.setPointerCapture(e.pointerId);start();down(...xy(e));
      };
      el.onpointermove=e=>{if(el.hasPointerCapture(e.pointerId))move(...xy(e));};
      el.onlostpointercapture=stop;
    }
    function draw(){
      const [h,c,w,m]=all;
      const arr=v.hsl[prefs.band],key=G.channels[prefs.ch],pts=v.curves[key],zone=G.zones[prefs.zone],wheel=v.wheels[zone],a=v.mask;
      frame(h,top('HSL por cor','Escolha a faixa de cor que deseja mudar.')+
        '<div class="kg-swatches">'+G.hues.map((hue,i)=>'<button aria-pressed="'+(i===prefs.band)+'" aria-label="'+labels[i]+'" title="'+labels[i]+'" data-band="'+i+'" style="--sw:hsl('+hue+',85%,58%)"></button>').join('')+'</div><b>'+labels[prefs.band]+'</b>'+
        row('Matiz °',0,-180,180,arr[0])+row('Saturação',1,-100,100,arr[1])+row('Luminosidade',2,-100,100,arr[2])+
        '<button data-band-reset>Redefinir esta cor</button>',()=>v.hsl=G.clean().hsl);
      h.querySelector('[data-band-reset]').onclick=()=>{v.hsl[prefs.band]=[0,0,0];save();draw();};
      frame(c,top('Curvas','Arraste a linha para criar pontos. Clique com o botão direito em um ponto interno para removê-lo.')+
        tabs(['RGB','R','G','B','Luma'],'ch',prefs.ch)+'<svg aria-label="Curva de tons" class="kg-curve" viewBox="0 0 200 200">'+curveSVG()+'</svg><div class="kg-legend">Sombras <span>Altas luzes</span></div><button data-channel-reset>Redefinir canal</button>',()=>v.curves=G.clean().curves);
      c.querySelector('[data-channel-reset]').onclick=()=>{v.curves[key]=[[0,0],[1,1]];save();draw();};
      const svg=c.querySelector('svg');
      let idx;
      const find=(x,y)=>pts.findIndex(([u,t])=>Math.hypot(x-u,y-t)<.055);
      function point(x,y){
        if(idx<0)return;
        const xx=idx===0?0:idx===pts.length-1?1:clamp(x,pts[idx-1][0]+.01,pts[idx+1][0]-.01);
        pts[idx]=[xx,1-y];svg.innerHTML=curveSVG();save();
      }
      pointer(svg,(x,y)=>{
        idx=find(x,1-y);
        if(idx<0&&pts.length<18&&pts.every(([xp])=>Math.abs(x-xp)>.012)){
          idx=pts.findIndex(pt=>pt[0]>x);pts.splice(idx,0,[x,1-y]);
        }
        point(x,y);
      },point);
      svg.oncontextmenu=e=>{
        e.preventDefault();const r=svg.getBoundingClientRect();
        const i=find((e.clientX-r.left)/r.width,1-(e.clientY-r.top)/r.height);
        if(i>0&&i<pts.length-1){pts.splice(i,1);save();draw();}
      };
      frame(w,top('Rodas de cores','Arraste o centro para colorir. Ajuste a luz na faixa selecionada.')+
        tabs(['Sombras','Médios','Luzes'],'zone',prefs.zone)+'<div class="kg-wheel" aria-label="Equilíbrio de cor"><i></i></div>'+
        row('Horizontal','wx',-100,100,wheel[0])+row('Vertical','wy',-100,100,wheel[1])+row(['Lift','Gamma','Gain'][prefs.zone],'wl',-100,100,wheel[2])+
        '<button data-wheel-reset>Redefinir esta roda</button>',()=>v.wheels=G.clean().wheels);
      w.querySelector('[data-wheel-reset]').onclick=()=>{v.wheels[zone]=[0,0,0];save();draw();};
      const circle=w.querySelector('.kg-wheel');
      function dot(){
        const pin=circle.firstElementChild;
        pin.style.left=(50+wheel[0]*.5)+'%';pin.style.top=(50+wheel[1]*.5)+'%';
        for(const [i,k] of ['wx','wy'].entries())w.querySelectorAll('[data-grade="'+k+'"]').forEach(el=>el.value=wheel[i]);
      }
      function position(x,y){
        x=x*2-1;y=y*2-1;const n=Math.max(1,Math.hypot(x,y));
        wheel[0]=Math.round(100*x/n);wheel[1]=Math.round(100*y/n);dot();save();
      }
      dot();pointer(circle,position,position);
      frame(m,top('Máscara de cor','Delimita HSL, curvas e rodas deste clipe. Na aba Cor, use Máscara e Rastrear para seguir o movimento.')+
        tabs(['Tudo','Elipse','Retângulo','Linear'],'shape',a.shape)+
        (a.shape?'<div class="kg-actions"><button data-view-mask aria-pressed="'+view+'">Ver área</button><button data-invert aria-pressed="'+a.invert+'">Inverter</button></div>'+
        (a.shape===3?'':row('Centro X','x',0,100,a.x))+row(a.shape===3?'Posição':'Centro Y','y',0,100,a.y)+
        (a.shape===3?'':row('Largura','w',1,200,a.w)+row('Altura','h',1,200,a.h))+row('Suavidade','soft',0,100,a.soft)+
        '<p>“Ver área” mostra a seleção em verde apenas na prévia.</p>':'<p>Os ajustes afetam a imagem inteira.</p>'),()=>{showMask(false);v.mask={...defaults.mask};});
      if(a.shape){
        if(clip.advancedGrade?.keys?.length){
          m.querySelectorAll('[data-grade=x],[data-grade=y]').forEach(el=>el.disabled=true);
          m.insertAdjacentHTML('beforeend','<p>Posição animada. Ajuste os pontos na aba Cor.</p>');
        }
        m.querySelector('[data-view-mask]').onclick=()=>showMask(!view);
        m.querySelector('[data-invert]').onclick=()=>{a.invert=!a.invert;save();draw();};
      }
      for(const k of ['band','ch','zone','shape']) host.querySelectorAll('.kg [data-'+k+']').forEach(el=>el.onclick=()=>{
        if(k==='shape'){a.shape=+el.dataset.shape;if(!a.shape)showMask(false);save();}
        else prefs[k]=+el.dataset[k];
        draw();
      });
      all.forEach(box=>box.querySelectorAll('input[data-grade]').forEach(el=>{
        el.onpointerdown=()=>{if(el.type==='range')start();};
        el.onpointerup=el.onpointercancel=el.onblur=stop;
        el.onkeydown=e=>e.stopPropagation();
        el.oninput=()=>{
          if(!Number.isFinite(el.valueAsNumber))return;
          const val=clamp(+el.value,+el.min,+el.max),k=el.dataset.grade;
          box.querySelectorAll('[data-grade="'+k+'"]').forEach(other=>{if(other!==el)other.value=val;});
          if(box===h)arr[+k]=val;
          if(box===m)a[k]=val;
          if(box===w){
            const i=['wx','wy','wl'].indexOf(k);
            wheel[i]=val;
            if(i<2){const range=Math.floor(Math.sqrt(10000-val*val));wheel[1-i]=clamp(wheel[1-i],-range,range);dot();}
          }
          save();
        };
        el.onchange=()=>{stop();if(el.type==='number')draw();};
      }));
    }
    host.querySelectorAll('[data-ccsub2],[data-cctab]').forEach(el=>el.addEventListener('click',()=>{
      if(view)showMask(false);
      if(p()?.bypassLuts)host.querySelector('[data-compare=after]')?.click();
    }));
    draw();
  }
  return {mount};
})();
