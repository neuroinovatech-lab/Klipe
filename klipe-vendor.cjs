'use strict';
const path=require('node:path');
// URLs estáveis usadas pelo editor, pelo cache e pela exportação de cenas HTML.
function asset(name) {
  switch (name) {
    case 'gsap-3.13.min.js': return require.resolve('gsap/dist/gsap.min.js');
    case 'three-160.min.js': return path.join(path.dirname(require.resolve('three')),'three.min.js');
    case 'lottie-light-5.13.min.js': return require.resolve('lottie-web/build/player/lottie_light.min.js');
    default: return null;
  }
}
module.exports={asset};
