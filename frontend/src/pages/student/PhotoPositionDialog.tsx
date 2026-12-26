import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react"
import { Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui"
import { keepInside, MAX_ZOOM, viewSide, type PhotoView } from "./photoPosition"

/** Phone cameras take far bigger photos than a profile needs, so the chosen square is saved at this size. */
const PIXELS = 512
const ARROWS: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }

interface PhotoPositionDialogProps {
  /** The picture just chosen; the dialog is open while there is one. */
  file: File | null
  onClose: () => void
  /** The chosen square, ready to upload. */
  onDone: (photo: File) => void
  onError: (message: string) => void
}

/** Lets a learner drag and zoom a photo before it is used. What the canvas shows is exactly what is saved. */
export default function PhotoPositionDialog({ file, onClose, onDone, onError }: PhotoPositionDialogProps) {
  const [image, setImage] = useState<ImageBitmap | null>(null)
  const [view, setView] = useState<PhotoView>({ x: 0, y: 0, zoom: 1 })
  const [canvas, setCanvas] = useState<HTMLCanvasElement | null>(null)
  const positioned = useRef<File | null>(null)
  const drag = useRef<{ x: number; y: number } | null>(null)
  const report = useRef({ onClose, onError })
  report.current = { onClose, onError }

  useEffect(() => {
    if (!file) return
    let current = true
    createImageBitmap(file).then(
      (bitmap) => {
        if (!current) return bitmap.close()
        // Opened again for the same photo: carry on from where it was left.
        if (positioned.current !== file) setView({ x: bitmap.width / 2, y: bitmap.height / 2, zoom: 1 })
        positioned.current = file
        setImage(bitmap)
      },
      () => {
        if (!current) return
        report.current.onError("That photo couldn't be opened. Use a JPG or PNG.")
        report.current.onClose()
      },
    )
    return () => {
      current = false
      setImage(null)
    }
  }, [file])
  useEffect(() => () => image?.close(), [image])

  useEffect(() => {
    const ctx = canvas?.getContext("2d")
    if (!ctx || !image) return
    const side = viewSide(image.width, image.height, view.zoom)
    // JPEG has no transparency.
    ctx.fillStyle = "white"
    ctx.fillRect(0, 0, PIXELS, PIXELS)
    ctx.imageSmoothingQuality = "high"
    ctx.drawImage(image, view.x - side / 2, view.y - side / 2, side, side, 0, 0, PIXELS, PIXELS)
  }, [canvas, image, view])

  const change = (next: (v: PhotoView, side: number) => PhotoView) =>
    image && setView((v) => keepInside(next(v, viewSide(image.width, image.height, v.zoom)), image.width, image.height))

  const move = (e: PointerEvent<HTMLCanvasElement>) => {
    const from = drag.current
    if (!from || !e.isPrimary) return
    const width = e.currentTarget.getBoundingClientRect().width, dx = (e.clientX - from.x) / width, dy = (e.clientY - from.y) / width
    drag.current = { x: e.clientX, y: e.clientY }
    change((v, side) => ({ ...v, x: v.x - dx * side, y: v.y - dy * side }))
  }
  const nudge = (e: KeyboardEvent) => {
    const by = ARROWS[e.key]
    if (!by) return
    e.preventDefault()
    // The arrow moves the photo, so the kept square goes the other way.
    change((v, side) => ({ ...v, x: v.x - by[0] * side * 0.03, y: v.y - by[1] * side * 0.03 }))
  }
  const done = () =>
    canvas?.toBlob((blob) => {
      if (blob) onDone(new File([blob], "photo.jpg", { type: "image/jpeg" }))
      else onError("That photo couldn't be saved. Try another one.")
      onClose()
    }, "image/jpeg", 0.88)

  return (
    <Dialog open={Boolean(file && image)} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Position your photo</DialogTitle>
          <DialogDescription>Drag the photo to move it. Keep your face in the bright middle part, which is what your ID card shows.</DialogDescription>
        </DialogHeader>
        <div className="relative mx-auto aspect-square w-full max-w-80 overflow-hidden rounded-lg border border-border focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-ring">
          <canvas
            ref={setCanvas}
            width={PIXELS}
            height={PIXELS}
            role="img"
            tabIndex={0}
            aria-label="Your photo. Use the arrow keys to move it."
            className="block size-full cursor-grab touch-none outline-none active:cursor-grabbing"
            onKeyDown={nudge}
            onPointerDown={(e) => {
              if (!e.isPrimary) return
              e.currentTarget.setPointerCapture(e.pointerId)
              drag.current = { x: e.clientX, y: e.clientY }
            }}
            onPointerMove={move}
            onPointerUp={() => (drag.current = null)}
            onPointerCancel={() => (drag.current = null)}
          />
          {/* The ID card is taller than it is wide (0.67), so it leaves out both sides. */}
          <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 left-0 w-[16.5%] bg-overlay" />
          <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 right-0 w-[16.5%] bg-overlay" />
        </div>
        <label className="mx-auto flex w-full max-w-80 items-center gap-3 text-sm font-medium text-foreground">
          Zoom
          <input type="range" min={1} max={MAX_ZOOM} step={0.01} value={view.zoom} onChange={(e) => { const zoom = Number(e.target.value); change((v) => ({ ...v, zoom })) }} className="h-8 min-w-0 flex-1 cursor-pointer accent-primary" />
        </label>
        <DialogFooter>
          <Button type="button" variant="secondary" onClick={onClose}>Cancel</Button>
          <Button type="button" onClick={done}>Use this photo</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
