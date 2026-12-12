/* Particle simulation, per-particle morph lag, HDR accumulation and bloom adapted
 * from reference/loop-studio-fx-murmuration.js. No CPU particle updates. */
(function (root) {
  'use strict'
  const G = root.LoopVisualsFx.gl
  const SHAPES = `
#define TAU 6.28318530718
float h1(float n){return fract(sin(n*127.1)*43758.5453);}
vec3 hdir(float n){float u=h1(n)*2.-1.,a=h1(n+3.1)*TAU,s=sqrt(max(0.,1.-u*u));return vec3(cos(a)*s,u,sin(a)*s);}
mat2 rot(float a){return mat2(cos(a),-sin(a),sin(a),cos(a));}
vec3 shape(int k,float u,float v,float n){
  float a=u*TAU;
  if(k==0){float ph=acos(2.*v-1.);float r=1.15+.10*sin(5.*a)*sin(4.*ph);return vec3(sin(ph)*cos(a),cos(ph),sin(ph)*sin(a))*r;}
  if(k==1){float b=v*TAU;return vec3((1.+.36*cos(b))*cos(a),.36*sin(b),(1.+.36*cos(b))*sin(a));}
  if(k==2){vec3 c=vec3((2.+cos(3.*a))*cos(2.*a),sin(3.*a)*1.1,(2.+cos(3.*a))*sin(2.*a))*.48;return c+hdir(n)*(.14*sqrt(v));}
  if(k==3){return hdir(n)*(.5+1.2*h1(n+7.));}
  if(k==4){float r=pow(u,.6)*1.85+.05;float arm=floor(v*3.);float b=log(r+.2)*3.2+arm*TAU/3.+(h1(n)-.5)*(.55-.15*r);if(v>.94)return hdir(n)*.25*h1(n+2.);return vec3(cos(b)*r,(h1(n+7.)-.5)*.16*(2.-r),sin(b)*r);}
  if(k==5){float i=floor(u*32.),j=floor(v*32.),z=floor(h1(n)*32.);return (vec3(i,j,z)/31.-.5)*2.2;}
  if(k==6){vec2 p=(vec2(u,v)-.5)*3.;return vec3(p.x,.22*sin(p.x*3.+p.y*2.),p.y);}
  if(k==7){float y=(u-.5)*3.4,b=y*2.6+step(.5,v)*3.14159;vec3 p=vec3(cos(b)*.62,y,sin(b)*.62);if(v>.86){float yy=((floor(u*34.)+.5)/34.-.5)*3.4,aa=yy*2.6,w=(v-.86)/.14*2.-1.;p=vec3(cos(aa)*.62*w,yy,sin(aa)*.62*w);}return p+hdir(n)*.035;}
  // 2026-11-04 Water droplet: a shell of points (86%) round a sparser inner volume; the surface
  // physics (core/droplet.js) is applied in the draw shader, so it follows every hit exactly.
  if(k==10){vec3 d=hdir(n*1.73+5.);return h1(n+9.)<.86?d*1.3:d*1.24*pow(h1(n+10.),.45);}
  if(k==8){float w=(v-.5)*.9,R=1.25+w*.5*cos(a*.5);return vec3(R*cos(a),w*.5*sin(a*.5)*1.6,R*sin(a))+hdir(n)*.02;}
  float r=sqrt(-2.*log(max(.0001,h1(n+4.)))),r2=sqrt(-2.*log(max(.0001,h1(n+6.)))),b=h1(n+5.)*TAU;
  return vec3(r*cos(b),r*sin(b),r2*cos(h1(n+8.)*TAU))*.55;
}
// Divergence-free trigonometric curl wind from the reference.
vec3 wind(vec3 p,float t){
 vec3 a=vec3(sin(p.y*1.7+t)+sin(p.z*2.3-t*.7),sin(p.z*1.9+t*.8)+sin(p.x*2.1+t*.5),sin(p.x*1.5-t*.6)+sin(p.y*2.7+t*.9));
 vec3 q=p*2.7+3.;
 return a+.5*vec3(sin(q.y*1.3-t*1.3)+sin(q.z*1.1+t),sin(q.z*1.4+t*1.1)+sin(q.x*1.2-t*.9),sin(q.x*1.6+t*.7)+sin(q.y*1.5-t*1.2));
}`
  // 2026-11-28 (v0.17.0, task-1306) Ferrofluid mode (core/ferro.js): the particle's place on the fluid.
  // uFB[i] = bead (x, y, z, radius); uFL[i] = up to 3 linked beads as index + neck × .99, and the count;
  // uFC = cumulative volume share (which bead a particle belongs to); uFM = (on, magnet x, y, spike amount);
  // uFS = (spike align, spike noise, time, 0). Each particle sits on its bead's surface (a few inside), on a
  // neck toward a linked bead (thinning as it stretches), or, while the magnet pulses, on a Rosensweig spike
  // facing the magnet. fn = the surface normal there (the backlit look's glints).
  const FERRO = `uniform vec4 uFB[24],uFL[24],uFC[6],uFM,uFS;
// An integer hash (the sin hash h1 clumps at large particle indices: many points would share one place).
float fh(uint x){x^=x>>16;x*=0x7feb352du;x^=x>>15;x*=0x846ca68bu;x^=x>>16;return float(x)*(1./4294967296.);}
float fr(uint id,uint s){return fh(id*0x9E3779B9u+s*0x85EBCA6Bu+0x632BE5ABu);}
vec3 fdir(uint id,uint s){float u=fr(id,s)*2.-1.,a=fr(id,s+1u)*TAU,q=sqrt(max(0.,1.-u*u));return vec3(cos(a)*q,u,sin(a)*q);}
vec3 fperp(vec3 d){vec3 a=abs(d.y)<.9?vec3(0.,1.,0.):vec3(1.,0.,0.);return normalize(cross(d,a));}
vec3 ffib(float j,float K){float y=1.-2.*(j+.5)/K,r=sqrt(max(0.,1.-y*y)),a=j*2.39996;return vec3(cos(a)*r,y,sin(a)*r);}
vec3 ferroTgt(uint id,out vec3 fn){
 float q=fr(id,1u);int bi=0;
 for(int i=0;i<24;i++){if(q<=uFC[i/4][i%4]){bi=i;break;}}
 vec4 B=uFB[bi];vec3 c=B.xyz;float r=max(B.w,.01);vec4 L=uFL[bi];
 if(L.w>.5&&fr(id,3u)<.36){
  float k=floor(fr(id,5u)*L.w);float e=k<.5?L.x:(k<1.5?L.y:L.z);
  if(e>=0.){float j=floor(e+.0005),nk=clamp(fract(e)/.99,.1,1.);vec4 J=uFB[int(j)];
   float t=fr(id,7u)*.5;vec3 ax=J.xyz-c;float al=length(ax)+1e-4;ax/=al;vec3 p1=fperp(ax),p2=cross(ax,p1);float a=fr(id,9u)*TAU;
   float rad=mix(r*.9,min(r,J.w)*nk*.75,smoothstep(.05,.5,t));fn=p1*cos(a)+p2*sin(a);
   return c+ax*al*t+fn*rad*sqrt(fr(id,11u));}
 }
 vec3 d=fdir(id,13u);fn=d;
 bool shell=fr(id,15u)<.4;
 if(uFM.w>.002&&shell&&fr(id,17u)<.7){
  vec3 f=normalize(vec3(uFM.yz-c.xy,0.)+vec3(0.,0.,.0001));
  float j=floor(fr(id,19u)*56.);vec3 ax=ffib(j,56.);
  float face=.25+.75*max(0.,dot(ax,f));
  float ln=uFM.w*r*1.8*face*mix(1.,.3+1.4*h1(j*1.7+float(bi)*13.1),uFS.y);
  vec3 dir=normalize(mix(ax,f,uFS.x*.8));
  float t=pow(fr(id,21u),.75);vec3 p1=fperp(dir),p2=cross(dir,p1);float a=fr(id,23u)*TAU;
  fn=normalize(ax+dir*.6);
  return c+ax*r*.95+dir*t*ln+(p1*cos(a)+p2*sin(a))*r*.28*(1.-t)*sqrt(fr(id,25u));
 }
 float wob=1.+.03*sin(dot(d,vec3(3.1,2.3,1.7))*2.+uFS.z*2.3+float(bi));
 return c+d*r*(shell?wob:pow(fr(id,27u),.5));
}`
  // 2026-11-28 (v0.18.1, task-1311) Every shader here declares `precision highp int`: GLSL ES 3.00 makes int and
  // uint MEDIUMP by default in fragment shaders, and a phone GPU (Adreno) really computes mediump ints in 16 bits.
  // The update pass is a fragment shader and ferroTgt's hash (fh / fr) is 32-bit integer maths scaled by 2^-32, so
  // on the phone every particle got ~0 for every "random" number and all of them sat on one point (the player’s
  // invisible Ferrofluid, 0.18.0). A desktop GPU runs mediump as 32-bit, so the PC never showed it
  // (tools/ferro-view-probe.mjs --mediump-int16 models the phone; test/precision.test.mjs keeps the rule).
  const UPDATE = `#version 300 es
precision highp float;precision highp int;
uniform sampler2D uPos,uVel;
uniform ivec2 uDim;
uniform float uTime,uDt,uMorph,uPull,uShockAge,uBend,uWarp,uSnap;
uniform float uFx[26],uFxSize[26],uFxPhase[26],uMotion[7],uMotionOn[7];
uniform int uFrom,uTo,uBendTo;
// 2026-11-09 Bank 8 · Groove: beat-timed kicks to the physics (radial, up, 0, random); all 0 at rest.
uniform vec4 uGAcc;
// 2026-11-28 (v0.16.0) Effect spot + Follow hands (core/spot.js). uSpot = (on, x, y, radius) in normalised
// device coordinates / screen-height units, uSpotB = (softness, aspect, 0, 0); uSMVP = this frame's camera.
// uHand[k] = (world position, signed force: + pull, − push, 0 = no hand), uHandS[k] = (screen x, y, reach,
// stir), uHandV[k] = (world velocity, 0); uFollowOn = Follow hands is on.
uniform mat4 uSMVP;uniform vec4 uSpot,uSpotB,uHand[2],uHandS[2],uHandV[2];uniform float uFollowOn;
float spotW(vec3 q){vec4 c=uSMVP*vec4(q,1.);if(c.w<=.001)return 0.;vec2 d=(c.xy/c.w-uSpot.yz)*vec2(uSpotB.y,1.);float r=max(uSpot.w,1e-4),inn=r*(1.-clamp(uSpotB.x,0.,1.));return 1.-smoothstep(inn,r+1e-4,length(d)*.5);}
layout(location=0) out vec4 oPos;
layout(location=1) out vec4 oVel;
${SHAPES}
uniform float uFOn;
${FERRO}
// 2026-11-02 Bank 2 · Spikes. uSpk[i] = (envelope value, size = spike length ×, phase, 0).
// Two kinds: a radial field that pushes the surface out along its normal (radial, starburst,
// wave, rings, glitch, side, breath), and spikes built from recruited particles laid along a
// few random axes (urchin, thorns, shards, pulse, helix, anemone, needles, branches, crown).
uniform vec4 uSpk[16];
vec3 sperp(vec3 d){vec3 a=abs(d.y)<.9?vec3(0.,1.,0.):vec3(1.,0.,0.);return normalize(cross(d,a));}
float spickIdx(float n,float seed,float K){return floor(h1(n+seed)*K);}
vec3 sfib(float j,float K){float y=1.-2.*(j+.5)/K,r=sqrt(max(0.,1.-y*y)),a=j*2.39996;return vec3(cos(a)*r,y,sin(a)*r);}
// Cone-shaped spikes on a lon/lat cell grid: 1 at each cell centre falling to 0 at the edge.
float scone(vec2 uv,vec2 cells,float sharp){vec2 q=fract(uv*cells)-.5;return pow(max(0.,1.-length(q)*2.2),sharp);}
// A point on spike j (axis ax): base just outside the shape, t = 0 base .. 1 tip, tapering to w=0.
vec3 sline(vec3 ax,float n,float seed,float L,float w,float t){
 vec3 p1=sperp(ax),p2=cross(ax,p1);float a=h1(n+seed+1.7)*TAU,rr=sqrt(h1(n+seed+2.9));
 return ax*(1.05+t*L)+(p1*cos(a)+p2*sin(a))*rr*w*(1.-t);
}
vec3 spikes(vec3 tgt,float n){
 float r=length(tgt)+.001;vec3 d=tgt/r;
 float lon=atan(d.z,d.x),lat=acos(clamp(d.y,-1.,1.));
 vec4 s;float g,m,t,j,L;vec3 ax,P,p1,p2;vec2 uv=vec2(lon/TAU+.5,lat/3.14159265);
 s=uSpk[0];if(s.x>.001){g=min(s.x,1.5);m=step(h1(n+1.37),.55);j=spickIdx(n,1.,90.);ax=sfib(j,90.);t=h1(n+3.);P=sline(ax,n,1.,.95*s.y*g,.07,t);tgt=mix(tgt,P,m*min(1.,g*3.));}
 s=uSpk[1];if(s.x>.001){g=min(s.x,1.5);m=step(h1(n+11.37),.45);j=spickIdx(n,11.,64.);ax=hdir(j*7.31+11.);t=pow(h1(n+13.),.8);P=sline(ax,n,11.,1.3*s.y*g,.025,t);tgt=mix(tgt,P,m*min(1.,g*3.));}
 s=uSpk[2];if(s.x>.001){g=min(s.x,1.5);m=step(h1(n+21.37),.4);j=spickIdx(n,21.,5.);ax=hdir(j*7.31+21.);t=h1(n+23.);P=sline(ax,n,21.,2.4*s.y*g,.34,t);tgt=mix(tgt,P,m*min(1.,g*3.));}
 s=uSpk[3];if(s.x>.001){g=min(s.x,1.5);m=step(h1(n+31.37),.38);j=spickIdx(n,31.,9.);ax=hdir(j*7.31+31.);p1=sperp(ax);p2=cross(ax,p1);t=h1(n+33.);L=1.7*s.y*g;
  float b=(h1(n+34.)-.5)*2.;P=ax*(1.05+t*L)+(p1*cos(j*1.3)+p2*sin(j*1.3))*b*.32*(1.-t)+(p2*cos(j*1.3)-p1*sin(j*1.3))*(h1(n+35.)-.5)*.025;tgt=mix(tgt,P,m*min(1.,g*3.));}
 s=uSpk[4];if(s.x>.001){g=min(s.x,1.5);m=step(h1(n+41.37),.4);j=spickIdx(n,41.,36.);ax=hdir(j*7.31+41.);t=sqrt(h1(n+43.));P=sline(ax,n,41.,3.4*s.y*g,.012,t);tgt=mix(tgt,P,m*min(1.,g*3.));}
 s=uSpk[5];if(s.x>.001){g=min(s.x,1.5);m=step(h1(n+51.37),.5);j=spickIdx(n,51.,20.);ax=hdir(j*7.31+51.);t=h1(n+53.);P=sline(ax,n,51.,1.8*s.y*g*(.62+.38*sin(s.z*TAU*2.)),.06,t);tgt=mix(tgt,P,m*min(1.,g*3.));}
 s=uSpk[6];if(s.x>.001){g=min(s.x,1.5);m=step(h1(n+61.37),.42);j=spickIdx(n,61.,7.);ax=hdir(j*7.31+61.);p1=sperp(ax);p2=cross(ax,p1);t=h1(n+63.);L=1.9*s.y*g;
  float a=t*14.+s.z*8.+j;P=ax*(1.05+t*L)+(p1*cos(a)+p2*sin(a))*.2*(1.-t*.6)+hdir(n+64.)*.012;tgt=mix(tgt,P,m*min(1.,g*3.));}
 s=uSpk[7];if(s.x>.001){g=min(s.x,1.5);m=step(h1(n+71.37),.5);j=spickIdx(n,71.,60.);ax=sfib(j,60.);float band=.08+.92*pow(max(0.,cos(atan(ax.z,ax.x)-s.z*3.)),3.);t=h1(n+73.);P=sline(ax,n,71.,2.*s.y*g*band,.05,t);tgt=mix(tgt,P,m*min(1.,g*3.));}
 s=uSpk[8];if(s.x>.001){g=min(s.x,1.5);m=step(h1(n+81.37),.45);j=spickIdx(n,81.,30.);ax=hdir(j*7.31+81.);p1=sperp(ax);p2=cross(ax,p1);t=h1(n+83.);L=2.*s.y*g;
  P=sline(ax,n,81.,L,.03,t)+(p1*sin(s.z*3.+j*1.7+t*3.)+p2*cos(s.z*2.3+j))*t*t*L*.45;tgt=mix(tgt,P,m*min(1.,g*3.));}
 s=uSpk[9];if(s.x>.001){g=min(s.x,1.5);m=step(h1(n+91.37),.5);j=spickIdx(n,91.,72.);float rr=floor(j/24.),a=mod(j,24.)/24.*TAU+s.z*.3*(rr-1.),y=(rr-1.)*.6;ax=vec3(cos(a)*sqrt(1.-y*y),y,sin(a)*sqrt(1.-y*y));t=h1(n+93.);P=sline(ax,n,91.,1.5*s.y*g,.045,t);tgt=mix(tgt,P,m*min(1.,g*3.));}
 s=uSpk[10];if(s.x>.001){g=min(s.x,1.5);m=step(h1(n+101.37),.3);j=spickIdx(n,101.,48.);ax=hdir(j*7.31+101.);float f=fract(h1(n+103.)+s.z*1.5);P=sline(ax,n,101.,0.,.0,0.)+ax*(1.-f)*3.2*s.y;tgt=mix(tgt,P,m*min(1.,g*3.));}
 s=uSpk[11];if(s.x>.001){float st=floor(s.z*16.),cell=floor(lon*8./max(s.y,.3))+floor(lat*6.)*17.;tgt+=d*step(.65,h1(cell+st*3.1))*(.4+h1(cell*1.3+st))*(.35+.65*scone(uv,vec2(16.,12.),1.))*2.2*s.y*min(s.x,1.5);}
 s=uSpk[12];if(s.x>.001){g=min(s.x,1.5);m=step(h1(n+121.37),.5);j=spickIdx(n,121.,6.);ax=hdir(j*7.31+121.);p1=sperp(ax);p2=cross(ax,p1);t=h1(n+122.);L=2.*s.y*g;
  if(h1(n+123.)<.42)P=sline(ax,n,121.,L,.06,t);else{float k=floor(h1(n+124.)*3.),t0=.3+.22*k,a=k*2.1+j;vec3 db=normalize(ax+(p1*cos(a)+p2*sin(a))*.95);P=ax*(1.05+t0*L)+db*t*L*.5*(1.-t0*.5)+hdir(n+125.)*.015*(1.-t);}
  tgt=mix(tgt,P,m*min(1.,g*3.));}
 s=uSpk[13];if(s.x>.001){g=min(s.x,1.5);vec3 sd=normalize(vec3(cos(s.z*.4),.25,sin(s.z*.4)));m=step(h1(n+131.37),.45);j=spickIdx(n,131.,40.);ax=normalize(sd*1.6+hdir(j*7.31+131.));t=h1(n+133.);P=sline(ax,n,131.,2.4*s.y*g*(.4+.6*max(0.,dot(ax,sd))),.05,t);tgt=mix(tgt,P,m*min(1.,g*3.));}
 s=uSpk[14];if(s.x>.001){tgt+=d*pow(h1(n+141.),3.)*1.5*s.y*min(s.x,1.5)*(.6+.4*sin(s.z*TAU));}
 s=uSpk[15];if(s.x>.001){g=min(s.x,1.5);m=step(h1(n+151.37),.35);j=spickIdx(n,151.,14.);float a=j/14.*TAU+s.z*.3;ax=normalize(vec3(cos(a)*.75,.65,sin(a)*.75));t=h1(n+153.);P=sline(ax,n,151.,1.8*s.y*g,.07,t);tgt=mix(tgt,P,m*min(1.,g*3.));}
 return tgt;
}
// 2026-11-02 Bank 3 · Flow and Bank 4 · Swarm (J-1102-21). uFlw[i] / uSwm[i] = (envelope value,
// size ×, phase at the pad's speed, 0). Most of them reshape the target each particle springs to,
// so the per-particle lag of the spring makes them pour and stream; a few act on the physics
// (current, murmuration, gravity, predator) in flowAcc()/swarmAcc() below.
uniform vec4 uFlw[16],uSwm[16];
vec3 flow(vec3 tgt,float n){
 float r=length(tgt)+.001;vec3 d=tgt/r;float lon=atan(d.z,d.x),lat=acos(clamp(d.y,-1.,1.));
 vec4 s;float g,m,t,j,w;vec3 P;
 s=uFlw[0];if(s.x>.001){g=min(s.x,1.5);float k=min(1.2,g*(.55+.65*h1(n+201.))),fl=-1.35*s.y,ht=max(0.,tgt.y-fl);
  tgt.y=fl+ht*(1.-.82*k)+.04*k*sin(tgt.x*6.+s.z*2.);tgt.xz*=1.+k*1.1*exp(-ht*(1.-.82*k)*1.6);}
 s=uFlw[1];if(s.x>.001){g=min(s.x,1.5);m=step(h1(n+211.37),.35);j=floor(h1(n+211.)*22.);vec3 c=hdir(j*7.31+211.);c.y=0.;c=normalize(c+.0001)*(.35+.55*h1(j+212.));
  t=fract(floor(h1(n+213.)*6.)/6.+s.z*.45+h1(j+214.));P=vec3(c.x,-.75-t*2.4*s.y,c.z)+hdir(n+215.)*(.025+.04*t);tgt=mix(tgt,P,m*min(1.,g*2.5));}
 s=uFlw[2];if(s.x>.001){g=min(s.x,1.5);m=step(h1(n+221.37),.45);t=fract(h1(n+223.)+s.z*.22);
  P=vec3(.35+t*2.7*s.y,1.35+t*.9-t*t*3.9*s.y,0.)+hdir(n+224.)*(.035+.08*t);P.xz=rot(s.z*.45)*P.xz;tgt=mix(tgt,P,m*min(1.,g*2.5));}
 s=uFlw[3];if(s.x>.001){g=min(s.x,1.);m=step(h1(n+231.37),.5);float age=1.-g,th=h1(n+232.)*TAU,R=(.45+age*2.3)*s.y,fl=-1.35;t=h1(n+233.);
  float crown=sin(3.14159*clamp(age*1.3+.15,0.,1.))*(.25+.75*pow(abs(cos(th*9.)),6.));
  P=vec3(cos(th)*R,fl+crown*t*1.1,sin(th)*R)+hdir(n+234.)*.035;tgt=mix(tgt,P,m*min(1.,g*4.));}
 s=uFlw[4];if(s.x>.001){g=min(s.x,1.5);tgt+=d*sin(lat*9./s.y-s.z*9.)*exp(-lat*.5)*.24*g;}
 s=uFlw[5];if(s.x>.001){g=min(s.x,1.3);float pet=.5+.5*cos(lon*5.),op=g*1.5*smoothstep(-.9,1.,d.y)*(.35+.65*pet)*s.y;
  vec2 e=vec2(cos(lon),sin(lon));float hh=dot(tgt.xz,e);vec2 hy=rot(-op)*vec2(hh,tgt.y);tgt.xz+=e*(hy.x-hh);tgt.y=hy.y;}
 s=uFlw[6];if(s.x>.001){g=min(s.x,1.5);tgt.y+=sign(tgt.y)*g*.75*s.y*tgt.y*tgt.y-g*.25;tgt.xz*=1.-g*.6*exp(-tgt.y*tgt.y*1.4);
  m=step(h1(n+261.37),.25);tgt.xz=mix(tgt.xz,tgt.xz*.12,m*min(1.,g*1.5)*smoothstep(.2,.9,abs(tgt.y)));}
 s=uFlw[7];if(s.x>.001){g=min(s.x,1.5);float ph=tgt.x*1.3/s.y-s.z*2.6;tgt.y+=sin(ph)*.55*g*(.65+.35*cos(tgt.z*.9));tgt.x+=cos(ph)*.22*g;}
 s=uFlw[8];if(s.x>.001){g=min(s.x,1.5);w=.35+h1(n+281.);tgt+=wind(tgt*1.1/s.y,s.z*.6)*.2*g*s.y*w+d*g*.35*w*s.y;}
 s=uFlw[9];if(s.x>.001){g=min(s.x,1.5);m=step(h1(n+291.37),.55);j=floor(h1(n+291.)*6.);t=fract(h1(n+293.)+s.z*.12)*TAU;
  P=vec3(sin(t+j*1.05)*(1.25+.3*sin(t*3.+j)),sin(t*2.+j*1.7)*.75,cos(t+j*1.05)*(1.25+.3*cos(t*2.+j*2.)))*s.y;P.yz=rot(j*.5)*P.yz;
  tgt=mix(tgt,P+hdir(n+294.)*.04,m*min(1.,g*2.));}
 s=uFlw[10];if(s.x>.001){g=min(s.x,1.5);tgt*=1.+.32*g*s.y*(.7+.3*sin(r*4.-s.z*3.));}
 s=uFlw[11];if(s.x>.001){g=min(s.x,1.2);float k=floor(h1(n+311.)*3.);vec3 c=vec3((k-1.)*.95,sin(s.z*.9+k*2.1)*1.05,cos(k*2.+s.z*.4)*.4)*s.y*g;
  vec3 b=tgt*.5;b+=normalize(b+.0001)*.08*sin(lon*3.+s.z*2.+k)*g;tgt=mix(tgt,b+c,min(1.,g*1.4));}
 s=uFlw[12];if(s.x>.001){g=min(s.x,1.5);tgt+=d*g*s.y*(.15*sin(s.z*16.)*cos(3.*lon)*sin(2.*lat)+.09*sin(s.z*23.+1.)*cos(5.*lon+1.)*cos(3.*lat));}
 s=uFlw[14];if(s.x>.001){g=min(s.x,1.5);m=step(h1(n+341.37),.3);j=floor(h1(n+341.)*16.);vec3 c=hdir(j*5.13+341.);c.y=0.;c*=1.2*s.y;
  t=fract(floor(h1(n+343.)*7.)/7.+s.z*.32+h1(j+344.));float y=-1.4+t*3.8;P=vec3(c.x+sin(y*4.+j)*.12,y,c.z+cos(y*3.+j)*.1)+hdir(n+345.)*(.05+.05*t);
  tgt=mix(tgt,P,m*min(1.,g*2.5));}
 s=uFlw[15];if(s.x>.001){g=min(s.x,1.5);float rx=length(tgt.xz)/s.y;tgt.xz=rot(g*(1.6/(.3+rx*rx))+s.z*2.*g)*tgt.xz;tgt.y-=g*1.3*s.y/(.5+rx*rx*2.);tgt.xz*=1.-.25*g*exp(-rx);}
 return tgt;
}
vec3 flowAcc(vec3 acc,vec3 p){
 vec4 s=uFlw[13];if(s.x>.001){float cx=mod(s.z*1.6,7.)-3.5;acc+=vec3(.15,.25,1.)*exp(-pow((p.x-cx)/(.55*s.y),2.))*min(s.x,1.5)*42.;}
 return acc;
}
vec3 swarm(vec3 tgt,float n){
 vec4 s;float g,m,t,j;vec3 P,c;
 s=uSwm[1];if(s.x>.001){g=min(s.x,1.5);j=floor(h1(n+411.)*48.);c=hdir(j*3.1+411.)*(1.05+min(g,1.)*1.9*s.y)+vec3(sin(s.z*2.+j),sin(s.z*3.+j*1.3)*.6,cos(s.z*2.+j))*.2*g;
  P=c+hdir(n+412.)*.075*sqrt(h1(n+413.));P.y+=sin(s.z*26.+j)*.06*abs(P.x-c.x)*12.;tgt=mix(tgt,P,min(1.,g*2.5));}
 s=uSwm[2];if(s.x>.001){g=min(s.x,1.2);c=vec3(sin(s.z*1.3)*1.4,sin(s.z*.9)*.7,cos(s.z*1.1)*1.4)*s.y;tgt=mix(tgt,c+(tgt-c)*.16,g*(.45+.55*h1(n+421.)));}
 s=uSwm[3];if(s.x>.001){g=min(s.x,1.5);for(int k=0;k<3;k++){c=hdir(float(k)*9.7+431.)*1.1;c.xz=rot(s.z*.4)*c.xz;vec3 dv=tgt-c;float dd=length(dv)+.001;tgt+=dv/dd*g*.95*s.y*exp(-dd*dd*2./(s.y*s.y));}}
 s=uSwm[5];if(s.x>.001){g=min(s.x,1.2);float k=floor(h1(n+451.)*3.),a=h1(n+453.)*TAU+s.z*(1.1+k*.45)*(k==1.?-1.:1.),R=(1.05+k*.38)*s.y;
  P=vec3(cos(a)*R,0.,sin(a)*R)+hdir(n+454.)*.03;P.yz=rot((k-1.)*.75)*P.yz;P.xy=rot(k*.5)*P.xy;tgt=mix(tgt,P,min(1.,g*2.));}
 s=uSwm[6];if(s.x>.001){g=min(s.x,1.2);float y=fract(h1(n+463.)+s.z*.25)*3.4-1.7,a=h1(n+464.)*TAU+s.z*4.+y*2.5,R=(.12+.6*(y+1.7)/3.4)*s.y*(.8+.4*h1(n+465.));
  tgt=mix(tgt,vec3(cos(a)*R,y,sin(a)*R),min(1.,g*2.));}
 s=uSwm[7];if(s.x>.001){g=min(s.x,1.2);m=step(h1(n+471.37),.75);float ti=s.z*.7-(h1(n+472.)-.5)*.55;
  c=vec3(sin(ti)*1.6,sin(ti*2.)*.3,sin(ti*2.)*.8)*s.y;vec3 H=normalize(vec3(cos(ti)*1.6,cos(ti*2.)*.6,cos(ti*2.)*1.6)+.0001),S=sperp(H),U=cross(H,S);
  vec3 l=hdir(n+473.)*sqrt(h1(n+474.));tgt=mix(tgt,c+S*l.x*.28+U*l.y*.18+hdir(n+475.)*.02,m*min(1.,g*2.));}
 s=uSwm[8];if(s.x>.001){g=min(s.x,1.5);tgt=tgt*(1.+.35*g*s.y)+vec3(sin(s.z*.7+n*13.),sin(s.z*.5+n*7.),cos(s.z*.6+n*11.))*.28*g*s.y;}
 s=uSwm[9];if(s.x>.001){g=min(s.x,1.5);c=vec3(sin(s.z*1.7)*1.3,sin(s.z*1.1)*.6,cos(s.z*1.3)*1.3)*s.y;vec3 dv=tgt-c;float dd=length(dv)+.001;tgt+=dv/dd*g*.85*exp(-dd*dd*2.5/(s.y*s.y));}
 s=uSwm[10];if(s.x>.001){g=min(s.x,1.2);float rr=pow(h1(n+501.),.7)*1.9*s.y+.05,b=log(rr+.2)*3.+floor(h1(n+502.)*2.)*3.14159+s.z*.45+(h1(n+503.)-.5)*.32/(.4+rr);
  P=vec3(cos(b)*rr,(h1(n+504.)-.5)*.12*(2.-rr),sin(b)*rr);P.xy=rot(.35)*P.xy;tgt=mix(tgt,P,min(1.,g*2.));}
 s=uSwm[11];if(s.x>.001){g=min(s.x,1.2);tgt=mix(tgt,hdir(n+511.)*.5*s.y*pow(h1(n+512.),.33)+hdir(n+floor(s.z*25.)+513.)*.07,min(1.,g*2.));}
 s=uSwm[12];if(s.x>.001){g=min(s.x,1.2);m=step(h1(n+521.37),.65);float dist=(.6+h1(n+522.)*2.8)*s.y;
  P=tgt+normalize(vec3(1.,.35,.2))*dist*g+vec3(0.,sin(s.z*2.+n*7.)*.15+dist*.22*g,cos(s.z*1.5+n*5.)*.15)*g;tgt=mix(tgt,P,m);}
 s=uSwm[13];if(s.x>.001){g=min(s.x,1.2);float k=step(.5,h1(n+531.));c=vec3(cos(s.z*.8+k*3.14159),sin(s.z*1.1+k*2.)*.4,sin(s.z*.8+k*3.14159))*1.3*s.y*g;tgt=mix(tgt,tgt*.42+c,min(1.,g*2.));}
 s=uSwm[14];if(s.x>.001){g=min(s.x,1.2);j=floor(h1(n+541.)*6.);float b=floor(h1(n+542.)*9.)-4.,fx=fract(h1(j*3.1+543.)+s.z*.1);
  P=vec3(fx*6.4-3.2,(h1(j*1.7+544.)-.5)*1.8,(h1(j*2.3+545.)-.5)*1.6)*s.y+vec3(-abs(b)*.13,sin(s.z*20.+b)*.03*abs(b),b*.15)+hdir(n+546.)*.025;
  tgt=mix(tgt,P,min(1.,g*2.)*smoothstep(0.,.06,fx)*smoothstep(1.,.94,fx));}
 s=uSwm[15];if(s.x>.001){g=min(s.x,1.2);j=floor(h1(n+551.)*24.);c=hdir(j*5.7+551.)*(1.+h1(j+552.)*.8)*s.y;tgt=mix(tgt,c+hdir(n+floor(s.z*30.+j)+553.)*.13*h1(n+554.),min(1.,g*2.));}
 return tgt;
}
vec3 swarmAcc(vec3 acc,vec3 p,float n){
 vec4 s=uSwm[0];if(s.x>.001){acc=mix(acc,wind(p*.9/s.y,uTime*.35+s.z*.3)*2.4-p*max(length(p)-1.9*s.y,0.)*1.8,min(1.,s.x));}
 s=uSwm[4];if(s.x>.001){acc=mix(acc,vec3(-p.x*.4,-20.,-p.z*.4),min(1.,s.x*1.5));}
 s=uSwm[9];if(s.x>.001){vec3 c=vec3(sin(s.z*1.7)*1.3,sin(s.z*1.1)*.6,cos(s.z*1.3)*1.3)*s.y,dv=p-c;float dd=dot(dv,dv);acc+=(normalize(dv+.0001)*55.*exp(-dd*3./(s.y*s.y))+cross(dv,vec3(0.,1.,0.))*12.*exp(-dd*2.))*min(s.x,1.5);}
 return acc;
}
void main(){
 ivec2 ij=ivec2(gl_FragCoord.xy);vec4 P=texelFetch(uPos,ij,0),V=texelFetch(uVel,ij,0);
 float u=(float(ij.x)+.5)/float(uDim.x),v=(float(ij.y)+.5)/float(uDim.y),n=float(ij.y*uDim.x+ij.x)*.0137;
 float m=smoothstep(P.w*.55,P.w*.55+.45,uMorph);
 vec3 tgt,fN;
 if(uFOn>0.){tgt=ferroTgt(uint(ij.y*uDim.x+ij.x),fN);m=1.;}else{
 tgt=shape(uTo,u,v,n);
 if(uFrom!=uTo && uMorph<1.)tgt=mix(shape(uFrom,u,v,n),tgt,m);
 // v0.4 strip Morph: bend toward another shape with the same per-particle lag as a shape morph.
 if(uBend>0.)tgt=mix(tgt,shape(uBendTo,u,v,n),smoothstep(P.w*.55,P.w*.55+.45,uBend));
 tgt.xz=rot(uMotion[0])*tgt.xz;
 tgt.yz=rot(uMotion[5]*.63)*tgt.yz;tgt.xy=rot(uMotion[5]*.41)*tgt.xy;
 tgt*=1.+.12*sin(uMotion[1])*uMotionOn[1];}
 float r=length(tgt)+.001;
 // Spot: tgtB = where the particle rests with no effect (shape + motions); sw = its spot weight there.
 vec3 tgtB=tgt;float sw=1.;
 if(uSpot.x>0.){tgtB+=tgt/r*(.1*sin(r*6.-uMotion[3])*uMotionOn[3]);sw=spotW(tgtB);}
 tgt+=tgt/r*(.1*sin(r*6.-uMotion[3])*uMotionOn[3]+.28*sqrt(uFxSize[11])*sin(r*9./uFxSize[11]-uFxPhase[11]*12.)*uFx[11]);
 tgt*=max(.03,1.+uFx[0]*.8-uFx[1]*.87);
 tgt.xz=rot(tgt.y*uFx[4]*2.4)*tgt.xz;
 tgt.y*=max(.03,1.-uFx[12]*.95);tgt.y*=1.+uFx[13]*1.5;
 tgt.x+=sign(tgt.x)*uFx[23]*1.1;
 tgt+=sin(tgt.yzx*2./uFxSize[18]+uFxPhase[18]*3.)*uFx[18]*.38*sqrt(uFxSize[18]);
 tgt.x+=floor(sin(floor(tgt.y*8./uFxSize[10])*7.+floor(uFxPhase[10]*14.))*3.)*uFx[10]*.35;
 tgt=spikes(tgt,n);
 tgt=flow(tgt,n);tgt=swarm(tgt,n);
 if(uSpot.x>0.)tgt=mix(tgtB,tgt,sw);
 // v0.4 strip Warp: twist by height plus layered noise displacement of the targets.
 if(uWarp>0.){
  tgt.xz=rot(tgt.y*uWarp*2.6+sin(uTime*.7)*uWarp*.8)*tgt.xz;
  tgt+=(vec3(sin(tgt.y*3.1+uTime*1.3),sin(tgt.z*2.7-uTime*1.1),sin(tgt.x*3.3+uTime*.9))
   +.5*vec3(sin(tgt.z*7.+uTime*2.),sin(tgt.x*6.3-uTime*1.7),sin(tgt.y*7.7+uTime*2.3)))*uWarp*.42;
 }
 vec3 p=P.xyz,vel=V.xyz;
 float freeFlock=uFOn>0.?0.:mix(uFrom==3?1.:0.,uTo==3?1.:0.,m);
 // Ferrofluid: a stiff, well-damped spring (ω ≈ 14 rad/s, ζ ≈ .7) so the points follow the fluid's yank in
 // ~.2 s; the stock spring (ζ ≈ .41, period ≈ 1.8 s) is too slow for it (round-2 plan 1 worked this out).
 float pk=uFOn>0.?200.*uPull:12.*uPull;
 vec3 acc=mix((tgt-p)*pk,-p*max(length(p)-1.8,0.)*(.9+.9*uPull),freeFlock);
 acc+=wind(p*.9,uMotion[2]*.35+uTime*.35*freeFlock)*(.5*uMotionOn[2]+freeFlock*2.3);
 acc+=vec3(-p.z,0.,p.x)*(uFx[5]*13.+uFx[16]*8./(.2*uFxSize[16]+dot(p.xz,p.xz)/uFxSize[16]));
 acc+=hdir(n+19.)*(uFx[3]*20.+uFx[14]*55.);
 float pr=length(p)+.001;
 float wave=exp(-pow((pr-mod(uShockAge,1.)*5.*uFxSize[2])*5./uFxSize[2],2.));
 acc+=p/pr*wave*uFx[2]*100.;
 if(uGAcc.x!=0.||uGAcc.y!=0.||uGAcc.w!=0.)acc+=p/pr*uGAcc.x+vec3(0.,uGAcc.y,0.)+hdir(n+19.)*uGAcc.w;
 acc+=(vec3(h1(n+floor(uFxPhase[9]*40.)),h1(n-floor(uFxPhase[9]*39.)),h1(n+floor(uFxPhase[9]*43.)))-.5)*uFx[9]*65.;
 acc+=hdir(n+floor(uMotion[6]*30.))*uMotionOn[6]*2.;
 acc.y-=uFx[17]*(12.+8.*h1(n+1.));
 acc+=wind(p*1.4,uTime*1.2)*uWarp*5.;
 acc=swarmAcc(flowAcc(acc,p),p,n);
 // Spot: outside it only the shape's own pull and the constant motions act (the effects' forces fade out).
 if(uSpot.x>0.){vec3 a0=mix((tgt-p)*pk,-p*max(length(p)-1.8,0.)*(.9+.9*uPull),freeFlock)+wind(p*.9,uMotion[2]*.35+uTime*.35*freeFlock)*(.5*uMotionOn[2]+freeFlock*2.3)+hdir(n+floor(uMotion[6]*30.))*uMotionOn[6]*2.+wind(p*1.4,uTime*1.2)*uWarp*5.;acc=mix(a0,acc,sw);}
 // Follow hands: each tracked hand pulls (or pushes) the points near it on screen and drags them with its motion.
 if(uFollowOn>0.){vec4 cp=uSMVP*vec4(p,1.);if(cp.w>.001){vec2 sp=cp.xy/cp.w;for(int k=0;k<2;k++){vec4 H=uHand[k];if(H.w==0.)continue;vec4 S=uHandS[k];
  vec2 dd=(sp-S.xy)*vec2(uSpotB.y,1.);float q=length(dd)*.5/max(S.z,.01),f=exp(-q*q*2.5);if(f<.002)continue;vec3 to=H.xyz-p;
  acc+=(H.w>0.?to*22.*H.w:-normalize(to+vec3(.0001))*38.*H.w/(.35+length(to)))*f+uHandV[k].xyz*S.w*7.*f;}}}
 vel=vel*(uFOn>0.?exp(-20.*uDt):pow(.06,uDt))+acc*uDt;
 // 2026-11-03 gate mode: for a few frames after a gate edge, jump toward where the forces put
 // the particle at rest (target + the effects' push / spring), so it pops out and back in.
 if(uSnap>0.){float s=uSnap*(1.-freeFlock);vec3 eq=p+acc/max(pk,2.);p=mix(p,eq,s);vel*=1.-s;}
 // Freeze holds the current simulation position, including curl and gravity.
 vel*=1.-clamp(uFx[15]*2.2,0.,1.)*sw;
 p+=vel*uDt;
 // Gravity drop: bounce off a floor while it is alive.
 if(uSwm[4].x>.01&&sw>.5){float fl=-1.45*uSwm[4].y;if(p.y<fl){p.y=fl;if(vel.y<0.)vel.y=-vel.y*.62;vel.xz*=.92;}}
 oPos=vec4(p,P.w);oVel=vec4(vel,uSpot.x>0.?sw:length(tgt-p));
}`
  const DRAW = `#version 300 es
precision highp float;precision highp int;
uniform sampler2D uPos,uVel;
uniform ivec2 uDim;
uniform mat4 uMVP;
uniform float uPix,uHue,uSat,uBright,uFlash,uInvert,uWhite,uTintAmt;
uniform vec3 uTint;
uniform int uPalette;
uniform vec2 uFly;
// 2026-11-04 Bank 7 · Droplet: the drop's surface (core/droplet.js uniforms()). uDropA = the 25
// shape-mode coefficients, uRipA/uRipB = travelling ripples, uDSat = satellite droplets,
// uDropC = (centre, spin angle), uDropX = (boil, freeze, glow, time); uDropLook = how much of the
// Water droplet shape is showing (its glossy rim and highlight); uEye = the camera position.
uniform vec4 uDropA[7],uRipA[8],uRipB[8],uDSat[4],uDropC,uDropX;uniform float uDropOn,uDropLook;uniform vec3 uEye;
// 2026-11-04 💬 Conversation visualizer (core/conv-state.js OrbVisual.uniforms): two orbs, one per
// speaker. uConv = (on/mix, time, threads, engagement); uOrb[i] = centre in the camera's screen
// plane (x along uRight, y along uUp) + radius; uOrbF[i] = (spikes, wobble, softness, swell).
uniform vec4 uConv,uOrb[2],uOrbF[2];uniform vec3 uOrbC[2],uRight,uUp;
// 2026-11-09 Bank 8 · Groove: the dancer's pose for this frame (core/groove.js Groove.out).
// uGA = (bounce y, squash, sway, lean), uGB = (twist, pump, split, burst), uGC = (body-wave amp,
// wave phase, light-band height, band strength), uGD = (shimmy, camera roll, slices on, pose on),
// uGS = the six slice offsets; uGLook mixes the bank's two bar colours over the palette.
uniform vec4 uGA,uGB,uGC,uGD;uniform float uGS[6],uGLook,uGAsp;uniform vec3 uGColA,uGColB;
// 2026-11-28 Effect spot: the particle's spot weight comes from the update pass (V.w while uSpot.x > 0);
// uBrightFx / uPixFx = the effects' share of the brightness (Strobe) and the point size (Shrink, Bloom points).
uniform vec4 uSpot;uniform float uBrightFx,uPixFx;
// 2026-11-28 Ferrofluid backlit look: uFLook = (backlit on, ferro on, 0, 0): the points write ink density (r) and glints (g).
uniform vec4 uFLook;
// 2026-11-28 (v0.18.0) Ferro Sim (render/ferro-sim.js): the points ARE the simulated fluid particles. uPos / uVel are
// the sim's state (sim coordinates: the window = the circle r .5 round (.5, .5)), uSA = (inward normal, surface,
// field s_i). uSim = (on, points drawn per particle, spike fake amplitude, spikes round the magnet N_s);
// uSimB = (magnet x, y in sim coordinates, ink / brightness scale, point size px).
uniform sampler2D uSA;uniform vec4 uSim,uSimB;
out vec3 vCol;out float vA;
${SHAPES}
${FERRO}
vec3 pal(float t){return .5+.5*cos(6.28318*(t+vec3(0.,.33,.67)));}
// Real orthonormal spherical harmonics l = 0, 2, 3, 4 (core/droplet.js shBasis; l = 1 is the centre).
float dropModes(vec3 d){
 float x=d.x,y=d.y,z=d.z,x2=x*x,y2=y*y,z2=z*z;vec4 A1=uDropA[1],A2=uDropA[2],A3=uDropA[3],A4=uDropA[4],A5=uDropA[5];
 float s=uDropA[0].x*.282094792;
 s+=A1.x*1.092548431*x*y+A1.y*1.092548431*y*z+A1.z*.315391565*(3.*z2-1.)+A1.w*1.092548431*x*z+A2.x*.546274215*(x2-y2);
 s+=A2.y*.590043590*y*(3.*x2-y2)+A2.z*2.890611442*x*y*z+A2.w*.457045799*y*(5.*z2-1.)+A3.x*.373176333*z*(5.*z2-3.)+A3.y*.457045799*x*(5.*z2-1.)+A3.z*1.445305721*z*(x2-y2)+A3.w*.590043590*x*(x2-3.*y2);
 s+=A4.x*2.503342942*x*y*(x2-y2)+A4.y*1.770130769*y*z*(3.*x2-y2)+A4.z*.946174696*x*y*(7.*z2-1.)+A4.w*.669046544*y*z*(7.*z2-3.)+A5.x*.105785547*(35.*z2*z2-30.*z2+3.)+A5.y*.669046544*x*z*(7.*z2-3.)+A5.z*.473087348*(x2-y2)*(7.*z2-1.)+A5.w*1.770130769*x*z*(x2-3.*y2)+uDropA[6].x*.625835735*(x2*x2-6.*x2*y2+y2*y2);
 return s;
}
// Ripples: wave packets travelling away from their source; g = their slope (tilts the normal for the glints).
float dropRip(vec3 d,inout vec3 g){
 float s=0.;
 for(int i=0;i<8;i++){vec4 A=uRipA[i];if(A.w==0.)continue;vec4 B=uRipB[i];float c=clamp(dot(d,A.xyz),-1.,1.),th=acos(c),x=th-B.x,e=exp(-x*x/(B.z*B.z)),gm=inversesqrt(sin(th)+.25);
  s+=A.w*cos(B.y*x)*e*gm;if(c<.9999)g+=normalize(d*c-A.xyz)*(-A.w*B.y*sin(B.y*x)*e*gm);}
 return s;
}
void main(){
 int vid=gl_VertexID,sk=0;
 if(uSim.x>0.){int M=max(1,int(uSim.y+.5));sk=vid%M;vid/=M;}
 ivec2 ij=ivec2(vid%uDim.x,vid/uDim.x);
 vec4 P=texelFetch(uPos,ij,0),V=texelFetch(uVel,ij,0);
 vec3 pos=P.xyz,nrm=vec3(0.,1.,0.);float shell=1.,dn=float(ij.y*uDim.x+ij.x)*.0137;
 // Ferro Sim: the particle (and its display points) in the window; spikes = the design's render fake (surface
 // particles pushed out along the normal, s·(.5 + .5 sin(2π θ N_s)), θ = the angle about the magnet).
 vec3 simN=vec3(0.,0.,1.);
 if(uSim.x>0.){vec4 A=texelFetch(uSA,ij,0);vec2 q=P.xy;uint hv=uint(gl_VertexID);
  if(sk>0)q+=(vec2(fh(hv*7u+1u),fh(hv*7u+2u))-.5)*.0038;
  float s=A.w,sf=A.z;
  if(s>.05&&sf>.15){vec2 to=P.xy-uSimB.xy;float th=atan(to.y,to.x)/6.28318;q-=A.xy*uSim.z*min(s,1.5)*(.5+.5*sin(6.28318*th*uSim.w))*sf;}
  pos=vec3((q-.5)*3.2,(fh(hv*13u+5u)-.5)*.04);
  simN=normalize(vec3(-A.xy*sf*.95,max(.15,1.-sf*.9)));}
 float sw=uSpot.x>0.?clamp(V.w,0.,1.):1.;vec3 pos0=pos;
 if(uDropOn>0.||uDropLook>0.){
  float r=length(pos)+1e-4;vec3 d=pos/r,g=vec3(0.);nrm=d;shell=smoothstep(.8,1.,r/1.3);
  if(uDropOn>0.){
   float disp=dropModes(d)+dropRip(d,g),t=uDropX.w;
   if(uDropX.x>0.)disp+=uDropX.x*.055*(sin(d.x*9.+t*6.1)*sin(d.y*11.-t*5.3)*sin(d.z*10.+t*7.2)+.7*pow(max(0.,sin(d.x*23.+d.z*19.-t*9.)*sin(d.y*21.+t*7.)),6.)*2.);
   vec3 dd=d;
   // Ice: the surface sets into flat facets (radial projection onto the nearest of 20 evenly spread planes).
   if(uDropX.y>0.){float best=-2.;vec3 nf=d;for(int k=0;k<20;k++){float fy=1.-2.*(float(k)+.5)/20.,fr=sqrt(1.-fy*fy),fa=float(k)*2.39996;vec3 f=vec3(cos(fa)*fr,fy,sin(fa)*fr);float q=dot(d,f);if(q>best){best=q;nf=f;}}dd=mix(d,d*(.93/max(.5,best)),uDropX.y);g=mix(g,d-nf,uDropX.y);}
   pos=dd*r*(1.+disp);nrm=normalize(d-g);
   for(int i=0;i<4;i++){vec4 S=uDSat[i];if(S.w<=0.)continue;float sl=length(S.xyz);vec3 sd=S.xyz/max(sl,1e-4);
    float sh=smoothstep(.74,.95,dot(d,sd))*step(h1(dn+701.+float(i)*3.),.62);
    if(sh>0.){vec3 lp=hdir(dn+702.+float(i))*(.6+.4*h1(dn+703.));pos=mix(pos,(S.xyz+lp*S.w)*1.3,sh);nrm=mix(nrm,lp,sh);}}
   pos.xz=rot(uDropC.w)*pos.xz;nrm.xz=rot(uDropC.w)*nrm.xz;pos+=uDropC.xyz*1.3;
   if(uSpot.x>0.)pos=mix(pos0,pos,sw);
  }
 }
 float cvG=0.,cvTip=0.,cvIn=0.;
 if(uConv.x>0.){
  int g=gl_VertexID%2;cvG=float(g);
  vec4 O=uOrb[g],F=uOrbF[g],O2=uOrb[1-g];
  vec3 C0=uRight*O.x+uUp*O.y,C1=uRight*O2.x+uUp*O2.y,d=hdir(dn+911.);float t=uConv.y;
  // Soft = a fuzzy, thicker shell; sharp = a thin one with urchin spikes along 24 slowly turning axes.
  float vol=mix(.985,.45+.55*sqrt(h1(dn+915.)),clamp(F.z,0.,1.)*.7);
  float wob=F.y*(.55*sin(d.x*3.1+t*1.9+cvG*2.)*sin(d.y*2.7-t*1.4)+.45*sin(d.z*3.7+t*2.3+cvG));
  float best=-2.;vec3 ax=d;for(int k=0;k<24;k++){float fy=1.-2.*(float(k)+.5)/24.,fr=sqrt(1.-fy*fy),fa=float(k)*2.39996+t*.15*(cvG*2.-1.);vec3 f=vec3(cos(fa)*fr,fy,sin(fa)*fr);float q=dot(d,f);if(q>best){best=q;ax=f;}}
  cvTip=pow(smoothstep(.82,1.,best),4.);
  float rr=O.w*vol*(1.+wob*.16+F.x*1.5*cvTip);
  // Tension recruits points onto needles along the spike axes, so sharp reads as sharp.
  if(h1(dn+925.)<min(.45,F.x*.38)){float u=h1(dn+927.);d=normalize(mix(d,ax,.96));rr=O.w*(.9+F.x*1.3*u);cvTip=u;}
  vec3 op=C0+d*rr;
  // Threads: a share of the points flows from this orb to the other (replies picking each other up).
  if(h1(dn+917.)<uConv.z*.2){float u=fract(h1(dn+919.)+t*.11),bulge=sin(u*3.14159);op=mix(C0,C1,u)+hdir(dn+921.)*(.03+.07*h1(dn+923.))*(1.+bulge)+uUp*bulge*.18*(cvG*2.-1.);cvTip=0.;}
  cvIn=1.-smoothstep(O2.w*.85,O2.w*1.05,length(op-C1));
  pos=mix(pos,op,uConv.x);
 }
 // Bank 8 · Groove: the pose, applied here so it lands on the beat's own frame.
 float gy0=pos.y;vec3 posG=pos;
 if(uGD.w>0.){
  if(uGD.z>0.){int gsl=int(clamp((pos.y+1.5)/3.,0.,.999)*6.);pos.x+=uGS[gsl];}
  if(uGC.x>0.){pos.x+=uGC.x*sin(pos.y*2.2-uGC.y);pos.z+=uGC.x*.55*cos(pos.y*2.2-uGC.y);}
  pos.xz=rot(uGB.x*pos.y)*pos.xz;
  pos+=hdir(dn+77.)*uGB.w*(.25+.75*h1(dn+78.));
  pos.x+=(pos.x<0.?-1.:1.)*uGB.z+uGD.x;
  pos*=1.+uGB.y;
  pos.y=(pos.y+1.3)*(1.-uGA.y)-1.3;pos.xz*=1.+uGA.y*.5;
  pos.x+=uGA.z+uGA.w*(pos.y+1.3);
  pos.y+=uGA.x;
  if(uSpot.x>0.)pos=mix(posG,pos,sw);
 }
 vec4 cp=uMVP*vec4(pos,1.);
 if(uGD.y!=0.)cp.xy=(rot(uGD.y)*(cp.xy*vec2(uGAsp,1.)))/vec2(uGAsp,1.);
 gl_Position=cp;
 float t=float(ij.x)/float(uDim.x)*.7+uHue+P.w*.1;
 float iv=uInvert*sw,Br=uBright*mix(1.,uBrightFx,sw);
 vec3 base=mix(pal(t),pal(t+.5),clamp(iv,0.,1.));
 float f=.5+.5*sin(t*6.28318);
 if(uPalette==1)base=mix(vec3(.08,.3,.9),vec3(.6,1.,1.),f);
 if(uPalette==2)base=mix(vec3(.8,.02,.005),vec3(1.,.75,.12),f);
 if(uPalette==3)base=mix(vec3(.4,.04,.85),vec3(.03,1.,.5),f);
 if(uPalette==4)base=vec3(1.);
 if(uPalette==5)base=mix(vec3(.05,.28,.78),vec3(.5,.92,1.),f*f)+vec3(.12,.1,0.)*pow(f,6.);
 if(uPalette>0)base=mix(base,1.-base,clamp(iv,0.,1.));
 if(uGLook>0.)base=mix(base,mix(uGColA,uGColB,f),uGLook);
 base=mix(base,uTint*(.55+.45*f),uTintAmt*sw);
 base=mix(vec3(dot(base,vec3(.2126,.7152,.0722))),base,uSat);
 base=mix(base,vec3(1.,.95,.9),clamp(length(V.xyz)*.045+uWhite*sw,0.,.95));
 vCol=base*Br*(1.5+uFlash*sw*3.);
 if(uGC.w>0.){float gb=(gy0-uGC.z)/.24;vCol*=1.+uGC.w*3.*exp(-gb*gb);}
 // The Water droplet's look: a bright fresnel rim, a dim see-through middle, one soft highlight,
 // glints where ripples tilt the surface; Glow lights it from inside, Freeze turns it to ice.
 if(uDropLook>0.||uDropOn>0.){
  vec3 E=normalize(uEye-pos);float fr=pow(1.-abs(dot(nrm,E)),2.5),sp=pow(max(0.,dot(reflect(-normalize(vec3(-.45,.8,.4)),nrm),E)),40.);
  float lk=uDropLook;
  vCol*=mix(1.,(.45+2.4*fr)*mix(.45,1.,shell),lk);vCol+=vec3(.85,.95,1.)*sp*2.4*lk*shell;
  vCol+=vec3(.25,.65,1.)*uDropX.z*sw*(.6+.8*(1.-fr))*(.4+.6*shell)*Br;
  vCol=mix(vCol,vec3(.75,.9,1.)*(dot(vCol,vec3(.33))*1.15+.2*sp),uDropX.y*.65);
 }
 // Conversation: each orb in its mood colour (brighter while that person talks), spike tips white-hot,
 // the colours blend where the orbs overlap.
 if(uConv.x>0.){int g=int(cvG);vec4 F=uOrbF[g];vec3 c=mix(uOrbC[g],uOrbC[1-g],cvIn*.5);
  c=mix(vec3(dot(c,vec3(.3333))),c,1.35);vCol=mix(vCol,max(c,0.)*Br*(.5+.45*F.w)+vec3(1.,.85,.8)*cvTip*min(F.x,1.)*.35,uConv.x*.97);}
 // Bank 4 Fireflies: most points dim, each blinks bright on its own slow cycle.
 if(uFly.x*sw>.001){float fh=fract(sin(float(gl_VertexID)*12.9898)*43758.5453),bl=pow(max(0.,sin((uFly.y*.35+fh*9.)*6.28318)),28.);vCol*=mix(1.,.07+4.5*bl,clamp(uFly.x*sw,0.,1.));}
 // Ferrofluid, backlit: ink (r) + a glint where the surface faces the light (g); the composite turns it into
 // a black glossy fluid in front of the lit window.
 if(uFLook.x>0.){vec3 fN;if(uSim.x>0.)fN=simN;else ferroTgt(uint(gl_VertexID),fN);vec3 Lg=normalize(vec3(-.45,.6,.68));float sp=pow(max(0.,dot(reflect(-Lg,fN),vec3(0.,0.,1.))),14.)*step(0.,fN.z);vCol=vec3(uSim.x>0.?uSimB.z:1.,sp,0.);}
 else if(uSim.x>0.)vCol*=uSimB.z;
 gl_PointSize=clamp(uPix*mix(1.,uPixFx,sw)/max(.1,cp.w),.1,22.);
 if(uConv.x>0.)gl_PointSize*=1.+uOrbF[int(cvG)].z*.8*uConv.x;
 if(uFLook.x>0.)gl_PointSize=clamp(gl_PointSize*3.2,1.,22.);
 if(uSim.x>0.)gl_PointSize=clamp(uSimB.w*mix(1.,uPixFx,sw),1.,24.);
 vA=clamp(2.2/(gl_PointSize*gl_PointSize),.025,1.);
}`
  // 2026-11-28 Effect spot in screen space (the same circle as render's spotW and core/spot.js spotWeight):
  // uSpS = (on, x, y, radius), uSpSB = (softness, aspect, width, height). 1 everywhere while the spot is off.
  const SPOT_S = `uniform vec4 uSpS,uSpSB;
float spotS(){if(uSpS.x<=0.)return 1.;vec2 q=(gl_FragCoord.xy/uSpSB.zw*2.-1.-uSpS.yz)*vec2(uSpSB.y,1.);float r=max(uSpS.w,1e-4),inn=r*(1.-clamp(uSpSB.x,0.,1.));return 1.-smoothstep(inn,r+1e-4,length(q)*.5);}`
  const POINT = `#version 300 es
precision highp float;precision highp int;
in vec3 vCol;in float vA;out vec4 o;
void main(){float a=1.-smoothstep(.0,.5,length(gl_PointCoord-.5));o=vec4(vCol*a*vA*.4,1.);}`
  const FADE = `#version 300 es
precision highp float;precision highp int;uniform float uKeep,uKeepB;out vec4 o;${SPOT_S}
void main(){o=vec4(0.,0.,0.,uSpS.x>0.?mix(uKeepB,uKeep,spotS()):uKeep);}`
  const COMP = `#version 300 es
precision highp float;precision highp int;uniform sampler2D uAcc,uBloom,uEcho;uniform vec2 uRes;uniform float uBloomAmt,uBloomFx,uEchoW;out vec4 o;${SPOT_S}
// 2026-11-28 Ferrofluid backlit look: uBk = (on, 0, 0, ink); uWin = (window centre x, y in normalised device
// units, its radius in screen-height units, aspect); the picture's r = ink density, g = glints. A lit round
// window (brighter toward the upper left) in a flat panel; the ink absorbs the light (Beer-Lambert), glints sit on top.
uniform vec4 uBk,uWin;uniform vec3 uWinC,uPanC,uFluC,uGliC;
// v0.20.0 (task-1315): the window's edge is the Ferro Sim container's φ (render/ferro-sim.js SDF: round, the Big
// rounded box, its obstacles drawn as solid panel with the same rim). dw = 1 + 2φ (sim units → the old length(q)/r
// for the round window, so Round and the Ferrofluid bead mode draw exactly as before); rw = the radial distance for the light.
${(root.VizFerroSimGL && root.VizFerroSimGL.SDF) || ''}
vec4 backlit(vec2 uv){
 vec2 q=(uv*2.-1.-uWin.xy)*vec2(uWin.w,1.);float R=max(uWin.z,1e-3),rw=length(q)/R,dw=1.+2.*phi(.5+q*.5/R),px=2./uRes.y/R;
 vec2 tx=1.5/uRes;
 vec3 a=texture(uAcc,uv).rgb;
 // 3×3 Gaussian pre-filter on the density field (radius 1.5 px): removes particle grain so the metaball edge is silky smooth.
 float rTL=texture(uAcc,uv+vec2(-tx.x, tx.y)).r, rT=texture(uAcc,uv+vec2(0., tx.y)).r, rTR=texture(uAcc,uv+vec2( tx.x, tx.y)).r;
 float rL =texture(uAcc,uv+vec2(-tx.x, 0.)).r,   rC=a.r,                              rR =texture(uAcc,uv+vec2( tx.x, 0.)).r;
 float rBL=texture(uAcc,uv+vec2(-tx.x,-tx.y)).r, rB=texture(uAcc,uv+vec2(0.,-tx.y)).r, rBR=texture(uAcc,uv+vec2( tx.x,-tx.y)).r;
 float inkScale=uBk.w*22.;
 float d=(rC*4.+(rL+rR+rT+rB)*2.+(rTL+rTR+rBL+rBR))/16.*inkScale;
 // Crisp anti-aliased liquid meniscus (metaball isosurface) — sharp glossy black liquid, no blurry soot halo.
 float fw=max(fwidth(d),.1);
 float body=smoothstep(.26-fw*.85,.26+fw*.85,d);
 float cov=clamp(body,0.,1.);
 float T=1.-cov;
 // Smooth curved liquid surface normal from Sobel gradient of the filtered density field.
 vec2 g2=vec2((rTR+2.*rR+rBR)-(rTL+2.*rL+rBL),(rTL+2.*rT+rTR)-(rBL+2.*rB+rBR))*.25*inkScale;
 float gLen=length(g2);
 float rim=smoothstep(.08,1.2,gLen)*(1.-smoothstep(3.2,10.,d));
 vec3 sN=normalize(vec3(-g2*1.5,.65));
 vec3 Lg=normalize(vec3(-.45,.6,.68)),H=normalize(Lg+vec3(0.,0.,1.));
 float spec=pow(max(0.,dot(sN,H)),30.)*rim*.85+pow(max(0.,dot(sN,normalize(vec3(.55,-.4,.72)))),16.)*rim*.22;
 float glint=min(a.g*2.0,1.)*.42+spec;
 vec3 win=uWinC*(1.04+.1*dot(normalize(vec2(-1.,1.)),q/R)-.07*min(rw*rw,1.5));
 vec3 inside=mix(uFluC,win,T)+uGliC*min(glint,1.1)*cov;
 vec3 panel=uPanC*(.95-.05*length(q))*(1.-.22*exp(-max(dw-1.,0.)*14.));
 vec3 c=mix(inside,panel,smoothstep(1.-px,1.+px,dw));
 c+=vec3(1.)*.28*exp(-pow((dw-1.02)*30.,2.));
 return vec4(c,1.);
}
void main(){vec2 uv=gl_FragCoord.xy/uRes;if(uBk.y>.5){vec3 c=texture(uAcc,uv).rgb;if(uEchoW>0.)c=mix(c,texture(uEcho,uv).rgb,min(.61,uEchoW*.75)*spotS());if(uBk.x<=.5){float sp=spotS();c+=texture(uBloom,uv).rgb*(uBloomAmt*.42+uBloomFx*sp*.5);c=pow(1.-exp(-max(c,0.)*1.25),vec3(.95));}o=vec4(c,1.);return;}if(uBk.x>0.){o=backlit(uv);return;}vec2 d=uv-.5;float sp=spotS();vec3 c=texture(uAcc,uv).rgb+texture(uBloom,uv).rgb*(uBloomAmt+uBloomFx*sp);if(uEchoW>0.)c+=texture(uEcho,uv).rgb*uEchoW*sp;c+=vec3(.005,.006,.014)*(1.-length(d));c=pow(1.-exp(-c*1.25),vec3(.92));o=vec4(c*(1.-dot(d,d)*.7),1.);}`
  // 2026-11-02 Bank 5 · Mirror (J-1102-21): one screen-space pass over the accumulated image,
  // run only while a mirror effect is alive (its cost does not depend on the particle count).
  // Folds (kaleidoscopes, mirrors, rotating plane, tiles) bend the lookup coordinate and are
  // crossfaded in by the strongest fold's envelope (2 taps for any number of folds); copy
  // effects (tunnel, clone ring, split slide, fractal, strobe clones, prism) add taps of the
  // folded picture, each only while its effect is alive. uMir[i] = (value, size, phase, 0).
  const MIRROR = `#version 300 es
precision highp float;precision highp int;
uniform sampler2D uSrc;uniform vec2 uRes;uniform vec4 uMir[16];uniform float uStrobeN;
uniform bool uOil;
out vec4 o;${SPOT_S}
#define TAU 6.28318530718
float A;
vec3 S(vec2 q){vec2 uv=q/vec2(A,1.)+.5;if(uv.x<0.||uv.y<0.||uv.x>1.||uv.y>1.)return vec3(0.);vec4 c=texture(uSrc,uv);
 return uOil ? 1.-c.rgb : c.rgb;}
// A reflected copy contributes only its ink, not another opaque light box.
vec3 copyInk(vec2 q){
 if(!uOil)return S(q);
 vec2 uv=q/vec2(A,1.)+.5;
 if(any(lessThan(uv,vec2(0.)))||any(greaterThan(uv,vec2(1.))))return vec3(0.);
 vec4 c=texture(uSrc,uv);
 return c.a*(1.-c.rgb);
}
mat2 rot(float a){return mat2(cos(a),-sin(a),sin(a),cos(a));}
vec2 kal(vec2 q,float N,float ph){float a=atan(q.y,q.x)+ph,r=length(q),w=TAU/N;a=mod(a,w);a=min(a,w-a);return vec2(cos(a),sin(a))*r;}
float wt(float v){return clamp(v*1.6,0.,1.);}
void main(){
 A=uRes.x/uRes.y;vec2 q0=(gl_FragCoord.xy/uRes-.5)*vec2(A,1.),q=q0;
 vec4 m;float W=0.;
 m=uMir[0];if(m.x>.002){q=kal(q,3.,m.z*.2)/m.y;W=max(W,wt(m.x));}
 m=uMir[1];if(m.x>.002){q=kal(q,4.,m.z*.2)/m.y;W=max(W,wt(m.x));}
 m=uMir[2];if(m.x>.002){q=kal(q,6.,m.z*.2)/m.y;W=max(W,wt(m.x));}
 m=uMir[3];if(m.x>.002){q=kal(q,8.,m.z*.2)/m.y;W=max(W,wt(m.x));}
 m=uMir[4];if(m.x>.002){q.x=-abs(q.x);q/=m.y;W=max(W,wt(m.x));}
 m=uMir[5];if(m.x>.002){q.y=abs(q.y);q/=m.y;W=max(W,wt(m.x));}
 m=uMir[6];if(m.x>.002){q=(abs(q)-vec2(.25*A,.25))*2./m.y;W=max(W,wt(m.x));}
 m=uMir[7];if(m.x>.002){vec2 nn=vec2(cos(m.z*.6),sin(m.z*.6));float dd=dot(q,nn);if(dd<0.)q-=2.*dd*nn;W=max(W,wt(m.x));}
 m=uMir[8];if(m.x>.002){float k=floor(1.5+m.y*1.5);vec2 c=vec2(A,1.);q=(fract(q*k/c+.5)-.5)*c;W=max(W,wt(m.x));}
 vec3 col=W>0.?mix(S(q0),S(q),W):S(q0),add=vec3(0.);float w;
 m=uMir[9];if(m.x>.002){w=wt(m.x);col*=1.-.45*w;float f=fract(m.z*.3);for(int i=1;i<6;i++){float k=float(i)-f,sc=pow(.55,k);add+=copyInk(rot(k*.35)*q/sc)*w*1.1*pow(.88,k)*smoothstep(0.,.5,k);}}
 m=uMir[11];if(m.x>.002){w=wt(m.x);for(int i=0;i<6;i++){float a=float(i)/6.*TAU+m.z*.3;vec2 c=vec2(cos(a),sin(a))*.33*m.y;add+=copyInk((q-c)/.42)*w*.75;}}
 m=uMir[13];if(m.x>.002){w=wt(m.x);for(int i=0;i<4;i++){float a=float(i)*1.5708+.7854+m.z*.25;vec2 c=vec2(cos(a),sin(a))*.36*m.y;add+=copyInk(rot(m.z*.4)*(q-c)/.45)*w*.7;add+=copyInk(rot(-m.z*.6)*(q-c*1.62)/.2)*w*.5;}}
 m=uMir[14];if(m.x>.002&&uStrobeN>0.){w=step(.12,m.x);for(int i=0;i<4;i++){if(float(i)>=uStrobeN)break;float a=float(i)*1.5708+.7854;vec2 c=vec2(cos(a)*A*.6,sin(a))*.3*m.y;add+=copyInk((q-c)/.62)*w*.85;}}
 m=uMir[12];if(m.x>.002){w=wt(m.x);vec2 dd=vec2(.3*A*min(m.x,1.2)*m.y,0.);col=mix(col,max(S(q-dd),S(q+dd)),w);}
 col+=add;
 m=uMir[15];if(m.x>.002){w=wt(m.x);float k=.07*min(m.x,1.3)*m.y;vec2 sh=vec2(cos(m.z*.5),sin(m.z*.5))*k*.4;col=mix(col,vec3(S(q*(1.-k)+sh).r+add.r,col.g,S(q*(1.+k)-sh).b+add.b),w);}
 if(uSpS.x>0.)col=mix(S(q0),col,spotS());
 if(uOil)col=1.-clamp(col,0.,1.);
 o=vec4(col,1.);
}`
  // Echo trails: a feedback buffer; each frame the last one is zoomed out a little, turned and
  // faded, and the current picture is added, so ghost copies drift outward behind the shape.
  const ECHO = `#version 300 es
precision highp float;precision highp int;uniform sampler2D uPrev,uCur;uniform vec2 uRes;uniform vec4 uE;out vec4 o;
void main(){vec2 uv=gl_FragCoord.xy/uRes,c=(uv-.5)*vec2(uRes.x/uRes.y,1.);float a=.012*sin(uE.z*.7);c=mat2(cos(a),-sin(a),sin(a),cos(a))*c/(1.+.022*uE.y);
 vec2 pv=c/vec2(uRes.x/uRes.y,1.)+.5;vec3 p=(pv.x<0.||pv.y<0.||pv.x>1.||pv.y>1.)?vec3(0.):texture(uPrev,pv).rgb;vec3 now=texture(uCur,uv).rgb;
 o=vec4(uE.w>.5 ? mix(now,p,uE.w>1.5?0.:.91) : p*.9+now*.35,1.);}`
  // 2026-11-03 Bank 6 · Glitch: one screen-space pass after Mirror, run only while a glitch is
  // alive. uGl[i] = (value, size, phase, 0). Freeze and Stutter read held copies of the picture
  // (uFrz / uStu); Datamosh reads this pass's own previous output (uPrev). uBeat = the lab's
  // beat position, so Beat strobe, Echo cut and the slice patterns step on the 1/16 grid.
  const GLITCH = `#version 300 es
precision highp float;precision highp int;
uniform sampler2D uSrc,uFrz,uStu,uPrev;uniform vec2 uRes;uniform vec4 uGl[16];uniform float uBeat,uTime;uniform vec3 uOk;uniform bool uOil;
out vec4 o;${SPOT_S}
float h(float n){return fract(sin(n*127.1)*43758.5453);}
float h2(vec2 p){return fract(sin(dot(p,vec2(12.9898,78.233)))*43758.5453);}
float W(vec4 g){return clamp(g.x*1.6,0.,1.);}
vec3 T(sampler2D s,vec2 uv){return texture(s,clamp(uv,vec2(0.),vec2(1.))).rgb;}
vec3 tm(vec3 c){return 1.-exp(-max(c,0.)*1.25);}
vec3 itm(vec3 t){return -log(max(1.-clamp(t,0.,1.),.003))/1.25;}
void main(){
 vec2 uv=gl_FragCoord.xy/uRes;float bs=floor(uBeat*4.),w;vec4 g;
 g=uGl[10];if(g.x>.002){w=W(g);float s=floor(uTime*40.);uv+=(vec2(h(s),h(s+7.))-.5)*.07*g.y*w;}
 g=uGl[11];if(g.x>.002){w=W(g);uv.y=fract(uv.y+g.z*.5*w+.13*w);}
 g=uGl[0];if(g.x>.002){w=W(g);float N=floor(mix(7.,26.,h(bs+.3))),sl=floor(uv.y*N);float r=h(sl*3.1+bs*1.7+floor(g.z*6.));uv.x+=(r-.5)*.32*g.y*w*step(.3,h(sl+bs*.9));}
 g=uGl[4];if(g.x>.002){w=W(g);float y0=fract(h(bs*1.3)+g.z*.4);uv.x+=step(y0,uv.y)*(h(bs+2.)>.5?1.:-1.)*(.12+.2*h(bs+2.))*g.y*w+.09*w*g.y*sin(uv.y*420.)*exp(-abs(uv.y-y0)*25.);}
 g=uGl[8];if(g.x>.002){w=W(g);float N=floor(5.+4.*g.y);vec2 A=vec2(uRes.x/uRes.y,1.),cell=floor(uv*N*A),f=fract(uv*N*A);if(h2(cell+bs*1.7)<.55*w){vec2 nc=floor(vec2(h2(cell+bs*1.3),h2(cell+bs*2.1+5.))*N*A);uv=(nc+f)/(N*A);}}
 g=uGl[14];if(g.x>.002){w=W(g);float N=floor(4.+4.*g.y)*2.,k=floor(uv.x*N),f=fract(uv.x*N);if(mod(k,2.)>.5&&w>.15)uv.x=(k+1.-f)/N;}
 g=uGl[2];if(g.x>.002){w=W(g);float b=max(1.,floor(2.+46.*w*g.y));vec2 px=uRes/b;uv=(floor(uv*px)+.5)/px;}
 vec3 col=T(uSrc,uv),add=vec3(0.);
 g=uGl[3];if(g.x>.002){w=W(g);vec2 d=vec2(.006+.028*w*g.y*(1.+.4*sin(g.z*20.)),.004*w*g.y*sin(g.z*13.));col=vec3(T(uSrc,uv+d).r,col.g,T(uSrc,uv-d).b);}
 g=uGl[5];if(g.x>.002&&uOk.x>0.)col=mix(col,T(uFrz,uv),W(g));
 g=uGl[1];if(g.x>.002&&uOk.y>0.)col=mix(col,T(uStu,uv),W(g));
 g=uGl[7];if(g.x>.002&&uOk.z>0.){w=W(g);vec2 cell=floor(uv*vec2(uRes.x/uRes.y,1.)*22.);vec2 mv=(vec2(h2(cell+floor(g.z*2.)),h2(cell+9.+floor(g.z*2.)))-.5)*.014*g.y;vec3 pv=T(uPrev,uv-mv);float fresh=step(h2(cell+floor(uTime*30.)),.06);col=mix(col,max(pv*.985,col*fresh),w*(1.-fresh*.6));}
 g=uGl[13];if(g.x>.002){w=W(g);for(int i=1;i<4;i++){float k=float(i);vec2 off=(vec2(h(bs*3.+k),h(bs*5.+k+3.))-.5)*.34*g.y;vec3 ghost=T(uSrc,uv+off);add+=(uOil?min(vec3(0.),ghost-.84):ghost)*w*.6*pow(.65,k-1.);}}
 col+=add;
 g=uGl[9];if(g.x>.002){w=W(g);col=mix(col,itm(vec3(.96)-tm(col)),w);}
 g=uGl[15];if(g.x>.002){w=W(g);vec3 t=tm(col);float L=max(1.,floor(mix(7.,1.,w*min(g.y,1.5)/1.5)));t=floor(t*L+.5)/L;t=mix(t,abs(t-step(.5,h2(floor(gl_FragCoord.xy/6.)+bs))*.35),w*.6*step(.06,max(t.r,max(t.g,t.b))));col=mix(col,itm(t),w);}
 g=uGl[12];if(g.x>.002){w=W(g);float n=h2(gl_FragCoord.xy*.5+floor(uTime*60.)*1.7),ln=h(floor(gl_FragCoord.y*.5)+floor(uTime*60.));col=mix(col,vec3(n)*1.4*(.6+.8*step(.8,ln)),.75*w*min(g.y,1.5));}
 g=uGl[4];if(g.x>.002)col*=1.-.4*W(g)*step(.5,fract(gl_FragCoord.y*.25));
 g=uGl[6];if(g.x>.002){w=W(g);float on=step(.5,fract(uBeat*4./max(.25,g.y)));col=mix(col,on>.5?col+vec3(2.5):col*.04,w);}
 if(uSpS.x>0.)col=mix(T(uSrc,gl_FragCoord.xy/uRes),col,spotS());
 o=vec4(col,1.);
}`
  function create(canvas, count) {
    const gl = G.context(canvas)
    if (!gl.getExtension('EXT_color_buffer_float') && !gl.getExtension('EXT_color_buffer_half_float')) throw new Error('This GPU cannot render floating-point particles. WebGL2 with float render targets is required.')
    gl.getExtension('OES_texture_float_linear')
    const upd = G.prog(gl, G.QUAD_VS, UPDATE), draw = G.prog(gl, DRAW, POINT), fade = G.prog(gl, G.QUAD_VS, FADE), comp = G.prog(gl, G.QUAD_VS, COMP), mirP = G.prog(gl, G.QUAD_VS, MIRROR), echoP = G.prog(gl, G.QUAD_VS, ECHO), glP = G.prog(gl, G.QUAD_VS, GLITCH)
    const vao = gl.createVertexArray(); gl.bindVertexArray(vao)
    const bloom = G.bloom(gl), mvp = new Float32Array(16), motion = new Float32Array(7), motionOn = new Float32Array(7), phases = new Float64Array(7)
    const cam = { yaw: .6, pitch: .32, userYaw: 0 }, unorbit = G.orbit(canvas, cam)
    const motionIds = Object.keys(root.VizCore.motions)
    const palettes = root.VizCore.palettes
    let P = [], cur = 0, pw = 1, ph = 1, np = count, w = 1, h = 1, acc, accF, mir, mirF, echo = [], echoCur = 0, echoLive = false, echoW = 0, strobeN = 0
    let from = 0, to = 0, morph = 1, clock = 0, shockAge = 100, hueDrift = 0, tintAmt = 0
    const NFX = root.VizCore.effects.length, SB = root.VizCore.SPIKE_BASE, NS = root.VizCore.SPIKE_COUNT, FB = root.VizCore.FLOW_BASE, WB = root.VizCore.SWARM_BASE, MB = root.VizCore.MIRROR_BASE, GB = root.VizCore.GLITCH_BASE, STROBE = root.VizCore.effectIds.indexOf('mirror-strobe'), ECHO_I = root.VizCore.effectIds.indexOf('mirror-echo')
    const sizes = new Float32Array(NFX).fill(1), fxPhases = new Float32Array(NFX), tintRgb = new Float32Array(3), spk = new Float32Array(64), flw = new Float32Array(64), swm = new Float32Array(64), mirU = new Float32Array(64), glU = new Float32Array(64)
    // Bank 6 · Glitch buffers (allocated on first use, freed 2 s after the last glitch and on resize):
    // a ping-pong pair for the pass (Datamosh reads the previous one) and two held copies.
    let glB = [], glCur = 0, glPrevOk = false, frz = null, stu = null, glIdle = 0, glWas = new Float32Array(16), stuStep = -1, snap = 0, beat = 0
    // Bank 7 · Droplet: the packed drop uniforms (core/droplet.js uniforms()) and how much of the
    // Water droplet shape is showing (its look; the app's idle wobble reads it back).
    const DS = root.VizCore.DROPLET_SHAPE, dropU = new Float32Array(root.VizCore.DROP_UNIFORM_FLOATS)
    let dropOn = 0, dropLook = 0
    // Bank 8 · Groove: this frame's pose (core/groove.js), null when nothing of it is alive.
    const GV = root.VizCore.GV, grvS = new Float32Array(6)
    // 💬 Conversation: the camera basis the orbs were drawn in (project() places the name labels).
    const camRight = new Float32Array([1, 0, 0]), camUp = new Float32Array([0, 1, 0]), lastMvp = new Float32Array(16)
    const FRZ = 5, STU = 1
    // 2026-11-28 Effect spot + Follow hands: the packed uniforms (core/spot.js spotUniform) and the hands.
    const spotU = new Float32Array(8), handW = new Float32Array(8), handS = new Float32Array(8), handV = new Float32Array(8)
    // 2026-11-28 Ferrofluid mode: whether it showed last frame, the window's radius on screen (NDC, screen-height units).
    let ferroOn = false, ferroWinR = .9, ferroCy = 0, ferroGeo = null, geoKey = ''
    const geoPack = new Float32Array(root.VizCore.FSIM_GEO_FLOATS || 68), geoRound = new Float32Array(root.VizCore.FSIM_GEO_FLOATS || 68)
    geoRound.set([0, .5, .5, .5]); for (let i = 0; i < 8; i++) geoRound[4 + i * 8] = -1
    // 2026-11-28 (v0.18.0) Ferro Sim: the GPU particle simulation (render/ferro-sim.js), made on first use.
    // 2026-12-10 Liquid Globs 3D (core/ferro-globs.js, render/ferro-globs.js): selectable 3D raymarched fluid.
    let globEffects = null, fsim = null, fglobs = null, fglobsInst = null, fsimInfo = null, glInfoCache = null, simLast = false, globsLast = false
    // A point on the screen (normalised device coordinates) → the world point on the plane through the
    // cloud's centre that faces the camera (fov .9: half the screen height = radius · tan .45 there).
    function screenToWorld(out, o, x, y, aspect, radius) {
      const rn = Math.hypot(mvp[0], mvp[4], mvp[8]) || 1, un = Math.hypot(mvp[1], mvp[5], mvp[9]) || 1, k = radius * Math.tan(.45)
      const X = x * aspect * k, Y = y * k
      out[o] = mvp[0] / rn * X + mvp[1] / un * Y; out[o + 1] = mvp[4] / rn * X + mvp[5] / un * Y; out[o + 2] = mvp[8] / rn * X + mvp[9] / un * Y
    }
    // Ferrofluid uniforms (core/ferro.js Ferro.uniforms layout) for the update and draw programs.
    function setFerro(U, fe, state) {
      if (U.uFOn) gl.uniform1f(U.uFOn, fe ? 1 : 0)
      if (!fe) { gl.uniform4f(U.uFM, 0, 0, 0, 0); return }
      gl.uniform4fv(U.uFB, fe.subarray(0, 96)); gl.uniform4fv(U.uFL, fe.subarray(96, 192)); gl.uniform4fv(U.uFC, fe.subarray(192, 216)); gl.uniform4fv(U.uFM, fe.subarray(216, 220))
      gl.uniform4f(U.uFS, state.ferro.spikeAlign, state.ferro.spikeNoise, clock, 0)
    }
    function setSpotS(U) { gl.uniform4f(U.uSpS, spotU[0], spotU[1], spotU[2], spotU[3]); gl.uniform4f(U.uSpSB, spotU[4], spotU[5], w, h) }
    // Pads with a colour tint the cloud toward their hue while their effect is alive;
    // several coloured pads blend by how strongly each is sounding.
    function tint(engine, fx) {
      let r = 0, g = 0, b = 0, w = 0
      for (let i = 0; i < NFX; i++) {
        const c = engine.colours[i], v = Math.min(1, fx[i])
        if (c <= 0 || v <= .002) continue
        r += v * (.5 + .5 * Math.cos(6.28318 * c)); g += v * (.5 + .5 * Math.cos(6.28318 * (c - 1 / 3))); b += v * (.5 + .5 * Math.cos(6.28318 * (c - 2 / 3))); w += v
      }
      tintAmt = Math.min(.85, w)
      if (w > 0) { tintRgb[0] = r / w; tintRgb[1] = g / w; tintRgb[2] = b / w }
    }
    // Banks 2–5 reach the shaders as vec4[16] = (value, size, phase, 0) per effect.
    function pack(out, base, fx) { let any = 0; for (let i = 0; i < 16; i++) { const k = base + i, v = fx[k] || 0; out[i * 4] = v; out[i * 4 + 1] = sizes[k]; out[i * 4 + 2] = fxPhases[k] % 1000; out[i * 4 + 3] = 0; if (v > .002) any = 1 } return any }
    // Optional GPU timing probe (tools/banks-smoke.mjs --gpu): a 1-pixel readPixels of the screen
    // around the frame and around the mirror passes. Chrome's gl.finish() does not wait for the
    // GPU process; a readback does, so the numbers are real GPU time. Off by default (it stalls).
    let probe = null
    const px = new Uint8Array(4)
    const finish = () => { gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); return performance.now() }
    const mk = () => { const t = G.tex(gl, w, h, gl.RGBA16F, gl.RGBA, gl.HALF_FLOAT, null, true); return { t, f: G.fbo(gl, t) } }
    const drop = b => { if (b) { gl.deleteTexture(b.t); gl.deleteFramebuffer(b.f) } return null }
    function freeGlitch() { for (const b of glB) drop(b); glB = []; frz = drop(frz); stu = drop(stu); glPrevOk = false; stuStep = -1 }
    // Copy the picture (an RGBA16F framebuffer) into a held buffer of the same size.
    function grab(fromF, to) { gl.bindFramebuffer(gl.READ_FRAMEBUFFER, fromF); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, to.f); gl.blitFramebuffer(0, 0, w, h, 0, 0, w, h, gl.COLOR_BUFFER_BIT, gl.NEAREST); gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null) }
    function freeMirror() { if (mir) { gl.deleteTexture(mir); gl.deleteFramebuffer(mirF); mir = mirF = null } for (const e of echo) { gl.deleteTexture(e.t); gl.deleteFramebuffer(e.f) } echo = []; echoLive = false }
    function setCount(n) {
      for (const p of P) { gl.deleteTexture(p.pos); gl.deleteTexture(p.vel); gl.deleteFramebuffer(p.fbo) }
      np = n; pw = n === 131072 ? 512 : n === 16384 ? 128 : 256; ph = n / pw
      const seed = new Float32Array(n * 4), vel = new Float32Array(n * 4)
      for (let i = 0; i < n; i++) {
        const y = Math.random() * 2 - 1, a = Math.random() * Math.PI * 2, r = 2.2 * Math.cbrt(Math.random()), s = Math.sqrt(1 - y * y)
        seed[i * 4] = Math.cos(a) * s * r; seed[i * 4 + 1] = y * r; seed[i * 4 + 2] = Math.sin(a) * s * r; seed[i * 4 + 3] = Math.random()
      }
      P = [0, 1].map(() => { const pos = G.tex(gl, pw, ph, gl.RGBA16F, gl.RGBA, gl.FLOAT, seed, false), velocity = G.tex(gl, pw, ph, gl.RGBA16F, gl.RGBA, gl.FLOAT, vel, false); return { pos, vel: velocity, fbo: G.fbo(gl, [pos, velocity]) } })
      cur = 0
    }
    setCount(count)
    const api = {
      setCount,
      shape(k, immediate = false) { from = immediate ? k : to; to = k; morph = immediate ? 1 : 0 },
      hit(id) { if (id === 'shock') shockAge = 0; if (id === 'mirror-strobe') strobeN = root.VizCore.mirror.nextStrobe(strobeN) },
      resize(width, height) {
        w = Math.max(1, width); h = Math.max(1, height)
        if (acc) { gl.deleteTexture(acc); gl.deleteFramebuffer(accF) }
        acc = G.tex(gl, w, h, gl.RGBA16F, gl.RGBA, gl.HALF_FLOAT, null, true); accF = G.fbo(gl, acc); freeMirror(); freeGlitch()
        gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT); bloom.resize(w, h)
      },
      // engine (optional): per-hit sizes, phases, colours and the shock's speed (v0.2).
      // strip (optional, v0.4): bend / bendShape / warp / yaw / pitch / zoom / timeScale.
      // Time mode scales the simulation's dt (0 = frozen); trails still fade in real time so
      // a frozen cloud keeps its normal brightness instead of accumulating to white.
      // extras (optional, 2026-11-03): snap = gate-mode particle snap (0..1), beat = beat position.
      frame(state, fx, realDt, engine, strip, extras) {
        if (extras && extras.drop) { dropU.set(extras.drop); dropOn = extras.dropOn ? 1 : 0 } else dropOn = 0
        snap = extras && extras.snap > 0 ? Math.min(1, extras.snap) : 0; beat = extras && Number.isFinite(extras.beat) ? extras.beat : clock * state.metronome.bpm / 60
        const ts = strip && Number.isFinite(strip.timeScale) ? Math.max(0, Math.min(1, strip.timeScale)) : 1, dt = realDt * ts
        const g = extras && extras.groove ? extras.groove : null, gv = k => g ? g[k] : 0
        clock += dt; shockAge += dt * (engine ? engine.entries[2].speed : 1)
        if (engine) { sizes.set(engine.sizes); fxPhases.set(engine.phases); tint(engine, fx) } else { sizes.fill(1); for (let i = 0; i < NFX; i++) fxPhases[i] = clock; tintAmt = 0 }
        const t0 = probe ? finish() : 0
        pack(flw, FB, fx); pack(swm, WB, fx); pack(mirU, MB, fx); const glOn = pack(glU, GB, fx)
        let mirOn = false; for (let i = 0; i < 16; i++) if (i !== ECHO_I - MB && mirU[i * 4] > .002) mirOn = true
        if (!(fx[STROBE] > .002)) strobeN = 0
        for (let i = 0; i < 16; i++) { const k = SB + i, on = i < NS; spk[i * 4] = on ? fx[k] || 0 : 0; spk[i * 4 + 1] = on ? sizes[k] : 1; spk[i * 4 + 2] = on ? fxPhases[k] % 1000 : 0; spk[i * 4 + 3] = 0 }
        morph = Math.min(1, morph + dt / (gv(GV.morphBeats) > 0 ? gv(GV.morphBeats) * 60 / Math.max(40, state.metronome.bpm) : state.morphTime))
        dropLook = to === DS && from === DS ? 1 : Math.min(1, (to === DS ? morph : 0) + (from === DS ? 1 - morph : 0) + (strip && strip.bendShape === DS ? strip.bend || 0 : 0))
        hueDrift = (hueDrift + dt * state.look.hueDrift * .2) % 1
        for (let i = 0; i < 7; i++) {
          const setting = state.motions[motionIds[i]], speed = setting.on ? setting.speed : 0
          phases[i] += dt * speed * (i === 0 || i === 4 || i === 5 ? .22 : 1.6)
          motion[i] = phases[i]; motionOn[i] = speed > 0 ? 1 : 0
        }
        if (state.motions.orbit.on) cam.yaw += dt * state.motions.orbit.speed * .2
        // The camera first (2026-11-28): the update pass needs it for the effect spot and Follow hands.
        const fs = extras && extras.fsim ? extras.fsim : null, fe = !fs && extras && extras.ferro ? extras.ferro : null; ferroOn = !!(fe || fs); simLast = !!fs
        const aspect = w / h
        // Ferrofluid: the camera looks straight at the round window and fits it on screen (Camera kick and the
        // strip's zoom still work); otherwise the orbit camera as before.
        let radius, eyeYaw, eyePitch
        if (fe || fs) {
          // 2026-11-28 (v0.18.1) the window fits between the top bar and the pads (extras.ferroView; core ferroWindowLayout).
          const fv = extras && extras.ferroView
          // v0.20.0 (task-1315): Ferro Sim's container (Round / Big / Obstacles) decides the fit; Round = the old layout.
          let lay
          if (fs) { const key = [fs.container, fs.obstacles, aspect.toFixed(4), fv ? fv.top : 0, fv ? fv.bottom : 1].join('|'); if (key !== geoKey) { geoKey = key; ferroGeo = root.VizCore.fsimGeometry(fs.container, fs.obstacles, aspect, fv ? fv.top : 0, fv ? fv.bottom : 1); root.VizCore.fsimGeoPack(ferroGeo, geoPack) } lay = ferroGeo.layout }
          else { ferroGeo = null; lay = root.VizCore.ferroWindowLayout(aspect, fv ? fv.top : 0, fv ? fv.bottom : 1) }
          ferroWinR = lay.r; ferroCy = lay.cy
          radius = root.VizCore.FERRO_WINDOW_R / (ferroWinR * Math.tan(.45))
          const k = (1 - Math.min(.6, fx[24] * .35)) * (1 - .5 * Math.min(1, strip ? strip.zoom : 0)); radius *= k; ferroWinR /= k
          eyeYaw = Math.PI / 2; eyePitch = 0
        } else {
          ferroCy = 0
          radius = ((aspect < 1 ? 6.9 : 4.6) - Math.min(2.5, fx[24] * 1.8)) * (1 - .6 * Math.min(1, strip ? strip.zoom : 0)) * (1 - gv(GV.zoom))
          eyeYaw = cam.yaw + cam.userYaw + (strip ? strip.yaw : 0) + gv(GV.yaw); eyePitch = Math.max(-1.3, Math.min(1.3, cam.pitch + (strip ? strip.pitch : 0) + gv(GV.pitch)))
        }
        G.orbitMatrix(mvp, .9, aspect, .1, 50, eyeYaw, eyePitch, radius)
        root.VizCore.spotUniform(state.spot, aspect, spotU)
        // Follow hands (extras.hands: [{ x, y, vx, vy } in screen units, per second]): world point, force, reach, stir.
        const fol = state.follow, hl = fol && fol.on && extras && extras.hands ? extras.hands : null
        handW.fill(0); handS.fill(0); handV.fill(0)
        if (hl) for (let k = 0; k < Math.min(2, hl.length); k++) {
          const H = hl[k]; if (!H) continue
          screenToWorld(handW, k * 4, H.x, H.y - ferroCy, aspect, radius); handW[k * 4 + 3] = (fol.force || 0) * (H.grab ? 1.8 : 1) || 1e-6
          handS[k * 4] = H.x; handS[k * 4 + 1] = H.y; handS[k * 4 + 2] = fol.radius; handS[k * 4 + 3] = fol.stir
          screenToWorld(handV, k * 4, H.vx || 0, H.vy || 0, aspect, radius)
        }
        // Ferrofluid window off centre: shift the picture up by cy in clip space (after the hands used the plain camera).
        if (ferroCy) for (let i = 0; i < 4; i++) mvp[i * 4 + 1] += ferroCy * mvp[i * 4 + 3]
        gl.bindVertexArray(vao); gl.disable(gl.BLEND)
        // Ferro Sim: the fluid steps on the GPU (Classic) or 3D multi-scale globs (Globs 3D); the cloud update rests.
        let simT = null
        const useGlobs = !!(fs && fs.engine === 'globs' && root.VizFerroGlobsGL && root.VizCore.FerroGlobs)
        globsLast = useGlobs
        if (fs) {
          const spU = fs.u
          // The Effect spot in sim coordinates (the window's centre = the screen's; its radius ferroWinR in NDC).
          if (spotU[0] > 0) { spU[32] = 1; spU[33] = .5 + spotU[1] * aspect / (2 * ferroWinR); spU[34] = .5 + (spotU[2] - ferroCy) / (2 * ferroWinR); spU[35] = spotU[3] / ferroWinR; spU[36] = spotU[4]; spU[24] = spU[33]; spU[25] = spU[34] }
          if (useGlobs) {
            if (!fglobs) fglobs = root.VizFerroGlobsGL.create(gl, G)
            if (!fglobsInst) fglobsInst = new root.VizCore.FerroGlobs()
            if (!globEffects) globEffects = new root.VizCore.GlobEffects()
            globEffects.prepare(fx, sizes, fxPhases, g, fs.reset)
            const simTime = (Number.isFinite(fs.simDt) ? fs.simDt : dt) * (1 - globEffects.freeze)
            const k = fglobsInst.step(simTime, spU, fs.mags || null, fs.kinds || null, { geo: ferroGeo, count: root.VizCore.fsimGlobsCount(fs.quality), fluid: fs.fluid, reset: fs.reset, lavaLamp: fs.lavaLamp, breakup: fs.globBreakup, audio: fs.audio || null })
            globEffects.apply(fglobsInst, ferroGeo, spU)
            const winPx = ferroWinR * h / 2
            fsimInfo = { engine: 'globs', substeps: k, particles: fglobsInst.n, drawn: fglobsInst.n, pointsPerPixel: 1, floatState: true, winPx: Math.round(winPx), grid: [0, 0] }
          } else {
            if (!fsim) fsim = root.VizFerroSimGL.create(gl, G)
            const k = fsim.step(Number.isFinite(fs.simDt) ? fs.simDt : dt, spU, fs.count, fs.fluid, fs.reset, fs.rate, fs.mags || null, { kinds: fs.kinds || null, geo: ferroGeo, pack: geoPack, sub: fs.sub || 0 })
            simT = fsim.textures()
            const winPx = ferroWinR * h / 2, ppx = simT.n * fs.display / Math.max(50, fs.fluid * root.VizCore.fsimFluidArea(ferroGeo) * 4 * winPx * winPx)
            fsimInfo = { engine: 'classic', substeps: k, particles: simT.n, drawn: simT.n * fs.display, pointsPerPixel: +ppx.toFixed(2), floatState: fsim.floatState, winPx: Math.round(winPx), grid: fsim.grid() }
            fs.ppx = ppx
          }
        }
        if (!fs) {
        gl.useProgram(upd.p); gl.bindFramebuffer(gl.FRAMEBUFFER, P[1 - cur].fbo); gl.viewport(0, 0, pw, ph)
        gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, P[cur].pos)
        gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, P[cur].vel)
        const u = upd.u
        gl.uniform1i(u.uPos, 0); gl.uniform1i(u.uVel, 1); gl.uniform2i(u.uDim, pw, ph)
        gl.uniform1f(u.uTime, clock); gl.uniform1f(u.uDt, Math.min(dt, 1 / 30)); gl.uniform1f(u.uMorph, morph)
        gl.uniform1f(u.uPull, state.look.pull); gl.uniform1f(u.uShockAge, shockAge); gl.uniform1i(u.uFrom, from); gl.uniform1i(u.uTo, to)
        gl.uniform1f(u.uBend, strip ? strip.bend : 0); gl.uniform1i(u.uBendTo, strip && strip.bendShape >= 0 ? strip.bendShape : to); gl.uniform1f(u.uWarp, strip ? strip.warp : 0); gl.uniform1f(u.uSnap, snap)
        gl.uniform1fv(u.uFx, fx.subarray(0, 26)); gl.uniform1fv(u.uFxSize, sizes.subarray(0, 26)); gl.uniform1fv(u.uFxPhase, fxPhases.subarray(0, 26)); gl.uniform4fv(u.uSpk, spk); gl.uniform4fv(u.uFlw, flw); gl.uniform4fv(u.uSwm, swm); gl.uniform1fv(u.uMotion, motion); gl.uniform1fv(u.uMotionOn, motionOn); gl.uniform4f(u.uGAcc, gv(GV.accRadial), gv(GV.accUp), 0, gv(GV.accRandom))
        gl.uniformMatrix4fv(u.uSMVP, false, mvp); gl.uniform4f(u.uSpot, spotU[0], spotU[1], spotU[2], spotU[3]); gl.uniform4f(u.uSpotB, spotU[4], spotU[5], 0, 0)
        gl.uniform1f(u.uFollowOn, hl ? 1 : 0); gl.uniform4fv(u.uHand, handW); gl.uniform4fv(u.uHandS, handS); gl.uniform4fv(u.uHandV, handV)
        setFerro(u, fe, state)
        gl.drawArrays(gl.TRIANGLES, 0, 3); cur = 1 - cur
        }
        if (useGlobs) {
          const back = !!(state.ferro && state.ferro.backlit), spU = fs.u
          const spkAmt = Math.min(2, spU[13] * (spU[44] + .35 * Math.min(1.5, spU[37] + spU[38])))
          fglobs.draw(accF, w, h, {
            cy: ferroCy, winR: ferroWinR, geoPack: ferroGeo ? geoPack : geoRound,
            packA: fglobsInst.packA, packB: fglobsInst.packB, count: fglobsInst.n, bMin: fglobsInst.bMin, bMax: fglobsInst.bMax,
            effects: globEffects, focus: spU,
            tint: [tintRgb[0], tintRgb[1], tintRgb[2], tintAmt],
            light: [fx[6] + fx[14] + fx[SB + 4] * .48 + gv(GV.flash) + gv(GV.white),
              fx[8], fx[7] + Math.abs(gv(GV.hue)) + (back && state.hueOffset ? .48 : 0),
              (1 - gv(GV.dim)) * (1 - (Math.sin(fxPhases[19] * 70) > 0 ? .93 : .1) * Math.min(1, fx[19]))],
            band: [gv(GV.bandPos), gv(GV.bandStr), 0, 0],
            backlit: back, gloss: Number.isFinite(fs.globGloss) ? fs.globGloss : 1, spikes: spkAmt, time: spU[23],
            ink: fs.ink, hue: state.look.hue + state.hueOffset + hueDrift + gv(GV.hue), sat: state.look.saturation, bright: state.look.brightness,
            look: root.VizCore.ferroPresetLook('I'), paletteIndex: palettes.indexOf(state.look.palette)
          })
        } else {
        gl.bindFramebuffer(gl.FRAMEBUFFER, accF); gl.viewport(0, 0, w, h); gl.enable(gl.BLEND)
        gl.useProgram(fade.p); gl.blendFunc(gl.ZERO, gl.SRC_ALPHA)
        const trails0 = Math.min(.995, state.look.trails ? .1 + .885 * Math.sqrt(state.look.trails) : 0)
        let trails = Math.min(.995, (state.look.trails ? .1 + .885 * Math.sqrt(state.look.trails) : 0) + fx[22] * .8 + fx[14] * .5)
        // Groove · Long exposure / Build: trails stretch toward a long smear, and the beat wipes them.
        if (g && g[GV.trails] > 0) trails = Math.min(.995, trails + (.988 - trails) * g[GV.trails])
        gl.uniform1f(fade.u.uKeep, Math.pow(trails, realDt * 60) * (1 - gv(GV.wipe))); gl.uniform1f(fade.u.uKeepB, Math.pow(trails0, realDt * 60)); setSpotS(fade.u); gl.drawArrays(gl.TRIANGLES, 0, 3)
        gl.useProgram(draw.p); gl.blendFunc(gl.ONE, gl.ONE)
        gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, simT ? simT.pos : P[cur].pos)
        gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, simT ? simT.vel : P[cur].vel)
        gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_2D, simT ? simT.aux : P[cur].pos); gl.activeTexture(gl.TEXTURE0)
        const d = draw.u
        gl.uniform1i(d.uPos, 0); gl.uniform1i(d.uVel, 1); gl.uniform1i(d.uSA, 3); gl.uniform2i(d.uDim, simT ? simT.w : pw, simT ? simT.h : ph); gl.uniformMatrix4fv(d.uMVP, false, mvp)
        if (simT) {
          const ppx = fs.ppx, back = !!(state.ferro && state.ferro.backlit)
          // ink per point so a pixel inside the fluid gets the same ink whatever the count; size points from actual pixel spacing (1/√ppx) so particles bridge smoothly into a solid liquid field without blowing up on wide screens.
          const ps = Math.max(6.2, Math.min(10.5, 6.4 / Math.sqrt(Math.max(.04, ppx)))) * state.look.pointSize
          gl.uniform4f(d.uSim, 1, fs.display, .03 * fs.spikes / .5, 25)
          gl.uniform4f(d.uSimB, fs.u[8], fs.u[9], (back ? .55 * fs.ink : 1.6) / Math.max(.05, ppx), ps)
        } else gl.uniform4f(d.uSim, 0, 1, 0, 0)
        // Spot (2026-11-28): the look's point size and brightness, and the effects' share of them, apart.
        gl.uniform1f(d.uPix, h * .0062 * state.look.pointSize); gl.uniform1f(d.uPixFx, Math.max(.03, 1 - fx[20] * .95) * (1 + fx[21] * 3) * (1 + gv(GV.pointSize)))
        gl.uniform4f(d.uSpot, spotU[0], spotU[1], spotU[2], spotU[3])
        gl.uniform1f(d.uHue, state.look.hue + state.hueOffset + hueDrift + gv(GV.hue)); gl.uniform1f(d.uSat, state.look.saturation)
        gl.uniform1f(d.uBright, state.look.brightness); gl.uniform1f(d.uBrightFx, (1 - Math.min(1, fx[19]) * (Math.sin(fxPhases[19] * 70) > 0 ? .98 : 0)) * (1 - gv(GV.dim)))
        gl.uniform1f(d.uFlash, fx[6] + fx[14] + (fx[SB + 4] || 0) * .7 + gv(GV.flash)); gl.uniform1f(d.uWhite, fx[14] + gv(GV.white)); gl.uniform1f(d.uInvert, fx[8]); gl.uniform1i(d.uPalette, palettes.indexOf(state.look.palette)); gl.uniform3fv(d.uTint, tintRgb); gl.uniform1f(d.uTintAmt, tintAmt); gl.uniform2f(d.uFly, fx[WB + 8] || 0, fxPhases[WB + 8] % 1000)
        if (g) { gl.uniform4fv(d.uGA, g.subarray(0, 4)); gl.uniform4fv(d.uGB, g.subarray(4, 8)); gl.uniform4fv(d.uGC, g.subarray(8, 12)); gl.uniform4fv(d.uGD, g.subarray(12, 16)); grvS.set(g.subarray(GV.slices, GV.slices + 6)); gl.uniform1fv(d.uGS, grvS); gl.uniform1f(d.uGLook, g[GV.look]); gl.uniform3fv(d.uGColA, g.subarray(GV.colA, GV.colA + 3)); gl.uniform3fv(d.uGColB, g.subarray(GV.colB, GV.colB + 3)); gl.uniform1f(d.uGAsp, aspect) }
        else { gl.uniform4f(d.uGA, 0, 0, 0, 0); gl.uniform4f(d.uGB, 0, 0, 0, 0); gl.uniform4f(d.uGC, 0, 0, 0, 0); gl.uniform4f(d.uGD, 0, 0, 0, 0); gl.uniform1f(d.uGLook, 0) }
        gl.uniform4fv(d.uDropA, dropU.subarray(0, 28)); gl.uniform4fv(d.uRipA, dropU.subarray(28, 60)); gl.uniform4fv(d.uRipB, dropU.subarray(60, 92)); gl.uniform4fv(d.uDSat, dropU.subarray(92, 108))
        { // 💬 Conversation orbs: the camera's right / up axes from the MVP rows, so the orbs face the viewer.
          const c = extras && extras.conv
          gl.uniform4f(d.uConv, c ? c[0] : 0, c ? c[1] : 0, c ? c[2] : 0, c ? c[3] : 0)
          if (c) {
            const rn = Math.hypot(mvp[0], mvp[4], mvp[8]) || 1, un = Math.hypot(mvp[1], mvp[5], mvp[9]) || 1
            camRight[0] = mvp[0] / rn; camRight[1] = mvp[4] / rn; camRight[2] = mvp[8] / rn; camUp[0] = mvp[1] / un; camUp[1] = mvp[5] / un; camUp[2] = mvp[9] / un
            gl.uniform3fv(d.uRight, camRight); gl.uniform3fv(d.uUp, camUp)
            gl.uniform4fv(d.uOrb, c.subarray(4, 12)); gl.uniform4fv(d.uOrbF, c.subarray(12, 20)); gl.uniform3fv(d.uOrbC, c.subarray(20, 26))
            lastMvp.set(mvp)
          }
        }
        gl.uniform4fv(d.uDropC, dropU.subarray(108, 112)); gl.uniform4fv(d.uDropX, dropU.subarray(112, 116)); gl.uniform1f(d.uDropOn, ferroOn ? 0 : dropOn); gl.uniform1f(d.uDropLook, ferroOn ? 0 : dropLook)
        gl.uniform3f(d.uEye, Math.cos(eyeYaw) * Math.cos(eyePitch) * radius, Math.sin(eyePitch) * radius, Math.sin(eyeYaw) * Math.cos(eyePitch) * radius)
        setFerro(d, fe, state); const back = !!((fe || fs) && state.ferro && state.ferro.backlit); gl.uniform4f(d.uFLook, back ? 1 : 0, fe || fs ? 1 : 0, 0, 0)
        gl.drawArrays(gl.POINTS, 0, simT ? simT.n * fs.display : np); gl.disable(gl.BLEND)
        }
        // Bank 5 · Mirror: src = the accumulated picture, mirrored while a mirror effect is alive.
        let src = acc
        const echoLevel = useGlobs ? Math.max(fx[ECHO_I], fx[22], fx[14] * .42, gv(GV.trails)) : fx[ECHO_I]
        const echoOn = echoLevel > .002, tm = probe ? finish() : 0
        if (mirOn) {
          if (!mir) { mir = G.tex(gl, w, h, gl.RGBA16F, gl.RGBA, gl.HALF_FLOAT, null, true); mirF = G.fbo(gl, mir) }
          gl.useProgram(mirP.p); gl.bindFramebuffer(gl.FRAMEBUFFER, mirF); gl.viewport(0, 0, w, h)
          gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, acc)
          gl.uniform1i(mirP.u.uSrc, 0); gl.uniform2f(mirP.u.uRes, w, h); gl.uniform4fv(mirP.u.uMir, mirU); gl.uniform1f(mirP.u.uStrobeN, strobeN); gl.uniform1i(mirP.u.uOil, useGlobs && state.ferro.backlit ? 1 : 0); setSpotS(mirP.u)
          gl.drawArrays(gl.TRIANGLES, 0, 3); src = mir
        }
        // Echo trails keep their feedback buffer alive until the ghosts have faded.
        echoW = root.VizCore.mirror.echoWeight(echoW, echoLevel, realDt)
        if (echoOn || echoW > .01) {
          if (!echo.length) echo = [0, 1].map(() => { const t = G.tex(gl, w, h, gl.RGBA16F, gl.RGBA, gl.HALF_FLOAT, null, true), f = G.fbo(gl, t); gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT); return { t, f } })
          gl.useProgram(echoP.p); gl.bindFramebuffer(gl.FRAMEBUFFER, echo[1 - echoCur].f); gl.viewport(0, 0, w, h)
          gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, echo[echoCur].t); gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, src)
          gl.uniform1i(echoP.u.uPrev, 0); gl.uniform1i(echoP.u.uCur, 1); gl.uniform2f(echoP.u.uRes, w, h); gl.uniform4f(echoP.u.uE, echoLevel, sizes[ECHO_I], fxPhases[ECHO_I] % 1000,
            useGlobs ? (!echoLive || gv(GV.wipe) > .5 ? 2 : 1) : 0)
          gl.drawArrays(gl.TRIANGLES, 0, 3); echoCur = 1 - echoCur; echoLive = true
        } else if (echoLive) { for (const e of echo) { gl.deleteTexture(e.t); gl.deleteFramebuffer(e.f) } echo = []; echoLive = false; echoW = 0 }
        // Bank 6 · Glitch: after Mirror / Echo; bloom and the composite read the glitched picture.
        let srcF = src === acc ? accF : mirF
        if (glOn) {
          glIdle = 0
          if (!glB.length) { glB = [mk(), mk()]; glPrevOk = false }
          const fv = fx[GB + FRZ] || 0, sv = fx[GB + STU] || 0
          if (fv > .002) { if (!frz) frz = mk(); if (glWas[FRZ] <= .002) grab(srcF, frz) } else frz = drop(frz)
          if (sv > .002) {
            if (!stu) stu = mk()
            const step = Math.floor(beat * 4 / Math.max(.25, sizes[GB + STU]))
            if (glWas[STU] <= .002 || step !== stuStep) { stuStep = step; grab(srcF, stu) }
          } else { stu = drop(stu); stuStep = -1 }
          gl.useProgram(glP.p); gl.bindFramebuffer(gl.FRAMEBUFFER, glB[1 - glCur].f); gl.viewport(0, 0, w, h)
          gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, src)
          gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, frz ? frz.t : src)
          gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, stu ? stu.t : src)
          gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_2D, glB[glCur].t)
          const U = glP.u
          gl.uniform1i(U.uSrc, 0); gl.uniform1i(U.uFrz, 1); gl.uniform1i(U.uStu, 2); gl.uniform1i(U.uPrev, 3); gl.uniform2f(U.uRes, w, h)
          gl.uniform4fv(U.uGl, glU); gl.uniform1f(U.uBeat, beat); gl.uniform1f(U.uTime, clock); gl.uniform1i(U.uOil, useGlobs && state.ferro.backlit ? 1 : 0); gl.uniform3f(U.uOk, frz ? 1 : 0, stu ? 1 : 0, glPrevOk ? 1 : 0); setSpotS(U)
          gl.drawArrays(gl.TRIANGLES, 0, 3); gl.activeTexture(gl.TEXTURE0)
          glCur = 1 - glCur; glPrevOk = true; src = glB[glCur].t; srcF = glB[glCur].f
        } else if (glB.length) { glPrevOk = false; frz = drop(frz); stu = drop(stu); if ((glIdle += realDt) > 2) freeGlitch() }
        for (let i = 0; i < 16; i++) glWas[i] = glU[i * 4]
        const tmEnd = probe ? finish() : 0
        bloom.run(src, w, h, .2)
        gl.useProgram(comp.p); gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, w, h)
        gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, echoLive ? echo[echoCur].t : src); gl.uniform1i(comp.u.uEcho, 2); gl.uniform1f(comp.u.uEchoW, echoLive ? echoW * .8 : 0)
        gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, src)
        gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, bloom.out)
        gl.uniform1i(comp.u.uAcc, 0); gl.uniform1i(comp.u.uBloom, 1); gl.uniform2f(comp.u.uRes, w, h)
        { const back = !!((fe || fs) && state.ferro && state.ferro.backlit), lk = root.VizCore.ferroPresetLook(fs ? 'I' : state.ferro ? state.ferro.preset : 'I')
          gl.uniform4f(comp.u.uBk, back ? 1 : 0, useGlobs ? 1 : 0, 0, fs ? 1 : state.ferro ? state.ferro.ink : 1); gl.uniform4f(comp.u.uWin, 0, ferroCy, ferroWinR, aspect)
          { const gp = fs && ferroGeo ? geoPack : geoRound; gl.uniform4fv(comp.u.uCt, gp.subarray(0, 4)); gl.uniform4fv(comp.u.uOb, gp.subarray(4)) }
          gl.uniform3fv(comp.u.uWinC, lk.win); gl.uniform3fv(comp.u.uPanC, lk.panel); gl.uniform3fv(comp.u.uFluC, lk.fluid); gl.uniform3fv(comp.u.uGliC, lk.glint) }
        gl.uniform1f(comp.u.uBloomAmt, state.look.bloom); gl.uniform1f(comp.u.uBloomFx, fx[6] * 2 + fx[14] * 2 + (fx[SB + 4] || 0) * 1.5 + gv(GV.flash) * 1.2); setSpotS(comp.u)
        gl.drawArrays(gl.TRIANGLES, 0, 3); gl.activeTexture(gl.TEXTURE0)
        if (probe) { const t1 = finish(), a = .1; probe.frames++; probe.frame = probe.frame ? probe.frame * (1 - a) + (t1 - t0) * a : t1 - t0; probe.mirror = probe.mirror == null ? tmEnd - tm : probe.mirror * (1 - a) + (tmEnd - tm) * a; probe.mirrorOn = !!mirOn; probe.echo = echoLive; probe.glitchOn = !!glOn }
      },
      // Diagnostics (tools/gate-smoke.mjs): the 90th-percentile distance from the centre of one row of
      // particles, read back from the position texture. Stalls the GPU; tools only.
      sampleRadius() {
        const buf = new Float32Array(pw * 4)
        gl.bindFramebuffer(gl.FRAMEBUFFER, P[cur].fbo); gl.readBuffer(gl.COLOR_ATTACHMENT0)
        gl.readPixels(0, ph >> 1, pw, 1, gl.RGBA, gl.FLOAT, buf); gl.bindFramebuffer(gl.FRAMEBUFFER, null)
        // The 90th percentile: spikes and bursts move the outermost particles first.
        const r = []; for (let i = 0; i < pw; i++) r.push(Math.hypot(buf[i * 4], buf[i * 4 + 1], buf[i * 4 + 2]))
        r.sort((a, b) => a - b); return r[Math.floor(r.length * .9)]
      },
      // GPU timing probe for tools (ms, smoothed): renderer.probe(true) → .stats(); probe(false) ends it.
      // Bank 7: how much of the Water droplet shape is showing (0…1), for the idle wobble.
      dropLook() { return dropLook },
      // 💬 Conversation: a point in the orbs' screen plane (x right, y up) → CSS pixels on the canvas.
      convProject(x, y) {
        const m = lastMvp, X = camRight[0] * x + camUp[0] * y, Y = camRight[1] * x + camUp[1] * y, Z = camRight[2] * x + camUp[2] * y
        const cx = m[0] * X + m[4] * Y + m[8] * Z + m[12], cy = m[1] * X + m[5] * Y + m[9] * Z + m[13], cw = m[3] * X + m[7] * Y + m[11] * Z + m[15]
        if (!(cw > 0)) return null
        const r = canvas.getBoundingClientRect()
        return [r.left + (cx / cw * .5 + .5) * r.width, r.top + (.5 - cy / cw * .5) * r.height]
      },
      // 2026-11-28 Effect spot: while fn() is true a drag on the canvas does not orbit (it moves the spot).
      blockOrbit(fn) { cam.block = fn },
      // 2026-11-28 Ferrofluid: is it showing, and the round window's radius on screen (screen-height NDC units).
      ferroWindow() { return { on: ferroOn, r: ferroWinR, cy: ferroCy, geo: simLast ? ferroGeo : null } },
      // 2026-11-28 (v0.18.1, task-1311) Diagnostics: the GL this page got (once) and a cheap health number for the
      // fluid: a sample of particles read back from the GPU (8 rows of the cloud, or every 16th Ferro Sim particle),
      // in window units (the window = the unit circle), their spread (RMS distance from their mean), bounding box and
      // the share of them on screen between the top bar and the pads (view = { top, bottom } shares of the height).
      // Stalls the GPU briefly: the app calls it about once a second, and only while a ferro mode is on.
      glInfo() {
        if (glInfoCache) return glInfoCache
        const pf = (st, p) => { try { const f = gl.getShaderPrecisionFormat(st, p); return f ? f.precision + '/' + f.rangeMax : '?' } catch (_) { return '?' } }
        let gpu = ''; try { const x = gl.getExtension('WEBGL_debug_renderer_info'); gpu = String(x ? gl.getParameter(x.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)).slice(0, 60) } catch (_) {}
        const FS = gl.FRAGMENT_SHADER, VS = gl.VERTEX_SHADER
        glInfoCache = {
          webgl: 2, gpu, floatRT: !!gl.getExtension('EXT_color_buffer_float'), halfRT: !!gl.getExtension('EXT_color_buffer_half_float'), floatLinear: !!gl.getExtension('OES_texture_float_linear'), floatBlend: !!gl.getExtension('EXT_float_blend'),
          fsFloat: { high: pf(FS, gl.HIGH_FLOAT), medium: pf(FS, gl.MEDIUM_FLOAT) }, fsInt: { high: pf(FS, gl.HIGH_INT), medium: pf(FS, gl.MEDIUM_INT) }, vsInt: { high: pf(VS, gl.HIGH_INT), medium: pf(VS, gl.MEDIUM_INT) },
          maxTex: gl.getParameter(gl.MAX_TEXTURE_SIZE), fsUniforms: gl.getParameter(gl.MAX_FRAGMENT_UNIFORM_VECTORS)
        }
        return glInfoCache
      },
      ferroHealth(view) {
        if (!ferroOn) return null
        if (globsLast && fglobsInst) {
          const st = fglobsInst.stats(ferroGeo), r3 = v => +v.toFixed(3)
          return { n: st.count, bad: st.finite ? 0 : st.count, spread: r3(st.spread), box: st.box.map(r3), mean: [r3((st.centroid[0] - .5) * 2), r3((st.centroid[1] - .5) * 2)], onScreen: 1, pieces: st.pieces }
        }
        let buf = null, stride = 1, toWin = null
        try {
          // (v0.21.0: 8 rows of the state, not all of it: a full read every second stalled the GPU in normal use)
          if (simLast && fsim) { const all = fsim.read(0, 8); if (!all) return null; buf = all; stride = 1; toWin = (x, y) => [(x - .5) * 2, (y - .5) * 2] }
          else {
            const rows = Math.min(8, ph), y0 = Math.max(0, (ph >> 1) - (rows >> 1)); buf = new Float32Array(pw * rows * 4)
            gl.bindFramebuffer(gl.FRAMEBUFFER, P[cur].fbo); gl.readBuffer(gl.COLOR_ATTACHMENT0); gl.readPixels(0, y0, pw, rows, gl.RGBA, gl.FLOAT, buf); gl.bindFramebuffer(gl.FRAMEBUFFER, null)
            const R = root.VizCore.FERRO_WINDOW_R; toWin = (x, y) => [x / R, y / R]
          }
          if (gl.getError() !== gl.NO_ERROR) return { error: 'readback failed' }
        } catch (e) { return { error: String(e && e.message || e).slice(0, 80) } }
        const top = view ? view.top : 0, bottom = view ? view.bottom : 1, lay = { cy: ferroCy, r: ferroWinR }
        let n = 0, sx = 0, sy = 0, sxx = 0, syy = 0, x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9, vis = 0, bad = 0
        for (let i = 0; i < buf.length; i += 4 * stride) {
          const X = buf[i], Y = buf[i + 1]; if (!Number.isFinite(X) || !Number.isFinite(Y)) { bad++; continue }
          const [x, y] = toWin(X, Y); n++; sx += x; sy += y; sxx += x * x; syy += y * y
          if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y
          const sh = .5 - (lay.cy + y * lay.r) / 2; if (sh > top && sh < bottom) vis++
        }
        if (!n) return { n: 0, bad }
        const mx = sx / n, my = sy / n, spread = Math.sqrt(Math.max(0, sxx / n - mx * mx + syy / n - my * my)), r3 = v => +v.toFixed(3)
        return { n, bad, spread: r3(spread), box: [r3(x0), r3(y0), r3(x1), r3(y1)], mean: [r3(mx), r3(my)], onScreen: r3(vis / n) }
      },
      // Ferro Sim diagnostics: substeps last frame, particles, points drawn; read() = the state (tools only, stalls).
      fsimInfo() { return fsimInfo }, fsimRead(which) { return fsim ? fsim.read(which) : null }, fsimGlobsStats() { return globsLast && fglobsInst ? fglobsInst.stats(ferroGeo) : null },
      probe(on) { probe = on ? { frames: 0, frame: 0, mirror: null } : null },
      stats() { return probe && Object.assign({ width: w, height: h, particles: np }, probe) },
      dispose() {
        unorbit(); bloom.dispose()
        for (const p of P) { gl.deleteTexture(p.pos); gl.deleteTexture(p.vel); gl.deleteFramebuffer(p.fbo) }
        gl.deleteTexture(acc); gl.deleteFramebuffer(accF); gl.deleteVertexArray(vao); freeMirror(); freeGlitch()
        for (const p of [upd, draw, fade, comp, mirP, echoP, glP]) gl.deleteProgram(p.p)
        if (fsim) fsim.dispose(); if (fglobs) fglobs.dispose()
      }
    }
    return api
  }
  root.VizCloud = { create }
})(window)
