import { useRef } from "react"
import { BadgeCheck, ExternalLink } from "lucide-react"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui"
import CertificateArt, { type CertificateData } from "@/components/certificate/CertificateArt"
import ShareCertificate from "@/components/certificate/ShareCertificate"
import type { CertificateItem } from "@/pages/student/studentTypes"
import { verifyUrl } from "@/pages/student/data/grades"

interface CertificateDialogProps {
  certificate: CertificateItem | null
  recipient: string
  onClose: () => void
  onToast: (msg: string) => void
}

/** The earned certificate, with LinkedIn, social sharing and PNG/PDF downloads beside it. */
export default function CertificateDialog({ certificate, recipient, onClose, onToast }: CertificateDialogProps) {
  const art = useRef<SVGSVGElement>(null)
  const cert = certificate
  const data: CertificateData | null = cert && {
    recipient,
    title: cert.title,
    course: cert.course,
    issued: cert.issuedAt ? new Date(cert.issuedAt).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" }) : cert.issueDate,
    credentialId: cert.credentialId,
    grade: cert.grade,
    skills: cert.skills,
    verifyUrl: verifyUrl(cert.credentialId),
  }

  return (
    <Dialog open={!!cert} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[94dvh] overflow-y-auto sm:max-w-6xl">
        {cert && data && (
          <>
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <BadgeCheck className="h-5 w-5 text-success" aria-hidden="true" />
                {cert.title}
              </DialogTitle>
              <DialogDescription>
                Verified credential from Quantum School of AI ·{" "}
                <a href={data.verifyUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-medium text-primary-text underline-offset-2 hover:underline">
                  Public page <ExternalLink className="h-3 w-3" aria-hidden="true" />
                </a>
              </DialogDescription>
            </DialogHeader>

            <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
              <div className="self-start overflow-hidden rounded-lg shadow-[0_24px_60px_-20px_rgba(15,23,42,0.45)] ring-1 ring-black/5">
                <CertificateArt ref={art} {...data} className="block h-auto w-full" />
              </div>
              <ShareCertificate certificate={data} issuedAt={cert.issuedAt ? new Date(cert.issuedAt) : new Date()} art={art} onToast={onToast} />
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}
