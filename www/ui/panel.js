(function (root) {
  'use strict'
  const C = root.VizCore
  const node = (tag, text, cls) => { const e = document.createElement(tag); if (text != null) e.textContent = text; if (cls) e.className = cls; return e }
  function create(app) {
    const panel = document.getElementById('panel'), controls = new Map(), outputs = new Map()
    let midiMonitor, midiStatus, midiDevices, midiBle, serialStatus, kitBox = null, stripBox = null, camBox = null, bodyBox = null, ballBox = null, lanxiBox = null
    // v0.5: a compact, opaque top block (title + version + ×, then the search box) that stays
    // put while the body scrolls under it, and is built once, so typing never loses focus when
    // the body re-renders (MIDI learn, favourites…). The body starts below it, never under it.
    const top = node('div', null, 'panel-top'), header = node('div', null, 'panel-head'), heading = node('h1', 'Visualizer Lab')
    heading.append(node('small', ' v' + root.VIZLAB_VERSION))
    const closeBtn = node('button', '×', 'panel-close'); closeBtn.type = 'button'; closeBtn.setAttribute('aria-label', 'Close settings'); closeBtn.onclick = () => { app.togglePanel(false); closeBtn.blur() }
    header.append(heading, closeBtn)
    const searchRow = node('div', null, 'panel-search'), searchBox = node('input'), clearBtn = node('button', '×', 'search-clear')
    searchBox.type = 'search'; searchBox.id = 'panel-search'; searchBox.placeholder = 'Search effects, shapes, settings…'; searchBox.setAttribute('aria-label', 'Search effects and settings')
    searchBox.autocomplete = 'off'; searchBox.spellcheck = false; searchBox.setAttribute('autocapitalize', 'off'); searchBox.setAttribute('autocorrect', 'off'); searchBox.setAttribute('enterkeyhint', 'search')
    clearBtn.type = 'button'; clearBtn.setAttribute('aria-label', 'Clear search'); clearBtn.hidden = true
    searchRow.append(searchBox, clearBtn); top.append(header, searchRow)
    const results = node('div', null, 'panel-results'), body = node('div', null, 'panel-body'); results.hidden = true
    panel.replaceChildren(top, results, body)
    const searchIndex = C.searchIndex()
    let query = ''
    function setQuery(value, focus = false) { searchBox.value = value; query = value; filter(); if (focus) searchBox.focus() }
    searchBox.oninput = () => { query = searchBox.value; filter() }
    // Escape with text clears the search first; empty, it falls through and closes the panel.
    searchBox.onkeydown = event => { if (event.key === 'Escape' && searchBox.value) { event.preventDefault(); event.stopPropagation(); setQuery('') } else if (event.key === 'Enter') searchBox.blur() }
    clearBtn.onclick = () => { setQuery(''); clearBtn.blur() }
    // The keyboard never covers the results: pad the scroller by the keyboard's overlap.
    const vv = root.visualViewport
    function fitKeyboard() { const kb = vv ? Math.max(0, Math.round(root.innerHeight - vv.height - vv.offsetTop)) : 0; panel.style.setProperty('--kb', kb + 'px') }
    if (vv) { vv.addEventListener('resize', fitKeyboard); vv.addEventListener('scroll', fitKeyboard) }
    searchBox.addEventListener('focus', () => setTimeout(() => { fitKeyboard(); panel.scrollTop = 0 }, 250))
    function filter() {
      const q = query.trim()
      clearBtn.hidden = !query
      body.hidden = !!q; results.hidden = !q
      if (!q) { results.replaceChildren(); return }
      const found = C.searchItems(searchIndex, q), k = app.state.kit, sel = k.selected, selNo = String(sel + 1).padStart(2, '0')
      results.replaceChildren(node('p', found.length ? found.length + (found.length === 1 ? ' match' : ' matches') + ' · pad ' + selNo + ' selected' : 'No match for “' + q + '”.', 'results-count'))
      let kind = null
      for (const item of found) {
        if (item.kind !== kind) { kind = item.kind; results.append(node('h2', { effect: 'Effects', shape: 'Shapes', strip: 'Touch-strip modes', motion: 'Motions', setting: 'Settings' }[kind], 'results-kind')) }
        const r = node('div', null, 'result result-' + item.kind), main = node('div', null, 'result-main'), acts = node('div', null, 'result-actions')
        r.dataset.kind = item.kind; r.dataset.id = String(item.id)
        main.append(node('b', item.name, 'result-name'))
        if (item.kind === 'effect') {
          const pads = C.searchPadsFor(k, item.id), fxBank = C.effects.find(e => e.id === item.id)?.bank || 1, bankMap = C.keymapFor(app.state, fxBank), keys = C.keyOrder.filter(code => bankMap[code]?.id === item.id).map(C.keyLabel)
          main.append(node('span', item.text, 'result-text'), node('span', (pads.length ? 'On pad ' + pads.map(n => String(n).padStart(2, '0')).join(', ') : 'Not on a pad') + (keys.length ? ' · key ' + keys.join(' ') + (fxBank !== 1 ? ' (Bank ' + fxBank + ', Alt+' + fxBank + ')' : '') : ''), 'result-pads' + (pads.length ? ' on-pad' : '')))
          const preview = button('▶', () => app.fire(item.id, app.state.globalIntensity, 'search', false), 'tiny result-preview'); preview.setAttribute('aria-label', 'Preview ' + item.name); preview.title = 'Preview'
          const onSel = k.pads[sel].effect === item.id
          const assign = button(onSel ? '✓ Pad ' + selNo : 'Put on pad ' + selNo, () => { app.setPadEffect(sel, item.id); app.panel.renderKit(); app.midi?.leds(); app.notice('Pad ' + selNo + ' now fires ' + item.name); filter() }, 'tiny result-assign')
          assign.disabled = onSel; acts.append(preview, assign)
        } else if (item.kind === 'shape') {
          const on = app.state.shape === item.id
          acts.append(Object.assign(button(on ? '✓ Shape' : 'Use', () => { app.setShape(item.id); filter() }, 'tiny'), { disabled: on }))
        } else if (item.kind === 'strip') {
          const on = app.state.strip.mode === item.id
          main.append(node('span', item.text, 'result-text'))
          acts.append(Object.assign(button(on ? '✓ Strip' : 'Use on strip', () => { app.setStripMode(item.id); filter() }, 'tiny'), { disabled: on }))
        } else {
          main.append(node('span', item.kind === 'motion' ? 'Constant motion · 02 / Motions' : item.text, 'result-text'))
          acts.append(button('Show', () => jump(item), 'tiny'))
        }
        r.append(main, acts); results.append(r)
      }
    }
    // Clear the search and scroll the setting into view, briefly highlighted.
    function jump(item) {
      setQuery('')
      let el = item.path ? controls.get(item.path)?.closest('.control') : null
      if (!el) el = body.querySelector('[data-section="' + (item.kind === 'motion' ? 'motions' : item.section) + '"]')
      if (!el) return
      panel.scrollTop = Math.max(0, el.offsetTop - top.offsetHeight - 8)
      el.classList.add('jumped'); setTimeout(() => el.classList.remove('jumped'), 1400)
    }
    function button(text, fn, cls) { const b = node('button', text, cls); b.type = 'button'; b.onclick = () => { app.gesture(); fn(); b.blur() }; return b }
    function check(text, value, fn) {
      const label = node('label'), input = node('input'); input.type = 'checkbox'; input.checked = value
      input.onchange = () => { app.gesture(); fn(input.checked); input.blur() }; label.append(input, ' ' + text); return label
    }
    function select(options, value, fn) {
      const s = node('select')
      for (const option of options) { const o = node('option', typeof option === 'string' ? option : option.name); o.value = typeof option === 'string' ? option : option.id; s.append(o) }
      s.value = value; s.onchange = () => { app.gesture(); fn(s.value); s.blur() }; return s
    }
    function section(body, title, id) { const sec = node('section', null, 'section'); if (id) sec.dataset.section = id; sec.append(node('h2', title)); body.append(sec); return sec }
    function bindingRow(path) {
      const row = node('div', null, 'binding'), bindings = app.state.midi.cc
      const cc = Object.keys(bindings).find(key => bindings[key].param === path)
      const learning = app.midi?.learn.target?.kind === 'param' && app.midi.learn.target.id === path
      row.append(button(learning ? 'Move knob…' : 'Learn CC', () => app.midi.arm('param', path), 'tiny' + (learning ? ' learning' : '')))
      if (cc != null) {
        row.append(node('span', 'CC ' + cc))
        row.append(check('relative', bindings[cc].relative, value => { bindings[cc].relative = value; app.changed() }))
        row.append(button('Unbind', () => { delete bindings[cc]; app.changed(); render() }, 'tiny'))
      }
      return row
    }
    function range(parent, path) {
      const spec = C.params[path], wrap = node('div', null, 'control'), top = node('div', null, 'control-top'), label = node('label', spec[3]), output = node('output')
      const input = node('input'); input.type = 'range'; input.min = spec[0]; input.max = spec[1]; input.step = spec[2]; input.value = C.getPath(app.state, path)
      input.id = 'param-' + path.replace(/\./g, '-'); label.htmlFor = input.id; output.htmlFor = input.id
      output.textContent = format(+input.value, spec[2]); controls.set(path, input); outputs.set(path, output)
      input.oninput = () => app.setParam(path, +input.value)
      input.onchange = () => input.blur()
      input.onpointerdown = () => app.gesture()
      top.append(label, output); wrap.append(top, input, bindingRow(path)); parent.append(wrap)
    }
    const format = (v, step) => step >= 1 ? Math.round(v).toString() : v.toFixed(step >= .1 ? 1 : 2)
    function updateParam(path) {
      const input = controls.get(path), output = outputs.get(path)
      if (input) input.value = C.getPath(app.state, path)
      const key = /^kit\.pads\.\d+\.(\w+)$/.exec(path)?.[1]
      if (output) output.textContent = key ? C.formatParam(key, C.getPath(app.state, path)) : format(C.getPath(app.state, path), C.params[path][2])
    }
    function row(parent, label, control) { const r = node('div', null, 'row'); const l = node('label', label); if (control.tagName === 'SELECT' || control.tagName === 'INPUT') { control.id = 'field-' + label.replace(/\W/g, ''); l.htmlFor = control.id } r.append(l, control); parent.append(r); return r }
    function changedRefresh() { app.changed(); app.legend.render(); app.pads.render() }
    function render() {
      const scroll = panel.scrollTop
      controls.clear(); outputs.clear(); body.replaceChildren()
      const shape = section(body, '01 / Shape', 'shape'), shapes = node('div', null, 'shapes')
      C.shapes.forEach((name, i) => {
        const label = node('label', null, 'shape-option'), radio = node('input'); radio.type = 'radio'; radio.name = 'shape'; radio.value = i; radio.checked = app.state.shape === i
        radio.onchange = () => { app.setShape(i); radio.blur() }; label.append(radio, name); shapes.append(label)
      }); shape.append(shapes)
      range(shape, 'morphTime')
      const particle = node('input'); particle.type = 'range'; particle.min = 0; particle.max = 3; particle.step = 1; particle.value = [16384, 32768, 65536, 131072].indexOf(app.state.particles)
      const particleOut = node('output', app.state.particles.toLocaleString() + ' points')
      particle.setAttribute('aria-label', 'Point count'); particle.oninput = () => { particleOut.textContent = [16384, 32768, 65536, 131072][particle.value].toLocaleString() + ' points' }
      particle.onchange = () => { app.setParticles([16384, 32768, 65536, 131072][particle.value]); particle.blur() }; shape.append(particleOut, particle, node('p', '16k · 32k · 65k · 131k — rebuilds GPU particles'))
      const motions = section(body, '02 / Motions', 'motions')
      for (const id of Object.keys(C.motions)) {
        const motion = app.state.motions[id]
        motions.append(check(C.motions[id], motion.on, value => { motion.on = value; app.changed() }))
        range(motions, 'motions.' + id + '.speed')
      }
      const look = section(body, '03 / Look', 'look')
      row(look, 'Palette', select(C.palettes, app.state.look.palette, value => { app.state.look.palette = value; app.changed() }))
      for (const path of Object.keys(C.params).filter(p => p.startsWith('look.'))) range(look, path)
      look.append(check('Show FPS', app.state.ui.fps, value => { app.state.ui.fps = value; document.getElementById('fps').hidden = !value; app.changed() }))
      look.append(check('Show overlay in full screen (parameter / effect names while dialling)', app.state.ui.fsOverlay, value => { app.state.ui.fsOverlay = value; app.applyFullscreenOverlay(); app.changed() }))
      look.append(button('⛶ Full screen (only the visuals)', () => app.setFullscreen(true, 'panel')))
      look.append(node('p', 'Full screen hides every button and the system bars. Exit: Back, a double-tap or a two-finger tap on the screen, Lock on the Mikro, or F11 / Esc. A single tap never exits.'))
      const effects = section(body, '04 / Effects', 'effects')
      range(effects, 'globalIntensity'); range(effects, 'decayScale')
      // 2026-11-28 (v0.16.0) Effect spot: the effects only show inside a spot he moves.
      const sp = app.state.spot
      effects.append(node('h3', 'Effect spot' + (sp.on ? ' (on)' : ' (off)'), 'bank-head'))
      effects.append(check('Effect spot: effects only show inside a spot you move (Alt+P)', sp.on, value => app.setSpot(value, 'panel')))
      row(effects, 'Moved by', select(C.SPOT_SOURCES, sp.source, value => app.setSpotSource(value)))
      for (const path of ['spot.x', 'spot.y', 'spot.radius', 'spot.softness']) range(effects, path)
      effects.append(check('Show the ring', sp.ring, value => { sp.ring = value; app.changed() }))
      effects.append(check('Show the ring in full screen', sp.ringFs, value => { sp.ringFs = value; app.changed() }))
      effects.append(check('Hand B\'s pinch opening sets the radius (moved by camera hands)', sp.handRadius, value => { sp.handRadius = value; app.changed() }))
      effects.append(node('p', 'Drag on the cloud moves the spot (Shift + drag still turns the camera). With Camera hands, hand A moves it; with the touch strip in Spot mode, the strip moves it left ↔ right. Localized: every shape, physics and colour effect (banks 1–4, 7, 8) at each point\'s place in the shape, and Mirror, Echo, Glitch, Smear trails and the flash glow in the same circle on screen. Whole-screen: Colour shift, Camera kick, Morph kick, the Groove camera roll and bar colours.'))
      // 2026-11-28 (v0.17.0) Ferrofluid mode: a magnet-driven fluid in a backlit round window (core/ferro.js).
      const fe = app.state.ferro
      effects.append(node('h3', 'Ferrofluid' + (fe.on ? ' (on)' : ' (off)'), 'bank-head'))
      effects.append(check('Ferrofluid mode: the cloud becomes a fluid a magnet pulls (Alt+M)', fe.on, value => app.setFerro(value, 'panel')))
      row(effects, 'Preset', select(C.ferroPresetIds().map(id => ({ id, name: C.FERRO_PRESETS[id].name + ' · from ' + C.FERRO_PRESETS[id].from })), fe.preset, value => app.setFerroPreset(value, 'panel')))
      row(effects, 'Pulses on', select(C.FERRO_TRIGGERS, fe.trigger, value => app.setFerroOption('trigger', value)))
      row(effects, 'Magnet moved by', select(C.FERRO_SOURCES, fe.source, value => app.setFerroOption('source', value)))
      effects.append(check('Backlit look (lit window, black glossy fluid); off = the lab\'s palettes', fe.backlit, value => app.setFerroOption('backlit', value)))
      effects.append(button('⚡ Pulse the magnet now', () => app.ferroPulse(1)))
      for (const path of Object.keys(C.params).filter(p => p.startsWith('ferro.'))) range(effects, path)
      // 2026-11-28 (v0.18.0) Ferro Sim: the particle fluid (core/ferro-sim.js, render/ferro-sim.js); same magnet controls.
      const fs = app.state.fsim, simOn = fe.on && fs.on
      effects.append(node('h3', 'Ferro Sim' + (simOn ? ' (on)' : ' (off)'), 'bank-head'))
      effects.append(check('Ferro Sim: a real particle simulation of a dense fluid floating in a lighter liquid (Alt+Shift+M)', simOn, value => app.setFerroSim(value, 'panel')))
      row(effects, 'Sim version', select(C.FSIM_ENGINES, fs.engine || 'classic', value => { app.setFsimEngine(value, 'panel'); render() }))
      if (fs.engine === 'globs') {
        range(effects, 'fsim.lavaLamp'); range(effects, 'fsim.globBreakup'); range(effects, 'fsim.globGloss')
        effects.append(node('p', 'Liquid Globs 3D simulates multi-scale 3D liquid droplets with smooth surface-tension necks, clean breakup & coalescence, lava-lamp buoyancy, and true 3D glossy reflections. All fingers, pads (Bank 9 / 10), audio pulses and containers work on it.', 'fine'))
      }
      row(effects, 'Simulated particles', select(C.FSIM_COUNTS.map(n => ({ id: String(n), name: Math.round(n / 1024) + 'k' + (n === 32768 ? ' (the design\'s start)' : '') })), String(fs.count), value => app.setFsimCount(+value)))
      // v0.19.0 (task-1313): speed first (also the 🐢 chip in the status line), then the Ferro pull pads' tap length.
      // v0.20.0 (task-1315): the container (also ☰ → Container) and its obstacle layout, then the finger pull.
      row(effects, 'Container', select(C.FSIM_CONTAINERS, fs.container, value => app.setFsimContainer(value, null, 'panel')))
      row(effects, 'Obstacles (in the Obstacles container)', select(C.FSIM_OBSTACLES, fs.obstacles, value => app.setFsimContainer('obstacles', value, 'panel')))
      effects.append(check('Show touch points: a ring at every finger / pad pull, sized by how hard it pulls', app.state.fsim.rings >= .5, value => app.setParam('fsim.rings', value ? 1 : 0)))
      range(effects, 'fsim.fingerPull'); range(effects, 'fsim.fingerReach'); range(effects, 'fsim.fingerCore')
      range(effects, 'fsim.speed'); range(effects, 'fsim.padHold')
      // v0.21.0 (task-1329): Quality (Auto steps down by itself when frames stay slow) and the slider's hold switch
      { const qi = app.fsimQuality ? app.fsimQuality() : null
        row(effects, 'Quality', select(C.FSIM_QUALITY_CHOICES, fs.quality, value => { app.setFsimQuality(value); render() }))
        effects.append(node('p', qi ? 'Now: ' + qi.label + ' · picture ' + qi.canvas.join(' × ') + ' px' + (qi.software ? '. This browser is drawing on the CPU, not the graphics card (' + (qi.gpu || 'software') + '): in Chrome, Settings → System → "Use graphics acceleration when available" on, then Relaunch (chrome://gpu shows what it uses).' : '') : 'Auto starts at High (Low when the browser draws without the graphics card) and steps down when frames stay slower than about 36 a second.', qi && qi.software ? 'warn' : 'fine')) }
      effects.append(check('Slider stays where I leave it: the touch strip (and the → / ← keys) keep their last spot instead of springing back, in every strip mode', app.state.strip.hold >= .5, value => app.setStripHold(value)))
      effects.append(node('p', 'In Ferro Sim the strip plays the strip mode (08 / Touch strip): Time slows the fluid, Camera zooms the window; Morph and Warp move only the point cloud, so they do nothing here. With "Magnet moved by: Touch strip" it moves magnet 1 round the rim, and that always stays.', 'fine'))
      effects.append(check('Show the 16 Ferro pull spots in the window (Bank 9 · Ferro pull)', app.state.fsim.dots >= .5, value => { app.setParam('fsim.dots', value ? 1 : 0); app.fsimDots?.() }))
      for (const [label, fn] of [['⚡ Pulse magnet 1', () => app.ferroPulse(1)], ['⚡ Pulse magnet 2', () => app.fsimPulse2(1)], ['〰 Shake', () => app.fsimShake(1)], ['⇅ Flip gravity', () => app.fsimFlip()], ['↺ Fresh blob', () => app.fsimResetFluid()]]) effects.append(button(label, fn))
      // The five Ferro FX effects (the player’s yes, 2026-11-28 21:52), also on the Bank 10 · Ferro FX pads.
      { const fxRow = node('div', null, 'row'); for (const [label, name] of [['✋ Push', 'push'], ['✴ Spikes', 'spikes'], ['↔ Split', 'split-lr'], ['↕ Split', 'split-ud'], ['↻ Orbit', 'orbit-cw'], ['↺ Orbit', 'orbit-ccw'], ['⤓ Squeeze', 'squeeze'], ['🕊 Let go', 'letgo']]) fxRow.append(button(label, () => app.fsimFx(name, 1))); effects.append(fxRow) }
      for (const path of Object.keys(C.params).filter(p => p.startsWith('fsim.') && !['fsim.speed', 'fsim.padHold', 'fsim.dots', 'fsim.rings', 'fsim.fingerPull', 'fsim.fingerReach', 'fsim.fingerCore', 'fsim.lavaLamp', 'fsim.globBreakup', 'fsim.globGloss'].includes(p))) range(effects, path)
      effects.append(node('p', 'Speed slows the whole fluid (0.4× = heavy, viscous; 1× = the v0.18 sim). Every finger on the window pulls at its spot, several at once, all equally (pull two apart to split it; a finger far from the fluid still draws it in). Container: Round, Big (fills the screen above the pads) or Obstacles (Pegs, Bars or Mixed shapes the fluid bounces off). Bank 9 · Ferro pull: the 16 pads (and keys A … U, your drum pads over MIDI) pull at 16 spots laid out like the pads; a tap pulls for at least the pad hold time, a held pad keeps pulling. It is chosen by itself when the sim turns on, and your bank comes back when it goes off. Bank 10 · Ferro FX: Push, Spikes, Split, Orbit, Let go, Squeeze and the triggers above.'))
      effects.append(node('p', 'The points are the fluid: it sinks through the carrier, keeps its volume, rounds up, necks and drips by itself. Magnet 1 = the Ferrofluid magnet above (drag, hand, strip; holding the finger or closing the hand holds it on); A / kick pads / Pulses on fire it; snare accents fire magnet 2. Effects become forces: Spin kick / Vortex / Twist = swirl, Wobble / Ripple = stir the carrier, Shockwave = pressure wave, Jitter / Glitch = shake, Implode = pull, Scatter / Supernova = push, Stretch = lighter, Rain / Squash = heavier; with the Effect spot on they act only inside it (and swirl / pull / push centre on it).'))
      effects.append(node('p', 'Drag on the window moves the magnet; with Camera hands a hand moves it (hand B when the spot follows hand A); with the touch strip, the strip moves it round the rim. A (Pulse) or a kick pad pulses it, snare hits give a smaller lift; Pulses on = Beat fires every N beats at the lab BPM (accent at a share of the cycle), 🎤 Listen fires on bass hits. The Effect spot and every effect still work on the fluid.'))
      // 2026-11-03 gate mode: every held key / pad is a synth key (attack / hold / release).
      effects.append(node('h3', 'Gate mode' + (app.state.gate.on ? ' (on)' : ' (off: Trigger mode)'), 'bank-head'))
      effects.append(check('Gate mode: a held key or pad pops its effect out and holds it; release pulls it back in', app.state.gate.on, value => app.setGate(value, 'panel')))
      range(effects, 'gate.attackMs'); range(effects, 'gate.releaseMs')
      effects.append(check('Quantize: snap each attack to the nearest 1/16 at the lab BPM', app.state.gate.quantize, value => app.setGateQuantize(value)))
      effects.append(node('p', 'Alt+G (Ctrl+G in the app) or Shift + Note Repeat on the Mikro = Gate ↔ Trigger; Alt+Q or Shift + Fixed Vel = quantize. Several keys can be held at once. 0 ms = instant; 15 ms is out within one frame. At 120 BPM a beat is 500 ms. Metronome, tempo sync and ▶ Test still use the Trigger envelope.'))
      // 2026-11-09 AUTO VJ (core/auto.js): the lab plays itself while the player takes a break.
      effects.append(node('h3', 'Auto VJ' + (app.state.auto.on ? ' (on)' : ' (off)'), 'bank-head'))
      effects.append(check('AUTO VJ: the lab plays its own effects in phrases at the lab BPM; anything you play takes over at once', app.state.auto.on, value => { app.gesture(); app.setAuto(value, 'panel') }))
      range(effects, 'auto.energy'); range(effects, 'auto.variety'); range(effects, 'auto.favourites'); range(effects, 'auto.returnBars')
      effects.append(check('Allow strobes, flicker and the Glitch bank in auto (off = no strobing, at most one bright flash a bar)', app.state.auto.flash, value => { app.state.auto.flash = value; app.changed() }))
      effects.append(node('p', 'Alt+A (Ctrl+A in the app), Auto on the Mikro, or the Auto chip under the top bar. Press it on the "one" of a phrase and it stays in phrase with the music. Energy = how big and busy it plays (with 🎤 Listen on it follows the room instead, and Energy scales that). Variety = how often it changes bed, voices, bank and shape. It never changes your bank or your settings; play anything and it drops to a quiet bed under you, then steps back up after the quiet bars.'))
      // 2026-11-04 🎤 Listen: the room's sound drives the Water droplet (Bank 7).
      effects.append(node('h3', '🎤 Listen' + (app.listen?.on ? ' (on)' : ' (off)'), 'bank-head'))
      effects.append(check('🎤 Listen: the microphone moves the Water droplet (bass jiggles it, mids and highs ripple it, beats strike it)', !!app.listen?.on, value => { app.gesture(); app.listen?.set(value, 'panel') }))
      range(effects, 'audio.gain')
      effects.append(node('p', app.listen?.stats.error ? app.listen.stats.error : 'Use HTTPS, localhost, or the Android app; the mic is never played back. Bank 7 · Droplet (Alt+7) has 16 drop effects; every drum hit strikes the drop while it is showing.', app.listen?.stats.error ? 'warn' : 'fine'))
      // 2026-11-09 Bank 8 · Groove: the bank's own defaults (they act only while Bank 8 is selected).
      effects.append(node('h3', 'Bank 8 · Groove' + (app.state.bank === 8 ? ' (playing)' : ''), 'bank-head'))
      range(effects, 'groove.ambient'); range(effects, 'groove.look')
      effects.append(node('p', 'Alt+8. Every Groove effect is locked to the BPM and the bar. Idle beat = how much the cloud grooves on the beat with no key down; Bank colours = how much of the bank\'s own bar-by-bar colours replaces the palette (0 = your palette). Both only while Bank 8 is selected. Enter = tap tempo (tap 1 2 3 4: the first tap is the "one"), Shift+Enter = the bar starts now.'))
      effects.append(check('Show favourites only (also in legend)', app.state.ui.favourites, value => { app.state.ui.favourites = value; changedRefresh(); render() }))
      { const id = app.state.lastPlayed?.id, last = id && C.effects.find(e => e.id === id); effects.append(node('p', 'While playing: Alt+S (Ctrl+S in the app, Numpad *, or Star on the Mikro) stars the last effect you played' + (last ? '. Now: ' + last.name + ' (bank ' + (last.bank || 1) + ')' + (app.state.effects[id].favourite ? ' ★' : '') : '') + '. Eco sees your favourites.', 'fine')) }
      let shown = 0, lastBank = 0
      effects.append(node('p', 'Effect banks: the keys (and the Mikro pads) play one bank at a time. ' + C.banks.map(b => 'Alt+' + b.id + ' = Bank ' + b.id + ' · ' + b.name).join(', ') + ' (Ctrl+1 … Ctrl+' + C.banks.length + ' where the browser allows; Shift + Solo / Mute on the Mikro). Now: Bank ' + app.state.bank + ' · ' + C.bankName(app.state.bank) + '.'))
      for (const spec of C.effects) {
        const config = app.state.effects[spec.id]
        if (app.state.ui.favourites && !config.favourite) continue
        if (spec.bank !== lastBank) { lastBank = spec.bank; effects.append(node('h3', 'Bank ' + spec.bank + ' · ' + C.bankName(spec.bank) + (spec.bank === app.state.bank ? ' (playing)' : ''), 'bank-head')) }
        shown++
        const e = node('div', null, 'effect-row' + (!config.enabled ? ' disabled-effect' : '')), top = node('div', null, 'effect-top')
        const star = button(config.favourite ? '★' : '☆', () => { app.setFavourite(spec.id, !config.favourite, 'panel'); render() }, 'star' + (config.favourite ? ' active' : '')); star.title = 'Favourite ' + spec.name; star.setAttribute('aria-pressed', config.favourite)
        top.append(star, node('span', spec.name, 'effect-name'), check('On', config.enabled, value => { config.enabled = value; if (!value) app.engine.clear(spec.id); changedRefresh(); render() }), button('▶ Test', () => app.fire(spec.id, app.state.globalIntensity, 'test', false), 'tiny'))
        e.append(top, node('p', spec.description))
        const tools = node('div', null, 'effect-tools')
        const bankMap = C.keymapFor(app.state, spec.bank)
        for (const code of C.keyOrder) if (bankMap[code]?.id === spec.id) {
          const intensity = bankMap[code].intensity
          tools.append(button(C.keyLabel(code) + (intensity < 1 ? ' ½' : '') + ' ↔', () => { app.remapping = code; app.remappingBank = spec.bank; app.notice('Remap ' + C.keyLabel(code) + ': press a letter or digit. Escape cancels.'); render() }, 'tiny key-button' + (app.remapping === code && (app.remappingBank || 1) === spec.bank ? ' learning' : '')))
        }
        const learning = app.midi?.learn.target?.kind === 'effect' && app.midi.learn.target.id === spec.id
        tools.append(button(learning ? 'Hit pad…' : 'Learn note', () => app.midi.arm('effect', spec.id), 'tiny' + (learning ? ' learning' : '')))
        for (const note of Object.keys(app.state.midi.notes)) if (app.state.midi.notes[note] === spec.id) tools.append(button('Note ' + note + ' ×', () => { delete app.state.midi.notes[note]; app.changed(); render() }, 'tiny'))
        e.append(tools); range(e, 'effects.' + spec.id + '.amount'); effects.append(e)
      }
      if (!shown) effects.append(node('p', 'No favourites yet. Turn the filter off and star an effect.'))
      effects.append(button('Reset all effects', () => app.resetEffects()))
      const metro = section(body, '05 / Metronome', 'metronome')
      const metroOn = check('Metronome on', app.state.metronome.on, value => app.toggleMetro(value)); metroOn.querySelector('input').id = 'metro-on'; metro.append(metroOn)
      range(metro, 'metronome.bpm'); metro.append(button('Tap tempo / Enter', () => app.tap()))
      metro.append(node('div', null, 'row')); metro.lastChild.append(check('Metronome fires effect', app.state.metronome.fires, value => { app.state.metronome.fires = value; app.changed() }))
      row(metro, 'Beat effect', select(C.effects, app.state.metronome.effect, value => { app.state.metronome.effect = value; app.changed() }))
      range(metro, 'metronome.intensity')
      metro.append(check('Click sound', app.state.metronome.click, value => { app.state.metronome.click = value; app.gesture(); app.changed() }))
      const kit = section(body, '06 / Drum kit', 'kit'); kitBox = node('div'); kit.append(kitBox); fillKit()
      const pads = section(body, '07 / Pads', 'pads')
      pads.append(button(app.state.pads.visible ? 'Hide pads' : 'Show pads', () => { app.togglePads(); render() }))
      row(pads, 'Grid', select([{ id: '16', name: '4 × 4' }, { id: '24', name: '4 × 6' }], String(app.state.pads.count), value => { app.state.pads.count = +value; app.pads.render(); app.changed(); render() }))
      pads.append(check('Intensity by position (higher = harder)', app.state.pads.position, value => { app.state.pads.position = value; app.changed() }))
      pads.append(node('p', 'Pad 1 is bottom-left. Otherwise real pressure is used; ordinary touch uses global intensity.'))
      if (app.state.pads.count > 16) pads.append(node('p', 'Pads 17–24 (effect only, no drum):'))
      for (let i = 16; i < app.state.pads.count; i++) { const r = node('div', null, 'pad-select'), s = select(C.effects, app.state.padMap[i], value => { app.state.padMap[i] = value; app.pads.render(); app.changed() }); s.setAttribute('aria-label', 'Pad ' + (i + 1) + ' effect'); r.append(node('span', String(i + 1)), s); pads.append(r) }
      const stripSec = section(body, '08 / Touch strip', 'strip'); stripBox = node('div'); stripSec.append(stripBox); fillStrip()
      const camSec = section(body, '09 / Camera hands', 'camera'); camBox = node('div'); camSec.append(camBox); fillCamera()
      const bodySec = section(body, '10 / Body tracking', 'body'); bodyBox = node('div'); bodySec.append(bodyBox); fillBody()
      const ballSec = section(body, '11 / Squishy ball', 'ball'); ballBox = node('div'); ballSec.append(ballBox); fillBall()
      const lanxiSec = section(body, '12 / LAN-XI', 'lanxi'); lanxiBox = node('div'); lanxiSec.append(lanxiBox); fillLanxi()
      const midi = section(body, '13 / MIDI', 'midi')
      midiStatus = node('p'); midiDevices = node('p'); midiBle = node('p'); midiMonitor = node('div', null, 'monitor'); midi.append(midiStatus, midiDevices, midiMonitor)
      const connections = node('div', null, 'row'); connections.append(button('Connect MIDI', () => app.midi.start()), button('Scan Bluetooth MIDI', () => app.midi.scan()))
      if (app.serial?.available) connections.append(button('Connect USB glove', () => app.serial.connect()))
      serialStatus = node('p'); midi.append(connections, midiBle, serialStatus)
      midi.append(check('Mikro MK3 transport buttons', app.state.midi.preset, value => { app.state.midi.preset = value; app.changed(); render() }))
      midi.append(check('Mikro buttons + encoder dial the selected pad', app.state.midi.effectControl, value => { app.state.midi.effectControl = value; app.changed(); render(); app.midi?.leds(true) }))
      const base = node('input'); base.type = 'number'; base.min = 0; base.max = 112; base.value = app.state.midi.baseNote
      base.onchange = () => { app.state.midi.baseNote = C.clamp(Math.round(+base.value || 0), 0, 112); base.value = app.state.midi.baseNote; app.pads.render(); app.changed(); base.blur() }; row(midi, 'Base note', base)
      row(midi, 'Velocity curve', select(['linear', 'soft', 'hard'], app.state.midi.curve, value => { app.state.midi.curve = value; app.changed() }))
      midi.append(node('p', 'Mikro MK3 (Maschine Bridge · port “Maschine Pads”): pads 36–51 play the kit and select the pad. The buttons left of the pads pick the selected pad\'s parameter: ' + C.paramButtons.map(b => b.button + ' (CC ' + b.cc + ') ' + C.effectParams[b.param].name).join(', ') + '. Encoder (CC 14) sets its value, relative and fine, faster turns take bigger steps; push (59) = reset it. Shift (45) + encoder = change the pad\'s effect; Shift + pad = select silently; Shift + ◀/▶ = previous/next pad. Strip (CC 16/17) = the touch-strip mode (section 08): Morph by default; Shift + touching it, or Perform (CC 32; Shift = back), changes the mode. Lock (CC 36) = full screen on/off. Shift + Solo (57) / Shift + Mute (58) = previous / next effect bank, cycling 1 Classic → 2 Spikes → 3 Flow → 4 Swarm → 5 Mirror → 6 Glitch (in banks 2–6 the pads fire that bank\'s 16 effects in order, with their drum sounds). Shift + Note Repeat (37) = gate mode on/off (its light shows it), Shift + Fixed Vel (46) = gate quantize. Play 42 metronome, Tap 40, ◀/▶ 28/29 shape, Stop 44 clear. A learned CC overrides all of these. The active parameter button lights (Maschine Bridge “Maschine LEDs” input).'))
      midi.append(button('Reset Mikro MK3 bindings', () => { app.midi.releaseAll(); app.state.midi = C.mikroDefaults(); app.changed(); app.refresh() }))
      midi.append(node('p', 'Learn any continuous control above. Relative: 1–63 = +n, 65–127 = −n. Poly aftertouch updates held pads.'))
      const presets = section(body, '14 / Presets', 'presets'), names = app.presetNames()
      const presetName = node('input'); presetName.type = 'text'; presetName.placeholder = 'Preset name'; presetName.maxLength = 80; presetName.setAttribute('aria-label', 'Preset name'); presets.append(presetName)
      presets.append(button('Save current', () => { if (app.savePreset(presetName.value)) render() }))
      const chosen = select(names, names[0] || '', () => {}); chosen.setAttribute('aria-label', 'Saved preset'); presets.append(chosen)
      const actions = node('div', null, 'row'); actions.append(button('Load', () => app.loadPreset(chosen.value)), button('Delete', () => { app.deletePreset(chosen.value); render() })); presets.append(actions)
      const json = node('textarea', null, 'preset-json'); json.placeholder = 'Exported preset JSON, or paste a preset here'; json.setAttribute('aria-label', 'Preset JSON'); json.spellcheck = false; presets.append(json)
      const transfer = node('div', null, 'row'); transfer.append(button('Export JSON', () => { json.value = C.serialize(app.state); app.notice('Preset exported below. Select the text to copy.'); }), button('Copy JSON', async () => { json.value = C.serialize(app.state); try { await navigator.clipboard.writeText(json.value); app.notice('Preset copied') } catch (_) { json.focus(); json.select(); app.notice('Select and copy the JSON text.'); } }), button('Import JSON', () => { try { app.applyState(C.parsePreset(json.value, app.phone)); app.notice('Preset imported') } catch (error) { app.notice('Import failed: ' + error.message) } })); presets.append(transfer)
      presets.append(button('Reset to defaults', () => { app.applyState(C.defaults(app.phone)); app.notice('Defaults restored. Saved presets are kept.') }))
      presets.append(node('p', 'Current settings autosave locally. Named presets and exported JSON include key, pad and MIDI bindings.'))
      // 2026-11-28 (v0.18.1, task-1311) Diagnostics: what this device's GPU gave the lab, the screen, the ferro mode and
      // the fluid's health (sampled about once a second while a ferro mode is on). No personal data.
      const diag = section(body, '15 / Diagnostics', 'diagnostics')
      const lines = node('pre', app.diagLines ? app.diagLines().join('\n') : '', 'monitor'); lines.id = 'diag-lines'; lines.style.whiteSpace = 'pre-wrap'; diag.append(lines)
      const dRow = node('div', null, 'row')
      dRow.append(button('Copy', async () => { const t = app.diagLines().join('\n'); try { await navigator.clipboard.writeText(t); app.notice('Diagnostics copied') } catch (_) { app.notice('Copy failed: select the text above') } }),
        button('Send to Eco', () => { Promise.resolve(app.live?.sendDiagnostics?.()).then(ok => app.notice(ok ? 'Diagnostics sent to Eco' : 'Live link is disconnected')) }))
      diag.append(dRow)
      diag.append(node('p', 'Turn Ferrofluid on first: the Fluid line then shows how spread out the fluid is (window units, 0 = all on one point) and how much of it is on screen. The web page reports these to Eco by itself; the app sends them when you tap Send to Eco.'))
      updateMidi(); panel.scrollTop = scroll; filter()
    }
    // The kit section: drums on/volume, a 4×4 pad picker, the selected pad's sound,
    // effect and parameters (★ marks the one the Mikro encoder sets), reset kit.
    function fillKit() {
      if (!kitBox) return
      for (const key of Array.from(controls.keys())) if (key.startsWith('kit.')) { controls.delete(key); outputs.delete(key) }
      kitBox.replaceChildren()
      const k = app.state.kit, i = k.selected, pad = k.pads[i]
      kitBox.append(check('Drum sounds on', k.on, value => { k.on = value; app.changed() }))
      range(kitBox, 'kit.volume')
      const grid = node('div', null, 'kit-grid')
      for (let v = 0; v < 16; v++) {
        const n = (3 - Math.floor(v / 4)) * 4 + v % 4, p = k.pads[n], fx = C.effects.find(e => e.id === p.effect)
        const b = button(String(n + 1).padStart(2, '0') + ' ' + fx.name, () => app.kitSelect(n), 'tiny kit-pad' + (n === i ? ' active' : ''))
        b.title = (C.sounds.find(x => x.id === p.sound)?.name || p.sound) + ' → ' + fx.name; grid.append(b)
      }
      kitBox.append(grid)
      kitBox.append(node('p', 'Selected: pad ' + (i + 1) + ' (note ' + (app.state.midi.baseNote + i) + ')'))
      const sound = select(C.sounds, pad.sound, value => { app.setPadSound(i, value); fillKit() }); row(kitBox, 'Sound', sound)
      const effect = select(C.effects, pad.effect, value => { app.setPadEffect(i, value); fillKit() }); row(kitBox, 'Effect', effect)
      const play = node('div', null, 'row'); play.append(button('▶ Play pad', () => { app.hitPad(i, app.state.globalIntensity, 'test', false) }), button('Reset this pad', () => { app.setPadEffect(i, pad.effect); fillKit() })); kitBox.append(play)
      const keys = C.padParamKeys(pad)
      for (const key of keys) {
        range(kitBox, 'kit.pads.' + i + '.' + key)
        const wrap = kitBox.lastChild, label = wrap.querySelector('label'); label.textContent = C.effectParams[key].name + (C.buttonForParam(key) ? ' (' + C.buttonForParam(key).button + ')' : '') + (pad.param === key ? ' ★ encoder' : '')
        const out = outputs.get('kit.pads.' + i + '.' + key); out.textContent = C.formatParam(key, pad[key])
      }
      kitBox.append(node('p', 'Size only appears for effects with a spatial scale (Shockwave, Ripple, Glitch, Vortex, Wobble, every Bank 2 spike effect, where it is the spike length, every Bank 3 Flow and Bank 4 Swarm effect, where it is the scale of the flow or swarm, and every Bank 5 Mirror effect, where it is the spread or zoom of the copies). Colour Off = the palette; any other value tints the cloud while this pad\'s effect is alive.'))
      kitBox.append(button('Reset kit', () => { app.resetKit() }))
    }
    // v0.4 touch-strip modes: Morph (default) · Warp · Camera · Time spring back on release
    // (per-mode switch); Parameter = v0.3's alternate value control with soft takeover.
    function fillStrip() {
      if (!stripBox) return
      for (const key of Array.from(controls.keys())) if (key.startsWith('strip.')) { controls.delete(key); outputs.delete(key) }
      stripBox.replaceChildren()
      const st = app.state.strip, mode = st.mode
      const modes = C.stripModesWithSpot(!!app.state.spot?.on || mode === 'spot')
      const modeSel = select(modes, mode, value => app.setStripMode(value)); row(stripBox, 'Strip mode', modeSel)
      stripBox.append(node('p', (modes.find(m => m.id === mode) || modes[0]).description + '. Shift + touching the strip, Perform on the Mikro, \\ on a keyboard or the ≋ chip = next mode. Keys: hold → = strip full, ← = half.'))
      if (mode === 'morph') row(stripBox, 'Morph to', select([{ id: '-1', name: 'The next shape' }].concat(C.shapes.map((n, i) => ({ id: String(i), name: n }))), String(st.morphTarget), value => { app.setStripSetting('morphTarget', +value); fillStrip() }))
      if (mode === 'camera') row(stripBox, 'Camera', select(C.cameraModes, st.camera, value => { app.setStripSetting('camera', value); fillStrip() }))
      if (mode === 'spot') stripBox.append(node('p', 'The strip moves the effect spot left ↔ right across the screen and leaves it there (04 / Effects → Effect spot has the up ↔ down slider).'))
      else if (mode === 'parameter') stripBox.append(node('p', 'The strip sets the selected pad\'s parameter (the one the encoder sets) and stays where you leave it. It picks up the value when your finger reaches or crosses it (gold ring until then).'))
      // v0.21.0 (task-1329): one switch for every mode (also in 04 / Effects → Ferro Sim)
      stripBox.append(check('Slider stays where I leave it (every mode; no spring-back)', st.hold >= .5, value => { app.setStripHold(value); fillStrip() }))
      if (mode !== 'spot' && mode !== 'parameter') stripBox.append(check('Spring back to neutral on release (' + C.stripModeName(mode) + ')' + (st.hold >= .5 ? ' (off while the slider stays where you leave it)' : ''), st.hold < .5 && st.spring[mode] !== false, value => { app.setStripSetting('spring', { [mode]: value }); fillStrip() }))
      range(stripBox, 'strip.springMs')
    }
    // v0.6 camera hands: on/off, camera, which hand is which, smoothing, and the mapping list
    // (any registered source → trigger a pad, or modulate the sounding effect).
    function fillCamera() {
      if (!camBox) return
      camBox.replaceChildren()
      for (const key of Array.from(controls.keys())) if (key.startsWith('follow.')) { controls.delete(key); outputs.delete(key) }
      const cfg = app.state.camera, h = app.hands, on = !!h?.on
      const top = node('div', null, 'row')
      top.append(button(on ? '■ Stop camera hands' : '✋ Start camera hands', async () => { await h.toggle(); fillCamera() }, on ? 'active' : ''), button(cfg.facing === 'user' ? '⟲ Use back camera' : '⟲ Use front camera', async () => { await h.flip(); fillCamera() }))
      camBox.append(top)
      // 2026-11-28 (v0.16.0) Follow hands: the cloud is pulled toward / pushed from the tracked hands.
      // (Before this the hands only fired pads and modulated effects or whole-cloud gestures; nothing followed them.)
      const fo = app.state.follow
      camBox.append(check('🖐 Follow hands: the cloud is pulled toward your hands and stirred by them (Alt+O; a pinch grabs harder)', fo.on, value => app.setFollow(value, 'panel')))
      for (const path of ['follow.force', 'follow.radius', 'follow.stir']) range(camBox, path)
      camBox.append(check('◎ The effect spot follows hand A (04 / Effects → Effect spot)', app.state.spot.source === 'hand', value => { app.setSpotSource(value ? 'hand' : 'touch'); if (value && !app.state.spot.on) app.setSpot(true, 'panel'); fillCamera() }))
      if (h?.stats.error) camBox.append(node('p', h.stats.error, 'warn'))
      if (on) { const s = h.stats, cs = h.camera.stats; camBox.append(node('p', 'Running: ' + (cs.label || cs.facing) + ' ' + cs.width + '×' + cs.height + ' · ' + s.delegate + ' · detect ' + s.detectMs.toFixed(0) + ' ms · ' + (s.pipeFrom === 'capture' ? 'capture' : 'frame') + ' → effect ' + s.pipeMs.toFixed(0) + ' ms', 'fine')) }
      row(camBox, 'Trigger hand (A)', select([{ id: 'right', name: 'My right hand' }, { id: 'left', name: 'My left hand' }, { id: 'first', name: 'The first hand in view' }], cfg.hands, value => { cfg.hands = value; h?.remapped(); app.changed() }))
      camBox.append(check('Swap left / right (if A and B come out the wrong way round)', cfg.swap, value => { cfg.swap = value; h?.remapped(); app.changed() }))
      camBox.append(check('Mirror the front camera (move right = right on screen)', cfg.mirror, value => { cfg.mirror = value; app.changed() }))
      camBox.append(check('Show the hands over the visuals', cfg.overlay, value => { cfg.overlay = value; app.changed() }))
      camBox.append(check('Small camera preview', cfg.preview, value => { cfg.preview = value; app.changed() }))
      const sm = node('input'); sm.type = 'range'; sm.min = 0; sm.max = 1; sm.step = .05; sm.value = cfg.smoothing; sm.setAttribute('aria-label', 'Smoothing')
      const smOut = node('output', Math.round(cfg.smoothing * 100) + '%'); sm.oninput = () => { cfg.smoothing = +sm.value; smOut.textContent = Math.round(cfg.smoothing * 100) + '%'; app.changed() }; sm.onchange = () => sm.blur()
      const smRow = row(camBox, 'Smoothing (calm ↔ fast)', sm); smRow.append(smOut)
      const vc = node('input'); vc.type = 'range'; vc.min = .3; vc.max = 3; vc.step = .1; vc.value = cfg.velocityCurve; vc.setAttribute('aria-label', 'Pinch velocity curve')
      const vcOut = node('output', cfg.velocityCurve.toFixed(1)); vc.oninput = () => { cfg.velocityCurve = +vc.value; vcOut.textContent = cfg.velocityCurve.toFixed(1); app.changed() }; vc.onchange = () => vc.blur()
      const vcRow = row(camBox, 'Pinch velocity curve (<1 = softer pinches hit harder)', vc); vcRow.append(vcOut)
      mapEditor(camBox, cfg, { group: 'hands', owner: h, max: C.MAX_MAPS, defaults: C.defaultMaps, fresh: 'handB.x', refill: fillCamera, velocity: 'Velocity from how fast I pinch', hold: 'Hold = sustain the effect', fired: 'The effect the camera fired last', invert: 'Invert (down / left = more)', setLow: 'Set low = where the hand is now', absent: 'Show that hand to the camera first', note: 'The middle = the pad as dialled (×1); the hand gone = back to ×1.' })
      camBox.append(node('p', 'Default: your right hand pinches (thumb to index) to hit the selected pad, drum and effect; pinch faster = harder, hold the pinch = the effect holds. Bring your left hand in: its height sets the speed of the effect you just fired (middle = as dialled, top = up to 4× faster, bottom = 4× slower). The camera needs the APK, or the HTTPS in a browser. It always starts off, and stops when the app is in the background.'))
    }
    // The mapping list (shared by camera hands and body tracking, v0.7): any of the tracker's
    // sources → fire a pad (gates) or modulate (values) an effect parameter of the sounding /
    // selected effect, or a global gesture (Morph, Warp, Orbit, Zoom, Slow time).
    function mapEditor(box0, cfg, o) {
      const own = o.owner
      box0.append(node('h3', 'Mappings'))
      const pads = [{ id: '-1', name: 'The selected pad' }].concat(app.state.kit.pads.map((p, i) => ({ id: String(i), name: 'Pad ' + String(i + 1).padStart(2, '0') + ' · ' + (C.effects.find(e => e.id === p.effect)?.name || p.effect) })))
      const params = C.modParamIds.map(id => ({ id, name: (C.isGlobalMod(id) ? 'Whole cloud: ' : '') + C.modParams[id].name }))
      cfg.maps.forEach((m, i) => {
        const box = node('div', null, 'cam-map'), changed = () => { own?.remapped(); app.changed(); o.refill() }
        if (o.colour) box.style.borderLeft = '4px solid ' + o.colour(i)
        const srcSel = select(C.controlSources.filter(s => s.group === o.group).map(s => ({ id: s.id, name: s.name + (s.kind === 'gate' ? ' ⇢ fires' : ' ⇢ modulates') })), m.source, value => { const n = C.newMap(value); if (n) cfg.maps[i] = n; changed() }); srcSel.setAttribute('aria-label', 'Mapping ' + (i + 1) + ' source')
        box.append(srcSel)
        const src = C.controlSource(m.source); if (src?.description && o.group !== 'hands') box.append(node('p', src.description, 'fine'))
        if (m.action === 'trigger') {
          row(box, 'Fires', select(pads, String(m.pad), value => { m.pad = +value; changed() }))
          box.append(check(o.velocity, m.velocity, value => { m.velocity = value; changed() }))
          box.append(check(o.hold, m.hold, value => { m.hold = value; changed() }))
        } else {
          row(box, 'Modulates', select(params, m.param, value => { m.param = value; changed() }))
          if (!C.isGlobalMod(m.param)) row(box, 'Of', select([{ id: 'sounding', name: o.fired }, { id: 'selected', name: 'The selected pad\'s effect' }], m.target, value => { m.target = value; changed() }))
          const depth = node('input'); depth.type = 'range'; depth.min = 0; depth.max = 1; depth.step = .05; depth.value = m.depth; depth.setAttribute('aria-label', 'Depth')
          depth.oninput = () => { m.depth = +depth.value }; depth.onchange = () => { app.changed(); depth.blur() }
          row(box, 'Depth', depth)
          box.append(check(o.invert, m.invert, value => { m.invert = value; changed() }))
          const cal = node('div', null, 'row'), here = () => { const v = own?.last.values?.[m.source]; if (v == null) app.notice(o.absent); return v }
          cal.append(button(o.setLow, () => { const v = here(); if (v == null) return; m.lo = Math.round(v * 100) / 100; changed() }, 'tiny'), button('Set high', () => { const v = here(); if (v == null) return; m.hi = Math.round(v * 100) / 100; changed() }, 'tiny'), button('Full range', () => { m.lo = src?.lo ?? .15; m.hi = src?.hi ?? .85; changed() }, 'tiny'))
          box.append(cal, node('p', 'Range ' + m.lo.toFixed(2) + ' → ' + m.hi.toFixed(2) + '. ' + (C.isGlobalMod(m.param) ? (C.modParams[m.param].centred ? 'The middle = no turn; not seen = back to the middle.' : 'Bottom = off; not seen = back to off.') : o.note), 'fine'))
        }
        box.append(button('Remove this mapping', () => { cfg.maps.splice(i, 1); changed() }, 'tiny'))
        box0.append(box)
      })
      if (cfg.maps.length < o.max) box0.append(button('+ Add a mapping', () => { cfg.maps.push(C.newMap(o.fresh)); own?.remapped(); app.changed(); o.refill() }))
      box0.append(button('Reset mappings', () => { cfg.maps = o.defaults(); own?.remapped(); app.changed(); o.refill() }))
    }
    // v0.7 body tracking: on/off, camera, calibration, smoothing, and the body's mapping list.
    function fillBody() {
      if (!bodyBox) return
      bodyBox.replaceChildren()
      const cfg = app.state.body, b = app.body, on = !!b?.on
      const top = node('div', null, 'row')
      top.append(button(on ? '■ Stop body tracking' : '🕺 Start body tracking', async () => { await b.toggle(); fillBody() }, on ? 'active' : ''), button(cfg.facing === 'user' ? '⟲ Use back camera' : '⟲ Use front camera', async () => { await b.flip(); fillBody() }))
      bodyBox.append(top)
      if (b?.stats.error) bodyBox.append(node('p', b.stats.error, 'warn'))
      if (on) { const s = b.stats, cs = b.camera.stats; bodyBox.append(node('p', 'Running: ' + (cs.label || cs.facing) + ' ' + cs.width + '×' + cs.height + ' · ' + s.delegate + ' · detect ' + s.detectMs.toFixed(0) + ' ms · ' + (s.pipeFrom === 'capture' ? 'capture' : 'frame') + ' → effect ' + s.pipeMs.toFixed(0) + ' ms', 'fine')) }
      bodyBox.append(node('h3', 'Calibration'))
      const cal = node('div', null, 'row')
      cal.append(button(b?.calibrator.active ? '… calibrating (tap to cancel)' : '◎ Calibrate: stand in frame, arms down', async () => { if (b.calibrator.active) b.cancelCalibration(); else { app.togglePanel(false); await b.calibrate() } fillBody() }, b?.calibrator.active ? 'active' : ''), button('Reset', () => { b.resetCalibration(); fillBody() }, 'tiny'))
      bodyBox.append(cal, node('p', cfg.calib.at ? 'Calibrated ' + cfg.calib.at.replace('T', ' ') + ' (arms down = 0, arms up and wide = 1).' : 'Not calibrated: typical proportions are used. Calibrate once where you will dance: stand head to feet in view, arms down (3 s), then reach up and out wide when it says so.', 'fine'))
      bodyBox.append(node('h3', 'Camera'))
      bodyBox.append(check('Mirror the front camera (move right = right on screen)', cfg.mirror, value => { cfg.mirror = value; app.changed() }))
      bodyBox.append(check('Show the skeleton over the visuals', cfg.overlay, value => { cfg.overlay = value; app.changed() }))
      bodyBox.append(check('Show the mapping list (top-left; the labels at the joints stay)', cfg.list, value => { cfg.list = value; app.changed() }))
      bodyBox.append(check('Small camera preview', cfg.preview, value => { cfg.preview = value; app.changed() }))
      const sm = node('input'); sm.type = 'range'; sm.min = 0; sm.max = 1; sm.step = .05; sm.value = cfg.smoothing; sm.setAttribute('aria-label', 'Body smoothing')
      const smOut = node('output', Math.round(cfg.smoothing * 100) + '%'); sm.oninput = () => { cfg.smoothing = +sm.value; smOut.textContent = Math.round(cfg.smoothing * 100) + '%'; app.changed() }; sm.onchange = () => sm.blur()
      row(bodyBox, 'Smoothing (calm ↔ fast)', sm).append(smOut)
      const vc = node('input'); vc.type = 'range'; vc.min = .3; vc.max = 3; vc.step = .1; vc.value = cfg.velocityCurve; vc.setAttribute('aria-label', 'Body velocity curve')
      const vcOut = node('output', cfg.velocityCurve.toFixed(1)); vc.oninput = () => { cfg.velocityCurve = +vc.value; vcOut.textContent = cfg.velocityCurve.toFixed(1); app.changed() }; vc.onchange = () => vc.blur()
      row(bodyBox, 'Hit velocity curve (<1 = softer moves hit harder)', vc).append(vcOut)
      mapEditor(bodyBox, cfg, { group: 'body', owner: b, max: C.MAX_BODY_MAPS, defaults: C.bodyDefaultMaps, fresh: 'body.wristL.reach', refill: fillBody, colour: app.bodyView?.colourOf, velocity: 'Velocity from how fast I move', hold: 'Hold = sustain (only the foot lifts and "comes in" hold)', fired: 'The effect the body fired last', invert: 'Invert (low / left = more)', setLow: 'Set low = my pose now', absent: 'Step into the camera\'s view first', note: 'The middle = the pad as dialled (×1); not seen = back to ×1.' })
      bodyBox.append(node('p', 'Default preset: stomp = pad 01 (Kick → Pulse), right-arm thrust = 02 (Snare → Shockwave), clap = 03 (Clap → Flash), left-arm thrust = 07 (Tom → Ripple), jump = 16 (Tambourine → Supernova). Right wrist height = the speed of what you just fired; left wrist up = morph to the next shape; arms out wide = warp; hip sway = orbit the camera; crouch = slow time down; moving hard = more intensity. Prop the phone a few metres away (back camera, landscape), head to feet in view. Separate from camera hands: starting one stops the other. It always starts off.'))
    }
    // v0.8 squishy ball: on/off, the ball's colour (pick it from the camera or a preset), rest /
    // full-stretch calibration, and the ball's mapping list.
    function fillBall() {
      if (!ballBox) return
      ballBox.replaceChildren()
      const cfg = app.state.ball, b = app.ball, on = !!b?.on
      const top = node('div', null, 'row')
      top.append(button(on ? '■ Stop the ball' : '◍ Start the ball', async () => { await b.toggle(); fillBall() }, on ? 'active' : ''), button(cfg.facing === 'user' ? '⟲ Use back camera' : '⟲ Use front camera', async () => { await b.flip(); fillBall() }))
      ballBox.append(top)
      if (b?.stats.error) ballBox.append(node('p', b.stats.error, 'warn'))
      if (on) { const s = b.stats, cs = b.camera.stats; ballBox.append(node('p', 'Running: ' + (cs.label || cs.facing) + ' ' + cs.width + '×' + cs.height + ' · find ' + s.detectMs.toFixed(1) + ' ms on ' + s.grid + ' · ' + (s.pipeFrom === 'capture' ? 'capture' : 'frame') + ' → effect ' + s.pipeMs.toFixed(0) + ' ms · ' + (s.found ? 'ball found' : 'no ball'), 'fine')) }
      ballBox.append(node('h3', 'The ball\'s colour'))
      const pick = node('div', null, 'row')
      pick.append(button('◎ Pick the ball\'s colour (hold it in the middle)', async () => { app.togglePanel(false); await b.pickColour() }))
      ballBox.append(pick)
      const swatches = node('div', null, 'row')
      for (const c of C.BALL_COLOURS) {
        const s = button(c.name, () => { b.setColour(c.h); fillBall() }, 'tiny' + (!cfg.colour.picked && C.hueDist(cfg.colour.h, c.h) < 1 ? ' active' : ''))
        s.style.borderColor = 'hsl(' + c.h + ',90%,55%)'; swatches.append(s)
      }
      ballBox.append(swatches)
      const tol = node('input'); tol.type = 'range'; tol.min = 4; tol.max = 60; tol.step = 1; tol.value = cfg.colour.tol; tol.setAttribute('aria-label', 'Colour tolerance')
      const tolOut = node('output', Math.round(cfg.colour.tol) + '°'); tol.oninput = () => { cfg.colour.tol = +tol.value; tolOut.textContent = cfg.colour.tol + '°' }; tol.onchange = () => { app.changed(); tol.blur() }
      row(ballBox, 'Colour tolerance (more = catches more of the ball, and more of the room)', tol).append(tolOut)
      const sat = node('input'); sat.type = 'range'; sat.min = .05; sat.max = .9; sat.step = .01; sat.value = cfg.colour.sMin; sat.setAttribute('aria-label', 'Minimum colourfulness')
      const satOut = node('output', cfg.colour.sMin.toFixed(2)); sat.oninput = () => { cfg.colour.sMin = +sat.value; satOut.textContent = cfg.colour.sMin.toFixed(2) }; sat.onchange = () => { app.changed(); sat.blur() }
      row(ballBox, 'Minimum colourfulness (raise it if skin or the wall lights up)', sat).append(satOut)
      ballBox.append(node('p', (cfg.colour.picked ? 'Picked from the camera: ' : 'Preset: ') + 'hue ' + Math.round(cfg.colour.h) + '° ± ' + cfg.colour.tol + '°, colourfulness ≥ ' + cfg.colour.sMin.toFixed(2) + ', brightness ≥ ' + cfg.colour.vMin.toFixed(2) + '. The thumbnail bottom-left shows what counts as ball: the ball bright, other matches grey.', 'fine'))
      ballBox.append(node('h3', 'Stretch range'))
      const cal = node('div', null, 'row')
      cal.append(button('Set rest = the ball relaxed now', () => { b.setRest(); fillBall() }, 'tiny'), button('Set full = stretched now', () => { b.setFull(); fillBall() }, 'tiny'), button('Reset', () => { b.resetCalibration(); fillBall() }, 'tiny'))
      ballBox.append(cal, node('p', 'Stretch 0 = long/short ratio ' + cfg.calib.aspectRest.toFixed(2) + ', stretch 1 = ' + cfg.calib.aspectFull.toFixed(2) + (cfg.calib.at ? ' (set ' + cfg.calib.at.replace('T', ' ') + ').' : ' (defaults: a round ball relaxed, about 2.4× as long as wide at full stretch).'), 'fine'))
      ballBox.append(node('h3', 'Camera'))
      ballBox.append(check('Mirror the front camera (move right = right on screen)', cfg.mirror, value => { cfg.mirror = value; app.changed() }))
      ballBox.append(check('Show the ball over the visuals', cfg.overlay, value => { cfg.overlay = value; app.changed() }))
      ballBox.append(check('Show the colour mask thumbnail', cfg.mask, value => { cfg.mask = value; app.changed() }))
      ballBox.append(check('Small camera preview', cfg.preview, value => { cfg.preview = value; app.changed() }))
      const sm = node('input'); sm.type = 'range'; sm.min = 0; sm.max = 1; sm.step = .05; sm.value = cfg.smoothing; sm.setAttribute('aria-label', 'Ball smoothing')
      const smOut = node('output', Math.round(cfg.smoothing * 100) + '%'); sm.oninput = () => { cfg.smoothing = +sm.value; smOut.textContent = Math.round(cfg.smoothing * 100) + '%'; app.changed() }; sm.onchange = () => sm.blur()
      row(ballBox, 'Smoothing (calm ↔ fast)', sm).append(smOut)
      mapEditor(ballBox, cfg, { group: 'ball', owner: b, max: C.MAX_BALL_MAPS, defaults: C.ballDefaultMaps, fresh: 'ball.y', refill: fillBall, velocity: 'Velocity from how fast I pull / snap', hold: 'Hold = sustain (stretch past the line and comes-in hold)', fired: 'The effect the ball fired last', invert: 'Invert (relaxed / low = more)', setLow: 'Set low = the ball now', absent: 'Show the ball to the camera first', note: 'The middle = the pad as dialled (×1); ball gone = back to ×1.' })
      ballBox.append(node('p', 'Default: stretching the ball warps the whole cloud, tilting the stretched ball orbits the camera, and letting a stretch snap back fires pad 02 (Snare 808 → Shockwave), harder the faster it snaps. Works with any brightly coloured stretchy thing (a ball, a band, a sock). Best: a colour that is nowhere else in view, even light, the ball big in the frame. Separate from camera hands and body tracking: starting one stops the others. It always starts off.'))
    }
    // 2026-11-04 LAN-XI input: accelerometer channels from the LAN-XI DAQ app as hit pads. Per
    // channel: the effect it fires (Auto = pad N of the current bank) and what its level drives.
    function fillLanxi() {
      if (!lanxiBox) return
      lanxiBox.replaceChildren()
      const cfg = app.state.lanxi, lx = app.lanxi, known = lx?.channels || []
      const st = lx?.stats(), e2e = st?.endToEnd, rf = st?.receiveToFrame
      lanxiBox.append(node('p', lx?.seen ? 'LAN-XI DAQ connected · ' + (known.length ? known.length + ' channels (' + known.join(', ') + ')' : 'waiting for its first message') + ' · ' + (lx.hits || 0) + ' hits' : 'Not connected. Open LAN-XI DAQ (0.2.0 or newer) on this phone, stream from the module (or its ▶ Demo taps) and switch on Viz → Send taps to Visualizer Lab. It appears here by itself as the MIDI device “LAN-XI DAQ”.', lx?.seen ? 'fine' : ''))
      if (e2e) lanxiBox.append(node('p', 'Latency, tap → effect drawn: median ' + e2e.median.toFixed(0) + ' ms · p95 ' + e2e.p95.toFixed(0) + ' ms (last ' + e2e.n + ' hits; from the DAQ\'s estimate of the tap, plus about one display refresh to the screen)', 'fine'))
      else if (rf) lanxiBox.append(node('p', 'Latency, message received → effect drawn: median ' + rf.median.toFixed(1) + ' ms (last ' + rf.n + ' hits)', 'fine'))
      { const w = node('div'); w.append(check('LAN-XI taps fire effects', cfg.on !== false, value => { cfg.on = value; if (!value) lx?.releaseAll(); app.changed() })); lanxiBox.append(w) }
      { const w = node('div'); w.append(check('A harder tap also makes sized effects bigger (0.6× … 1.4×)', cfg.velSize, value => { cfg.velSize = value; app.changed() })); lanxiBox.append(w) }
      { const w = node('div'); w.append(check('Play the pad\'s drum sound too', cfg.drums, value => { cfg.drums = value; app.changed() })); lanxiBox.append(w) }
      row(lanxiBox, 'Velocity curve', select([{ id: 'linear', name: 'Linear' }, { id: 'soft', name: 'Soft (light taps hit harder)' }, { id: 'hard', name: 'Hard (needs a firm tap)' }], cfg.curve, value => { cfg.curve = value; app.changed() }))
      const effects = [{ id: 'auto', name: 'Auto' }].concat(C.effects.map(e => ({ id: e.id, name: (e.bank && e.bank !== 1 ? 'B' + e.bank + ' · ' : '') + e.name })))
      const levels = C.LANXI_LEVEL_PARAMS.map(id => ({ id, name: id === 'off' ? 'Level: off' : 'Level → ' + C.modParams[id].name }))
      const shown = Math.min(C.LANXI_MAX_CHANNELS, Math.max(6, ...known, ...cfg.channels.map((c, i) => c.effect !== 'auto' || c.level !== 'off' ? i + 1 : 0)))
      for (let ch = 1; ch <= shown; ch++) {
        const c = cfg.channels[ch - 1], m = C.lanxiEffect(app.state, ch), r = node('div', null, 'row lanxi-row')
        r.append(node('b', 'Ch ' + ch + (known.length && !known.includes(ch) ? ' ·' : '')))
        const ef = select(effects.map(o => o.id === 'auto' ? { id: 'auto', name: 'Auto: pad ' + (C.lanxiPad(ch) + 1) + (m.auto && m.effect ? ' (' + (C.effects.find(e => e.id === m.effect)?.name || m.effect) + ')' : '') } : o), c.effect, value => { c.effect = value; app.changed(); fillLanxi() })
        ef.setAttribute('aria-label', 'Channel ' + ch + ' effect')
        const lv = select(levels, c.level, value => { c.level = value; app.changed(); fillLanxi() }); lv.setAttribute('aria-label', 'Channel ' + ch + ' level mapping')
        r.append(ef, lv)
        if (c.level !== 'off') {
          const d = node('input'); d.type = 'range'; d.min = 0; d.max = 1; d.step = .05; d.value = c.depth; d.setAttribute('aria-label', 'Channel ' + ch + ' depth')
          d.oninput = () => { c.depth = +d.value; app.changed() }; d.onchange = () => d.blur(); r.append(d)
        }
        r.append(button('▶', () => { app.lanxi?.receive([0x90, C.LANXI_BASE_NOTE + ch - 1, 100]); setTimeout(() => app.lanxi?.receive([0x80, C.LANXI_BASE_NOTE + ch - 1, 0]), 60) }, 'tiny'))
        lanxiBox.append(r)
      }
      lanxiBox.append(node('p', 'Each LAN-XI channel is a hit pad: Auto plays pad N of the current bank (the same effect Mikro pad N plays; Bank 2–7 their N-th effect), or pick any effect. How hard you tap = how strong it fires. Gate mode holds the effect while the accelerometer is still ringing. The level (how much the channel is moving, 0 at rest) can also push its effect\'s speed, intensity, size or colour up, or bend the whole cloud. ▶ = a test hit. Thresholds, gain and calibration live in LAN-XI DAQ\'s Viz tab.'))
    }
    function renderLanxi() { if (!panel.hidden) fillLanxi() }
    function renderBall() { if (!panel.hidden) fillBall() }
    function renderBody() { if (!panel.hidden) fillBody() }
    function renderCamera() { if (!panel.hidden) fillCamera() }
    function renderStrip() { if (!panel.hidden) fillStrip() }
    function renderKit() { if (!panel.hidden) fillKit() }
    function updateKitValue() { const k = app.state.kit, pad = k.pads[k.selected]; const path = 'kit.pads.' + k.selected + '.' + pad.param; if (controls.has(path)) updateParam(path) }
    function updateMidi() { if (midiMonitor) midiMonitor.textContent = app.midiMonitor || 'Waiting for a MIDI message…'; if (midiStatus) midiStatus.textContent = app.midiStatus || 'MIDI: not connected'; if (midiDevices) midiDevices.textContent = app.midiDevices || ''; if (midiBle) midiBle.textContent = app.midiBle || ''; if (serialStatus) serialStatus.textContent = app.serialStatus || '' }
    // App assigns panel before calling render, so callbacks can refresh safely.
    return { render, updateParam, updateMidi, renderKit, renderStrip, renderCamera, renderBody, renderBall, renderLanxi, updateKitValue, setQuery, search: searchBox, clearSearch() { if (query) setQuery('') } }
  }
  root.VizPanel = { create }
})(window)
