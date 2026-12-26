import { Component, lazy, Suspense, useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import type { Application } from '@splinetool/runtime'
import type { Condition, TOD } from '../types'
import { moonIllumination, moonPhase } from '../lib/moon'
import { glyphBounds, isNightTod } from '../lib/utils'
import { DAYLIGHT } from '../lib/sky'
import { CLOUDY_FROM, PARTLY_FROM } from '../constants'
import { Precipitation } from './Precipitation'
import { SkyChart } from './SkyChart'
import type { BodySlot, CloudBlob } from './SkyChart'

const Spline = lazy(() => import('@splinetool/react-spline'))

const SCENE_URL = 'https://prod.spline.design/UT9xI3COxa6CPtqv/scene.splinecode'

// Spline objects whose states are named after a TOD / Condition value
const TOD_OBJECTS = ['Sky Dome', 'SunRig', 'MoonRig', 'StarsTOD', 'Horizon Glow', 'SkyLight']
const COND_OBJECTS = ['Lightning']

// Clouds and the sky's grey tint stay in place; each material's opacity is bound
// to a scene variable (0–100), so they fade in and out instead of scaling from
// the origin. Conditions a layer doesn't list leave it at 0. A dry sky's layers
// also follow its cloud cover: a function gets how far the cover sits through
// its condition's band (0 at the band's light end, 1 at its heavy end).
type LayerAlpha = number | ((band: number) => number)
const SKY_LAYERS: { object: string; variable: string; alpha: Partial<Record<Condition, LayerAlpha>> }[] = [
  // A nearly cloudless sky keeps a few drifting clouds; the last of them thin out as it greys over
  { object: 'CloudsDrift', variable: 'cloudsDriftAlpha', alpha: { clear: b => lerp(45, 100, b), partly: 100, cloudy: b => lerp(55, 0, b) } },
  { object: 'CloudsLight', variable: 'cloudsLightAlpha', alpha: { partly: b => lerp(35, 100, b), cloudy: 100, snow: b => lerp(45, 100, b) } },
  { object: 'CloudsGrey', variable: 'cloudsGreyAlpha', alpha: { cloudy: b => lerp(35, 100, b), snow: b => lerp(30, 100, b) } },
  { object: 'CloudsDark', variable: 'cloudsDarkAlpha', alpha: { rain: b => lerp(50, 100, b), storm: 100 } },
  // A mostly cloudy sky is only tinted lightly grey, so the sun still reads through
  // it; so is a shower or flurry under a broken sky
  { object: 'Sky Overcast', variable: 'overcastAlpha', alpha: { cloudy: b => lerp(30, 90, b), rain: b => lerp(30, 90, b), storm: 85, snow: b => lerp(25, 85, b) } },
]

const lerp = (a: number, b: number, t: number) => a + (b - a) * t
const clamp01 = (v: number) => Math.min(1, Math.max(0, v))

// Below this cover, rain or snow falls from a sky with breaks in it
const WET_BROKEN = 0.35
// Up to this far through its band, a shower's sky is open enough for the sun's rays
const SUN_SHOWER = 0.4

// How far a dry sky's cover sits through its condition's band; other conditions sit at its heavy end
function coverBand(cond: Condition, cover: number) {
  if (cond === 'clear') return clamp01(cover / PARTLY_FROM)
  if (cond === 'partly') return clamp01((cover - PARTLY_FROM) / (CLOUDY_FROM - PARTLY_FROM))
  if (cond === 'cloudy') return clamp01((cover - CLOUDY_FROM) / (1 - CLOUDY_FROM))
  // Rain and snow under a broken sky lighten it; storms are always dark
  if (cond === 'rain' || cond === 'snow') return clamp01((cover - WET_BROKEN) / (1 - WET_BROKEN))
  return 1
}

const layerAlpha = (a: LayerAlpha | undefined, band: number) => (typeof a === 'function' ? a(band) : a ?? 0)

const easeInOut = (t: number) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2)
// Moves at once and settles: while scrubbing, each new hour restarts the fade, and an
// ease-in start would hold the sky still until the finger stopped
const easeOut = (t: number) => 1 - (1 - t) ** 3

// Spline's own easing curves (its runtime's Easing enum)
const SPLINE_EASE_OUT = 3
const SPLINE_EASE_IN_OUT = 4

// How long the sky takes to change: quick while scrubbing so it keeps up with the
// finger, unhurried for changes nobody is dragging
const SCRUB_MS = 320
const SETTLE_MS = 1200
const SWAP_MS = 450

type RGB = { r: number; g: number; b: number }
type CloudLight = { emissive: RGB }

// Overcast and sunny days share their clouds with snow and night, which stay
// grey, so they turn them white by raising the glow on each sprite's lighting
// layer. The drift clouds are left out: writing to them stops the sky rendering.
const WHITE_SPRITE = /^Cloud(Grey|Light) \d Vapor/
const WHITE_GLOW = 0.6
type Glow = { light: CloudLight; base: RGB }
const NO_GLOW: RGB = { r: 0, g: 0, b: 0 }
const glowCache = new WeakMap<Application, Map<RegExp, Glow[]>>()

// The lighting layer of every object whose name matches, with its authored glow
function lightLayers(app: Application, match: RegExp) {
  let byMatch = glowCache.get(app)
  if (!byMatch) glowCache.set(app, (byMatch = new Map()))
  let glows = byMatch.get(match)
  if (!glows) {
    glows = []
    for (const obj of app.getAllObjects()) {
      if (!match.test(obj.name)) continue
      const layers = (obj as unknown as { material?: { layers: { type: string }[] } }).material?.layers ?? []
      const light = layers.find(l => l.type === 'light') as unknown as CloudLight | undefined
      // An unset glow renders as none
      if (light) glows.push({ light, base: { ...(light.emissive ?? NO_GLOW) } })
    }
    byMatch.set(match, glows)
  }
  return glows
}

const whiteGlows = (app: Application) => lightLayers(app, WHITE_SPRITE)

function setCloudsWhite(app: Application, white: number) {
  const mix = (from: number) => from + (WHITE_GLOW - from) * white
  // Replaced whole: the runtime blanks the layer if a single channel is written
  for (const { light, base } of whiteGlows(app)) {
    light.emissive = { r: mix(base.r), g: mix(base.g), b: mix(base.b) }
  }
}

// Overcast nights keep the stars where they are but dull them. The runtime ignores
// colour and alpha writes on their material, so each star shrinks instead, which
// at their size reads as fainter.
const STAR = /^Star \d+$/
const STAR_DULL = 0.55
type Scale = { x: number; y: number; z: number }
const starScales = new WeakMap<Application, { scale: Scale; base: Scale }[]>()

function setStarsBright(app: Application, bright: number) {
  let stars = starScales.get(app)
  if (!stars) {
    stars = app.getAllObjects()
      .filter(obj => STAR.test(obj.name))
      .map(obj => ({ scale: obj.scale, base: { x: obj.scale.x, y: obj.scale.y, z: obj.scale.z } }))
    starScales.set(app, stars)
  }
  for (const { scale, base } of stars) {
    scale.x = base.x * bright
    scale.y = base.y * bright
    scale.z = base.z * bright
  }
}

// The overcast tint is a lit layer, so the runtime ignores its colour; its glow
// sets how light the grey reads. Overcast, rain and snow are a soft grey by day that
// deepens to a dark grey at night. Storms keep the scene's own glow.
const OVERCAST = /^Sky Overcast$/
const OVERCAST_GLOW: Partial<Record<Condition, { day: number; night: number }>> = {
  cloudy: { day: 0.6, night: 0.14 },
  rain: { day: 0.5, night: 0.12 },
  // A snowy sky is a pale grey by day
  snow: { day: 0.66, night: 0.15 },
}
// Rain clouds lift from near black to slate by day; storm clouds stay dark
const RAIN_CLOUD = /^CloudDark \d Vapor/
const RAIN_CLOUD_DAY_GLOW = 0.3

const grey = (v: number): RGB => ({ r: v, g: v, b: v + 0.015 })
const mixRGB = (a: RGB, b: RGB, t: number): RGB => ({ r: a.r + (b.r - a.r) * t, g: a.g + (b.g - a.g) * t, b: a.b + (b.b - a.b) * t })

// A glow written while the renderer is compiling shaders can break a shader for
// good: the tint vanishes and THREE.TSL logs 'Uniform "null"'. So glows are only
// written on frames when no compile is in flight, and not at all until the burst
// of compiles after load has settled. If the runtime stops reporting its compile
// state, a fixed delay after load stands in.
type Renderer = { lastFrameIncomplete?: boolean; _compilationHasWork?: boolean }
const rendererOf = (app: Application) => (app as unknown as { _renderer?: Renderer })._renderer

function compiling(app: Application) {
  const r = rendererOf(app)
  return !!(r?.lastFrameIncomplete || r?._compilationHasWork)
}

const settledScenes = new WeakSet<Application>()
const SETTLED_FRAMES = 30
const SETTLED_FALLBACK_MS = 1500

function afterShadersSettle(app: Application, run: () => void) {
  const reports = typeof rendererOf(app)?.lastFrameIncomplete === 'boolean'
  const start = performance.now()
  let calm = 0
  let id = 0
  const step = (now: number) => {
    calm = compiling(app) ? 0 : calm + 1
    if (reports ? calm >= SETTLED_FRAMES : now - start >= SETTLED_FALLBACK_MS) run()
    else id = requestAnimationFrame(step)
  }
  id = requestAnimationFrame(step)
  return () => cancelAnimationFrame(id)
}

type GlowFade = { light: CloudLight; from: RGB; to: RGB }

// Fades each layer from the glow it has now, so a change mid-fade never jumps
function glowFades(glows: Glow[], to: (base: RGB) => RGB): GlowFade[] {
  return glows
    .map(({ light, base }) => ({ light, from: { ...(light.emissive ?? base) }, to: to(base) }))
    .filter(f => f.from.r !== f.to.r || f.from.g !== f.to.g || f.from.b !== f.to.b)
}

function stepGlows(fades: GlowFade[], k: number) {
  // Replaced whole: the runtime blanks the layer if a single channel is written
  for (const f of fades) f.light.emissive = mixRGB(f.from, f.to, k)
}

type SceneLayer = { type: string; color: RGB; alpha: number; emissive: RGB }
const sceneLayers = (app: Application, name: string) =>
  (app.findObjectByName(name) as unknown as { material: { layers: SceneLayer[] } } | undefined)?.material.layers ?? []

// The corona's looping state swings its scale, which reads as a pulsing ring
// once the rays no longer cover it, so it only shows alongside the rays
const CORONA_ALPHA = 0.99

function setCorona(app: Application, shown: number) {
  const corona = app.findObjectByName('Sun Corona')
  const layer = sceneLayers(app, 'Sun Corona').find(l => l.type === 'color')
  if (layer) layer.alpha = CORONA_ALPHA * shown
  if (corona) corona.visible = shown > 0
}

// Each ray is a stack of copies fanned out around 'Sun Starburst' (degrees)
const RAY_FAN: Record<string, number> = {
  'Sun Starburst Wide L': 1.4,
  'Sun Starburst Wide R': -1.4,
  'Sun Starburst Wide L2': 2.8,
  'Sun Starburst Wide R2': -2.8,
}

const SUN_RIMS = [
  { r: 1, g: 0.71, b: 0.42 },
  { r: 1, g: 0.83, b: 0.55 },
  { r: 1, g: 0.9, b: 0.69 },
]

function styleSun(app: Application) {
  for (const [name, deg] of Object.entries(RAY_FAN)) {
    const ray = app.findObjectByName(name)
    if (ray) ray.rotation.z = (deg * Math.PI) / 180
  }
  const core = sceneLayers(app, 'Sun Core')
  core.filter(l => l.type === 'fresnel').forEach((l, i) => { l.color = SUN_RIMS[i] })
  for (const l of core) {
    if (l.type === 'color') l.color = { r: 1, g: 0.94, b: 0.76 }
    if (l.type === 'light') l.emissive = { r: 0.78, g: 0.63, b: 0.38 }
  }
  for (const l of sceneLayers(app, 'Sun Corona')) {
    if (l.type === 'color') l.color = { r: 1, g: 0.87, b: 0.66 }
  }
}

// Fades from wherever each layer currently is, so scrubbing mid-fade never jumps
function fadeSky(app: Application, cond: Condition, cover: number, tod: TOD, duration: number, alphas: Map<string, number>, frame: { id: number }, quick = false) {
  const ease = quick ? easeOut : easeInOut
  cancelAnimationFrame(frame.id)
  const band = coverBand(cond, cover)
  const layers = SKY_LAYERS.map(l => ({
    ...l,
    obj: app.findObjectByName(l.object),
    from: alphas.get(l.variable) ?? 0,
    to: layerAlpha(l.alpha[cond], band),
  }))
  const whiteFrom = alphas.get('cloudsWhite') ?? 0
  const sunny = (cond === 'clear' || cond === 'partly') && !isNightTod(tod)
  const whiteTo = cond === 'cloudy' || sunny ? 1 : 0
  const coronaFrom = alphas.get('sunCorona') ?? 1
  const starsFrom = alphas.get('starsBright') ?? 1
  // Stars dull as a cloudy night greys over
  const starsTo = cond === 'cloudy' ? lerp(0.85, STAR_DULL, band) : 1
  // The corona fades as a partly cloudy sky fills in
  const coronaTo = cond === 'clear' ? 1 : cond === 'partly' ? lerp(0.8, 0, band) : 0
  const daylight = DAYLIGHT[tod]
  const overcast = OVERCAST_GLOW[cond]
  const glows = !settledScenes.has(app) ? [] : [
    ...glowFades(lightLayers(app, OVERCAST), base =>
      overcast ? mixRGB(grey(overcast.night), grey(overcast.day), daylight) : base),
    ...glowFades(lightLayers(app, RAIN_CLOUD), base =>
      cond === 'rain' ? mixRGB(base, grey(RAIN_CLOUD_DAY_GLOW), daylight) : base),
  ]
  const start = performance.now()
  const step = (now: number) => {
    const t = duration > 0 ? Math.min(1, (now - start) / duration) : 1
    const k = ease(t)
    for (const l of layers) {
      const a = l.from + (l.to - l.from) * k
      alphas.set(l.variable, a)
      app.setVariable(l.variable, a)
      // Fully faded layers are hidden so they cost nothing to draw. Until the
      // scene settles they're all drawn, so every shader is built before any
      // glow is written: one built after a glow write breaks
      if (a > 0 || !settledScenes.has(app)) l.obj?.show()
      else l.obj?.hide()
    }
    // Held back while shaders compile, then caught up to where the fade is
    if (!glowsDone && !compiling(app)) {
      stepGlows(glows, k)
      if (whiteFrom !== whiteTo) {
        const white = whiteFrom + (whiteTo - whiteFrom) * k
        alphas.set('cloudsWhite', white)
        setCloudsWhite(app, white)
      }
      glowsDone = t >= 1
    }
    const shown = coronaFrom + (coronaTo - coronaFrom) * k
    alphas.set('sunCorona', shown)
    setCorona(app, shown)
    if (starsFrom !== starsTo) {
      const bright = starsFrom + (starsTo - starsFrom) * k
      alphas.set('starsBright', bright)
      setStarsBright(app, bright)
    }
    if (t < 1 || !glowsDone) frame.id = requestAnimationFrame(step)
  }
  // Whitening the clouds is a glow write too, so it follows the same rules
  let glowsDone = !settledScenes.has(app) || (glows.length === 0 && whiteFrom === whiteTo)
  step(start)
}

// Which body is in the sky: the moon by night, nothing before sunrise, the sun by day
const bodyUp = (t: TOD) => (isNightTod(t) ? 'moon' : t === 'dawn' ? 'none' : 'sun')

function applyState(app: Application, cond: Condition, cover: number, tod: TOD, ms: number, quick = false) {
  // Every transition below shares one length and curve
  const duration = { duration: ms, easing: quick ? SPLINE_EASE_OUT : SPLINE_EASE_IN_OUT } as { duration: number }
  for (const name of TOD_OBJECTS) app.findObjectByName(name)?.transition({ to: tod, ...duration })
  for (const name of COND_OBJECTS) app.findObjectByName(name)?.transition({ to: cond, ...duration })
  // The dawn and dusk skies still place the sun, so it's put away until it's really up
  const sunUp = tod !== 'dawn' && !isNightTod(tod)
  // A sun shower keeps some of the sun's rays, as a partly cloudy sky does
  const sunShower = cond === 'rain' && coverBand(cond, cover) <= SUN_SHOWER
  app.findObjectByName('Sun Flare')?.transition({ to: !sunUp ? 'storm' : sunShower ? 'partly' : cond, ...duration })
  // Cloud cover hides the sun's rays (Sun Flare) but never shrinks the sun or moon: in
  // rain, storms and snow they stay up and show faintly through the clouds in front
  app.findObjectByName('Sun')?.transition({ to: sunUp ? 'clear' : 'storm', ...duration })
  app.findObjectByName('Moon')?.transition({ to: VEILED.includes(cond) ? 'cloudy' : cond, ...duration })
  // Overcast leaves the stars in place (dulled in fadeSky); heavier weather still clears them away
  app.findObjectByName('Stars')?.transition({ to: cond === 'cloudy' ? 'clear' : cond, ...duration })
  // The runtime can't see particle emitters, so snow sits in a group it can
  const snow = app.findObjectByName('SnowFx')
  if (snow) snow.visible = cond === 'snow'
}

// The lit moon is a Boolean: 'Moon Core' minus 'Moon Shadow' (a disc over the dark
// side) and 'Moon Cutter' (an ellipse that hollows out a crescent). 'Moon Dark', a
// dim full sphere just behind it, shows through as the shadowed part. Both cutters
// carry states named phase-<shadow side l|r>-<percent lit>. Booleans only
// recompute on state changes, not when a position is set from code.
const PHASE_STEPS = [6, 15, 25, 35, 50, 65, 75, 85, 95, 100]
const MOON_TILT_DEG = 30

function applyMoonPhase(app: Application, lat: number) {
  const phase = moonPhase()
  const lit = moonIllumination(phase) * 100
  const step = PHASE_STEPS.reduce((a, b) => (Math.abs(b - lit) < Math.abs(a - lit) ? b : a))
  // Waxing moons are lit on the right in the northern hemisphere, so the shadow
  // sits on the left; it flips when waning and south of the equator
  const side = (phase < 0.5) === (lat >= 0) ? 'l' : 'r'
  const state = `phase-${side}-${step}`
  for (const name of ['Moon Shadow', 'Moon Cutter']) app.findObjectByName(name)?.transition({ to: state, duration: 0 })
  // Tilt the disc so the dark side sits low: bottom-right when waning, bottom-left when waxing
  const body = app.findObjectByName('MoonBody')
  if (body) body.rotation.z = ((side === 'r' ? -1 : 1) * MOON_TILT_DEG * Math.PI) / 180
}

// The two ray layers turn at different speeds so they slowly drift across each
// other. This runs from code because the looping Spline states never advanced
// the rotation, and any such loop on these objects would overwrite it each frame.
const SPINNING_RAYS = [
  { name: 'Sun Rays', secondsPerTurn: 150 },
  { name: 'Sun Starburst B', secondsPerTurn: 230 },
]

function spinRays(app: Application) {
  const rays = SPINNING_RAYS.map(r => {
    const obj = app.findObjectByName(r.name)
    return { obj, from: obj?.rotation.z ?? 0, speed: (2 * Math.PI) / (r.secondsPerTurn * 1000) }
  })
  const start = performance.now()
  let id = 0
  const step = (now: number) => {
    for (const r of rays) if (r.obj) r.obj.rotation.z = r.from - r.speed * (now - start)
    id = requestAnimationFrame(step)
  }
  id = requestAnimationFrame(step)
  return () => cancelAnimationFrame(id)
}

// The camera's vertical FOV is fixed while the mobile hero is laid out in CSS,
// so no single scene position lands the sun or moon in the same slot on every
// phone. Instead, size and place each body (inside its rig) from the live
// layout: centred between the location picker and the top of the temperature.
const CAMERA_FOV = 45
const BODIES = [
  // rigY/rigZ: the rig's resting height and depth (sun at midday, moon at night);
  // diameter: the unscaled disc in world units; fill: share of the gap it spans
  { name: 'SunBody', rig: 'SunRig', rigY: 470, rigZ: -300, diameter: 96, baseScale: 1.9, fill: 0.4 },
  // The moon is sized by a fixed 104 reference disc, so resizing its glow leaves it unchanged
  { name: 'MoonBody', rig: 'MoonRig', rigY: 470, rigZ: -300, diameter: 104, baseScale: 2.4, fill: 0.7 },
]

// Each body's fitted height inside its rig, before holdBodies' correction
const bodyY = new WeakMap<Application, Record<string, number>>()

// Each body's visible disc ('Sun Core', 'Moon Core') in world units, before scaling
const CORE: Record<string, number> = { SunBody: 96, MoonBody: 64 }

// Weather that puts the sun or moon behind the clouds rather than in front of them
const VEILED: Condition[] = ['rain', 'storm', 'snow']

// Where each cloud sprite lands on screen, so the chart's linework can pass behind the
// clouds even though it's drawn over the canvas. Each group's opacity follows its scene
// variable; strength is how much of the linework that group's clouds hide at full opacity.
const CLOUD_VEILS = [
  { group: 'CloudsDrift', variable: 'cloudsDriftAlpha', strength: 0.6 },
  { group: 'CloudsLight', variable: 'cloudsLightAlpha', strength: 0.7 },
  { group: 'CloudsGrey', variable: 'cloudsGreyAlpha', strength: 0.8 },
  { group: 'CloudsDark', variable: 'cloudsDarkAlpha', strength: 0.9 },
]

// Just enough of the runtime's three.js objects to project the sprites
type M4 = { elements: ArrayLike<number> }
type Obj3D = {
  name: string; type: string; visible: boolean; matrixWorld: M4
  geometry?: { parameters?: { width?: number } }
  traverse: (cb: (o: Obj3D) => void) => void
  getObjectByName: (name: string) => Obj3D | undefined
}
type Cam3D = { projectionMatrix: M4; matrixWorldInverse: M4 }
const internals = (app: Application) => app as unknown as { _scene?: Obj3D; _camera?: Partial<Cam3D> }

const spriteCache = new WeakMap<Application, { variable: string; strength: number; sprites: Obj3D[] }[]>()
function cloudSprites(app: Application) {
  let groups = spriteCache.get(app)
  if (!groups) {
    const scene = internals(app)._scene
    groups = CLOUD_VEILS.map(v => {
      const sprites: Obj3D[] = []
      scene?.getObjectByName(v.group)?.traverse(o => {
        if (o.type === 'Mesh' && o.name.includes('Vapor') && o.geometry?.parameters?.width) sprites.push(o)
      })
      return { ...v, sprites }
    })
    spriteCache.set(app, groups)
  }
  return groups
}

const apply4 = (m: ArrayLike<number>, x: number, y: number, z: number) => [
  m[0] * x + m[4] * y + m[8] * z + m[12],
  m[1] * x + m[5] * y + m[9] * z + m[13],
  m[2] * x + m[6] * y + m[10] * z + m[14],
  m[3] * x + m[7] * y + m[11] * z + m[15],
]

function cloudBlobs(app: Application): CloudBlob[] {
  const cam = internals(app)._camera
  if (!cam?.projectionMatrix || !cam.matrixWorldInverse) return []
  const P = cam.projectionMatrix.elements
  const V = cam.matrixWorldInverse.elements
  const W = window.innerWidth, H = window.innerHeight
  const blobs: CloudBlob[] = []
  for (const g of cloudSprites(app)) {
    const alpha = Number(app.getVariable(g.variable) ?? 0) / 100
    if (alpha <= 0.01) continue
    for (const o of g.sprites) {
      if (!o.visible) continue
      const m = o.matrixWorld.elements
      const [vx, vy, vz] = apply4(V, m[12], m[13], m[14])
      const depth = -vz
      if (depth <= 0) continue
      const [cx, cy, , cw] = apply4(P, vx, vy, vz)
      const scale = Math.hypot(m[0], m[1], m[2])
      const r = ((o.geometry!.parameters!.width! * scale) / 2) * P[5] / depth * (H / 2)
      // Screen y runs down, so the sprite's counter-clockwise turn reads clockwise
      const rot = (-Math.atan2(m[1], m[0]) * 180) / Math.PI
      blobs.push({ x: ((cx / cw + 1) / 2) * W, y: ((1 - cy / cw) / 2) * H, r, rot, a: alpha * g.strength })
    }
  }
  return blobs
}

type Slots = Record<string, BodySlot>

// Returns where each body's disc lands on screen (mobile only), for the chart overlay
function placeBodies(app: Application): Slots | null {
  const cam = app.findObjectByName('App Camera')
  if (!cam) return null
  const loc = document.querySelector<HTMLElement>('.mob-snap-hero .mob-loc-inline')
  const temp = document.querySelector<HTMLElement>('.mob-overview .ov-temp')
  const mobile = !!loc?.offsetHeight && !!temp?.offsetHeight
  // Measure as if the snap scroller were at the top: the canvas is fixed, the hero scrolls
  const scrollY = document.querySelector('.main--snap')?.scrollTop ?? 0
  const top = mobile ? loc.getBoundingClientRect().bottom + scrollY : 0
  const bottom = mobile ? glyphBounds(temp, temp.firstChild?.textContent ?? '').top + scrollY : 0
  const h = window.innerHeight
  const ys: Record<string, number> = {}
  const slots: Slots = {}
  for (const b of BODIES) {
    const body = app.findObjectByName(b.name)
    if (!body) continue
    let y = 0
    let scale = b.baseScale
    // Desktop keeps the scene's authored placement
    if (mobile) {
      const worldPerPx = (2 * Math.tan((CAMERA_FOV * Math.PI) / 360) * (cam.position.z - b.rigZ)) / h
      y = cam.position.y + (h / 2 - (top + bottom) / 2) * worldPerPx - b.rigY
      scale = Math.max(b.baseScale, ((bottom - top) * b.fill * worldPerPx) / b.diameter)
      slots[b.name] = { x: window.innerWidth / 2, y: (top + bottom) / 2, r: (CORE[b.name] * scale) / worldPerPx / 2 }
    }
    ys[b.name] = y
    body.position.y = y
    body.scale.x = body.scale.y = body.scale.z = scale
  }
  bodyY.set(app, ys)
  return mobile ? slots : null
}

// While up, the rigs' states still drift a little across the sky (x within ±40,
// y 440–470 between morning and afternoon). Cancelling that keeps the sun and
// moon fixed in the centre the whole time they're out. The correction is capped
// at that band, so bigger moves (rising and setting) still play out.
const HOLD_X = 40
const HOLD_DROP = 30

function holdBodies(app: Application) {
  const bodies = BODIES.map(b => ({ b, body: app.findObjectByName(b.name), rig: app.findObjectByName(b.rig) }))
  let id = 0
  const step = () => {
    const ys = bodyY.get(app) ?? {}
    for (const { b, body, rig } of bodies) {
      if (!body || !rig) continue
      const scale = rig.scale.x
      // A rig scaled to nothing is hidden, and dividing by it would blow up
      if (Math.abs(scale) < 0.01) continue
      const dx = -Math.min(HOLD_X, Math.max(-HOLD_X, rig.position.x))
      const dy = Math.min(HOLD_DROP, Math.max(0, b.rigY - rig.position.y))
      body.position.x = dx / scale
      body.position.y = (ys[b.name] ?? 0) + dy / scale
    }
    id = requestAnimationFrame(step)
  }
  id = requestAnimationFrame(step)
  return () => cancelAnimationFrame(id)
}

// A failed scene load must not take the app down; the CSS sky stays visible
class SceneBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  render() { return this.state.failed ? null : this.props.children }
}

const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

// The scene's glow and overcast layers only render correctly on WebGPU;
// the WebGL fallback draws them as opaque grey, so keep the CSS sky there
async function hasWebGPU() {
  const gpu = (navigator as Navigator & { gpu?: { requestAdapter(): Promise<unknown> } }).gpu
  if (!gpu) return false
  try { return !!(await gpu.requestAdapter()) } catch { return false }
}

// 3D sky layered over the CSS <Sky>, which stays as the fallback while loading
// Thunderstorms always pour
const STORM_RAIN = 0.85

// scrubbing: the time scrubber is previewing an hour or a day, so changes keep up with the finger
// onSettled: called once, when the sky is fully drawn or when this device can't show it
export function WeatherScene({ tod, cond, cover, precip, lat, scrubbing = false, onSettled }: { tod: TOD; cond: Condition; cover: number; precip: number; lat: number; scrubbing?: boolean; onSettled?: () => void }) {
  const app = useRef<Application | null>(null)
  const [ready, setReady] = useState(false)
  const [supported, setSupported] = useState(false)
  const [slots, setSlots] = useState<Slots | null>(null)

  const settled = useRef(onSettled)
  settled.current = onSettled
  const reportSettled = () => { settled.current?.(); settled.current = undefined }

  useEffect(() => {
    let live = true
    hasWebGPU().then(ok => {
      if (!live) return
      setSupported(ok)
      // The CSS sky stands in, and it's already drawn
      if (!ok) reportSettled()
    })
    return () => { live = false }
  }, [])

  // Lets the layout hide the hero icon the scene now stands in for
  useEffect(() => {
    document.documentElement.classList.toggle('scene-ready', ready)
    return () => document.documentElement.classList.remove('scene-ready')
  }, [ready])

  const skyAlphas = useRef(new Map<string, number>())
  const skyFrame = useRef({ id: 0 })

  // Swapping the sun for the moon (or back) is quicker than other changes, so
  // scrubbing across dusk or dawn keeps up with the finger. While scrubbing, every
  // change is quick and starts moving at once
  const lastBody = useRef(bodyUp(tod))
  // Letting go springs back to Now, which is part of the scrub, so it's quick too
  const scrubRef = useRef({ now: scrubbing, was: false })
  scrubRef.current.now = scrubbing
  useEffect(() => {
    if (!app.current) return
    const swap = bodyUp(tod) !== lastBody.current
    lastBody.current = bodyUp(tod)
    const quick = scrubRef.current.now || scrubRef.current.was
    const duration = reducedMotion() ? 0 : quick ? SCRUB_MS : swap ? SWAP_MS : SETTLE_MS
    applyState(app.current, cond, cover, tod, duration, quick)
    fadeSky(app.current, cond, cover, tod, duration, skyAlphas.current, skyFrame.current, quick)
  }, [cond, cover, tod, ready])
  useEffect(() => { scrubRef.current.was = scrubbing }, [scrubbing])

  useEffect(() => () => cancelAnimationFrame(skyFrame.current.id), [])

  useEffect(() => {
    if (app.current) applyMoonPhase(app.current, lat)
  }, [lat, ready])

  useEffect(() => {
    if (!app.current || reducedMotion()) return
    return spinRays(app.current)
  }, [ready])

  // The sun's colours and the grey tints wait for the shaders to settle, then
  // ease into the current sky. Tied to each loaded
  // scene, since a remount loads a new one
  const latest = useRef({ cond, cover, tod })
  latest.current = { cond, cover, tod }
  const cancelLoadSteps = useRef(() => {})
  useEffect(() => () => cancelLoadSteps.current(), [])
  const afterLoad = (a: Application) => {
    cancelLoadSteps.current()
    cancelLoadSteps.current = afterShadersSettle(a, () => {
      if (app.current !== a) return
      styleSun(a)
      settledScenes.add(a)
      fadeSky(a, latest.current.cond, latest.current.cover, latest.current.tod, reducedMotion() ? 0 : 400, skyAlphas.current, skyFrame.current)
      setTimeout(reportSettled, reducedMotion() ? 0 : 400)
    })
  }

  useEffect(() => {
    if (app.current) return holdBodies(app.current)
  }, [ready])

  // Re-fit the sun and moon whenever the hero's layout can shift
  useEffect(() => {
    if (!ready) return
    const fit = () => { if (app.current) setSlots(placeBodies(app.current)) }
    const ro = new ResizeObserver(fit)
    // The hero mounts once the forecast loads and unmounts on other tabs
    let hero: Element | null = null
    const watch = () => {
      const el = document.querySelector('.mob-snap-hero')
      if (el === hero) return
      if (hero) ro.unobserve(hero)
      hero = el
      if (hero) ro.observe(hero)
      else fit()
    }
    const mo = new MutationObserver(watch)
    mo.observe(document.body, { childList: true, subtree: true })
    watch()
    fit()
    document.fonts.ready.then(fit)
    window.addEventListener('resize', fit)
    return () => { mo.disconnect(); ro.disconnect(); window.removeEventListener('resize', fit) }
  }, [ready])

  // Lightning flickers: bolt hidden, with brief flashes at random intervals
  useEffect(() => {
    const bolt = app.current?.findObjectByName('Bolt')
    if (!bolt || cond !== 'storm' || reducedMotion()) return
    bolt.visible = false
    let timer: number
    const flash = () => {
      bolt.visible = true
      setTimeout(() => { bolt.visible = false }, 90 + Math.random() * 80)
      timer = window.setTimeout(flash, 2500 + Math.random() * 4500)
    }
    timer = window.setTimeout(flash, 1200)
    return () => { clearTimeout(timer); bolt.visible = true }
  }, [cond, ready])

  if (!supported) return null

  // The chart centres on the moon by night and the sun by day
  const night = isNightTod(tod)
  const chartBody = slots?.[night ? 'MoonBody' : 'SunBody']
  // Before sunrise there's no disc in the sky to mask
  const bodyOut = tod !== 'dawn'

  return (
    <div className={`weather-scene${ready ? ' ready' : ''}`} aria-hidden="true">
      <SceneBoundary>
        <Suspense fallback={null}>
          <Spline
            scene={SCENE_URL}
            onLoad={(a) => {
              app.current = a
              applyState(a, cond, cover, tod, 0)
              fadeSky(a, cond, cover, tod, 0, skyAlphas.current, skyFrame.current)
              setSlots(placeBodies(a))
              setReady(true)
              afterLoad(a)
            }}
          />
        </Suspense>
      </SceneBoundary>
      {ready && chartBody && (
        <SkyChart
          body={chartBody} masked={bodyOut} day={!night} still={reducedMotion()}
          clouds={() => (app.current ? cloudBlobs(app.current) : [])}
        />
      )}
      <Precipitation
        kind={!ready ? null : cond === 'rain' || cond === 'storm' ? 'rain' : cond === 'snow' ? 'snow' : null}
        level={cond === 'storm' ? Math.max(precip, STORM_RAIN) : precip}
        still={reducedMotion()}
      />
    </div>
  )
}
