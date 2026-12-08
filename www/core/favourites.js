(function (root) {
  'use strict'
  // 2026-11-03 favourites while playing ().
  // The pure half: which hits count as "played", the favourite hotkey, the saved last-played
  // effect and the favourites log (validated on load). The snapshot of an effect's settings for
  // the log lives in live.js (it reuses the live-link parameter specs).
  const C = typeof module !== 'undefined' ? Object.assign({}, require('./effects.js')) : root.VizCore
  const LOG_MAX = 200
  // Sources that are not the player playing: the metronome, tempo sync, ▶ Test / ▶ Play pad,
  // Settings-search previews, Eco's live link and the AUTO VJ (core/auto.js). Everything else
  // (key:, midi:, pad:, legend:, camera hands / body / ball) is a hit he played.
  const NOT_PLAYED = ['beat', 'sync', 'test', 'search', 'eco', 'live', 'auto']
  function isPlayedSource(source) {
    const head = String(source ?? '').split(':')[0]
    return !!head && !NOT_PLAYED.includes(head)
  }
  // The favourite key: Alt+S (S for star; Alt+F is Chrome's menu on Windows), Ctrl+S where it
  // arrives (the APK; in a browser it would be "save page", which this blocks), and Numpad *
  // with no modifier. Shift is allowed with Alt / Ctrl. Plain S stays an effect key.
  function favouriteForKey(event) {
    const code = event?.code || ''
    if (event?.metaKey) return false
    if (code === 'KeyS') return !!(event.altKey || event.ctrlKey)
    if (code === 'NumpadMultiply') return !event.altKey && !event.ctrlKey
    return false
  }
  const effectById = id => C.effects.find(e => e.id === id) || null
  function normalizeLastPlayed(input) {
    if (!input || typeof input !== 'object' || !effectById(input.id)) return null
    return { id: input.id, at: typeof input.at === 'string' ? input.at.slice(0, 40) : '', source: typeof input.source === 'string' ? input.source.slice(0, 40) : '' }
  }
  const finite = v => typeof v === 'number' && Number.isFinite(v)
  function cleanEntry(e) {
    if (!e || typeof e !== 'object' || !effectById(e.id)) return null
    const spec = effectById(e.id), out = { id: e.id, name: spec.name, bank: spec.bank || 1, on: e.on !== false, at: typeof e.at === 'string' ? e.at.slice(0, 40) : '', by: typeof e.by === 'string' ? e.by.slice(0, 20) : '' }
    if (e.params && typeof e.params === 'object') {
      out.params = {}
      for (const [k, v] of Object.entries(e.params).slice(0, 20)) if (/^[a-zA-Z]{1,20}$/.test(k) && (finite(v) || typeof v === 'boolean')) out.params[k] = v
    }
    if (e.lab && typeof e.lab === 'object') {
      const l = e.lab, lab = {}
      if (typeof l.shape === 'string') lab.shape = l.shape.slice(0, 30)
      if (typeof l.palette === 'string') lab.palette = l.palette.slice(0, 30)
      for (const k of ['bpm', 'hue', 'globalIntensity']) if (finite(l[k])) lab[k] = l[k]
      if (typeof l.gate === 'boolean') lab.gate = l.gate
      out.lab = lab
    }
    return out
  }
  function normalizeFavouritesLog(list) { return (Array.isArray(list) ? list : []).map(cleanEntry).filter(Boolean).slice(-LOG_MAX) }
  function appendFavouriteLog(state, entry) {
    const e = cleanEntry(entry); if (!e) return null
    state.favouritesLog = normalizeFavouritesLog(state.favouritesLog).concat(e).slice(-LOG_MAX)
    return e
  }
  const favouriteIds = state => C.effects.filter(e => state.effects?.[e.id]?.favourite).map(e => e.id)
  // The toast text for a favourite toggle.
  function favouriteToast(id, on) {
    const spec = effectById(id); if (!spec) return ''
    return on ? '★ ' + spec.name + ' (bank ' + (spec.bank || 1) + ')' : '☆ ' + spec.name + ' removed'
  }
  const api = { FAV_LOG_MAX: LOG_MAX, isPlayedSource, favouriteForKey, normalizeLastPlayed, normalizeFavouritesLog, appendFavouriteLog, favouriteIds, favouriteToast }
  if (typeof module !== 'undefined') module.exports = api
  if (root) Object.assign(root.VizCore, api)
})(typeof window !== 'undefined' ? window : null)
