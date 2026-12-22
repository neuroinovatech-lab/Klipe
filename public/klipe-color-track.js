// Rastreio local de uma região com textura. Não altera o relógio do player.
(function(exports){
  'use strict';
  const clamp=(v,min,max)=>Math.max(min,Math.min(max,v));
  function match(a,b,w,h,x,y,rx,ry,range){
    if(rx<3||ry<3)return null;
    const step=Math.max(1,Math.round(Math.max(rx,ry)/14));
    const offsets=[];
    for(let dy=-ry;dy<=ry;dy+=step)for(let dx=-rx;dx<=rx;dx+=step){
      if((dx/rx)**2+(dy/ry)**2<=1)offsets.push(dy*w+dx);
    }
    const n=offsets.length,i=Math.round(y)*w+Math.round(x);
    if(x<rx||y<ry||x>=w-rx-1||y>=h-ry-1)return null;
    let sum=0,sq=0;
    for(const k of offsets){sum+=a[i+k];sq+=a[i+k]**2}
    const variance=sq-sum*sum/n;
    if(variance<5*n)return null;
    function score(dx,dy){
      if(x+dx<rx||x+dx>=w-rx-1||y+dy<ry||y+dy>=h-ry-1)return -1;
      const j=i+dy*w+dx;
      let s=0,q=0,ab=0;
      for(let k=0;k<n;k++){
        const d=offsets[k],v=b[j+d];s+=v;q+=v*v;ab+=v*a[i+d];
      }
      return (ab-s*sum/n)/Math.sqrt(variance*Math.max(1,q-s*s/n));
    }
    let dx=0,dy=0,confidence=score(0,0);
    function check(u,v){
      const s=score(u,v);
      if(s>confidence+.0001){dx=u;dy=v;confidence=s}
    }
    for(let v=-range;v<=range;v+=2)for(let u=-range;u<=range;u+=2)check(u,v);
    // Se o salto for ímpar, a busca inicial pode pular o detalhe inteiro.
    if(confidence<.8)for(let v=-range;v<=range;v++)for(let u=-range;u<=range;u++){
      if((u&1)||(v&1))check(u,v);
    }
    const xx=dx,yy=dy;
    for(let v=yy-2;v<=yy+2;v++)for(let u=xx-2;u<=xx+2;u++)check(u,v);
    return confidence<.62?null:{dx,dy,confidence};
  }
  // Otimiza uma similaridade no plano da imagem. A referência fixa evita que
  // pequenos erros de rotação e escala se acumulem durante uma fala longa.
  function fit(a,b,w,h,cx,cy,rx,ry,guess){
    const samples=[],step=Math.max(1,Math.round(Math.max(rx,ry)/11));
    let mean=0,energy=0;
    for(let y=-ry;y<=ry;y+=step)for(let x=-rx;x<=rx;x+=step){
      if((x/rx)**2+(y/ry)**2>1)continue;
      const u=Math.round(cx+x),v=Math.round(cy+y);
      if(u<0||v<0||u>=w||v>=h)continue;
      const q=a[u+v*w];mean+=q;energy+=q*q;
      samples.push(u-cx,v-cy,q);
    }
    const n=samples.length/3;
    energy-=mean*mean/n;
    if(n<30||energy<5*n)return null;
    function score(x,y,angle,scale){
      if(scale<.35||scale>3)return -1;
      const r=angle*Math.PI/180,c=scale*Math.cos(r),s=scale*Math.sin(r);
      let sum=0,sq=0,cross=0;
      for(let i=0;i<samples.length;i+=3){
        const u=x+c*samples[i]-s*samples[i+1],v=y+s*samples[i]+c*samples[i+1];
        if(u<0||v<0||u>=w-1||v>=h-1)return -1;
        const j=(v|0)*w+(u|0),fx=u-(u|0),fy=v-(v|0);
        const q=(1-fy)*(b[j]+(b[j+1]-b[j])*fx)+fy*(b[j+w]+(b[j+w+1]-b[j+w])*fx);
        sum+=q;sq+=q*q;cross+=q*samples[i+2];
      }
      return (cross-mean*sum/n)/Math.sqrt(energy*Math.max(1,sq-sum*sum/n));
    }
    let best={...guess,confidence:-1};
    function check(x,y,angle,scale){
      const confidence=score(x,y,angle,scale);
      if(confidence>best.confidence+.00001)best={x,y,angle,scale,confidence};
    }
    check(guess.x,guess.y,guess.angle,guess.scale);
    for(const factor of [1,.5,.25,.125]){
      for(let pass=0;pass<3;pass++){
        const {x,y,angle,scale}=best;
        for(let i=-1;i<=1;i++)for(let j=-1;j<=1;j++)check(x+2*i*factor,y+2*j*factor,angle,scale);
        const p=best;
        for(let i=-1;i<=1;i++)for(let j=-1;j<=1;j++)
          check(p.x,p.y,p.angle+4*i*factor,p.scale*(1+.05*j*factor));
        if(best===p&&p.x===x&&p.y===y)break;
      }
    }
    if(best.confidence<.66||Math.abs(best.angle-guess.angle)>15||Math.abs(Math.log(best.scale/guess.scale))>.23)return null;
    return best;
  }
  // Mantém os extremos e as maiores mudanças do percurso.
  function reduce(points,limit=24,anchor){
    const keep=[0,points.length-1];
    if(points.length<=2)return points;
    const seed=points.indexOf(anchor);
    if(seed>0&&seed<points.length-1&&limit>2)keep.splice(1,0,seed);
    while(keep.length<limit){
      let best=.18,at,index;
      for(let j=1;j<keep.length;j++){
        const a=points[keep[j-1]],b=points[keep[j]];
        for(let i=keep[j-1]+1;i<keep[j];i++){
          const p=points[i],u=(p.t-a.t)/(b.t-a.t);
          const err=Math.hypot(p.x-a.x-(b.x-a.x)*u,p.y-a.y-(b.y-a.y)*u,
            ((p.angle||0)-(a.angle||0)-((b.angle||0)-(a.angle||0))*u)*.22,
            ((p.scale||100)-(a.scale||100)-((b.scale||100)-(a.scale||100))*u)*.16);
          if(err>best){best=err;at=i;index=j}
        }
      }
      if(at==null)break;
      keep.splice(index,0,at);
    }
    return keep.map(i=>points[i]);
  }
  function wait(v,event,signal){
    return new Promise((ok,fail)=>{
      function done(e){
        clearTimeout(id);
        signal.removeEventListener('abort',done);
        v.removeEventListener(event,done);
        v.removeEventListener('error',done);
        if(e?.type===event)ok();
        else fail(new Error(signal.aborted?'Cancelado':'Não foi possível ler o vídeo do clipe.'));
      }
      const id=setTimeout(done,10000);
      v.addEventListener(event,done);v.addEventListener('error',done);
      signal.addEventListener('abort',done);
      if(signal.aborted)done();
    });
  }
  async function track(p,c,m,anchor,signal,progress){
    const v=document.createElement('video'),canvas=document.createElement('canvas');
    const ratio=p.cfg.width/p.cfg.height;
    const w=canvas.width=ratio>1?384:Math.round(384*ratio),h=canvas.height=ratio>1?Math.round(384/ratio):384;
    const g=canvas.getContext('2d',{willReadFrequently:true});
    v.preload='auto';v.muted=true;v.playsInline=true;
    const fps=p.cfg.fps||30,start=Math.ceil(c.startSec*fps-1e-7),end=Math.ceil(c.endSec*fps-1e-7)-1;
    if(end<=start)throw Error('Clipe muito curto para rastrear.');
    const seed=clamp(Math.floor(anchor*fps+1e-6),start,end),stride=Math.max(1,Math.round(fps/7));
    function transform(frame){
      const t=frame/fps;
      const z=p.cfg.zooms?.find(z=>t>=z.startSec&&t<z.endSec);
      if(z?.direction!=='framing')return [1,0,0];
      const q=p._recorteZoom(t);
      return [q[2],q[5]||0,q[4]||0];
    }
    const [z,ox,oy]=transform(seed);
    const sx=(m.x/100-.5)/z+.5+ox,sy=(m.y/100-.5)/z+.5+oy;
    const rx=clamp(Math.round(w*m.w*(m.scale||100)/36000/z),6,34),ry=clamp(Math.round(h*m.h*(m.scale||100)/36000/z),6,34);
    async function read(f){
      signal.throwIfAborted();
      const target=(f+.15)/fps;
      if(Math.abs(v.currentTime-target)>.0001||v.readyState<2){
        const ready=wait(v,'seeked',signal);
        v.currentTime=target;await ready;
      }
      g.drawImage(v,0,0,w,h);
      const rgba=g.getImageData(0,0,w,h).data,gray=new Uint8Array(w*h);
      for(let i=0;i<gray.length;i++)gray[i]=(rgba[i*4]*2+rgba[i*4+1]*5+rgba[i*4+2])>>3;
      return gray;
    }
    const keys=[];
    function add(frame,x,y,angle=0,scale=1){
      const [s,dx,dy]=transform(frame);
      const pos=(v,o)=>Math.round(clamp(((v-.5-o)*s+.5)*100,0,100)*100)/100;
      keys.push({t:Math.max(0,Math.round((frame/fps-c.startSec)*10000)/10000),x:pos(x,dx),y:pos(y,dy),
        angle:clamp(Math.round(((m.angle||0)+angle)*100)/100,-1080,1080),
        scale:clamp(Math.round((m.scale||100)*scale*s/z*100)/100,10,500)});
    }
    try{
      const ready=wait(v,'loadedmetadata',signal);
      v.src=p.video.currentSrc||p.video.src;await ready;
      const first=await read(seed);add(seed,sx,sy);
      const anchorKey=keys[0];
      let scanned=0,partial=false;
      for(const sign of [1,-1]){
        let x=sx*w,y=sy*h,prev=first,f=seed,angle=0,scale=1;
        let ref={img:first,x,y,angle,scale};
        const target=sign>0?end:start;
        while(f!==target){
          const next=clamp(f+sign*stride,start,end);
          const img=await read(next);
          const shift=match(prev,img,w,h,x,y,Math.min(rx,Math.floor(x)-1,w-Math.ceil(x)-2),Math.min(ry,Math.floor(y)-1,h-Math.ceil(y)-2),18);
          const guess={x:x+(shift?.dx||0),y:y+(shift?.dy||0),angle:angle-ref.angle,scale:scale/ref.scale};
          let pose=fit(ref.img,img,w,h,ref.x,ref.y,rx,ry,guess);
          if((!pose||pose.confidence<.78)&&shift&&prev!==ref.img){
            // Mudança de expressão ou de perspectiva. Reancorar só com textura confiável.
            const local=fit(prev,img,w,h,x,y,rx,ry,{...guess,angle:0,scale:1});
            if(local&&local.confidence>.84){
              ref={img:prev,x,y,angle,scale};pose=local;
            }
          }
          if(!pose){partial=true;break}
          x=pose.x;y=pose.y;angle=ref.angle+pose.angle;scale=ref.scale*pose.scale;
          add(next,x/w,y/h,angle,scale);prev=img;scanned+=Math.abs(next-f);f=next;
          progress(Math.round(100*scanned/(end-start)));
        }
      }
      if(keys.length<2)throw Error('Pouco contraste. Posicione a máscara sobre um detalhe visível.');
      return {keys:reduce(keys.sort((a,b)=>a.t-b.t),24,anchorKey),partial,frames:keys.length};
    }finally{v.removeAttribute('src');v.load()}
  }
  exports.KlipeTrack={match,fit,reduce,track};
})(typeof window==='undefined'?module.exports:window);
