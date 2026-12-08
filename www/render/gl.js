/* Loop Studio — small WebGL2 helpers shared by the ported Mathform Lab visuals,
 * and the visual registry. Adapted from the helpers repeated in each lab file
 * (music-visualizer lab/1x-*.html). Each visual registers
 *   { id, create(canvas) -> { resize(w, h), frame(m, dt, time), dispose() } }
 * where m is the routed param frame from LoopVisualsCore.modulate:
 *   m.pulse m.flash m.scale m.color m.glow m.flow m.spin (0..1), m.hit (the flash source fired). */
(function (root) {
  'use strict'
  const registry = {}

  function context(canvas, opts) {
    const gl = canvas.getContext('webgl2', Object.assign({ antialias: false, alpha: false, preserveDrawingBuffer: !!root.LS_VIS_SHOT, powerPreference: 'high-performance' }, opts || {}))
    if (!gl) throw new Error('WebGL2 is not available here')
    return gl
  }
  function sh(gl, type, src) {
    const s = gl.createShader(type)
    gl.shaderSource(s, src); gl.compileShader(s)
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s))
    return s
  }
  function prog(gl, vs, fs) {
    const p = gl.createProgram()
    const vertex = sh(gl, gl.VERTEX_SHADER, vs), fragment = sh(gl, gl.FRAGMENT_SHADER, fs)
    gl.attachShader(p, vertex); gl.attachShader(p, fragment)
    gl.linkProgram(p)
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p))
    gl.deleteShader(vertex); gl.deleteShader(fragment)
    const u = {}
    const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS)
    for (let i = 0; i < n; i++) { const nm = gl.getActiveUniform(p, i).name.replace('[0]', ''); u[nm] = gl.getUniformLocation(p, nm) }
    return { p, u }
  }
  function tex(gl, w, h, ifmt, fmt, type, data, linear, repeat) {
    const t = gl.createTexture()
    gl.bindTexture(gl.TEXTURE_2D, t)
    gl.texImage2D(gl.TEXTURE_2D, 0, ifmt, w, h, 0, fmt, type, data)
    const flt = linear ? gl.LINEAR : gl.NEAREST, wrap = repeat ? gl.REPEAT : gl.CLAMP_TO_EDGE
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, flt)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, flt)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap)
    return t
  }
  function fbo(gl, texs) {
    texs = Array.isArray(texs) ? texs : [texs]
    const f = gl.createFramebuffer()
    gl.bindFramebuffer(gl.FRAMEBUFFER, f)
    texs.forEach((t, i) => gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, gl.TEXTURE_2D, t, 0))
    if (texs.length > 1) gl.drawBuffers(texs.map((_, i) => gl.COLOR_ATTACHMENT0 + i))
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw new Error('Float render targets are not supported by this GPU')
    return f
  }
  /** Free the GPU memory now (the browser would only do it at GC). */
  function lose(gl) { try { const x = gl.getExtension('WEBGL_lose_context'); if (x) x.loseContext() } catch (e) {} }

  // camera math (column-major, as in the lab)
  const norm = v => { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l] }
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
  function persp(fov, asp, n, fa) { const t = 1 / Math.tan(fov / 2), nf = 1 / (n - fa); return [t / asp, 0, 0, 0, 0, t, 0, 0, 0, 0, (fa + n) * nf, -1, 0, 0, 2 * fa * n * nf, 0] }
  function lookAt(e, ce, up) { const z = norm([e[0] - ce[0], e[1] - ce[1], e[2] - ce[2]]); const x = norm(cross(up, z)), y = cross(z, x); return [x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, -dot(x, e), -dot(y, e), -dot(z, e), 1] }
  function mul(a, b) { const o = new Array(16).fill(0); for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) for (let k = 0; k < 4; k++) o[j * 4 + i] += a[k * 4 + i] * b[j * 4 + k]; return o }

  // Origin-facing orbit camera, writing directly into a persistent matrix.
  function orbitMatrix(o, fov, asp, near, far, yaw, pitch, radius) {
    const c = Math.cos(yaw), s = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch)
    const t = 1 / Math.tan(fov / 2), a = (far + near) / (near - far), b = 2 * far * near / (near - far)
    o[0] = t / asp * s; o[1] = -t * c * sp; o[2] = a * c * cp; o[3] = -c * cp
    o[4] = 0; o[5] = t * cp; o[6] = a * sp; o[7] = -sp
    o[8] = -t / asp * c; o[9] = -t * s * sp; o[10] = a * s * cp; o[11] = -s * cp
    o[12] = 0; o[13] = 0; o[14] = -a * radius + b; o[15] = radius
    return o
  }

  const QUAD_VS = `#version 300 es
void main(){vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2);gl_Position=vec4(p*2.-1.,0,1);}`
  // threshold-downsample + separable blur + tone-mapped composite (the lab's bloom chain)
  const DOWN_FS = `#version 300 es
precision highp float;precision highp int;
uniform sampler2D uSrc; uniform vec2 uTexel; uniform float uThresh;
out vec4 o;
void main(){ vec3 s=texture(uSrc,gl_FragCoord.xy*uTexel*4.).rgb; o=vec4(max(s-uThresh,0.),1.); }`
  const BLUR_FS = `#version 300 es
precision highp float;precision highp int;
uniform sampler2D uSrc; uniform vec2 uDir;
out vec4 o;
void main(){
  vec2 uv=gl_FragCoord.xy/vec2(textureSize(uSrc,0));
  vec3 s=texture(uSrc,uv).rgb*.227;
  s+=(texture(uSrc,uv+uDir*1.385).rgb+texture(uSrc,uv-uDir*1.385).rgb)*.316;
  s+=(texture(uSrc,uv+uDir*3.231).rgb+texture(uSrc,uv-uDir*3.231).rgb)*.070;
  o=vec4(s,1.);
}`

  /** A bloom chain on 1/4-size buffers: bloom.run(srcTex, w, h, thresh) leaves the result in bloom.out. */
  function bloom(gl) {
    const pDown = prog(gl, QUAD_VS, DOWN_FS), pBlur = prog(gl, QUAD_VS, BLUR_FS)
    const b = { w: 0, h: 0, out: null }
    let A, AF, B, BF
    b.resize = (w, h) => {
      for (const t of [A, B]) if (t) gl.deleteTexture(t)
      for (const f of [AF, BF]) if (f) gl.deleteFramebuffer(f)
      b.w = Math.max(8, Math.ceil(w / 4)); b.h = Math.max(8, Math.ceil(h / 4))
      A = tex(gl, b.w, b.h, gl.RGBA16F, gl.RGBA, gl.HALF_FLOAT, null, true); AF = fbo(gl, A)
      B = tex(gl, b.w, b.h, gl.RGBA16F, gl.RGBA, gl.HALF_FLOAT, null, true); BF = fbo(gl, B)
      b.out = A
    }
    b.run = (src, w, h, thresh) => {
      gl.useProgram(pDown.p)
      gl.bindFramebuffer(gl.FRAMEBUFFER, AF); gl.viewport(0, 0, b.w, b.h)
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, src)
      gl.uniform1i(pDown.u.uSrc, 0); gl.uniform2f(pDown.u.uTexel, 1 / w, 1 / h); gl.uniform1f(pDown.u.uThresh, thresh)
      gl.drawArrays(gl.TRIANGLES, 0, 3)
      gl.useProgram(pBlur.p); gl.uniform1i(pBlur.u.uSrc, 0)
      for (let k = 0; k < 2; k++) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, BF); gl.bindTexture(gl.TEXTURE_2D, A)
        gl.uniform2f(pBlur.u.uDir, (1 + k) / b.w, 0); gl.drawArrays(gl.TRIANGLES, 0, 3)
        gl.bindFramebuffer(gl.FRAMEBUFFER, AF); gl.bindTexture(gl.TEXTURE_2D, B)
        gl.uniform2f(pBlur.u.uDir, 0, (1 + k) / b.h); gl.drawArrays(gl.TRIANGLES, 0, 3)
      }
    }
    b.dispose = () => {
      for (const t of [A, B]) if (t) gl.deleteTexture(t)
      for (const f of [AF, BF]) if (f) gl.deleteFramebuffer(f)
      gl.deleteProgram(pDown.p); gl.deleteProgram(pBlur.p)
    }
    return b
  }

  /** A pointer drag on the canvas orbits the camera (one finger; the host handles swipes from the edge). */
  function orbit(canvas, state) {
    let drag = null
    const down = e => { if (e.pointerType === 'touch' && e.isPrimary === false) return; if (state.block && state.block(e)) return; canvas.setPointerCapture(e.pointerId); drag = { x: e.clientX, y: e.clientY, yaw: state.userYaw, pitch: state.pitch } }
    const move = e => { if (!drag) return; state.userYaw = drag.yaw + (e.clientX - drag.x) * 0.008; state.pitch = Math.max(-1.25, Math.min(1.25, drag.pitch + (e.clientY - drag.y) * 0.006)) }
    const up = () => { drag = null }
    canvas.addEventListener('pointerdown', down); canvas.addEventListener('pointermove', move)
    canvas.addEventListener('pointerup', up); canvas.addEventListener('pointercancel', up)
    return () => { canvas.removeEventListener('pointerdown', down); canvas.removeEventListener('pointermove', move); canvas.removeEventListener('pointerup', up); canvas.removeEventListener('pointercancel', up) }
  }

  root.LoopVisualsFx = {
    registry,
    register(fx) { registry[fx.id] = fx },
    gl: { context, sh, prog, tex, fbo, lose, persp, lookAt, mul, orbitMatrix, QUAD_VS, bloom, orbit },
  }
})(window)
