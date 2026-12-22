// Parse one visible tile at a time outside the playback thread. Cache only a 17³ preview.
const tables=new Map();
async function table(url,fallback){
  if(tables.has(url))return tables.get(url);
  let res=await fetch(url);
  if(!res.ok&&fallback)res=await fetch(fallback);
  if(!res.ok)throw Error('LUT ausente');
  const text=await res.text(), n=Number(text.match(/^\s*LUT_3D_SIZE\s+(\d+)/m)?.[1]);
  if(!(n>1&&n<=128))throw Error('Tamanho inválido');
  const data=new Uint8ClampedArray(n**3*3);
  let i=0;
  for(const line of text.split(/\r?\n/)){
    const s=line.trim();
    if(!/^[-+.\d]/.test(s))continue;
    const rgb=s.split(/\s+/,3);
    for(const v of rgb)data[i++]=Number(v)*255;
  }
  if(i!==data.length)throw Error('LUT incompleta');
  const small=new Uint8Array(17**3*3);
  for(let j=0;j<17**3;j++){
    const p=v=>Math.round((v%17)*(n-1)/16);
    const k=3*(p(j)+n*p(Math.floor(j/17))+n*n*p(Math.floor(j/289)));
    small.set(data.subarray(k,k+3),3*j);
  }
  tables.set(url,small);
  return small;
}
let chain=Promise.resolve();
self.onmessage=({data:{id,url,fallback,pixels}})=>{
  chain=chain.then(async()=>{
    const t=await table(url,fallback);
    for(let i=0;i<pixels.length;i+=4){
      const r=pixels[i]*16/255,g=pixels[i+1]*16/255,b=pixels[i+2]*16/255;
      const x=Math.min(15,r|0),y=Math.min(15,g|0),z=Math.min(15,b|0);
      const a=r-x,c=g-y,d=b-z;
      for(let j=0;j<3;j++){
        const k=3*(x+17*y+289*z)+j;
        const plane=h=>(t[h]*(1-a)+t[h+3]*a)*(1-c)+(t[h+51]*(1-a)+t[h+54]*a)*c;
        pixels[i+j]=plane(k)*(1-d)+plane(k+867)*d;
      }
    }
    postMessage({id,pixels},[pixels.buffer]);
  }).catch(()=>postMessage({id,error:true}));
};
