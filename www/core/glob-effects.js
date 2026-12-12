// Liquid Globs performance layer. The simulation owns each parcel. Transient
// poses modify its packed 3D ellipsoid, never its rest position or mass.
(function (root) {
  'use strict'
  const C = typeof module !== 'undefined'
    ? Object.assign({}, require('./effects.js'), require('./ferro-sim.js'), require('./groove.js'))
    : root.VizCore
  const { sin, cos, tanh, hypot } = Math
  const clamp = (x, a, b) => Math.max(a, Math.min(b, x))
  const tau = 2 * Math.PI
  const GV = C.GV

  // Each function adds to the same pose, so a chord can stretch a spiral,
  // break it into beads, then bring the streams together on the beat.
  const poses = {
    pulse(p, a) { p.expand(.58 * a) },
    implode(p, a) { p.expand(-.76 * a); p.size -= .25 * a },
    shock(p, a, t) { p.out(.12 * a * cos(32 * p.r - 12 * t)) },
    scatter(p, a) { p.drift(.21 * a, p.seed); p.expand(.44 * a) },
    twist(p, a) { p.turn += 12 * p.y * a; p.dx += .055 * a * sin(22 * p.y) },
    spin(p, a, t) { p.turn += a * (1.1 + 2.5 * sin(4 * t)); p.dx += .35 * p.z * a },
    jitter(p, a, t) { p.drift(.061 * a, p.seed + 37 * t) },
    glitch(p, a, t) { p.dx += .10 * a * sin(87 * Math.floor(27 * p.y) + Math.floor(t * 14)) },
    ripple(p, a, t) { p.out(a * .06 * sin(43 * p.r - 9 * t)) },
    squash(p, a) { p.flat += a * .82 },
    stretch(p, a) { p.flat -= a * .86 },
    explode(p, a) { p.out(a * (.18 + .09 * sin(p.seed))); p.expand(.6 * a) },
    vortex(p, a, t) { p.turn += a * (3.8 - 13 * p.r + sin(5 * t)); p.expand(-.28 * a) },
    rain(p, a, t) { p.dy -= a * (.19 + .15 * sin(p.seed + 3 * t)); p.flat -= a * .26 },
    wobble(p, a, t) { p.flat += .46 * a * sin(t * 9); p.dx += .06 * a * cos(8 * t + 17 * p.y) },
    shrink(p, a) { p.size -= .72 * a; p.expand(-.43 * a) },
    grow(p, a) { p.size += .95 * a; p.expand(.24 * a) },
    trail(p, a, t) { p.dx += .12 * a * sin(t * 5 + p.y * 8) },
    split(p, a) { p.dx += a * .21 * tanh(64 * p.x) },
    morph(p, a, t) { p.out(.09 * a * cos(5 * p.angle + t * 3)); p.dz += a * .06 * sin(3 * p.angle) },

    'flow-melt'(p, a) { p.dy -= a * (.13 + .11 * sin(p.x * 39)); p.flat += .35 * a },
    'flow-drip'(p, a, t) { p.dy -= a * (.17 + .15 * cos(47 * p.x + t * 3)) * p.low },
    'flow-pour'(p, a, t) {
      const f = .5 + .5 * cos(p.y * 17 - 2 * t + p.seed * .12)
      p.dx += a * (.31 * f - p.x * f)
      p.dy += a * f * (.65 * (1 - f) - .18 * f - p.y)
    },
    'flow-splash'(p, a) { p.dx += .2 * a * tanh(18 * p.x); p.dy += a * (.23 * sin(10 * p.x) ** 2 - .1) },
    'flow-ripple'(p, a, t) { p.out(.044 * a * sin(46 * p.y + 8 * t)); p.dz += .05 * a * cos(46 * p.y + 8 * t) },
    'flow-unfurl'(p, a, t) { p.out(.13 * a * (.5 + .5 * cos(6 * p.angle - t))); p.turn += .55 * a * p.low },
    'flow-honey'(p, a) { p.dy += .19 * a * tanh(p.y * 13); p.dx -= .86 * a * p.x * Math.exp(-130 * p.y ** 2) },
    'flow-swell'(p, a, t) { p.dy += .103 * a * sin(14 * p.x - 3 * t) },
    'flow-ink'(p, a, t) { p.turn += a * cos(p.r * 29 + t * 2); p.out(.078 * a * (1 + sin(4 * p.angle + t))) },
    'flow-ribbons'(p, a, t) { p.dy += a * .09 * sin(p.x * 21 + t * 3 + p.z * 24); p.flat += .43 * a },
    'flow-breathe'(p, a, t) { p.expand(.4 * a * sin(4 * t + .6)); p.size += .19 * a },
    'flow-lava'(p, a, t) { p.dy += .18 * a * sin(p.group + t * 2); p.dx += .11 * a * cos(p.group + t) },
    'flow-tension'(p, a, t) { p.out(.05 * a * sin(4 * p.angle + 12 * t)); p.flat += .17 * a * cos(12 * t) },
    'flow-current'(p, a, t) { p.dx += .21 * a * cos(10 * p.y + 2.3 * t) },
    'flow-bubbles'(p, a, t) { if (p.small) { p.dy += a * (.24 + .18 * sin(p.seed + 3 * t)); p.dx += a * .05 * cos(7 * t + p.seed) } },
    'flow-whirlpool'(p, a) { p.turn += 15 * p.r * a; p.dy -= a * .24 * Math.exp(-67 * p.r ** 2) },

    'swarm-murmur'(p, a, t) { p.dx += a * .19 * sin(3 * t + p.y * 12); p.dy += .07 * a * cos(3 * t + p.x * 14) },
    'swarm-birds'(p, a, t) { p.drift(.20 * a, p.group + t); p.dy += .07 * a * sin(11 * t + 20 * Math.abs(p.x)) },
    'swarm-magnet'(p, a, t) { p.seek(.24 * cos(t * 4), .2 * sin(t * 4), a * .77) },
    'swarm-repel'(p, a, t) { p.out(a * (.11 + .085 * sin(3 * p.angle - t * 4))) },
    'swarm-gravity'(p, a, t) { p.dy -= a * (.36 - .25 * Math.abs(sin(t * 6))); p.flat += a * .5 * cos(t * 12) },
    'swarm-orbit'(p, a, t) { const q = p.seed + t * 3; p.seek(.26 * cos(q), .13 * sin(q), a); p.turn += a * p.group },
    'swarm-tornado'(p, a, t) { p.seek((.14 + .52 * p.y) * cos(p.seed + t * 6), 1.6 * p.y + .08, a) },
    'swarm-school'(p, a, t) { p.drift(.18 * a, 3 * t + p.x * 8); p.turn += a * sin(3 * t) },
    'swarm-fireflies'(p, a, t) { p.drift(.23 * a, p.seed + t); p.size += .56 * a * sin(7 * t + p.seed) },
    'swarm-predator'(p, a, t) { p.drift(.14 * a, Math.atan2(p.y - .1 * sin(5 * t), p.x - .12 * cos(4 * t))) },
    'swarm-galaxy'(p, a, t) { p.seek(p.r * 1.6, 0, a); p.turn += a * (2 * sin(t * 2) + 15 * p.r + (p.x < 0 ? Math.PI : 0)) },
    'swarm-bees'(p, a, t) { p.expand(-.5 * a); p.drift(.09 * a, p.seed + t * 17) },
    'swarm-dandelion'(p, a, t) { p.dx += a * (.2 + .19 * sin(p.seed + t)); p.dy += a * .13 * cos(p.seed - t) },
    'swarm-flocks'(p, a, t) { p.drift(a * .19, t * 3 + (p.x > 0 ? Math.PI : 0)) },
    'swarm-migration'(p, a, t) { p.seek(.14 * sin(3 * t) + 1.7 * p.x, .17 - Math.abs(1.6 * p.x) + .04 * sin(p.seed), a) },
    'swarm-gnats'(p, a, t) { p.drift(.16 * a, p.group); p.drift(.048 * a, p.seed + 13 * t) },

    'drop-hit'(p, a, t) { p.flat += .62 * a * cos(15 * t); p.dy -= .066 * a },
    'drop-ripple'(p, a, t) { p.out(.062 * a * cos(4 * p.angle - 10 * t)) },
    'drop-splash'(p, a) { p.dx += a * .16 * tanh(16 * p.x); p.dy += a * (p.small ? .24 : -.07) },
    'drop-wobble'(p, a, t) { p.flat += .65 * a * sin(6 * t + .6) },
    'drop-squash'(p, a, t) { p.flat += a * (.64 + .23 * sin(t * 18)) },
    'drop-stretch'(p, a, t) { p.flat -= a * (.71 + .25 * sin(t * 17)) },
    'drop-spin'(p, a, t) { p.flat += .54 * a; p.turn += a * (1.1 + 3 * sin(t * 4)) },
    'drop-shiver'(p, a, t) { p.out(.033 * a * sin(11 * p.angle + t * 38)) },
    'drop-rain'(p, a, t) { if (p.small) p.dy += a * .4 * (1 - (t * 1.6 + p.seed) % 1); else p.flat += a * .15 * sin(14 * t) },
    'drop-pinch'(p, a, t) { p.dy += a * (p.index < 3 ? .31 : -.035); p.flat -= a * .2 },
    'drop-snap'(p, a, t) { p.dx += a * .17 * sin(18 * t) * tanh(p.y * 14); p.flat -= .39 * a * cos(25 * t) },
    'drop-boil'(p, a, t) { p.dz += .084 * a * sin(16 * t + p.seed); p.size += .6 * a * cos(16 * t + p.seed) },
    'drop-breathe'(p, a, t) { p.size += .65 * a * sin(4 * t + .65); p.expand(.27 * a) },
    'drop-merge'(p, a, t) { if (p.index < 5) p.seek(.34 * Math.exp(-4 * t), .13 * cos(6 * t), a) }
  }

  const impulse = { pulse: .32, implode: -.36, shock: .28, scatter: .43, explode: .75,
    'flow-ink': .22, 'flow-splash': .34, 'drop-splash': .5, 'drop-snap': -.24,
    'swarm-dandelion': .23, 'swarm-repel': .31 }
  const torque = { spin: .85, vortex: -.66, 'drop-spin': .69, 'swarm-galaxy': .49,
    'flow-whirlpool': -.52, 'swarm-tornado': .38 }

  class ParcelPose {
    drift(r, theta) { this.dx += r * cos(theta); this.dy += r * sin(theta) }
    out(r) { this.drift(r, this.angle) }
    expand(a) { this.dx += a * this.x; this.dy += a * this.y; this.dz += a * this.z }
    seek(x, y, a) { this.dx += (x - this.x) * a; this.dy += (y - this.y) * a }
    dance(g) {
      const h = clamp(this.y * 5, -1, 1)
      this.flat += g[GV.squash] * 1.5
      this.expand(g[GV.pump] + g[GV.burst])
      this.dx += .28 * (g[GV.sway] + g[GV.shimmy] + g[GV.split] * tanh(30 * this.x))
      this.dx += .25 * g[GV.waveAmp] * sin(4 * h - g[GV.wavePhase]) + this.y * g[GV.lean]
      if (g[GV.sliceOn]) this.dx += .38 * g[GV.slices + clamp(Math.floor((h + 1) * 3), 0, 5)]
      this.dy += .34 * g[GV.y] + .24 * g[GV.pitch]
      this.turn += g[GV.twist] * h * 1.8 + g[GV.roll] + g[GV.yaw]
      this.dx += .12 * sin(g[GV.yaw]) + .12 * g[GV.twist] * h
      this.dy += .09 * (1 - cos(g[GV.yaw]))
      this.expand(g[GV.zoom] * 1.6)
      this.size += .45 * g[GV.pointSize]
    }
  }

  class GlobEffects {
    constructor() {
      this.previous = new Float32Array(C.effects.length)
      this.age = new Float32Array(C.effects.length)
      this.pose = new ParcelPose()
      this.centre = new Float32Array(2)
      this.active = []
      this.needles = new Float32Array(16 * 4)
    }
    prepare(fx, sizes, phases, groove, reset) {
      const active = this.active
      active.length = 0
      this.spike = 0
      let slots = 0
      this.needles.fill(0)
      if (reset) this.previous.fill(0)
      for (const { id, index: i, bank } of C.effects) {
        const v = fx[i] || 0, t = phases[i] || 0
        if (v > .002 && (this.previous[i] <= .002 || v > this.previous[i] + .25)) this.age[i] = t
        const a = clamp(v * (sizes[i] || 1), 0, 1.6)
        const age = (t - this.age[i] + 1000) % 1000
        if (bank === 2 && a > .003) {
          const j = 4 * slots++
          this.needles[j+2] = i - C.SPIKE_BASE
          this.needles[j] = a
          this.needles[j+1] = age
          this.spike = Math.max(this.spike, a)
        }
        if (v > .002 && poses[id]) {
          const rise = clamp(v - this.previous[i], 0, 1) * Math.min(1.5, sizes[i] || 1)
          active.push({ fn: poses[id], a, age, id, rise })
        }
        this.previous[i] = v
      }
      this.groove = groove && groove[GV.on] ? groove : null
      this.ice = fx[C.DROPLET_BASE + 12]
      this.freeze = clamp(Math.max(this.ice, fx[15]) * 3, 0, 1)
      this.glow = fx[C.DROPLET_BASE + 13]
      this.flies = fx[C.SWARM_BASE + 8]
    }
    apply(fluid, geo, u) {
      const { n, x, y, z, mass, packA: A, packB: B } = fluid
      let cx = 0, cy = 0, sum = 0
      for (let i = 0; i < n; i++) {
        cx += x[i] * mass[i]; cy += y[i] * mass[i]; sum += mass[i]
      }
      this.centre[0] = cx /= sum
      this.centre[1] = cy /= sum
      if (!this.active.length && !this.groove && this.spike < .002) return
      const p = this.pose
      for (let i = 0; i < n; i++) {
        const j = i * 4
        const spot = u[32] > .5 ? clamp((1 - hypot(x[i] - u[33], y[i] - u[34]) / u[35]) / Math.max(.001, u[36]), 0, 1) : 1
        if (!spot) continue
        p.x = x[i] - cx; p.y = y[i] - cy; p.z = z[i]
        p.angle = Math.atan2(p.y, p.x)
        p.r = hypot(p.x, p.y)
        p.index = i; p.seed = fluid.phase[i]; p.group = tau * (i % 3) / 3
        p.small = i >= n * .7; p.low = clamp(.52 - p.y * 4, 0, 1)
        p.dx = p.dy = p.dz = p.turn = p.flat = p.size = 0
        for (const e of this.active) {
          e.fn(p, e.a, e.age)
          // Transfer the attack once to the actual velocity field. The held
          // envelope can then shape the moving body without adding energy.
          if (e.rise > 0 && !this.freeze) {
            const kick = spot * e.rise / Math.max(.055, p.r)
            const radial = impulse[e.id] || 0
            const spin = torque[e.id] || 0
            fluid.vx[i] += kick * (radial * p.x - spin * p.y)
            fluid.vy[i] += kick * (radial * p.y + spin * p.x)
          }
        }
        if (this.groove) p.dance(this.groove)
        if (this.spike > .002) p.out(.028 * this.spike * sin(p.seed + 2 * p.angle))
        const angle = p.turn * spot, c = cos(angle), s = sin(angle)
        const scale = Math.exp(clamp(p.flat * spot, -.95, .95))
        const px = (p.x + p.dx * spot) * scale, py = (p.y + p.dy * spot) / scale
        const radius = fluid.r[i] * clamp(1 + p.size * spot, .23, 2.3)
        const q = C.fsimPushFree(geo, cx + px * c - py * s, cy + px * s + py * c, radius * .45)
        A[j] = q[0]; A[j+1] = q[1]; A[j+2] = clamp(z[i] + p.dz * spot, -.16, .16); A[j+3] = radius
        const bx = B[j], by = B[j+1]
        B[j] = bx * c - by * s; B[j+1] = bx * s + by * c
        // Include displaced parcels and the whole support of the density kernel.
        const k = B[j+3], pad = Math.max(k, 1 / Math.sqrt(k)) * (radius + .18 * Math.sqrt(k))
        for (let axis = 0; axis < 3; axis++) {
          fluid.bMin[axis] = Math.min(fluid.bMin[axis], A[j+axis] - pad)
          fluid.bMax[axis] = Math.max(fluid.bMax[axis], A[j+axis] + pad)
        }
      }
    }
  }
  const api = { GlobEffects }
  if (typeof module !== 'undefined') module.exports = api
  if (root) Object.assign(root.VizCore, api)
})(typeof window !== 'undefined' ? window : null)
