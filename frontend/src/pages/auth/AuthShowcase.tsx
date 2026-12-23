import { BookOpen, Radio, Sparkles } from "lucide-react"
import { Stagger, StaggerItem } from "@/components/motion"

const POINTS = [
  { icon: BookOpen, text: "Courses, notes and coding labs" },
  { icon: Radio, text: "Live classes inside the app" },
  { icon: Sparkles, text: "Clover, your AI study companion" },
]

/** The logo's infinity loop in an 800 × 400 box. */
const LOOP = "M400 200C500 60 760 60 760 200S500 340 400 200C300 60 40 60 40 200S300 340 400 200Z"
/** Nested copies of the loop, outermost first: [scale x, scale y, opacity]. */
const LINES = [
  [1.06, 1.3, 0.08],
  [1.03, 1.15, 0.14],
  [1, 1, 0.34],
  [0.97, 0.85, 0.14],
  [0.94, 0.7, 0.08],
]
const LAP_SECONDS = 18
const TRAIL = 26

/** Circles the loop, `lag` seconds behind the light. */
const orbit = (lag: number) => ({ offsetPath: `path("${LOOP}")`, animation: `q-orbit ${LAP_SECONDS}s linear ${lag - LAP_SECONDS}s infinite` })

/** The infinity loop as fine lines with one light travelling along it. Under reduced motion the light rests at the centre. */
function InfinityFigure() {
  return (
    <svg viewBox="-40 0 880 400" aria-hidden="true" className="h-full w-full overflow-visible">
      <g fill="none" stroke="white">
        {LINES.map(([x, y, opacity]) => (
          <path key={y} d={LOOP} transform={`translate(400 200) scale(${x} ${y}) translate(-400 -200)`} strokeOpacity={opacity} vectorEffect="non-scaling-stroke" />
        ))}
      </g>
      <g className="fill-[color-mix(in_oklab,var(--primary)_60%,white)]">
        {/* Soft halo around the light. */}
        <circle r={13} opacity={0.18} style={orbit(0)} />
        {Array.from({ length: TRAIL }, (_, i) => (
          <circle
            key={i}
            r={4.5 * (1 - i / TRAIL)}
            opacity={(1 - i / TRAIL) ** 2}
            style={orbit(i * 0.045)}
          />
        ))}
      </g>
    </svg>
  )
}

/** Brand panel beside the sign-in form. Always dark, in both themes. */
export default function AuthShowcase() {
  return (
    <aside className="sticky top-0 hidden h-dvh p-3 lg:block">
      <Stagger
        stagger={0.09}
        className="relative isolate flex h-full flex-col justify-between gap-8 overflow-hidden rounded-2xl border border-white/10 bg-ink-950 p-10 text-white"
      >
        <div aria-hidden="true" className="absolute inset-0 -z-10 bg-[radial-gradient(ellipse_70%_50%_at_50%_38%,color-mix(in_oklab,var(--primary)_26%,transparent),transparent)]" />
        <StaggerItem className="flex items-center gap-3">
          <img src="/assets/logo.png" alt="" className="h-7 w-auto shrink-0" />
          <p className="text-sm font-semibold">Quantum School of AI</p>
        </StaggerItem>
        <StaggerItem className="flex min-h-0 flex-1 items-center">
          <InfinityFigure />
        </StaggerItem>
        <div>
          <StaggerItem>
            <p className="max-w-md text-h1 font-semibold">
              Learn with focus. <span className="block text-white/60">Build what's next.</span>
            </p>
          </StaggerItem>
          <StaggerItem>
            <ul className="mt-8 grid grid-cols-3 gap-6 border-t border-white/10 pt-6">
              {POINTS.map(({ icon: Icon, text }) => (
                <li key={text} className="space-y-2.5 text-caption text-white/70">
                  <Icon className="h-4 w-4 text-white" aria-hidden="true" />
                  <p>{text}</p>
                </li>
              ))}
            </ul>
          </StaggerItem>
        </div>
      </Stagger>
    </aside>
  )
}
