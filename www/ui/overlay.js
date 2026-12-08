(function (root) {
  'use strict'
  // Big on-screen overlay: the selected pad, its effect, the parameter the encoder sets
  // (v0.3; the strip in v0.2) with the Mikro button that picks it, and its value. Fades after a couple of seconds. Until soft takeover picks up,
  // the bar shows both the current value (solid) and the finger (hollow ring).
  function create() {
    const el = document.getElementById('overlay')
    let timer = 0
    const node = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e }
    function show(d, ms = 2200) {
      if (!d) return
      el.replaceChildren()
      const top = node('div', 'ov-pad', d.title), effect = node('div', 'ov-effect' + (d.kind === 'effect' ? ' ov-hot' : ''), d.effect)
      const param = node('div', 'ov-param' + (d.kind === 'param' || d.kind === 'value' ? ' ov-hot' : ''))
      param.append(node('span', 'ov-label', d.label + (d.button ? ' · ' + d.button : '')), node('b', 'ov-value', d.text))
      const bar = node('div', 'ov-bar'), fill = node('i', 'ov-fill'); fill.style.width = (d.norm * 100).toFixed(1) + '%'; bar.append(fill)
      if (d.finger != null && !d.picked) {
        const ring = node('em', 'ov-finger'); ring.style.left = (d.finger * 100).toFixed(1) + '%'; bar.append(ring)
      }
      const C = root.VizCore
      const hint = node('div', 'ov-hint', d.missing ? d.missingLabel + ' is not on ' + d.effect
        : d.finger != null && !d.picked ? 'Slide to ' + d.text + ' to pick up'
        : d.keys.map(k => { const b = C.buttonForParam(k); return (k === d.param ? '▸ ' : '') + C.effectParams[k].name + (b ? ' (' + b.button + ')' : '') }).join('  ·  '))
      el.append(top, effect, param, bar, hint)
      el.hidden = false; el.classList.remove('ov-fade'); void el.offsetWidth
      clearTimeout(timer); timer = setTimeout(() => { el.classList.add('ov-fade'); timer = setTimeout(() => { el.hidden = true }, 450) }, ms)
    }
    // Small corner label for a hit that moved the selection while drumming.
    const chip = document.getElementById('selected-chip')
    function label(d) { if (chip && d) chip.textContent = d.title + ' → ' + d.effect }
    // v0.4: the touch-strip mode, named big when it changes (Shift + strip, Perform, \\, the chip).
    function showMode(mode, settings, ms = 1800) {
      const C = root.VizCore, list = C.stripModesWithSpot ? C.stripModesWithSpot(mode === 'spot' || !!root.VizApp?.state?.spot?.on) : C.stripModes, m = list.find(x => x.id === mode) || list[0]
      el.replaceChildren()
      const extra = mode === 'camera' ? ' · ' + (C.cameraModes.find(c => c.id === settings.camera) || C.cameraModes[0]).name
        : mode === 'morph' ? ' · to ' + (settings.morphTarget >= 0 ? C.shapes[settings.morphTarget] : 'the next shape') : ''
      const param = node('div', 'ov-param ov-hot'); param.append(node('span', 'ov-label', m.name))
      const spring = mode === 'parameter' ? 'soft takeover, stays where you leave it' : mode === 'spot' || settings.hold >= .5 ? 'stays where you leave it' : settings.spring[mode] === false ? 'holds where you lift' : 'springs back when you lift'
      el.append(node('div', 'ov-pad', 'Touch strip · ' + (list.indexOf(m) + 1) + ' / ' + list.length), param,
        node('div', 'ov-effect', m.description + extra), node('div', 'ov-hint', spring + '  ·  Shift + strip or Perform = next mode'))
      el.hidden = false; el.classList.remove('ov-fade'); void el.offsetWidth
      clearTimeout(timer); timer = setTimeout(() => { el.classList.add('ov-fade'); timer = setTimeout(() => { el.hidden = true }, 450) }, ms)
    }
    return { show(d, ms) { label(d); show(d, ms) }, label, showMode, hide() { clearTimeout(timer); el.hidden = true } }
  }
  root.VizOverlay = { create }
})(window)
