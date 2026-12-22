const {test}=require('node:test');
const assert=require('node:assert/strict');
const {KlipeGrade:G}=require('../public/klipe_player.js');
test('nó antigo neutro mantém o offset zerado',()=>{
  const v=G.clean({wheels:{gain:[0,0,0]}});
  assert.deepEqual(v.wheels.offset,[0,0,0]);
  assert.equal(G.active(v),false);
});
test('offset alcança as três componentes e respeita bypass',()=>{
  const v=G.clean({wheels:{offset:[0,0,50]}});
  assert.equal(G.active(v),true);
  assert.deepEqual(Array.from(G.cube(v).slice(0,4)),[51,51,51,255]);
  assert.equal(G.active({...v,enabled:false}),false);
});
test('movimento da máscara interpola sem extrapolar ou alterar a origem',()=>{
  const m=G.clean().mask, keys=[{t:1,x:30,y:70},{t:3,x:60,y:50}];
  assert.equal(G.position(m,keys,0).x,30);
  assert.equal(G.position(m,keys,2).x,45);
  assert.equal(G.position(m,keys,2).y,60);
  assert.equal(G.position(m,keys,4).x,60);
  assert.equal(m.x,50);
});

const T=require('../public/klipe-color-track.js').KlipeTrack;
test('rastreia deslocamento com variação de luz e rejeita parede lisa',()=>{
  const w=70,h=54,a=new Uint8Array(w*h),b=a.slice();
  for(let i=0;i<w*h;i++){a[i]=(i*i+Math.floor(i/23))%211;b[i+5-w*3]=a[i]+30}
  const s=T.match(a,b,w,h,35,27,12,11,16);
  assert.equal(s.dx,5);assert.equal(s.dy,-3);
  assert.equal(T.match(a,new Uint8Array(a.length),w,h,35,27,12,11,16),null);
});
test('preserva extremos e virada ao comprimir o caminho',()=>{
  const p=Array.from({length:180},(_,t)=>({t,x:80-Math.abs(t-70)/3,y:40}));
  assert.deepEqual(T.reduce(p),[p[0],p[70],p[179]]);
});

test('reconhece rotação, translação e escala conhecidas sob variação de brilho',()=>{
  const w=120,h=88;
  function image(cx,cy,degrees,scale,add){
    const c=Math.cos(degrees*Math.PI/180)/scale,s=Math.sin(degrees*Math.PI/180)/scale;
    return Uint8Array.from({length:w*h},(_,i)=>{
      const x=i%w-cx,y=Math.floor(i/w)-cy,u=x*c+y*s,v=y*c-x*s;
      return 115+add+31*Math.cos(.42*u)+35*Math.sin(.25*v)+26*Math.sin(.3*(u+v));
    });
  }
  for(const [angle,scale] of [[7,1.12],[-6,.92],[0,1]]){
    const a=image(60,44,0,1,0),b=image(63,40,angle,scale,20);
    const m=T.fit(a,b,w,h,60,44,24,20,{x:62,y:41,angle:0,scale:1});
    assert.ok(m&&Math.abs(angle-m.angle)<1,JSON.stringify(m));
    assert.ok(Math.abs(scale-m.scale)<.015);
    assert.ok(Math.hypot(m.x-63,m.y-40)<.5);
    assert.equal(T.fit(a,new Uint8Array(a.length),w,h,60,44,24,20,m),null);
  }
});
test('ângulo e escala interpolam com fallback para chaves antigas',()=>{
  const m=G.clean({mask:{angle:-10,scale:80}}).mask;
  const keys=[{t:0,x:50,y:50},{t:2,x:50,y:50,angle:10,scale:120}];
  const mid=G.position(m,keys,1);
  assert.equal(mid.angle,0);assert.equal(mid.scale,100);
  assert.equal(G.position(m,keys,3).angle,10);
  assert.equal(G.position(m,keys,3).scale,120);
  assert.equal(G.clean().mask.scale,100);
});
test('redução conserva giro, aproximação e quadro de origem parado',()=>{
  const p=Array.from({length:32},(_,t)=>({t,x:40,y:50,angle:t===10?6:0,scale:t===20?110:100}));
  const reduced=T.reduce(p,12,p[15]);
  for(const i of [0,10,15,20,31])assert.ok(reduced.includes(p[i]));
});

const samples=[[200,136,110],[202,138,113],[198,134,107],[255,255,255],[10,8,5]];
test('pele: amostra rejeita cinzas, protege sombra, terno e neutros',()=>{
  assert.equal(G.skinFromSamples([[90,90,90],[255,255,255]]),null);
  const s=G.skinFromSamples(samples);
  assert.ok(G.skinWeight(s,200/255,136/255,110/255)>.95);
  for(const rgb of [[0,0,0],[1,1,1],[.5,.5,.5],[.1,.24,.48]])
    assert.equal(G.skinWeight(s,...rgb),0);
});
test('pele: seleção neutra não muda a cor, área e intensidade são independentes',()=>{
  const skin=G.skinFromSamples(samples),v=G.clean({skin}),at=(25+33*(17+33*14))*4;
  assert.equal(G.active(v),false);
  const ungraded=G.cube(v);
  assert.ok(ungraded[at+3]>220);
  assert.equal(ungraded[at],199);
  v.skin.red=-25;
  assert.ok(G.active(v));
  const pixels=G.cube(v);
  assert.ok(pixels[at]<ungraded[at]);
  const gray=4*(16+33*(16+33*16));
  assert.deepEqual(Array.from(pixels.slice(gray,gray+4)),[128,128,128,0]);
  v.skin.strength=0;
  assert.equal(G.active(v),false);
  assert.equal(G.cube(v)[at],199);
});
test('pele: regiões protegidas passam pela limpeza e pela interpolação',()=>{
  const mask={shape:1,protect:[[.3,-.18,.2,.1],[.3,.5,0,.1],[NaN,1,1,1],['a',0,1,1]]};
  const v=G.clean({skin:G.skinFromSamples(samples),mask});
  assert.deepEqual(v.mask.protect,[[.3,-.18,.2,.1]]);
  assert.deepEqual(G.position(v.mask,[{x:10,y:20,t:0,scale:122,angle:9}],0).protect,v.mask.protect);
  assert.equal(G.clean({mask}).mask.protect,undefined);
  assert.equal(G.clean({skin:{u:NaN,v:.2}}).skin,undefined);
});
test('pele: amostra de baixo brilho e matiz fora dos presets',()=>{
  const skin=G.skinFromSamples([[75,50,44],[80,58,50],[89,61,51]]);
  assert.ok(G.skinWeight(skin,80/255,58/255,50/255)>.8);
  assert.equal(G.clean({skin:{...skin,red:-500}}).skin.red,-40);
});
