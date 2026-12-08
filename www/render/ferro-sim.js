/* 2026-11-28 (v0.18.0, task-1308) Ferro Sim on the GPU: the points ARE the fluid particles.
 * Built from AGENTS/dev/visualizer-lab/docs/2026-11-28 ferro-sim-design.md (bake-off round 3, Claude Fable 5.2,
 * with Eco's marked changes). Per substep (design §Neighbours, "3–4 passes, independent of neighbour count"):
 *   1. SPLAT: every particle is drawn as 4 additive GL_POINTS into a 256² grid (cloud-in-cell weights):
 *      R = mass, GB = momentum. RGBA16F (blendable; Eco change: no EXT_float_blend needed).
 *   2. BLUR ×2 (separable Gaussian, H then V): R = density c (narrow), GB = momentum (narrow), A = density (wide).
 *   3. UPDATE: each particle samples the grid and its finite differences for pressure (one-sided + near
 *      repulsion), surface tension (σκn), cohesion (γ∇ of the wide density), PIC viscosity (toward the grid
 *      velocity), field-gated spike repulsion (band-pass density), reduced gravity, carrier drag (implicit,
 *      stronger at the surface), two dipole magnets, the extra forces, then symplectic Euler and the round wall.
 * State: pos (xy, s_i, ρ/ρ0), vel (xy, surface, spot weight), aux (inward normal xy, surface, s_i).
 * The pure half (parameters, magnet envelopes, uniform pack) is core/ferro-sim.js. */
(function (root) {
  'use strict'
  // v0.20.0 (task-1315): the container as ONE signed distance φ (sim units; ≤ 0 = free space) = max(container,
  // −obstacles). uCt = (0 round / 1 rounded box, half x (round: radius), half y, corner); uOb[2i], uOb[2i+1] =
  // obstacle i: circle (0, x, y, r) · rotated box (1, x, y, angle)(hw, hh, round) · triangle (2, ax, ay, bx)(by, cx,
  // cy); type −1 ends the list. Packed by core fsimGeoPack. Shared by the splat (ghost density) and the update (wall).
  const SDF = `
uniform vec4 uCt;uniform vec4 uOb[16];
float sdBoxR(vec2 p,vec2 b,float r){vec2 q=abs(p)-b+r;return length(max(q,0.))+min(max(q.x,q.y),0.)-r;}
float sdTri(vec2 p,vec2 p0,vec2 p1,vec2 p2){vec2 e0=p1-p0,e1=p2-p1,e2=p0-p2,v0=p-p0,v1=p-p1,v2=p-p2;
 vec2 pq0=v0-e0*clamp(dot(v0,e0)/dot(e0,e0),0.,1.),pq1=v1-e1*clamp(dot(v1,e1)/dot(e1,e1),0.,1.),pq2=v2-e2*clamp(dot(v2,e2)/dot(e2,e2),0.,1.);
 float s=sign(e0.x*e2.y-e0.y*e2.x);vec2 d=min(min(vec2(dot(pq0,pq0),s*(v0.x*e0.y-v0.y*e0.x)),vec2(dot(pq1,pq1),s*(v1.x*e1.y-v1.y*e1.x))),vec2(dot(pq2,pq2),s*(v2.x*e2.y-v2.y*e2.x)));
 return -sqrt(d.x)*sign(d.y);}
float sdOb(int i,vec2 p){vec4 A=uOb[2*i],B=uOb[2*i+1];
 if(A.x<.5)return length(p-A.yz)-A.w;
 if(A.x<1.5){vec2 d=p-A.yz;float c=cos(A.w),s=sin(A.w);return sdBoxR(vec2(d.x*c+d.y*s,-d.x*s+d.y*c),B.xy,B.z);}
 return sdTri(p,A.yz,vec2(A.w,B.x),B.yz);}
float phi(vec2 p){float d=uCt.x<.5?length(p-.5)-uCt.y:sdBoxR(p-.5,uCt.yz,uCt.w);
 for(int i=0;i<8;i++){if(uOb[2*i].x<-.5)break;d=max(d,-sdOb(i,p));}return d;}
// outward normal (direction of rising φ); the round window without obstacles keeps the exact radial one
vec2 phiN(vec2 p){if(uCt.x<.5&&uOb[0].x<-.5){vec2 c=p-.5;return c/(length(c)+1e-6);}
 const float e=.001;vec2 g=vec2(phi(p+vec2(e,0.))-phi(p-vec2(e,0.)),phi(p+vec2(0.,e))-phi(p-vec2(0.,e)));float l=length(g);return l>1e-7?g/l:vec2(0.,1.);}
`
  const SPLAT_VS = `#version 300 es
precision highp float;precision highp int;
uniform sampler2D uPos,uVel;uniform ivec2 uDim,uGd;uniform vec2 uGo;
out vec3 vM;${SDF}
// 8 vertices a particle: 4 cloud-in-cell corners for it, 4 for its mirror image across the wall (v0.20.0: the
// nearest boundary of φ: the container or an obstacle) when it is within .04 Wh of it (ghost density: near the wall
// the particles see full density, so they neither pile onto the wall nor get kicked off it; deviation from the
// design, which projects only).
void main(){
 int pid=gl_VertexID>>3,c=gl_VertexID&3;bool mir=(gl_VertexID&4)!=0;ivec2 ij=ivec2(pid%uDim.x,pid/uDim.x);
 vec2 x=texelFetch(uPos,ij,0).xy,v=texelFetch(uVel,ij,0).xy;float m=1.;
 if(mir){float gap=-(phi(x)+.004);m=smoothstep(.04,.01,gap);if(m>0.){vec2 nn=phiN(x);x+=nn*(gap+max(gap,0.));v-=2.*dot(v,nn)*nn;}}
 vec2 p=(x-uGo)*256.-.5,b=floor(p),f=p-b,o=vec2(float(c&1),float(c>>1));
 float w=(o.x>.5?f.x:1.-f.x)*(o.y>.5?f.y:1.-f.y)*m;
 vM=vec3(w,w*v);
 gl_Position=vec4((b+o+.5)/vec2(uGd)*2.-1.,0.,1.);gl_PointSize=1.;
}`
  const SPLAT_FS = `#version 300 es
precision highp float;precision highp int;in vec3 vM;out vec4 o;void main(){o=vec4(vM,0.);}`
  // Separable blur with two widths at once; zero outside the grid (the cell wall keeps the fluid inside anyway).
  const BLUR_FS = `#version 300 es
precision highp float;precision highp int;uniform sampler2D uSrc;uniform ivec2 uDir,uGd;uniform float uSn,uSw,uFirst;out vec4 o;
void main(){
 ivec2 ij=ivec2(gl_FragCoord.xy);vec3 n=vec3(0.);float w=0.,sn=0.,sw=0.;
 for(int k=-10;k<=10;k++){ivec2 q=ij+uDir*k;float fk=float(k),gn=exp(-fk*fk/(2.*uSn*uSn)),gw=exp(-fk*fk/(2.*uSw*uSw));sn+=gn;sw+=gw;
  if(q.x<0||q.y<0||q.x>=uGd.x||q.y>=uGd.y)continue;vec4 s=texelFetch(uSrc,q,0);n+=s.rgb*gn;w+=(uFirst>.5?s.r:s.a)*gw;}
 o=vec4(n/sn,w/sw);
}`
  const UPDATE_FS = `#version 300 es
precision highp float;precision highp int;
uniform sampler2D uPos,uVel,uGrid;uniform vec2 uGo,uGs;uniform vec4 uS[12];uniform vec4 uMg[8];uniform float uMk[8];uniform float uFc,uDt,uT;
layout(location=0) out vec4 oPos;layout(location=1) out vec4 oVel;layout(location=2) out vec4 oAux;${SDF}
const float E=1./256.,H=.008;
float r0;
// v0.20.1: sim coords → the grid's texture coords (the grid covers uGo .. uGo + its size / 256; Round: the unit square)
vec2 gu(vec2 q){return (q-uGo)*uGs;}
float D(vec2 q){return texture(uGrid,gu(q)).r/r0;}
float Wd(vec2 q){return texture(uGrid,gu(q)).a/r0;}
// Pressure in two scales (deviation: the design samples one density): the bulk term on the smooth density (wide
// blur, so particle noise does not shake the fluid), the near repulsion on the fine density (no clumps).
float Pb(vec2 q){float r=mix(D(q),Wd(q),uS[10].y);return uS[0].z*max(r-1.,0.);}
float Pn(vec2 q){float r=D(q);return uS[10].z*pow(max(r-uS[10].w,0.),2.);}
vec2 gD(vec2 q,float e){return vec2(D(q+vec2(e,0.))-D(q-vec2(e,0.)),D(q+vec2(0.,e))-D(q-vec2(0.,e)))/(2.*e);}
vec2 gW(vec2 q,float e){return vec2(Wd(q+vec2(e,0.))-Wd(q-vec2(e,0.)),Wd(q+vec2(0.,e))-Wd(q-vec2(0.,e)))/(2.*e);}
vec2 nh(vec2 q){vec2 g=gW(q,2.*E);float l=length(g);return l>6.?g/l:vec2(0.);}
// Design force 6: soft dipole-gradient kernel (peaks at r = d/2), or Eco's physical option (1/r⁷, same peak).
float kern(float r,float d,float mode){if(mode<.5)return r*d*d*d*d/pow(r*r+d*d,2.5);float pk=(d/sqrt(7.))/pow(8./7.*d*d,4.);return .28622*(r/pow(r*r+d*d,4.))/pk;}
vec2 magnet(vec2 x,vec2 pm,float As,float s,float d,float mode,inout float si){
 vec2 Dv=pm-x;float r=length(Dv)+1e-5,k=kern(r,d,mode);si+=s*kern(r,d,0.)/.28622;
 return Dv/r*As*(mode<.5?1.:s)*k;}
vec2 clampL(vec2 v,float m){float l=length(v);return l>m?v*(m/l):v;}
// v0.20.0 the finger / pull-pad profile (core fingerKernel): ~1 right under the finger, then L/(L+r) (L = uMk[i])
float fk(float r,float L){return r*inversesqrt(r*r+uFc*uFc)*L/(L+r);}
void main(){
 ivec2 ij=ivec2(gl_FragCoord.xy);vec4 P=texelFetch(uPos,ij,0),V=texelFetch(uVel,ij,0);
 vec2 x=P.xy,v=V.xy;r0=uS[7].x;float dt=uDt;
 vec4 G0=texture(uGrid,gu(x));float rh=G0.r/r0,ri=1./max(rh,.5);
 // 3. pressure: one-sided (no tensile pull) + the near-repulsion term
 float ep=mix(1.5,3.,uS[10].y)*E,en=1.5*E;
 vec2 a=-vec2(Pb(x+vec2(ep,0.))-Pb(x-vec2(ep,0.)),Pb(x+vec2(0.,ep))-Pb(x-vec2(0.,ep)))/(2.*ep)*ri
       -vec2(Pn(x+vec2(en,0.))-Pn(x-vec2(en,0.)),Pn(x+vec2(0.,en))-Pn(x-vec2(0.,en)))/(2.*en)*ri;
 // surface: n = ∇c (inward) on the smooth density c (σ = 4 cells), surf = 0 inside … 1 on the interface
 vec2 n=gW(x,2.*E);float surf=clamp(length(n)*.045,0.,1.);
 // 4. surface tension σκn/ρ, κ = −∇·(n/|n|), |κ| ≤ 1/h; cohesion γ·∇(wide c) on surface particles
 float e2=3.*E,kap=-((nh(x+vec2(e2,0.)).x-nh(x-vec2(e2,0.)).x)+(nh(x+vec2(0.,e2)).y-nh(x-vec2(0.,e2)).y))/(2.*e2);
 kap=clamp(kap,-1./H,1./H);
 float sg0=smoothstep(.25,.6,surf);
 a+=uS[0].w*kap*n*ri*sg0;
 a+=uS[1].x*(4.*E)*n*sg0;
 // 1. reduced gravity (buoyancy-corrected) in its direction (tilt / flip)
 a+=uS[4].xy*uS[0].x;
 // 6 + 7. the magnets; si = local field strength (spike gating, render)
 float si=0.;
 a+=magnet(x,uS[2].xy,uS[1].z,uS[9].y,uS[1].w,uS[3].w,si);
 a+=magnet(x,uS[2].zw,uS[3].x,uS[9].z,uS[1].w,uS[3].w,si);
 // v0.19.0: up to 8 more points (fingers, Ferro pull pads, Ferro FX): vec4 (x, y, signed A·s, s); s = 0 = unused
 // (v0.20.0: uMk[i] > 0 = a finger or pull pad, with the finger profile; 0 = the soft dipole kernel)
 for(int i=0;i<8;i++){vec4 m=uMg[i];if(m.w>0.){float L=uMk[i];if(L>0.){vec2 Dv=m.xy-x;float r=length(Dv)+1e-5,k=fk(r,L);a+=Dv/r*m.z*k;si+=m.w*k;}else a+=magnet(x,m.xy,m.z,m.w,uS[1].w,uS[3].w,si);}}
 // 8. spikes: magnetised neighbours repel in the plane → band-pass density gradient, gated by s_i > .3
 // (v0.19.0 Spikes: uS[11].x = a field floor, so the burst bristles the whole surface, not only near a magnet)
 si=max(si,uS[11].x);
 float sg=smoothstep(.3,.5,si);
 a-=uS[3].y*si*si*sg*(uS[3].z/.04)*.2*(gD(x,E)-gW(x,2.*E));
 // Extra forces (design "Other forces"), localised by the Effect spot (weight sw)
 vec2 c=uS[6].xy,dc=x-c;float R=max(uS[6].w,.02),fall=exp(-dot(dc,dc)/(R*R)),dl=length(dc)+1e-5;
 float sw=1.;if(uS[8].x>0.){float rr=max(uS[8].w,1e-3);sw=1.-smoothstep(rr*(1.-clamp(uS[9].x,0.,1.)),rr+1e-4,length(x-uS[8].yz));}
 vec2 ex=uS[5].x*vec2(-dc.y,dc.x)*fall                          // swirl (rotating field)
  +uS[6].z*(-dc/(dl+.03))*fall                                   // pull (+) / push (−)
  +uS[5].z*sin(6.2832*dl/.15-6.2832*2.5*uT)*(dc/dl)*exp(-dl/.5)  // pressure wave
  +uS[4].zw;                                                     // shake
 a+=ex*sw;
 a=clampL(a,150.);
 // carrier: curl-noise current (stream function ψ; u = (∂ψ/∂y, −∂ψ/∂x)), acting through the drag
 vec2 u=vec2(0.);
 if(uS[5].y>0.){float t=uT;
  float px=6.1*x.x+1.3*t,py=5.3*x.y-.9*t,q=9.7*x.x-1.7*x.y+1.1*t+2.;
  // ψ = sin(px)cos(py) + .6 sin(q); g = ∇ψ
  vec2 g=vec2(6.1*cos(px)*cos(py)+.6*9.7*cos(q),-5.3*sin(px)*sin(py)-.6*1.7*cos(q));
  u=vec2(g.y,-g.x)/7.*uS[5].y*sw;}
 // 2 + 5. drag (stronger at the surface) and PIC viscosity, implicit: v = (v + dt(a + k_d w u + ν v̄)) / (1 + dt(k_d w + ν))
 vec2 vb=G0.gb/max(G0.r,1e-3);float wd=uS[0].y*mix(.3,1.,surf),nv=uS[1].y;
 v=(v+dt*(a+wd*u+nv*vb))/(1.+dt*(wd+nv));
 v=clampL(v,4.);
 vec2 x0=x;x+=mix(v,vb,uS[7].z)*dt;
 // 9. the wall (v0.20.0: φ = the container and its obstacles; Round = the old circle r .496), e = .1, tangential
 // friction .2 (read as per 1/60 s), no sticking. With obstacles, three samples along the step: the first one in a
 // wall stops it there (a step is ≤ 4 Wh/s × 1/120 s = .033 Wh; the thinnest bar is .044 thick), so nothing tunnels.
 if(uOb[0].x>-.5){for(int k=1;k<=3;k++){vec2 xt=mix(x0,x,float(k)/3.);if(phi(xt)>-.004){x=xt;break;}}}
 // (up to three projections: in a corner between an obstacle and the wall one push can land in the other surface)
 float ph=phi(x)+.004;
 if(ph>0.){vec2 nn=phiN(x);for(int it=0;it<3;it++){if(ph<=0.)break;nn=phiN(x);x-=nn*ph;ph=phi(x)+.004;}float vn=dot(v,nn);if(vn>0.){v-=1.1*vn*nn;}v-=(v-dot(v,nn)*nn)*min(1.,.2*dt*60.);}
 oPos=vec4(x,si,rh);oVel=vec4(v,surf,sw);oAux=vec4(nh(x),surf,si);
}`

  function create(gl, G) {
    const f32 = !!gl.getExtension('EXT_color_buffer_float')
    const ifmt = f32 ? gl.RGBA32F : gl.RGBA16F, ftype = f32 ? gl.FLOAT : gl.HALF_FLOAT
    const pSplat = G.prog(gl, SPLAT_VS, SPLAT_FS), pBlur = G.prog(gl, G.QUAD_VS, BLUR_FS), pUpd = G.prog(gl, G.QUAD_VS, UPDATE_FS)
    // v0.20.1 (task-1328): the grid is cols × rows cells of 1/256 sim unit over the container's domain (core fsimGrid:
    // 256² for Round and any box ≤ 1 unit tall, more rows for a tall full-screen box), re-made when that changes.
    let GW = 0, GH = 0, GO = [0, 0], grid = []
    function sizeGrid(gr) {
      const d = gr && gr.dims ? gr.dims : [256, 256]; GO = gr && gr.origin ? gr.origin : [0, 0]
      if (d[0] === GW && d[1] === GH && grid.length) return
      for (const g of grid) { gl.deleteTexture(g.t); gl.deleteFramebuffer(g.f) }
      GW = d[0]; GH = d[1]
      grid = [0, 1, 2].map(() => { const t = G.tex(gl, GW, GH, gl.RGBA16F, gl.RGBA, gl.HALF_FLOAT, null, true); return { t, f: G.fbo(gl, t) } })
    }
    sizeGrid(null)
    let S = [], cur = 0, n = 0, pw = 0, ph = 0, fluidAt = -1, steps = 0
    function free() { for (const s of S) { gl.deleteTexture(s.pos); gl.deleteTexture(s.vel); gl.deleteTexture(s.aux); gl.deleteFramebuffer(s.fbo) } S = [] }
    // A round blob a little above the middle of the cell (the fluid area = fluid × the window area), seeded: it
    // starts by sinking through the carrier.
    // v0.20.0: the blob comes from core fsimSeedPositions (the same disc in Round; in Big / Obstacles a disc of the
    // fluid's share of the container, every particle in free space, none inside an obstacle).
    function seed(count, fluid, geo) {
      const d = root.VizCore.FSIM_DIMS[count] || [256, 128]; pw = d[0]; ph = d[1]; n = pw * ph
      const xy = root.VizCore.fsimSeedPositions(n, fluid, geo || null)
      const pos = new Float32Array(n * 4), vel = new Float32Array(n * 4), aux = new Float32Array(n * 4)
      for (let i = 0; i < n; i++) { pos[i * 4] = xy[i * 2]; pos[i * 4 + 1] = xy[i * 2 + 1]; pos[i * 4 + 3] = 1 }
      free()
      S = [0, 1].map(() => {
        const mk = data => G.tex(gl, pw, ph, ifmt, gl.RGBA, gl.FLOAT, data, false)
        const s = { pos: mk(pos), vel: mk(vel), aux: mk(aux) }; s.fbo = G.fbo(gl, [s.pos, s.vel, s.aux]); return s
      })
      cur = 0; fluidAt = fluid; steps = 0
    }
    const noMags = new Float32Array(32), noKinds = new Float32Array(8), roundGeo = new Float32Array(4 + 16 * 4)
    roundGeo.set([0, .5, .5, .5]); for (let i = 0; i < 8; i++) roundGeo[4 + i * 8] = -1
    let geoU = roundGeo
    const setGeo = u => { gl.uniform4fv(u.uCt, geoU.subarray(0, 4)); gl.uniform4fv(u.uOb, geoU.subarray(4)) }
    function substep(U, h, t, M, K) {
      // 1. splat
      gl.bindFramebuffer(gl.FRAMEBUFFER, grid[0].f); gl.viewport(0, 0, GW, GH)
      gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT)
      gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE)
      gl.useProgram(pSplat.p)
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, S[cur].pos); gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, S[cur].vel)
      gl.uniform1i(pSplat.u.uPos, 0); gl.uniform1i(pSplat.u.uVel, 1); gl.uniform2i(pSplat.u.uDim, pw, ph); gl.uniform2i(pSplat.u.uGd, GW, GH); gl.uniform2f(pSplat.u.uGo, GO[0], GO[1]); setGeo(pSplat.u)
      gl.drawArrays(gl.POINTS, 0, n * 8); gl.disable(gl.BLEND)
      // 2. blur H (grid0 → grid1), V (grid1 → grid2)
      gl.useProgram(pBlur.p); gl.uniform1i(pBlur.u.uSrc, 0); gl.uniform2i(pBlur.u.uGd, GW, GH); gl.uniform1f(pBlur.u.uSn, 1.5); gl.uniform1f(pBlur.u.uSw, 4)
      gl.bindFramebuffer(gl.FRAMEBUFFER, grid[1].f); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, grid[0].t)
      gl.uniform2i(pBlur.u.uDir, 1, 0); gl.uniform1f(pBlur.u.uFirst, 1); gl.drawArrays(gl.TRIANGLES, 0, 3)
      gl.bindFramebuffer(gl.FRAMEBUFFER, grid[2].f); gl.bindTexture(gl.TEXTURE_2D, grid[1].t)
      gl.uniform2i(pBlur.u.uDir, 0, 1); gl.uniform1f(pBlur.u.uFirst, 0); gl.drawArrays(gl.TRIANGLES, 0, 3)
      // 3. update (MRT: pos, vel, aux)
      gl.useProgram(pUpd.p); gl.bindFramebuffer(gl.FRAMEBUFFER, S[1 - cur].fbo); gl.viewport(0, 0, pw, ph)
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, S[cur].pos); gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, S[cur].vel)
      gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, grid[2].t)
      gl.uniform1i(pUpd.u.uPos, 0); gl.uniform1i(pUpd.u.uVel, 1); gl.uniform1i(pUpd.u.uGrid, 2); gl.uniform2f(pUpd.u.uGo, GO[0], GO[1]); gl.uniform2f(pUpd.u.uGs, 256 / GW, 256 / GH)
      gl.uniform4fv(pUpd.u.uS, U); gl.uniform4fv(pUpd.u.uMg, M || noMags); gl.uniform1fv(pUpd.u.uMk, K || noKinds); gl.uniform1f(pUpd.u.uFc, K && K.core > 0 ? K.core : .025); setGeo(pUpd.u); gl.uniform1f(pUpd.u.uDt, h); gl.uniform1f(pUpd.u.uT, t)
      gl.drawArrays(gl.TRIANGLES, 0, 3); cur = 1 - cur; steps++
      gl.activeTexture(gl.TEXTURE0)
    }
    return {
      floatState: f32,
      // dt: the frame's SIMULATED time (v0.19.0: real dt × fsim.speed); U: core/ferro-sim.js uniforms (48 floats);
      // M: the points' magnet pack (32 floats); count, fluid: reseed on change. Substeps of at most 1/rate s
      // (never larger at a lower speed: a slower sim just takes fewer or shorter substeps), at most
      // max(6, rate / 30) a frame (a slower frame runs slow).
      // v0.20.0: X = { kinds (the points' pull profiles), geo (core fsimGeometry: the container), pack (its fsimGeoPack) }
      step(dt, U, count, fluid, reset, rate = 180, M = null, X = null) {
        geoU = X && X.pack ? X.pack : roundGeo
        sizeGrid(X && X.geo ? X.geo.grid : null)
        if (!S.length || n !== count || Math.abs(fluid - fluidAt) > 1e-6 || reset) seed(count, fluid, X && X.geo)
        if (!(dt > 0)) return 0
        // v0.21.0 (task-1329): X.sub (> 0) = the quality level's most substeps a frame (core fsimQualityCaps)
        const hz = Math.max(60, rate || 180), kmax = X && X.sub > 0 ? X.sub : Math.max(6, Math.ceil(hz / 30)), k = Math.min(kmax, Math.max(1, Math.ceil(dt * hz - 1e-6))), h = Math.min(dt, kmax / hz) / k, t0 = U[23]
        gl.disable(gl.DEPTH_TEST)
        for (let i = 0; i < k; i++) substep(U, h, t0 + h * (i + 1), M, X && X.kinds)
        return k
      },
      textures() { return S.length ? { pos: S[cur].pos, vel: S[cur].vel, aux: S[cur].aux, w: pw, h: ph, n } : null },
      // Diagnostics (tools only; stalls the GPU): positions, ρ/ρ0 and the field, read back.
      // v0.21.0 (task-1329): rows (optional) = only that many rows from the middle of the state (the particles' order
      // is random, so any rows are a fair sample): the app's fluid-health sample reads 8 rows (2,048 of 32k), not all.
      read(which = 0, rows = 0) {
        if (!S.length) return null
        const r = rows > 0 ? Math.min(ph, rows) : ph, y0 = rows > 0 ? Math.max(0, (ph - r) >> 1) : 0
        const buf = new Float32Array(pw * r * 4)
        gl.bindFramebuffer(gl.FRAMEBUFFER, S[cur].fbo); gl.readBuffer(gl.COLOR_ATTACHMENT0 + which)
        gl.readPixels(0, y0, pw, r, gl.RGBA, gl.FLOAT, buf); gl.bindFramebuffer(gl.FRAMEBUFFER, null)
        return buf
      },
      steps: () => steps, grid: () => [GW, GH],
      dispose() { free(); for (const g of grid) { gl.deleteTexture(g.t); gl.deleteFramebuffer(g.f) } for (const p of [pSplat, pBlur, pUpd]) gl.deleteProgram(p.p) }
    }
  }
  root.VizFerroSimGL = { create, SDF }
})(window)
