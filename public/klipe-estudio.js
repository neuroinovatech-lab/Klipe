/* Fonte de estúdio da V1. O projeto só muda em memória até o Save do editor. */
window.KlipeEstudio = (() => {
  'use strict';
  const grades = ['cameraLut', 'lutFrom', 'lutMix', 'lutFadeSec', 'lutLayers', 'advancedGrade','colorNodes','cameraGrade','cameraGroup'];
  const clone = value => JSON.parse(JSON.stringify(value));
  const clean = src => String(src || '').replace(/^\/+/, '');
  const derived = src => /(^|\/)estudio-azul-[\w-]+\.mp4$/i.test(clean(src));
  const local = (slug,src) => typeof src === 'string' && clean(src).startsWith('projects/'+slug+'/')
    && !src.split('/').some(part => part === '..' || part === '.') && !/[\\?#]/.test(src);
  const active = s => s.studioGrade && s.studioGrade.treatedSrc === s.videoSrc;
  const tasks = new WeakMap();
  const videoTracks = s => s.tracks.filter(t => t.type === 'video' && t.clips.length);
  const copyColors = c => Object.fromEntries(grades.filter(k => c[k] != null).map(k => [k,c[k]]));
  function validate(sm,editor,slug,src) {
    const s = sm.getState(), tracks = videoTracks(s);
    if (editor.shortsPanel?._clipMode || sm !== editor.sm || src !== s.videoSrc ||
        !tracks.length || slug !== editor.projectManager._getActiveSlug())
      throw Error('A fonte mudou. Selecione o vídeo principal novamente.');
    if (!local(slug,src)) throw Error('Importe o vídeo na pasta deste projeto.');
    if (tracks.some(t => t.locked)) throw Error('Desbloqueie a faixa de vídeo para continuar.');
    if (tracks.some(t => t.clips.some(c => c.src && clean(c.src) !== clean(src))))
      throw Error('O tratamento requer uma única fonte em todos os cortes do vídeo principal.');
    return tracks.flatMap(t => t.clips);
  }

  // Guardar somente os ajustes de cor. Ao voltar, não desfazer mudanças de
  // tempo, enquadramento ou áudio realizadas depois de aplicar o tratamento.
  function swap(sm,editor,slug,src,result) {
    const clips = validate(sm,editor,slug,src), s = sm.getState();
    const before = active(s) ? s.studioGrade : null;
    const target = before ? before.originalSrc : result;
    if (!local(slug,target) || (before ? !Array.isArray(before.clips) : !derived(target)))
      throw Error('A fonte de destino não pertence a este projeto.');
    const stored = before || clone({
      originalSrc:src, treatedSrc:target, colorCorrection:s.colorCorrection || {}, videoNoise:s.videoNoise || 0,
      clips:clips.map(c => ({id:c.id,startSec:c.startSec,endSec:c.endSec,color:copyColors(c)}))
    });
    const previous = new Map(stored.clips.map(c => [c.id,c]));
    sm.pushUndo(['videoSrc','studioGrade','colorCorrection','videoNoise']);
    for (const c of clips) {
      c.src = target;
      for (const key of grades) delete c[key];
      if (before) {
        // Um corte criado depois do tratamento ganhou novo ID.
        const record = previous.get(c.id) || before.clips.find(old =>
          c.startSec >= old.startSec && c.startSec < old.endSec);
        if (record?.color) Object.assign(c,clone(copyColors(record.color)));
      }
    }
    s.videoSrc = target;
    if (before) {
      s.colorCorrection = clone(before.colorCorrection || {});
      s.videoNoise = before.videoNoise || 0;
      delete s.studioGrade;
    } else {
      s.studioGrade = stored;
      s.videoNoise = 0;
      s.colorCorrection = {};
    }
    sm.notify();
    editor.renderer.renderAll();
    editor.renderProperties();
    editor.syncPlayerFromState();
    editor.showToast((before ? 'Fonte e cores originais restauradas.' : 'Estúdio aplicado à V1.') +
      ' Use Save para manter a mudança.');
  }

  async function request(slug,src,id,h264) {
    const headers = {'X-Projeto':slug, 'Content-Type':'application/json'};
    const url = id ? '/api/estudio/'+encodeURIComponent(id)+'?slug='+encodeURIComponent(slug) : '/api/estudio';
    const response = await fetch(url, {headers,cache:'no-store',credentials:'same-origin',
      ...(id ? {} : {method:'POST',body:JSON.stringify({slug,src,h264})})});
    const job = await response.json().catch(() => null);
    if (!response.ok || !job || job.status === 'error')
      throw Error(job?.message || job?.error || 'Não foi possível consultar o Estúdio. Confira o servidor local.');
    return job;
  }

  async function run(sm,editor,slug,src,refresh) {
    const task = {refresh,progress:0,message:'Analisando luz e enquadramento…'};
    tasks.set(sm,task);
    task.refresh();
    try {
      validate(sm,editor,slug,src);
      const h264 = !document.createElement('video').canPlayType('video/mp4; codecs="hvc1.2.4.L153.B0"');
      let job = await request(slug,src,null,h264);
      while (job.status === 'running' && job.id) {
        task.progress = Math.max(0,Math.min(100,Number(job.progress)||0));
        task.message = job.message || 'Tratando a imagem…';
        task.refresh();
        await new Promise(resolve => setTimeout(resolve,1000));
        job = await request(slug,src,job.id,h264);
      }
      if (job.status !== 'done' || !job.src) throw Error('A versão tratada não ficou disponível.');
      tasks.delete(sm);
      swap(sm,editor,slug,src,job.src);
    } catch (error) {
      tasks.delete(sm);
      task.refresh(error.message);
      editor.showToast(error.message,true);
    }
  }

  function mount(host,clip,sm,editor) {
    const panel = host.querySelector('[data-ccsubpanel2="basico"]');
    if (!panel || sm !== editor.sm || editor.shortsPanel?._clipMode) return;
    const slug = editor.projectManager._getActiveSlug(), s = sm.getState(), src = s.videoSrc;
    if(window.KlipeBase?.panel(panel,src))return;
    const applied = active(s);
    const box = document.createElement('section');
    box.className = 'cc-section';
    box.dataset.estudio = '';
    box.innerHTML = '<div class="cc-section-header"><span class="title">Estúdio azul e âmbar</span></div>'
      + '<p style="font-size:11px;line-height:1.45;color:var(--med);margin:6px 0 9px"></p>'
      + '<button type="button" class="prop-btn accent" style="width:100%;padding:8px;font-size:11px"></button>'
      + '<progress max="100" hidden style="width:100%;height:6px;margin-top:8px;accent-color:var(--accent)"></progress>'
      + '<div role="status" style="font-size:10px;line-height:1.45;margin-top:6px;overflow-wrap:anywhere"></div>';
    panel.prepend(box);
    const button = box.querySelector('button'), bar = box.querySelector('progress'), status = box.querySelector('[role=status]');
    box.querySelector('p').textContent = applied
      ? 'Ativo em toda a V1. Voltar recupera as cores anteriores e substitui os ajustes de cor feitos sobre esta versão.'
      : '16:9 SDR Rec.709. Câmera fixa, pessoa ao centro, fundo azul e luz quente. Use uma fonte sem Log. Trata a V1 inteira e guarda os ajustes anteriores.';
    if (applied && local(slug,src) && derived(src)) {
      const link = document.createElement('a');
      link.textContent = 'Baixar fonte tratada';
      link.href = '/'+clean(src);
      link.download = 'Estudio-azul-e-ambar.mp4';
      link.title = 'Arquivo completo com áudio, sem os cortes e títulos da timeline';
      link.style.cssText = 'display:inline-block;color:var(--accent);font-size:11px;margin-top:8px;text-decoration:underline';
      box.append(link);
    }
    function refresh(error) {
      const task = tasks.get(sm);
      bar.hidden = !task;
      bar.value = task?.progress || 0;
      button.disabled = !!task;
      button.textContent = task ? 'Processando · '+Math.floor(task.progress)+'%' :
        applied ? 'Voltar ao original' : 'Analisar e aplicar';
      status.style.color = error ? '#ffae92' : 'var(--med)';
      status.textContent = error || task?.message || (applied ? 'Use Save para manter a versão. O download inclui a fonte inteira, sem cortes ou títulos.' :
        'Cor, redução de ruído e nitidez seletiva. O original fica intacto.');
    }
    if (tasks.has(sm)) tasks.get(sm).refresh = refresh;
    refresh();
    button.onclick = () => {
      if (tasks.has(sm)) return;
      try {
        if (applied) return swap(sm,editor,slug,src);
        if (derived(src)) throw Error('Esta mídia já recebeu o tratamento. Selecione o original.');
        run(sm,editor,slug,src,refresh);
      } catch (error) {
        refresh(error.message);
      }
    };
  }

  // O player mantém o decoder entre atualizações. Reabri-lo só ao entrar
  // ou sair da versão de Estúdio, inclusive em Desfazer e Refazer.
  function sync(controller,config) {
    const p = controller.p, next = config.videoSrc, old = p?.cfg?.videoSrc;
    if (!p?.video || !next || old === next || !(derived(old) || derived(next) || window.KlipeBase?.isDerived(old) || window.KlipeBase?.isDerived(next))) return;
    controller.pause();
    p.monitorCleanup?.();
    p.monitorCleanup = null;
    const oldVideo = p.video;
    const video = p._novoVideo('/'+clean(next),{mudo:false});
    video.style.cssText = oldVideo.style.cssText;
    video.volume = oldVideo.volume;
    document.body.append(video);
    p.video = video;
    oldVideo.pause();
    oldVideo.removeAttribute('src');
    oldVideo.load();
    oldVideo.remove();
    // O controlador termina de instalar o novo config antes desta microtarefa.
    queueMicrotask(() => {
      if (p.video !== video) return;
      if (NLE.mediaLib?._currentTab === 'media') NLE.mediaLib.render();
      const monitor = window.KlipeMonitor?.attach(p);
      const ready = () => {
        if (controller.p !== p || p.cfg.videoSrc !== next) return;
        monitor?.ready();
        p.seek(controller.sm.getState().playhead);
      };
      const failure = async () => {
        if (p.video !== video) return;
        if (monitor && [3,4].includes(video.error?.code)) {
          try { await monitor.recover(); ready(); return; } catch {}
        }
        if (p.video === video) NLE.showToast('Prévia indisponível. Confira a mídia ou desfaça a troca da fonte.',true);
      };
      if (video.error) failure();
      else if (video.readyState >= 2) ready();
      else {
        video.addEventListener('loadeddata',ready,{once:true});
        video.addEventListener('error',failure,{once:true});
      }
    });
  }
  return {mount,sync};
})();
