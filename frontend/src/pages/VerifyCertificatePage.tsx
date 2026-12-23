import { useEffect, useRef, useState } from "react"
import { Link, useParams } from "react-router-dom"
import { BadgeCheck, CalendarCheck2, CircleX, Fingerprint, Loader2, ShieldCheck, UserRound } from "lucide-react"
import { Badge, Button, Card } from "@/components/ui"
import CertificateArt, { type CertificateData } from "@/components/certificate/CertificateArt"
import ShareCertificate from "@/components/certificate/ShareCertificate"
import { api, toApiError } from "@/lib/api"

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
    <main className="min-h-dvh bg-background text-foreground">
      <header className="border-b border-border bg-surface">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-3">
          <Link to="/auth" className="flex items-center gap-2.5">
            <img src="/assets/logo.png" alt="" className="h-7 w-auto" />
            <span className="text-sm font-semibold">Quantum School of AI</span>
          </Link>
          <span className="flex items-center gap-1.5 text-caption text-muted-foreground">
            <ShieldCheck className="h-4 w-4" aria-hidden="true" /> Credential verification
          </span>
        </div>
      </header>

      <div className="mx-auto max-w-6xl px-4 py-8">
        {state.status === "loading" && (
          <div className="flex flex-col items-center gap-3 py-24 text-center" role="status">
            <Loader2 className="h-6 w-6 animate-spin text-primary-text" aria-hidden="true" />
            <p className="text-sm text-muted-foreground">Checking credential {credentialId}…</p>
          </div>
        )}

        {cert && data && (
          <>
            <div className="mb-6 flex items-center gap-3 rounded-xl border border-success/30 bg-success-soft px-5 py-4">
              <BadgeCheck className="h-7 w-7 shrink-0 text-success" aria-hidden="true" />
              <div>
                <h1 className="text-[15px] font-semibold text-foreground">This certificate is genuine</h1>
                <p className="text-caption text-muted-foreground">
                  Quantum School of AI issued it to {cert.recipient} on {data.issued}. It hasn't been revoked.
                </p>
              </div>
            </div>

            <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
              <div className="self-start overflow-hidden rounded-lg shadow-[0_30px_70px_-25px_rgba(15,23,42,0.5)] ring-1 ring-black/5">
                <CertificateArt ref={art} {...data} className="block h-auto w-full" />
              </div>

              <div className="space-y-5">
                <Card className="p-5">
                  <p className="text-caption font-semibold uppercase tracking-wider text-muted-foreground">Certificate</p>
                  <p className="mt-1 text-lg font-semibold leading-6 text-foreground">{cert.title}</p>
                  <p className="text-sm text-muted-foreground">{cert.course_title}</p>
                  <dl className="mt-4 space-y-3 text-sm">
                    {[
                      { icon: UserRound, label: "Awarded to", value: cert.recipient },
                      { icon: CalendarCheck2, label: "Issued", value: data.issued },
                      { icon: Fingerprint, label: "Credential ID", value: cert.credential_id, mono: true },
                    ].map((d) => (
                      <div key={d.label} className="flex items-start gap-3">
                        <d.icon className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                        <div className="min-w-0">
                          <dt className="text-caption text-muted-foreground">{d.label}</dt>
                          <dd className={d.mono ? "break-all font-mono text-xs leading-5 text-foreground" : "font-medium text-foreground"}>{d.value}</dd>
                        </div>
                      </div>
                    ))}
                  </dl>
                  {data.skills.length > 0 && (
                    <div className="mt-4 flex flex-wrap gap-1.5 border-t border-border pt-4">
                      {data.skills.map((s) => (
                        <Badge key={s} tone="neutral">
                          {s}
                        </Badge>
                      ))}
                    </div>
                  )}
                </Card>
                <Card className="p-5">
                  <ShareCertificate certificate={data} issuedAt={issued!} art={art} owner={false} />
                </Card>
              </div>
            </div>
          </>
        )}

        {(state.status === "invalid" || state.status === "error") && (
          <Card className="mx-auto max-w-lg">
            <div className="flex flex-col items-center gap-3 px-6 py-12 text-center">
              <CircleX className="h-7 w-7 text-danger" aria-hidden="true" />
              <h1 className="text-[15px] font-semibold text-foreground">{state.status === "invalid" ? "No credential with this ID" : "Couldn't check this credential"}</h1>
              <p className="max-w-sm text-sm text-muted-foreground">
                {state.status === "invalid" ? `"${credentialId}" doesn't match an issued certificate, or it was revoked. Check the link and try again.` : state.message}
              </p>
              <Button variant="ghost" size="sm" asChild>
                <Link to="/auth">Go to Quantum School of AI</Link>
              </Button>
            </div>
          </Card>
        )}
      </div>
    </main>
  )
}
