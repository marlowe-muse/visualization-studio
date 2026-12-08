(function (root) {
  'use strict'
  const C = typeof module !== 'undefined' ? require('./effects.js') : root.VizCore
  const reserved = ['Space', 'Tab', 'Backquote', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'BracketLeft', 'BracketRight', 'Slash', 'Enter', 'Escape', 'Minus', 'Equal', 'Backspace', 'Comma', 'Period', 'Semicolon', 'Quote', 'Backslash']
  const keyOrder = 'ASDFGHJKLQWERTYUIOPZXCVBNM1234567890'.split('').map(k => /\d/.test(k) ? 'Digit' + k : 'Key' + k)
  const order = ['pulse', 'shock', 'scatter', 'flash', 'implode', 'spin', 'twist', 'explode', 'glitch', 'ripple', 'squash', 'stretch', 'jitter', 'vortex', 'rain', 'wobble', 'freeze', 'strobe', 'split', 'hue', 'invert', 'shrink', 'grow', 'trail', 'camera', 'morph']
  // 2026-11-28 (v0.19.0, task-1313) the two Ferro Sim pad banks. They are not effect banks (no GPU effect slots):
  // their 16 "effects" are pad actions core/ferro-sim.js runs (app.fire routes the ids there). Index = pad index
  // (0 = bottom-left, MIDI note 36, as the pad grid numbers them), so key A = pad 1, S = pad 2, …
  //   9 · Ferro pull: pad i pulls the fluid toward spot i, laid out like the pad grid inside the round window.
  //   10 · Ferro FX: Push, Spikes, Split, Orbit, Let go (the player’s yes to all five, 2026-11-28 21:52) + the existing triggers.
  const FERRO_FX_ORDER = ['ffx-pulse1', 'ffx-pulse2', 'ffx-flip', 'ffx-fresh', 'ffx-squeeze', 'ffx-swirl', 'ffx-stir', 'ffx-shake', 'ffx-split-lr', 'ffx-split-ud', 'ffx-orbit-cw', 'ffx-orbit-ccw', 'ffx-push', 'ffx-spikes', 'ffx-spikes-soft', 'ffx-letgo']
  const ferroBanks = [{ id: 9, name: 'Ferro pull', effects: Array.from({ length: 16 }, (_, i) => 'fpull-' + i) }, { id: 10, name: 'Ferro FX', effects: FERRO_FX_ORDER.slice() }]
  const isFerroBank = id => id === 9 || id === 10
  const isFerroPadId = id => typeof id === 'string' && /^(fpull-\d+|ffx-[a-z0-9-]+)$/.test(id)
  // Bank n's effects in key order (A S D … across the rows). Bank 1 keeps its hand-picked order.
  function bankOrder(bank = 1) { return bank === 1 ? order.slice() : ((isFerroBank(bank) ? ferroBanks : C.banks).find(b => b.id === bank)?.effects || []).slice() }
  // Letters first; once a bank's effects run out the remaining keys repeat it at half intensity
  // (bank 1: 26 effects on the letters, digits = the home row at ½).
  function defaultKeymap(bank = 1) {
    const map = {}, list = bankOrder(bank)
    if (!list.length) return map
    keyOrder.forEach((code, i) => { map[code] = { id: list[i % list.length], intensity: i < list.length ? 1 : .5 } })
    return map
  }
  const bankIds = () => C.banks.map(b => b.id)
  const bankName = id => C.banks.find(b => b.id === id)?.name || ferroBanks.find(b => b.id === id)?.name || 'Bank ' + id
  // Every bank a pad can play: the effect banks, then the two Ferro Sim banks.
  const allBankIds = () => bankIds().concat(ferroBanks.map(b => b.id))
  // state.keymap is bank 1 (unchanged since v0.1); other banks live in state.bankKeymaps[id].
  function keymapFor(state, bank) {
    if (bank === 1 || !state) return state?.keymap || {}
    if (isFerroBank(bank)) return defaultKeymap(bank)   // fixed (never remapped or saved)
    state.bankKeymaps = state.bankKeymaps || {}
    return state.bankKeymaps[bank] || (state.bankKeymaps[bank] = defaultKeymap(bank))
  }
  const activeKeymap = state => keymapFor(state, state?.bank || 1)
  function nextBank(current, delta) { const ids = bankIds(), i = ids.indexOf(current); return ids[((i < 0 ? 0 : i) + delta + ids.length * 4) % ids.length] }
  // Alt+N (the web: Chrome keeps Ctrl+1…8 for its tabs), Alt+Shift+N, or Ctrl+N where it arrives
  // (the APK, full screen) → bank N, or null. Uses event.code, so Shift / layouts do not matter.
  function bankForKey(event) {
    const m = /^(?:Digit|Numpad)([1-9])$/.exec(event?.code || '')
    if (!m || !(event.altKey || event.ctrlKey) || event.metaKey) return null
    const id = +m[1]
    return bankIds().includes(id) ? id : null
  }
  function isEffectCode(code) { return /^(Key[A-Z]|Digit[0-9])$/.test(code) && !reserved.includes(code) }
  function remap(map, oldCode, newCode) {
    if (!isEffectCode(newCode) || !map[oldCode]) return false
    if (oldCode === newCode) return true
    const old = map[oldCode]
    if (map[newCode]) map[oldCode] = map[newCode]
    else delete map[oldCode]
    map[newCode] = old
    return true
  }
  function label(code) { return code.replace(/^(Key|Digit)/, '') }
  const api = { reserved, keyOrder, defaultKeymap, bankOrder, ferroBanks, isFerroBank, isFerroPadId, allBankIds, keymapFor, activeKeymap, nextBank, bankForKey, bankName, bankIds, isEffectCode, remap, keyLabel: label, padOrder: order.slice(0, 24) }
  if (typeof module !== 'undefined') module.exports = api
  if (root) Object.assign(root.VizCore, api)
})(typeof window !== 'undefined' ? window : null)
