/* 2026-12-10 Ferro Sim engine "globs": true 3D smooth-min SDF raymarched glossy liquid.
 * Renders the incompressible PBD parcels from core/ferro-globs.js using an order-independent log-sum-exp
 * smooth union SDF + smooth glass-wall & obstacle meniscus flattening (smax against phi and z glass plates).
 * Because PBD prevents parcels from crushing onto one point, the smooth-min SDF preserves exact fluid volume,
 * flattens realistically against curved glass walls and obstacles, forms crisp concave necks as globs tear apart,
 * and rounds cleanly into glossy spheres when droplets detach. */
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
out vec4 o;
${(root.VizFerroSimGL && root.VizFerroSimGL.SDF) || ''}
const float BLEND_K = 0.036;
const float Z_GLASS = 0.240;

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

float smax(float a, float b, float k){
 float h = max(k - abs(a - b), 0.0) / k;
 return max(a, b) + h * h * k * 0.25;
}

// Smooth studio + backlit circular chamber reflection environment for wet obsidian liquid.
vec3 studioEnv(vec3 R, vec3 winC, float gloss){
 float backGlow = smoothstep(0.35, -0.75, R.z);
 vec3 col = mix(vec3(0.016, 0.020, 0.030), winC * 0.94, backGlow * 0.74);
 vec3 Lbox = normalize(vec3(-0.46, 0.62, 0.63));
 float box = smoothstep(0.66, 0.96, dot(R, Lbox));
 col += vec3(0.96, 0.98, 1.0) * box * 0.60 * gloss;
 vec3 Lrim = normalize(vec3(0.58, -0.42, -0.69));
 float rim = smoothstep(0.55, 0.95, dot(R, Lrim));
 col += winC * rim * 0.42 * gloss;
 return col;
}

// Lipschitz-safe volume-preserving oriented ellipsoid SDF.
float sdBlob(vec3 p, vec4 A, vec4 B){
 vec3 d = p - A.xyz;
 float st = B.w;
 float dp = dot(d, B.xyz);
 float invSt = 1.0 / st;
 float sPerp = sqrt(st);
 vec3 q = (d - dp * B.xyz) * sPerp + (dp * invSt) * B.xyz;
 return (length(q) - A.w) / sPerp;
}

// Order-independent log-sum-exp smooth union of candidate blobs + smooth glass-wall & obstacle meniscus.
float mapFluid(vec3 p, int hits[32], int nHit){
 float m = 1e9;
 float ds[32];
 for(int k = 0; k < 32; k++){
  if(k >= nHit) break;
  int idx = hits[k];
  float di = sdBlob(p, uBA[idx], uBB[idx]);
  ds[k] = di;
  m = min(m, di);
 }
 float s = 0.0;
 for(int k = 0; k < 32; k++){
  if(k >= nHit) break;
  float rel = (ds[k] - m) / BLEND_K;
  if(rel < 7.5) s += exp(-rel);
 }
 float d = m - BLEND_K * log(max(s, 1.0));
 // Smoothly flatten liquid against curved container glass & obstacles with a real capillary meniscus!
 float dWall = phi(p.xy) + 0.002;
 d = smax(d, dWall, 0.020);
 float dZ = abs(p.z) - Z_GLASS;
 d = smax(d, dZ, 0.018);
 // Optional 3D magnetic surface spikes
 if(uLook.z >= 0.02 && abs(d) < 0.045){
  float t = uLook.w;
  d -= uLook.z * 0.0085 * sin(p.x * 84.0 + t * 3.8) * sin(p.y * 84.0 - t * 3.1) * cos(p.z * 72.0 + t * 2.2);
 }
 return d;
}

void main(){
 vec2 uv = gl_FragCoord.xy / uRes;
 vec2 q = (uv * 2.0 - 1.0 - uWin.xy) * vec2(uWin.w, 1.0);
 float R = max(uWin.z, 1e-3);
 vec2 simXY = 0.5 + q * 0.5 / R;
 float rw = length(q) / R;
 float dw = 1.0 + 2.0 * phi(simXY);
 float px = 2.0 / uRes.y / R;
 bool backlit = uLook.x > 0.5;
 float gloss = clamp(uLook.y, 0.2, 1.6);

 // Clean matte off-white housing + luminous cool frosted circular chamber (matches the video).
 vec3 winC = backlit ? mix(uWinC, vec3(0.87, 0.93, 0.97), 0.55) : vec3(0.03, 0.04, 0.07);
 vec3 panC = backlit ? vec3(0.84, 0.82, 0.79) : vec3(0.015, 0.018, 0.028);

 float outMask = smoothstep(1.0 - px * 1.1, 1.0 + px * 1.1, dw);
 float rimBevel = exp(-pow((dw - 1.018) * 28.0, 2.0));

 vec3 bg;
 if(backlit){
  float grad = dot(normalize(vec2(-0.7, 0.85)), q / R);
  float innerSh = smoothstep(0.76, 1.0, dw) * 0.14;
  bg = winC * (1.03 + 0.09 * grad - 0.07 * min(rw * rw, 1.5) - innerSh);
 } else {
  bg = vec3(0.022, 0.028, 0.045) * (1.15 - 0.35 * min(rw * rw, 1.4));
 }
 vec3 panel = panC * (0.96 - 0.05 * length(q)) * (1.0 - (backlit ? 0.20 : 0.45) * exp(-max(dw - 1.0, 0.0) * 14.0));

 if(dw > 1.0 + px * 2.0){
  vec3 c = panel + (backlit ? vec3(1.0) * 0.26 : vec3(0.22, 0.35, 0.55) * 0.30) * rimBevel;
  o = vec4(c, 1.0);
  return;
 }

 // Gentle perspective camera looking straight into the thin 3D glass chamber (z = 0 aligns 1:1 with simXY).
 vec3 ro = vec3(0.5, 0.5, 2.35);
 vec3 rd = normalize(vec3(simXY, 0.0) - ro);

 // Soft depth-aware drop shadow cast by floating blobs onto the frosted rear glass.
 if(backlit){
  vec2 shXY = simXY + vec2(-0.024, 0.028);
  if(shXY.x >= uBMin.x - 0.05 && shXY.x <= uBMax.x + 0.05 && shXY.y >= uBMin.y - 0.05 && shXY.y <= uBMax.y + 0.05){
   float sh = 0.0;
   for(int i = 0; i < 64; i++){
    if(i >= uCount) break;
    vec4 A = uBA[i];
    vec2 dd = shXY - A.xy;
    float sr = A.w * 2.35 + 0.025;
    float d2 = dot(dd, dd);
    if(d2 < sr * sr){
     float m = 1.0 - d2 / (sr * sr);
     float depthW = clamp(0.75 - A.z * 1.4, 0.35, 1.0);
     sh += m * m * depthW * 0.26;
    }
   }
   bg *= 1.0 - clamp(sh, 0.0, 0.16);
  }
 }

 // Stage 0: Ray-AABB slab test against the global fluid bounding box.
 vec3 invD = 1.0 / (rd + vec3(1e-7));
 vec3 t0s = (uBMin.xyz - ro) * invD;
 vec3 t1s = (uBMax.xyz - ro) * invD;
 vec3 tSm = min(t0s, t1s);
 vec3 tLg = max(t0s, t1s);
 float tBox0 = max(max(tSm.x, tSm.y), tSm.z);
 float tBox1 = min(min(tLg.x, tLg.y), tLg.z);

 vec3 col = bg;
 if(tBox1 > max(tBox0, 0.0)){
  // Stage 1: Per-ray candidate blob culling.
  int hits[32];
  int nHit = 0;
  float tMin = 1e9, tMax = -1e9;
  for(int i = 0; i < 64; i++){
   if(i >= uCount) break;
   vec4 A = uBA[i];
   vec4 B = uBB[i];
   vec3 oc = A.xyz - ro;
   float tc = dot(oc, rd);
   float maxR = A.w * B.w + 0.135;
   float perp2 = dot(oc, oc) - tc * tc;
   if(perp2 < maxR * maxR){
    float hs = sqrt(maxR * maxR - perp2);
    tMin = min(tMin, tc - hs);
    tMax = max(tMax, tc + hs);
    if(nHit < 32){ hits[nHit] = i; nHit++; }
   }
  }

  if(nHit > 0 && tMax > max(tMin, 0.0)){
   tMin = max(tMin, max(tBox0, 0.1));
   tMax = min(tMax, tBox1);
   float t = tMin;
   float minD = 1e9;
   float tBest = tMin;
   bool hit = false;

   // Stage 2: Exact sphere tracing over only the nHit candidate blobs.
   for(int s = 0; s < 42; s++){
    vec3 p = ro + rd * t;
    float d = mapFluid(p, hits, nHit);
    if(d < minD){ minD = d; tBest = t; }
    if(d < 0.0006){ hit = true; tBest = t; break; }
    t += max(d * 0.72, 0.0018);
    if(t > tMax) break;
   }

   float pxW = 1.0 / max(uRes.y * R, 1.0);
   float edgeCov = hit ? 1.0 : smoothstep(pxW * 1.45, 0.0, minD);
   if(hit || edgeCov > 0.002){
    vec3 pHit = ro + rd * tBest;

    // Stage 3: 4-tap tetrahedral SDF gradient normal (captures liquid blobs, wall squish, & spikes cleanly).
    const float ne = 0.0016;
    vec2 ek = vec2(1.0, -1.0);
    vec3 g =
     ek.xyy * mapFluid(pHit + ek.xyy * ne, hits, nHit) +
     ek.yyx * mapFluid(pHit + ek.yyx * ne, hits, nHit) +
     ek.yxy * mapFluid(pHit + ek.yxy * ne, hits, nHit) +
     ek.xxx * mapFluid(pHit + ek.xxx * ne, hits, nHit);
    float gl = length(g);
    vec3 N = gl > 1e-6 ? (g / gl) : -rd;
    vec3 V = -rd;
    float ndv = max(dot(N, V), 0.0);

    // 3D crevice ambient occlusion directly from the exact SDF.
    float aoD = mapFluid(pHit + N * 0.026, hits, nHit);
    float ao = clamp(aoD / 0.026, 0.18, 1.0);

    vec3 L1 = normalize(vec3(-0.44, 0.62, 0.65));
    vec3 H1 = normalize(L1 + V);
    vec3 L2 = normalize(vec3(0.52, -0.32, 0.79));
    vec3 H2 = normalize(L2 + V);
    vec3 Rvec = reflect(-V, N);
    float fres = 0.04 + 0.96 * pow(1.0 - ndv, 3.3);

    vec3 surf;
    if(backlit){
     float inkK = clamp(uLookB.x, 0.25, 2.5);
     vec3 base = mix(vec3(0.055, 0.068, 0.090), vec3(0.014, 0.018, 0.026), clamp(inkK, 0.0, 1.0));
     float diff = max(dot(N, L1), 0.0);
     vec3 env = studioEnv(Rvec, winC, gloss);
     float specBroad = pow(max(dot(N, H1), 0.0), 7.5) * 0.28 * gloss;
     float specMid   = pow(max(dot(N, H1), 0.0), 32.0) * 0.42 * gloss;
     float specPin   = pow(max(dot(N, H1), 0.0), 140.0) * 0.62 * gloss;
     float specFill  = pow(max(dot(N, H2), 0.0), 20.0) * 0.15 * gloss;
     vec3 rimGlow = winC * pow(1.0 - ndv, 2.5) * 0.34 * gloss;
     surf = base + vec3(0.06, 0.075, 0.095) * diff * ao * gloss;
     surf = mix(surf, env, fres * 0.58 * ao);
     surf += vec3(0.92, 0.96, 1.0) * (specBroad + specMid + specPin) * ao;
     surf += winC * specFill * ao + rimGlow * ao;
     if(hit){
      float silAA = smoothstep(0.0, 0.09, ndv);
      surf = mix(mix(bg, surf, 0.84), surf, silAA);
     }
    } else {
     vec3 tCol = themeCol(uLookB.y + N.y * 0.22 + (1.0 - ndv) * 0.28 + pHit.z * 0.6);
     float diff = max(dot(N, L1), 0.0);
     float specMid = pow(max(dot(N, H1), 0.0), 34.0) * 0.85 * gloss;
     float specPin = pow(max(dot(N, H1), 0.0), 150.0) * 1.15 * gloss;
     surf = tCol * (0.14 + 0.58 * diff + 0.85 * fres) * ao * uLookB.w;
     surf += mix(tCol, vec3(1.0), 0.65) * (specMid + specPin) * ao;
    }
    col = mix(col, surf, edgeCov);
   }
  }
 }

 vec3 finalCol = mix(col, panel, outMask);
 finalCol += (backlit ? vec3(1.0) * 0.26 : vec3(0.22, 0.35, 0.55) * 0.30) * rimBevel;
 o = vec4(finalCol, 1.0);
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
