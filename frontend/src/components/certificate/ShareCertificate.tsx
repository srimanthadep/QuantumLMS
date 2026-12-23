import { useState, type ReactNode, type RefObject } from "react"
import { ArrowUpRight, Check, FileDown, ImageDown, Link2, Loader2, Mail, Share2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import type { CertificateData } from "./CertificateArt"
import { BRAND, BrandLogo } from "./brandLogos"
import { certificatePdf, certificatePng, saveBlob } from "./exportCertificate"

const ORG = "Quantum School of AI"

/** The page social sites read for the link preview: the certificate's title, description and image. */
export const shareUrl = (credentialId: string) => `${window.location.origin}/api/public/certificates/${encodeURIComponent(credentialId)}/share`

/** LinkedIn's "Add licence or certification" form, pre-filled (the flow LinkedIn Learning and Coursera use). */
export function linkedInAddToProfileUrl(c: CertificateData, issuedAt: Date) {
  const q = new URLSearchParams({
    startTask: "CERTIFICATION_NAME",
    name: c.title || c.course,
    organizationName: ORG,
    issueYear: String(issuedAt.getFullYear()),
    issueMonth: String(issuedAt.getMonth() + 1),
    certUrl: c.verifyUrl,
    certId: c.credentialId,
  })
  return `https://www.linkedin.com/profile/add?${q}`
}

interface Props {
  certificate: CertificateData
  issuedAt: Date
  art: RefObject<SVGSVGElement | null>
  onToast?: (msg: string) => void
  /** Owners get "Add to profile"; visitors to a public certificate only share it. */
  owner?: boolean
}

/** Add to LinkedIn, post anywhere, or download the certificate as an image or PDF. */
export default function ShareCertificate({ certificate: c, issuedAt, art, onToast, owner = true }: Props) {
  const [busy, setBusy] = useState<"png" | "pdf" | "native" | null>(null)
  const [copied, setCopied] = useState(false)
  const link = shareUrl(c.credentialId)
  const text = owner
    ? `I just earned my "${c.title || c.course}" certificate from ${ORG}! 🎓 #QuantumSchoolOfAI #AI #MachineLearning`
    : `${c.recipient} earned "${c.title || c.course}" from ${ORG}.`
  const fileBase = `Quantum_Certificate_${c.credentialId}`
  const open = (url: string) => window.open(url, "_blank", "noopener,noreferrer,width=680,height=720")

  const download = async (kind: "png" | "pdf") => {
    if (!art.current) return
    setBusy(kind)
    try {
      saveBlob(kind === "png" ? await certificatePng(art.current) : await certificatePdf(art.current), `${fileBase}.${kind}`)
      onToast?.(kind === "png" ? "Certificate image downloaded" : "Certificate PDF downloaded")
    } catch {
      onToast?.("The certificate couldn't be saved. Try again.")
    } finally {
      setBusy(null)
    }
  }

  // The phone's share sheet (Instagram, Telegram, Slack…), with the certificate image attached where supported.
  const nativeShare = async () => {
    if (!art.current) return
    setBusy("native")
    try {
      const file = new File([await certificatePng(art.current)], `${fileBase}.png`, { type: "image/png" })
      const data: ShareData = { title: `${c.title || c.course} · ${ORG}`, text, url: c.verifyUrl }
      await navigator.share(navigator.canShare?.({ ...data, files: [file] }) ? { ...data, files: [file] } : data)
    } catch {
      // closed by the user
    } finally {
      setBusy(null)
    }
  }

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(c.verifyUrl)
      setCopied(true)
      onToast?.("Verification link copied")
      setTimeout(() => setCopied(false), 1800)
    } catch {
      onToast?.("Couldn't copy the link")
    }
  }

  const channels: { name: string; brand?: keyof typeof BRAND; icon?: ReactNode; onClick: () => void }[] = [
    { name: "LinkedIn", brand: "linkedin", onClick: () => open(`https://www.linkedin.com/sharing/share-offsite/?url=${encodeURIComponent(link)}`) },
    { name: "X", brand: "x", onClick: () => open(`https://twitter.com/intent/tweet?text=${encodeURIComponent(text)}&url=${encodeURIComponent(link)}`) },
    { name: "Facebook", brand: "facebook", onClick: () => open(`https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(link)}`) },
    { name: "WhatsApp", brand: "whatsapp", onClick: () => open(`https://wa.me/?text=${encodeURIComponent(`${text} ${c.verifyUrl}`)}`) },
    {
      name: "Email",
      icon: <Mail className="h-[18px] w-[18px] text-muted-foreground" />,
      onClick: () => (window.location.href = `mailto:?subject=${encodeURIComponent(`${c.title || c.course} · ${ORG}`)}&body=${encodeURIComponent(`${text}

Verify it here: ${c.verifyUrl}`)}`),
    },
    ...("share" in navigator
      ? [{ name: "More", icon: busy === "native" ? <Loader2 className="h-[18px] w-[18px] animate-spin text-muted-foreground" /> : <Share2 className="h-[18px] w-[18px] text-muted-foreground" />, onClick: () => void nativeShare() }]
      : []),
  ]
  const label = "mb-2.5 text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground"

  return (
    <div className="divide-y divide-border">
      {owner && (
        <div className="pb-5">
          <a
            href={linkedInAddToProfileUrl(c, issuedAt)}
            target="_blank"
            rel="noopener noreferrer"
            className="group flex h-11 w-full items-center justify-center gap-2.5 rounded-lg bg-[#0A66C2] px-4 text-sm font-semibold text-white shadow-[var(--elev-xs)] transition-colors hover:bg-[#004182] focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-[#0A66C2]/40"
          >
            <BrandLogo brand="linkedin" color="#fff" className="h-[18px] w-[18px]" />
            Add to LinkedIn profile
            <ArrowUpRight className="h-4 w-4 opacity-70 transition-transform group-hover:-translate-y-px group-hover:translate-x-px" aria-hidden="true" />
          </a>
          <p className="mt-2 text-center text-caption text-muted-foreground">Appears under Licences &amp; certifications with your verification link.</p>
        </div>
      )}

      <div className={owner ? "py-5" : "pb-5"}>
        <p className={label} id="share-certificate-label">
          Share your achievement
        </p>
        <ul aria-labelledby="share-certificate-label" className="grid grid-cols-3 gap-x-1 gap-y-2 sm:max-lg:grid-cols-6">
          {channels.map((ch) => (
            <li key={ch.name}>
              <button
                type="button"
                onClick={ch.onClick}
                // Named by its visible text: ad blockers hide buttons labelled "Share on Facebook".
                className="group flex w-full flex-col items-center gap-1.5 rounded-lg py-1.5 focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-primary/30"
              >
                <span className="flex h-10 w-10 items-center justify-center rounded-full border border-border bg-surface-2 text-foreground transition-[transform,box-shadow,border-color] duration-150 group-hover:-translate-y-0.5 group-hover:border-border-strong group-hover:shadow-[var(--elev-sm)]">
                  {ch.brand ? <BrandLogo brand={ch.brand} className="h-[18px] w-[18px]" /> : ch.icon}
                </span>
                <span className="text-[11px] font-medium text-muted-foreground group-hover:text-foreground">{ch.name}</span>
              </button>
            </li>
          ))}
        </ul>
      </div>

      <div className="py-5">
        <p className={label}>Credential link</p>
        <div className="flex items-center gap-1 rounded-lg border border-border bg-surface-2/60 p-1 pl-3">
          <Link2 className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
          <span className="min-w-0 flex-1 truncate font-mono text-xs text-foreground" title={c.verifyUrl}>
            {c.verifyUrl.replace(/^https?:\/\//, "")}
          </span>
          <Button size="sm" variant={copied ? "secondary" : "outline"} className="h-8 shrink-0" leftIcon={copied ? <Check aria-hidden="true" /> : undefined} onClick={() => void copy()}>
            {copied ? "Copied" : "Copy"}
          </Button>
        </div>
      </div>

      <div className="pt-5">
        <p className={label}>Download</p>
        <div className="grid grid-cols-2 gap-2">
          <Button variant="outline" leftIcon={busy === "pdf" ? <Loader2 className="animate-spin" aria-hidden="true" /> : <FileDown aria-hidden="true" />} disabled={Boolean(busy)} onClick={() => void download("pdf")}>
            PDF
          </Button>
          <Button variant="outline" leftIcon={busy === "png" ? <Loader2 className="animate-spin" aria-hidden="true" /> : <ImageDown aria-hidden="true" />} disabled={Boolean(busy)} onClick={() => void download("png")}>
            Image (PNG)
          </Button>
        </div>
      </div>
    </div>
  )
}
