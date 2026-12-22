// OpenCL equivalente a grade.metal, com histórico em float32.
float frac1(float x){return x-floor(x);}
#define saturate(x) clamp((x),0.f,1.f)
#define N (W*H)
#if DEPTH == 10
#define PIX ushort
#define READ(i) ((float)(a[i])/256.f)
#else
#define PIX uchar
#define READ(i) a[i]
#endif
float2 position960(int2 p) {
    return (float2)(MIRROR ? W-1-p.x : p.x,p.y)*(float2)(960.f/W,540.f/H);
}
#define S smoothstep
int idx(int2 p){return clamp(p.x,0,W-1)+W*clamp(p.y,0,H-1);}
float3 rgb(float3 yuv){return (yuv.x-16)*1.164384+(float3)(1.79274,-.53291,0)*(yuv.z-128)+(float3)(0,-.21325,2.1124)*(yuv.y-128);}
float2 guide(__global const float2 *q,int2 p){
 float2 z=clamp((convert_float2(p)+0.5)*(float2)(480.f/W,270.f/H)-0.5,(float2)(0),(float2)(478.999,268.999));int j=(int)(z.x)+480*(int)(z.y);
 return mix(mix((float2)(q[j]),(float2)(q[j+1]),frac1(z.x)),mix((float2)(q[j+480]),(float2)(q[j+481]),frac1(z.x)),frac1(z.y));
}
kernel void clean(__global const PIX *a,__global const float *b,__global float4 *h,__global float4 *t,int frame,__global const float2 *q){
 uint2 u=(uint2)(get_global_id(0),get_global_id(1));
 int2 p=convert_int2(u);int i=idx(p),j=N+2*(p.x/2)+W*(p.y/2);
 float x=position960(p).x,y=position960(p).y;
 float Y=READ(i),low=0,wide=0;float2 uv=0,base=0;float by=0;
 for(int k=-2;k<=2;k++)for(int l=-2;l<=2;l++){
 int2 o=(int2)(k,l);int z=idx(p+o);
 float w=(3-abs(k))*(3-abs(l))/81.f;
 low+=w*READ(z);by+=w*b[z];wide+=READ(idx(p+3*o))*.04;
 int m=N+2*clamp(p.x/2+k,0,W/2-1)+W*clamp(p.y/2+l,0,H/2-1);
 uv+=w*(float2)(READ(m),READ(m+1));base+=w*(float2)(b[m],b[m+1]);
 }
 float3 c=rgb((float3)(low,uv)),bg=rgb((float3)(by,base));
 float d=length(c-bg);
 float r=c.x,g=c.y,bl=c.z;
 float mid=S(250.f,310.f,x)*(1-S(675.f,720.f,x));
 float top=1-S(270.f,370.f,y);
 float core=S(290.f,372.f,x)*(1-S(555.f,660.f,x))*S(22.f,92.f,y)*(1-S(251.f,320.f,y));
 float body=S(360.f,397.f,y)*S(310.f,378.f,x)*(1-S(572.f,639.f,x));
 float warm=S(15.f,38.f,r-bl)*S(3.f,14.f,r-g);
 float hair=S(32.f,53.f,112-low)*S(2.f,14.f,r-g)*S(-11.f,8.f,r-bl);
 float person=max(warm,hair); person*=1-(1-S(23.f,39.f,r-bl))*S(545.f,620.f,x)*(1-S(50.f,111.f,y));
 person=max(person,max(core*S(400.f,425.f,x)*(1-S(518.f,554.f,x))*S(101.f,139.f,y)*(1-S(204.f,242.f,y)),body)*S(-9.f,4.f,r-bl));
 float delta=guide(q,p).x;
 float ext=S(8.f,19.f,delta)*mix(S(5.f,28.f,d),1.f,S(12.f,25.f,delta)*.88);
 ext=max(ext,S(12.f,24.f,delta)*S(14.f,34.f,r-bl));
 float outside=max(1-mid,top*max(1-S(306.f,386.f,x),S(618.f,671.f,x)));
 person=mix(person,ext,outside);
 float nearLamp=S(729.f,791.f,x)*(1-S(893.f,933.f,x))*S(50.f,118.f,y)*(1-S(211.f,312.f,y));
 person=mix(person,S(3.f,77.f,delta),nearLamp*.95);
 person*=1-(1-S(0.f,15.f,r-bl))*S(89.f,103.f,low)*(1-S(387.f,415.f,x))*(1-S(245.f,300.f,y));

 float laptop=S(467.f,482.f,y)*S(222.f,250.f,x)*(1-S(680.f,701.f,x))*(1-S(11.f,26.f,max(fabs(r-g),fabs(r-bl))))*S(34.f,54.f,low);
 person*=1-laptop;
 float3 prev=(float3)(h[i].xyz);
 float3 now=(float3)(mix(mix(wide,low,.36+.64*S(2.f,12.f,fabs(low-wide))),mix(Y,low,.28*(1-S(3.f,13.f,fabs(Y-low)))),person),uv);
 float dt=length((now-prev)*(float3)(1,2,2));
 float wt=mix(.91,.24,person)*(1-S(2.4f,8.f,dt));
 if(frame==0)wt=0;
 float3 res=mix(now,prev,wt);
 h[i]=(float4)((float3)(res),(float)(person));t[i]=(float4)((float3)(rgb(res)),(float)(person));
}
float3 grade(__global const float4 *t,__global const float2 *q,int2 p){
 int i=idx(p);float4 v=(float4)(t[i]);float3 c=v.xyz;
 float x=position960(p).x,y=position960(p).y;
 float4 avg=0;for(int k=-2;k<=2;k++)for(int l=-2;l<=2;l++)avg+=(float4)(t[idx(p+(int2)(k,l)*2)])*((3-abs(k))*(3-abs(l))/81.f);
 float m=mix(v.w,avg.w,.64);
 float r=c.x,g=c.y,b=c.z;
 float L=dot(c,(float3)(.2126,.7152,.0722));
 float skin=S(63.f,130.f,L)*S(13.f,41.f,r-b)*(1-S(51.f,81.f,r-g));
 float red=S(10.f,32.f,r-g)*(1-S(57.f,101.f,L));
 float3 subj=c+mix((float3)(-6,-6,-5),(float3)(22,18,18),S(49.f,155.f,L))*(1-S(178.f,239.f,r));
 subj+=red*(float3)(-2,4,3);
 float lip=S(18.f,42.f,(r-g)-(g-b));
 float dif=clamp((g-b)-.72*(r-g),-17.f,17.f)*skin*(1-lip);
 subj+=dif*(float3)(.10,-.073,.27);
 float hair=S(16.f,42.f,r-g)*(1-S(80.f,141.f,L))*S(4.f,22.f,g-b);
 subj+=hair*(float3)(5,3,6);
 subj+=(float3)(4,1,-5)*S(1.f,16.f,b-g)*S(6.f,22.f,r-g)*(1-S(255.f,345.f,y));
 float fringe=S(534.f,588.f,x)*(1-S(643.f,701.f,x))*(1-S(258.f,318.f,y))*(1-S(28.f,72.f,r-b));
 subj-=fringe*(float3)(24,25,21);
 float detail=dot(c-avg.xyz,(float3)(.2126,.7152,.0722));
 subj+=clamp(detail,-12.f,12.f)*(.53-.27*skin)*S(1.2f,6.f,fabs(detail));
 float left=S(16.f,58.f,b-g)*(1-S(160.f,398.f,x));
 float3 cool=c*(float3)(.571,.66,.803)+(float3)(-3,1,0)*S(12.f,70.f,L);
 cool+=left*(float3)(-6,-3,7);
 float lamp=S(596.f,794.f,x)*S(-6.f,44.f,guide(q,p).y);
 float3 gold=c*mix((float3)(.78,.78,.78),(float3)(.916,.905,.90),S(81.f,150.f,L));
 gold-=(float3)(14,12,11)*S(150.f,190.f,L)*(1-S(196.f,232.f,L));
 float3 back=mix(cool,gold,lamp);
 float flower=(1-S(272.f,304.f,x))*S(14.f,31.f,r-g)*(1-S(300.f,362.f,y));
 back=mix(back,c*(float3)(1.05,.94,.96),flower);
 float lap=S(469.f,485.f,y)*S(210.f,250.f,x)*(1-S(675.f,704.f,x));
 back=mix(back,c*(float3)(.56,.60,.704),lap);
 float nearLamp=S(729.f,791.f,x)*(1-S(893.f,933.f,x))*S(50.f,118.f,y)*(1-S(211.f,312.f,y));
 subj=mix(subj,c+(float3)(6,5,5),nearLamp*.85);
 float3 result=mix(back,subj,m);
 float Y=dot(result,(float3)(.2126,.7152,.0722));
 return (float3)(64+Y*3.435294,512+(result.z-Y)*1.8936,512+(result.x-Y)*2.2314);
}
kernel void finish(__global const float4 *t,__global ushort *o,__global const float2 *q){
 uint2 u=(uint2)(get_global_id(0),get_global_id(1));
 int2 p=convert_int2(u)*2;float2 uv=0;
 for(int j=0;j<2;j++)for(int k=0;k<2;k++){
 int2 z=p+(int2)(k,j);float3 f=grade(t,q,z);uv+=.25*f.yz;
 float n=frac1(52.982*frac1(dot(convert_float2(z),(float2)(.06711056,.00583715))))-.5;
 o[idx(z)]=(ushort)(clamp(round(f.x+n*1.42),64.f,940.f))<<6;
 }
 int i=N+p.x+W*u.y;o[i]=(ushort)(clamp(round(uv.x),64.f,960.f))<<6;o[i+1]=(ushort)(clamp(round(uv.y),64.f,960.f))<<6;
}
