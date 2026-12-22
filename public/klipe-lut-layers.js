// A ordem visual é também a ordem de processamento, de cima para baixo.
window.KlipeLutUI = (() => {
  'use strict';
  const stack = window.KlipeLutStack;
  const storageKey = 'klipe.lut.presets.v1';
  const library = new Map();
  const safeKey = k => typeof k === 'string' && /^[a-zA-Z0-9_-]+$/.test(k);
  async function load() {
    if (library.size) return;
    try {
      const r=await fetch('/klipe_lut_library/catalog.json',{cache:'no-cache'});
      if (!r.ok) throw Error('biblioteca indisponível');
      for (const [k,v] of Object.entries(await r.json())) {
        if (stack.shared(k) && typeof v==='string') library.set(k,v);
      }
    } catch(error) { console.warn('Biblioteca de LUTs',error); }
  }
  const html = x=>String(x).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('"','&quot;');
  const readPresets = () => {
    try {
      const list=JSON.parse(localStorage.getItem(storageKey)||'[]');
      return Array.isArray(list)?list.filter(p=>p && typeof p.name==='string' && Array.isArray(p.nodes)):[];
    } catch { return []; }
  };
  const icons={
    on:'<path d="M2 12Q12 -3 22 12Q12 27 2 12Z"/><circle cx="12" cy="12" r="3"/>',
    off:'<path d="m3 3 18 18M9 5q7-2 13 7l-3 3M6 7l-4 5q6 9 14 6"/>',
    up:'<path d="m6 14 6-6 6 6"/>',down:'<path d="m6 10 6 6 6-6"/>',
    close:'<path d="m6 6 12 12M6 18 18 6"/>',
    grip:'<path d="M9 5v.5m6-.5v.5M9 12v.5m6-.5v.5M9 19v.5m6-.5v.5" stroke-width="3"/>',
    save:'<path d="M4 3h12l4 4v14H4ZM8 3v6h8V3M8 21v-7h8v7"/>'
  };
  const icon=k=>'<svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round">'+icons[k]+'</svg>';
  function restore(player) {
    if (!player?.bypassLuts) return;
    player.bypassLuts=false;
    player.desenhar();
  }
  function mount(host,clip,sm,editor) {
    if (!host) return;
    const player=()=>editor.preview?.p;
    const notify=msg=>editor.showToast(msg,true);
    const local=new Map(Object.entries(sm.getState().cameraLuts||{}).filter(([k])=>safeKey(k)));
    const available=new Map([...library,...local]);
    const nodes=()=>stack.layers(clip).map(n=>({key:n.key || '',mix:Math.max(0,Math.min(100,Number(n.mix??100))),enabled:n.enabled!==false}));
    const projectKey=k=>stack.shared(k) ? k.slice(6) : k;
    const resolve=k=>local.has(projectKey(k)) ? projectKey(k) : available.has(k) ? k : 'KLlib_'+k;
    const log=k=>/^(Chroma_|Natural$|Calido$|Suave$|Contraste$)/.test(projectKey(k));
    const options=(key,first)=>{
      const group=(name,items)=>!items.length?'':'<optgroup label="'+name+'">'+items.map(([k,v])=>
        '<option value="'+k+'" '+(k===key?'selected':'')+'>'+html(v)+'</option>').join('')+'</optgroup>';
      const project=group('Perfis do projeto',[...local]);
      const common=[...library].filter(([k])=>!local.has(projectKey(k))||key===k);
      const hlg=group('Câmera · HLG',common.filter(([k])=>projectKey(k)==='HLG_Estudio'));
      const finish=group('Acabamento · Rec.709',common.filter(([k])=>!log(k)&&projectKey(k)!=='HLG_Estudio'));
      const camera=group('Câmera · S-Log3',common.filter(([k])=>log(k)));
      return '<option value="">Escolher LUT…</option>'+(first?project+camera+hlg+finish:finish+project+camera+hlg);
    };
    function compare(before) {
      const p=player();
      if (!p) return;
      p.bypassLuts=before;
      host.querySelectorAll('[data-compare]').forEach(btn=>btn.setAttribute('aria-pressed',String(btn.dataset.compare===(before?'before':'after'))));
      p.desenhar();
    }
    function commit(next,undo=true,redraw=true) {
      const active=next.filter(n=>n.enabled!==false&&n.key).map(n=>n.key);
      if(new Set(active).size!==active.length){
        draw();return notify('Esta LUT já está ativa no clipe. Ajuste a intensidade na camada existente.');
      }
      if (undo) sm.pushUndo();
      // Copy-on-write também preserva segmentos criados com Split.
      clip.lutLayers=next;
      clip.cameraLut=next[0]?.enabled ? next[0].key : '';
      clip.lutMix=next[0]?.mix??100;
      if (player()?.bypassLuts) compare(false);
      editor.syncPlayerFromState();
      if (redraw) draw();
    }
    async function apply(next) {
      const p=player();
      if (!p?._luts) return notify('Aguarde o carregamento do vídeo.');
      if(next.length>stack.limit || next.some(n=>n.key && !available.has(n.key))) {
        return notify('A combinação usa LUTs ausentes neste projeto.');
      }
      const old=clip.lutLayers;
      try {
        host.inert=true;
        await Promise.all(next.filter(n=>n.key).map(n=>p.prepareLut(n.key)));
        if (host.isConnected && sm.findClip(clip.id)?.clip===clip && old===clip.lutLayers) commit(next);
      } catch(e) { notify('Não foi possível carregar o LUT. '+e.message); draw(); }
      finally { host.inert=false; }
    }
    function move(from,to) {
      const list=nodes();
      if (!list[from]||!list[to]||from===to) return;
      list.splice(to,0,list.splice(from,1)[0]);
      commit(list);
    }
    // Apenas orientação. A identificação é da biblioteca, não da câmera do arquivo.
    const camera=k=>log(k)||projectKey(k)==='HLG_Estudio';
    const warn=()=>{
      const current=sm.getState();
      const active=nodes().filter(n=>stack.strength(n)>0);
      const profiles=active.filter(n=>camera(n.key));
      const messages=[];
      if(profiles.length>1)messages.push('Há mais de um perfil de câmera ativo. Confira se a conversão está sendo repetida.');
      if(profiles.length && (window.KlipeBase?.isDerived(current.videoSrc) || current.studioGrade?.treatedSrc && current.studioGrade.treatedSrc===current.videoSrc))
        messages.push('A fonte tratada já está em Rec.709. Confira se a LUT de câmera é necessária.');
      if(profiles.length && !camera(active[0].key))
        messages.push('Há uma camada antes do perfil de câmera. Confira se ela espera Log, HLG ou Rec.709.');
      if(profiles.some(n=>n.mix<100))
        messages.push('Perfil de câmera parcialmente aplicado. Se for uma conversão técnica, mantenha-a completa e ajuste a força do acabamento separadamente.');
      const notice=host.querySelector('.kl-warning');
      notice.textContent=messages.join(' ');
      notice.hidden=!messages.length;
    };
    function draw() {
      const list=nodes(), presets=readPresets();
      const max=list.length>=stack.limit;
      const btn=(action,glyph,label,disabled=false,attrs='')=>'<button type="button" data-do="'+action+'" title="'+label+'" aria-label="'+label+'" '+(disabled?'disabled ':'')+attrs+'>'+icon(glyph)+'</button>';
      const cards=list.map(({key,mix,enabled},i)=>{
        const n=i+1;
        return '<div class="kl-node '+(enabled?'':'kl-muted')+'" data-pos="'+i+'">'+
          '<div class="kl-head"><span class="kl-grip" draggable="true" title="Arraste para reordenar">'+icon('grip')+'</span>'+
          '<b>'+String(n).padStart(2,'0')+'</b><span class="kl-label">'+(key?(camera(key)?'Câmera':'Acabamento'):'Camada')+'</span>'+
          btn('toggle',enabled?'on':'off',(enabled?'Desativar':'Ativar')+' camada '+n,false,'aria-pressed="'+enabled+'"')+
          btn('up','up','Subir camada '+n,i===0)+btn('down','down','Descer camada '+n,i===list.length-1)+btn('remove','close','Remover camada '+n)+'</div>'+
          '<select aria-label="LUT da camada '+n+'" data-lut>'+options(key,!i)+'</select>'+
          '<div class="kl-mix"><input data-strength type="range" min="0" max="100" aria-label="Intensidade da camada '+n+'" value="'+mix+'">'+
          '<input data-strength type="number" min="0" max="100" aria-label="Percentual da camada '+n+'" value="'+mix+'"><span>%</span></div></div>';
      }).join('');
      host.innerHTML='<div class="kl-title"><strong>Camadas de LUT</strong><span class="kl-switch"><button data-compare="before" aria-pressed="false" title="Ignorar as camadas na prévia">Antes</button><button data-compare="after" aria-pressed="true">Depois</button></span></div>'+
        '<div class="kl-flow">'+cards+'</div>'+
        '<div class="kl-warning" role="status" hidden></div>'+
        '<div class="kl-actions"><button data-do="add" '+(max?'disabled':'')+'>'+(max?'6 camadas · limite':'+ Adicionar LUT')+'</button>'+
        '<button data-do="preset" '+(!list.some(n=>n.key)?'disabled':'')+' title="Salvar combinação neste navegador">'+icon('save')+' Salvar combinação</button></div>'+
        '<div class="kl-presets"><select data-presets aria-label="Combinações salvas" '+(!presets.length?'disabled':'')+'><option value="">'+(presets.length?'Aplicar combinação…':'Nenhuma combinação salva')+'</option>'+
        presets.map((p,i)=>'<option value="'+i+'">'+html(p.name)+'</option>').join('')+'</select></div>'+
        '<div class="kl-entry" hidden><input placeholder="Nome da combinação" aria-label="Nome da combinação" maxlength="50"><button data-do="store">Salvar</button>'+btn('cancel','close','Cancelar')+'</div>';
      warn();
      const each=(sel,fn)=>host.querySelectorAll(sel).forEach(fn);
      each('[data-compare]',el=>el.onclick=()=>compare(el.dataset.compare==='before'));
      const entry=host.querySelector('.kl-entry'),name=entry.querySelector('input');
      function save() {
        const label=name.value.trim();
        if (!label) return name.focus();
        const all=readPresets();
        if (all.some(p=>p.name===label)) return notify('Já existe uma combinação com esse nome.');
        const portable=nodes().map(n=>({...n,key:library.has('KLlib_'+n.key)?'KLlib_'+n.key:n.key}));
        try { localStorage.setItem(storageKey,JSON.stringify([...all,{name:label,nodes:portable}])); }
        catch { return notify('Sem espaço para guardar a combinação.'); }
        draw();
        editor.showToast('Combinação salva neste navegador.');
      }
      name.onkeydown=e=>{
        e.stopPropagation();
        if(e.key==='Enter'){e.preventDefault();save();}
        if(e.key==='Escape') entry.hidden=true;
      };
      host.querySelector('[data-presets]').onchange=e=>{
        if(e.target.value==='')return;
        const chosen=presets[+e.target.value];e.target.value='';
        apply(chosen.nodes.map(n=>({key:n.key?resolve(n.key):'',mix:Math.min(100,Math.max(0,Number(n.mix)||0)),enabled:n.enabled!==false})));
      };
      each('[data-do]',el=>el.onclick=()=>{
        const i=Number(el.closest('[data-pos]')?.dataset.pos);
        const next=nodes();
        switch(el.dataset.do){
          case 'add':
            if(!max) {
              commit([...next,{key:'',enabled:true,mix:100}]);
              const sel=host.querySelector('.kl-node:last-child select');
              sel.focus({preventScroll:true});sel.scrollIntoView({block:'nearest'});
            }
            break;
          case 'up':move(i,i-1);break;
          case 'down':move(i,i+1);break;
          case 'toggle':next[i].enabled=!next[i].enabled;commit(next);break;
          case 'remove':next.splice(i,1);commit(next);break;
          case 'preset':entry.hidden=false;name.focus();break;
          case 'store':save();break;
          case 'cancel':entry.hidden=true;break;
        }
      });
      let from=null;
      each('.kl-node',row=>{
        const i=+row.dataset.pos;
        row.querySelector('[data-lut]').onchange=e=>{
          const next=nodes();next[i].key=e.target.value;next[i].enabled=true;apply(next);
        };
        const sliders=row.querySelectorAll('[data-strength]');
        sliders.forEach(el=>{
          let dragging=false;
          el.oninput=()=>{
            if(el.value==='')return;
            const val=Math.min(100,Math.max(0,Math.round(+el.value)));
            const next=nodes();next[i].mix=val;
            sliders.forEach(o=>{if(o!==el)o.value=val;});
            commit(next,!dragging,false);dragging=true;warn();
          };
          el.onchange=el.onblur=()=>{dragging=false;el.value=nodes()[i]?.mix??100;};
        });
        row.ondragstart=e=>{if(!e.target.closest('.kl-grip'))return;from=i;e.dataTransfer.setData('text/plain',String(i));e.dataTransfer.effectAllowed='move';};
        row.ondragover=e=>{if(from!==null){e.preventDefault();row.classList.add('kl-over');}};
        row.ondragleave=()=>row.classList.remove('kl-over');
        row.ondrop=e=>{if(from!==null){e.preventDefault();row.classList.remove('kl-over');move(from,i);from=null;}};
        row.ondragend=()=>{from=null;each('.kl-over',r=>r.classList.remove('kl-over'));};
      });
    }
    draw();
  }
  return {load,mount,restore};
})();
