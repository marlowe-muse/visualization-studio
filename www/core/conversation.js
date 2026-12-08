(function (root) {
  'use strict'
  // 2026-11-04 Conversation mode (prototype): real-time conversation visualizer. Pure logic, shared with
  // the Node tests: per-frame voice features from the mic, a voice-activity detector, a two-speaker
  // split by voice pitch (+ brightness), and the conversation's numbers (talk time per speaker,
  // turns, quick switches, long pauses). input/conversation.js feeds it; nothing is recorded,
  // transcribed or sent anywhere — every frame is analysed and dropped.
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v))
  const F0_MIN = 70, F0_MAX = 400

  // Pitch by normalised autocorrelation on a 2× decimated window (cheap enough for a phone at
  // 60 fps). Returns { f0 (Hz, 0 = unvoiced), clarity 0…1 }. Takes the first lag whose clarity is
  // within 88 % of the best, which avoids the classic one-octave-low error.
  const PITCH_SCR = { d: new Float32Array(1024), r: new Float32Array(512) }
  function pitch(time, sampleRate) {
    const sr = sampleRate / 2, n = Math.min(PITCH_SCR.d.length, Math.floor(time.length / 2)), d = PITCH_SCR.d
    for (let i = 0; i < n; i++) d[i] = (time[2 * i] + time[2 * i + 1]) * .5
    const minLag = Math.max(2, Math.floor(sr / F0_MAX)), maxLag = Math.min(Math.ceil(sr / F0_MIN), Math.floor(n / 2), PITCH_SCR.r.length - 2)
    const w = n - maxLag
    if (w < 64 || maxLag <= minLag + 2) return { f0: 0, clarity: 0 }
    let e0 = 0; for (let i = 0; i < w; i++) e0 += d[i] * d[i]
    if (e0 < 1e-9) return { f0: 0, clarity: 0 }
    const r = PITCH_SCR.r
    let best = 0
    for (let lag = minLag - 1; lag <= maxLag + 1; lag++) {
      let c = 0, e1 = 0
      for (let i = 0; i < w; i++) { const b = d[i + lag]; c += d[i] * b; e1 += b * b }
      r[lag] = c / Math.sqrt(e0 * e1 + 1e-12)
      if (lag >= minLag && lag <= maxLag && r[lag] > best) best = r[lag]
    }
    if (best < .5) return { f0: 0, clarity: Math.max(0, best) }
    for (let lag = minLag; lag <= maxLag; lag++) {
      if (r[lag] >= best * .88 && r[lag] >= r[lag - 1] && r[lag] >= r[lag + 1]) {
        const a = r[lag - 1], b = r[lag], c = r[lag + 1], den = a - 2 * b + c, off = den < 0 ? clamp(.5 * (a - c) / den, -.5, .5) : 0
        return { f0: sr / (lag + off), clarity: b }
      }
    }
    return { f0: 0, clarity: best }
  }

  // Spectral centroid (Hz) of the voice band 150–4000 Hz from an AnalyserNode dB spectrum.
  function centroid(freqDb, sampleRate) {
    const bin = sampleRate / 2 / freqDb.length, lo = Math.max(1, Math.floor(150 / bin)), hi = Math.min(freqDb.length - 1, Math.ceil(4000 / bin))
    let num = 0, den = 0
    for (let i = lo; i <= hi; i++) { const v = freqDb[i]; if (!Number.isFinite(v)) continue; const p = Math.pow(10, v / 10); num += p * i * bin; den += p }
    return den > 0 ? num / den : 0
  }

  // One analysis frame: loudness (dBFS), pitch, brightness.
  function frameFeatures(time, freqDb, sampleRate) {
    let s = 0; for (let i = 0; i < time.length; i++) s += time[i] * time[i]
    const rms = Math.sqrt(s / Math.max(1, time.length)), db = 20 * Math.log10(rms + 1e-9)
    const p = db > -70 ? pitch(time, sampleRate) : { f0: 0, clarity: 0 }
    return { db, f0: p.f0, clarity: p.clarity, centroid: freqDb ? centroid(freqDb, sampleRate) : 0 }
  }

  // Voice activity: an adaptive noise floor (drops fast, rises slowly over ~20 s) and a margin
  // above it; speech needs 60 ms to start and hangs on 300 ms so syllable gaps are not pauses.
  class Vad {
    constructor(opt = {}) { this.margin = opt.margin ?? 10; this.minDb = opt.minDb ?? -62; this.floor = -60; this.on = false; this.above = 0; this.below = 0; this.level = 0 }
    update(db, dt) {
      if (db < this.floor) this.floor += (db - this.floor) * Math.min(1, dt * 8)
      else this.floor += (db - this.floor) * Math.min(1, dt * .05)
      this.floor = clamp(this.floor, -100, -25)
      const thr = Math.max(this.minDb, this.floor + this.margin), loud = db > thr
      if (loud) { this.above += dt; this.below = 0 } else { this.below += dt; this.above = 0 }
      if (!this.on && this.above >= .06) this.on = true
      if (this.on && this.below >= .3) this.on = false
      this.level = clamp((db - thr) / 24, 0, 1)
      return this.on
    }
  }

  // Two-speaker split. A voice frame is the point (octaves of pitch above 100 Hz, ½ × octaves of
  // brightness above 1 kHz). The first voice heard starts group A; frames clearly away from it
  // (≥ 0.35 octave) are collected and, once 8 have arrived, start group B. After that each frame
  // joins the nearer group and nudges its centre. teach(k) = a held "A / B is talking" button:
  // those frames train group k directly (and can create it).
  const NEW_VOICE = .35, NEW_FRAMES = 8
  function featurePoint(f) { return [Math.log2(f.f0 / 100), f.centroid > 0 ? .5 * Math.log2(f.centroid / 1000) : 0] }
  class SpeakerSplit {
    constructor() { this.reset() }
    reset() { this.mean = [null, null]; this.var = [.02, .02]; this.n = [0, 0]; this.cand = []; this.taught = [0, 0] }
    get ready() { return this.mean[0] != null && this.mean[1] != null }
    dist(k, x) { const m = this.mean[k]; return Math.hypot(x[0] - m[0], x[1] - m[1]) }
    learn(k, x, rate) {
      if (this.mean[k] == null) { this.mean[k] = x.slice(); this.n[k] = 1; return }
      const m = this.mean[k], d0 = x[0] - m[0]
      m[0] += d0 * rate; m[1] += (x[1] - m[1]) * rate
      this.var[k] += (d0 * d0 - this.var[k]) * rate; this.n[k]++
    }
    rate(k) { return Math.max(.004, .5 / (this.n[k] + 1)) }
    // Returns 0 / 1 (which group the frame belongs to) or -1 (a possible new voice, not decided yet).
    classify(f) {
      const x = featurePoint(f)
      if (this.mean[0] == null && this.mean[1] == null) { this.learn(0, x, 1); return 0 }
      if (!this.ready) {
        const have = this.mean[0] != null ? 0 : 1, other = 1 - have
        if (this.dist(have, x) < NEW_VOICE) { this.learn(have, x, this.rate(have)); this.cand = []; return have }
        this.cand.push(x)
        if (this.cand.length < NEW_FRAMES) return -1
        const c = this.cand; this.mean[other] = [c.reduce((t, p) => t + p[0], 0) / c.length, c.reduce((t, p) => t + p[1], 0) / c.length]; this.n[other] = c.length; this.cand = []
        return other
      }
      const k = this.dist(0, x) <= this.dist(1, x) ? 0 : 1
      this.learn(k, x, this.rate(k))
      return k
    }
    teach(k, f) { const x = featurePoint(f); this.taught[k]++; this.learn(k, x, this.mean[k] == null ? 1 : .06); this.cand = [] }
    // How far apart the two voices are, in octaves of pitch, against their spread.
    separation() {
      if (!this.ready) return { octaves: 0, score: 0, label: this.mean[0] != null || this.mean[1] != null ? 'one voice so far' : 'learning' }
      const oct = Math.abs(this.mean[0][0] - this.mean[1][0]), score = oct / (Math.sqrt(this.var[0]) + Math.sqrt(this.var[1]) + .05)
      return { octaves: oct, score, label: score >= 1.5 ? 'good' : score >= .8 ? 'fair' : 'poor' }
    }
    pitchHz(k) { return this.mean[k] ? 100 * Math.pow(2, this.mean[k][0]) : 0 }
  }

  // The conversation: who is talking now (with hysteresis so one stray frame never flips it),
  // talk seconds and turns per speaker, quick switches (the other voice comes in with < 150 ms of
  // silence: talking over or right on top of each other), long pauses (≥ 2 s), turns per minute.
  const QUICK = .15, LONG_PAUSE = 2, PENDING_MAX = .25
  class Conversation {
    constructor(opt = {}) { this.vad = new Vad(opt.vad); this.split = new SpeakerSplit(); this.reset() }
    reset() {
      this.split.reset()
      this.talk = [0, 0]; this.turns = [0, 0]; this.quick = 0; this.longPauses = 0; this.elapsed = 0
      this.speaker = -1; this.last = -1; this.ev = 0; this.pending = 0; this.silence = 0; this.speechRun = 0
      this.manual = -1; this.turnStart = 0; this.longest = [0, 0]; this.turnLen = 0; this.switches = []; this.gaps = []; this.level = [0, 0]; this.speaking = false; this.paused = false
    }
    setManual(k) { this.manual = k === 0 || k === 1 ? k : -1 }
    // One frame. f = frameFeatures(); returns { speaking, speaker, level, events[] }.
    update(f, dt) {
      dt = clamp(dt, 0, .1); this.elapsed += dt
      const wasSpeaking = this.speaking
      const speaking = this.vad.update(f.db, dt), voiced = speaking && f.f0 > 0 && f.clarity >= .6, events = []
      let vote = 0
      if (this.manual >= 0) { if (voiced) this.split.teach(this.manual, f) }
      else if (voiced) { const k = this.split.classify(f); if (k >= 0) vote = k === 0 ? 1 : -1 }
      // Evidence: a leaky sum of voiced votes (+ = A, − = B), time constant 0.4 s; it starts
      // again from zero after every silence, so a new speaker is not judged by the last one.
      this.ev = speaking ? this.ev * Math.exp(-dt / .4) + vote * dt : 0
      let next = this.speaker
      if (!speaking) next = -1
      else if (this.manual >= 0) next = this.manual
      else if (this.speaker < 0) { if (this.ev > .05) next = 0; else if (this.ev < -.05) next = 1 }
      else if (this.speaker === 0 && this.ev < -.12) next = 1
      else if (this.speaker === 1 && this.ev > .12) next = 0
      if (speaking) {
        if (next >= 0) this.talk[next] += dt + this.pending, this.pending = 0
        else if (this.pending < PENDING_MAX) this.pending += dt // the first ~100 ms before the voice is known
        this.speechRun += dt
      } else this.pending = 0
      // The gap before this speech run (a new voice is recognised a few frames AFTER it starts,
      // so the silence counter has already been reset by then).
      if (speaking && !wasSpeaking) this.lastGap = this.silence
      if (next >= 0 && next !== this.speaker) {
        const gap = this.speechRun < 1 ? this.lastGap || 0 : 0
        if (next !== this.last) {
          if (this.last >= 0) {
            const quick = gap < QUICK
            if (quick) this.quick++
            this.switches.push(this.elapsed); this.gaps.push(gap); if (this.gaps.length > 12) this.gaps.shift()
            events.push({ type: quick ? 'quick' : 'turn', speaker: next, gap })
          } else events.push({ type: 'start', speaker: next, gap })
          if (this.last >= 0) this.longest[this.last] = Math.max(this.longest[this.last], this.turnLen)
          this.turns[next]++; this.turnLen = 0; this.last = next
        }
      }
      if (next >= 0) this.turnLen += dt
      if (speaking) { this.silence = 0; this.paused = false } else {
        this.silence += dt; this.speechRun = 0
        if (!this.paused && this.silence >= LONG_PAUSE && this.last >= 0) { this.paused = true; this.longPauses++; events.push({ type: 'pause', speaker: this.last, gap: this.silence }) }
      }
      this.speaker = next; this.speaking = speaking
      for (let k = 0; k < 2; k++) this.level[k] += ((k === next ? this.vad.level : 0) - this.level[k]) * Math.min(1, dt * 12)
      while (this.switches.length && this.switches[0] < this.elapsed - 60) this.switches.shift()
      return { speaking, speaker: next, level: this.vad.level, events }
    }
    share() { const t = this.talk[0] + this.talk[1]; return t > .5 ? this.talk[0] / t : .5 }
    summary() {
      const sep = this.split.separation(), g = this.gaps
      return {
        talk: this.talk.slice(), share: this.share(), turns: this.turns.slice(), quick: this.quick, longPauses: this.longPauses, elapsed: this.elapsed,
        speaker: this.speaker, manual: this.manual, turnsPerMin: this.elapsed > 0 ? this.switches.length * 60 / Math.min(60, Math.max(10, this.elapsed)) : 0,
        meanGap: g.length ? g.reduce((a, b) => a + b, 0) / g.length : 0, longest: [Math.max(this.longest[0], this.last === 0 ? this.turnLen : 0), Math.max(this.longest[1], this.last === 1 ? this.turnLen : 0)],
        split: sep.label, splitScore: sep.score, pitch: [this.split.pitchHz(0), this.split.pitchHz(1)], taught: this.split.taught.slice(), floorDb: this.vad.floor
      }
    }
  }

  // What the blob shows: A's share of the surface (the boundary sits at cos = 1 − 2 × share, so
  // the coloured cap's AREA is the talk-time share), each side's swell (loudness of whoever is
  // talking, smoothed), and a "tempo" 0…1 from turns per minute (fast back-and-forth livens it).
  class ConversationVisual {
    constructor() { this.shareA = .5; this.swell = [0, 0]; this.tempo = 0 }
    update(conv, dt) {
      const s = conv.summary(), k = Math.min(1, dt * 1.5)
      this.shareA += (s.share - this.shareA) * k
      for (let i = 0; i < 2; i++) this.swell[i] += (conv.level[i] - this.swell[i]) * Math.min(1, dt * 10)
      this.tempo += (clamp(s.turnsPerMin / 20, 0, 1) - this.tempo) * Math.min(1, dt * .5)
      return this
    }
    boundary() { return clamp(1 - 2 * this.shareA, -.96, .96) }
  }

  function formatTime(sec) { sec = Math.max(0, Math.floor(sec)); return Math.floor(sec / 60) + ':' + String(sec % 60).padStart(2, '0') }

  const api = { convPitch: pitch, convCentroid: centroid, convFrameFeatures: frameFeatures, ConvVad: Vad, SpeakerSplit, Conversation, ConversationVisual, convFeaturePoint: featurePoint, convFormatTime: formatTime, CONV_QUICK_S: QUICK, CONV_LONG_PAUSE_S: LONG_PAUSE }
  if (typeof module !== 'undefined') module.exports = api
  if (root) Object.assign(root.VizCore = root.VizCore || {}, api)
})(typeof window !== 'undefined' ? window : null)
