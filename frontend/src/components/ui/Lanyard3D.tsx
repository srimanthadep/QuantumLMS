import { useEffect, useId, useRef, useState, type ReactNode } from "react"
import { cn } from "@/lib/utils"

const N = 14 // strap segments
const SUB = 1 / 120 // physics step, seconds
const ITERATIONS = 10
const GRAVITY = 2600 // px/s²
const CLIP = 30 // px from the strap's end to the card's top edge (ring, swivel and clamp)
const THICK = 3 // card thickness, px
const GAP = 48 // px left free under the hanging card
const REPEATS = 4 // logo + words printed along the strap, as often as they fit
const SPREAD = 15 // px from the centre to each strap's anchor: the two straps make a narrow V

type Pt = { x: number; y: number; px: number; py: number; im: number }

export interface Lanyard3DProps {
  /** Card faces. The card turns around to show the back when clicked. */
  front: ReactNode
  back: ReactNode
  label: string
  width?: number
  height?: number
  strapWidth?: number
  /** Words printed along the strap, after the logo. */
  strapText?: string
  logoSrc?: string
  className?: string
}

/**
 * A badge on a lanyard, hanging from the top centre of its box, the strap long enough to fill the box. The strap is a rope simulation (Verlet);
 * the card is a 3D object: it swings, turns on its strap when moving fast, tilts under the pointer and flips.
 * Drag to throw it, click or press Enter to flip, arrow keys to nudge. Still with reduced motion.
 */
export default function Lanyard3D({
  front,
  back,
  label,
  width = 196,
  height = 292,
  strapWidth = 20,
  strapText = "QUANTUM SCHOOL OF AI",
  logoSrc,
  className,
}: Lanyard3DProps) {
  const uid = useId().replace(/[^a-zA-Z0-9]/g, "")
  const rootRef = useRef<HTMLDivElement>(null)
  const strapsRef = useRef<SVGGElement>(null)
  const wrapRef = useRef<HTMLDivElement>(null)
  const cardRef = useRef<HTMLDivElement>(null)
  const control = useRef<{ flip: (on: boolean) => void; nudge: (dx: number) => void } | null>(null)
  const [flipped, setFlipped] = useState(false)
  const period = 48 + strapText.length * 6 // logo + words, px along the strap

  useEffect(() => {
    const root = rootRef.current
    const wrap = wrapRef.current
    const card = cardRef.current
    if (!root || !wrap || !card || !strapsRef.current) return
    // Back strap first (index 0, right side), then the front one.
    const straps = Array.from(strapsRef.current.children).map((g, k) => ({
      side: k === 0 ? 1 : -1,
      fill: g.querySelector(".lan-fill") as SVGPathElement,
      clip: g.querySelector(".lan-clip") as SVGPathElement,
      center: g.querySelector(".lan-center") as SVGPathElement,
      stitch: g.querySelector(".lan-stitch") as SVGPathElement,
      logos: g.querySelector(".lan-logos") as SVGGElement,
    }))
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches

    const stick = CLIP + height
    let segL = 0
    let minBend = 0
    const fit = () => {
      segL = Math.max(80, root.clientHeight - stick - GAP) / N
      // The card may bend at most 60° against the strap at the clip.
      minBend = Math.sqrt(segL * segL + stick * stick + segL * stick)
    }
    fit()
    const pts: Pt[] = Array.from({ length: N + 2 }, () => ({ x: 0, y: 0, px: 0, py: 0, im: 2.5 }))
    const C = pts[N]
    const B = pts[N + 1]
    pts[0].im = 0
    C.im = 1
    B.im = 1
    let W = root.clientWidth
    pts.forEach((p, i) => {
      p.x = p.px = W / 2
      p.y = p.py = Math.min(i, N) * segL + (i > N ? stick : 0)
    })
    // Start held out to the side so the card swings in.
    if (!still) B.x = B.px = W / 2 + stick * 0.55

    let yaw = 0
    let yawVel = 0
    let yawTarget = 0
    let tiltX = 0
    let tiltY = 0
    let tiltXT = 0
    let tiltYT = 0
    let glare = 0
    let glareT = 0
    let hovering = false
    let drag: null | { t: number; lx: number; x: number; y: number; sx: number; sy: number; at: number } = null
    let raf = 0
    let last = 0
    let acc = 0
    let quiet = 0
    let visible = true

    const solve = (a: Pt, b: Pt, rest: number, atLeast = false) => {
      const dx = b.x - a.x
      const dy = b.y - a.y
      const d = Math.hypot(dx, dy) || 1e-6
      if (atLeast && d >= rest) return
      const w = a.im + b.im
      const k = (d - rest) / (d * w)
      a.x += dx * k * a.im
      a.y += dy * k * a.im
      b.x -= dx * k * b.im
      b.y -= dy * k * b.im
    }
    const axis = () => {
      const dx = B.x - C.x
      const dy = B.y - C.y
      const l = Math.hypot(dx, dy) || 1
      return { ux: dx / l, uy: dy / l }
    }

    const step = (h: number) => {
      const A = pts[0]
      A.x = A.px = W / 2
      A.y = A.py = 0
      const keep = Math.exp(-1.8 * h)
      // Speed limit: a hard throw swings the card about level with its anchor, never over it.
      const maxStep = 1400 * h
      for (const p of pts) {
        if (!p.im) continue
        let vx = (p.x - p.px) * keep
        let vy = (p.y - p.py) * keep
        const sp = Math.hypot(vx, vy)
        if (sp > maxStep) {
          vx *= maxStep / sp
          vy *= maxStep / sp
        }
        p.px = p.x
        p.py = p.y
        p.x += vx
        p.y += vy + GRAVITY * h * h
      }
      if (drag) {
        // Pull the grabbed spot of the card (a point on a rigid rod C-B) toward the pointer.
        const { ux, uy } = axis()
        const t = drag.t
        const gx = C.x + (B.x - C.x) * t + uy * drag.lx
        const gy = C.y + (B.y - C.y) * t - ux * drag.lx
        const f = 1 - Math.exp(-30 * h)
        const dX = (drag.x - gx) * f
        const dY = (drag.y - gy) * f
        const den = (1 - t) * (1 - t) + t * t
        C.x += (dX * (1 - t)) / den
        C.y += (dY * (1 - t)) / den
        B.x += (dX * t) / den
        B.y += (dY * t) / den
      }
      for (let it = 0; it < ITERATIONS; it++) {
        for (let k = 0; k < N; k++) solve(pts[k], pts[k + 1], segL)
        solve(C, B, stick)
        solve(pts[N - 1], B, minBend, true)
      }
      // The card turns on its strap: a spring around its own axis, kicked by sideways speed.
      const { ux, uy } = axis()
      const side = ((B.x - B.px) * uy - (B.y - B.py) * ux) / h
      yawVel += (-40 * (yaw - yawTarget) - 5 * yawVel + 0.02 * side) * h
      yaw += yawVel * h
    }

    const smooth = (p: number[][]) => {
      let d = `${p[0][0].toFixed(1)} ${p[0][1].toFixed(1)}`
      for (let i = 1; i < p.length - 1; i++)
        d += ` Q ${p[i][0].toFixed(1)} ${p[i][1].toFixed(1)} ${((p[i][0] + p[i + 1][0]) / 2).toFixed(1)} ${((p[i][1] + p[i + 1][1]) / 2).toFixed(1)}`
      const e = p[p.length - 1]
      return `${d} L ${e[0].toFixed(1)} ${e[1].toFixed(1)}`
    }

    const draw = () => {
      const theta = Math.atan2(-(B.x - C.x), B.y - C.y)
      wrap.style.transform = `translate3d(${C.x - width / 2}px, ${C.y}px, 0) rotate(${theta}rad)`
      card.style.transform = `rotateY(${yaw + tiltY}rad) rotateX(${tiltX}rad)`
      card.style.setProperty("--glare", glare.toFixed(3))

      // The straps twist with the card's motion (not with a flip: the swivel takes that).
      const twist = (yaw - yawTarget) * 0.8
      for (const { side, fill, clip, center, stitch, logos } of straps) {
        const L: number[][] = []
        const R: number[][] = []
        const Ls: number[][] = []
        const Rs: number[][] = []
        const mid: number[][] = []
        const tangents: number[][] = []
        for (let i = 0; i <= N; i++) {
          const a = pts[Math.max(0, i - 1)]
          const b = pts[Math.min(N, i + 1)]
          const tl = Math.hypot(b.x - a.x, b.y - a.y) || 1
          const tx = (b.x - a.x) / tl
          const ty = (b.y - a.y) / tl
          const s = i / N
          const hw = (strapWidth / 2) * Math.max(0.1, Math.abs(Math.cos(twist * s * s)))
          const inset = Math.max(0, hw - 2.5)
          // Each strap starts beside the centre and meets the other at the clip.
          const x = pts[i].x + side * SPREAD * (1 - s)
          const y = pts[i].y
          L.push([x - ty * hw, y + tx * hw])
          R.push([x + ty * hw, y - tx * hw])
          Ls.push([x - ty * inset, y + tx * inset])
          Rs.push([x + ty * inset, y - tx * inset])
          mid.push([x, y])
          tangents.push([tx, ty])
        }
        const outline = `M ${smooth(L)} L ${smooth([...R].reverse())} Z`
        fill.setAttribute("d", outline)
        clip.setAttribute("d", outline)
        center.setAttribute("d", `M ${smooth(mid)}`)
        stitch.setAttribute("d", `M ${smooth(Ls)} M ${smooth(Rs)}`)

        // Logos sit at fixed distances along the strap.
        let run = 0
        let seg = 0
        const lens = mid.slice(1).map((p, i) => Math.hypot(p[0] - mid[i][0], p[1] - mid[i][1]))
        const total = lens.reduce((a, b) => a + b, 0)
        Array.from(logos.children).forEach((node, k) => {
          const at = 20 + k * period
          ;(node as SVGGElement).style.display = at > total - 12 ? "none" : ""
          while (seg < lens.length - 1 && run + lens[seg] < at) run += lens[seg++]
          const f = Math.min(1, (at - run) / (lens[seg] || 1))
          const x = mid[seg][0] + (mid[seg + 1][0] - mid[seg][0]) * f
          const y = mid[seg][1] + (mid[seg + 1][1] - mid[seg][1]) * f
          const [tx, ty] = tangents[seg]
          node.setAttribute("transform", `translate(${x.toFixed(1)} ${y.toFixed(1)}) rotate(${((Math.atan2(ty, tx) * 180) / Math.PI).toFixed(1)})`)
        })
      }
    }

    const frame = (now: number) => {
      raf = 0
      if (!visible) return
      const dt = last ? Math.min(0.05, (now - last) / 1000) : 1 / 60
      last = now
      acc += dt
      let n = 0
      while (acc >= SUB && n < 12) {
        step(SUB)
        acc -= SUB
        n++
      }
      if (n >= 12) acc = 0
      const e = 1 - Math.exp(-dt * 10)
      tiltX += (tiltXT - tiltX) * e
      tiltY += (tiltYT - tiltY) * e
      glare += (glareT - glare) * e
      draw()
      // Sleep once nothing has moved for half a second (a swing's turning point is shorter than that).
      const moving =
        drag ||
        hovering ||
        Math.abs(yawVel) > 0.002 ||
        Math.abs(yaw - yawTarget) > 0.002 ||
        Math.abs(tiltX - tiltXT) + Math.abs(tiltY - tiltYT) + Math.abs(glare - glareT) > 0.002 ||
        pts.some((p) => Math.abs(p.x - p.px) + Math.abs(p.y - p.py) > 0.03)
      quiet = moving ? 0 : quiet + 1
      if (quiet < 30) raf = requestAnimationFrame(frame)
      else last = 0
    }
    const wake = () => {
      quiet = 0
      if (!raf && visible && !still) raf = requestAnimationFrame(frame)
    }

    const local = (e: PointerEvent) => {
      const r = root.getBoundingClientRect()
      return { x: e.clientX - r.left, y: e.clientY - r.top }
    }
    // Pointer position on the card, from the simulation (the card's screen box changes as it tilts).
    const onCard = (e: PointerEvent) => {
      const p = local(e)
      const { ux, uy } = axis()
      const rx = p.x - C.x
      const ry = p.y - C.y
      return { p, along: rx * ux + ry * uy, across: rx * uy - ry * ux }
    }
    const onDown = (e: PointerEvent) => {
      if (still || e.button !== 0) return
      const { p, along, across } = onCard(e)
      drag = { t: Math.min(1, Math.max(0.05, along / stick)), lx: across, x: p.x, y: p.y, sx: e.clientX, sy: e.clientY, at: performance.now() }
      card.setPointerCapture(e.pointerId)
      card.style.cursor = "grabbing"
      tiltXT = tiltYT = 0
      wake()
    }
    const onMove = (e: PointerEvent) => {
      if (drag) {
        const p = local(e)
        drag.x = p.x
        drag.y = p.y
        wake()
        return
      }
      if (still) return
      const { along, across } = onCard(e)
      const nx = Math.max(-0.5, Math.min(0.5, across / width))
      const ny = Math.max(-0.5, Math.min(0.5, (along - CLIP) / height - 0.5))
      // The spot under the pointer dips away; the glare follows it (mirrored on the back face).
      tiltYT = nx * 0.55
      tiltXT = -ny * 0.45
      card.style.setProperty("--gx", `${((yawTarget ? 0.5 - nx : 0.5 + nx) * 100).toFixed(1)}%`)
      card.style.setProperty("--gy", `${((ny + 0.5) * 100).toFixed(1)}%`)
      glareT = 1
      hovering = true
      wake()
    }
    const onUp = (e: PointerEvent) => {
      if (!drag) return
      const tap = Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) < 6 && performance.now() - drag.at < 450
      drag = null
      card.style.cursor = ""
      if (card.hasPointerCapture(e.pointerId)) card.releasePointerCapture(e.pointerId)
      if (tap) setFlipped((f) => !f)
      wake()
    }
    const onLeave = () => {
      hovering = false
      tiltXT = tiltYT = glareT = 0
      wake()
    }

    control.current = {
      flip: (on) => {
        yawTarget = on ? Math.PI : 0
        if (still) {
          yaw = yawTarget
          draw()
        } else wake()
      },
      nudge: (dx) => {
        B.px -= dx
        wake()
      },
    }

    card.addEventListener("pointerdown", onDown)
    card.addEventListener("pointermove", onMove)
    card.addEventListener("pointerup", onUp)
    card.addEventListener("pointercancel", onUp)
    card.addEventListener("pointerleave", onLeave)
    const ro = new ResizeObserver(() => {
      W = root.clientWidth
      fit()
      if (still) {
        pts.forEach((p, i) => {
          p.x = p.px = W / 2
          p.y = p.py = Math.min(i, N) * segL + (i > N ? stick : 0)
        })
        draw()
      } else wake()
    })
    ro.observe(root)
    const io = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting
      if (visible) wake()
    })
    io.observe(root)
    draw()
    wake()

    return () => {
      cancelAnimationFrame(raf)
      ro.disconnect()
      io.disconnect()
      card.removeEventListener("pointerdown", onDown)
      card.removeEventListener("pointermove", onMove)
      card.removeEventListener("pointerup", onUp)
      card.removeEventListener("pointercancel", onUp)
      card.removeEventListener("pointerleave", onLeave)
      control.current = null
    }
  }, [width, height, strapWidth, period])

  useEffect(() => control.current?.flip(flipped), [flipped])

  const face = "absolute inset-0 overflow-hidden rounded-[18px] [backface-visibility:hidden]"
  // Glare that follows the pointer, plus a hairline edge so a dark card reads on a dark page.
  const glareLayer = (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 rounded-[18px] ring-1 ring-inset ring-white/10"
      style={{
        background: "radial-gradient(circle at var(--gx, 50%) var(--gy, 30%), rgb(255 255 255 / calc(0.28 * var(--glare, 0))), transparent 55%)",
      }}
    />
  )

  return (
    <div ref={rootRef} className={cn("pointer-events-none select-none", className)}>
      <svg aria-hidden="true" className="absolute inset-0 h-full w-full overflow-visible">
        <defs>
          <linearGradient id={`${uid}-metal`} x1="0" x2="1" y1="0" y2="0">
            <stop offset="0" stopColor="#f8fafc" />
            <stop offset="0.45" stopColor="#94a3b8" />
            <stop offset="0.7" stopColor="#e2e8f0" />
            <stop offset="1" stopColor="#475569" />
          </linearGradient>
        </defs>
        <g ref={strapsRef}>
          {[0, 1].map((k) => (
            // The back strap (k = 0) is shaded so the two read as front and back of the loop.
            <g key={k} style={k === 0 ? { filter: "brightness(0.78)" } : undefined}>
              <defs>
                <clipPath id={`${uid}-clip-${k}`}>
                  <path className="lan-clip" />
                </clipPath>
                <path id={`${uid}-center-${k}`} className="lan-center" fill="none" />
              </defs>
              <path className="lan-fill" style={{ fill: "var(--primary)", filter: "drop-shadow(0 2px 3px rgb(0 0 0 / 0.25))" }} />
              <g clipPath={`url(#${uid}-clip-${k})`}>
                <path className="lan-stitch" fill="none" stroke="rgb(255 255 255 / 0.45)" strokeWidth="0.8" strokeDasharray="2.5 2.5" />
                {Array.from({ length: REPEATS }, (_, r) => (
                  <text key={r} fill="#fff" fontSize="7.5" fontWeight="700" letterSpacing="1.3" dominantBaseline="central">
                    <textPath href={`#${uid}-center-${k}`} startOffset={20 + r * period + 12}>
                      {strapText}
                    </textPath>
                  </text>
                ))}
                <g className="lan-logos">
                  {Array.from({ length: REPEATS }, (_, r) => (
                    <g key={r}>
                      <circle r="6" fill="#fff" />
                      {logoSrc && <image href={logoSrc} x="-4.5" y="-4.5" width="9" height="9" preserveAspectRatio="xMidYMid meet" />}
                    </g>
                  ))}
                </g>
              </g>
            </g>
          ))}
        </g>
      </svg>

      <div
        ref={wrapRef}
        className="absolute left-0 top-0 will-change-transform"
        style={{ width, height: CLIP + height, transformOrigin: `${width / 2}px 0`, perspective: 1100, perspectiveOrigin: `50% ${CLIP + height / 2}px` }}
      >
        <div
          ref={cardRef}
          role="button"
          tabIndex={0}
          aria-label={label}
          aria-pressed={flipped}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault()
              setFlipped((f) => !f)
            } else if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
              e.preventDefault()
              control.current?.nudge(e.key === "ArrowLeft" ? -6 : 6)
            }
          }}
          className="pointer-events-auto absolute left-0 cursor-grab touch-none rounded-[18px] outline-none [transform-style:preserve-3d] focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
          style={{ top: CLIP, width, height }}
        >
          <div className={face} style={{ transform: `translateZ(${THICK / 2}px)` }}>
            {front}
            {glareLayer}
          </div>
          <div className={face} style={{ transform: `rotateY(180deg) translateZ(${THICK / 2}px)` }}>
            {back}
            {glareLayer}
          </div>
          {/* Side edges give the card its thickness when it turns. */}
          {[0, width].map((x) => (
            <div
              key={x}
              aria-hidden="true"
              className="absolute top-[18px] bg-[#2b2b36]"
              style={{ left: x - THICK / 2, width: THICK, height: height - 36, transform: "rotateY(90deg)" }}
            />
          ))}
        </div>

        {/* Strap end, ring, swivel and the clamp that holds the card. */}
        <svg aria-hidden="true" width="40" height={CLIP + 12} viewBox={`0 0 40 ${CLIP + 12}`} className="absolute -top-[6px] left-1/2 -translate-x-1/2 overflow-visible">
          <rect x={20 - strapWidth * 0.45} y="0" width={strapWidth * 0.9} height="12" rx="3" style={{ fill: "var(--primary)" }} />
          <rect x={20 - strapWidth * 0.45} y="9" width={strapWidth * 0.9} height="3" fill="rgb(0 0 0 / 0.18)" />
          <ellipse cx="20" cy="13" rx="9" ry="5" fill="none" stroke={`url(#${uid}-metal)`} strokeWidth="2.6" />
          <rect x="17" y="16" width="6" height="11" rx="2" fill={`url(#${uid}-metal)`} />
          <rect x="8" y={CLIP - 3} width="24" height="15" rx="4" fill={`url(#${uid}-metal)`} stroke="#475569" strokeWidth="0.6" />
          <circle cx="20" cy={CLIP + 4.5} r="1.7" fill="#334155" />
        </svg>
      </div>
    </div>
  )
}
