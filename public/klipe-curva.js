window.abrirCurvaKlipe=(ease,aplicar)=>{
  const d=document.createElement('dialog');
  d.id='kcurve';
  d.innerHTML=`<style>
  #kcurve{width:min(360px,80vw);background:#181a20;color:#f6f3ef;border:1px solid #444651;border-radius:14px;font:13px system-ui;padding:20px}
  #kcurve::backdrop{background:#070812aa}
  #kcurve h2{margin:0;font-size:18px}
  #kcurve p{color:#c3c5ce;margin:10px 0}
  #kcurve svg{width:100%;display:block;touch-action:none}
  #kcurve circle{cursor:grab;fill:#ffac73;stroke:#261e19;stroke-width:2}
  #kcurve button{padding:7px 12px;border:0;background:#393c49;color:white;border-radius:6px;cursor:pointer}
  #kcurve button:last-child{background:#ffac73;color:#201918;float:right}
  </style><h2>Curva de movimento</h2>
  <p>Arraste os pontos até obter o ritmo desejado. A curva vale até o próximo keyframe.</p>
  <svg viewBox="0 0 320 282">
    <path stroke="#424653" fill="none" d="M24 48H296V232H24Z M24 140H296 M160 48V232"/>
    <path stroke="#717989" stroke-dasharray="4 4" fill="none"/>
    <path stroke="#ffac73" stroke-width="3" fill="none"/>
    <circle r="8"/><circle r="8"/>
    <path stroke="#55596a" d="M24 264H296"/><circle r="6" cy="264" style="fill:white;pointer-events:none"/>
  </svg><p></p><button>Cancelar</button> <button>Linear</button> <button>Aplicar</button>`;
  document.body.append(d);
  const presets={linear:[0,0,1,1],outSine:[.39,.58,.57,1],outCubic:[.33,1,.68,1],
    outExpo:[.16,1,.3,1],inQuad:[.11,0,.5,0],inOutSine:[.37,0,.63,1],outBack:[.34,1.56,.64,1]};
  let c=Array.isArray(ease)?ease.slice():(presets[ease]||[.65,0,.35,1]).slice();
  const svg=d.querySelector('svg'),paths=svg.querySelectorAll('path'),ps=svg.querySelectorAll('circle');
  let raf,fn;
  function draw(){
    const [x,y,u,v]=[24+c[0]*272,232-c[1]*184,24+c[2]*272,232-c[3]*184];
    ps[0].setAttribute('cx',x);ps[0].setAttribute('cy',y);
    ps[1].setAttribute('cx',u);ps[1].setAttribute('cy',v);
    paths[1].setAttribute('d','M24 232L'+x+' '+y+' M296 48L'+u+' '+v);
    paths[2].setAttribute('d','M24 232C'+[x,y,u,v,296,48].join(' '));
    d.querySelector('p:last-of-type').textContent='Bézier ('+c.join(', ')+')';
    fn=KlipeBrollAnim.easing(c);
  }
  for(const i of [0,1]){
    const handle=ps[i];
    handle.onpointerdown=e=>handle.setPointerCapture(e.pointerId);
    handle.onpointermove=e=>{
      if(!handle.hasPointerCapture(e.pointerId))return;
      const p=new DOMPoint(e.clientX,e.clientY).matrixTransform(svg.getScreenCTM().inverse());
      c[i*2]=+Math.max(0,Math.min(1,(p.x-24)/272)).toFixed(3);
      c[i*2+1]=+Math.max(-.18,Math.min(1.2,(232-p.y)/184)).toFixed(3);
      draw();
    };
  }
  function tick(t){
    ps[2].setAttribute('cx',24+272*fn(Math.min(1,(t%1850)/1500)));
    raf=requestAnimationFrame(tick);
  }
  const [cancelar,linear,ok]=d.querySelectorAll('button');
  cancelar.onclick=()=>d.close();
  linear.onclick=()=>{c=[0,0,1,1];draw()};
  ok.onclick=()=>{aplicar(c);d.close()};
  d.onkeydown=e=>e.stopPropagation();
  d.onclose=()=>{cancelAnimationFrame(raf);d.remove()};
  d.showModal();draw();raf=requestAnimationFrame(tick);
};
