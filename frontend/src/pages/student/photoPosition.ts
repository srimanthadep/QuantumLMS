/** Which square of the picture is kept: its middle, in picture pixels, and how far it is zoomed in. */
export interface PhotoView { x: number; y: number; zoom: number }

export const MAX_ZOOM = 4

/** The side of the kept square, in picture pixels. */
export const viewSide = (w: number, h: number, zoom: number) => Math.min(w, h) / zoom

/** Keeps the square inside the picture, so there is never an empty edge. */
export function keepInside(view: PhotoView, w: number, h: number): PhotoView {
  const zoom = Math.min(MAX_ZOOM, Math.max(1, view.zoom)), half = viewSide(w, h, zoom) / 2
  return { zoom, x: Math.min(w - half, Math.max(half, view.x)), y: Math.min(h - half, Math.max(half, view.y)) }
}
