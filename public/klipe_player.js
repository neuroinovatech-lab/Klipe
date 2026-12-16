/**
 * klipe_player.js — o preview do Klipe sem motor de navegador.
 *
 * Compõe num canvas: vídeo principal (com zoom e correção de cor), b-rolls por
 * cima, e títulos desenhados pelo MotionCore.
 *
 * O ponto que justifica tudo: os títulos NÃO são redesenhados aqui. Eles vêm
 * assados do MotionCore — o mesmo código que desenha o arquivo final. Uma
 * segunda implementação dos estilos em JS foi o que produziu a fonte errada do
 * sensoryStorm e as scan lines faltando; este caminho torna essa classe de bug
 * impossível, porque não existe segunda implementação.
 *
 * Como o <video> não carrega alpha em H.264, cada título vem com a cor na
 * metade esquerda e o alpha em cinza na direita, e o shader remonta os dois.
 * Medido: 157 fps compondo, contra os 30 que precisamos.
 */

// O zoom expande a GEOMETRIA (`p` vai alem de +-1 e o excesso e cortado pelo
// viewport). O UV NAO pode sair de `p` direto: os dois cresceriam juntos e o
// resultado visivel seria identico ao sem zoom — foi exatamente esse o bug, o
// preview nunca mostrou zoom enquanto o render mostrava. Dividindo por
// `zoom` antes, o UV volta pra [0,1] e a imagem realmente amplia.
// `uv` sai do vértice ORIGINAL e só o `gl_Position` é transformado — é isso que
// permite mover e redimensionar uma camada sem arrastar a textura junto. Antes o
// uv vinha do mesmo `p` que ia pra tela, então qualquer deslocamento puxava a
// imagem com ele e posX/posY/scale de b-roll não tinham como funcionar.
// Com desloc=(0,0) e escala=1 o resultado é idêntico ao de antes.
// `rot` gira em ESPACO DE PIXEL (multiplica por dim antes, divide depois):
// girar direto no clip-space, que vai de -1 a 1 nos dois eixos de um quadro
// que nao e quadrado, esmagaria o titulo na diagonal. Positivo = horario,
// igual ao skia do motor (y desce la, y sobe aqui — dai o sinal trocado no
// seno). Com rot=0 a conta colapsa na antiga: pr == p*escala.
const KlipeVideoTransform = (() => {
  const fields = ['scaleX','scaleY','anchorX','anchorY','pitch','yaw','flipX','flipY','transformEnabled','scaleLinked'];
  const clamp = (n, a, b) => Math.max(a, Math.min(b, n));
  function normalize(clip = {}, w = 1920, h = 1080) {
    const num = (key, fallback, min, max) => {
      const n = clip[key] == null ? fallback : Number(clip[key]);
      return clamp(Number.isFinite(n) ? n : fallback, min, max);
    };
    const base = num('scale', 1, .1, 3);
    return {posX:num('posX',0,-w,w), posY:num('posY',0,-h,h),
      scaleX:num('scaleX',base,.1,3), scaleY:num('scaleY',base,.1,3),
      anchorX:num('anchorX',0,-w,w), anchorY:num('anchorY',0,-h,h),
      rotation:num('rotation',0,-360,360), pitch:num('pitch',0,-60,60), yaw:num('yaw',0,-60,60),
      flipX:clip.flipX === true, flipY:clip.flipY === true, enabled:clip.transformEnabled !== false,
      linked:clip.scaleLinked !== false};
  }
  function matrix(clip, w, h) {
    const t = normalize(clip,w,h);
    if (!t.enabled) return [1,0,0,0,1,0,0,0,1];
    const r=t.rotation*Math.PI/180, p=t.pitch*Math.PI/180, y=t.yaw*Math.PI/180;
    const sx=t.scaleX*(t.flipX?-1:1), sy=t.scaleY*(t.flipY?-1:1);
    const distance=4*Math.hypot(w,h)*Math.max(1,t.scaleX,t.scaleY);
    // Homogeneous positions keep texture interpolation perspective-correct.
    const point = (u,v) => {
      const x=(u*w/2-t.anchorX)*sx, yy=(-v*h/2-t.anchorY)*sy;
      const yp=yy*Math.cos(p), zp=yy*Math.sin(p);
      const xy=x*Math.cos(y)+zp*Math.sin(y), z=-x*Math.sin(y)+zp*Math.cos(y);
      const xr=xy*Math.cos(r)-yp*Math.sin(r), yr=xy*Math.sin(r)+yp*Math.cos(r);
      const q=1+z/distance;
      return [2*(xr+(t.anchorX+t.posX)*q)/w,-2*(yr+(t.anchorY+t.posY)*q)/h,q];
    };
    const c=point(0,0), a=point(1,0), b=point(0,1);
    return [a[0]-c[0],a[1]-c[1],a[2]-c[2],b[0]-c[0],b[1]-c[1],b[2]-c[2],...c];
  }
  function savedFields(clip) {
    return Object.fromEntries(fields.filter(key=>clip[key] !== undefined).map(key=>[key,clip[key]]));
  }
  function colorFields(c) {
    return Object.fromEntries(['cameraLut','lutFrom','lutMix','lutFadeSec','blackFadeSec']
      .filter(k=>c[k]!=null).map(k=>[k,c[k]]));
  }
  return {normalize, matrix, savedFields, colorFields};
})();
if (typeof window !== 'undefined') window.KlipeVideoTransform = KlipeVideoTransform;

// ── b-roll animado: keyframes de posição/escala e máscara em degradê ─────
// As contas são as do MotionCore (motioncore/cena/valores.py) e o render assa
// o b-roll com elas mesmas (motioncore/broll_anim.py): `[t, valor, easing]`,
// `t` em segundos desde o início do CLIPE, o easing do keyframe i governa o
// trecho i→i+1, fora do intervalo segura a ponta, easing ausente = "suave"
// (inOutCubic) e nome desconhecido também. Se uma das duas contas mudar
// sozinha, o preview mostra um movimento e o arquivo sai com outro.
const KlipeBrollAnim = (() => {
  const inOut = f => t => (t < 0.5 ? f(2 * t) / 2 : 1 - f(2 - 2 * t) / 2);
  const out = f => t => 1 - f(1 - t);
  const QUAD = t => t * t, CUBIC = t => t ** 3, QUART = t => t ** 4, QUINT = t => t ** 5;
  const EXPO = t => (t <= 0 ? 0 : 2 ** (10 * t - 10));
  const SINE = t => 1 - Math.cos(t * Math.PI / 2);
  const CIRC = t => 1 - Math.sqrt(Math.max(0, 1 - t * t));
  const BACK = t => 2.70158 * t ** 3 - 1.70158 * t * t;
  const outBounce = t => {
    const n = 7.5625, d = 2.75;
    if (t < 1 / d) return n * t * t;
    if (t < 2 / d) { t -= 1.5 / d; return n * t * t + 0.75; }
    if (t < 2.5 / d) { t -= 2.25 / d; return n * t * t + 0.9375; }
    t -= 2.625 / d; return n * t * t + 0.984375;
  };
  const outElastic = t => (t <= 0 || t >= 1) ? t
    : 2 ** (-10 * t) * Math.sin((t * 10 - 0.75) * (2 * Math.PI / 3)) + 1;
  const EASINGS = {
    linear: t => t,
    inQuad: QUAD, outQuad: out(QUAD), inOutQuad: inOut(QUAD),
    inCubic: CUBIC, outCubic: out(CUBIC), inOutCubic: inOut(CUBIC),
    inQuart: QUART, outQuart: out(QUART), inOutQuart: inOut(QUART),
    inQuint: QUINT, outQuint: out(QUINT), inOutQuint: inOut(QUINT),
    inExpo: EXPO, outExpo: out(EXPO), inOutExpo: inOut(EXPO),
    inSine: SINE, outSine: out(SINE), inOutSine: inOut(SINE),
    inCirc: CIRC, outCirc: out(CIRC), inOutCirc: inOut(CIRC),
    inBack: BACK, outBack: out(BACK), inOutBack: inOut(BACK),
    outElastic, outBounce, inBounce: out(outBounce),
  };
  EASINGS.suave = EASINGS.inOutCubic;
  EASINGS.entra = EASINGS.inCubic;
  EASINGS.sai = EASINGS.outCubic;
  // bezier [x1,y1,x2,y2] do CSS: Newton em x, oito passos, igual ao motor
  function bezier(x1, y1, x2, y2) {
    const cur = (a1, a2, t) => (((1 - 3 * a2 + 3 * a1) * t + (3 * a2 - 6 * a1)) * t + 3 * a1) * t;
    const slope = (a1, a2, t) => 3 * (1 - 3 * a2 + 3 * a1) * t * t + 2 * (3 * a2 - 6 * a1) * t + 3 * a1;
    return x => {
      if (x <= 0) return 0;
      if (x >= 1) return 1;
      let t = x;
      for (let i = 0; i < 8; i++) {
        const s = slope(x1, x2, t);
        if (Math.abs(s) < 1e-6) break;
        t = Math.min(1, Math.max(0, t - (cur(x1, x2, t) - x) / s));
      }
      return cur(y1, y2, t);
    };
  }
  function easing(nome) {
    if (Array.isArray(nome) && nome.length === 4 && nome.every(v => Number.isFinite(Number(v))))
      return bezier(...nome.map(Number));
    return EASINGS[nome] || EASINGS.suave;
  }
  const PROPS = ['posX', 'posY', 'scale'];
  /** Keyframes válidos, em ordem de tempo; null se não sobrar nenhum. */
  function limpar(ks) {
    if (!Array.isArray(ks)) return null;
    const ok = ks.filter(k => Array.isArray(k) && k.length >= 2
      && Number.isFinite(Number(k[0])) && Number.isFinite(Number(k[1])))
      .map(k => (k.length > 2 && k[2] != null ? [Number(k[0]), Number(k[1]), k[2]] : [Number(k[0]), Number(k[1])]))
      .sort((a, b) => a[0] - b[0]);
    return ok.length ? ok : null;
  }
  function valor(ks, t, fallback) {
    ks = limpar(ks);
    if (!ks) return fallback;
    if (ks.length === 1 || t <= ks[0][0]) return ks[0][1];
    const ult = ks[ks.length - 1];
    if (t >= ult[0]) return ult[1];
    for (let i = 0; i < ks.length - 1; i++) {
      const [t0, v0] = ks[i], [t1, v1] = ks[i + 1];
      if (t0 <= t && t <= t1) {
        if (t1 <= t0) return v1;
        return v0 + (v1 - v0) * easing(ks[i][2])((t - t0) / (t1 - t0));
      }
    }
    return ult[1];
  }
  const num = (v, d) => (Number.isFinite(Number(v)) && v != null ? Number(v) : d);
  /** posX/posY/scale do b-roll no instante `rel` (segundos desde o início do clipe). */
  function pose(b, rel) {
    const kf = (b && b.keyframes) || {};
    return {
      posX: valor(kf.posX, rel, num(b.posX, 0)),
      posY: valor(kf.posY, rel, num(b.posY, 0)),
      scale: Math.max(0.01, valor(kf.scale, rel, num(b.scale, 1) || 1)),
    };
  }
  /** Máscara como o shader quer: [modo (0 nada, 1 some embaixo, 2 some em cima), de, até]. */
  function mascara(b) {
    const m = b && b.mask;
    if (!m || (m.edge !== 'bottom' && m.edge !== 'top')) return [0, 0, 1];
    const c = v => Math.max(0, Math.min(1, num(v, 0)));
    let de = c(m.from), ate = c(m.to);
    if (de > ate) [de, ate] = [ate, de];
    if (ate - de < 0.001) ate = Math.min(1, de + 0.001), de = ate - 0.001;
    return [m.edge === 'top' ? 2 : 1, de, ate];
  }
  function animado(b) {
    const kf = (b && b.keyframes) || {};
    return PROPS.some(p => limpar(kf[p])) || mascara(b)[0] > 0;
  }
  return { EASINGS, easing, limpar, valor, pose, mascara, animado, PROPS };
})();
if (typeof window !== 'undefined') window.KlipeBrollAnim = KlipeBrollAnim;
if (typeof module !== 'undefined' && module.exports) module.exports = { KlipeBrollAnim };

const VS_FONTE = `attribute vec2 p; varying vec2 uv; varying vec2 lv;
  uniform float zoom; uniform vec2 desloc; uniform float escala;
  uniform float rot; uniform vec2 dim; uniform vec2 uvOff; uniform vec4 janela;
  uniform float usarMatrizVideo; uniform mat3 matrizVideo;
  void main(){
    vec2 t = p / zoom;
    uv = vec2((t.x+1.0)/2.0, 1.0-(t.y+1.0)/2.0) + uvOff;
    uv = janela.xy + uv * janela.zw;
    // posição dentro da CAMADA (0,0 = canto de cima à esquerda), sem zoom:
    // o degradê do b-roll anda junto com ele
    lv = vec2((p.x+1.0)/2.0, (1.0-p.y)/2.0);
    vec2 px = p * escala * dim;
    float c = cos(rot), s = sin(rot);
    vec2 pr = vec2(c*px.x + s*px.y, -s*px.x + c*px.y);
    if (usarMatrizVideo > 0.5) {
      vec3 hp = matrizVideo * vec3(p, 1.0);
      gl_Position = vec4(hp.xy, 0.0, hp.z);
    } else gl_Position = vec4(pr / dim + desloc, 0, 1);
  }`;

// duas amostragens: opaco (vídeo normal) e lado-a-lado (título com alpha)
const FS_FONTE = `precision highp float;
  uniform sampler2D cameraA, cameraB;
  uniform vec4 look;
  uniform float light;
  // R horizontal, G vertical. A mistura das duas fatias interpola B.
  vec3 cameraColor(sampler2D lut, vec3 rgb, float size) {
    vec3 p = clamp(rgb,0.0,1.0)*(size-1.0);
    vec2 first=(p.xy+0.5+vec2(0.0,floor(p.z)*size))/vec2(size,size*size);
    return mix(texture2D(lut,first).rgb,texture2D(lut,first+vec2(0.0,1.0/size)).rgb,fract(p.z));
  }
  varying vec2 uv;
  varying vec2 lv;
  // degradê do b-roll: x = 0 nada, 1 some embaixo, 2 some em cima;
  // y..z = faixa da transição em fração da altura da camada (smoothstep)
  uniform vec3 mascara;
  uniform sampler2D tex;
  uniform float temAlphaLateral;   // 1 = metade esquerda cor, direita alpha
  uniform float opacidade;
  // brilho, contraste, saturação, temperatura — todos 0 = neutro.
  // Reproduz o que o render faz: eq=brightness/contrast/saturation seguido de
  // colorbalance pra temperatura. Se as contas divergissem, o preview
  // mostraria uma cor e o arquivo sairia com outra.
  uniform vec4 cc;    // brightness, contrast, saturation, temperature
  uniform vec4 cc2;   // hue(graus), highlight, shadow, intensidade(0..1)

  // Rotacao de matiz em YIQ — a mesma conta do hue-rotate do CSS, que e o
  // que o card do filtro usa no painel. Se divergisse, o preset apareceria
  // de uma cor no thumbnail e de outra na tela.
  vec3 girarMatiz(vec3 c, float graus) {
    if (abs(graus) < 0.001) return c;
    float a = radians(graus), co = cos(a), si = sin(a);
    float y =  0.299*c.r + 0.587*c.g + 0.114*c.b;
    float i =  0.596*c.r - 0.274*c.g - 0.322*c.b;
    float q =  0.211*c.r - 0.523*c.g + 0.312*c.b;
    float i2 = i*co - q*si, q2 = i*si + q*co;
    return vec3(y + 0.956*i2 + 0.621*q2,
                y - 0.272*i2 - 0.647*q2,
                y - 1.106*i2 + 1.703*q2);
  }

  void main(){
    vec3 cor; float a;
    if (temAlphaLateral > 0.5) {
      cor = texture2D(tex, vec2(uv.x*0.5, uv.y)).rgb;
      a   = texture2D(tex, vec2(uv.x*0.5 + 0.5, uv.y)).r;
    } else {
      cor = texture2D(tex, uv).rgb;
      a   = texture2D(tex, uv).a;
    }
    if (look.w > 0.0) {
      vec3 graded = cameraColor(cameraA,cor,look.x);
      if (look.z > 0.0) graded = mix(graded,cameraColor(cameraB,cor,look.y),look.z);
      cor=mix(cor,graded,look.w);
    }
    cor *= light;
    float forca = cc2.w;
    if (forca > 0.001 && (cc != vec4(0.0) || cc2.xyz != vec3(0.0))) {
      vec3 org = cor;
      cor += cc.x / 100.0;                                   // brightness
      cor = (cor - 0.5) * (1.0 + cc.y / 100.0) + 0.5;        // contrast
      float luma = dot(cor, vec3(0.299, 0.587, 0.114));      // saturation
      cor = mix(vec3(luma), cor, 1.0 + cc.z / 100.0);
      cor.r += cc.w / 200.0;                                 // colorbalance rs
      cor.b -= cc.w / 200.0;                                 // colorbalance bs
      cor = girarMatiz(cor, cc2.x);                          // hue
      // highlight/shadow pesam pelas PONTAS da curva, nao pela imagem toda —
      // e o que permite levantar sombra sem estourar o branco
      float L = dot(clamp(cor, 0.0, 1.0), vec3(0.299, 0.587, 0.114));
      cor += (cc2.y / 100.0) * smoothstep(0.5, 1.0, L);         // highlight
      cor += (cc2.z / 100.0) * (1.0 - smoothstep(0.0, 0.5, L)); // shadow
      cor = clamp(cor, 0.0, 1.0);
      // filterIntensity do painel. Sem isso o slider nao fazia nada: o
      // preset entrava sempre inteiro ou nao entrava.
      cor = mix(org, cor, forca);
    }
    if (mascara.x > 0.5) {
      float k = smoothstep(mascara.y, mascara.z, lv.y);
      a *= mascara.x < 1.5 ? 1.0 - k : k;
    }
    gl_FragColor = vec4(cor, a * opacidade);
  }`;

function _compilar(gl, tipo, src) {
  const s = gl.createShader(tipo);
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
    const erro = gl.getShaderInfoLog(s);
    gl.deleteShader(s);
    throw new Error('shader: ' + erro);
  }
  return s;
}

class KlipePlayer {
  /**
   * @param {HTMLCanvasElement} canvas
   * @param {object} config  o edit_config (videoSrc, width, height, fps, titles, brolls…)
   */
  constructor(canvas, config) {
    this.canvas = canvas;
    this.cfg = config || {};
    this.w = this.cfg.width || 1080;
    this.h = this.cfg.height || 1920;
    canvas.width = this.w;
    canvas.height = this.h;

    this.tocando = false;
    this.t = 0;                // segundo atual
    this._titulos = new Map(); // chave de bake -> {video, pronto, erro}
    this._tituloPronto = new Map(); // id do clip -> ultimo clipe PRONTO (anti-pisca)
    this._brolls = new Map();
    this._overlays = new Map(); // indice do pedaco -> legenda + barra
    this._velhos = new Map();   // pedaco anterior, desenhado enquanto o novo assa
    // O motor de navegador tocava SFX e musica DENTRO da composicao; este player nao
    // herdou isso e o preview ficou mudo fora da voz — "nenhuma sfx funciona".
    this._audios = new Map();   // id do clip -> <audio>
    this.aoAtualizar = null;   // callback(segundo) pra timeline acompanhar

    this._montarGL();
    this._montarVideo();
  }

  // Apenas o buffer de desenho muda. w/h continuam nas unidades da timeline.
  dimensionarMonitor(width, height) {
    if (this.canvas.width === width && this.canvas.height === height) return;
    this.canvas.width = width;
    this.canvas.height = height;
    this.gl.viewport(0, 0, this.gl.drawingBufferWidth, this.gl.drawingBufferHeight);
    if (!this.tocando && this.duracao) this.desenhar();
  }

  // ── WebGL ────────────────────────────────────────────────────────────
  _montarGL() {
    const gl = this.canvas.getContext('webgl', { premultipliedAlpha: false, alpha: false });
    if (!gl) throw new Error('sem WebGL neste navegador');
    this.gl = gl;

    const prog = gl.createProgram();
    gl.attachShader(prog, _compilar(gl, gl.VERTEX_SHADER, VS_FONTE));
    gl.attachShader(prog, _compilar(gl, gl.FRAGMENT_SHADER, FS_FONTE));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog));
    gl.useProgram(prog);
    this.prog = prog;
    this.uAlpha = gl.getUniformLocation(prog, 'temAlphaLateral');
    this.uOpac = gl.getUniformLocation(prog, 'opacidade');
    this.uMasc = gl.getUniformLocation(prog, 'mascara');
    this.uCC = gl.getUniformLocation(prog, 'cc');
    this.uCC2 = gl.getUniformLocation(prog, 'cc2');
    this.uJanela = gl.getUniformLocation(prog, 'janela');
    this.uZoom = gl.getUniformLocation(prog, 'zoom');
    this.uLook = gl.getUniformLocation(prog,'look');
    this.uLight = gl.getUniformLocation(prog,'light');
    this.uCameraA = gl.getUniformLocation(prog,'cameraA');
    this.uCameraB = gl.getUniformLocation(prog,'cameraB');
    this.uDesloc = gl.getUniformLocation(prog, 'desloc');
    this.uEscala = gl.getUniformLocation(prog, 'escala');
    this.uRot = gl.getUniformLocation(prog, 'rot');
    this.uDim = gl.getUniformLocation(prog, 'dim');
    this.uUvOff = gl.getUniformLocation(prog, 'uvOff');
    this.uVideoMatrix = gl.getUniformLocation(prog, 'matrizVideo');
    this.uUseVideoMatrix = gl.getUniformLocation(prog, 'usarMatrizVideo');
    const cc = this.cfg.colorCorrection || {};
    // só o vídeo entra na correção de cor: no render ela é aplicada na fonte,
    // ANTES dos overlays. Corrigir o título junto mudaria a cor que você
    // escolheu pra ele.
    // Guardado so como valor inicial. A correcao de verdade e recalculada a
    // cada frame em `_ccAtual()`: congelada aqui, trocar de filtro no painel
    // nao mudava nada — o player seguia com o que leu ao carregar, e era esse
    // o motivo de "os filtros nao funcionam".
    this._cc = [cc.brightness || 0, cc.contrast || 0,
                cc.saturation || 0, cc.temperature || 0];

    this.buf = gl.createBuffer();
    const loc = gl.getAttribLocation(prog, 'p');
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buf);
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    this._locP = loc;

    // uma textura por camada: trocar o conteúdo de UMA textura entre camadas
    // no mesmo frame força sincronização da GPU e derruba o fps
    this._texturas = new Map();

    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.viewport(0, 0, this.w, this.h);
  }

  _textura(chave) {
    let t = this._texturas.get(chave);
    if (!t) {
      const gl = this.gl;
      t = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      this._texturas.set(chave, t);
    }
    return t;
  }

  // O servidor local pode estar acordando quando chegam várias camadas.
  // Tentar de novo apenas o 503, respeitando o cancelamento de um seek.
  async _previewRequest(url, options) {
    for (let i=0; ;i++) {
      options.signal?.throwIfAborted();
      const response=await fetch(url,options);
      if (response.status!==503 || i>=2) return response;
      await response.body?.cancel();
      await new Promise(ok=>setTimeout(ok,150*(i+1)));
    }
  }

  async _carregarLuts() {
    this._luts = new Map();
    const gl = this.gl;
    const root = '/' + this.cfg.videoSrc.replace(/^\/+/, '').replace(/[^/]+$/, '');
    const keys = Object.keys(this.cfg.cameraLuts || {});
    await Promise.all(keys.map(async key => {
      if (!/^[\w-]+$/.test(key)) throw Error('Perfil de câmera inválido');
      const res = await fetch(root+'luts/'+key+'.cube');
      if (!res.ok) throw Error('Perfil de cor ausente: '+key);
      const rows = (await res.text()).split(/\r?\n/);
      const size = Number(rows.find(s=>s.trim().startsWith('LUT_3D_SIZE'))?.trim().split(/\s+/)[1]);
      if (!Number.isInteger(size) || size < 2 || size*size > gl.getParameter(gl.MAX_TEXTURE_SIZE))
        throw Error('Dimensão de LUT inválida: '+key);
      const data = new Uint8Array(size**3*4);
      let i=0;
      for (const line of rows) {
        const s = line.trim();
        if (!/^[-+.\d]/.test(s)) continue;
        const values = s.split(/\s+/).slice(0,3).map(Number);
        if (values.length !== 3 || !values.every(Number.isFinite)) throw Error('LUT inválida: '+key);
        for (const v of values) data[i++] = Math.round(Math.min(1,Math.max(0,v))*255);
        data[i++] = 255;
      }
      if (i!==data.length) throw Error('LUT incompleta: '+key);
      const tex = this._textura('lut:'+key);
      gl.bindTexture(gl.TEXTURE_2D,tex);
      gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,size,size*size,0,gl.RGBA,gl.UNSIGNED_BYTE,data);
      this._luts.set(key,{tex,size});
    }));
  }

  _corCamera(main) {
    const gl=this.gl;
    const t=(this._tempoVisual ?? this.t)+1e-8, cfg=this.cfg;
    const c=main && cfg.videoClips?.find(v=>v.startSec<=t && t<v.endSec);
    const lut=c && this._luts?.get(c.cameraLut);
    const prev=lut && this._luts.get(c.lutFrom);
    const fps=cfg.fps || 30;
    const n=Math.round((c?.lutFadeSec||0)*fps);
    const fade=Math.min(Math.round((c?.blackFadeSec||0)*fps),c ? Math.round((c.endSec-c.startSec)*fps)-1 : 0);
    const w=prev && n>0 ? Math.max(0,1-(t-c.startSec)*fps/n)**2 : 0;
    const light=fade>0 ? Math.max(0,Math.min(1,((c.endSec-t)*fps-1)/fade)) : 1;
    if (lut) {
      gl.uniform1i(this.uCameraA,1); gl.uniform1i(this.uCameraB,2);
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D,lut.tex);
      gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D,(prev || lut).tex);
      gl.activeTexture(gl.TEXTURE0);
    }
    gl.uniform4f(this.uLook,lut?.size || 0,prev?.size || 0,w,lut ? (c.lutMix??100)/100 : 0);
    gl.uniform1f(this.uLight,light);
  }


  /** Correção de cor do frame atual, lida direto do cfg — nunca cacheada. */
  _ccAtual() {
    const cc = this.cfg.colorCorrection || {};
    // filtro escolhido no painel respeita a intensidade; ajuste manual (sem
    // `filterName`) vale sempre inteiro
    const f = cc.filterName
      ? (typeof cc.filterIntensity === 'number' ? cc.filterIntensity : 100) / 100
      : 1;
    return {
      a: [cc.brightness || 0, cc.contrast || 0, cc.saturation || 0, cc.temperature || 0],
      b: [cc.hue || 0, cc.highlight || 0, cc.shadow || 0, f],
    };
  }

  /** Desenha uma fonte de vídeo/imagem cobrindo o quadro inteiro. */
  _camada(chave, fonte, { alphaLateral = false, opacidade = 1, recorte = null,
                          corrigirCor = false,
                          posX = 0, posY = 0, escala = 1, rotacao = 0, matrizVideo = null,
                          mascara = null } = {}) {
    if (!fonte || !fonte.videoWidth && !fonte.width) return;
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, this._textura(chave));
    try {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, fonte);
    } catch { return; }   // frame ainda não decodificado

    // recorte = [x0,y0,x1,y1] em coordenadas -1..1, pro zoom
    const q = recorte || [-1, -1, 1, 1];
    // o fator sai da propria expansao do quadro; sem ele o UV acompanharia
    // a geometria e o zoom se anularia
    if (chave === 'fonte' && this.janelaShort) {
      const w=fonte.videoWidth, h=fonte.videoHeight;
      const cw=Math.min(w,Math.floor(h*9/16)), ch=Math.min(h,Math.floor(cw*16/9));
      const origem=(v,n,c)=>Math.max(0,Math.min(n-c,Math.floor(n*v/100-c/2)))/n;
      gl.uniform4f(this.uJanela,origem(this.janelaShort.x,w,cw),origem(this.janelaShort.y,h,ch),cw/w,ch/h);
    } else gl.uniform4f(this.uJanela,0,0,1,1);
    gl.uniform1f(this.uZoom, recorte ? Math.max(0.01, q[2]) : 1.0);
    // q[4] = deslocamento vertical de UV do zoom (originY). Sempre escrito,
    // mesmo zero: uniform e estado global e vazaria pra proxima camada.
    gl.uniform2f(this.uUvOff, q[5] || 0, (recorte && recorte.length > 4) ? recorte[4] : 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buf);
    const bounds = matrizVideo ? [-1,-1,1,1] : q;
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([
      bounds[0], bounds[1], bounds[2], bounds[1], bounds[0], bounds[3], bounds[2], bounds[3],
    ]), gl.DYNAMIC_DRAW);
    gl.vertexAttribPointer(this._locP, 2, gl.FLOAT, false, 0, 0);

    // Sempre escritos, mesmo neutros: uniform é estado global do programa, e
    // sem reescrever, o deslocamento de uma camada vazaria pra próxima.
    // posX/posY vêm em PIXELS da composição; posY interno é positivo pra BAIXO
    // (o painel já inverte), e o clip-space do WebGL é positivo pra cima.
    const cw = this.cfg.width || this.canvas.width || 1080;
    const chh = this.cfg.height || this.canvas.height || 1920;
    gl.uniform2f(this.uDesloc, (2 * posX) / cw, (-2 * posY) / chh);
    gl.uniform1f(this.uEscala, escala || 1);
    // graus -> radianos; dim nunca pode ser zero (divide no shader)
    gl.uniform1f(this.uRot, (rotacao || 0) * Math.PI / 180);
    gl.uniform2f(this.uDim, Math.max(1, cw / 2), Math.max(1, chh / 2));
    gl.uniform1f(this.uUseVideoMatrix, matrizVideo ? 1 : 0);
    gl.uniformMatrix3fv(this.uVideoMatrix, false, matrizVideo || [1,0,0,0,1,0,0,0,1]);

    gl.uniform1f(this.uAlpha, alphaLateral ? 1 : 0);
    gl.uniform1f(this.uOpac, opacidade);
    this._corCamera(corrigirCor);
    gl.uniform3fv(this.uMasc, mascara || [0, 0, 1]);
    const _c = this._ccAtual();
    gl.uniform4fv(this.uCC, corrigirCor ? _c.a : [0, 0, 0, 0]);
    gl.uniform4fv(this.uCC2, corrigirCor ? _c.b : [0, 0, 0, 0]);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  // ── mídia ────────────────────────────────────────────────────────────
  _novoVideo(src, { mudo = true } = {}) {
    const v = document.createElement('video');
    v.src = src;
    v.muted = mudo;
    v.playsInline = true;
    v.preload = 'auto';
    v.crossOrigin = 'anonymous';
    // b-roll, título e legenda nascem depois que a velocidade já foi mudada;
    // sem herdar aqui, eles andariam num ritmo e o vídeo em outro
    v.playbackRate = this._vel || 1;
    return v;
  }

  /**
   * "Acorda" o decoder de um <video> recém-criado que nunca tocou.
   *
   * `readyState`/`currentTime` relatam certo mesmo num vídeo que nunca deu
   * play, mas medido: sem uma reprodução real ter começado ao menos uma vez,
   * o decoder não produz NENHUM frame amostrável por `texImage2D` — nem no
   * frame 0 — então a camada some da tela sem erro nenhum, pro sempre,
   * mesmo com `_sincronizar` esperando certinho por `requestVideoFrameCallback`
   * depois. Este método só ativa o decoder; a posição final ainda é
   * responsabilidade do `_sincronizar` de cada desenho. Usa
   * `requestVideoFrameCallback` (quando existe) pra saber que o primeiro
   * frame chegou de verdade, em vez de um timeout de valor chutado.
   */
  async _cutucar(v, alvo = null) {
    // O navegador bloqueia play() programático com áudio. Para o aquecimento
    // do decoder não precisamos ouvi-lo: silencia só durante este frame e
    // restaura o estado original antes de devolver o controle ao player.
    const estavaMudo = v.muted;
    v.muted = true;
    try {
      const inicio = v.play();
      if (inicio && typeof inicio.catch === 'function') inicio.catch(() => {});
      await Promise.race([
        new Promise(resolve => {
          if (!v.requestVideoFrameCallback) return setTimeout(resolve, 150);
          const conferir = (_agora, meta) => {
            // O primeiro callback depois de mudar currentTime ainda pode ser
            // do quadro antigo. Só libera o pause quando o frame apresentado
            // chegou perto do segundo realmente solicitado.
            if (alvo == null || Math.abs((meta && meta.mediaTime) - alvo) < 0.3) resolve();
            else v.requestVideoFrameCallback(conferir);
          };
          v.requestVideoFrameCallback(conferir);
        }),
        // Alguns MP4s locais já exibem o quadro buscado, mas o Chromium não
        // encerra `seeking` nem chama rVFC. Não deixa o aquecimento pendurado.
        new Promise(resolve => setTimeout(resolve, 2000)),
      ]);
    } catch {}
    // Play pode ter assumido o vídeo principal enquanto o seek decodificava.
    // Pausá-lo aqui pararia também o relógio da composição.
    if (v === this.video && this.tocando) return;
    try { v.pause(); } catch {}
    v.muted = estavaMudo;
  }

  /**
   * Velocidade de reprodução do preview. Vale pra TODAS as camadas: se só o
   * vídeo acelerasse, o título e a legenda ficariam pra trás entre as
   * correções de sincronia e a legenda apareceria fora da fala.
   */
  velocidade(v) {
    this._vel = Math.max(0.25, Math.min(4, Number(v) || 1));
    const todos = [this.video, ...this._brolls.values(),
                   ...[...this._titulos.values()].map(e => e.video),
                   ...[...this._overlays.values()].map(e => e.video),
                   ...this._audios.values()];
    for (const el of todos) if (el) el.playbackRate = this._vel;
  }

  /** Projeto SEM vídeo principal — catálogo de títulos, cartela, peça só de
   *  motion. Sem isto o player tentava carregar "/" , o `onerror` disparava e
   *  o preview inteiro morria antes de desenhar qualquer coisa. */
  get semFonte() { return !String(this.cfg.videoSrc || '').trim(); }

  _montarVideo() {
    if (this.semFonte) { this.video = null; return; }
    const caminho = '/' + String(this.cfg.videoSrc || '').replace(/^\/+/, '');
    this.video = this._novoVideo(caminho, { mudo: false });
    // Chromium pode manter um <video> destacado preso em `seeking`, mesmo
    // com o range já disponível. Ligado ao DOM ele usa o pipeline normal de
    // decodificação. Fica fora da tela e transparente: WebGL continua sendo
    // a única imagem visível do preview.
    this.video.style.cssText = 'position:fixed;left:0;top:0;width:2px;height:2px;'
      + 'opacity:.001;pointer-events:none;z-index:0';
    if (document.body) document.body.appendChild(this.video);
    this.video.volume = this.cfg.videoMuted ? 0 : (this.cfg.videoVolume ?? 1);
  }

  async carregar() {
    if (this.semFonte) {
      // A duração vem do config, não do arquivo — é o único lugar que sabe
      // quanto dura uma peça que não tem fonte.
      this.duracao = this.cfg.videoDuration || 10;
      for (const b of (this.cfg.brolls || [])) this._pedirBroll(b);
      this.seek(0);
      return this;
    }
    await new Promise((ok, no) => {
      if (this.video.readyState >= 2) return ok();
      if (this.video.error) return no(new Error('vídeo principal não carregou'));
      this.video.onloadeddata = ok;
      this.video.onerror = () => no(new Error('vídeo principal não carregou'));
    });
    this.duracao = this.cfg.videoDuration || this.video.duration;
    // O vídeo principal também nasce destacado do DOM. Sem uma reprodução
    // mínima, alguns Chromium mantêm readyState/currentTime corretos, mas não
    // entregam nenhum frame para texImage2D: o canvas fica preto no início e
    // congelado depois dos seeks. Acorda o decoder antes do primeiro desenho.
    await Promise.all([this._cutucar(this.video),this._carregarLuts()]);
    // B-rolls são pedidos quando entram na janela ativa. Abrir todos aqui
    // ocupa as conexões HTTP do Chromium com preloads e pode deixar o range
    // do vídeo principal esperando atrás deles durante um seek.
    this.t = Math.min(this.video.currentTime || 0, this.duracao);
    this.desenhar();
    if (this.aoAtualizar) this.aoAtualizar(this.t);
    return this;
  }

  /**
   * Manda o MotionCore assar um título e guarda o <video>. Assíncrono de
   * propósito: assar leva de 4s a ~80s dependendo do estilo, então o preview
   * segue rodando e o título aparece quando ficar pronto — em vez de travar.
   */
  /**
   * A chave é o CONTEÚDO do título, não o id.
   *
   * Com chave por id, trocar o estilo devolvia o clipe velho do cache e nada
   * mudava na tela — o título continuava com a aparência anterior. Agora
   * qualquer mudança de estilo, texto, fonte, cor ou duração gera chave nova
   * e o clipe é reassado.
   */
  _chaveTitulo(t) {
    // Esta lista É o que faz o preview re-ASSAR. Campo que não está aqui
    // não muda a chave e o clipe em cache é reaproveitado.
    // posX/posY/scale/rotation/opacity ficam FORA de propósito: são aplicados
    // na composição (_camada), então mexer neles não re-assa nada — o ajuste
    // é instantâneo. Foi o conserto do "mudo o X e o título some": com eles
    // na chave, cada tweak disparava um re-bake de segundos no servidor.
    // Campo novo que mude o DESENHO entra aqui; que mude só o ENQUADRAMENTO,
    // entra na chamada de _camada do laço de desenho.
    const campos = ['style', 'text', 'partes', 'cena',
                    'fontFamily', 'color',
                    'fontSize',
                    'font1', 'font2', 'font3', 'color1', 'color2', 'color3',
                    'scale1', 'scale2', 'scale3',
                    'offsetX1', 'offsetY1', 'offsetX2', 'offsetY2',
                    'offsetX3', 'offsetY3'];
    const dur = Math.round(((t.endSec ?? 0) - (t.startSec ?? 0)) * 100) / 100;
    // `opcoes` muda o desenho (o tipo e os textos de um efeito, o enquadramento
    // do cameraFollow). E o `efeito` desenha o PROPRIO video do trecho: mover o
    // item muda o que ele mostra, entao o inicio entra na chave so pra ele.
    const extra = [t.opcoes ?? null, t.style === 'efeito' ? Math.round((t.startSec ?? 0) * 1000) : null,
                   t.style === 'efeito' ? this._recortesPerto(t) : null];
    // O editor omite o tamanho padrão ao sincronizar a timeline.
    const valores = campos.map(k =>
      k === 'fontSize' && t.style === 'cena' && t[k] === 100 ? null : (t[k] ?? null));
    return JSON.stringify([valores, dur, extra, this.cfg.fps || 30]);
  }

  // O efeito precisa do segundo real do video; o bake zera o inicio de todo
  // titulo, entao ele vai junto em opcoes._inicio (o servidor tira dali).
  _comInicio(neutro, t) {
    if (t.style === 'efeito') {
      neutro.opcoes = { ...(t.opcoes || {}), _inicio: t.startSec ?? 0 };
      // recortes da pessoa do ESTADO (o servidor so le o config salvo)
      if (Array.isArray(this.cfg.efeitoMascaras)) neutro.opcoes._mascaras = this.cfg.efeitoMascaras;
    }
    return neutro;
  }

  // Recortes da pessoa que encostam no item (com folga): entram na chave do
  // efeito pra um recorte novo ou retocado re-assar so quem ele toca.
  _recortesPerto(t) {
    const a = (t.startSec ?? 0) - 3, b = (t.endSec ?? 0) + 3;
    return (this.cfg.efeitoMascaras || [])
      .filter(m => m && m.endSec > a && m.startSec < b)
      .map(m => [m.src, m.startSec, m.endSec]);
  }

  // Prepara só a vizinhança do playhead. Uma cena pode levar mais
  // tempo para ser codificada do que a própria entrada do título.
  _anteciparCenas(t) {
    if (this._proximaBusca != null && t >= this._proximaBusca - .12 && t < this._proximaBusca) return;
    this._proximaBusca = t + .12;
    const janela = Math.min(8, 4 * Math.max(1, this._vel || 1));
    const cenas = (this.cfg.titles || [])
      .filter(c => c.style === 'cena' && c.startSec > t && c.startSec <= t + janela)
      .sort((a,b) => a.startSec - b.startSec);
    for (const c of cenas) {
      if ((this._emVoo || 0) >= 2 || this._fila?.length) break;
      this._pedirTitulo(c, true);
    }
  }

  _pedirTitulo(t, antecipado = false) {
    const chave = this._chaveTitulo(t);
    let e = this._titulos.get(chave);
    if (e && (!e.erro || Date.now() < e.retryAt)) return e;
    const attempt = (e?.attempt || 0) + 1;
    e = { pronto: false, erro: null, video: null, attempt, inicio: t.startSec, antecipado };
    this._titulos.set(chave, e);
    const falhar = (mensagem) => {
      e.erro = mensagem;
      e.retryAt = Date.now() + 1000 * (2 ** Math.min(3, attempt - 1));
      setTimeout(() => {
        if (this._titulos.get(chave) === e && this.t >= t.startSec && this.t < t.endSec)
          this._redesenhar();
      }, e.retryAt - Date.now() + 20);
    };

    // FILA, nao disparo direto. Cada titulo e um pedido que pode levar
    // dezenas de segundos (medido: echoWords 39s, sensoryStorm 31s), e o
    // navegador so mantem ~6 conexoes por origem. Sem fila, os primeiros
    // resolviam e o resto ficava preso atras dos lentos — num projeto com 24
    // titulos, so os primeiros apareciam e os outros pareciam quebrados.
    // O bake vai NEUTRO: as transformacoes de composicao nao entram no clipe
    // (o _camada as aplica na hora). Mandar o titulo inteiro faria o servidor
    // assar um MOV por posicao — cache novo a cada pixel de ajuste.
    const neutro = { ...t };
    if (t.style === 'cena' && neutro.fontSize === 100) delete neutro.fontSize;
    delete neutro.posX; delete neutro.posY; delete neutro.scale;
    delete neutro.rotation; delete neutro.opacity;
    this._comInicio(neutro, t);
    this._naFila(() => this._previewRequest('/api/preview/clip', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: neutro, width: this.w, height: this.h,
                             fps: this.cfg.fps || 30 }),
    })
      .then(r => r.json())
      .then(j => {
        if (this._titulos.get(chave) !== e) return;
        if (j.error) {
          falhar(j.error);
          console.error('[Klipe] Falha no motion de titulo', t.id, j.error);
          // Estilo que o motor ainda nao desenha: sem este aviso o titulo
          // simplesmente SOME da tela e nao ha como saber por que.
          if (/nao portado|não portado/i.test(j.error) && this._avisadoT !== t.style) {
            this._avisadoT = t.style;
            const m = `Estilo de título "${t.style}" ainda não é desenhado pelo nosso `
                    + `motor — o título não vai aparecer. Os portados estão sem o ⚠ na lista.`;
            if (typeof NLE !== 'undefined' && NLE.showToast) NLE.showToast(m, true);
            else console.warn('[Klipe] ' + m);
          }
          return;
        }
        const v = this._novoVideo('/' + j.src);
        v.onerror = () => {
          falhar(v.error?.message || 'Nao foi possivel carregar o motion');
          console.error('[Klipe] Falha no video do titulo', t.id, j.src, e.erro);
        };
        v.onloadeddata = () => {
          v.onloadeddata = null;
          this._cutucar(v).then(() => {
            if (this._titulos.get(chave) !== e) return;
            // O play do aquecimento avançou o relógio do vídeo. Devolva-o
            // ao primeiro quadro antes da entrada, inclusive ao rever o corte.
            if (e.antecipado && this.t < t.startSec && v.currentTime > 0) v.currentTime = 0;
            e.pronto = true;
            // memoriza o clipe BOM deste titulo: enquanto uma edicao de texto/
            // estilo re-assa, o laco desenha este no lugar — o titulo nao pisca
            // nem some da tela durante o bake
            this._tituloPronto.set(t.id ?? t.startSec, e);
            this._redesenhar();
          });
        };
        e.video = v;
      })
      .catch(err => {
        falhar(err.message);
        console.error('[Klipe] Falha ao preparar titulo', t.id, e.erro);
      }));
    return e;
  }

  _pedirQuadroTitulo(t, rel) {
    this._quadrosTitulos ||= new Map();
    const fps = this.cfg.fps || 30;
    const frame = Math.max(0, Math.round(rel * fps));
    const chave = this._chaveTitulo(t) + ':' + frame;
    const id = t.id ?? t.startSec;
    const anterior = this._quadrosTitulos.get(id);
    if (anterior?.chave === chave &&
        (!anterior.erro || Date.now() < anterior.retryAt)) return anterior;
    anterior?.controller.abort();
    anterior?.bitmap?.close();
    const attempt = anterior?.chave === chave ? (anterior.attempt || 0) + 1 : 1;
    const e = { chave, controller: new AbortController(), bitmap: null, attempt };
    this._quadrosTitulos.set(id, e);
    const neutro = { ...t, startSec: 0, endSec: t.endSec - t.startSec };
    delete neutro.posX; delete neutro.posY; delete neutro.scale;
    delete neutro.rotation; delete neutro.opacity;
    this._comInicio(neutro, t);
    // A paused preview asks MotionCore for the exact frame, without relying
    // on a detached MP4 decoder completing a seek in Chromium.
    this._previewRequest('/api/preview/frame', {
      method: 'POST', signal: e.controller.signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: neutro, width: this.w, height: this.h,
        fps, frame, durationFrames: Math.round(neutro.endSec * fps) }),
    }).then(async r => {
      if (!r.ok) throw new Error(`MotionCore: HTTP ${r.status}`);
      return createImageBitmap(await r.blob(), { premultiplyAlpha: 'none' });
    }).then(bitmap => {
      if (e.controller.signal.aborted) { bitmap.close(); return; }
      e.bitmap = bitmap;
      this._redesenhar();
    }).catch(err => {
      if (err.name === 'AbortError') return;
      e.erro = err.message;
      console.error('[Klipe] Falha no quadro do titulo', t.id, err.message);
      e.retryAt = Date.now() + 1000 * (2 ** Math.min(3, attempt - 1));
      setTimeout(() => {
        if (this._quadrosTitulos.get(id) === e && this.t >= t.startSec && this.t < t.endSec)
          this._redesenhar();
      }, e.retryAt - Date.now() + 20);
    });
    return e;
  }

  /** Duas por vez. Uma sozinha deixaria o preview lento a toa; sem limite, o
   *  navegador engasga. O `finally` roda mesmo em erro — senao um pedido que
   *  falha trava a fila pra sempre. */
  _naFila(tarefa) {
    if (!this._fila) { this._fila = []; this._emVoo = 0; }
    this._fila.push(tarefa);
    const anda = () => {
      while (this._emVoo < 2 && this._fila.length) {
        this._emVoo++;
        const f = this._fila.shift();
        Promise.resolve()
          .then(f)
          .catch(() => {})
          .finally(() => { this._emVoo--; anda(); });
      }
    };
    anda();
  }

  /**
   * O pedaço de overlay que cobre o segundo `t` — legenda E barra de progresso
   * vêm no MESMO arquivo, porque o MotionCore desenha as duas na mesma passada.
   *
   * Em pedaços de 30s: assar os 17 min de uma vez levaria minutos, e editar
   * uma legenda invalidaria tudo. Assim só o trecho visível é pago.
   */
  _pedirOverlay(t) {
    const idx = Math.floor(t / KlipePlayer.JANELA_S);
    if (idx < 0) return null;
    let e = this._overlays.get(idx);
    if (e) return e;
    e = { pronto: false, vazio: false, erro: null, video: null, inicio: idx * KlipePlayer.JANELA_S };
    this._overlays.set(idx, e);

    // Manda o estado ATUAL junto. Antes o servidor lia o edit_config do disco,
    // e aí mexer no estilo da legenda não mudava nada no preview até salvar —
    // que na prática é a legenda "não mudar de estilo".
    // Só as legendas da janela vão no corpo (~15 de 349), então continua leve.
    const ini = idx * KlipePlayer.JANELA_S, fim = ini + KlipePlayer.JANELA_S;
    const c = this.cfg;

    // Medido: uma janela fria leva de 4 a 6s. Sem sinal nenhum na tela, quem
    // está editando vê o vídeo rodar sem legenda e conclui que quebrou. O
    // `job` é o que liga este pedido ao progresso que o motor publica.
    const job = `l${idx}-${this._seqJob = (this._seqJob || 0) + 1}`;
    e.job = job;
    e.pct = 0;
    const sonda = setInterval(async () => {
      if (e.pronto || e.vazio || e.erro) { clearInterval(sonda); e.pct = null; return; }
      try {
        const p = await (await fetch(`/api/preview/legenda/progresso?job=${job}`)).json();
        // só mostra depois que houver progresso real; tira em cache volta
        // antes da primeira sondagem e piscar 0% seria ruído
        if (typeof p.pct === 'number') { e.pct = p.pct; e.fase = p.fase; }
      } catch {}
    }, 350);
    e._sonda = sonda;

    fetch('/api/preview/legenda', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        pedaco: idx, job,
        captions: (c.captions || []).filter(x => x.endSec > ini && x.startSec < fim),
        estilo: {
          showCaptions: c.showCaptions, captionStyle: c.captionStyle,
          captionFont: c.captionFont, captionFontSize: c.captionFontSize,
          captionColor: c.captionColor, captionHighlightColor: c.captionHighlightColor,
          captionKaraoke: c.captionKaraoke, captionMaxLines: c.captionMaxLines,
          captionWordGap: c.captionWordGap, captionLineGap: c.captionLineGap,
          captionX: c.captionX, captionY: c.captionY,
          showProgressBar: c.showProgressBar, barColor: c.barColor, barHeight: c.barHeight,
        },
      }),
    })
      .then(r => r.json())
      .then(j => {
        if (j.vazio) { e.vazio = true; return; }
        if (j.naoPortado) {
          // avisa UMA vez por estilo, senão vira enxurrada de toast a cada pedaço
          e.erro = j.error;
          if (this._avisado !== j.naoPortado) {
            this._avisado = j.naoPortado;
            const m = `Legenda "${j.naoPortado}" ainda não é desenhada pelo nosso motor `
                    + `— só ${j.portados.join(' e ')}. A legenda não vai aparecer neste estilo.`;
            if (typeof NLE !== 'undefined' && NLE.showToast) NLE.showToast(m, true);
            else console.warn('[Klipe] ' + m);
          }
          return;
        }
        if (j.error) { e.erro = j.error; return; }
        e.inicio = j.inicio ?? e.inicio;
        const v = this._novoVideo('/' + j.src);
        v.onloadeddata = () => {
          v.onloadeddata = null;
          this._cutucar(v).then(() => {
            e.pronto = true;
            const antigo = this._velhos.get(idx);
            if (antigo) { antigo.video.src = ''; this._velhos.delete(idx); }
            this._redesenhar();
          });
        };
        e.video = v;
      })
      .catch(err => { e.erro = err.message; })
      // sempre: se o pedido morrer sem marcar pronto/vazio/erro, a sonda
      // ficaria batendo no servidor pra sempre
      .finally(() => { clearInterval(sonda); e.pct = null; this._redesenhar(); });
    return e;
  }

  /** O pedaço que cobre `t` ainda está sendo assado? {pct, fase} ou null. */
  estadoLegenda(t) {
    const e = this._overlays.get(Math.floor(t / KlipePlayer.JANELA_S));
    if (!e || e.pronto || e.vazio || e.erro) return null;
    return { pct: typeof e.pct === 'number' ? e.pct : 0, fase: e.fase || 'preparando' };
  }

  _pedirBroll(b) {
    const id = b.id || b.src;
    const src = '/' + String(b.src).replace(/^\/+/, '');
    let v = this._brolls.get(id);
    // O cache é por id. Trocar o arquivo de um clipe mantém o id, e o
    // <video> guardado continuava tocando o arquivo antigo até um F5. Um
    // elemento novo (em vez de trocar o src deste) também refaz o aquecimento
    // do decoder e a decisão de pendurar no DOM, que dependem do clipe.
    if (v && v._klipeSrc !== src) {
      try { v.pause(); } catch {}
      v.src = '';
      if (v.remove) v.remove();
      this._brolls.delete(id);
      v = null;
    }
    if (!v) {
      v = this._novoVideo(src);
      v._klipeSrc = src;
      if (document.body) {
        v.style.cssText = 'position:fixed;left:0;top:0;width:2px;height:2px;opacity:.001;pointer-events:none;z-index:0';
        document.body.appendChild(v);
      }
      this._brolls.set(id, v);
      // B-roll criado enquanto o preview esta pausado nunca chega a produzir
      // um frame decodificado sozinho. Acorda o decoder como ja fazemos com
      // titulos e legendas; depois redesenha o canvas no quadro atual.
      v.addEventListener('error', () => this._redesenhar(), {once:true});
      const acordar = () => {
        // loadeddata pode chegar antes do primeiro frame ficar amostravel pelo
        // WebGL. Redesenhos curtos cobrem as duas etapas sem exigir que o
        // usuario mova o playhead uma segunda vez.
        this._redesenhar();
        setTimeout(() => this._redesenhar(), 180);
        v._klipeWarming = true;
        this._cutucar(v).finally(() => {
          v._klipeWarming = false;
          if (this.t < b.startSec && v.readyState >= 1 && !v.seeking && Math.abs(v.currentTime-(b.srcStart||0))>.002) {
            try { v.currentTime = b.srcStart || 0; } catch {}
          }
          this._redesenhar();
        });
      };
      if (v.readyState >= 2) acordar();
      else v.addEventListener('loadeddata', acordar, { once: true });
    }
    return v;
  }

  /**
   * Põe uma camada no instante certo.
   *
   * `currentTime = x` num <video> é ASSÍNCRONO: o quadro novo só existe
   * quando o evento `seeked` dispara. Tocando isso não importa, porque o laço
   * redesenha 30x por segundo e o quadro chega no próximo. PAUSADO importa
   * muito — desenha-se uma vez só, com o quadro VELHO, e a camada parece
   * congelada: a legenda não muda e não some quando deveria.
   *
   * Por isso, pausado, agenda um redesenho para quando o quadro chegar. Mas
   * `seeked` sozinho AVISA CEDO DEMAIS pra vídeo que nunca tocou (título e
   * legenda nascem assim): o evento diz que a posição mudou, não que o
   * decoder já produziu um frame amostrável — medido, `texImage2D` sobe
   * frame vazio/velho nesse instante, e a camada some da tela sem erro
   * nenhum. `requestVideoFrameCallback` é a API feita pra isso (dispara só
   * quando um frame novo está pronto pra composição, inclusive parado);
   * onde não existe, cai pro `seeked` de antes — pior cobertura, não pior
   * que o comportamento anterior.
   */
  _sincronizar(v, rel, tolerancia = 0.12) {
    if (!v) return;
    if (Math.abs(v.currentTime - rel) > tolerancia) {
      try {
        v.currentTime = rel;
        if (!this.tocando) {
          if (v.requestVideoFrameCallback) v.requestVideoFrameCallback(() => this._redesenhar());
          else v.addEventListener('seeked', () => this._redesenhar(), { once: true });
        }
      } catch {}
    }
    if (this.tocando && v.paused) v.play().catch(() => {});
  }

  // A cutout duplicates source pixels, so B-roll drift creates a second face.
  // Hold the last composition until the cutout has completed its seek.
  _sincronizarRecorte(v, rel, rate) {
    const tolerance = 0.75 / Math.max(1, this.cfg.fps || 30);
    v.playbackRate = rate;
    if (v.readyState < 2 || v._klipeWarming) return false;
    if (Number.isFinite(v.duration)) rel = Math.min(rel, Math.max(0, v.duration - .001));
    // Start its clock before checking drift, otherwise a paused layer keeps
    // chasing the advancing source and can never pass the frame barrier.
    if (this.tocando && v.paused) v.play().catch(() => {});
    if (!this.tocando && !v.paused) v.pause();
    if (v.seeking) return false;
    const drift = rel - v.currentTime;
    if (this.tocando && Math.abs(drift) <= 0.12) {
      // Correct small clock drift without repeated seeks starving decoding.
      v.playbackRate = Math.max(0.1, rate + Math.max(-0.3, Math.min(0.3, drift * 4)));
      return Math.abs(drift) <= 1.5 / Math.max(1, this.cfg.fps || 30);
    }
    if (Math.abs(drift) > tolerance) {
      v.addEventListener('seeked', () => this._redesenhar(), {once:true});
      if (v.requestVideoFrameCallback) v.requestVideoFrameCallback(() => this._redesenhar());
      try { v.currentTime = rel; } catch {}
      return false;
    }
    return true;
  }

  _sincronizarApoio(v, rel, rate) {
    if (v.error || v.readyState < 2 || v._klipeWarming || v.seeking) return false;
    const fps = Math.max(1, this.cfg.fps || 30);
    const alvo = Number.isFinite(v.duration) ? Math.min(rel, Math.max(0, v.duration-.001)) : rel;
    const drift = alvo - v.currentTime;
    if (!this.tocando && !v.paused) v.pause();
    if (Math.abs(drift) > (this.tocando ? Math.max(.1, 2.5/fps) : .45/fps)) {
      v.addEventListener('seeked', () => this._redesenhar(), {once:true});
      v.requestVideoFrameCallback?.(() => this._redesenhar());
      try { v.currentTime = alvo; } catch {}
      return false;
    }
    if (this.tocando) {
      const rateAdj = Math.abs(drift)<.55/fps ? rate : rate + Math.max(-.2*rate, Math.min(.2*rate, drift*4));
      if (Math.abs(v.playbackRate-rateAdj)>.01) {
        try { v.playbackRate=rateAdj; } catch {}
      }
      if (v.paused && !v.ended) v.play().catch(()=>{});
    }
    return true;
  }

  _sincronizarCena(v, rel) {
    if (!this.tocando) return this._sincronizar(v, rel, .45 / (this.cfg.fps || 30));
    const fps = Math.max(1, this.cfg.fps || 30);
    const base = this._vel || 1;
    const atraso = rel - v.currentTime;
    // Nunca refazer uma busca pendente a cada rAF. Para desvios pequenos
    // corrigir o ritmo sem saltar de volta a um quadro já exibido.
    if (!v.seeking && Math.abs(atraso) > Math.max(.14, 4 / fps)) {
      try { v.currentTime = rel; } catch {}
    }
    const taxa = v.seeking || Math.abs(atraso) < .5 / fps ? base :
      base + Math.max(-.15 * base, Math.min(.15 * base, atraso * 3));
    if (Math.abs(v.playbackRate - taxa) > .01) v.playbackRate = taxa;
    if (v.paused && !v.ended) v.play().catch(() => {});
  }

  /** Redesenho único no próximo quadro (junta várias camadas numa passada).
   *
   * CANCELA o pedido anterior em vez de só checar se ele existe. Um `rAF`
   * que nunca dispara — aba sem foco, thread ocupada — deixava `_pedido`
   * travado num id não-zero pra sempre, e todo `_redesenhar()` seguinte
   * virava no-op silencioso: título/legenda parava de acompanhar o seek até
   * um F5. `cancelAnimationFrame` num id já disparado ou inválido não faz
   * nada, então cancelar sempre é seguro mesmo quando não há o que cancelar.
   */
  _redesenhar() {
    if (this.tocando) return;
    if (this._pedido) cancelAnimationFrame(this._pedido);
    this._pedido = requestAnimationFrame(() => { this._pedido = 0; this.desenhar(); });
  }

  /** SFX e música: um <audio> por clipe, sincronizado como as camadas de vídeo. */
  _tocarAudios(t) {
    const clips = [...(this.cfg.sfx || []), ...(this.cfg.musicTracks || [])];
    const ativos = new Set();
    for (const c of clips) {
      // PRE-CARREGA 3s antes da janela: criar o <audio> na hora de tocar
      // custa 100-300ms de rede+decodificacao, e isso atrasava os SFX que
      // comecam EXATOS no gancho (os do zoom). Os de titulo nao sofriam
      // porque ja nascem 0,2s adiantados — a folga escondia a latencia.
      if (t >= c.startSec - 3 && t < c.startSec) {
        const k = c.id || (c.src + '@' + c.startSec);
        if (!this._audios.has(k)) {
          const pre = new Audio('/' + String(c.src).replace(/^\/+/, ''));
          pre.preload = 'auto';
          this._audios.set(k, pre);
        }
        continue;
      }
      if (t < c.startSec || t >= c.endSec) continue;
      // O estado do editor entrega os SFX SEM id — com chave `undefined`,
      // os 20 clipes dividiam UM <audio> e saia sempre o mesmo som. A chave
      // precisa ser unica por clipe mesmo sem id.
      const chave = c.id || (c.src + '@' + c.startSec);
      ativos.add(chave);
      let a = this._audios.get(chave);
      if (!a) {
        a = new Audio('/' + String(c.src).replace(/^\/+/, ''));
        a.preload = 'auto';
        this._audios.set(chave, a);
      }
      // volume do clipe É a propriedade editável — ler aqui, a cada quadro,
      // é o que faz o slider de volume valer na hora
      // Fade de entrada e saida. O RENDER ja aplicava (afade in/out) e o
      // preview tocava seco — e a timeline ainda desenhava o triangulo do
      // fade, reforcando a ilusao de que estava funcionando. Rampa linear,
      // igual a do ffmpeg, pra os dois lados fazerem a mesma conta.
      const relC = t - c.startSec;
      const restante = c.endSec - t;
      let ganho = Math.max(0, Math.min(1, c.volume ?? 1));
      const fi = Number(c.fadeIn) || 0;
      const fo = Number(c.fadeOut) || 0;
      if (fi > 0 && relC < fi) ganho *= Math.max(0, relC / fi);
      if (fo > 0 && restante < fo) ganho *= Math.max(0, restante / fo);
      a.volume = Math.max(0, Math.min(1, ganho));
      a.playbackRate = this._vel || 1;
      const rel = (t - c.startSec) + (c.srcStart || 0);
      if (Math.abs(a.currentTime - rel) > (this.tocando && !a.paused ? .12 : .5 / (this.cfg.fps || 30))) { try { a.currentTime = rel; } catch {} }
      if (this.tocando && a.paused) a.play().catch(() => {});
      if (!this.tocando && !a.paused) a.pause();
    }
    // saiu da janela = para na hora, senão o whoosh vaza pelo clipe seguinte
    for (const [id, a] of this._audios) {
      if (!ativos.has(id) && !a.paused) a.pause();
    }
  }

  // ── zoom ─────────────────────────────────────────────────────────────
  // Devolve o retângulo -1..1 pro vídeo principal, aplicando o zoom ativo.
  // ESTA CONTA E COPIA DE `build_zoom_expression` DO forge_render.py.
  // Se uma mudar, a outra tem que mudar junto — é o preview e o render
  // desenhando a mesma coisa, e divergir aqui é a falha mais cara que existe:
  // a pessoa escolhe no painel, vê uma coisa, e só descobre no arquivo final.
  //
  // Antes daqui divergiam 5 das 6 direções:
  //   breathe  — o preview mostrava empurrão que ficava; o render vai e volta
  //   slowIn   — preview em easeInOut; render em p^1.7
  //   hardOut  — preview empurrava; no render é 1.0, ou seja, zoom nenhum
  //   hardIn   — preview subia em p*3; no render é constante desde o quadro 1
  //   in/out   — preview sempre easeInOut; o render lê `easing`, que é LINEAR
  //              por padrão
  _recorteZoom(t) {
    const z = (this.cfg.zooms || []).find(z => t >= z.startSec && t < z.endSec);
    if (!z) return null;
    const p = Math.min(1, Math.max(0, (t - z.startSec) / Math.max(0.001, z.endSec - z.startSec)));
    const alvo = Number(z.intensity) || 1.15;
    const d = alvo - 1;

    // `applyEasing` do Klipe: o padrão é LINEAR, não suave.
    const suavizar = (nome, x) => {
      if (nome === 'easeInOut') return x < 0.5 ? 2 * x * x : 1 - Math.pow(-2 * x + 2, 2) / 2;
      if (nome === 'easeIn') return Math.pow(x, 3);
      if (nome === 'easeOut') return 1 - Math.pow(1 - x, 3);
      if (nome === 'smooth') return x * x * (3 - 2 * x);
      return x;
    };
    if (z.direction === 'framing') {
      const dur=z.moveSec ?? (z.endSec-z.startSec);
      const u=dur>0 ? Math.min(1,Math.max(0,(t-z.startSec)/dur)) : 1;
      const q=z.easing==='gentleOut'?1-Math.pow(1-u,1.3):suavizar(z.easing,u);
      const mix=(a,b)=>(1-q)*a+q*b;
      const scale=mix(z.fromScale??1,z.intensity??1);
      const x=mix(z.fromX??0,z.toX??0), y=mix(z.fromY??0,z.toY??0);
      return [-scale,-scale,scale,scale,-y/(this.h*scale),-x/(this.w*scale)];
    }
    const q = suavizar(z.easing || 'linear', p);

    let f;
    switch (z.direction || 'in') {
      case 'slowIn':  f = d * Math.pow(p, 1.7); break;
      case 'breathe': f = d * Math.sin(Math.PI * p); break;   // vai e volta
      case 'hardIn':  f = d; break;                            // constante
      case 'hardOut': f = 0; break;                            // sem zoom
      case 'out':     f = d * (1 - q); break;
      default:        f = d * q; break;                        // in
    }
    const e = 1 + f;
    // originY: onde o zoom "olha" na vertical. O render desloca o corte
    // (crop_y = h*(zf-1)*originY/100, default 40); sem isto o preview
    // centrava sempre e zoom em rosto mostrava o peito no arquivo final.
    // A conta vira deslocamento de UV — mover o quad nao funciona, porque
    // uv nasce de p e geometria e amostragem se cancelariam.
    // uvOffY = fracao da textura que o centro da tela desloca:
    //   originY=50 -> 0 (centro), 100 -> mostra a base, 0 -> mostra o topo.
    const oy = (z.originY == null) ? 40 : Number(z.originY);
    const uvOffY = ((oy - 50) / 100) * (1 - 1 / Math.max(1.0001, e));
    return [-e, -e, e, e, uvOffY];
  }

  _videoTransform(t) {
    const clips = this.cfg.videoClips || [];
    const c = clips.length ? (clips.find(c => t >= c.startSec && t < c.endSec) || {}) :
      {posX:this.cfg.videoPosX,posY:this.cfg.videoPosY,scale:this.cfg.videoBaseScale,rotation:this.cfg.videoRotation};
    const finite = (value, fallback) => Number.isFinite(Number(value)) && value != null ? Number(value) : fallback;
    const w = this.cfg.width || 1920, h = this.cfg.height || 1080;
    return {posX:Math.max(-w,Math.min(w,finite(c.posX,0))),
      posY:Math.max(-h,Math.min(h,finite(c.posY,0))),
      escala:Math.max(.1,Math.min(3,finite(c.scale,1))), matrizVideo:KlipeVideoTransform.matrix(c,w,h)};
  }

  _anteciparApoios(t) {
    const janela=3*Math.max(1,this._vel || 1);
    for (const b of this.cfg.brolls || []) {
      if (b.startSec > t+janela || b.endSec<=t || !b.src) continue;
      this._pedirBroll(b);
    }
  }

  // ── desenho ──────────────────────────────────────────────────────────
  desenhar() {
    const gl = this.gl, t = this._tempoDoQuadro?.() ?? this.t;
    // Um monitor de 165 Hz pode pedir sete composições do mesmo frame de 24 fps.
    // Com várias cenas simultâneas isso atrasava a decodificação do próximo.
    const agrupavel = this.tocando && this.video && !this.video.seeking &&
      this._quadro?.video === this.video && this.cfg.videoClips?.length > 1;
    if (agrupavel && this._ultimoDesenho === this._quadro && this._tempoVisual === t &&
        this._ultimaConfig === this.cfg) return;
    this._tempoVisual = t;
    this._ultimoDesenho = null;
    if (this.tocando && (this._proximoApoio==null || t>=this._proximoApoio || t<this._proximoApoio-.3)) {
      this._anteciparApoios?.(t);
      this._proximoApoio=t+.25;
    }
    this._tocarAudios(this.t);
    if (this.video?.seeking && (!this.tocando || this.video.readyState < 2)) return;
    let cutoutsReady = true;
    for (const b of (this.cfg.brolls || [])) {
      if (!b.alpha || !b.foreground) {
        // Pré-carregue antes do corte. Nunca deixe o relógio do apoio rodar fora dele.
        if (t < b.startSec || t >= b.endSec) {
          const pre = t < b.startSec && t >= b.startSec - 1.5 * (this._vel || 1);
          const v = this._brolls?.get(b.id || b.src);
          if (v && !v._klipeWarming) {
            if (!v.paused) v.pause();
            if (pre && !v.seeking && v.readyState >= 1 &&
                Math.abs(v.currentTime - (b.srcStart || 0)) > .002) {
              try { v.currentTime = b.srcStart || 0; } catch {}
            }
          }
        } else {
          const v = this._pedirBroll(b);
          const vel = Math.min(10, Math.max(.1,b.speed || 1));
          const ready = this._sincronizarApoio(v, (b.srcStart || 0) + (t-b.startSec)*vel, vel*(this._vel || 1));
          // Antes de limpar o canvas, aguarde a primeira imagem da camada opaca.
          if (!ready && !v.error && !v.ended && !b.alpha && !b.fadeIn && (b.opacity ?? 1) === 1 &&
              (b.scale ?? 1) === 1 && !b.posX && !b.posY && !b.mask && !b.gradient &&
              (!this.tocando || t-b.startSec < .12)) cutoutsReady=false;
        }
        continue;
      }
      if (t >= b.startSec - 2 && t < b.startSec) this._pedirBroll(b);
      if (t < b.startSec || t >= b.endSec) {
        this._brolls?.get(b.id || b.src)?.pause();
        continue;
      }
      const speed = Math.min(10, Math.max(0.1, b.speed || 1));
      const v = this._pedirBroll(b);
      const ready = this._sincronizarRecorte(v, (b.srcStart || 0) + (t-b.startSec)*speed, speed*(this._vel || 1));
      if (!v.error) cutoutsReady = ready && cutoutsReady;
    }
    if (!cutoutsReady) {
      if (!this.tocando) {
        // Uma busca pode terminar sem outro evento de mídia (aba em segundo plano).
        const id = this._busca || 0;
        if (this._esperaId !== id) {
          this._esperaId = id;
          this._limiteQuadro = performance.now() + 2500;
        }
        if (performance.now() < this._limiteQuadro) {
          if (!this._reverQuadro) this._reverQuadro = setTimeout(() => {
            this._reverQuadro = 0;
            if (!this.tocando) this._redesenhar();
          }, 40);
          return;
        }
        console.warn('[Klipe] Camada atrasada no quadro', t);
      } else return;
    }
    // volume/mudo do vídeo principal são propriedades editáveis — reler
    // sempre, senão mexer no painel não muda nada até recarregar
    if (this.video) this.video.volume = this.cfg.videoMuted ? 0 : (this.cfg.videoVolume ?? 1);
    if (agrupavel) {
      this._ultimoDesenho = this._quadro;
      this._ultimaConfig = this.cfg;
    }
    gl.clearColor(0, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);

    // Sem fonte, o quadro preto que o `clear` acabou de pintar E o fundo:
    // o catalogo desenha os titulos sobre ele, como folha em branco.
    if (this.video) {
      const transform = this._videoTransform(t);
      this._camada('fonte',this.video,{recorte:this._recorteZoom(t),corrigirCor:true,...transform});
    }

    const paintBrolls = (foreground) => {
    for (const b of (this.cfg.brolls || [])) {
      if (!!b.foreground !== foreground || t < b.startSec || t >= b.endSec) continue;
      const v = this._pedirBroll(b);
      if (v.error || v._klipeWarming || v.seeking || v.readyState < 2) continue;
      const rel = t - b.startSec;
      let op = 1;
      if (b.fadeIn) op = Math.min(op, rel / b.fadeIn);
      if (b.fadeOut) op = Math.min(op, (b.endSec - t) / b.fadeOut);
      // A opacidade do CLIPE multiplica os fades. Não era lida: o painel
      // gravava `opacity` no estado e o player desenhava sempre em 1, então
      // mexer no controle não mudava nada na tela.
      if (b.opacity !== undefined) op *= Math.max(0, Math.min(1, b.opacity));
      // `alpha` = clipe assado no formato lado-a-lado (cor | alpha), o mesmo
      // que os titulos usam. E o que permite CAMADA DE EFEITO sobre o video
      // principal em vez de efeito FUNDIDO nele: a base continua trocavel.
      // keyframes de posição/escala e degradê: a pose sai do instante dentro
      // do CLIPE, a mesma conta que o render usa para assar o b-roll
      const pose = KlipeBrollAnim.pose(b, rel);
      this._camada('b' + (b.id || b.src), v,
                   { opacidade: Math.max(0, Math.min(1, op)),
                     alphaLateral: !!b.alpha,
                     posX: pose.posX, posY: pose.posY,
                     escala: pose.scale,
                     mascara: KlipeBrollAnim.mascara(b) });
    }

    };
    paintBrolls(false);
    // A timeline agrupa por trilha. Como no render por título (forge_render),
    // desenhe primeiro quem entrou antes. Em empate, preserve a ordem recebida.
    const titulosAtivos = (this.cfg.titles || [])
      .filter(tt => t >= tt.startSec && t < tt.endSec)
      .sort((a,b) => a.startSec - b.startSec);
    const idsAtivos = new Set(titulosAtivos.map(tt => tt.id ?? tt.startSec));
    const videosEmUso = new Set();
    for (const [id, quadro] of (this._quadrosTitulos || [])) {
      if (idsAtivos.has(id)) continue;
      quadro.controller.abort();
      quadro.bitmap?.close();
      this._quadrosTitulos.delete(id);
    }
    for (const tt of titulosAtivos) {
      if (t < tt.startSec || t >= tt.endSec) continue;
      let e = this._pedirTitulo(tt);
      const quadro = !this.tocando ? this._pedirQuadroTitulo(tt, t - tt.startSec) : null;
      if (!e.pronto || !e.video) {
        // o clipe novo ainda esta assando — desenha o ultimo bom deste
        // titulo em vez de sumir com ele da tela
        const velho = this._tituloPronto.get(tt.id ?? tt.startSec);
        // (efeito movido nao: o clipe velho mostra outro trecho do video)
        if (velho && velho.pronto && velho.video &&
            (tt.style !== 'efeito' || velho.inicio === tt.startSec)) e = velho;
      }
      if (!quadro?.bitmap && (!e.pronto || !e.video)) continue;
      if (!quadro?.bitmap) {
        if (tt.style === 'cena') {
          videosEmUso.add(e.video);
          this._sincronizarCena(e.video, t - tt.startSec);
        }
        else this._sincronizar(e.video, t - tt.startSec);
      }
      // As transformacoes moram AQUI, nao no clipe assado — mesma conta do
      // render (scale/rotate/overlay) e do motor. posY do painel e positivo
      // pra cima; o _camada quer positivo pra baixo, dai o sinal.
      this._camada('t' + (tt.id || tt.startSec), quadro?.bitmap || e.video, {
        alphaLateral: !quadro?.bitmap,
        posX: tt.posX || 0,
        posY: -(tt.posY || 0),
        escala: tt.scale == null ? 1 : tt.scale,
        rotacao: tt.rotation || 0,
        opacidade: tt.opacity == null ? 1 : tt.opacity,
      });
    }

    for (const v of this._cenasEmUso || []) {
      if (!videosEmUso.has(v)) {
        v.pause();
        if (v.currentTime > 0 && v.readyState >= 1) v.currentTime = 0;
      }
    }
    this._cenasEmUso = videosEmUso;
    this._anteciparCenas(t);
    paintBrolls(true);
    // legenda + barra por último: no render elas ficam por cima de tudo
    const ov = this._pedirOverlay(t);
    const velho = this._velhos.get(Math.floor(t / KlipePlayer.JANELA_S));
    const usar = (ov && ov.pronto && ov.video) ? ov : velho;
    if (usar && usar.video) {
      this._sincronizar(usar.video, t - usar.inicio);
      this._camada('ov', usar.video, { alphaLateral: true });
    }
    // pede o próximo pedaço antes de chegar nele, senão a legenda pisca no
    // corte a cada 30s enquanto o novo assa
    if (this.tocando && (t % KlipePlayer.JANELA_S) > KlipePlayer.JANELA_S - 8) {
      this._pedirOverlay(t + KlipePlayer.JANELA_S);
    }
  }

  // ── transporte ───────────────────────────────────────────────────────
  // A imagem entregue ao compositor pode mudar antes ou depois do relógio
  // de áudio. Máscara, corte, zoom e LUT precisam ler o mesmo timestamp.
  _tempoDoQuadro() {
    const v=this.video, fps=Math.max(1,this.cfg.fps || 30);
    if (!v || !this.tocando) {
      if (v && (this.cfg.videoClips?.length>1 || this.cfg.zooms?.length) && this.t < this.duracao)
        return Math.floor(this.t*fps+1e-7)/fps + 1e-8;
      return this.t;
    }
    const stamp=this._quadro;
    if (stamp?.video!==v || !Number.isFinite(stamp?.time) || Math.abs(stamp.time-this.t)>1.55/fps) return this.t;
    const frame=Math.round(stamp.time*fps);
    return Math.abs(frame-stamp.time*fps)<.002 ? frame/fps + 1e-8 : stamp.time;
  }

  _observarQuadro() {
    const v=this.video;
    if (!v?.requestVideoFrameCallback || v===this._observado) return;
    this._pararObservacao();
    this._observado=v;
    const onFrame=(_,meta)=>{
      if (!this.tocando || this._observado!==v) return;
      if (!v.seeking) this._quadro={video:v,time:meta.mediaTime-(this.janelaShort?.inicio || 0)};
      this._idQuadro=v.requestVideoFrameCallback(onFrame);
    };
    this._idQuadro=v.requestVideoFrameCallback(onFrame);
  }

  _pararObservacao() {
    this._observado?.cancelVideoFrameCallback?.(this._idQuadro);
    this._observado=null;
    this._ultimoDesenho=null;
    this._ultimaConfig=null;
    this._quadro=null;
  }

  _alvoVideo(t) {
    const recorte = (this.cfg.brolls || []).some(b => b.alpha && b.foreground && t >= b.startSec && t < b.endSec);
    // Em montagens, o deslocamento legado de +1 quadro pode atravessar o corte.
    const preciso = !!this.janelaShort || recorte || this.cfg.videoClips?.length > 1 || !!this.cfg.zooms?.length;
    const fps=Math.max(1,this.cfg.fps || 30);
    const alvo = preciso && !recorte && t > 0 ? (Math.floor(t*fps+1e-7)+.05)/fps :
      (t > 0 && !recorte ? t+1/fps : t);
    return { alvo:Math.min(alvo,this.duracao)+(this.janelaShort?.inicio || 0), recorte, preciso };
  }

  seek(sec) {
    this.t = Math.max(0, Math.min(sec, this.duracao || sec));
    // Reserve a conexão antes dos pedidos de imagens dos títulos e dos SFX.
    this._anteciparApoios(this.t);
    // Seek pausado precisa pintar direto. requestAnimationFrame pode ficar
    // estrangulado numa aba sem foco e deixar o canvas no quadro anterior,
    // mesmo depois de o <video> já ter decodificado a nova posição.
    const geracao = this._busca = (this._busca || 0) + 1;
    const pintarSeek = () => {
      if (geracao !== this._busca) return;
      if (!this.tocando) {
        if (this._pedido) cancelAnimationFrame(this._pedido);
        this._pedido = 0;
        this.desenhar();
      }
    };
    // O vídeo principal também busca de forma assíncrona. Redesenhar logo
    // depois de atribuir currentTime mantém o quadro anterior congelado no
    // canvas até outro evento qualquer disparar. No vídeo principal, espera
    // explicitamente `seeked` antes de pedir o frame: registrar somente um
    // requestVideoFrameCallback logo após mudar currentTime pode devolver o
    // quadro que ainda estava apresentado antes da busca.
    this._quadro=null;
    const alvoAtual=this._alvoVideo(this.t);
    if (this.video && (alvoAtual.preciso ? Math.abs(this.video.currentTime-alvoAtual.alvo) > .001 :
                       Math.abs(this.video.currentTime-this.t) > .03)) {
      const v = this.video;
      const { alvo: alvoVideo } = alvoAtual;
      if (!this.tocando) {
        v.addEventListener('seeked', () => {
          if (geracao !== this._busca) return;
          pintarSeek();
          if (v.requestVideoFrameCallback) {
            v.requestVideoFrameCallback(pintarSeek);
          }
          setTimeout(pintarSeek, 120);
        }, { once: true });
      }
      try { v.currentTime = alvoVideo; } catch {}
      // Vídeo destacado do DOM pode não concluir o seek enquanto permanece
      // pausado. Acordar só dentro de `seeked` criava um ciclo: o evento
      // esperava a decodificação, e a decodificação esperava o evento.
      if (!this.tocando) {
        v._klipeAquecendo = (v._klipeAquecendo || 0) + 1;
        this._cutucar(v, alvoVideo).finally(() => {
          v._klipeAquecendo -= 1;
          // O aquecimento TOCA a fonte. Com a aba visível o rVFC solta o
          // pause um quadro depois; escondida, ele não dispara e o vídeo corre
          // até o teto de 2 s: o canvas mostrava a fala adiantada e os títulos
          // no tempo certo. O último aquecimento em curso devolve o vídeo ao
          // quadro do tempo ATUAL (outro seek pode ter chegado no meio, sem
          // aquecer de novo por cair perto do vídeo andando). Tocando, o
          // relógio é o próprio vídeo e não há o que devolver.
          if (!v._klipeAquecendo && !this.tocando) {
            const { alvo, preciso } = this._alvoVideo(this.t);
            // com recorte de pessoa a volta é exata: a fonte adiantada vira
            // uma segunda cara atrás do recorte
            const folga = preciso ? 0.001 : 1.5 / Math.max(1, this.cfg.fps || 30);
            if (Math.abs(v.currentTime - alvo) > folga) {
              v.addEventListener('seeked', pintarSeek, {once:true});
              try { v.currentTime = alvo; } catch {}
            }
          }
          pintarSeek();
        });
      }
      // Em certos builds do Chromium o quadro novo fica disponível para
      // texImage2D sem `seeked` nem rVFC. Redesenhos baratos e limitados
      // cobrem esse caminho sem manter um laço permanente.
      for (const atraso of [120, 300, 700, 1300]) setTimeout(pintarSeek, atraso);
    }
    // pausado também precisa redesenhar, senão o canvas fica no frame velho.
    // Por `_redesenhar()` (que cancela/reagenda), não por um rAF cru próprio:
    // dois agendamentos concorrentes e sem coordenação com `_pedido` é o
    // mesmo risco de perder o pedido que motivou o cancelAnimationFrame ali.
    pintarSeek();
    if (this.aoAtualizar) this.aoAtualizar(this.t);
  }

  play() {
    if (this.tocando) return;
    this.tocando = true;
    if (this.video) {
      this.video.muted = false;
      this.video.play().catch(() => {});
    }
    const laco = () => {
      if (!this.tocando) return;
      // sem fonte nao ha relogio de video: o tempo anda pelo proprio laco
      if (this.video) { this._observarQuadro(); this.t = Math.max(0,this.video.currentTime-(this.janelaShort?.inicio || 0)); }
      this.desenhar();
      if (this.aoAtualizar) this.aoAtualizar(this.t);
      this._raf = requestAnimationFrame(laco);
    };
    laco();
  }

  pause() {
    this.tocando = false;
    this._pararObservacao();
    cancelAnimationFrame(this._raf);
    if (this.video) this.video.pause();
    for (const v of this._brolls.values()) v.pause();
    for (const e of this._titulos.values()) if (e.video) e.video.pause();
    for (const e of this._overlays.values()) if (e.video) e.video.pause();
    for (const a of this._audios.values()) a.pause();
  }

  /** Chamar quando um título mudar: joga fora o clipe assado pra reassar. */
  invalidarTitulo(id) { this._titulos.delete(id); }

  /**
   * O estilo da legenda mudou: o pedaço assado ficou velho.
   *
   * NÃO joga o vídeo fora — guarda como `velho` e continua desenhando ele até
   * o novo ficar pronto. Assar leva uns 5s; sem isso a legenda SOME da tela
   * nesse intervalo, e quem está ajustando estilo vê a legenda piscando fora
   * a cada clique.
   */
  invalidarLegendas() {
    const antigos = [...this._overlays.entries()];
    this._overlays.clear();
    for (const [idx, e] of antigos) {
      if (e.pronto && e.video) this._velhos.set(idx, { video: e.video, inicio: e.inicio });
      else if (e.video) e.video.src = '';
    }
  }

  destruir() {
    this.pause();
    this.monitorCleanup?.();
    this._cenasEmUso?.clear();
    for (const v of this._luts?.values() || []) this.gl.deleteTexture(v.tex);
    if (this.video) this.video.src = '';
    for (const v of this._brolls.values()) { v.src = ''; v.remove(); }
    for (const e of this._titulos.values()) if (e.video) e.video.src = '';
    this.invalidarLegendas();
    for (const a of this._audios.values()) { a.pause(); a.src = ''; }
    this._audios.clear();
    clearTimeout(this._reverQuadro);
    this._titulos.clear();
    for (const e of (this._quadrosTitulos?.values() || [])) {
      e.controller.abort();
      e.bitmap?.close();
    }
    this._quadrosTitulos?.clear();
    this._brolls.clear();
  }
}

// Tem que bater com o JANELA_S do preview_server.py: se divergirem, o player
// pede o pedaco 3 e recebe outro trecho do video.
KlipePlayer.JANELA_S = 30;

if (typeof window !== 'undefined') window.KlipePlayer = KlipePlayer;
