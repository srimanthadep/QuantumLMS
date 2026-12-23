import { forwardRef, useMemo } from "react"
import { encode } from "uqr"

export interface CertificateData {
  recipient: string
  /** The certificate's own title, e.g. "Generative AI Systems Architect". */
  title: string
  course: string
  /** Display date, e.g. "26 November 2026". */
  issued: string
  credentialId: string
  grade?: string
  skills: string[]
  verifyUrl: string
}

export const CERT_WIDTH = 1600
export const CERT_HEIGHT = 1131

const INK = "#0F172A"
const MUTED = "#475569"
const PAPER = "#FFFDF8"
const SERIF = "Georgia, 'Times New Roman', serif"
const SANS = "'Segoe UI', Inter, Arial, Helvetica, sans-serif"

/** Greedy word wrap by an approximate character budget (SVG text doesn't wrap by itself). */
function wrap(text: string, max: number, lines = 2): string[] {
  const out: string[] = []
  let line = ""
  for (const word of text.split(/\s+/)) {
    if ((line + " " + word).trim().length > max && line) {
      out.push(line)
      line = word
    } else line = (line + " " + word).trim()
  }
  if (line) out.push(line)
  if (out.length > lines) return [...out.slice(0, lines - 1), out.slice(lines - 1).join(" ").slice(0, max - 1) + "…"]
  return out
}

/** The QR code as one path, one square per dark module. */
function qrPath(url: string) {
  const { data, size } = encode(url, { ecc: "M", border: 0 })
  let d = ""
  data.forEach((row, y) => row.forEach((dark, x) => dark && (d += `M${x} ${y}h1v1h-1z`)))
  return { d, size }
}

/**
 * The certificate: a landscape sheet in the style of LinkedIn Learning and Coursera course certificates, with the
 * school's logo and colours, a verification seal and a QR code that opens the public verification page.
 * One SVG serves the dialog, the public page and the PNG/PDF downloads.
 */
const CertificateArt = forwardRef<SVGSVGElement, CertificateData & { logoHref?: string; className?: string }>(function CertificateArt(
  { recipient, title, course, issued, credentialId, grade, skills, verifyUrl, logoHref = "/assets/logo.png", className },
  ref,
) {
  const qr = useMemo(() => qrPath(verifyUrl), [verifyUrl])
  const courseLines = wrap(course, 36)
  // Shrinks long names to the 990-wide line under them, from rough letter widths in ems (capitals are wider).
  const nameSize = Math.min(86, Math.floor(990 / [...recipient].reduce((w, ch) => w + (ch === ch.toLowerCase() ? 0.58 : 0.85), 0.01)))
  // Skill chips, laid out left to right with an estimated width per character.
  let cx = 0
  const chips = skills.slice(0, 5).flatMap((s) => {
    const w = Math.round(s.length * 9.6 + 36)
    if (cx + w > 980) return []
    const chip = { s, x: cx, w }
    cx += w + 12
    return [chip]
  })
  const courseTop = 610
  const afterCourse = courseTop + courseLines.length * 58

  return (
    <svg
      ref={ref}
      xmlns="http://www.w3.org/2000/svg"
      xmlnsXlink="http://www.w3.org/1999/xlink"
      viewBox={`0 0 ${CERT_WIDTH} ${CERT_HEIGHT}`}
      role="img"
      aria-label={`Certificate: ${recipient} completed ${course}, issued ${issued} by Quantum School of AI. Credential ${credentialId}.`}
      className={className}
    >
      <defs>
        <linearGradient id="cert-brand" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#F59E0B" />
          <stop offset="0.45" stopColor="#F26B1D" />
          <stop offset="1" stopColor="#D9381E" />
        </linearGradient>
        <linearGradient id="cert-band" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#111827" />
          <stop offset="1" stopColor="#0B1120" />
        </linearGradient>
        <radialGradient id="cert-glow" cx="0.5" cy="0.32" r="0.6">
          <stop offset="0" stopColor="#F26B1D" stopOpacity="0.45" />
          <stop offset="1" stopColor="#F26B1D" stopOpacity="0" />
        </radialGradient>
        <pattern id="cert-guilloche" width="64" height="64" patternUnits="userSpaceOnUse">
          <path d="M0 32 Q16 8 32 32 T64 32" fill="none" stroke="#F26B1D" strokeOpacity="0.07" strokeWidth="1.2" />
          <path d="M0 48 Q16 24 32 48 T64 48" fill="none" stroke="#F26B1D" strokeOpacity="0.05" strokeWidth="1" />
        </pattern>
      </defs>

      {/* Paper, guilloche texture and double frame */}
      <rect width={CERT_WIDTH} height={CERT_HEIGHT} fill={PAPER} />
      <rect x="0" y="0" width="1240" height={CERT_HEIGHT} fill="url(#cert-guilloche)" />
      <rect x="28" y="28" width={CERT_WIDTH - 56} height={CERT_HEIGHT - 56} fill="none" stroke={INK} strokeOpacity="0.85" strokeWidth="2" />
      <rect x="40" y="40" width={CERT_WIDTH - 80} height={CERT_HEIGHT - 80} fill="none" stroke="url(#cert-brand)" strokeWidth="3" />

      {/* Right band: ribbon, seal, QR */}
      <rect x="1200" y="40" width="360" height={CERT_HEIGHT - 80} fill="url(#cert-band)" />
      <rect x="1200" y="40" width="360" height={CERT_HEIGHT - 80} fill="url(#cert-glow)" />
      <rect x="1200" y="40" width="6" height={CERT_HEIGHT - 80} fill="url(#cert-brand)" />
      <text x="1380" y="128" textAnchor="middle" fill="#FDBA74" fontFamily={SANS} fontSize="20" fontWeight="700" letterSpacing="6">
        COURSE
      </text>
      <text x="1380" y="160" textAnchor="middle" fill="#FFFFFF" fontFamily={SANS} fontSize="20" fontWeight="700" letterSpacing="6">
        CERTIFICATE
      </text>

      {/* Seal */}
      <g transform="translate(1380 352)">
        <circle r="128" fill="none" stroke="url(#cert-brand)" strokeWidth="3" strokeDasharray="2 7" strokeLinecap="round" />
        <circle r="112" fill="#FFFFFF" />
        <circle r="112" fill="none" stroke="url(#cert-brand)" strokeWidth="6" />
        <circle r="96" fill="none" stroke="#F26B1D" strokeOpacity="0.35" strokeWidth="1.5" />
        <path id="cert-seal-top" d="M -80 0 A 80 80 0 0 1 80 0" fill="none" />
        <path id="cert-seal-bottom" d="M -84 0 A 84 84 0 0 0 84 0" fill="none" />
        <text fontFamily={SANS} fontSize="15" fontWeight="700" letterSpacing="3.5" fill={INK}>
          <textPath href="#cert-seal-top" startOffset="50%" textAnchor="middle">
            VERIFIED
          </textPath>
        </text>
        <image href={logoHref} x="-58" y="-14" width="116" height="59" preserveAspectRatio="xMidYMid meet" />
        <text fontFamily={SANS} fontSize="12.5" fontWeight="700" letterSpacing="2.2" fill={MUTED}>
          <textPath href="#cert-seal-bottom" startOffset="50%" textAnchor="middle" dominantBaseline="hanging">
            QUANTUM SCHOOL OF AI
          </textPath>
        </text>
      </g>
      {/* Ribbon tails */}
      <path d="M1330 470 L1330 590 L1356 566 L1382 590 L1382 470 Z" fill="url(#cert-brand)" />
      <path d="M1378 470 L1378 590 L1404 566 L1430 590 L1430 470 Z" fill="#B42318" opacity="0.9" />

      {/* Verification QR */}
      <rect x="1290" y="700" width="180" height="180" rx="14" fill="#FFFFFF" />
      <path d={qr.d} transform={`translate(1306 716) scale(${148 / qr.size})`} fill={INK} shapeRendering="crispEdges" />
      <text x="1380" y="920" textAnchor="middle" fill="#FFFFFF" fontFamily={SANS} fontSize="17" fontWeight="600">
        Scan to verify
      </text>
      <text x="1380" y="948" textAnchor="middle" fill="#CBD5E1" fontFamily="ui-monospace, Consolas, monospace" fontSize="15">
        {credentialId}
      </text>
      <text x="1380" y="1040" textAnchor="middle" fill="#94A3B8" fontFamily={SANS} fontSize="13" letterSpacing="1.5">
        ISSUED {issued.toUpperCase()}
      </text>

      <image href={logoHref} x="640" y="560" width="520" height="264" preserveAspectRatio="xMidYMid meet" opacity="0.05" />

      {/* Header: logo and school */}
      <image href={logoHref} x="118" y="104" width="118" height="60" preserveAspectRatio="xMinYMid meet" />
      <text x="252" y="134" fill={INK} fontFamily={SANS} fontSize="26" fontWeight="700" letterSpacing="0.5">
        Quantum School of AI
      </text>
      <text x="252" y="162" fill={MUTED} fontFamily={SANS} fontSize="15" letterSpacing="2">
        quantumschool.ai
      </text>
      <text x="1110" y="134" textAnchor="end" fill={MUTED} fontFamily={SANS} fontSize="17">
        {issued}
      </text>

      {/* Body */}
      <text x="120" y="300" fill="#C2410C" fontFamily={SANS} fontSize="18" fontWeight="700" letterSpacing="7">
        CERTIFICATE OF COMPLETION
      </text>
      <rect x="120" y="322" width="96" height="4" rx="2" fill="url(#cert-brand)" />
      <text x="120" y="392" fill={MUTED} fontFamily={SANS} fontSize="22">
        This is to certify that
      </text>
      <text x="120" y={392 + nameSize + 18} fill={INK} fontFamily={SERIF} fontSize={nameSize} fontStyle="italic" fontWeight="700">
        {recipient}
      </text>
      <line x1="120" y1={392 + nameSize + 46} x2="1110" y2={392 + nameSize + 46} stroke={INK} strokeOpacity="0.15" strokeWidth="1.5" />
      <text x="120" y={courseTop - 50} fill={MUTED} fontFamily={SANS} fontSize="22">
        has successfully completed the course
      </text>
      {courseLines.map((line, i) => (
        <text key={i} x="120" y={courseTop + i * 58} fill={INK} fontFamily={SANS} fontSize="46" fontWeight="700">
          {line}
        </text>
      ))}
      <text x="120" y={afterCourse + 6} fill={MUTED} fontFamily={SANS} fontSize="20">
        {[title !== course ? title : null, grade].filter(Boolean).join("  ·  ")}
      </text>
      {chips.length > 0 && (
        <g transform={`translate(120 ${afterCourse + 38})`}>
          {chips.map((c) => (
            <g key={c.s} transform={`translate(${c.x} 0)`}>
              <rect width={c.w} height="40" rx="20" fill="#FFF3E8" stroke="#F26B1D" strokeOpacity="0.35" />
              <text x={c.w / 2} y="26" textAnchor="middle" fill="#9A3412" fontFamily={SANS} fontSize="16" fontWeight="600">
                {c.s}
              </text>
            </g>
          ))}
        </g>
      )}

      {/* Signatures */}
      <g transform="translate(120 960)">
        <text x="0" y="-18" fill={INK} fontFamily="'Brush Script MT', 'Segoe Script', cursive" fontSize="44">
          Quantum School of AI
        </text>
        <line x1="0" y1="0" x2="400" y2="0" stroke={INK} strokeWidth="1.5" />
        <text x="0" y="30" fill={INK} fontFamily={SANS} fontSize="18" fontWeight="600">
          Academic Board
        </text>
        <text x="0" y="54" fill={MUTED} fontFamily={SANS} fontSize="15">
          Quantum School of AI
        </text>
      </g>
      <g transform="translate(640 960)">
        <text x="0" y="-18" fill={INK} fontFamily={SERIF} fontSize="30">
          {issued}
        </text>
        <line x1="0" y1="0" x2="400" y2="0" stroke={INK} strokeWidth="1.5" />
        <text x="0" y="30" fill={INK} fontFamily={SANS} fontSize="18" fontWeight="600">
          Date of issue
        </text>
        <text x="0" y="54" fill={MUTED} fontFamily={SANS} fontSize="13">
          Verify at {verifyUrl.replace(/^https?:\/\//, "")}
        </text>
      </g>
    </svg>
  )
})

export default CertificateArt
