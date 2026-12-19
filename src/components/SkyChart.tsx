import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { onScrubMotion } from '../lib/scrubMotion'

// Where the sun or moon's disc sits on screen, in viewport px
export type BodySlot = { x: number; y: number; r: number }

// A cloud sprite on screen: centre and half-size in viewport px, its turn in degrees
// (clockwise), and how much linework it hides (0–1)
export type CloudBlob = { x: number; y: number; r: number; rot: number; a: number }

// The scene's vapor texture baked to black, its brightness as alpha
const VEIL_HREF = '/textures/vapor-veil.png'

type Pt = { x: number; y: number }

// Cuts the linework away wherever clouds sit, so the chart reads as behind them. The
// clouds drift, so their soft shapes are redrawn into the chart's mask a few times a second.
function useCloudMask(clouds?: () => CloudBlob[]) {
  const group = useRef<SVGGElement>(null)
  const read = useRef(clouds)
  read.current = clouds
  useEffect(() => {
    let raf = 0, last = 0, shown = 0
    const tick = (now: number) => {
      raf = requestAnimationFrame(tick)
      if (now - last < 66) return
      last = now
      const g = group.current
      const blobs = read.current?.() ?? []
      if (!g || (blobs.length === 0 && shown === 0)) return
      const pool = g.children
      for (let i = 0; i < blobs.length; i++) {
        const b = blobs[i]
        let el = pool[i] as SVGImageElement | undefined
        if (!el) {
          el = document.createElementNS('http://www.w3.org/2000/svg', 'image')
          el.setAttribute('href', VEIL_HREF)
          el.setAttribute('preserveAspectRatio', 'none')
          g.appendChild(el)
        }
        const r = Math.max(0, b.r)
        el.setAttribute('x', (-r).toFixed(1))
        el.setAttribute('y', (-r).toFixed(1))
        el.setAttribute('width', (2 * r).toFixed(1))
        el.setAttribute('height', (2 * r).toFixed(1))
        el.setAttribute('transform', `translate(${b.x.toFixed(1)} ${b.y.toFixed(1)}) rotate(${b.rot.toFixed(1)})`)
        el.setAttribute('opacity', b.a.toFixed(3))
      }
      while (g.children.length > blobs.length) g.lastChild?.remove()
      shown = blobs.length
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [])
  return group
}

// Where the line through a and b meets the circle; the upper or lower crossing
function crossing(a: Pt, b: Pt, c: Pt, r: number, side: 'upper' | 'lower'): Pt | null {
  const dx = b.x - a.x, dy = b.y - a.y
  const fx = a.x - c.x, fy = a.y - c.y
  const A = dx * dx + dy * dy
  const B = 2 * (fx * dx + fy * dy)
  const C = fx * fx + fy * fy - r * r
  const disc = B * B - 4 * A * C
  if (disc < 0) return null
  const pts = [-1, 1].map(s => {
    const t = (-B + s * Math.sqrt(disc)) / (2 * A)
    return { x: a.x + t * dx, y: a.y + t * dy }
  })
  pts.sort((p, q) => p.y - q.y)
  return side === 'upper' ? pts[0] : pts[1]
}

// Nodes stay below the location picker so they never sit against its text
const TOP_CLEAR = 72

const polar = (c: Pt, r: number, deg: number): Pt => ({
  x: c.x + r * Math.cos((deg * Math.PI) / 180),
  y: c.y + r * Math.sin((deg * Math.PI) / 180),
})

// Same as WeatherScene: measured as if the snap scroller sat at the top, since the sky is fixed.
// The 'Hour by Hour' pill straddles the card's top edge, so the chart ends just above it.
function measureBottom() {
  const scrollY = document.querySelector('.main--snap')?.scrollTop ?? 0
  const card = document.querySelector<HTMLElement>('.mob-hero-scrubber')
  return card?.offsetHeight ? card.getBoundingClientRect().top + scrollY - 14 : window.innerHeight * 0.8
}

// Linework: a warm parchment cream by night, like ink on an old star chart; white against the day sky
const INK = { night: '#e6dcc4', day: '#ffffff' }

type Node = Pt & { kind: 'open' | 'double' | 'body'; ring: Ring }

// The rings turn like the plates of an astrolabe as the time scrubber moves: degrees per
// hour ahead, each at its own rate, some against the others
const RATES = { dial: 6, dots: -3.5, rete: 4.5, family: 2.5, halo: -2.5, band: -2, outer: 1.25 }
type Ring = keyof typeof RATES

// Turns the rings with the scrubber's knob, following the finger closely so they stop
// within a beat of it stopping, and lets the spinning rings run only while the finger
// travels. Writes each ring's rotation directly rather than re-rendering.
function useTurn(still: boolean, centre: Pt) {
  const groups = useRef<Partial<Record<Ring, SVGGElement | null>>>({})
  const svg = useRef<SVGSVGElement>(null)
  const state = useRef({ x: 0, target: 0, raf: 0, last: 0 })
  const c = useRef(centre)
  c.current = centre

  const paint = () => {
    const { x } = state.current
    for (const k of Object.keys(RATES) as Ring[]) {
      groups.current[k]?.setAttribute('transform', `rotate(${(x * RATES[k]).toFixed(3)} ${c.current.x} ${c.current.y})`)
    }
  }

  useLayoutEffect(paint)

  useEffect(() => {
    const st = state.current
    const step = (now: number) => {
      // Capped loosely, so slow frames still land the rings on the finger
      const dt = Math.min(0.25, (now - st.last) / 1000)
      st.last = now
      // A short ease (~70ms) smooths touch jitter without carrying past the finger
      st.x += (st.target - st.x) * (1 - Math.exp(-dt / 0.07))
      if (Math.abs(st.target - st.x) < 0.001) { st.x = st.target; st.raf = 0; paint(); return }
      paint()
      st.raf = requestAnimationFrame(step)
    }
    const off = onScrubMotion(({ hours, moving }) => {
      svg.current?.classList.toggle('scrub-moving', moving && !still)
      st.target = hours
      if (still) { st.x = hours; paint(); return }
      if (st.raf) return
      st.last = performance.now()
      st.raf = requestAnimationFrame(step)
    })
    return () => { off(); cancelAnimationFrame(st.raf); st.raf = 0 }
  }, [still])

  return { svg, ringRef: (k: Ring) => (el: SVGGElement | null) => { groups.current[k] = el } }
}

// A faint celestial chart centred on the sun or moon: a graduated dial, a ring
// of dots, a circle hanging from the dial down to the hourly card, a dotted meridian,
// horizon and construction lines from above the screen. Its rings turn only while the
// time scrubber's finger moves, and follow the knob back to Now when it's let go. It sits over the 3D canvas,
// so the body's disc is masked out to read as in front, and the clouds' shapes are
// masked out to read as in front of the chart.
export function SkyChart({ body, masked, day, still = false, clouds }: {
  body: BodySlot; masked: boolean; day: boolean; still?: boolean
  clouds?: () => CloudBlob[]
}) {
  const id = useId()
  const cloudGroup = useCloudMask(clouds)
  const { svg, ringRef } = useTurn(still, { x: body.x, y: body.y })
  const [bottom, setBottom] = useState(measureBottom)
  useLayoutEffect(() => setBottom(measureBottom()), [body])

  const W = window.innerWidth
  const H = window.innerHeight
  const c = { x: body.x, y: body.y }
  const limbIn = body.r * 1.32
  const limbOut = limbIn + 9
  const dotR = limbOut * 1.3
  const family = limbOut * 1.9
  const top = c.y - limbOut
  // Reaches the card below and runs off the top of the screen above
  const ring = Math.max(bottom - c.y, family * 1.15)

  // Full dial, every 2°; every 5th runs the full limb width
  const ticks = Array.from({ length: 180 }, (_, i) => {
    const deg = i * 2
    return { a: polar(c, limbIn, deg), b: polar(c, i % 5 === 0 ? limbOut : limbIn + 3.5, deg) }
  })
  // A circle that touches the dial at its top and hangs down to the card
  const hang = Math.max((bottom - top) / 2, limbOut * 1.6)

  // Construction lines fan out from a point well above the screen down to the card
  const apex = { x: c.x + W * 0.06, y: -H * 0.45 }
  const rays = [-2, -1, 0, 1, 2].map(k => ({ x: c.x + k * W * 0.38, y: bottom }))

  // A handful of bodies and nodes on the rings, not every crossing
  const at = (p: Pt | null, kind: Node['kind'], ring: Ring) => (p ? { ...p, kind, ring } : null)
  const nodes = [
    at({ x: c.x, y: top }, 'body', 'dial'),
    at({ x: c.x + family, y: c.y }, 'open', 'family'),
    at(crossing(apex, rays[3], c, family, 'upper'), 'double', 'family'),
    at(polar(c, family, 200), 'body', 'family'),
    at(crossing(apex, rays[1], c, dotR, 'lower'), 'open', 'dots'),
    at(crossing(apex, rays[1], c, ring, 'upper'), 'double', 'outer'),
  ].filter((p): p is Node => !!p && p.x > 8 && p.x < W - 8 && p.y > TOP_CLEAR && p.y < bottom)

  // Faint additions that make the turning legible: hour marks on the family ring, a
  // broken band between the dots and the family, an off-centre ecliptic, and points on the outer ring
  const hourMarks = Array.from({ length: 24 }, (_, i) => {
    const deg = i * 15
    return { a: polar(c, family, deg), b: polar(c, family + (i % 6 === 0 ? 7 : 3.5), deg) }
  })
  const band = (dotR + family) / 2
  const eclR = family * 0.74
  const ecl = polar(c, family * 0.22, -70)
  // A halo of dots just outside the family ring; it and the family ring also spin, in
  // opposite directions, but only while the scrubber's finger is moving
  const halo = family * 1.25
  const haloPts = Array.from({ length: 48 }, (_, i) => ({ ...polar(c, halo, i * 7.5), big: i % 12 === 0 }))
  const spin = (dir: 1 | -1, secs: number) => ({
    transformBox: 'view-box' as const,
    transformOrigin: `${c.x}px ${c.y}px`,
    animation: `chart-spin ${secs}s linear infinite${dir < 0 ? ' reverse' : ''}`,
  })
  const outerPts = Array.from({ length: 12 }, (_, i) => polar(c, ring, i * 30 + 15))

  const ringNodes = (k: Ring) => nodes.filter(p => p.ring === k)
  const nodeMarks = (list: Node[]) => (
    <>
      <g opacity="0.18">
        {list.filter(p => p.kind !== 'body').map((p, i) => (
          <g key={i}>
            <circle cx={p.x} cy={p.y} r="3.2" />
            {p.kind === 'double' && <circle cx={p.x} cy={p.y} r="6.5" />}
          </g>
        ))}
      </g>
      <g opacity="0.26" fill={ink} stroke="none">
        {list.filter(p => p.kind === 'body').map((p, i) => <circle key={i} cx={p.x} cy={p.y} r="2.4" />)}
      </g>
    </>
  )

  // Full strength from the top of the screen, easing out just above the card
  const stop = (y: number) => Math.min(1, Math.max(0, y / H))
  const ink = day ? INK.day : INK.night

  return (
    <svg ref={svg} className="sky-chart" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true">
      <defs>
        <linearGradient id={`${id}-fade`} gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="0" y2={H}>
          <stop offset={stop(bottom - 48)} stopColor="#fff" />
          <stop offset={stop(bottom)} stopColor="#fff" stopOpacity="0" />
        </linearGradient>
        <mask id={`${id}-mask`} maskUnits="userSpaceOnUse" x="0" y="0" width={W} height={H}>
          <rect width={W} height={H} fill={`url(#${id}-fade)`} />
          <g ref={cloudGroup} />
          {masked && <circle cx={c.x} cy={c.y} r={body.r + 0.5} fill="#000" />}
        </mask>
      </defs>
      <g mask={`url(#${id}-mask)`} fill="none" stroke={ink} strokeWidth={day ? 1.25 : 1} strokeLinecap="round">
        <g opacity="0.07">
          {rays.map((p, i) => <line key={i} x1={apex.x} y1={apex.y} x2={p.x} y2={p.y} />)}
        </g>
        <circle cx={c.x} cy={top + hang} r={hang} opacity="0.08" />
        <line x1="0" y1={c.y} x2={W} y2={c.y} opacity="0.09" />
        <line x1={c.x} y1="0" x2={c.x} y2={bottom} opacity="0.2" strokeWidth="1.3" strokeDasharray="0 6" />
        <circle cx={c.x} cy={c.y} r={limbOut} opacity="0.14" />

        <g ref={ringRef('outer')}>
          <circle cx={c.x} cy={c.y} r={ring} opacity="0.07" />
          <g opacity="0.12" fill={ink} stroke="none">
            {outerPts.map((p, i) => <circle key={i} cx={p.x} cy={p.y} r={i % 3 === 0 ? 1.8 : 1.1} />)}
          </g>
          {nodeMarks(ringNodes('outer'))}
        </g>
        <g ref={ringRef('rete')}>
          <circle cx={ecl.x} cy={ecl.y} r={eclR} opacity="0.07" strokeDasharray="1 5" />
          <circle cx={ecl.x} cy={ecl.y} r="1.6" opacity="0.14" fill={ink} stroke="none" />
        </g>
        <g ref={ringRef('family')}>
          <circle cx={c.x} cy={c.y} r={family} opacity="0.1" />
          <g className="chart-spin" style={spin(1, 24)}>
            <g opacity="0.13" strokeWidth="0.85">
              {hourMarks.map((t, i) => <line key={i} x1={t.a.x} y1={t.a.y} x2={t.b.x} y2={t.b.y} />)}
            </g>
            {nodeMarks(ringNodes('family'))}
          </g>
        </g>
        <g ref={ringRef('halo')}>
          <circle cx={c.x} cy={c.y} r={halo} opacity="0.08" />
          <g className="chart-spin" style={spin(-1, 20)} opacity="0.22" fill={ink} stroke="none">
            {haloPts.map((p, i) => <circle key={i} cx={p.x} cy={p.y} r={p.big ? 2.2 : 1.1} />)}
          </g>
        </g>
        <g ref={ringRef('band')}>
          <circle cx={c.x} cy={c.y} r={band} opacity="0.06" strokeDasharray="18 10 2 10" />
        </g>
        <g ref={ringRef('dial')}>
          <g opacity="0.12" strokeWidth="0.75">
            {ticks.map((t, i) => <line key={i} x1={t.a.x} y1={t.a.y} x2={t.b.x} y2={t.b.y} />)}
          </g>
          {nodeMarks(ringNodes('dial'))}
        </g>
        <g ref={ringRef('dots')}>
          <circle cx={c.x} cy={c.y} r={dotR} opacity="0.2" strokeWidth="1.5" strokeDasharray="0 7" />
          {nodeMarks(ringNodes('dots'))}
        </g>
      </g>
    </svg>
  )
}
