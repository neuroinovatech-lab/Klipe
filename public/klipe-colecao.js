(function(host){
'use strict';
const cards=[
 ['condensed','Título amarelo','Como fazer|edições melhores','FFC635',''],
 ['glass','Interface de vidro','Escolha|seu estilo','69D8FC',''],
 ['grid','Grid em movimento','Na prática|passo a passo','5DDCF8',''],
 ['it','It Girl','Detalhes|que inspiram','C24174',''],
 ['compare','Antes e depois','Veja a|diferença','FFA3C4',''],
 ['phones','Fone 3D','Escute|os detalhes','72E7FF','phones'],
 ['phone','Celular 3D','Tudo|na sua mão','FF875E','phone'],
 ['laptop','Notebook 3D','Sua ideia|ganha vida','AC95FF','laptop'],
 ['serum','Frasco 3D','Textura e|hidratação','FF9ECB','serum'],
 ['tiles','Mosaico 3D','Nossa história|em imagens','FFBD46','tiles'],
 ['script','Caligrafia','A criatividade|precisa de espaço','FFEECC',''],
 ['camera','Câmera 3D','Outro|ponto de vista','FFB443','camera'],
 ['cards','Cartões 3D','Suas ideias|em movimento','FEA44D','cards'],
 ['voice','Microfone 3D','Encontre|a sua voz','FFCA50','mic'],
 ['shards','Fragmentos 3D','Quebre|o padrão','FFFBD6','shards'],
 ['panes','Painéis 3D','Um novo|começo','42CBFF','panes'],
 ['bold','Identidade clara','Sua marca|em destaque','FFCB66',''],
 ['red','Identidade vermelha','Seu próximo|passo','FF4E46',''],
 ['hand','Feito à mão','Em cada|detalhe','FFE039',''],
 ['beauty','Beleza editorial','A beleza|do cuidado','FFABD3','']
].map(([mode,name,example,color,model])=>({mode,name,example,accent:'#'+color,model}));
function setup3D(model,spin=1){
  const [angle,pitch,tilt,speed]=({
    camera:[7,12,0,28],mic:[-36,7,13,23],serum:[-40,8,-9,36],phones:[-44,10,-7,29],
    phone:[-30,7,-10,56],laptop:[-35,19,0,23],cards:[-23,9,-5,14],
    shards:[-27,16,0,48],tiles:[-22,10,5,13],panes:[-32,12,7,21]
  })[model]||[0,10,0,20];
  return {camYaw:spin?angle*spin:22,camPitch:pitch,camRoll:tilt,camSpin:speed*spin};
}
function create(mode,text,startSec,duration,opt={}){
  const p=cards.find(p=>p.mode===mode);
  if(!p||duration<.25)return;
  const d=duration,u=Math.min(.32,d*.31),pop=['camera','condensed','it','bold','shards'].includes(mode);
  const mask=['grid','hand','script','glass','red'].includes(mode);
  const g={links:{transform:'layer',merge:mask?'mask':'transform',out:'merge',...(mask?{mask:'transform'}:{})},
    values:{mx:50,my:50,mh:100,mw:112},keys:{scale:[[0,pop?.63:.92],[u*.73,pop?1.065:1],[u,1],[d,1.025]],
    opacity:[[0,0],[u*.6,1],[d-u*.5,1],[d,0]]},ease:'smooth',shape:'rect',invert:false};
  if(mask)g.keys.mw=[[0,0],[u*1.2,108],[d,108]];
  if(mode==='script'||mode==='it')g.keys.rotation=[[0,-6],[u,1],[d,-1]];
  if(p.model)Object.assign(g.values,setup3D(p.model,opt.spin??1));
  return {id:'kv-'+crypto.randomUUID(),startSec,endSec:startSec+d,style:'cena',text:text.trim()||p.example,
    cena:{duracao:d,camadas:[{tipo:'retangulo',larg:1,alt:1,cor:'#000000',opacidade:0}]},
    fusion:g,opcoes:{klipeVolume:{mode,model:p.model,version:p.model?3:2,accent:opt.accent||p.accent,spin:opt.spin??1}}};
}
host.KlipeColecao={cards,create,setup3D};
})(typeof window==='undefined'?module.exports:window);
