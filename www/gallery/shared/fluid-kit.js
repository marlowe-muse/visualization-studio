/* Visualizer Lab · Fluid kit (2026-12-10). A small WebGL2 helper shared by the gallery's fluid-* entries:
 * float render targets, ping-pong pairs, fragment programs with a typed uniform setter, pointers, GLSL snippets.
 * Plain script, no modules, no dependencies (works offline in the APK). Usage:
 *
 *   const F = FluidKit.create(canvas)                       // null (and a message on the page) without WebGL2 + float targets
 *   const vel = F.double(256, 256, { format: 'rg16f' })     // { read, write, swap(), w, h, texel }
 *   const dye = F.target(512, 512, { format: 'rgba16f' })   // { tex, fbo, w, h, texel }
 *   const adv = F.program(`uniform sampler2D uVel, uSrc; uniform vec2 uTexel; uniform float uDt;
 *                          void main(){ vec2 v = texture(uVel, vUv).xy; o = texture(uSrc, vUv - v * uDt * uTexel); }`)
 *   F.draw(adv, { uVel: vel, uSrc: dye, uTexel: dye.texel, uDt: 1 }, tmp)   // dest: a target, or null = the canvas
 *
 * Fragment shaders are GLSL ES 3.00 bodies: the kit adds the #version line, highp precision for float / int /
 * sampler2D (phones need the int one), `in vec2 vUv` (0..1, y up) and `out vec4 o`. With { mrt: n } the outputs are
 * o0 … o(n-1) and the dest is an F.mrt() target. Uniform values: number, array / Float32Array, a target, a double
 * (its read side) or a raw WebGLTexture. Formats: rgba16f rg16f r16f rgba32f rg32f r32f rgba8 r8.
 * Every frame call F.tick() once: it keeps window.__fluidStats = { fps, ms, frames } for tools/fluid-shot.mjs. */
(function (root) {
  'use strict'
  const VERT = '#version 300 es\nprecision highp float;\nconst vec2 P[3] = vec2[3](vec2(-1.,-1.), vec2(3.,-1.), vec2(-1.,3.));\nout vec2 vUv;\nvoid main(){ vec2 p = P[gl_VertexID]; vUv = p * .5 + .5; gl_Position = vec4(p, 0., 1.); }'
  const HEAD = '#version 300 es\nprecision highp float; precision highp int; precision highp sampler2D;\nin vec2 vUv;\n'
  const qs = new URLSearchParams(location.search)

  function message(canvas, text) {
    const d = document.createElement('div')
    d.style.cssText = 'position:fixed;inset:0;display:flex;align-items:center;justify-content:center;padding:24px;text-align:center;font:16px system-ui,sans-serif;color:#ddd;background:#111;z-index:5'
    d.textContent = text; (canvas.parentNode || document.body).appendChild(d)
  }

  function create(canvas, opts) {
    opts = opts || {}
    const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false, stencil: false, premultipliedAlpha: false, preserveDrawingBuffer: !!opts.preserve, powerPreference: 'high-performance' })
    if (!gl) { message(canvas, 'This page needs WebGL2, which this browser or device does not offer.'); return null }
    const cbf = gl.getExtension('EXT_color_buffer_float'), cbh = gl.getExtension('EXT_color_buffer_half_float')
    const linear32 = !!gl.getExtension('OES_texture_float_linear')
    if (!cbf && !cbh) { message(canvas, 'This page needs float render targets (EXT_color_buffer_float), which this GPU does not offer.'); return null }
    canvas.style.touchAction = 'none'
    const FORMATS = {
      rgba16f: [gl.RGBA16F, gl.RGBA, gl.HALF_FLOAT], rg16f: [gl.RG16F, gl.RG, gl.HALF_FLOAT], r16f: [gl.R16F, gl.RED, gl.HALF_FLOAT],
      rgba32f: [gl.RGBA32F, gl.RGBA, gl.FLOAT], rg32f: [gl.RG32F, gl.RG, gl.FLOAT], r32f: [gl.R32F, gl.RED, gl.FLOAT],
      rgba8: [gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE], r8: [gl.R8, gl.RED, gl.UNSIGNED_BYTE]
    }
    const vs = compile(gl.VERTEX_SHADER, VERT)
    const vao = gl.createVertexArray()
    gl.disable(gl.DEPTH_TEST); gl.disable(gl.BLEND)

    function compile(type, src) {
      const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s)
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
        const log = gl.getShaderInfoLog(s) || ''
        const m = /ERROR: \d+:(\d+)/.exec(log), ln = m ? +m[1] : 0, lines = src.split('\n')
        console.error('FluidKit shader error: ' + log + (ln ? '\n' + lines.slice(Math.max(0, ln - 3), ln + 2).map((l, i) => (Math.max(0, ln - 3) + i + 1) + ': ' + l).join('\n') : ''))
        throw new Error('FluidKit: shader compile failed: ' + log.split('\n')[0])
      }
      return s
    }

    function texture(w, h, o) {
      o = o || {}
      let fmt = o.format || 'rgba16f'
      if (/32f/.test(fmt) && !cbf) fmt = fmt.replace('32f', '16f')
      const f = FORMATS[fmt]; if (!f) throw new Error('FluidKit: unknown format ' + fmt)
      const filt = o.filter === 'nearest' || (/32f/.test(fmt) && !linear32) ? gl.NEAREST : gl.LINEAR
      const wrap = o.wrap === 'repeat' ? gl.REPEAT : o.wrap === 'mirror' ? gl.MIRRORED_REPEAT : gl.CLAMP_TO_EDGE
      const tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tex)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filt); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filt)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap)
      gl.texImage2D(gl.TEXTURE_2D, 0, f[0], w, h, 0, f[1], f[2], o.data || null)
      return { tex, fmt, f }
    }

    // One colour target. opts: { format, filter: 'linear' | 'nearest', wrap: 'clamp' | 'repeat' | 'mirror', data }
    function target(w, h, o) {
      w = Math.max(1, Math.round(w)); h = Math.max(1, Math.round(h))
      const t = texture(w, h, o), fbo = gl.createFramebuffer()
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t.tex, 0)
      if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw new Error('FluidKit: cannot render to ' + t.fmt + ' on this GPU')
      if (!(o && o.data)) { gl.viewport(0, 0, w, h); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT) }   // keep uploaded data
      gl.bindFramebuffer(gl.FRAMEBUFFER, null)
      return { tex: t.tex, fbo, w, h, texel: [1 / w, 1 / h], format: t.fmt, _f: t.f, _opts: o || {} }
    }
    // Several colour attachments in one framebuffer: F.mrt(w, h, [{format}, {format}]) → { texs: [..], fbo, w, h, texel, count }
    function mrt(w, h, list) {
      w = Math.max(1, Math.round(w)); h = Math.max(1, Math.round(h))
      const fbo = gl.createFramebuffer(), texs = [], bufs = []
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo)
      list.forEach((o, i) => { const t = texture(w, h, o); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, gl.TEXTURE_2D, t.tex, 0); texs.push(t.tex); bufs.push(gl.COLOR_ATTACHMENT0 + i) })
      gl.drawBuffers(bufs)
      if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw new Error('FluidKit: MRT framebuffer incomplete')
      gl.viewport(0, 0, w, h); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); gl.bindFramebuffer(gl.FRAMEBUFFER, null)
      return { texs, tex: texs[0], fbo, w, h, texel: [1 / w, 1 / h], count: list.length }
    }
    function pair(make) { const d = { read: make(), write: make(), swap() { const t = d.read; d.read = d.write; d.write = t } }; d.w = d.read.w; d.h = d.read.h; d.texel = d.read.texel; return d }
    const double = (w, h, o) => pair(() => target(w, h, o))
    const doubleMrt = (w, h, list) => pair(() => mrt(w, h, list))
    function dispose(t) { if (!t) return; if (t.read) { dispose(t.read); dispose(t.write); return } (t.texs || [t.tex]).forEach(x => gl.deleteTexture(x)); gl.deleteFramebuffer(t.fbo) }

    // A fragment program. opts: { mrt: n, defines: 'A B=2' }
    function program(frag, o) {
      o = o || {}
      let head = HEAD
      if (o.defines) head += String(o.defines).split(/\s+/).filter(Boolean).map(d => '#define ' + d.replace('=', ' ')).join('\n') + '\n'
      if (o.mrt) for (let i = 0; i < o.mrt; i++) head += 'layout(location=' + i + ') out vec4 o' + i + ';\n'; else head += 'out vec4 o;\n'
      const fs = compile(gl.FRAGMENT_SHADER, head + frag), p = gl.createProgram()
      gl.attachShader(p, vs); gl.attachShader(p, fs); gl.linkProgram(p)
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error('FluidKit: link failed: ' + gl.getProgramInfoLog(p))
      const uni = {}, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS)
      for (let i = 0; i < n; i++) { const a = gl.getActiveUniform(p, i), name = a.name.replace(/\[0\]$/, ''); uni[name] = { loc: gl.getUniformLocation(p, a.name), type: a.type, size: a.size } }
      return { p, uni }
    }
    function setUniforms(prog, values) {
      let unit = 0
      for (const k in values) {
        const u = prog.uni[k]; if (!u) continue
        let v = values[k]; const T = u.type
        if (T === gl.SAMPLER_2D) {
          const tex = v && v.read ? v.read.tex : v && v.tex ? v.tex : v
          gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, tex); gl.uniform1i(u.loc, unit++)
        } else if (T === gl.FLOAT) { if (u.size > 1 || (v && v.length)) gl.uniform1fv(u.loc, v); else gl.uniform1f(u.loc, +v) }
        else if (T === gl.FLOAT_VEC2) gl.uniform2fv(u.loc, v)
        else if (T === gl.FLOAT_VEC3) gl.uniform3fv(u.loc, v)
        else if (T === gl.FLOAT_VEC4) gl.uniform4fv(u.loc, v)
        else if (T === gl.INT || T === gl.BOOL) { if (u.size > 1 || (v && v.length)) gl.uniform1iv(u.loc, v); else gl.uniform1i(u.loc, v === true ? 1 : v === false ? 0 : v | 0) }
        else if (T === gl.INT_VEC2) gl.uniform2iv(u.loc, v)
        else if (T === gl.INT_VEC3) gl.uniform3iv(u.loc, v)
        else if (T === gl.FLOAT_MAT2) gl.uniformMatrix2fv(u.loc, false, v)
        else if (T === gl.FLOAT_MAT3) gl.uniformMatrix3fv(u.loc, false, v)
        else if (T === gl.FLOAT_MAT4) gl.uniformMatrix4fv(u.loc, false, v)
      }
    }
    // Run a program over the whole dest (a target / mrt target; a double means its write side; null = the canvas).
    // The caller swaps doubles itself: F.draw(p, {...}, vel.write); vel.swap()
    function draw(prog, values, dest) {
      const d = dest && dest.write ? dest.write : dest
      gl.bindFramebuffer(gl.FRAMEBUFFER, d ? d.fbo : null)
      gl.viewport(0, 0, d ? d.w : canvas.width, d ? d.h : canvas.height)
      gl.useProgram(prog.p); setUniforms(prog, values || {})
      gl.bindVertexArray(vao); gl.drawArrays(gl.TRIANGLES, 0, 3)
    }
    function clear(dest, r, g, b, a) { const d = dest && dest.write ? dest.write : dest; gl.bindFramebuffer(gl.FRAMEBUFFER, d ? d.fbo : null); gl.clearColor(r || 0, g || 0, b || 0, a || 0); gl.clear(gl.COLOR_BUFFER_BIT) }
    // Read a target back as floats (RGBA, bottom row first). Slow: for probes and occasional statistics on SMALL targets only.
    function read(t, x, y, w, h) {
      t = t.read || t; x = x || 0; y = y || 0; w = w || t.w; h = h || t.h
      gl.bindFramebuffer(gl.FRAMEBUFFER, t.fbo)
      if (/8$/.test(t.format)) { const b = new Uint8Array(w * h * 4); gl.readPixels(x, y, w, h, gl.RGBA, gl.UNSIGNED_BYTE, b); const f = new Float32Array(b.length); for (let i = 0; i < b.length; i++) f[i] = b[i] / 255; return f }
      const out = new Float32Array(w * h * 4); gl.readPixels(x, y, w, h, gl.RGBA, gl.FLOAT, out); return out
    }
    // Size the canvas to its CSS box × min(devicePixelRatio, dprMax), capped at maxPixels. Returns true when it changed.
    function fit(dprMax, maxPixels) {
      let dpr = Math.min(root.devicePixelRatio || 1, dprMax || 1.5)
      const cw = canvas.clientWidth || root.innerWidth, ch = canvas.clientHeight || root.innerHeight
      if (maxPixels && cw * ch * dpr * dpr > maxPixels) dpr = Math.sqrt(maxPixels / (cw * ch))
      const w = Math.max(2, Math.round(cw * dpr)), h = Math.max(2, Math.round(ch * dpr))
      if (canvas.width === w && canvas.height === h) return false
      canvas.width = w; canvas.height = h; return true
    }
    // Pointers. const ptr = F.pointers(); each frame: for (const p of ptr.update()) { p.x, p.y (0..1, y up), p.dx, p.dy
    // (movement since the last update), p.down, p.justDown, p.justUp, p.id, p.mouse }. A mouse with no button held is
    // reported with down = false (hover); touches exist only while down (plus one frame with justUp).
    function pointers(el) {
      el = el || canvas
      const live = new Map()
      const pos = e => { const r = el.getBoundingClientRect(); return [(e.clientX - r.left) / Math.max(1, r.width), 1 - (e.clientY - r.top) / Math.max(1, r.height)] }
      function get(e) { let p = live.get(e.pointerId); if (!p) { const [x, y] = pos(e); p = { id: e.pointerId, mouse: e.pointerType === 'mouse', x, y, lx: x, ly: y, dx: 0, dy: 0, down: false, justDown: false, justUp: false, gone: false }; live.set(e.pointerId, p) } return p }
      el.addEventListener('pointerdown', e => { const p = get(e); [p.x, p.y] = pos(e); p.lx = p.x; p.ly = p.y; p.down = true; p.justDown = true; try { el.setPointerCapture(e.pointerId) } catch (_) {} })
      el.addEventListener('pointermove', e => { if (e.pointerType !== 'mouse' && !live.has(e.pointerId)) return; const p = get(e); [p.x, p.y] = pos(e) })
      const up = e => { const p = live.get(e.pointerId); if (!p) return; if (p.down) p.justUp = true; p.down = false; if (!p.mouse) p.gone = true }
      el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up)
      el.addEventListener('pointerleave', e => { const p = live.get(e.pointerId); if (p && p.mouse && !p.down) p.gone = true })
      const out = []
      return { update() {
        for (const p of out) { p.justDown = false; p.justUp = false }
        out.length = 0
        for (const [id, p] of live) { p.dx = p.x - p.lx; p.dy = p.y - p.ly; p.lx = p.x; p.ly = p.y; out.push(p); if (p.gone && !p.down) live.delete(id) }
        return out
      } }
    }
    let last = 0, acc = 0, cnt = 0, frames = 0
    const stats = root.__fluidStats = { fps: 0, ms: 0, frames: 0 }
    function tick() { const now = performance.now(); frames++; if (last) { acc += now - last; cnt++; if (acc >= 500) { stats.ms = acc / cnt; stats.fps = 1000 / stats.ms; acc = 0; cnt = 0 } } last = now; stats.frames = frames }
    return { gl, canvas, target, mrt, double, doubleMrt, dispose, program, draw, clear, read, fit, pointers, tick, stats, float32: !!cbf, linear32 }
  }

  // Steps to run this frame for a fixed-rate simulation: const steps = FluidKit.stepper(120, 8); n = steps(dt)
  function stepper(rate, maxPerFrame) { let acc = 0; const f = dt => { acc += Math.min(dt, 0.1) * f.rate; let n = Math.floor(acc); acc -= n; if (n > f.max) n = f.max; return n }; f.rate = rate; f.max = maxPerFrame || 8; return f }

  // GLSL snippets to paste into fragment shaders: FluidKit.glsl.noise + `void main(){ ... }`
  const glsl = {
    hash: 'float hash11(float p){ p = fract(p * .1031); p *= p + 33.33; p *= p + p; return fract(p); }\nfloat hash12(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }\nvec2 hash22(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * vec3(.1031, .1030, .0973)); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.xx + p3.yz) * p3.zy); }\n',
    noise: 'float vnoise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f); vec3 a = fract(vec3(i.xyx) * .1031); a += dot(a, a.yzx + 33.33); float h00 = fract((a.x + a.y) * a.z); vec2 j = i + vec2(1., 0.); a = fract(vec3(j.xyx) * .1031); a += dot(a, a.yzx + 33.33); float h10 = fract((a.x + a.y) * a.z); j = i + vec2(0., 1.); a = fract(vec3(j.xyx) * .1031); a += dot(a, a.yzx + 33.33); float h01 = fract((a.x + a.y) * a.z); j = i + vec2(1.); a = fract(vec3(j.xyx) * .1031); a += dot(a, a.yzx + 33.33); float h11 = fract((a.x + a.y) * a.z); return mix(mix(h00, h10, f.x), mix(h01, h11, f.x), f.y); }\nfloat fbm(vec2 p){ float s = 0., a = .5; for (int i = 0; i < 5; i++) { s += a * vnoise(p); p = p * 2.03 + 17.7; a *= .5; } return s; }\n',
    // smooth (bicubic B-spline) lookup from a LINEAR-filtered texture: 4 taps. res = the texture size in texels
    bicubic: 'vec4 texBicubic(sampler2D t, vec2 uv, vec2 res){ vec2 st = uv * res - .5, i = floor(st), f = fract(st); vec2 w0 = (1. - f) * (1. - f) * (1. - f) / 6., w1 = (4. - 6. * f * f + 3. * f * f * f) / 6., w2 = (1. + 3. * f + 3. * f * f - 3. * f * f * f) / 6., w3 = f * f * f / 6.; vec2 g0 = w0 + w1, g1 = w2 + w3; vec2 h0 = (w1 / g0 - .5 + i) / res, h1 = (w3 / g1 + 1.5 + i) / res; return g0.y * (g0.x * texture(t, h0) + g1.x * texture(t, vec2(h1.x, h0.y))) + g1.y * (g0.x * texture(t, vec2(h0.x, h1.y)) + g1.x * texture(t, h1)); }\n',
    // filmic tone map (ACES fit), linear → sRGB-ish gamma, and a 1/255 dither against banding in dark gradients
    tonemap: 'vec3 aces(vec3 x){ return clamp((x * (2.51 * x + .03)) / (x * (2.43 * x + .59) + .14), 0., 1.); }\nvec3 toSrgb(vec3 c){ return pow(max(c, 0.), vec3(1. / 2.2)); }\nvec3 dither(vec3 c, vec2 fc){ float n = fract(52.9829189 * fract(dot(fc, vec2(.06711056, .00583715)))); return c + (n - .5) / 255.; }\n',
    // black-body colour for a temperature in kelvin (about 1000–12000 K), normalised so 6600 K is white
    blackbody: 'vec3 blackbody(float K){ float t = clamp(K, 800., 15000.) / 100.; vec3 c; c.r = t <= 66. ? 1. : clamp(1.292936 * pow(t - 60., -.1332047), 0., 1.); c.g = t <= 66. ? clamp(.3900816 * log(t) - .6318414, 0., 1.) : clamp(1.129891 * pow(t - 60., -.0755148), 0., 1.); c.b = t >= 66. ? 1. : t <= 19. ? 0. : clamp(.5432068 * log(t - 10.) - 1.196254, 0., 1.); return c; }\n'
  }
  // ?warm=N on the URL: how many simulation steps to run before the first frame (the shot tool uses it to skip ahead)
  const warm = Math.max(0, Math.min(200000, +(qs.get('warm') || 0) | 0))
  root.FluidKit = { create, stepper, glsl, warm, query: qs }
})(typeof window !== 'undefined' ? window : globalThis)
