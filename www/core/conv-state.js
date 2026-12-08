(function (root) {
  'use strict'
  // 2026-11-04 💬 Conversation visualizer - local replay, conversation readings, and shape mapping.
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v))
  const lerp = (a, b, t) => a + (b - a) * t
  const smooth = (a, b, t) => { const x = clamp((t - a) / (b - a), 0, 1); return x * x * (3 - 2 * x) }

  // ── Audio: resample to 16 kHz mono, chunk at quiet moments, encode WAV ─────────────────────
  const CONV_RATE = 16000
  // Linear resampler that carries its fractional position across calls (no clicks at buffer edges).
  class Resampler {
    constructor(inRate, outRate = CONV_RATE) { this.ratio = inRate / outRate; this.pos = 0; this.prev = 0 }
    push(input) {
      const out = [], r = this.ratio
      let p = this.pos
      while (p < input.length) {
        // Interpolates between x[i-1] and x[i] (x[-1] = the previous buffer's last sample): a
        // constant one-sample delay, continuous across buffers.
        const i = Math.floor(p), f = p - i
        out.push(lerp(i === 0 ? this.prev : input[i - 1], input[i], f))
        p += r
      }
      this.prev = input.length ? input[input.length - 1] : this.prev
      this.pos = p - input.length
      const pcm = new Int16Array(out.length)
      for (let i = 0; i < out.length; i++) pcm[i] = clamp(Math.round(out[i] * 32767), -32768, 32767)
      return pcm
    }
  }
  function encodeWav(pcm, rate = CONV_RATE) {
    const b = new Uint8Array(44 + pcm.length * 2), v = new DataView(b.buffer)
    const s = (o, t) => { for (let i = 0; i < t.length; i++) b[o + i] = t.charCodeAt(i) }
    s(0, 'RIFF'); v.setUint32(4, 36 + pcm.length * 2, true); s(8, 'WAVE'); s(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true)
    v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); s(36, 'data'); v.setUint32(40, pcm.length * 2, true)
    for (let i = 0; i < pcm.length; i++) v.setInt16(44 + i * 2, pcm[i], true)
    return b
  }
  function toBase64(bytes) {
    if (typeof Buffer !== 'undefined') return Buffer.from(bytes).toString('base64')
    let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000))
    return btoa(s)
  }
  // Collects 16 kHz samples and hands out a chunk once it is long enough AND the room has been
  // quiet for a moment (a cut between words, not through one), or at the hard maximum.
  class Chunker {
    constructor() { this.parts = []; this.len = 0; this.t0 = 0; this.total = 0; this.quiet = 0; this.voiced = 0 }
    push(pcm, speaking) {
      this.parts.push(pcm); this.len += pcm.length; this.total += pcm.length
      if (speaking) { this.quiet = 0; this.voiced += pcm.length } else this.quiet += pcm.length
    }
    seconds() { return this.len / CONV_RATE }
    due(target, max) { const s = this.seconds(); return s >= max || (s >= target && this.quiet >= CONV_RATE * .25) }
    take() {
      const pcm = new Int16Array(this.len); let o = 0
      for (const p of this.parts) { pcm.set(p, o); o += p.length }
      const out = { pcm, t0: this.t0, t1: this.t0 + this.len / CONV_RATE, voiced: this.voiced / CONV_RATE }
      this.t0 = out.t1; this.parts = []; this.len = 0; this.voiced = 0
      return out
    }
  }

  // ── Speaker mapping across chunks ──────────────────────────────────────────────────────────
  // Every transcription chunk labels its own speakers. With known-speaker references the labels
  // ARE the two names, so they map directly. Without them (the first chunks, or Groq) the labels
  // restart per chunk ("A", "B") and are mapped by voice pitch against what each person sounded
  // like so far, then by the page's own frame-by-frame split, then by order.
  const PITCH_MATCH = .35 // octaves
  function mapSegments(segments, chunk, ctx) {
    const names = ctx.names || ['A', 'B'], out = [], labels = []
    for (const s of segments) if (s.speaker && !labels.includes(s.speaker)) labels.push(s.speaker)
    const assign = new Map()
    for (const l of labels) { const k = names.findIndex(n => n && n.toLowerCase() === l.toLowerCase()); if (k >= 0) assign.set(l, k) }
    const rest = labels.filter(l => !assign.has(l))
    const used = new Set(assign.values())
    // Pitch of each remaining label over its segments (log2(f0/100), null when unvoiced).
    const pitchOf = l => { const ps = segments.filter(s => s.speaker === l).map(s => ctx.pitchOf ? ctx.pitchOf(chunk.t0 + s.start, chunk.t0 + s.end) : null).filter(p => p != null); return ps.length ? ps.reduce((a, b) => a + b, 0) / ps.length : null }
    const sp = ctx.speakerPitch || [null, null]
    const cand = rest.map(l => ({ l, p: pitchOf(l) }))
    if (cand.length === 2 && cand[0].p != null && cand[1].p != null && sp[0] != null && sp[1] != null && !used.size) {
      const keep = Math.abs(cand[0].p - sp[0]) + Math.abs(cand[1].p - sp[1]), swap = Math.abs(cand[0].p - sp[1]) + Math.abs(cand[1].p - sp[0])
      assign.set(cand[0].l, keep <= swap ? 0 : 1); assign.set(cand[1].l, keep <= swap ? 1 : 0)
    } else {
      for (const c of cand) {
        const free = [0, 1].filter(k => !used.has(k))
        if (!free.length) break
        let k = -1
        if (c.p != null) {
          const known = free.filter(k2 => sp[k2] != null)
          if (known.length) { const best = known.reduce((a, b) => Math.abs(c.p - sp[a]) <= Math.abs(c.p - sp[b]) ? a : b); if (Math.abs(c.p - sp[best]) < PITCH_MATCH) k = best }
          if (k < 0) { const unknown = free.filter(k2 => sp[k2] == null); if (unknown.length) k = unknown[0]; else if (known.length) k = known.reduce((a, b) => Math.abs(c.p - sp[a]) <= Math.abs(c.p - sp[b]) ? a : b) }
        }
        if (k < 0 && ctx.localVote) { const segs = segments.filter(s => s.speaker === c.l), v = segs.map(s => ctx.localVote(chunk.t0 + s.start, chunk.t0 + s.end)).filter(x => x >= 0); if (v.length) { const ones = v.filter(x => x === 1).length; const m = ones * 2 > v.length ? 1 : 0; if (free.includes(m)) k = m } }
        if (k < 0) k = free[0]
        assign.set(c.l, k); used.add(k)
      }
    }
    for (const s of segments) {
      let k = s.speaker ? assign.get(s.speaker) : undefined
      if (k === undefined) k = ctx.localVote ? ctx.localVote(chunk.t0 + s.start, chunk.t0 + s.end) : -1
      out.push({ t0: round3(chunk.t0 + s.start), t1: round3(chunk.t0 + Math.max(s.end, s.start)), speaker: k, label: s.speaker || '', text: String(s.text || '').trim() })
    }
    return out
  }
  const round3 = v => Math.round(v * 1000) / 1000

  // A clean stretch of each person for the known-speaker references: their longest segment in
  // this chunk (≥ min s) that no other segment overlaps. Returns sample ranges into chunk.pcm.
  function refCandidates(mapped, chunk, min = 1.5) {
    const out = [null, null]
    for (const s of mapped) {
      if (s.speaker !== 0 && s.speaker !== 1) continue
      const d = s.t1 - s.t0
      if (d < min) continue
      if (mapped.some(o => o !== s && o.speaker !== s.speaker && o.t0 < s.t1 && o.t1 > s.t0)) continue
      if (!out[s.speaker] || d > out[s.speaker].dur) out[s.speaker] = { dur: d, a: Math.max(0, Math.round((s.t0 - chunk.t0 + .05) * CONV_RATE)), b: Math.min(chunk.pcm.length, Math.round((s.t1 - chunk.t0 - .05) * CONV_RATE)) }
    }
    return out
  }

  // ── The conversation's numbers from the transcript ─────────────────────────────────────────
  // Turns = runs of one speaker. An interruption = the next person starts before the last one
  // finished, or within 0.2 s of it; overlap = seconds both talked at once.
  const STOP = new Set('a an and are as at be been but by can could did do does doing done for from had has have he her him his how i if in into is it its just like me my no not of oh ok okay on or our out so some that the their them then there they this to too um uh up us was we well were what when where which who why will with would yeah yes you your i\'m it\'s that\'s don\'t i\'ve you\'re we\'re really kind sort know think mean right just gonna get got go going'.split(' '))
  const words = text => String(text).toLowerCase().replace(/[^a-z0-9' ]+/g, ' ').split(/\s+/).filter(w => w.length > 2 && !STOP.has(w)).map(w => w.replace(/(ing|ed|es|s)$/, ''))
  function turnsOf(segments) {
    const turns = []
    for (const s of segments) {
      if (s.speaker !== 0 && s.speaker !== 1) continue
      const last = turns[turns.length - 1]
      if (last && last.speaker === s.speaker && s.t0 - last.t1 < 1.5) { last.t1 = Math.max(last.t1, s.t1); last.text += ' ' + s.text }
      else turns.push({ speaker: s.speaker, t0: s.t0, t1: s.t1, text: s.text })
    }
    return turns
  }
  function convStats(segments, now, windowSec = 120) {
    const seg = segments.filter(s => (s.speaker === 0 || s.speaker === 1) && s.t1 >= now - windowSec)
    const talk = [0, 0]; for (const s of seg) talk[s.speaker] += Math.max(0, Math.min(s.t1, now) - Math.max(s.t0, now - windowSec))
    const turns = turnsOf(seg)
    let interrupts = 0, overlap = 0, pick = 0, pickN = 0
    for (let i = 1; i < turns.length; i++) {
      const a = turns[i - 1], b = turns[i]
      if (b.t0 < a.t1 + .2) interrupts++
      overlap += Math.max(0, Math.min(a.t1, b.t1) - b.t0)
      const wa = new Set(words(a.text).slice(-30)), wb = new Set(words(b.text).slice(0, 30))
      if (wa.size && wb.size) { let n = 0; for (const w of wb) if (wa.has(w)) n++; pick += n / Math.min(wa.size, wb.size); pickN++ }
    }
    const span = Math.max(10, Math.min(windowSec, now - (seg[0]?.t0 ?? now)))
    const total = talk[0] + talk[1]
    return {
      talk, share: total > 1 ? talk[0] / total : .5, turns: turns.length, turnsPerMin: Math.max(0, turns.length - 1) * 60 / span,
      interruptsPerMin: interrupts * 60 / span, overlapSec: overlap, lexicalPickup: pickN ? clamp(pick / pickN * 2, 0, 1) : null, wordsPerMin: seg.reduce((n, s) => n + String(s.text).split(/\s+/).filter(Boolean).length, 0) * 60 / span,
    }
  }
  // The lines for one analysis call: the last windowSec of turns, oldest first.
  function analyzeLines(segments, now, windowSec = 120, max = 40) {
    return turnsOf(segments.filter(s => s.t1 >= now - windowSec)).slice(-max).map(t => ({ t: round3(t.t0), speaker: t.speaker, text: t.text.slice(0, 600) }))
  }

  // ── Timeline: record while live, replay later ──────────────────────────────────────────────
  // frames: {t, sp (-1/0/1), lv [a, b], share} at ~4 Hz from the mic; analyses: {t, state, …}.
  function lastAtOrBefore(arr, t) {
    let lo = 0, hi = arr.length - 1, best = -1
    while (lo <= hi) { const m = (lo + hi) >> 1; if (arr[m].t <= t) { best = m; lo = m + 1 } else hi = m - 1 }
    return best
  }
  function timelineAt(session, t) {
    const fi = lastAtOrBefore(session.frames || [], t), ai = lastAtOrBefore(session.analyses || [], t)
    return { frame: fi >= 0 ? session.frames[fi] : null, analysis: ai >= 0 ? session.analyses[ai] : null, index: ai }
  }
  function sessionSeconds(session) {
    const f = session.frames || [], s = session.segments || [], a = session.analyses || []
    return Math.max(session.seconds || 0, f.length ? f[f.length - 1].t : 0, s.length ? s[s.length - 1].t1 : 0, a.length ? a[a.length - 1].t : 0)
  }
  function newSessionId(d = new Date()) {
    const p = n => String(n).padStart(2, '0')
    return `conv-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`
  }

  // ── The orbs: mapping from state to shape ──────────────────────────────────────────────────
  // the app’s mapping is the default; every line is a slider (0 = off, 1 = default, 2 = double).
  const CONV_MAPPING_DEFS = [
    { key: 'sizeFromShare', name: 'Size ← talk share', min: 0, max: 2, step: .05, value: 1, hint: 'the one who talks more is bigger' },
    { key: 'swellFromVoice', name: 'Swell ← voice now', min: 0, max: 2, step: .05, value: 1, hint: 'the orb of whoever is talking swells with their voice' },
    { key: 'apartWhenPast', name: 'Apart ← talking past', min: 0, max: 2, step: .05, value: 1, hint: 'low engagement pushes the orbs apart' },
    { key: 'wanderWhenPast', name: 'Drift past ← talking past', min: 0, max: 2, step: .05, value: 1, hint: 'low engagement: each orb wanders on its own path, past the other' },
    { key: 'mergeWhenEngaged', name: 'Merge ← engaged', min: 0, max: 2, step: .05, value: 1, hint: 'high engagement draws them together until they overlap' },
    { key: 'bridgeFromPickup', name: 'Threads ← picking up', min: 0, max: 2, step: .05, value: 1, hint: 'points flow between the orbs when replies pick up what the other said' },
    { key: 'spikeFromTension', name: 'Spikes ← tension', min: 0, max: 2, step: .05, value: 1, hint: 'arguing / defensive: sharp and pointy' },
    { key: 'spikeFromInterrupts', name: 'Spikes ← interruptions', min: 0, max: 2, step: .05, value: .5, hint: 'cutting each other off adds spikes' },
    { key: 'softFromWarmth', name: 'Softness ← warmth', min: 0, max: 2, step: .05, value: 1, hint: 'a warm conversation: bigger, softer, fuzzier points' },
    { key: 'warmColour', name: 'Warm colour ← warmth', min: 0, max: 2, step: .05, value: 1, hint: 'amber / rose when it is going well' },
    { key: 'blueFromSad', name: 'Blue ← sad', min: 0, max: 2, step: .05, value: 1, hint: 'sad topics or a low mood turn it blue' },
    { key: 'redFromTension', name: 'Red ← tension', min: 0, max: 2, step: .05, value: .7, hint: 'tension reddens it' },
    { key: 'identityColour', name: 'Person colour', min: 0, max: 1, step: .05, value: .3, hint: 'how much of each person\'s own colour (A gold, B cyan) shows' },
    { key: 'wobbleFromArousal', name: 'Wobble ← energy', min: 0, max: 2, step: .05, value: 1, hint: 'high energy makes the surface move faster' },
    { key: 'smoothing', name: 'Smoothing (s)', min: .2, max: 8, step: .1, value: 2.5, hint: 'how slowly the shape follows a new reading' },
    { key: 'labMix', name: 'Orbs over the lab', min: 0, max: 1, step: .05, value: 1, hint: '1 = only the orbs; lower lets the lab\'s own shape and keys show through' },
  ]
  function defaultMapping() { const m = {}; for (const d of CONV_MAPPING_DEFS) m[d.key] = d.value; return m }
  function cleanMapping(raw) {
    const m = defaultMapping()
    if (raw && typeof raw === 'object') for (const d of CONV_MAPPING_DEFS) { const v = Number(raw[d.key]); if (Number.isFinite(v)) m[d.key] = clamp(v, d.min, d.max) }
    return m
  }
  const IDENTITY = [[1, .78, .3], [.3, .85, 1]] // A gold, B cyan (the CSS uses the same two)
  const NEUTRAL = [.78, .8, .86], WARM = [1, .58, .36], ROSE = [1, .5, .62], BLUE = [.2, .4, 1], HOT = [1, .16, .3]
  const mixc = (a, b, t) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)]
  function moodColour(k, sp, pair, m) {
    let c = NEUTRAL
    const warm = clamp((sp.warmth * .6 + Math.max(0, sp.valence) * .4 + pair.warmth * .3) * m.warmColour - .15, 0, 1)
    c = mixc(c, mixc(WARM, ROSE, clamp(sp.warmth - .4, 0, 1)), warm)
    const sad = clamp((Math.max(0, -sp.valence) * .8 + Math.max(0, -pair.valence) * .6) * (1.2 - .4 * sp.arousal) * m.blueFromSad, 0, 1)
    c = mixc(c, BLUE, sad)
    c = mixc(c, HOT, clamp(pair.tension * (.6 + .4 * sp.arousal) * m.redFromTension, 0, 1))
    return mixc(c, IDENTITY[k], clamp(m.identityColour, 0, 1))
  }
  const NEUTRAL_STATE = { pair: { valence: 0, tension: 0, warmth: .5, engagement: .5, pickup: .5 }, speakers: [{ valence: 0, arousal: .4, warmth: .5, engagement: .5 }, { valence: 0, arousal: .4, warmth: .5, engagement: .5 }], topic: '', summary: '', confidence: 0 }
  // Targets for one moment: the latest analysis (or neutral), the live / recorded audio frame and
  // the transcript stats. Pure, so replay computes exactly what live showed.
  function convTargets(state, frame, stats, m) {
    const st = state || NEUTRAL_STATE, pair = st.pair || NEUTRAL_STATE.pair, sps = st.speakers || NEUTRAL_STATE.speakers
    const share = frame && Number.isFinite(frame.share) ? frame.share : stats && Number.isFinite(stats.share) ? stats.share : .5
    const lv = frame && frame.lv ? frame.lv : [0, 0]
    const eng = clamp(pair.engagement, 0, 1), conf = st.confidence ?? 0
    const intr = stats && Number.isFinite(stats.interruptsPerMin) ? clamp(stats.interruptsPerMin / 8, 0, 1) : 0
    const orbs = [0, 1].map(k => {
      const sp = sps[k] || NEUTRAL_STATE.speakers[k], sh = k === 0 ? share : 1 - share
      return {
        radius: .55 * clamp(1 + m.sizeFromShare * (sh - .5) * 1.3, .35, 1.8),
        swell: clamp(lv[k] * m.swellFromVoice, 0, 1.5),
        spike: clamp(m.spikeFromTension * (pair.tension * .75 + Math.max(0, -sp.valence) * sp.arousal * .25) + m.spikeFromInterrupts * intr * .6, 0, 1.6),
        soft: clamp(m.softFromWarmth * (sp.warmth * .7 + pair.warmth * .3) * (1 - pair.tension), 0, 1),
        wobble: clamp((.12 + sp.arousal * .8) * m.wobbleFromArousal, 0, 1.6),
        colour: moodColour(k, sp, pair, m),
      }
    })
    return {
      orbs, engagement: eng, confidence: conf,
      separation: clamp((.3 + (1 - eng) * 1.8 * m.apartWhenPast) * (1 - clamp(m.mergeWhenEngaged * smooth(.55, 1, eng) * .85, 0, .95)), 0, 3),
      wander: clamp((1 - eng) * .95 * m.wanderWhenPast, 0, 2),
      bridge: clamp((pair.pickup * .6 + eng * .4) * m.bridgeFromPickup * smooth(.25, .7, eng), 0, 1.5),
      speaking: frame ? frame.sp : -1,
    }
  }
  // The living object: every value glides to its target (time constant = smoothing; voice swell
  // faster), the orbs drift on their own Lissajous paths and avoid passing through each other
  // unless engaged. uniforms() packs it for the renderer (render/cloud.js uConv/uOrb/uOrbF/uOrbC).
  class OrbVisual {
    constructor() { this.t = 0; this.cur = null; this.pos = [[-.6, 0], [.6, 0]]; this.out = new Float32Array(4 + 8 + 8 + 6) }
    reset() { this.cur = null }
    step(target, dt, m, mix = 1) {
      this.t += dt
      const k = 1 - Math.exp(-dt / Math.max(.05, m.smoothing)), kv = 1 - Math.exp(-dt / .12)
      if (!this.cur) this.cur = JSON.parse(JSON.stringify(target))
      const c = this.cur
      for (const key of ['engagement', 'separation', 'wander', 'bridge']) c[key] += (target[key] - c[key]) * k
      for (let i = 0; i < 2; i++) {
        const a = c.orbs[i], b = target.orbs[i]
        for (const key of ['radius', 'spike', 'soft', 'wobble']) a[key] += (b[key] - a[key]) * k
        a.swell += (b.swell - a.swell) * kv
        for (let j = 0; j < 3; j++) a.colour[j] += (b.colour[j] - a.colour[j]) * k
      }
      // Positions in the camera's screen plane (x right, y up), world units.
      const t = this.t, w = c.wander, half = c.separation / 2
      const path = [[-half + w * 1.15 * Math.sin(t * .23), w * .6 * Math.sin(t * .37 + 1.3)], [half + w * 1.15 * Math.sin(t * .19 + 2.4), w * .6 * Math.sin(t * .31 + 4.1)]]
      const kp = 1 - Math.exp(-dt / .6)
      for (let i = 0; i < 2; i++) { this.pos[i][0] += (path[i][0] - this.pos[i][0]) * kp; this.pos[i][1] += (path[i][1] - this.pos[i][1]) * kp }
      // Talking past: they slide past each other but never through (until engagement lets them merge).
      const P = this.pos, minD = (c.orbs[0].radius + c.orbs[1].radius) * (1.35 - 1.3 * smooth(.45, .85, c.engagement))
      let dx = P[1][0] - P[0][0], dy = P[1][1] - P[0][1], d = Math.hypot(dx, dy)
      if (d < minD) { if (d < 1e-4) { dx = 1; dy = 0; d = 1 } const push = (minD - Math.min(d, minD)) / 2, ux = dx / d, uy = dy / d; P[0][0] -= ux * push; P[0][1] -= uy * push; P[1][0] += ux * push; P[1][1] += uy * push }
      const o = this.out
      o[0] = clamp(mix, 0, 1); o[1] = t; o[2] = c.bridge; o[3] = c.engagement
      for (let i = 0; i < 2; i++) {
        const a = c.orbs[i]
        o[4 + i * 4] = this.pos[i][0]; o[5 + i * 4] = this.pos[i][1]; o[6 + i * 4] = 0; o[7 + i * 4] = a.radius * (1 + .22 * a.swell)
        o[12 + i * 4] = a.spike; o[13 + i * 4] = a.wobble; o[14 + i * 4] = a.soft; o[15 + i * 4] = a.swell
        o[20 + i * 3] = a.colour[0]; o[21 + i * 3] = a.colour[1]; o[22 + i * 3] = a.colour[2]
      }
      return o
    }
  }
  // A colour for the course strip under the scrubber (what the conversation felt like over time).
  function courseColour(state, m) {
    const st = state || NEUTRAL_STATE
    const a = moodColour(0, st.speakers[0], st.pair, { ...m, identityColour: 0 }), b = moodColour(1, st.speakers[1], st.pair, { ...m, identityColour: 0 })
    return mixc(a, b, .5)
  }

  const api = {
    CONV_RATE, ConvResampler: Resampler, convEncodeWav: encodeWav, convBase64: toBase64, ConvChunker: Chunker,
    convMapSegments: mapSegments, convRefCandidates: refCandidates, convTurns: turnsOf, convStats, convAnalyzeLines: analyzeLines, convWords: words,
    convTimelineAt: timelineAt, convSessionSeconds: sessionSeconds, convNewSessionId: newSessionId,
    CONV_MAPPING_DEFS, convDefaultMapping: defaultMapping, convCleanMapping: cleanMapping, convMoodColour: moodColour, convTargets, ConvOrbVisual: OrbVisual, convCourseColour: courseColour,
    CONV_IDENTITY: IDENTITY, CONV_NEUTRAL_STATE: NEUTRAL_STATE, CONV_UNIFORM_FLOATS: 26,
  }
  if (typeof module !== 'undefined') module.exports = api
  if (root) Object.assign(root.VizCore = root.VizCore || {}, api)
})(typeof window !== 'undefined' ? window : null)
