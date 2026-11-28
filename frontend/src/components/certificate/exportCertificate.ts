import { CERT_HEIGHT, CERT_WIDTH } from "./CertificateArt"

const toDataUrl = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const r = new FileReader()
    r.onload = () => resolve(String(r.result))
    r.onerror = () => reject(r.error)
    r.readAsDataURL(blob)
  })

/**
 * Draws the certificate SVG onto a canvas. The logo is inlined first: an SVG drawn as an image can't load
 * outside files.
 */
async function rasterize(svg: SVGSVGElement, scale: number): Promise<HTMLCanvasElement> {
  const clone = svg.cloneNode(true) as SVGSVGElement
  clone.setAttribute("width", String(CERT_WIDTH))
  clone.setAttribute("height", String(CERT_HEIGHT))
  const images = Array.from(clone.querySelectorAll("image"))
  const cache = new Map<string, string>()
  for (const img of images) {
    const href = img.getAttribute("href") ?? ""
    if (!href || href.startsWith("data:")) continue
    if (!cache.has(href)) cache.set(href, await toDataUrl(await (await fetch(href)).blob()))
    img.setAttribute("href", cache.get(href)!)
  }
  const url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(clone)], { type: "image/svg+xml;charset=utf-8" }))
  try {
    const image = new Image()
    image.decoding = "async"
    image.src = url
    await image.decode()
    const canvas = document.createElement("canvas")
    canvas.width = CERT_WIDTH * scale
    canvas.height = CERT_HEIGHT * scale
    const ctx = canvas.getContext("2d")!
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height)
    return canvas
  } finally {
    URL.revokeObjectURL(url)
  }
}

const canvasBlob = (canvas: HTMLCanvasElement, type: string, quality?: number) =>
  new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("Couldn't draw the certificate."))), type, quality))

/** A high-resolution PNG, for social posts and messaging apps. */
export async function certificatePng(svg: SVGSVGElement): Promise<Blob> {
  return canvasBlob(await rasterize(svg, 1.5), "image/png")
}

/**
 * A one-page landscape A4 PDF with the certificate as a full-page image.
 * The PDF is written by hand: a page, an image XObject (JPEG, DCTDecode) and a content stream drawing it.
 */
export async function certificatePdf(svg: SVGSVGElement): Promise<Blob> {
  const canvas = await rasterize(svg, 2)
  const jpeg = new Uint8Array(await (await canvasBlob(canvas, "image/jpeg", 0.93)).arrayBuffer())
  const pageW = 842, pageH = 595 // A4 landscape in points
  const drawH = pageW * (CERT_HEIGHT / CERT_WIDTH)
  const y = (pageH - drawH) / 2
  const content = `q ${pageW} 0 0 ${drawH.toFixed(2)} 0 ${y.toFixed(2)} cm /Im0 Do Q`

  const enc = new TextEncoder()
  const parts: Uint8Array[] = []
  const offsets: number[] = []
  let length = 0
  const push = (chunk: Uint8Array | string) => {
    const bytes = typeof chunk === "string" ? enc.encode(chunk) : chunk
    parts.push(bytes)
    length += bytes.length
  }
  const object = (n: number, body: (string | Uint8Array)[]) => {
    offsets[n] = length
    push(`${n} 0 obj\n`)
    body.forEach(push)
    push("\nendobj\n")
  }
  push("%PDF-1.4\n%\xE2\xE3\xCF\xD3\n")
  object(1, ["<< /Type /Catalog /Pages 2 0 R >>"])
  object(2, ["<< /Type /Pages /Kids [3 0 R] /Count 1 >>"])
  object(3, [`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageW} ${pageH}] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>`])
  object(4, [`<< /Type /XObject /Subtype /Image /Width ${canvas.width} /Height ${canvas.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`, jpeg, "\nendstream"])
  object(5, [`<< /Length ${content.length} >>\nstream\n${content}\nendstream`])
  const xref = length
  push(`xref\n0 6\n0000000000 65535 f \n${offsets.slice(1).map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`)
  push(`trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`)
  return new Blob(parts as BlobPart[], { type: "application/pdf" })
}

export function saveBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement("a")
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
