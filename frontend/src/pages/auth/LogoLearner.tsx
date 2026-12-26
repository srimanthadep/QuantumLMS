import { useEffect, useRef, useState } from "react"
import { useTheme } from "@/app/ThemeProvider"
import { cn } from "@/lib/utils"
import { createLogoNetwork } from "./logoNetwork"

const STEPS = 900
/** Training per frame stays short, so typing in the form is never held up. */
const FRAME_MS = 4

/** A small neural network learning to draw the school's logo, as a field of dots. It trains once per visit, then rests. */
export default function LogoLearner({ className }: { className?: string }) {
  const { resolved, accent } = useTheme()
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const countRef = useRef<HTMLSpanElement>(null)
  const [learner] = useState(() => ({ ...createLogoNetwork(), steps: 0, right: 0.5 }))
  const [done, setDone] = useState(false)

  useEffect(() => {
    const canvas = canvasRef.current!, ctx = canvas.getContext("2d")!
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches
    let frame = 0, count = 0

    const draw = () => {
      const { width, height } = canvas.getBoundingClientRect(), ratio = Math.min(window.devicePixelRatio, 2)
      const w = Math.round(width * ratio), h = Math.round(height * ratio)
      if (canvas.width !== w || canvas.height !== h) Object.assign(canvas, { width: w, height: h })
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
      ctx.clearRect(0, 0, width, height)
      const scale = Math.min(width / 2.7, height / 1.5), gap = Math.max(7, scale / 24)
      const dots = new Path2D(), sure = new Path2D()
      for (let x = (width / 2) % gap; x < width; x += gap) {
        for (let y = (height / 2) % gap; y < height; y += gap) {
          const p = learner.predict((x - width / 2) / scale, (y - height / 2) / scale), r = gap * 0.43 * p
          const path = r > gap * 0.07 ? sure : dots, size = Math.max(r, gap * 0.06)
          path.moveTo(x + size, y)
          path.arc(x, y, size, 0, Math.PI * 2)
        }
      }
      ctx.globalAlpha = 0.22
      ctx.fillStyle = getComputedStyle(canvas.parentElement!).color
      ctx.fill(dots)
      ctx.globalAlpha = 1
      ctx.fillStyle = getComputedStyle(canvas).color
      ctx.fill(sure)
    }

    const tick = () => {
      const start = performance.now()
      // One step a frame at first, so the early guesses can be seen.
      do {
        learner.right += (learner.train() - learner.right) * 0.05
        learner.steps++
      } while (learner.steps < STEPS && (still || learner.steps > 60) && performance.now() - start < FRAME_MS)
      const finished = learner.steps >= STEPS
      if (finished || (!still && count++ % 2 === 0)) {
        draw()
        if (countRef.current) countRef.current.textContent = `Step ${learner.steps}, ${Math.round(learner.right * 100)}% right`
      }
      if (finished) setDone(true)
      else frame = requestAnimationFrame(tick)
    }

    const observer = new ResizeObserver(() => { if (!still || learner.steps >= STEPS) draw() })
    observer.observe(canvas)
    if (learner.steps < STEPS) frame = requestAnimationFrame(tick)
    return () => {
      cancelAnimationFrame(frame)
      observer.disconnect()
    }
  }, [learner, resolved, accent])

  return (
    <figure className={cn("relative text-foreground", className)}>
      <canvas ref={canvasRef} aria-hidden="true" className="h-full w-full text-primary lg:[mask-image:linear-gradient(to_right,transparent,black_10%)]" />
      <figcaption className="absolute inset-x-0 bottom-10 hidden justify-end gap-6 pr-12 text-sm text-muted-foreground lg:flex">
        <span>{done ? "A small neural network just learned our logo in your browser." : "A small neural network is learning our logo in your browser."}</span>
        <span ref={countRef} aria-hidden="true" className="min-w-36 text-right tabular-nums text-foreground" />
      </figcaption>
    </figure>
  )
}
