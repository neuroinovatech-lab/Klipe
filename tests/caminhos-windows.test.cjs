// Caminho do Windows escrito com barra invertida simples dentro de string JS
// nao e o caminho que parece: "C:\ffmpeg\bin" vira "C:" + form feed + "fmpeg"
// + backspace + "in". Foi assim que o ffbin() passou anos sem achar a pasta
// C:\ffmpeg\bin, e ninguem viu porque o ffmpeg tambem estava no PATH.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const RAIZ = path.join(__dirname, '..');
// aspas/crase + letra de unidade + ":" + UMA barra invertida (a seguinte nao e outra)
const SUSPEITO = /["'`][A-Za-z]:\\(?!\\)/;

function suspeitos(texto) {
  return texto.split('\n').map((l, i) => [i + 1, l]).filter(([, l]) => SUSPEITO.test(l));
}

test('nenhum caminho do Windows com barra invertida simples no codigo do Klipe', () => {
  const arquivos = [
    ...fs.readdirSync(RAIZ).filter(f => /\.(js|cjs)$/.test(f)),
    ...fs.readdirSync(path.join(RAIZ, 'public')).filter(f => /\.js$/.test(f)).map(f => 'public/' + f),
    'editor.html',
  ];
  const achados = [];
  for (const a of arquivos) {
    let texto = fs.readFileSync(path.join(RAIZ, a), 'utf8');
    // No HTML so o que esta dentro de <script>: placeholder="C:..." e atributo,
    // texto que a pessoa le, e nao passa pelo JS. Fora do script vira linha em branco
    // para os numeros de linha continuarem certos.
    if (a.endsWith('.html')) {
      texto = texto.split(/(<script\b[^>]*>[\s\S]*?<\/script>)/i)
        .map(p => /^<script/i.test(p) ? p : p.replace(/[^\n]/g, '')).join('');
    }
    for (const [n, l] of suspeitos(texto)) achados.push(`${a}:${n}: ${l.trim()}`);
  }
  assert.deepEqual(achados, [], 'use barra normal (C:/pasta) ou barra dupla (C:\\\\pasta)');
});

test('o detector pega o caso real e deixa passar as formas certas', () => {
  assert.equal(suspeitos('  for (const dir of [FFMPEG_DIR, "C:\\ffmpeg\\bin"]) {').length, 1);
  assert.equal(suspeitos('  for (const dir of [FFMPEG_DIR, "C:/ffmpeg/bin"]) {').length, 0);
  assert.equal(suspeitos('  const p = "C:\\\\ffmpeg\\\\bin";').length, 0);
  assert.equal(suspeitos("  const p = `D:\\videos`;").length, 1);
});
