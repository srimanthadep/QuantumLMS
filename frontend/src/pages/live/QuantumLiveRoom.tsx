import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react"
import { useNavigate, useParams } from "react-router-dom"
import { PreJoin, type LocalUserChoices } from "@livekit/components-react"
import { DisconnectReason } from "livekit-client"
import { AlertTriangle, ArrowLeft, CheckCircle2, Loader2, Radio, RotateCcw, UserRoundCheck } from "lucide-react"
import "@livekit/components-styles"
import "./quantumlive.css"
import { ROLE_HOME, useSession } from "@/app/session"
import { Button } from "@/components/ui/button"
import { api, ApiError } from "@/lib/api"
import { themeService } from "@/services/themeService"
import { canRecord, captureTab } from "./recorder"
import { formatTimeRange } from "@/lib/utils"

const Classroom = lazy(() => import("./Classroom"))

interface ClassInfo { id: string; title: string; status: string; starts_at: string; ends_at: string; timezone: string; batch_name: string }
export interface RoomPass {
  url: string
  token: string
  room: string
  role: "host" | "learner"
  /** This browser records the class: ask to capture the tab as the host walks in. */
  record: boolean
  session: ClassInfo
}

type Stage = { kind: "loading" } | { kind: "error"; message: string } | { kind: "waiting"; session: ClassInfo } | { kind: "lobby"; pass: RoomPass } | { kind: "live"; pass: RoomPass; choices: LocalUserChoices; capture: MediaStream | null } | { kind: "left"; pass: RoomPass; reason: string }

/** QuantumLive: the in-app classroom at /live/:sessionId, for learners, teachers and admins. */
export default function QuantumLiveRoom() {
  const { sessionId = "" } = useParams()
  const { user, role } = useSession()
  const navigate = useNavigate()
  const [stage, setStage] = useState<Stage>({ kind: "loading" })
  // The classroom is always dark, menus and messages outside its own box included.
  useEffect(() => {
    const { classList, style } = document.documentElement
    classList.add("dark")
    style.colorScheme = "dark"
    return () => themeService.applyToDocument()
  }, [])
  // The end of a class recording is still being sent when the class closes.
  const [saving, setSaving] = useState<"idle" | "sending" | "done">("idle")
  useEffect(() => {
    if (saving !== "sending") return
    const warn = (e: BeforeUnloadEvent) => e.preventDefault()
    window.addEventListener("beforeunload", warn)
    return () => window.removeEventListener("beforeunload", warn)
  }, [saving])

  const fetchPass = useCallback(async (quiet = false) => {
    if (!quiet) setStage({ kind: "loading" })
    try {
      const pass = await api.post<RoomPass | { waiting: true; session: ClassInfo }>(`/sessions/${encodeURIComponent(sessionId)}/live-room`, {})
      setStage("waiting" in pass ? { kind: "waiting", session: pass.session } : { kind: "lobby", pass })
    } catch (e) {
      // A dropped connection while waiting isn't an answer; ask again.
      if (quiet && !(e instanceof ApiError && e.status)) return setStage((s) => ({ ...s }))
      setStage({ kind: "error", message: e instanceof Error ? e.message : "Couldn't open this class." })
    }
  }, [sessionId])
  // Each pass records a join, so ask once per class even when React runs effects twice in development.
  const requested = useRef<string | null>(null)
  useEffect(() => {
    if (requested.current === sessionId) return
    requested.current = sessionId
    void fetchPass()
  }, [fetchPass, sessionId])

  // In the waiting room: keep asking, which also keeps your name on the host's list.
  useEffect(() => {
    if (stage.kind !== "waiting") return
    const timer = window.setTimeout(() => void fetchPass(true), 4000)
    return () => window.clearTimeout(timer)
  }, [stage, fetchPass])

  const back = () => (window.history.length > 1 ? navigate(-1) : navigate(ROLE_HOME[role]))
  const title = stage.kind === "waiting" ? stage.session.title : stage.kind === "lobby" || stage.kind === "live" || stage.kind === "left" ? stage.pass.session.title : "QuantumLive"
  useEffect(() => {
    document.title = `${title} · QuantumLive`
  }, [title])

  if (stage.kind === "live") {
    return (
      <div data-lk-theme="default" className="qlive h-dvh w-full bg-ink-950">
        <Suspense fallback={<FullScreenMessage icon={<Radio className="h-6 w-6 animate-pulse" />} title="Joining class…" />}>
          <Classroom
            pass={stage.pass}
            choices={stage.choices}
            capture={stage.capture}
            onSaving={(saved) => {
              setSaving("sending")
              void saved.then(() => setSaving("done"))
            }}
            onLeft={(reason) =>
              setStage({
                kind: "left",
                pass: stage.pass,
                reason:
                  reason === DisconnectReason.PARTICIPANT_REMOVED
                    ? "The host removed you from the class."
                    : reason === DisconnectReason.ROOM_DELETED
                      ? stage.pass.role === "host" ? "You ended the class for everyone." : "The host ended the class for everyone."
                      : reason === DisconnectReason.DUPLICATE_IDENTITY
                        ? "You joined this class from another tab or device."
                        : "You left the class.",
              })
            }
          />
        </Suspense>
      </div>
    )
  }

  return (
    <div data-lk-theme="default" className="qlive flex min-h-dvh w-full flex-col bg-ink-950">
      <header className="flex items-center gap-3 px-4 py-3 sm:px-6">
        <span className="inline-flex items-center gap-2 text-[17px] font-medium tracking-tight text-white">
          <img src="/assets/logo.png" alt="" className="h-6 w-auto" />
          QuantumLive
        </span>
        <Button variant="ghost" size="sm" className="ml-auto rounded-full text-white/80 hover:bg-white/10 hover:text-white" leftIcon={<ArrowLeft aria-hidden="true" />} onClick={back}>
          Back
        </Button>
      </header>

      {stage.kind === "loading" && <FullScreenMessage icon={<Radio className="h-6 w-6 animate-pulse" />} title="Checking your seat…" />}
      {stage.kind === "error" && (
        <FullScreenMessage
          icon={<AlertTriangle className="h-6 w-6" />}
          title="You can't join this class right now"
          body={stage.message}
          action={
            <div className="flex gap-2">
              <Button variant="secondary" leftIcon={<RotateCcw aria-hidden="true" />} onClick={() => void fetchPass()}>
                Try again
              </Button>
              <Button variant="ghost" className="text-white hover:bg-white/10" onClick={back}>
                Go back
              </Button>
            </div>
          }
        />
      )}
      {stage.kind === "waiting" && (
        <FullScreenMessage icon={<UserRoundCheck className="h-6 w-6" />} title="The host will let you in soon" body={`${stage.session.title} · Keep this page open.`} />
      )}
      {stage.kind === "left" && saving !== "idle" && (
        <p role="status" className="mx-auto mt-6 flex max-w-md items-center gap-3 rounded-2xl border border-white/10 bg-white/5 px-5 py-4 text-sm text-white">
          {saving === "sending" ? <Loader2 className="h-5 w-5 shrink-0 animate-spin text-[var(--lk-accent-bg)]" aria-hidden="true" /> : <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-400" aria-hidden="true" />}
          {saving === "sending"
            ? "Sending the end of the recording. Keep this tab open for a moment."
            : /ended/.test(stage.reason) ? "The recording is saved. Once it's processed, it goes to an administrator for approval." : "The recording so far is saved. It goes to an administrator for approval after the class ends."}
        </p>
      )}
      {stage.kind === "left" && (
        <FullScreenMessage
          icon={<Radio className="h-6 w-6" />}
          title={stage.reason}
          body={stage.pass.session.title}
          action={
            <div className="flex gap-2">
              {!/ended/.test(stage.reason) && (
                <Button leftIcon={<RotateCcw aria-hidden="true" />} onClick={() => void fetchPass()}>
                  Rejoin
                </Button>
              )}
              <Button variant="ghost" className="text-white hover:bg-white/10" onClick={back}>
                Back to the app
              </Button>
            </div>
          }
        />
      )}
      {stage.kind === "lobby" && (
        <main className="mx-auto grid w-full max-w-6xl flex-1 items-center gap-8 px-4 pb-12 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)] lg:gap-14">
          <div className="qlive-prejoin w-full">
            <PreJoin
              defaults={{ username: user.name || "You", videoEnabled: stage.pass.role === "host", audioEnabled: stage.pass.role === "host" }}
              joinLabel={stage.pass.role === "host" ? "Start class" : "Join now"}
              micLabel="Microphone"
              camLabel="Camera"
              persistUserChoices
              onSubmit={async (choices) => {
                // Capturing the tab is only allowed straight from this click, so it comes before anything else.
                const capture = stage.pass.record && canRecord() ? await captureTab().catch(() => null) : null
                setSaving("idle")
                setStage({ kind: "live", pass: stage.pass, choices, capture })
              }}
              onError={() => {}}
            />
          </div>
          <div className="text-center lg:text-left">
            <h1 className="text-[28px] font-normal leading-tight tracking-tight text-white sm:text-[34px]">
              {stage.pass.role === "host" ? "Ready to start?" : "Ready to join?"}
            </h1>
            <p className="mt-3 text-[15px] font-medium text-white/85">{stage.pass.session.title}</p>
            <p className="mt-1 text-sm text-white/55">
              {stage.pass.session.batch_name} ·{" "}
              {formatTimeRange(stage.pass.session.starts_at, stage.pass.session.ends_at, stage.pass.session.timezone)}
            </p>
            <p className="mx-auto mt-6 max-w-sm text-sm leading-relaxed text-white/55 lg:mx-0">
              {stage.pass.role === "host"
                ? stage.pass.record && canRecord()
                  ? "Check your camera and microphone, then start teaching. The class is recorded automatically: when your browser asks, choose Allow and keep tab audio on."
                  : "Check your camera and microphone, then start teaching. Learners can join once you're in."
                : "Check your camera and microphone. You can turn them on or off any time during class."}
            </p>
          </div>
        </main>
      )}
    </div>
  )
}

function FullScreenMessage({ icon, title, body, action }: { icon: React.ReactNode; title: string; body?: string; action?: React.ReactNode }) {
  return (
    <div role="status" className="flex flex-1 flex-col items-center justify-center gap-3 px-6 py-16 text-center text-white">
      <span className="flex h-12 w-12 items-center justify-center rounded-full bg-white/10 text-[var(--lk-accent-bg)]">{icon}</span>
      <h1 className="max-w-md text-lg font-semibold">{title}</h1>
      {body && <p className="max-w-md text-sm text-white/65">{body}</p>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  )
}
