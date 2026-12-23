import { useEffect, useRef, useState } from "react"
import { Link, useParams } from "react-router-dom"
import { motion } from "framer-motion"
import { BadgeCheck, CircleX } from "lucide-react"
import { Badge, Button } from "@/components/ui"
import Skeleton, { SkeletonText } from "@/components/ui/skeleton"
import { useToast } from "@/components/ui/toast"
import { Stagger, StaggerItem } from "@/components/motion"
import CertificateArt, { type CertificateData } from "@/components/certificate/CertificateArt"
import ShareCertificate from "@/components/certificate/ShareCertificate"
import { api, toApiError } from "@/lib/api"
import { spring } from "@/lib/motion"

interface VerifiedCertificate {
  credential_id: string
  title: string
  course_title: string
  issued_at: string
  grade: string
  skills: string[]
  recipient: string
}

type State = { status: "loading" } | { status: "valid"; cert: VerifiedCertificate } | { status: "invalid" } | { status: "error"; message: string }

/** Public page behind every shared certificate link: the certificate itself, proof that it's genuine, and sharing. */
export default function VerifyCertificatePage() {
  const { credentialId = "" } = useParams()
  const [state, setState] = useState<State>({ status: "loading" })
  const art = useRef<SVGSVGElement>(null)
  const { show } = useToast()

  useEffect(() => {
    let cancelled = false
    setState({ status: "loading" })
    api.get<VerifiedCertificate>(`/public/certificates/${encodeURIComponent(credentialId)}`, "Verification failed. Try again.").then(
      (cert) => !cancelled && setState({ status: "valid", cert }),
      (e: unknown) => {
        if (cancelled) return
        const err = toApiError(e, "Verification failed. Try again.")
        setState(err.status === 404 ? { status: "invalid" } : { status: "error", message: err.message })
      },
    )
    return () => {
      cancelled = true
    }
  }, [credentialId])

  useEffect(() => {
    if (state.status === "valid") document.title = `${state.cert.recipient} · ${state.cert.title} · Quantum School of AI`
  }, [state])

  const cert = state.status === "valid" ? state.cert : null
  const issued = cert ? new Date(cert.issued_at) : null
  const data: CertificateData | null = cert && {
    recipient: cert.recipient,
    title: cert.title,
    course: cert.course_title,
    issued: issued!.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" }),
    credentialId: cert.credential_id,
    grade: cert.grade,
    skills: cert.skills ?? [],
    verifyUrl: window.location.href.split("?")[0],
  }

  return (
    <main className="min-h-dvh bg-background text-foreground lg:grid lg:grid-cols-[minmax(0,1fr)_460px]">
      <section aria-label="Certificate" className="p-3 lg:sticky lg:top-0 lg:h-dvh">
        <div className="relative isolate flex h-full flex-col gap-6 overflow-hidden rounded-2xl border border-white/10 bg-ink-950 p-5 text-white sm:p-8">
          <div aria-hidden="true" className="absolute inset-0 -z-10 bg-[radial-gradient(ellipse_70%_60%_at_50%_50%,color-mix(in_oklab,var(--primary)_28%,transparent),transparent)]" />
          <Link to="/auth" className="flex items-center gap-3 self-start rounded-md">
            <img src="/assets/logo.png" alt="" className="h-7 w-auto shrink-0" />
            <span className="text-sm font-semibold">Quantum School of AI</span>
          </Link>
          <div className="flex min-h-0 flex-1 items-center justify-center lg:pb-12">
            {/* Limited by height too, so the whole certificate fits on short, wide screens. */}
            <div className="w-full lg:max-w-[calc((100dvh-13rem)*1.41)]">
              {data ? (
                <motion.div
                  initial={{ opacity: 0, y: 24, scale: 0.97 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  transition={spring.soft}
                  className="overflow-hidden rounded-lg shadow-[0_40px_90px_-30px_rgba(0,0,0,0.9)]"
                >
                  <CertificateArt ref={art} {...data} className="block h-auto w-full" />
                </motion.div>
              ) : state.status === "loading" ? (
                <Skeleton className="aspect-[1600/1131] w-full rounded-lg bg-white/[0.06]" />
              ) : (
                <div className="flex aspect-[1600/1131] w-full items-center justify-center rounded-lg border border-dashed border-white/20">
                  <CircleX className="h-8 w-8 text-white/50" aria-hidden="true" />
                </div>
              )}
            </div>
          </div>
        </div>
      </section>

      <div className="mx-auto flex w-full max-w-xl flex-col justify-center px-5 pb-12 pt-6 sm:px-8 lg:px-10 lg:py-12">
        {state.status === "loading" && (
          <div role="status" className="space-y-6">
            <span className="sr-only">Checking credential {credentialId}</span>
            <Skeleton className="h-6 w-36 rounded-full" />
            <Skeleton className="h-10 w-3/4" />
            <SkeletonText lines={6} />
          </div>
        )}

        {cert && data && (
          <Stagger stagger={0.06} delay={0.1}>
            <StaggerItem>
              <Badge tone="success" className="gap-1.5 px-2.5 py-1">
                <BadgeCheck className="h-4 w-4" aria-hidden="true" /> Verified certificate
              </Badge>
              <h1 className="mt-4 text-h2 font-semibold sm:text-h1 [overflow-wrap:anywhere]">{cert.recipient}</h1>
              <p className="mt-2 text-body-lg text-muted-foreground">
                completed <span className="font-medium text-foreground">{cert.course_title}</span>
              </p>
            </StaggerItem>

            <StaggerItem className="mt-7">
              <dl className="divide-y divide-border border-y border-border text-sm">
                {[
                  { label: "Certificate", value: cert.title },
                  { label: "Issued by", value: "Quantum School of AI" },
                  { label: "Issued on", value: data.issued },
                  { label: "Credential ID", value: cert.credential_id, mono: true },
                ].map((d) => (
                  <div key={d.label} className="flex items-baseline justify-between gap-4 py-3">
                    <dt className="shrink-0 text-muted-foreground">{d.label}</dt>
                    <dd className={d.mono ? "break-all text-right font-mono text-[11px] sm:text-xs" : "text-right font-medium"}>{d.value}</dd>
                  </div>
                ))}
              </dl>
              {data.skills.length > 0 && (
                <ul aria-label="Skills" className="mt-4 flex flex-wrap gap-1.5">
                  {data.skills.map((s) => (
                    <li key={s}>
                      <Badge tone="neutral">{s}</Badge>
                    </li>
                  ))}
                </ul>
              )}
            </StaggerItem>

            <StaggerItem className="mt-8">
              <ShareCertificate certificate={data} issuedAt={issued!} art={art} owner={false} onToast={show} />
            </StaggerItem>
          </Stagger>
        )}

        {(state.status === "invalid" || state.status === "error") && (
          <div role="alert">
            <h1 className="text-h2 font-semibold">{state.status === "invalid" ? "No certificate with this ID" : "Couldn't check this certificate"}</h1>
            <p className="mt-3 text-body text-muted-foreground [overflow-wrap:anywhere]">
              {state.status === "invalid" ? `"${credentialId}" doesn't match an issued certificate, or it was revoked. Check the link and try again.` : state.message}
            </p>
            <Button variant="outline" className="mt-6" asChild>
              <Link to="/auth">Go to Quantum School of AI</Link>
            </Button>
          </div>
        )}
      </div>
    </main>
  )
}
