/* Planejamento independente do monitor. A análise só produz uma proposta. */
(function(exports){
  'use strict';
  function targets(scope,clips,current,selected,first){
    if(scope==='all')return clips;
    if(scope==='selection')return clips.filter(c=>selected.has(c.id));
    if(scope==='camera'&&current){
      if(current.cameraGroup)return clips.filter(c=>c.cameraGroup===current.cameraGroup);
      const key=first(current);
      return key?clips.filter(c=>!c.cameraGroup&&first(c)===key):[];
    }
    return current?[current]:[];
  }
  function plan(list,source,limit){
    const ready=[],review=new Map();
    let kept=0;
    for(const c of list){
      if(c.advancedGrade?.skin||c.colorNodes?.some(n=>n.skin)){kept++;continue}
      if((c.colorNodes?.length||0)>=limit){review.set(c.id,'Sem espaço para um nó');continue}
      if(c.transformEnabled!==false&&(['posX','posY','rotation','pitch','yaw'].some(k=>Number(c[k]??0)!==0)||
        Number(c.scaleX??c.scale??1)!==1||Number(c.scaleY??c.scale??1)!==1||c.flipX||c.flipY)){
        review.set(c.id,'Ajuste a máscara no enquadramento manual');continue;
      }
      if((c.src&&c.src!==source)||c.srcStart&&Math.abs(c.srcStart-c.startSec)>.0001||c.speed&&c.speed!==1){
        review.set(c.id,'Confira a fonte ou a velocidade');continue;
      }
      ready.push(c);
    }
    return {ready,review,kept};
  }
  function build(row,G,tracker,strength){
    if(row.issue)return {issue:row.issue};
    const {face,keys}=row;
    if(!face||!Array.isArray(keys)||!keys.length)throw Error('Resultado de análise incompleto.');
    const tone=G.skinFromSamples(face.samples);
    if(!tone)return {issue:'Pouca cor na amostra'};
    const skin={...tone,light:10,red:-10,saturation:-7,strength};
    const mask={shape:1,x:face.x,y:face.y,w:face.w,h:face.h,angle:face.angle,protect:face.protect,soft:25};
    const points=tracker.reduce(keys,24,keys[Math.floor(keys.length/2)]);
    return {node:{...G.clean({skin,mask}),skin,name:'Pele',keys:points},
      issue:row.short?'Plano curto. Confira a seleção.':''};
  }
  async function read(response,count,progress){
    if(!response.ok)throw Error((await response.json()).error||'Erro na análise.');
    const reader=response.body.getReader(),decoder=new TextDecoder(),rows=[];
    let pending='',finished=false;
    while(true){
      const {value,done}=await reader.read();
      pending+=decoder.decode(value,{stream:!done});
      const lines=pending.split('\n');pending=lines.pop();
      for(const line of lines){
        if(!line.trim())continue;
        const data=JSON.parse(line);
        if(data.error)throw Error(data.error);
        if(data.done){finished=true;continue}
        if(finished||data.index!==rows.length||rows.length>=count)throw Error('Sequência de planos inválida.');
        rows.push(data);progress(rows.length);
      }
      if(done)break;
    }
    if(!finished||pending.trim()||rows.length!==count)throw Error('Análise interrompida. Nenhuma alteração.');
    return rows;
  }
  exports.KlipeBatch={targets,plan,build,read};
})(typeof window==='undefined'?module.exports:window);
