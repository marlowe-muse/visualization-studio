import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'

// 2026-11-28 (v0.18.1, task-1311) the player’s phone (Galaxy S24 Ultra, Adreno) showed Ferrofluid mode as one tiny dot.
// GLSL ES 3.00 makes int / uint MEDIUMP by default in fragment shaders, the cloud's update pass is a fragment
// shader, and ferroTgt places every particle with a 32-bit integer hash (fh / fr) scaled by 2^-32. A GPU that
// computes mediump ints in 16 bits gives every particle ~0 for every "random" number, so all of them sit on one
// point. Desktop GPUs run mediump as 32-bit, so the PC renders looked right.

test('every fragment shader of the lab declares precision highp int (and highp float)', () => {
  const dir = new URL('../www/render/', import.meta.url); let fragments = 0
  for (const name of readdirSync(dir).filter(n => n.endsWith('.js'))) {
    const src = readFileSync(new URL(name, dir), 'utf8')
    for (const m of src.matchAll(/`#version 300 es([\s\S]*?)`/g)) {
      const body = m[1]; if (body.includes('gl_Position')) continue   // vertex shaders default to highp
      fragments++
      const head = body.slice(0, 400)
      assert.match(head, /precision\s+highp\s+float\s*;/, name + ': a fragment shader without highp float')
      assert.match(head, /precision\s+highp\s+int\s*;/, name + ': a fragment shader without highp int (mediump ints are 16-bit on phone GPUs): ' + head.slice(0, 120))
    }
  }
  assert.ok(fragments >= 10, 'found the fragment shaders (' + fragments + ')')
})

// The shader's hash, in JS: 32-bit (what highp int gives) and the 16-bit model of a phone's mediump int.
const M = 0xFFFFFFFF
function fh(x, bits) {
  const k = bits === 16 ? 0xFFFF : M
  x &= k; x ^= x >>> 16; x = Math.imul(x, 0x7feb352d) & k; x ^= x >>> 15; x = Math.imul(x, 0x846ca68b) & k; x ^= x >>> 16
  return (x >>> 0) / 4294967296
}
const fr = (id, s, bits) => fh((Math.imul(id, 0x9E3779B9) + Math.imul(s, 0x85EBCA6B) + 0x632BE5AB) >>> 0, bits)

test('the ferro hash spreads particles at 32 bits and collapses them to ~0 at 16 bits (the phone bug)', () => {
  let lo32 = 1, hi32 = 0, hi16 = 0; const bins = new Array(10).fill(0)
  for (let id = 0; id < 65536; id++) {
    const a = fr(id, 1, 32), b = fr(id, 1, 16)
    lo32 = Math.min(lo32, a); hi32 = Math.max(hi32, a); hi16 = Math.max(hi16, b); bins[Math.min(9, Math.floor(a * 10))]++
  }
  assert.ok(lo32 < .01 && hi32 > .99, 'highp: the whole 0..1 range')
  for (const n of bins) assert.ok(n > 5500 && n < 7600, 'highp: even spread ' + bins)
  assert.ok(hi16 < 1 / 65536, 'a 16-bit int: every value below 2^-16, so every particle lands on the same point')
})
