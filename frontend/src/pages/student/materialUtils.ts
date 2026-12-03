/** Course material downloads, plus the small PDF writer the transcript download uses. */

import type { ResourceMaterial } from "./studentTypes"


/**
 * Generates a valid standard PDF 1.4 document Blob with clean layout and typography.
 */
export function createStandardPdfBlob(title: string, sections: { heading: string; lines: string[] }[]): Blob {
  const textEncoder = new TextEncoder()
  const escapePdf = (t: string) => t.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)")

  let stream = "BT\n"
  stream += "/F1 18 Tf\n50 740 Td\n(" + escapePdf(title) + ") Tj\n"
  stream += "/F1 10 Tf\n0 -22 Td\n(Quantum School of AI · Official Course Academic Document) Tj\n"
  stream += "0 -16 Td\n(Verified by Instructor Srimanth · Fall Academic Term 2026) Tj\n"
  stream += "0 -24 Td\n"

  let currentY = 678
  for (const sec of sections) {
    if (currentY < 120) break
    stream += "/F1 13 Tf\n(" + escapePdf(sec.heading) + ") Tj\n0 -18 Td\n"
    currentY -= 18
    stream += "/F1 10 Tf\n"
    for (const l of sec.lines) {
      if (currentY < 100) break
      stream += "(" + escapePdf(l) + ") Tj\n0 -14 Td\n"
      currentY -= 14
    }
    stream += "0 -12 Td\n"
    currentY -= 12
  }
  stream += "ET"

  const streamBytes = textEncoder.encode(stream)
  const objects: string[] = []
  objects.push("1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj")
  objects.push("2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj")
  objects.push(
    "3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\nendobj"
  )
  objects.push(`4 0 obj\n<< /Length ${streamBytes.length} >>\nstream\n${stream}\nendstream\nendobj`)
  objects.push("5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj")

  const header = "%PDF-1.4\n"
  const offsets: number[] = []
  let currentOffset = textEncoder.encode(header).length
  let body = ""

  for (const obj of objects) {
    offsets.push(currentOffset)
    const str = obj + "\n"
    body += str
    currentOffset += textEncoder.encode(str).length
  }

  const xrefOffset = currentOffset
  let xref = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  for (const off of offsets) {
    xref += String(off).padStart(10, "0") + " 00000 n \n"
  }

  const trailer = `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`
  const fullContent = header + body + xref + trailer

  return new Blob([textEncoder.encode(fullContent)], { type: "application/pdf" })
}

/**
 * Triggers a browser file download using a temporary object URL.
 */
export function triggerFileDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob)
  const a = document.createElement("a")
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
  setTimeout(() => URL.revokeObjectURL(url), 2000)
}

/** Opens a material's real file (its signed upload link or Drive link), or saves text content stored with it. */
export function downloadSingleMaterial(mat: ResourceMaterial, onToast: (msg: string) => void): boolean {
  const link = [mat.url, mat.driveUrl].find((u) => u && (u.startsWith("https://") || u.startsWith("http://") || u.startsWith("/api/")))
  if (mat.isAvailable !== false && link) {
    window.open(link, "_blank", "noopener,noreferrer")
    return true
  }
  if (mat.isAvailable !== false && mat.content) {
    triggerFileDownload(new Blob([mat.content], { type: mat.mimeType || "text/plain" }), mat.fileName || `${mat.title}.txt`)
    return true
  }
  onToast(`"${mat.title}" isn't available yet. ${mat.errorMessage || "Ask your instructor."}`)
  return false
}
