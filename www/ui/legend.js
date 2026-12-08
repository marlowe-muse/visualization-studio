(function (root) {
  'use strict'
  const C = root.VizCore
  function create(app) {
    const el = document.getElementById('legend'), caps = new Map(), timers = new Map()
    function render() {
      caps.clear(); el.replaceChildren()
      const head = document.createElement('div'); head.className = 'legend-head'
      const title = document.createElement('h2'); title.textContent = 'Play the cloud'
      const bank = app.state.bank || 1, keymap = C.activeKeymap(app.state)
      const bankChip = document.createElement('span'); bankChip.className = 'legend-bank bank-' + bank; bankChip.textContent = 'Bank ' + bank + ' · ' + C.bankName(bank)
      const version = document.createElement('small'); version.textContent = 'v' + root.VIZLAB_VERSION
      const close = document.createElement('button'); close.textContent = '×'; close.setAttribute('aria-label', 'Close legend'); close.onclick = () => app.toggleLegend(false)
      head.append(title, bankChip, version, close); el.append(head)
      const hint = document.createElement('p'); hint.className = 'legend-hint'; hint.textContent = 'Drum on the keys. Alt+1 … Alt+' + C.banks.length + ' = effect bank (' + C.banks.map(b => b.id + ' ' + b.name).join(', ') + '). Alt+G = gate mode (' + (app.state.gate?.on ? 'on: hold a key to keep it out' : 'off') + '). Alt+A = AUTO VJ (' + (app.state.auto?.on ? 'on: it plays, any key takes over' : 'off: the lab plays itself while you take a break') + '). Alt+S (or Numpad *) = ★ favourite the last effect you played' + (lastName() ? ' (now: ' + lastName() + ')' : '') + '. Alt+P = effect spot (' + (app.state.spot?.on ? 'on: drag on the cloud to move it' : 'off') + '), Alt+O = follow hands. Tab = settings, / = this legend, Space = metronome'; el.append(hint)
      const filter = document.createElement('label'), cb = document.createElement('input'); cb.type = 'checkbox'; cb.checked = app.state.ui.favourites
      cb.onchange = () => { app.state.ui.favourites = cb.checked; app.changed(); render(); app.panel.render(); cb.blur() }
      filter.append(cb, ' Show favourites only'); el.append(filter)
      let shown = 0
      for (const row of ['1234567890', 'QWERTYUIOP', 'ASDFGHJKL', 'ZXCVBNM']) {
        const line = document.createElement('div'); line.className = 'key-row'
        for (const letter of row) {
          const code = /\d/.test(letter) ? 'Digit' + letter : 'Key' + letter, binding = keymap[code]
          if (!binding) continue
          // (v0.19.0: the Ferro pull / Ferro FX keys are pad actions, not effects)
          const fi = C.isFerroPadId(binding.id) ? C.fsimFxInfo(binding.id) : null
          const spec = fi || C.effects.find(e => e.id === binding.id), config = fi ? { enabled: true, favourite: false } : app.state.effects[binding.id]
          if (app.state.ui.favourites && !config.favourite) continue
          shown++
          const key = document.createElement('button'); key.className = 'keycap' + (!config.enabled ? ' disabled' : '') + (config.favourite ? ' favourite' : '')
          key.dataset.effect = binding.id
          const b = document.createElement('b'); b.textContent = letter
          const name = document.createElement('span'); name.textContent = spec.name + (binding.intensity < 1 ? ' ½' : '')
          key.append(b, name); key.title = spec.description; key.disabled = !config.enabled
          key.onclick = () => { app.fire(binding.id, app.state.globalIntensity * binding.intensity, 'legend:' + code, false); key.blur() }
          caps.set(code, key); line.append(key)
        }
        el.append(line)
      }
      if (!shown) { const empty = document.createElement('p'); empty.className = 'empty'; empty.textContent = 'Star effects in Settings to put them here.'; el.append(empty) }
      const commands = document.createElement('div'); commands.className = 'legend-controls'
      for (const text of ['[ / ] shape', 'Enter tap tempo', '↑ / ↓ BPM · Shift ×10', '− / = intensity', 'Backspace clear', 'Hold = sustain', 'F11 / ⛶ full screen (double-tap, two-finger tap, Back or Esc = exit)', 'Esc close']) { const span = document.createElement('span'); span.textContent = text; commands.append(span) }
      // Bank 8 · Groove: how to put the bar where the music's is.
      if (bank === 8) { const g = document.createElement('div'); g.className = 'legend-controls'
        for (const text of ['Groove: every effect rides the beat at ' + Math.round(app.state.metronome.bpm) + ' BPM', 'Enter = tap tempo: tap 1 2 3 4, the first tap is the "one"', 'Shift+Enter = the bar starts now (the "one")', 'Speed = beat division (½ · 1 · 2 · 3 · 4 ×) · Size = how big the move', 'A tap rides about a bar and leaves on a beat; hold = keeps dancing']) { const span = document.createElement('span'); span.textContent = text; g.append(span) }
        el.append(g) }
      el.append(commands)
      const mikro = document.createElement('div'); mikro.className = 'legend-controls'
      const buttons = C.paramButtons.map(b => b.button + ' ' + C.effectParams[b.param].name).join(' · ')
      for (const text of ['Mikro: pad = drum + its effect, selects it', 'Buttons pick the parameter: ' + buttons, 'Encoder = set its value (turn fast = bigger steps) · push = reset it', 'Shift + encoder = change the pad\'s effect', 'Shift + pad = select silently · Shift + ◀/▶ = pad', 'Shift + Solo / Mute = previous / next effect bank (in banks 2–' + C.banks.length + ' the pads fire that bank\'s effects in order)', 'Shift + Note Repeat = gate mode (hold a pad = the effect stays out) · Shift + Fixed Vel = quantize', 'Star (Favorites button, Shift optional) = ★ favourite the last effect played; its light = that effect is a favourite', 'Strip: ' + C.stripModeName(app.state.strip.mode) + ' now. Modes: Morph (default) · Warp · Camera · Time spring back on release · Parameter = the value', 'Shift + touch the strip or Perform = next strip mode (Shift + Perform = back)', 'Lock = full screen on / off (only the visuals; the Mikro keeps playing)', 'Auto = AUTO VJ on / off (Shift optional): the lab plays itself; hit any pad and it follows you, then steps back up after a few quiet bars. Its light: bright = it leads, dim = it follows you', 'Keys: , . parameter · Shift+, . effect · ; \' value · \\ strip mode · hold → / ← = strip full / half']) { const span = document.createElement('span'); span.textContent = text; mikro.append(span) }
      el.append(mikro)
    }
    function lastName() { const id = app.state.lastPlayed?.id, e = id && C.effects.find(x => x.id === id); return e ? e.name + (app.state.effects[id]?.favourite ? ' ★' : '') : '' }
    function flash(id) {
      for (const [code, key] of caps) if (key.dataset.effect === id) {
        key.classList.add('lit'); clearTimeout(timers.get(code)); timers.set(code, setTimeout(() => key.classList.remove('lit'), 130))
      }
    }
    render()
    return { render, flash }
  }
  root.VizLegend = { create }
})(window)
