// OpenCL equivalente a base.metal, com histórico em float32.
float frac1(float x){return x-floor(x);}
#define saturate(x) clamp((x),0.f,1.f)
#define N (W*H)
#define S smoothstep
int at(int2 p){return clamp(p.x,0,W-1)+clamp(p.y,0,H-1)*W;}
float3 rgb(float3 yuv) {
 float3 z=(yuv-(float3)(16,128,128))*(float3)(1.164384,1,1);
#if HDR
 return z.x+(float3)(1.67867*z.z,-.18733*z.y-.65042*z.z,2.14177*z.y);
#else
 return z.x+(float3)(1.79274*z.z,-.21325*z.y-.53291*z.z,2.1124*z.y);
#endif
}
float lum(float3 x){return dot(x,(float3)(.2126,.7152,.0722));}
float pele(float3 c){
 float r=c.x-c.y,b=c.y-c.z;
 return S(2.f,14.f,r)*S(-7.f,8.f,b)*S(24.f,63.f,c.x)*(1-S(85.f,134.f,r+b))*(1-S(36.f,65.f,fabs(r-b*1.25)));
}
#if HDR
// Rec.2100, monitor HLG de 1000 nits ou PQ absoluto. Saída SDR com ombro suave.
float3 sdr(float3 c){
 float3 x=saturate(c/255.f);
#if HDR == 1
 float3 v=select(x*x/3.f,(exp((x-.55991073)/.17883277)+.28466892)/12.f,x>.5f);
 v*=1000.f*pow(max(.000001f,dot(v,(float3)(.2627,.678,.0593))),.2f);
#else
 float3 u=pow(x,(float3)(32.f/2523.f));
 float3 v=10000.f*pow(max(u-.8359375,0.f)/(18.8515625-18.6875*u),(float3)(16384.f/2610.f));
#endif
 float3 k=(float3)(dot(v,(float3)(1.66049,-.58764,-.07285)),dot(v,(float3)(-.12455,1.1329,-.00835)),dot(v,(float3)(-.01815,-.10058,1.11873)));
 float l=max(.00001f,lum(k)/203.f),t=l<.45f?l:1.f-.55f*exp(-1.81818f*(l-.45f));
 float3 y=saturate(k*(t/(203*l)));
 return 255.f*select(4.5*y,1.099*pow(y,(float3)(.45))-.099,y>.018f);
}
#endif
// Médias bilaterais. A história é descartada no corte ou se a vizinhança mudou.
kernel void clean(__global const ushort *a,__global float4 *h,__global float4 *t,__constant float *g){
 uint2 u=(uint2)(get_global_id(0),get_global_id(1));
 int2 p=convert_int2(u);int i=at(p),j=N+2*(p.x/2)+W*(p.y/2);
 float Y=a[i]/256.f;float2 uv=(float2)(a[j],a[j+1])/256.f;
 float sy=0,ny=0,nc=0,grad=0;float2 sc=0;
 for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){
   int2 d=(int2)(x,y);float l=a[at(p+d)]/256.f;
   int m=N+2*clamp(p.x/2+x,0,W/2-1)+W*clamp(p.y/2+y,0,H/2-1);
   float2 chrom=(float2)(a[m],a[m+1])/256.f;
   float w=1/(1+powr(fabs(Y-l)/(5+g[7]*2),2.f)),wc=1/(1+dot(chrom-uv,chrom-uv)/70.f);
   sy+=w*l;ny+=w;sc+=wc*chrom;nc+=wc;grad+=fabs(Y-l);
 }
 float skin=pele(rgb((float3)(Y,uv))),edge=S(12.f,85.f,grad);
 float keep=max(skin*.86f,edge);
 float3 yuv=(float3)(mix(Y,sy/ny,g[7]*mix(.68f,.20f,keep)),mix(uv,sc/nc,g[7]*mix(.76f,.36f,keep)));
 float3 c=rgb(yuv);
#if HDR
 c=sdr(c);
#endif
 if(g[0]<.5f){
   float3 prev=(float3)(h[i].xyz);
   float delta=max(length(prev-c)*.70f,fabs(lum(prev)-lum(c)));
   float w=(1-S(2.2f,11.f,delta))*g[7]*mix(.69f,.20f,keep);
   c=mix(c,prev,w);
 }
 h[i]=(float4)((float3)(c),(float)(keep));
 t[i]=h[i];
}
float3 grade(__global const float4 *t,__constant float *g,int2 p){
 float3 c=(float3)(t[at(p)].xyz);
 float skin=pele(c),Y=lum(c),x=saturate(Y/255.f);
 float neigh=0;
 for(int j=-1;j<=1;j++)for(int k=-1;k<=1;k++)neigh+=lum((float3)(t[at(p+(int2)(k,j))].xyz))/9.f;
 float detail=Y-neigh;
 float mask=S(1.6f,5.f,fabs(detail))*(1-S(16.f,38.f,fabs(detail)));
 float sharp=clamp(detail,-8.f,8.f)*mask*g[8]*(1-.65*skin);
 float mid=4*x*(1-x);
 float lift=g[1]*mid + g[2]*(1-S(.09f,.41f,x))*S(0.f,.09f,x)
           -g[3]*S(.70f,1.f,x)+g[4]*mid*(x-.5f);
 float3 corrected=c*(1+(float3)(g[9],g[10],g[11])*(1-.55*skin));
 float3 chrom=corrected-lum(corrected);
 // Pequena convergência de matiz restrita aos tons quentes, preservando lábios e neutros.
 float d=clamp((c.x-c.y)*.75f-(c.y-c.z),-15.f,15.f);
 float3 fix=d*(float3)(-.24,.20,-.32)*skin*.30f;
 float3 adjusted=chrom*mix(g[5],1.f,skin*.8f)+fix;
 // Quadro A: reforço seletivo em cores médias. Preserve pele, neutros e picos saturados.
 float spread=max(max(c.x,c.y),c.z)-min(min(c.x,c.y),c.z);
 float chromatic=spread/max(40.f,max(max(c.x,c.y),c.z));
 float vivid=S(.045f,.19f,chromatic)*(1-S(.46f,.79f,chromatic))*(1-.96f*skin);
 adjusted*=1.f+.077f*vivid;
 float3 out=Y+lift+g[6]*skin*mid+sharp+adjusted;
 // Matiz local. A posição do rosto ou do abajur pode mudar de câmera.
 // Suavize crominância de baixa frequência e preserve descontinuidades.
 // Evita revelar macroblocos no encontro da parede fria com a luz quente.
 float3 avg=0;float sum=0;
 for(int j=-2;j<=2;j++)for(int k=-2;k<=2;k++){
   float3 adj=(float3)(t[at(p+(int2)(k,j)*3)].xyz);
   float dist=fabs(lum(adj)-Y);
   float w=(3-abs(k))*(3-abs(j))*(1-S(9.f,36.f,dist));
   avg+=adj*w;sum+=w;
 }
 float3 base=mix(avg/sum,c,S(10.f,40.f,fabs(lum(avg/sum)-Y)));
 float cool=(1-S(-8.f,38.f,base.x-base.z))*(1-S(8.f,39.f,base.x-base.y));
 cool*=(1-S(-2.f,27.f,base.y-base.z))*S(12.f,88.f,Y)*(1-S(136.f,209.f,Y))*(1-S(59.f,119.f,base.z-base.x));
 cool*=1-S(11.f,44.f,c.x-c.z);
 out+=(float3)(g[12],g[13],g[14])*cool;
 float blueMatch=S(7.f,26.f,-g[12])*S(2.f,16.f,base.z-base.y);
 out+=(float3)(-7.2,1.4,1.8)*blueMatch*cool;
 out+=skin*mid*g[15]*(float3)(.93f,-.21f,-.51f);
 float peak=max(max(out.x,out.y),out.z);
 if(peak>244.f)out*=(244.f+11.f*(1-exp(-(peak-244.f)/11.f)))/peak;
 out=clamp(out,0.f,255.f);float y=lum(out);
 return (float3)(64+y*3.435294,512+(out.z-y)*1.8936,512+(out.x-y)*2.2314);
}
kernel void finish(__global const float4 *t,__global ushort *o,__constant float *g){
 uint2 u=(uint2)(get_global_id(0),get_global_id(1));
 int2 p=convert_int2(u)*2;float2 uv=0;
 for(int j=0;j<2;j++)for(int k=0;k<2;k++){
  int2 z=p+(int2)(k,j);float3 f=grade(t,g,z);uv+=.25*f.yz;
  float n=frac1(52.982*frac1(dot(convert_float2(z),(float2)(.06711056,.00583715))))-.5;
  o[at(z)]=(ushort)(clamp(round(f.x+n*1.4),64.f,940.f))<<6;
 }
 int i=N+p.x+W*u.y;o[i]=(ushort)(clamp(round(uv.x),64.f,960.f))<<6;o[i+1]=(ushort)(clamp(round(uv.y),64.f,960.f))<<6;
}
