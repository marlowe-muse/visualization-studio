(function (root) {
  'use strict'
  const rows = [
    ['pulse', 'Pulse', .32, 'Expand and spring home'], ['implode', 'Implode', .48, 'Collapse into the centre'],
    ['shock', 'Shockwave', .7, 'Travelling spherical pressure wave'], ['scatter', 'Scatter', .55, 'Random burst and regroup'],
    ['twist', 'Twist', .55, 'Turn layers by height'], ['spin', 'Spin kick', .6, 'Angular momentum kick'],
    ['flash', 'Flash', .22, 'Brightness and bloom hit'], ['hue', 'Colour shift', .25, 'Accumulate a hue step'],
    ['invert', 'Complement', .65, 'Complementary colours'], ['jitter', 'Jitter', .28, 'Rapid particle shake'],
    ['glitch', 'Glitch', .4, 'Stepped horizontal slices'], ['ripple', 'Ripple', .8, 'Radial sine displacement'],
    ['squash', 'Squash', .5, 'Flatten into a disc'], ['stretch', 'Stretch', .5, 'Elongate vertically'],
    ['explode', 'Supernova', .85, 'White-hot blast with lingering trails'], ['freeze', 'Freeze', .65, 'Stop particles in place'],
    ['vortex', 'Vortex', .8, 'Tight central tangential swirl'], ['rain', 'Rain', .7, 'Fall down and return'],
    ['wobble', 'Wobble', 1, 'Slow jelly deformation'], ['strobe', 'Strobe', .65, 'Fast brightness flicker'],
    ['shrink', 'Shrink', .45, 'Tiny points'], ['grow', 'Bloom points', .6, 'Swollen points'],
    ['trail', 'Smear', 1.2, 'Long persistent light trails'], ['split', 'Split', .6, 'Separate left and right halves'],
    ['camera', 'Camera kick', .4, 'Fast zoom and ease back'], ['morph', 'Morph kick', .3, 'Migrate to the next sculpture']
  ]
  // Bank 2 · Spikes (2026-11-02): effects that make the shape spiky, or shoot spikes out of it.
  // Same envelope and per-pad params as bank 1; the GPU sim reads them as uSpk[0..15] in this order.
  const spikeRows = [
    ['spike-radial', 'Radial spikes', .45, 'Spikes rise along the surface normals'], ['spike-urchin', 'Urchin', .55, 'Dozens of thin needles out of the shape'],
    ['spike-thorns', 'Thorns', .7, 'A few huge cone thorns'], ['spike-shards', 'Crystal shards', .6, 'Flat faceted blades'],
    ['spike-starburst', 'Starburst', .3, 'Bright rays flash outward'], ['spike-pulse', 'Spike pulse', .5, 'Spikes grow out and pull back in'],
    ['spike-helix', 'Twisted spikes', .65, 'Spikes coiled like corkscrews'], ['spike-wave', 'Spike wave', .8, 'A band of spikes ripples around the shape'],
    ['spike-anemone', 'Anemone', 1, 'Long waving tentacle spikes'], ['spike-rings', 'Spike rings', .6, 'Bands of spikes around the shape'],
    ['spike-needles', 'Needle rain', .7, 'Needles stream inward from all around'], ['spike-glitch', 'Jagged glitch', .35, 'Stepped, flickering jagged spikes'],
    ['spike-fractal', 'Branching spikes', .8, 'Spikes that fork into branches'], ['spike-side', 'Side spikes', .55, 'Spikes burst out of one side'],
    ['spike-breathe', 'Spike breath', .5, 'Fine fur of spikes breathing in and out (use sync)'], ['spike-crown', 'Crown', .65, 'A ring of spikes rising from the top']
  ]
  // Bank 3 · Flow (2026-11-02, J-1102-21): soft, liquid effects for sustained sounds (pads, vocals).
  // A softer attack than the drum banks. The GPU sim reads them as uFlw[0..15] in this order.
  const flowRows = [
    ['flow-melt', 'Melt', 1.2, 'The shape sags and melts downward'], ['flow-drip', 'Drip', 1.1, 'Drops stream down from the underside'],
    ['flow-pour', 'Pour', 1.2, 'A stream pours out of the top in an arc'], ['flow-splash', 'Splash ring', .9, 'A crown splash ring spreads across the floor'],
    ['flow-ripple', 'Liquid ripple', 1.1, 'Rings travel across the surface from the top'], ['flow-unfurl', 'Unfurl', 1.4, 'Petals open slowly from the top'],
    ['flow-honey', 'Honey stretch', 1.3, 'Viscous stretch into strands with a neck'], ['flow-swell', 'Swell', 1.4, 'A slow ocean swell rolls through'],
    ['flow-ink', 'Ink in water', 1.6, 'Billows outward along curling currents'], ['flow-ribbons', 'Ribbons', 1.5, 'Points stream along flowing ribbons'],
    ['flow-breathe', 'Soft breath', 1.2, 'A slow, soft in-and-out breath (use sync)'], ['flow-lava', 'Lava lamp', 1.6, 'Splits into blobs that float apart and merge'],
    ['flow-tension', 'Surface tension', 1, 'Quivering liquid surface modes'], ['flow-current', 'Current', 1.1, 'A current sweeps sideways through the cloud'],
    ['flow-bubbles', 'Bubbles', 1.3, 'Bubbles rise up through and above the shape'], ['flow-whirlpool', 'Whirlpool', 1.3, 'Spirals down into a funnel']
  ]
  // Bank 4 · Swarm: the points act like creatures or physics. uSwm[0..15] in this order.
  const swarmRows = [
    ['swarm-murmur', 'Murmuration', 1.4, 'Lets go of the shape and flocks like starlings'], ['swarm-birds', 'Birds', 1, 'Scatters into small flocks of birds and regroups'],
    ['swarm-magnet', 'Magnet', .9, 'Pulled toward a roaming attractor'], ['swarm-repel', 'Repel', .8, 'Three repellers push dents into the shape'],
    ['swarm-gravity', 'Gravity drop', 1.3, 'Drops onto a floor and bounces'], ['swarm-orbit', 'Orbit rings', 1.2, 'Three tilted rings circling the centre'],
    ['swarm-tornado', 'Swarm vortex', 1.2, 'A tornado column spiralling upward'], ['swarm-school', 'Fish school', 1.3, 'A school of fish swims a loop and turns together'],
    ['swarm-fireflies', 'Fireflies', 1.5, 'Points drift and blink like fireflies'], ['swarm-predator', 'Predator', 1, 'A hole chases through the flock'],
    ['swarm-galaxy', 'Spiral galaxy', 1.5, 'A rotating two-arm spiral disc'], ['swarm-bees', 'Bee ball', .9, 'A tight buzzing ball'],
    ['swarm-dandelion', 'Dandelion', 1.6, 'Seeds blow away on the wind and drift back'], ['swarm-flocks', 'Two flocks', 1.2, 'Splits into two flocks that circle and rejoin'],
    ['swarm-migration', 'Migration', 1.4, 'V-formations flying across'], ['swarm-gnats', 'Gnat clouds', 1, 'Little buzzing clouds hovering in place']
  ]
  // Bank 5 · Mirror: multiplies what is already on screen (a screen-space pass on the image, so
  // it costs the same at any particle count). uMir[0..15] in this order.
  const mirrorRows = [
    ['mirror-k3', 'Kaleido 3', .9, 'Kaleidoscope, 3 segments'], ['mirror-k4', 'Kaleido 4', .9, 'Kaleidoscope, 4 segments'],
    ['mirror-k6', 'Kaleido 6', .9, 'Kaleidoscope, 6 segments'], ['mirror-k8', 'Kaleido 8', .9, 'Kaleidoscope, 8 segments'],
    ['mirror-lr', 'Left–right mirror', .8, 'The left half mirrored onto the right'], ['mirror-tb', 'Top–bottom mirror', .8, 'The top half mirrored onto the bottom'],
    ['mirror-quad', 'Quad mirror', .8, 'Four mirrored copies, one per quarter'], ['mirror-plane', 'Rotating mirror', 1, 'A mirror line turning around the centre'],
    ['mirror-tile', 'Tiles', .9, 'The picture tiled (size = how many)'], ['mirror-tunnel', 'Tunnel', 1.2, 'An endless tunnel of nested copies'],
    ['mirror-echo', 'Echo trails', 1.2, 'Time-delayed ghost copies drifting outward'], ['mirror-ring', 'Clone ring', 1, 'A ring of copies around the centre'],
    ['mirror-slide', 'Split slide', .8, 'Splits into two copies that slide apart'], ['mirror-fractal', 'Fractal copies', 1.1, 'Smaller copies nested around the picture'],
    ['mirror-strobe', 'Strobe clones', .7, 'Adds a clone on every hit (use sync)'], ['mirror-prism', 'Prism', .7, 'Red, green and blue copies split apart']
  ]
  // Bank 6 · Glitch (2026-11-03): digital breakage built for gate mode (instant on, instant off).
  // A screen-space pass on the picture like Mirror (render/cloud.js GLITCH), run only while one
  // is alive. uGl[0..15] in this order. Size = how hard it hits.
  const glitchRows = [
    ['glitch-slice', 'Slice shift', .3, 'Horizontal slices jump sideways'], ['glitch-stutter', 'Stutter', .35, 'The picture repeats in 1/16 steps'],
    ['glitch-crush', 'Pixel crush', .3, 'Big blocky pixels'], ['glitch-rgb', 'RGB split', .3, 'Red, green and blue pull apart'],
    ['glitch-tear', 'Scanline tear', .3, 'The picture tears along a line, with scanlines'], ['glitch-freeze', 'Freeze frame', .3, 'Holds the picture from the moment you press'],
    ['glitch-strobe', 'Beat strobe', .3, 'White / black flicker on the 1/16 grid at the lab BPM'], ['glitch-mosh', 'Datamosh', .45, 'Blocks smear and stop refreshing'],
    ['glitch-blocks', 'Block shuffle', .3, 'Blocks of the picture swap places'], ['glitch-invert', 'Invert flash', .25, 'Negative image'],
    ['glitch-shake', 'Shake', .25, 'The whole picture jitters'], ['glitch-roll', 'Vertical roll', .35, 'Rolls like a TV losing sync'],
    ['glitch-noise', 'Noise burst', .25, 'A burst of static'], ['glitch-echo', 'Echo cut', .35, 'Hard-cut copies that jump each 1/16'],
    ['glitch-mirror', 'Mirror slices', .3, 'Every other vertical slice flipped'], ['glitch-bits', 'Bit crush colour', .3, 'Colours crushed to a few hard levels']
  ]
  // Bank 7 · Droplet (2026-11-04, a contributor’s idea): a water drop floating in space that ripples and
  // jiggles to the sound. Each hit strikes the drop's surface physics (core/droplet.js: damped
  // shape modes, travelling ripples, satellites), and the envelope holds the held part (Squash,
  // Stretch, Boil, Freeze… stay while a key is held in gate mode). Works on any shape; Alt+7
  // morphs to the Water droplet. Order = core/droplet.js DROP_SLOTS. Size = how big the disturbance.
  const dropletRows = [
    ['drop-hit', 'Drop hit', .25, 'Strike the drop: it flattens, wobbles and rings down'], ['drop-ripple', 'Ripple ring', .3, 'One ring of ripples travels around the drop'],
    ['drop-splash', 'Splash', .3, 'A big hit that throws off little droplets'], ['drop-wobble', 'Big wobble', .3, 'A slow, large jelly wobble, prolate to oblate'],
    ['drop-squash', 'Flatten', .35, 'Pressed flat, then springs back jiggling'], ['drop-stretch', 'Pull long', .35, 'Pulled long, then snaps back'],
    ['drop-spin', 'Spin up', .4, 'Spins up and flattens like a planet'], ['drop-shiver', 'Shiver', .45, 'A fast fine shiver across the surface'],
    ['drop-rain', 'Rain on the drop', 1.2, 'Drops land all over it while held'], ['drop-pinch', 'Pinch-off', .4, 'A satellite droplet pinches off and falls back in'],
    ['drop-snap', 'Surface tension snap', .2, 'Plucked long and let go: a violent ring-down'], ['drop-boil', 'Boil', 1, 'The surface bubbles and boils'],
    ['drop-freeze', 'Ice', 1.2, 'Freezes into faceted ice; thaws when it fades'], ['drop-glow', 'Glow', .8, 'Lights up from inside'],
    ['drop-breathe', 'Breathe', .9, 'Swells and settles (use sync)'], ['drop-merge', 'Merge', .3, 'A droplet flies in and merges with a splash']
  ]
  // Bank 8 · Groove (2026-11-09): the cloud dances. Every effect is locked to the lab BPM and to
  // the beat / bar phase (core/groove.js: a pose applied in the draw shader, so it lands on the
  // beat's own frame). Decay = the envelope's time constant in seconds AT 120 BPM (it scales with
  // the tempo, `tempo: true`): .75 ≈ a tap rides 4 beats, .56 ≈ 3, .37 ≈ 2; a ride leaves on a beat line. Speed = the beat division (½ 1 2 3 4 ×).
  // Order = core/groove.js GROOVE_SLOTS. Size = how big the move.
  const grooveRows = [
    ['grv-bounce', 'Bounce', .75, 'Lands on every beat, in the air between; the one hops highest'], ['grv-step', 'Two-step', .75, 'Weight left on 1 and 3, right on 2 and 4, arriving on the beat'],
    ['grv-pump', 'Beat pump', .56, 'Pumps out on every beat, back before the next'], ['grv-and', 'Offbeat', .56, 'Answers on every "and" between the beats'],
    ['grv-twist', 'Hip twist', .75, 'Twists the other way on every beat'], ['grv-duck', 'Sidechain', .75, 'Ducks on the beat and swells back into the next'],
    ['grv-clap', 'Backbeat clap', .75, 'Opens through 1 and 3, claps shut with a flash on 2 and 4'], ['grv-hat', 'Sixteenths', .37, 'A band of light climbs the body on every 16th'],
    ['grv-turn', 'Step turn', .28, 'An eighth of a turn on every beat, a quarter on the one'], ['grv-roll', 'Body roll', .75, 'A wave climbs the body, its crest at the head on the beat'],
    ['grv-pop', 'Pop and lock', 1.1, 'Slices pop out on the 8ths and lock back on the one'], ['grv-echo', 'Echo', .35, 'Your hit, then three answers a dotted eighth apart'],
    ['grv-pose', 'Vogue', .75, 'Snaps into a new pose on every beat and holds it'], ['grv-ghost', 'Long exposure', .75, 'Each beat is one exposure: trails smear, the beat wipes them'],
    ['grv-build', 'Build', .3, 'Four bars of rising roll, then the drop on the one (tap again = call it off)'], ['grv-drop', 'Drop on the one', .3, 'Winds up to the next bar line and slams on it']
  ]
  const bankRows = [[1, 'Classic', rows, .012], [2, 'Spikes', spikeRows, .012], [3, 'Flow', flowRows, .07], [4, 'Swarm', swarmRows, .03], [5, 'Mirror', mirrorRows, .012], [6, 'Glitch', glitchRows, .002], [7, 'Droplet', dropletRows, .012], [8, 'Groove', grooveRows, .004]]
  const effects = []
  const bankBase = {}
  for (const [bank, , list, attack] of bankRows) { bankBase[bank] = effects.length; list.forEach(r => effects.push({ id: r[0], name: r[1], decay: r[2], description: r[3], index: effects.length, bank, attack, sustain: bank === 3 ? .8 : bank === 6 ? .9 : bank === 7 ? .8 : bank === 8 ? .85 : .65, tempo: bank === 8 })) }
  // Effect banks: the keyboard (and the Mikro pads) play one bank at a time. Bank 1 = the
  // original key map; add a bank here (and its effects above) and the rest follows.
  const banks = bankRows.map(([id, name]) => ({ id, name, effects: effects.filter(e => e.bank === id).map(e => e.id) }))
  const SPIKE_BASE = bankBase[2], SPIKE_COUNT = spikeRows.length, FLOW_BASE = bankBase[3], SWARM_BASE = bankBase[4], MIRROR_BASE = bankBase[5], GLITCH_BASE = bankBase[6], DROPLET_BASE = bankBase[7], GROOVE_BASE = bankBase[8]
  const shapes = ['Sphere', 'Torus', 'Torus knot', 'Murmuration', 'Galaxy spiral', 'Cube grid', 'Wave sheet', 'Double helix', 'Möbius band', 'Cloud / nebula', 'Water droplet']
  // 2026-11-04: shape 10 = the Water droplet (Bank 7), palette Water = its deep blue → cyan → white.
  const DROPLET_SHAPE = 10
  const palettes = ['Spectrum', 'Ice', 'Fire', 'Aurora', 'Mono white', 'Water']
  const motions = { rotate: 'Rotate', breathe: 'Breathe', swirl: 'Swirl', wave: 'Wave ripple', orbit: 'Orbit camera', tumble: 'Tumble', shimmer: 'Shimmer' }
  // One shared range table drives validation, panel controls, and MIDI scaling.
  const params = {
    globalIntensity: [0, 1, .01, 'Global intensity'], decayScale: [.05, 3, .01, 'Decay ×'], morphTime: [.1, 6, .05, 'Morph time'],
    'look.hue': [0, 1, .01, 'Hue'], 'look.hueDrift': [0, 1, .01, 'Hue drift speed'],
    'look.saturation': [0, 1, .01, 'Saturation'], 'look.pointSize': [.2, 3, .01, 'Point size'],
    'look.brightness': [0, 3, .01, 'Brightness'], 'look.trails': [0, 1, .01, 'Trails'],
    'look.bloom': [0, 3, .01, 'Bloom amount'], 'look.pull': [0, 3, .01, 'Pull strength'], 'metronome.bpm': [40, 200, 1, 'BPM'],
    // 2026-11-03 gate mode (core/gate.js): attack / release of a held key or pad, in ms.
    'gate.attackMs': [0, 200, 1, 'Gate attack (ms)'], 'gate.releaseMs': [0, 500, 1, 'Gate release (ms)'],
    // 2026-11-04 🎤 Listen (input/listen.js): how strongly the room's sound moves the droplet.
    'audio.gain': [.2, 4, .01, 'Mic sensitivity'],
    // 2026-11-09 Bank 8 · Groove: how much the cloud grooves on the beat at rest, and how much of the
    // bank's own bar-by-bar colours replaces the palette. Both act only while Bank 8 is selected.
    'groove.ambient': [0, 1, .01, 'Groove: idle beat (Bank 8)'], 'groove.look': [0, 1, .01, 'Groove: bank colours (Bank 8)'],
    // 2026-11-09 AUTO VJ (core/auto.js): how big it plays, how often it changes things, how much it
    // leans on the ★ favourites, and how many quiet bars it waits before stepping back up after the player played.
    'auto.energy': [0, 1, .01, 'Auto VJ: energy'], 'auto.variety': [0, 1, .01, 'Auto VJ: variety'],
    'auto.favourites': [0, 1, .01, 'Auto VJ: lean on ★ favourites'], 'auto.returnBars': [1, 16, 1, 'Auto VJ: quiet bars before it steps back up']
  }
  Object.keys(motions).forEach(id => { params['motions.' + id + '.speed'] = [0, 8, .01, motions[id] + ' speed'] })
  effects.forEach(e => { params['effects.' + e.id + '.amount'] = [0, 2, .01, e.name + ' amount'] })
  // Per-pad parameters the Mikro strip drives (v0.2). Speed and size are scaled
  // logarithmically on the strip; Size only exists where the effect has a spatial scale.
  // Colour 0 = off (the palette); above 0 the hit tints the cloud toward that hue.
  const effectParams = {
    // 2026-11-02: max 4 → 12. mid = 1× stays at the centre of the strip / encoder travel
    // (log ¼…1 on the lower half, log 1…12 on the upper half), so normal speed still sits mid-strip.
    speed: { name: 'Speed', min: .25, max: 12, mid: 1, def: () => 1, log: true, unit: '×' },
    amount: { name: 'Intensity', min: 0, max: 2, def: () => 1 },
    size: { name: 'Size', min: .3, max: 3, def: () => 1, log: true, unit: '×' },
    colour: { name: 'Colour', min: 0, max: 1, def: () => 0, hue: true },
    sustain: { name: 'Hold level', min: 0, max: 1, def: e => e.sustain },
    // v0.3: the pad's drum loudness (× velocity), so a quieter hat can still fire a big effect.
    level: { name: 'Drum level', min: 0, max: 1.5, def: () => 1 }
  }
  // spikes: size = spike length; Flow / Swarm: the scale of the flow or the swarm; Mirror: the spread of the copies
  const sized = ['shock', 'ripple', 'glitch', 'vortex', 'wobble'].concat(effects.filter(e => e.bank >= 2).map(e => e.id))
  const effectParamList = id => ['speed', 'amount'].concat(sized.includes(id) ? ['size'] : [], ['colour', 'sustain', 'level'])
  params['metronome.intensity'] = [0, 1, .01, 'Beat intensity']
  // v0.8 live link: tempo sync (fire the effect every N beats, locked to the lab BPM and to the
  // metronome when it runs; 0 = off), and the effect's own settings for hits that no kit pad
  // drives (keys, metronome, sync). An effect on a kit pad uses that pad's settings instead.
  const tuneKeys = ['speed', 'amount', 'size', 'colour', 'sustain']
  effects.forEach(e => {
    params['effects.' + e.id + '.sync'] = [0, 16, .25, e.name + ' sync (beats per cycle)']
    params['effects.' + e.id + '.syncIntensity'] = [0, 1, .01, e.name + ' sync intensity']
    for (const k of tuneKeys) { const d = effectParams[k]; params['effects.' + e.id + '.tune.' + k] = [d.min, d.max, .01, e.name + ' ' + d.name.toLowerCase()] }
  })
  const tuneDefaults = e => Object.fromEntries(tuneKeys.map(k => [k, effectParams[k].def(e)]))
  const api = { effects, banks, bankBase, SPIKE_BASE, SPIKE_COUNT, FLOW_BASE, SWARM_BASE, MIRROR_BASE, GLITCH_BASE, DROPLET_BASE, GROOVE_BASE, DROPLET_SHAPE, palettes, shapes, motions, params, effectParams, effectParamList, sizedEffects: sized, effectIds: effects.map(e => e.id), tuneKeys, tuneDefaults }
  if (typeof module !== 'undefined') module.exports = api
  if (root) Object.assign(root.VizCore = root.VizCore || {}, api)
})(typeof window !== 'undefined' ? window : null)
