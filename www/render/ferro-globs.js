/* Liquid Globs 3D. Compact smooth union of the 3D ellipsoids in core/ferro-globs.js. */
(function (root) {
  'use strict'
  const GLOBS_FS = `#version 300 es
precision highp float;precision highp int;
uniform vec2 uRes;
uniform vec4 uWin;
uniform vec4 uBA[64];
uniform vec4 uBB[64];
uniform int uCount;
uniform vec4 uBMin,uBMax;
uniform vec4 uLook;   // x: backlit (0/1), y: gloss, z: spikeAmt, w: time
uniform vec4 uLookB;  // x: ink, y: hue, z: sat, w: bright
uniform vec3 uWinC,uPanC,uFluC,uGliC;
uniform int uPalette;
uniform vec4 uNeedle[16],uLight,uStyle,uBeat,uTint,uFocus;
uniform vec2 uCentre;
float fxWeight;
out vec4 o;
${(root.VizFerroSimGL && root.VizFerroSimGL.SDF) || ''}

vec3 pal(float t){return .5+.5*cos(6.28318*(t+vec3(0.,.33,.67)));}
vec3 themeCol(float t){
 vec3 base=pal(t);float f=.5+.5*sin(t*6.28318);
 if(uPalette==1)base=mix(vec3(.08,.3,.9),vec3(.6,1.,1.),f);
 if(uPalette==2)base=mix(vec3(.8,.02,.005),vec3(1.,.75,.12),f);
 if(uPalette==3)base=mix(vec3(.4,.04,.85),vec3(.03,1.,.5),f);
 if(uPalette==4)base=vec3(.92,.95,1.);
 if(uPalette==5)base=mix(vec3(.05,.28,.78),vec3(.5,.92,1.),f*f)+vec3(.12,.1,0.)*pow(f,6.);
 return mix(vec3(dot(base,vec3(.2126,.7152,.0722))),base,uLookB.z);
}

// A parcel has weight (1 - d / support)^5 inside its support and zero outside.
// The surface is sum = 1. A lone drop keeps its exact radius, and a disappearing
// neighbour has zero slope. Cache the quadratic for each vertical ray once.
const float SUPPORT = ${root.VizCore.FSIM_GLOBS_SUPPORT};
const float PLATE = 0.24;
const float WET = 0.017;
// Most of a magnetic peak grows towards the viewer. Limit sideways growth
// to keep the tip attached as it passes the silhouette.
const float AXIAL = .76;
vec4 profile[64]; // closest z, z coefficient, squared perpendicular distance, transverse radius
int count;

float field(float z) {
 float sum = 0.;
 for(int i=0; i<64; i++){
  if(i>=count) break;
  vec4 q = profile[i];
  float dz = z - q.x;
  float w = max(0., 1. + (q.w - sqrt(q.z + q.y*dz*dz)) / SUPPORT);
  float w2 = w*w;
  sum += w2*w2*w;
 }
 return SUPPORT*(1. - pow(sum, .2));
}

float meniscus(float a, float b) {
 float h = max(WET - abs(a-b), 0.);
 return max(a,b) + h*h*(.25/WET);
}

// Three waves 120 degrees apart give a hexagonal array of magnetic peaks.
// Return height and its xy gradient. The peaks deform the fluid before it
// meets the walls so a pulse cannot punch through the glass.
vec3 magnetic(vec2 p){
 if(uLook.z<.02) return vec3(0.);
 const vec3 dx=vec3(1.,-.5,-.5)*105.;
 const vec3 dy=vec3(0.,.8660254,-.8660254)*105.;
 vec2 shift=.006*vec2(sin(uLook.w*1.6),cos(uLook.w*1.1));
 vec3 phase=dx*(p.x+shift.x)+dy*(p.y+shift.y);
 float h=clamp((dot(cos(phase),vec3(1.))+1.5)/4.5,0.,1.);
 vec2 dh=-vec2(dot(sin(phase),dx),dot(sin(phase),dy))/4.5;
 float tip=sqrt(1.015-h);
 return .022*uLook.z*vec3(h*(1.-tip)-.16,dh*(1.-tip+.5*h/tip));
}

// A pad bends the magnetic field over the moving body. The same height
// changes the ray intersection, its silhouette and the lighting normal.
// Bend the density field in the plane of the glass as well as in depth.
// Angular lobes taper toward the tips. Each active pad has its own profile.
vec2 spines(vec2 xy){
 vec2 q=xy-uCentre;
 float r=length(q), a=atan(q.y,q.x+.000001), lift=0.;
 for(int j=0;j<16;j++){
  vec3 spec=uNeedle[j].xyz;
  if(spec.x<.003) break;
  int i=int(spec.z);
  float w=spec.x,t=spec.y, f=12., phase=0., power=2.4, amp=.61;
  if(i==1){f=29.;power=4.2;amp=.73;}
  if(i==2){f=6.;power=1.4;amp=.92;}
  if(i==3){f=9.;phase=6.*r;power=3.;amp=.76;}
  if(i==4){f=16.;power=5.;amp=1.2;}
  if(i==5){f=10.;amp=.5+.42*sin(12.*t+1.);}
  if(i==6){f=9.;phase=21.*r-5.*t;amp=.94;}
  if(i==7){f=18.;amp=.13+.98*pow(.5+.5*cos(a-5.*t),3.);}
  if(i==8){f=11.;phase=1.9*sin(19.*r-6.*t+3.*a);amp=.96;power=1.4;}
  if(i==9){f=14.;amp=.29;phase=2.*t;}
  if(i==10){f=22.;amp=.45+.39*cos(t*9.-3.*a);power=6.;}
  if(i==11){f=17.;phase=floor(t*11.)+floor(a*16.);}
  if(i==12){f=7.;phase=1.5*sin(14.*a+9.*r+2.*t);amp=.84;}
  if(i==13){amp=1.05*smoothstep(-.2,.72,cos(a));}
  if(i==14){f=34.;power=2.;amp=.22+.17*sin(t*5.);}
  if(i==15){f=16.;amp=.94*smoothstep(.47,.91,sin(a));}
  float k=.5+.5*cos(f*a+phase);
  lift+=w*amp*(pow(k,power)-.125);
 }
 return uCentre+q/(1.+clamp(lift*fxWeight,-.22,1.32)*smoothstep(.018,.085,r));
}

float relief(vec2 q){
 float a=atan(q.y,q.x+.000001), r=length(q), h=0.;
 for(int j=0;j<16;j++){
  vec3 spec=uNeedle[j].xyz;
  if(spec.x<.003) break;
  int i=int(spec.z);
  float w=spec.x,t=spec.y;
  vec2 p=q;
  float pitch=.080, power=2.6, amp=.062;
  if(i==1){pitch=.044;power=4.5;amp=.055;}
  if(i==2){pitch=.145;power=1.55;amp=.103;}
  if(i==3){p=mat2(.86,-.5,.5,.86)*q;p.x*=1.8;p.y*=.55;power=1.25;amp=.076;}
  if(i==4){h+=.092*w*pow(.5+.5*cos(16.*a),5.)*smoothstep(.01,.15,r);continue;}
  if(i==5){amp*=.9+.78*sin(12.*t+1.);}
  if(i==6){float b=7.*r+t*1.6;p=mat2(cos(b),-sin(b),sin(b),cos(b))*q;}
  if(i==7)amp*=.15+1.65*pow(.5+.5*cos(a-5.*t),3.);
  if(i==8){p+=.018*vec2(sin(28.*q.y+5.*t),cos(19.*q.x-4.*t));amp=.084;power=3.4;}
  if(i==9){h+=.051*w*pow(.5+.5*cos(102.*r-6.*t),2.)*(.62+.38*cos(15.*a));continue;}
  if(i==10){p.y+=t*.24;p.x*=1.6;power=5.;amp=.078;}
  if(i==11){p.x+=.036*sin(floor(q.y*68.)*11.+floor(12.*t));pitch=.062;}
  if(i==12){float b=a*7.+r*14.;h+=.074*w*pow(.5+.5*cos(b+2.4*sin(b-24.*r)),2.)*smoothstep(.02,.11,r);continue;}
  if(i==13)amp*=1.6*smoothstep(-.05,.08,q.x);
  if(i==14){pitch=.037;power=2.;amp=.035*(1.+.7*sin(t*5.));}
  if(i==15){float k=smoothstep(-.01,.12,q.y);h+=w*k*.11*pow(.5+.5*cos(108.*q.x),2.);continue;}
  vec2 v=p*(6.283185/pitch);
  float f=(cos(v.x)+2.*cos(.5*v.x)*cos(.866025*v.y)+1.5)/4.5;
  h+=amp*w*pow(max(0.,1.-sqrt(max(0.,1.-f))),power*.68);
 }
 return .115*(1.-exp(-h/.115));
}
vec3 peaks(vec2 xy,float px){
 vec3 peak=magnetic(xy);
 if(uStyle.w<.003 || fxWeight<.001) return peak;
 vec2 q=xy-uCentre;
 float e=max(.00045,px*.6), h=relief(q);
 vec2 slope=vec2(relief(q+vec2(e,0.))-relief(q-vec2(e,0.)),
                 relief(q+vec2(0.,e))-relief(q-vec2(0.,e)))/(2.*e);
 return peak+fxWeight*vec3(h,slope);
}

vec3 finishLiquid(vec3 c,vec3 p,vec3 n,bool backlit){
 vec3 dye=pal(uLookB.y+.23*n.x-.18*n.y+p.z);
 float edge=1.-max(0.,n.z);
 // Colour can tint black oil without turning the diffuser into a light show.
 vec3 base=mix(c, mix(c,dye,.58),clamp(uLight.z,0.,1.));
 base=mix(base,uTint.rgb*(.32+.68*edge)+c*.62,uTint.w);
 base=mix(base,vec3(1.)-base,clamp(uLight.y,0.,1.));
 float glow=uStyle.y*(.3+1.35*max(0.,n.z))+uStyle.z*pow(.5+.5*cos(p.x*104.+p.y*78.+uLook.w*26.),6.);
 base+=glow*(vec3(.18,.42,.78)+dye*.8);
 float band=1.-smoothstep(.02,.085,abs(p.y-uCentre.y-.18*uBeat.x));
 base+=band*uBeat.y*vec3(.39,.82,1.);
 base=mix(base,vec3(.42,.84,1.)*(.58+.65*edge)+base*.58,clamp(uStyle.x,0.,1.));
 base=base*uLight.w+vec3(1.,.91,.81)*uLight.x*(.38+.62*edge);
 return mix(c,base,fxWeight);
}

// Exact gradient of the same field. Smooth glass contact, including around obstacles.
vec3 normalAt(vec3 p, float wall, vec3 spike, vec2 xy, mat2 warp) {
 vec3 grad = vec3(0.);
 float sum = 0.;
 for(int i=0; i<64; i++){
  if(i>=uCount) break;
  vec4 A=uBA[i], B=uBB[i];
  vec3 d=p-A.xyz;
  d.z-=AXIAL*spike.x;
  float k=1.-1./(B.w*B.w*B.w);
  vec3 g=d-B.xyz*(k*dot(d,B.xyz));
  float len=sqrt(max(dot(d,g),1e-12));
  float w=max(0.,1.+(A.w*inversesqrt(B.w)-len)/SUPPORT);
  float w4=w*w*w*w;
  grad+=g*(w4/len);
  sum+=w4*w;
 }
 float a=pow(max(sum,.00001),.2);
 grad/=a*a*a*a;
 float f=SUPPORT*(1.-a)-(1.-AXIAL)*spike.x;
 grad.xy=transpose(warp)*grad.xy;
 grad.xy-=spike.yz*(1.-AXIAL+AXIAL*grad.z);
 if(wall>f-WET) grad=mix(grad, vec3(phiN(xy),0.), clamp(.5+.5*(wall-f)/WET,0.,1.));
 f=meniscus(f,wall);
 grad=mix(grad,vec3(0.,0.,sign(p.z)),clamp(.5+.5*(abs(p.z)-PLATE-f)/WET,0.,1.));
 return grad/max(length(grad),.00001);
}

// Occlusion from neighbouring lobes along a short segment above the surface.
float clearance(vec3 p, vec3 n, vec3 ray, float wall){
 float blocked=0.;
 vec3 probe=p+.048*n;
 float sum=0.;
 for(int i=0;i<64;i++){
  if(i>=uCount) break;
  vec4 A=uBA[i], B=uBB[i];
  // A neighbouring drop occludes the reflected softbox and the bright
  // background. Fade in beyond the local skin to avoid self-shadowing.
  vec3 offset=A.xyz-p;
  float t=dot(offset,ray);
  vec3 closest=offset-ray*t;
  float radius=A.w+.026;
  float occ=max(0.,1.-dot(closest,closest)/(radius*radius));
  blocked+=occ*occ*smoothstep(.018,.065,t);
  vec3 d=probe-A.xyz;
  float axis=dot(d,B.xyz);
  float r=sqrt(max(0.,dot(d,d)-axis*axis*(1.-1./(B.w*B.w*B.w))));
  float w=max(0.,1.+(A.w*inversesqrt(B.w)-r)/SUPPORT);
  sum+=w*w*w*w*w;
 }
 return (.08+.92*exp(-2.5*blocked))*smoothstep(-.014,.043,SUPPORT*(1.-pow(sum,.2))) * (.68+.32*smoothstep(-.001,.025,-wall));
}

// A large diffusion panel, a pair of strip lights and the chamber behind
// the subject. The shapes belong to the studio, so they curve with the normal.
float lightBox(vec3 ray, vec3 axis, vec2 size, float tilt, float blur){
 vec3 x=normalize(cross(vec3(0.,1.,0.),axis)), y=cross(axis,x);
 vec2 p=vec2(dot(ray,x),dot(ray,y));
 p=mat2(cos(tilt),-sin(tilt),sin(tilt),cos(tilt))*p;
 float z=dot(ray,axis);
 vec2 d=abs(p)-size*z;
 float dist=length(max(d,0.))+min(max(d.x,d.y),0.);
 return smoothstep(0.,.1,z)*(1.-smoothstep(-blur,blur,dist));
}

vec3 liquid(vec3 p, vec3 N, vec3 V, vec3 r, float ao, bool backlit, float gloss, float px){
 float nv=clamp(dot(N,V),0.,1.);
 float fres=pow(1.-nv,4.);
 float blur=.027+.115*pow(1.-clamp(gloss/1.5,0.,1.),2.)+min(.16,px*(14.+uLook.z*34.));
 vec3 key=normalize(vec3(-.56,.76,.48));
 float panel=lightBox(r,key,vec2(.62,.156),-.36,blur);
 float rail=lightBox(r,normalize(vec3(-.61,.47,.66)),vec2(.48,.018),-.36,blur*.68);
 // A fabric diffuser is brightest near its centre and falls off at the ends.
 float keyLight=panel*(.6+.52*smoothstep(.85,.995,dot(key,r)))+.40*rail;
 float edge=lightBox(r,normalize(vec3(.97,.16,-.31)),vec2(.083,.91),.31,blur*.8);
 float kick=lightBox(r,normalize(vec3(-.78,-.43,-.48)),vec2(.34,.050),-.75,blur*.75);
 float sky=smoothstep(-.12,.92,r.y+.15*r.x);
 float glow=pow(max(0.,dot(key,r)),9.);
 float rim=smoothstep(.25,.96,-r.z);
 float soft=lightBox(r,normalize(vec3(.58,-.52,.7)),vec2(.79,.29),-.32,.31);
 vec3 spec=vec3(1.,.99,.96)*keyLight*(1.1+.4*glow)
          + uGliC*(edge*(.58+.4*r.y)+glow*.31) + vec3(1.,.84,.66)*kick*.76;
 float exposed=gloss*mix(.12,1.,ao);
 if(backlit){
  float ink=clamp(uLookB.x,.25,2.5);
  vec3 oil=uFluC*(.38/ink);
  vec3 env=uGliC*(.16*sky+.105*soft) + uWinC*rim*(.16+.59*fres);
  vec3 c=oil*(.45+.55*ao)+exposed*(env+spec);
  return 1.-exp(-c*(1.+.9*c));
 }
 // Tinted mirror reflection for the unlit stage, with the selected palette.
 vec3 tint=themeCol(uLookB.y+.21*r.y+.10*r.x+.34*(1.-nv)+.30*p.z);
 vec3 body=tint*(.075+.79*sky+.42*soft+.60*rim+1.25*fres);
 vec3 enamel=mix(tint,vec3(1.),.68);
 return uLookB.w*(body*(.18+.82*ao)+exposed*(spec*enamel*2.12+rim*enamel*.17));
}

// Bevels and a recessed diffuser follow the same signed distance as the liquid.
float band(float x,float radius){ float t=x/radius; return exp(-t*t); }
vec3 chamber(vec2 pos, float d, float px, bool backlit, float shadow){
 vec2 q=pos-.5;
 vec2 n=abs(d)<.028 ? phiN(pos) : vec2(0.);
 float light=dot(n,vec2(-.6,.8))*(1.-smoothstep(.013,.028,abs(d)));
 float top=dot(q,vec2(-.48,.88));
 float depth=clamp(-d,0.,1.);
 float recess=exp(-depth*28.);
 float grain=fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))))-.5;
 vec3 plate, housing;
 if(backlit){
  plate=mix(uWinC,vec3(.97,.98,1.),.46);
  plate*=1.045+.122*top-.34*dot(q,q)-(.16+.09*light)*recess;
  plate+=vec3(.08,.088,.084)*band(d+.009,.0045);
  plate*=exp(-vec3(.5,.42,.345)*shadow);
  housing=mix(uPanC,vec3(.79,.8,.83),.90)*(.98+.12*top-.09*dot(q,q));
  housing+=.012*grain;
 }else{
  plate=vec3(.014,.018,.034)*(1.22+.46*top-.68*dot(q,q)+.58*recess);
  housing=vec3(.006,.008,.016);
 }
 float x=max(d,0.);
 vec3 metal=mix(vec3(.25,.29,.34),vec3(.88,.90,.93),.5+.43*light);
 metal+=vec3(.4,.39,.36)*band(x-.004,.0025)-.28*band(x-.009,.002);
 metal+=.32*band(x-.013,.0025)-.34*band(x,.0018);
 metal*=backlit?vec3(1.):vec3(.085,.12,.21);
 housing*=1.-.22*exp(-max(0.,x-.014)*63.);
 housing=mix(metal,housing,smoothstep(.014-px,.014+px,x));
 return mix(plate,housing,smoothstep(-px*.62,px*.62,d))+.004*grain;
}

void main(){
 vec2 uv=gl_FragCoord.xy/uRes;
 float R=max(uWin.z,.001);
 vec2 xy=.5+(uv*2.-1.-uWin.xy)*vec2(uWin.w,1.)*(.5/R);
 float px=1./(uRes.y*R);
 float d=phi(xy);
 fxWeight=uFocus.z>0.?1.-smoothstep(uFocus.z*(1.-max(.001,uFocus.w)),uFocus.z,length(xy-uFocus.xy)):1.;
 bool backlit=uLook.x>.5;
 vec2 sampleXY=xy;
 mat2 warp=mat2(1.);
 if(uStyle.w>.002 && d<0. && fxWeight>0.){
  sampleXY=spines(xy);
  vec2 e=vec2(px*.52,0.);
  warp=mat2(spines(xy+e)-spines(xy-e),spines(xy+e.yx)-spines(xy-e.yx))/(2.*e.x);
 }
 float gloss=clamp(uLook.y,.2,1.6);
 // Look squarely through the glass so surfaces at different depths share
 // the exact touch and obstacle coordinates. Project each ellipsoid once.
 count=0;
 float upper=-1., lower=1., shadow=0.;
 if(d<0. && all(greaterThanEqual(sampleXY,uBMin.xy)) && all(lessThanEqual(sampleXY,uBMax.xy))){
  for(int i=0;i<64;i++){
   if(i>=uCount) break;
   vec4 A=uBA[i], B=uBB[i];
   vec2 dp=sampleXY-A.xy;
   float gap=PLATE+A.z;
   if(backlit){
    vec2 sc=dp-vec2(.093,-.122)*gap;
    float rad=A.w*1.68+.155*gap;
    float w=max(0.,1.-dot(sc,sc)/(rad*rad));
    shadow+=w*w*(A.w/rad)*1.5;
   }
   float k=1.-1./(B.w*B.w*B.w);
   float axis=dot(dp,B.xy);
   float a=1.-k*B.z*B.z;
   float z=A.z+axis*k*B.z/a;
   float perp=max(0.,dot(dp,dp)-k*axis*axis/a);
   float r=A.w*inversesqrt(B.w);
   float span=(r+SUPPORT)*(r+SUPPORT)-perp;
   if(span>0.){
    float dz=sqrt(span/a);
    upper=max(upper,z+dz); lower=min(lower,z);
    profile[count++]=vec4(z,a,perp,r);
   }
  }
 }
 vec3 bg=chamber(xy,d,px,backlit,1.-exp(-shadow));
 vec3 col=bg;
 float mask=0.;
 if(count>0){
  float wall=min(d+.002,0.);
  vec3 spike=peaks(xy,px);
  float z=min(upper+AXIAL*spike.x,PLATE+.018);
  lower+=AXIAL*spike.x;
  float best=1., at=z, last=z, prev=1.;
  for(int j=0;j<80;j++){
   float dist=meniscus(meniscus(field(z-AXIAL*spike.x)-(1.-AXIAL)*spike.x,wall),abs(z)-PLATE);
   if(dist<best){ best=dist; at=z; }
   if(dist<.00005){
    // Interpolate a crossing after the minimum step. A grazing near-miss
    // must leave enough steps to resolve a second lobe behind the first.
    if(dist<0.) at=mix(z,last,-dist/(prev-dist));
    break;
   }
   if(z<lower) break;
   last=z; prev=dist;
   z-=max(dist*.65,.0055);
  }
  if(best<px){
   vec3 p=vec3(sampleXY,at);
   vec3 N=normalAt(p,wall,spike,xy,warp);
   if(uStyle.x>.002){
    vec3 facets=floor(N*4.+.5)/4.;
    N=normalize(mix(N,facets,min(1.,uStyle.x*fxWeight)));
   }
   vec3 view=normalize(vec3((.5-p.xy)*.42,1.));
   vec3 ray=reflect(-view,N);
   float ao=clearance(p,N,ray,wall);
   float edge=best-(best<.00005 ? .045*N.z*N.z : .0014*abs(N.z));
   float cover=1.-smoothstep(-px*.60,px*.60,edge);
   cover*=1.-smoothstep(-px*.65,px*.65,d+.002);
   mask=cover;
   col=mix(bg,finishLiquid(liquid(p,N,view,ray,ao,backlit,gloss,px),p,N,backlit),cover);
  }
 }
 o=vec4(col,mask);
}`

  function create(gl, G) {
    const prog = G.prog(gl, G.QUAD_VS, GLOBS_FS)
    return {
      draw(targetFbo, w, h, data) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, targetFbo)
        gl.viewport(0, 0, w, h)
        gl.disable(gl.BLEND)
        gl.disable(gl.DEPTH_TEST)
        gl.useProgram(prog.p)
        const u = prog.u
        gl.uniform2f(u.uRes, w, h)
        gl.uniform4f(u.uWin, 0, data.cy, data.winR, w / Math.max(1, h))
        gl.uniform4fv(u.uCt, data.geoPack.subarray(0, 4))
        gl.uniform4fv(u.uOb, data.geoPack.subarray(4))
        gl.uniform4fv(u.uBA, data.packA)
        gl.uniform4fv(u.uBB, data.packB)
        gl.uniform1i(u.uCount, data.count)
        const e = data.effects
        gl.uniform4fv(u.uNeedle, e.needles)
        gl.uniform2fv(u.uCentre, e.centre)
        gl.uniform4fv(u.uLight, data.light)
        gl.uniform4fv(u.uBeat, data.band)
        gl.uniform4fv(u.uTint, data.tint)
        gl.uniform4f(u.uStyle, e.ice, e.glow, e.flies, e.spike)
        const f = data.focus
        gl.uniform4f(u.uFocus, f[33], f[34], f[32] > .5 ? f[35] : 0, f[36])
        gl.uniform4fv(u.uBMin, data.bMin)
        gl.uniform4fv(u.uBMax, data.bMax)
        gl.uniform4f(u.uLook, data.backlit ? 1 : 0, data.gloss, data.spikes, data.time)
        gl.uniform4f(u.uLookB, data.ink, data.hue, data.sat, data.bright)
        gl.uniform3fv(u.uWinC, data.look.win)
        gl.uniform3fv(u.uPanC, data.look.panel)
        gl.uniform3fv(u.uFluC, data.look.fluid)
        gl.uniform3fv(u.uGliC, data.look.glint)
        gl.uniform1i(u.uPalette, data.paletteIndex)
        gl.drawArrays(gl.TRIANGLES, 0, 3)
      },
      dispose() {
        gl.deleteProgram(prog.p)
      }
    }
  }

  root.VizFerroGlobsGL = { create, GLOBS_FS }
})(window)
