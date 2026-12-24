import { useEffect, useRef } from 'react'

export type PrecipKind = 'rain' | 'snow'

// Where the rain or snow cloud sits. The camera's vertical FOV is fixed, so its height
// and width both scale with the window height, and it stays centred on any screen
const CLOUD = { y: 0.3, radiusY: 0.15, radiusX: 0.42 }

// How long the layer keeps drawing after the rain or snow stops, while the last of it fades
const FADE_MS = 600
// Pixels of cloud width per particle at full strength: heavy rain is dense,
// heavy snow less so, since each flake is larger and lingers longer
const SPACING: Record<PrecipKind, number> = { rain: 3, snow: 5 }
// The share of a full sky that still falls at the lightest strength
const LIGHTEST = 0.12
// Seconds to ease from one strength to the next, so a change never pops
const EASE_S = 0.25
// Seconds for one particle to fade in or out when the sky changes under it. Changes
// show within this, rather than waiting for the old particles to reach the ground
const SWAP_S = 0.22
// Rain is drawn in a few batches of the same brightness, one stroke each, rather than a stroke per drop
const RAIN_SHADES = 8

type Particle = {
  kind: PrecipKind; live: boolean; vis: number
  x: number; birth: number; y: number; speed: number
  length: number; size: number; alpha: number
  sway: number; phase: number; freq: number
}

const blank = (): Particle => ({
  kind: 'rain', live: false, vis: 0, x: 0, birth: 0, y: 0, speed: 0, length: 0, size: 0, alpha: 0, sway: 0, phase: 0, freq: 0,
})

// A particle takes the kind and strength of the moment it appears. Most leave the
// cloud; one that joins mid-fall (settled), because the sky got heavier or changed
// kind, starts anywhere along the fall so the change shows at once
function spawn(p: Particle, w: number, h: number, kind: PrecipKind, level: number, settled: boolean) {
  const span = Math.min(w / 2, CLOUD.radiusX * h)
  const dx = (Math.random() * 2 - 1) * span
  // Starts inside the cloud, near its curved underside, so it emerges from it
  const edge = Math.sqrt(Math.max(0, 1 - (dx / (CLOUD.radiusX * h)) ** 2))
  p.kind = kind
  p.live = true
  p.x = w / 2 + dx
  p.birth = (CLOUD.y + CLOUD.radiusY * edge * (0.3 + Math.random() * 0.7)) * h
  p.y = settled ? p.birth + Math.random() * (h - p.birth) * 0.85 : p.birth
  if (kind === 'rain') {
    // Drizzle is short, faint and a touch slower; a downpour long, bright streaks
    p.speed = (0.75 + Math.random() * 0.45) * h * (0.85 + 0.3 * level)
    p.length = (8 + Math.random() * 10) * (1 + level)
    p.size = 0.9 + 0.5 * level
    p.alpha = (0.25 + Math.random() * 0.45) * (0.7 + 0.3 * level)
  } else {
    // Flakes drift down over several seconds, swaying side to side
    p.speed = (0.06 + Math.random() * 0.06) * h * (0.8 + 0.5 * level)
    p.size = (1 + Math.random() * 1.6) * (0.8 + 0.4 * level)
    p.alpha = 0.5 + Math.random() * 0.45
    p.sway = 6 + Math.random() * 12
    p.phase = Math.random() * Math.PI * 2
    p.freq = 0.6 + Math.random() * 0.8
  }
}

// How visible a particle is: fading in as it leaves the cloud, out before it reaches
// the ground, and in or out as the sky changes under it
function opacity(p: Particle, h: number) {
  const out = (p.y - p.birth) / (h - p.birth)
  return p.alpha * p.vis * Math.max(0, Math.min(1, out / 0.05, (1 - out) / 0.35))
}

// A flake drawn once, soft halo under a brighter core, then stamped for every flake:
// far cheaper than two arcs each
const FLAKE_PX = 64
function flakeSprite() {
  const c = document.createElement('canvas')
  c.width = c.height = FLAKE_PX
  const g = c.getContext('2d')!
  const r = FLAKE_PX / 2
  g.fillStyle = '#f4f8ff'
  g.globalAlpha = 0.3
  g.beginPath(); g.arc(r, r, r, 0, Math.PI * 2); g.fill()
  g.globalAlpha = 1
  g.beginPath(); g.arc(r, r, r / 2, 0, Math.PI * 2); g.fill()
  return c
}

// Rain or snow falling from the scene's clouds, drawn over the sky and behind the
// app. `level` (0–1) sets how hard it falls: how many, and for rain, how long and
// bright the streaks are. Changes ease in rather than restarting the fall.
export function Precipitation({ kind, level, still }: { kind: PrecipKind | null; level: number; still: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  // What the running loop reads; the last kind stays so a fading sky keeps falling as it was
  const want = useRef({ kind: (kind ?? 'rain') as PrecipKind, level, active: kind !== null })
  want.current = { kind: kind ?? want.current.kind, level, active: kind !== null }
  const wake = useRef(() => {})

  useEffect(() => {
    const el = canvas.current
    const ctx = el?.getContext('2d')
    if (!el || !ctx) return

    let w = 0
    let h = 0
    let pool: Particle[] = []
    const flake = flakeSprite()
    const shades: Particle[][] = Array.from({ length: RAIN_SHADES }, () => [])
    let shown = want.current.level
    let span = 0
    // How many of the pool fall now, for a kind at a strength
    const count = (k: PrecipKind, lv: number) =>
      Math.round((span / SPACING[k]) * (LIGHTEST + (1 - LIGHTEST) * lv))
    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio, 2)
      w = window.innerWidth
      h = window.innerHeight
      el.width = w * dpr
      el.height = h * dpr
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.strokeStyle = '#e4ecf8'
      ctx.lineCap = 'round'
      span = Math.min(w, CLOUD.radiusX * h * 2)
      // Sized for the densest sky; a lighter one leaves the rest idle
      const { kind: k, level: lv, active } = want.current
      const n = count(k, lv)
      pool = Array.from({ length: Math.round(span / Math.min(...Object.values(SPACING))) }, (_, i) => {
        const p = blank()
        if (active && i < n) { spawn(p, w, h, k, lv, true); p.vis = 1 }
        return p
      })
    }
    const paint = () => {
      ctx.clearRect(0, 0, w, h)
      for (const s of shades) s.length = 0
      for (const p of pool) {
        if (!p.live) continue
        const a = opacity(p, h)
        if (a <= 0.01) continue
        if (p.kind === 'rain') {
          shades[Math.min(RAIN_SHADES - 1, Math.floor(a * RAIN_SHADES))].push(p)
          continue
        }
        const size = p.size * 4
        ctx.globalAlpha = a
        ctx.drawImage(flake, p.x + Math.sin(p.phase) * p.sway - size / 2, p.y - size / 2, size, size)
      }
      for (let i = 0; i < RAIN_SHADES; i++) {
        const batch = shades[i]
        if (!batch.length) continue
        ctx.globalAlpha = (i + 0.5) / RAIN_SHADES
        ctx.lineWidth = batch[0].size
        ctx.beginPath()
        for (const p of batch) {
          ctx.moveTo(p.x, p.y)
          ctx.lineTo(p.x - p.length * 0.08, p.y + p.length)
        }
        ctx.stroke()
      }
    }

    let id = 0
    let running = false
    let last = 0
    let quietSince = 0
    const step = (now: number) => {
      // A long gap means the tab was away, so don't jump the particles
      const dt = Math.min(0.1, (now - last) / 1000)
      last = now
      const { kind: k, level: lv, active } = want.current
      shown += (lv - shown) * (1 - Math.exp(-dt / EASE_S))
      const n = active ? count(k, shown) : 0
      const fade = dt / SWAP_S
      for (let i = 0; i < pool.length; i++) {
        const p = pool[i]
        // The first n of the pool fall; the rest sit idle until the sky gets heavier
        const slot = i < n
        if (!p.live) {
          // Joins mid-fall, fading in, so a heavier sky fills in at once
          if (slot) { spawn(p, w, h, k, shown, true); p.vis = 0 }
          continue
        }
        p.y += p.speed * dt
        if (p.kind === 'snow') p.phase += p.freq * dt
        const keep = slot && p.kind === k
        p.vis = keep ? Math.min(1, p.vis + fade) : Math.max(0, p.vis - fade)
        if (p.y >= h) {
          // Landed: the next one leaves the cloud as the sky is now
          if (slot) { spawn(p, w, h, k, shown, false); p.vis = 1 }
          else p.live = false
        } else if (!keep && p.vis <= 0) {
          // Faded out because the sky lightened or changed kind: replaced at once, or retired
          if (slot) { spawn(p, w, h, k, shown, true); p.vis = 0 }
          else p.live = false
        }
      }
      paint()
      // Once the layer has faded out there's nothing left to draw
      if (active) quietSince = now
      else if (now - quietSince > FADE_MS) { running = false; return }
      id = requestAnimationFrame(step)
    }
    const start = () => {
      if (running || still) return
      running = true
      last = quietSince = performance.now()
      id = requestAnimationFrame(step)
    }
    // Reduced motion redraws a settled sky for each change instead of animating
    wake.current = () => {
      if (!still) {
        if (!want.current.active || running) return
        // Rain or snow starting from a dry sky fills it at once, as the layer fades in
        shown = want.current.level
        resize()
        start()
        return
      }
      shown = want.current.level
      resize()
      paint()
    }

    const refit = () => { resize(); if (still) paint() }
    refit()
    wake.current()
    window.addEventListener('resize', refit)
    return () => {
      window.removeEventListener('resize', refit)
      cancelAnimationFrame(id)
      wake.current = () => {}
    }
  }, [still])

  useEffect(() => { wake.current() }, [kind, level])

  return <canvas ref={canvas} className={`weather-rain${kind ? ' on' : ''}`} />
}
