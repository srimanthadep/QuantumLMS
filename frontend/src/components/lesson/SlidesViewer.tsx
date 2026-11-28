import { useCallback, useEffect, useRef, useState } from "react"
import { ChevronLeft, ChevronRight, LayoutGrid, Maximize, Minimize } from "lucide-react"
import * as pdfjs from "pdfjs-dist"
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url"
import { Button } from "@/components/ui/button"
import { api } from "@/lib/api"
import { cn } from "@/lib/utils"

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl

type Doc = Awaited<ReturnType<typeof pdfjs.getDocument>["promise"]>

/** Draws one PDF page into a canvas, scaled to fit the box and sharp on high-DPI screens. Returns a cancel function. */
function drawPage(doc: Doc, n: number, canvas: HTMLCanvasElement, box: { width: number; height: number }) {
  let task: { cancel: () => void; promise: Promise<void> } | null = null
  let cancelled = false
  void doc.getPage(n).then((page) => {
    if (cancelled) return
    const base = page.getViewport({ scale: 1 })
    const scale = Math.max(0.05, Math.min(box.width / base.width, box.height / base.height))
    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    const viewport = page.getViewport({ scale: scale * dpr })
    canvas.width = Math.floor(viewport.width)
    canvas.height = Math.floor(viewport.height)
    canvas.style.width = `${Math.floor(viewport.width / dpr)}px`
    canvas.style.height = `${Math.floor(viewport.height / dpr)}px`
    const ctx = canvas.getContext("2d")
    if (!ctx) return
    task = page.render({ canvasContext: ctx, viewport })
    task.promise.catch(() => {})
  })
  return () => {
    cancelled = true
    task?.cancel()
  }
}

function Thumb({ doc, n, active, onPick }: { doc: Doc; n: number; active: boolean; onPick: () => void }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => (ref.current ? drawPage(doc, n, ref.current, { width: 112, height: 72 }) : undefined), [doc, n])
  return (
    <button
      type="button"
      onClick={onPick}
      aria-label={`Slide ${n}`}
      aria-current={active ? "true" : undefined}
      className={cn("flex shrink-0 flex-col items-center gap-1 rounded-md p-1 transition-colors", active ? "bg-primary/15 ring-2 ring-primary" : "hover:bg-white/10")}
    >
      <canvas ref={ref} className="rounded-sm bg-white" />
      <span className="text-[10px] tabular-nums text-white/70">{n}</span>
    </button>
  )
}

/** A slideshow of an uploaded presentation: arrow keys or clicks to move, thumbnails, and full-screen presenting. */
export default function SlidesViewer({ lessonId, title }: { lessonId: string; title: string }) {
  const [doc, setDoc] = useState<Doc | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [page, setPage] = useState(1)
  const [thumbs, setThumbs] = useState(false)
  const [fullscreen, setFullscreen] = useState(false)
  const shell = useRef<HTMLDivElement>(null)
  const stage = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const [box, setBox] = useState({ width: 0, height: 0 })

  useEffect(() => {
    let loaded: Doc | null = null
    let disposed = false
    setDoc(null)
    setError(null)
    setPage(1)
    api
      .getBytes(`/lessons/${encodeURIComponent(lessonId)}/file`, "The slides couldn't be loaded.")
      .then((bytes) => pdfjs.getDocument({ data: new Uint8Array(bytes) }).promise)
      .then((d) => {
        loaded = d
        if (disposed) void d.destroy()
        else setDoc(d)
      })
      .catch((e: Error) => !disposed && setError(e.message || "The slides couldn't be loaded."))
    return () => {
      disposed = true
      void loaded?.destroy()
    }
  }, [lessonId])

  // The stage's size decides the slide's scale; it changes with the window and with full screen.
  useEffect(() => {
    const el = stage.current
    if (!el) return
    const observer = new ResizeObserver(([entry]) => setBox({ width: entry.contentRect.width, height: entry.contentRect.height }))
    observer.observe(el)
    return () => observer.disconnect()
  }, [doc])

  useEffect(() => {
    if (!doc || !canvas.current || !box.width) return
    return drawPage(doc, page, canvas.current, box)
  }, [doc, page, box])

  const count = doc?.numPages ?? 0
  const go = useCallback((n: number) => setPage((p) => Math.min(Math.max(1, n), count || p)), [count])

  useEffect(() => {
    const sync = () => setFullscreen(document.fullscreenElement === shell.current)
    document.addEventListener("fullscreenchange", sync)
    return () => document.removeEventListener("fullscreenchange", sync)
  }, [])
  const toggleFullscreen = () => {
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {})
    else void shell.current?.requestFullscreen?.().catch(() => {})
  }

  const onKey = (e: React.KeyboardEvent) => {
    if (["ArrowRight", "PageDown", " "].includes(e.key)) go(page + 1)
    else if (["ArrowLeft", "PageUp"].includes(e.key)) go(page - 1)
    else if (e.key === "Home") go(1)
    else if (e.key === "End") go(count)
    else if (e.key === "f" || e.key === "F") toggleFullscreen()
    else return
    e.preventDefault()
  }

  return (
    <div
      ref={shell}
      tabIndex={0}
      onKeyDown={onKey}
      aria-label={`${title} slides. Use the arrow keys to move between slides.`}
      className={cn("flex w-full flex-col overflow-hidden rounded-xl border border-border bg-ink-950 outline-none focus-visible:ring-[3px] focus-visible:ring-primary/30", fullscreen && "h-full rounded-none border-0")}
    >
      <div ref={stage} className={cn("relative flex w-full items-center justify-center", fullscreen ? "min-h-0 flex-1" : "aspect-video")}>
        {error ? (
          <p role="alert" className="max-w-sm p-6 text-center text-sm text-white/80">{error}</p>
        ) : !doc ? (
          <p role="status" className="text-sm text-white/70">Loading slides…</p>
        ) : (
          <>
            <canvas ref={canvas} className="max-h-full max-w-full rounded-sm bg-white shadow-2xl" aria-label={`Slide ${page} of ${count}`} role="img" />
            {/* Click the left or right third of the slide to move back or forward. */}
            <button type="button" aria-label="Previous slide" tabIndex={-1} onClick={() => go(page - 1)} className="absolute inset-y-0 left-0 w-1/3 cursor-w-resize" />
            <button type="button" aria-label="Next slide" tabIndex={-1} onClick={() => go(page + 1)} className="absolute inset-y-0 right-0 w-1/3 cursor-e-resize" />
          </>
        )}
      </div>

      {doc && thumbs && (
        <div className="flex gap-1.5 overflow-x-auto border-t border-white/10 bg-black/40 px-3 py-2" aria-label="All slides">
          {Array.from({ length: count }, (_, i) => (
            <Thumb key={i} doc={doc} n={i + 1} active={page === i + 1} onPick={() => go(i + 1)} />
          ))}
        </div>
      )}

      <div className="flex items-center gap-2 border-t border-white/10 bg-black/50 px-3 py-2 text-white">
        <Button size="icon-sm" variant="ghost" className="text-white hover:bg-white/10 hover:text-white" aria-label="Previous slide" disabled={!doc || page <= 1} onClick={() => go(page - 1)}>
          <ChevronLeft aria-hidden="true" />
        </Button>
        <span className="min-w-[64px] text-center text-sm tabular-nums" aria-live="polite">
          {doc ? `${page} / ${count}` : "–"}
        </span>
        <Button size="icon-sm" variant="ghost" className="text-white hover:bg-white/10 hover:text-white" aria-label="Next slide" disabled={!doc || page >= count} onClick={() => go(page + 1)}>
          <ChevronRight aria-hidden="true" />
        </Button>
        {doc && (
          <div className="mx-2 hidden h-1 flex-1 overflow-hidden rounded-full bg-white/15 sm:block" aria-hidden="true">
            <div className="h-full rounded-full bg-primary transition-[width] duration-300" style={{ width: `${(page / count) * 100}%` }} />
          </div>
        )}
        <div className="ml-auto flex items-center gap-1">
          <Button size="sm" variant="ghost" className="text-white hover:bg-white/10 hover:text-white" leftIcon={<LayoutGrid aria-hidden="true" />} aria-pressed={thumbs} disabled={!doc} onClick={() => setThumbs((t) => !t)}>
            <span className="hidden sm:inline">Slides</span>
          </Button>
          <Button size="sm" variant="ghost" className="text-white hover:bg-white/10 hover:text-white" leftIcon={fullscreen ? <Minimize aria-hidden="true" /> : <Maximize aria-hidden="true" />} disabled={!doc} onClick={toggleFullscreen}>
            <span className="hidden sm:inline">{fullscreen ? "Exit" : "Present"}</span>
          </Button>
        </div>
      </div>
    </div>
  )
}
