(()=>{
  'use strict';
  if(!PROJETO)return;
  const panel=document.createElement('aside');
  panel.id='kr-notes';
  panel.innerHTML='<header><b>Revisão por quadro</b><button type="button" id="kr-sync">Atualizar</button></header>'+
    '<details style="margin-top:10px"><summary style="cursor:pointer">Trocar notas · Mac e Windows</summary><p>O JSON leva apenas os comentários desta versão e os responsáveis. Importar mantém as notas locais e ignora IDs repetidos.</p><button id="kr-export">Exportar JSON</button> <button id="kr-import">Importar notas</button><input id="kr-file" type="file" hidden accept=".json,application/json"></details>'+
    '<form><label>Comentário no quadro atual<textarea aria-label="Comentário no quadro atual" placeholder="O que precisa mudar?" required maxlength="1000" rows="2"></textarea></label>'+
    '<input maxlength="60" aria-label="Responsável" placeholder="Responsável · opcional">'+
    '<button class="kr-main">Marcar quadro</button></form>'+
    '<div role="status"></div><label><input type="checkbox"> Mostrar resolvidos</label><section></section>';
  const $=q=>panel.querySelector(q),form=$('form'),message=$('[role=status]'),owner=$('form input'),text=$('textarea'),filter=$('[type=checkbox]'),list=$('section');
  document.getElementById('main-area').append(panel);
  const style=document.createElement('style');
  style.textContent='#kr-notes{display:none;flex:0 0 clamp(234px,23vw,334px);font:12px/1.45 system-ui;background:#222428;color:#e1e6ec;border-left:1px solid #121315;padding:12px;overflow:auto;box-sizing:border-box}body.kw-classic-review #kr-notes{display:block}#kr-notes header,#kr-notes article>div{display:flex;align-items:center;gap:6px;justify-content:space-between}#kr-notes b{font-size:14px}#kr-notes :is(input:not([type=checkbox]),textarea,button){box-sizing:border-box;padding:6px;background:#17191c;color:inherit;border:1px solid #40454b;border-radius:4px;font:inherit}#kr-notes :is(input:not([type=checkbox]),textarea){width:100%;margin:4px 0;resize:vertical}#kr-notes button{cursor:pointer}#kr-notes button:disabled{opacity:.6;cursor:default}#kr-notes button:hover{border-color:#72dfcc}#kr-notes button.kr-main{background:#78e3ca;color:#132e29;width:100%;font-weight:700}#kr-notes form,#kr-notes article{padding:12px 0;border-bottom:1px solid #42454a}#kr-notes article p{overflow-wrap:anywhere;white-space:pre-wrap;margin:8px 0}#kr-notes [role=status],#kr-notes small{color:#b7c4cf;display:block;margin:8px 0}#kr-notes article>button{font-family:monospace;color:#78e3ca}#kr-notes [role=status][data-error]{color:#ffb399}';
  document.head.append(style);
  let data,busy=false;
  const msg=(s,err=false)=>{message.toggleAttribute('data-error',err);message.textContent=s};
  function draw(){
    list.replaceChildren();
    if(!data)return;
    const items=data.notes.filter(n=>filter.checked||!n.done);
    if(!items.length)list.textContent=filter.checked?'Nenhum comentário.':'Sem pendências.';
    for(const n of items){
      const row=document.createElement('article');
      const make=(tag,str,parent=row)=>{const el=document.createElement(tag);el.textContent=str;parent.append(el);return el};
      const old=n.revision!==NLE.liveSync.revision;
      const seek=make('button',KlipeEdit.code(n.frame/n.fps,n.fps));
      seek.disabled=old;
      seek.onclick=()=>{
        if(n.revision!==NLE.liveSync.revision)return draw();
        NLE.preview.pause();NLE.preview.seekTo(n.frame/n.fps);
      };
      make('small',(old?'Versão anterior · ':'Quadro '+n.frame+' · ')+n.revision.slice(0,7)+(n.done?' · Resolvido':''));
      make('p',n.text);
      const line=make('div',''),assign=make('input','',line);
      assign.value=n.owner;assign.maxLength=60;assign.placeholder='Sem responsável';assign.setAttribute('aria-label','Responsável pelo quadro '+n.frame);
      make('button','Atribuir',line).onclick=()=>request({action:'assign',id:n.id,owner:assign.value});
      make('button',n.done?'Reabrir':'Resolver').onclick=()=>request({action:'status',id:n.id,done:!n.done});
      list.append(row);
    }
  }
  async function request(op){
    if(busy)return;
    const write=op.action!=='list',live=NLE.liveSync;
    if(write&&(!data||!live.revision||live.revision!==data.revision||live.applyingRemote||live.saving))
      return msg('A versão mudou. Reabra a montagem salva para revisar.',true);
    if(['add','merge'].includes(op.action)&&(live.fingerprint()!==live.savedFingerprint||NLE._pagina==='cut'||NLE.shortsPanel._clipMode))
      return msg('Comente na montagem salva. Há uma edição temporária aberta.',true);
    busy=true;
    try{
      const res=await fetch('/api/review/frames',{method:'POST',headers:{'Content-Type':'application/json','X-Klipe-Review':'1'},
        body:JSON.stringify({...op,revision:live.revision,version:data?.version})});
      const result=await res.json();
      const prior=data?.notes?.length||0;
      if(res.ok||res.status===409){data=result;draw()}
      if(!res.ok)return msg(result.error||'Falha ao salvar.',true);
      if(op.action==='merge')return msg((result.notes.length-prior)+' notas novas · Sem substituições');
      if(op.action==='add'&&text.value===op.text)text.value='';
      msg(result.revision!==live.revision?'A versão salva mudou. Reabra o projeto.':result.notes.filter(n=>!n.done).length+' em aberto · Neste computador');
    }catch{msg('Notas indisponíveis. Tente atualizar.',true)}
    finally{busy=false}
  }
  $('#kr-export').onclick=()=>{
    if(!data||data.revision!==NLE.liveSync.revision||busy)return msg('Atualize a revisão primeiro.',true);
    const notes=data.notes.filter(n=>n.revision===data.revision);
    if(!notes.length)return msg('Nenhuma nota nesta versão salva.');
    const body=JSON.stringify({format:'klipe-review-1',project:PROJETO,revision:data.revision,notes});
    const link=document.createElement('a');
    link.download=PROJETO+'-notas-'+data.revision.slice(0,8)+'.json';
    link.href=URL.createObjectURL(new Blob([body],{type:'application/json'}));
    link.click();setTimeout(()=>URL.revokeObjectURL(link.href),30000);
  };
  $('#kr-import').onclick=()=>{if(!busy){$('#kr-file').value='';$('#kr-file').click()}};
  $('#kr-file').onchange=async()=>{
    const file=$('#kr-file').files[0];if(!file)return;
    try{
      if(file.size>16*1024*1024)throw Error();
      const pack=JSON.parse(await file.text());
      if(pack.format!=='klipe-review-1'||pack.project!==PROJETO||pack.revision!==data?.revision||!Array.isArray(pack.notes))
        return msg('Escolha as notas da mesma montagem e versão salva.',true);
      await request({action:'merge',package:pack});
    }catch{msg('Arquivo de notas inválido ou maior que 16 MB.',true)}
  };
  form.onsubmit=e=>{
    e.preventDefault();
    if(!text.value.trim())return msg('Escreva um comentário.',true);
    const s=NLE.sm.getState();NLE.preview.pause();
    request({action:'add',text:text.value,owner:owner.value,frame:Math.min(Math.round(s.videoDuration*s.fps)-1,Math.round(s.playhead*s.fps))});
  };
  panel.addEventListener('keydown',e=>{if(e.target.matches('input,textarea'))e.stopPropagation()});
  filter.onchange=draw;
  const refresh=()=>request({action:'list'});
  // Marcar uma nota no mesmo instante em que o editor mostra a posição.
  function stamp(){
    if(active){
      const s=NLE.sm.getState();
      const label='Marcar · '+KlipeEdit.code(s.playhead,s.fps);
      const b=form.querySelector('button');
      if(b.textContent!==label)b.textContent=label;
    }
  }
  const display=document.getElementById('vtime');
  if(display)new MutationObserver(stamp).observe(display,{childList:true,subtree:true,characterData:true});
  $('#kr-sync').onclick=refresh;
  let active=false;
  function check(){
    const on=document.body.classList.contains('kw-classic-review')&&!!NLE.liveSync.revision;
    if(on&&!active)refresh();
    active=on;
    if(on)stamp();
  }
  new MutationObserver(check).observe(document.body,{attributeFilter:['class']});
  window.addEventListener('klipe:editor-ready',check);
  check();
})();
