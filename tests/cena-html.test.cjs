const test=require('node:test');
const assert=require('node:assert/strict');
const {normalizar}=require('../cena-api');
const d={titulo:'Klipe',selo:'EXEMPLO',tipo:'subir',fundo:'#111222',cor:'#ee3355',segundos:2};
test('A cena só recebe dados do modelo',()=>{
  assert.deepEqual(normalizar({...d,html:'ignorado',arquivo:'ignorado'}),d);
});
test('Duração e aparência precisam ser válidas',()=>{
  for(const erro of [{titulo:''},{tipo:'outro'},{cor:'red'},{segundos:-1},{segundos:20}])
    assert.throws(()=>normalizar({...d,...erro}));
});
test('Todos os movimentos oferecidos pelo editor passam pela validação',()=>{
  const ui=require('node:fs').readFileSync(require.resolve('../public/klipe-cena.js'),'utf8');
  const tipos=Array.from(ui.matchAll(/<option value="([a-z0-9-]+)">/g),m=>m[1]);
  const fontes=['a','b'].map(v=>({src:'projects/qa/'+v+'.mp4',inicio:0}));
  assert.equal(new Set(tipos).size,23);
  for(const tipo of tipos){
    const cena=normalizar({...d,tipo,fontes});
    assert.equal(cena.tipo,tipo);
    assert.deepEqual(cena.fontes,tipo.startsWith('fx-')?fontes:undefined);
  }
});
test('Shaders exigem dois vídeos locais com tempos válidos',()=>{
  const f={src:'projects/qa/cenas-html/a.mp4',inicio:0};
  for(const fontes of [null,[f],[f,f,f],[f,{...f,inicio:-1}],[f,{...f,inicio:NaN}],
    ...['https://example.com/a.mp4','projects/qa/../outro/a.mp4','projects/qa/a.mp4?x','.mp4','projects/qa/%2e%2e/a.mp4'].map(src=>[f,{...f,src}])])
      assert.throws(()=>normalizar({...d,tipo:'fx-onda',fontes}));
});
test('Uma transição não pode ler outra pasta de projeto',async t=>{
  const fs=require('node:fs'),path=require('node:path');
  fs.mkdirSync(path.join(__dirname,'../public/projects'),{recursive:true});
  const root=fs.mkdtempSync(path.join(__dirname,'../public/projects/qa-fx-'));
  const cfg=path.join(root,'edit_config.json');
  fs.writeFileSync(cfg,'{}');
  t.after(()=>{fs.unlinkSync(cfg);fs.rmdirSync(root)});
  const fonte={src:'projects/outro/video.mp4',inicio:0};
  await assert.rejects(require('../cena-api').gerar(cfg,{...d,tipo:'fx-onda',fontes:[fonte,fonte]}),/dentro deste projeto/);
});
