import { useEffect, useRef, useState, type PointerEvent } from "react"
import { Eraser, Pencil, Trash2, Undo2, X } from "lucide-react"
import { useToast } from "@/components/ui/toast"
import { api } from "@/lib/api"
import { cn } from "@/lib/utils"
import type { Stroke } from "./classState"
import type { Classroom } from "./useClassroom"

const COLORS = [["#1c1d21", "Black"], ["#dc2626", "Red"], ["#2563eb", "Blue"], ["#16a34a", "Green"], ["#ff6900", "Orange"]] as const
const PAPER = "#ffffff"
const UNITS = 10_000
/** A long stroke is sent in pieces, each small enough for one update. */
const MAX_POINTS = 500

function paint(ctx: CanvasRenderingContext2D, s: Pick<Stroke, "color" | "width" | "points">, w: number, h: number) {
  ctx.strokeStyle = s.color
  ctx.lineWidth = (s.width * w) / 1280
  ctx.lineCap = ctx.lineJoin = "round"
  ctx.beginPath()
  for (let i = 0; i < s.points.length; i += 2) ctx.lineTo((s.points[i] / UNITS) * w, (s.points[i + 1] / UNITS) * h)
  ctx.stroke()
}

/** A shared 16:9 board. Everyone sees each stroke when it is finished. */
export default function Whiteboard({ sessionId, classroom, me, host }: { sessionId: string; classroom: Classroom; me: string; host: boolean }) {
  const toast = useToast()
  const canvas = useRef<HTMLCanvasElement>(null)
  const [size, setSize] = useState({ w: 0, h: 0 })
  const [color, setColor] = useState<string>(COLORS[0][0])
  const [erasing, setErasing] = useState(false)
  const current = useRef<number[] | null>(null)
  const canDraw = host || classroom.board === "everyone"
  const pen = { color: erasing ? PAPER : color, width: erasing ? 44 : 4 }
  const url = `/sessions/${sessionId}/live-room`

  useEffect(() => {
    const el = canvas.current
    if (!el) return
    const watch = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }))
    watch.observe(el)
    return () => watch.disconnect()
  }, [])
  const context = () => {
    const ctx = canvas.current?.getContext("2d")
    const ratio = window.devicePixelRatio || 1
    ctx?.setTransform(ratio, 0, 0, ratio, 0, 0)
    return ctx
  }
  useEffect(() => {
    const ctx = context()
    if (!ctx) return
    ctx.fillStyle = PAPER
    ctx.fillRect(0, 0, size.w, size.h)
    for (const s of classroom.strokes) paint(ctx, s, size.w, size.h)
    if (current.current) paint(ctx, { ...pen, points: current.current }, size.w, size.h)
    // `pen` only matters for the stroke being drawn, which each move paints itself.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [classroom.strokes, size])

  const send = (points: number[]) => {
    const stroke = { id: crypto.randomUUID(), ...pen, points }
    classroom.apply({ type: "stroke", stroke: { ...stroke, by: me } })
    api.post(`${url}/strokes`, stroke).catch((e) => {
      classroom.apply({ type: "stroke_removed", id: stroke.id })
      toast.error(e instanceof Error ? e.message : "That stroke wasn't saved.")
    })
  }
  const add = (e: PointerEvent<HTMLCanvasElement>) => {
    const box = e.currentTarget.getBoundingClientRect(), points = current.current!
    const at = (v: number, from: number, length: number) => Math.round(Math.min(1, Math.max(0, (v - from) / length)) * UNITS)
    const x = at(e.clientX, box.left, box.width), y = at(e.clientY, box.top, box.height)
    if (points.length && Math.hypot(x - points[points.length - 2], y - points[points.length - 1]) < 12) return
    points.push(x, y)
    const ctx = context()
    if (ctx) paint(ctx, { ...pen, points: points.slice(-4) }, size.w, size.h)
    if (points.length >= MAX_POINTS * 2) {
      send(points)
      current.current = points.slice(-2)
    }
  }
  const down = (e: PointerEvent<HTMLCanvasElement>) => {
    if (!canDraw || e.button !== 0) return
    e.currentTarget.setPointerCapture(e.pointerId)
    current.current = []
    add(e)
  }
  const up = () => {
    const points = current.current
    current.current = null
    if (!points?.length) return
    // A tap is a dot: the same point twice.
    send(points.length === 2 ? [...points, ...points] : points)
  }
  const act = (work: Promise<unknown>) => void work.catch((e) => toast.error(e instanceof Error ? e.message : "That didn't work. Try again."))

  return (
    <div className="qlive-board">
    <div className="qlive-board-sheet">
      <canvas
        ref={canvas}
        width={size.w * (window.devicePixelRatio || 1)}
        height={size.h * (window.devicePixelRatio || 1)}
        className={cn("block h-full w-full touch-none rounded-[14px] bg-white", canDraw && "cursor-crosshair")}
        aria-label="Whiteboard"
        onPointerDown={down}
        onPointerMove={(e) => current.current && add(e)}
        onPointerUp={up}
        onPointerCancel={up}
      />
      {canDraw && (
        <div role="toolbar" aria-label="Whiteboard tools" className="qlive-board-tools">
          {COLORS.map(([value, name]) => (
            <button key={value} type="button" aria-label={`${name} pen`} title={`${name} pen`} aria-pressed={!erasing && color === value} onClick={() => { setColor(value); setErasing(false) }} className="qlive-board-tool">
              <Pencil className="h-4 w-4" style={{ color: value === "#1c1d21" ? "#fff" : value }} aria-hidden="true" />
            </button>
          ))}
          <button type="button" aria-label="Eraser" title="Eraser" aria-pressed={erasing} onClick={() => setErasing(true)} className="qlive-board-tool"><Eraser className="h-4 w-4" aria-hidden="true" /></button>
          <button type="button" aria-label="Undo" title="Undo your last stroke" onClick={() => act(api.delete(`${url}/strokes`))} className="qlive-board-tool"><Undo2 className="h-4 w-4" aria-hidden="true" /></button>
          {host && (
            <>
              <button type="button" aria-label="Clear the whiteboard" title="Clear the whiteboard" onClick={() => window.confirm("Clear the whiteboard for everyone?") && act(api.delete(`${url}/strokes?all=true`))} className="qlive-board-tool"><Trash2 className="h-4 w-4" aria-hidden="true" /></button>
              <button type="button" aria-label="Close the whiteboard" title="Close the whiteboard" onClick={() => act(api.patch(url, { board: "off" }))} className="qlive-board-tool"><X className="h-4 w-4" aria-hidden="true" /></button>
            </>
          )}
        </div>
      )}
    </div>
    </div>
  )
}
