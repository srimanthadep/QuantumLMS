import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react"
import { useNavigate, useParams } from "react-router-dom"
import { PreJoin, type LocalUserChoices } from "@livekit/components-react"
import { DisconnectReason } from "livekit-client"
import { AlertTriangle, ArrowLeft, CheckCircle2, Download, Radio, RotateCcw, UploadCloud } from "lucide-react"
import "@livekit/components-styles"
import "./quantumlive.css"
import { ROLE_HOME, useSession } from "@/app/session"
import { Button } from "@/components/ui/button"
import { api } from "@/lib/api"
import { uploadClassRecording } from "./recorder"

const Classroom = lazy(() => import("./Classroom"))

export interface RoomPass {
  url: string
  token: string
  room: string
  role: "host" | "learner"
  session: { id: string; title: string; status: string; starts_at: string; ends_at: string; batch_name: string }
}

type Stage = { kind: "loading" } | { kind: "error"; message: string } | { kind: "lobby"; pass: RoomPass } | { kind: "live"; pass: RoomPass; choices: LocalUserChoices } | { kind: "left"; pass: RoomPass; reason: string }

/** QuantumLive: the in-app classroom at /live/:sessionId, for learners, teachers and admins. */
export default function QuantumLiveRoom() {
  const { sessionId = "" } = useParams()
  const { user, role } = useSession()
  const navigate = useNavigate()
  const [stage, setStage] = useState<Stage>({ kind: "loading" })
  // A finished class recording waiting to be saved, and how its upload is going.
  const [recording, setRecording] = useState<Blob | null>(null)
  const [upload, setUpload] = useState<{ phase: "idle" | "uploading" | "done" | "error"; percent: number; message?: string }>({ phase: "idle", percent: 0 })
  const unsaved = Boolean(recording) && upload.phase !== "done"
  useEffect(() => {
    if (!unsaved) return
    const warn = (e: BeforeUnloadEvent) => e.preventDefault()
    window.addEventListener("beforeunload", warn)
    return () => window.removeEventListener("beforeunload", warn)
  }, [unsaved])

  const saveRecording = useCallback(
    async (pass: RoomPass, endFirst: boolean) => {
      if (!recording) return
      setUpload({ phase: "uploading", percent: 0 })
      try {
        if (endFirst) await api.post(`/sessions/${pass.session.id}/live-room/moderate`, { action: "end" })
        await uploadClassRecording(pass.session.id, pass.session.title, recording, (percent) => setUpload({ phase: "uploading", percent }))
        setUpload({ phase: "done", percent: 100 })
      } catch (e) {
        setUpload({ phase: "error", percent: 0, message: e instanceof Error ? e.message : "The recording couldn't be saved." })
      }
    },
    [recording],
  )

  const fetchPass = useCallback(async () => {
    setStage({ kind: "loading" })
    try {
      const pass = await api.post<RoomPass>(`/sessions/${encodeURIComponent(sessionId)}/live-room`, {})
      setStage({ kind: "lobby", pass })
    } catch (e) {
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

  const back = () => (window.history.length > 1 ? navigate(-1) : navigate(ROLE_HOME[role]))
  const title = stage.kind === "lobby" || stage.kind === "live" || stage.kind === "left" ? stage.pass.session.title : "QuantumLive"
  useEffect(() => {
    document.title = `${title} · QuantumLive`
  }, [title])

  if (stage.kind === "live") {
    return (
      <div data-lk-theme="default" className="qlive h-dvh w-full">
        <Suspense fallback={<FullScreenMessage icon={<Radio className="h-6 w-6 animate-pulse" />} title="Joining class…" />}>
          <Classroom
            pass={stage.pass}
            choices={stage.choices}
            onRecording={(file) => {
              setRecording(file)
              setUpload({ phase: "idle", percent: 0 })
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
    <div data-lk-theme="default" className="qlive flex min-h-dvh w-full flex-col">
      <header className="flex items-center gap-3 px-4 py-3 sm:px-6">
        <Button variant="ghost" size="sm" className="text-white/80 hover:bg-white/10 hover:text-white" leftIcon={<ArrowLeft aria-hidden="true" />} onClick={back}>
          Back
        </Button>
        <span className="ml-auto inline-flex items-center gap-2 text-sm font-semibold tracking-tight text-white">
          <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-[var(--lk-accent-bg)]">
            <Radio className="h-4 w-4" aria-hidden="true" />
          </span>
          QuantumLive
        </span>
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
      {stage.kind === "left" && recording && stage.pass.role === "host" && (
        <RecordingPanel
          file={recording}
          ended={/ended/.test(stage.reason)}
          upload={upload}
          onSave={(endFirst) => void saveRecording(stage.pass, endFirst)}
          onDiscard={() => window.confirm("Discard this recording? It can't be recovered.") && setRecording(null)}
          title={stage.pass.session.title}
        />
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
        <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col items-center justify-center gap-6 px-4 pb-10 lg:flex-row lg:items-center lg:gap-12">
          <div className="max-w-md text-center lg:text-left">
            <p className="text-xs font-semibold uppercase tracking-[0.14em] text-[var(--lk-accent-bg)]">{stage.pass.session.batch_name}</p>
            <h1 className="mt-2 text-2xl font-semibold leading-tight text-white sm:text-3xl">{stage.pass.session.title}</h1>
            <p className="mt-3 text-sm leading-relaxed text-white/70">
              {stage.pass.role === "host"
                ? "You're the host. Check your camera and microphone, then start teaching. Learners can join once you're in."
                : "Check your camera and microphone before you join. You can turn them on or off any time during class."}
            </p>
            <p className="mt-4 text-caption text-white/50">
              {new Date(stage.pass.session.starts_at).toLocaleString([], { weekday: "short", hour: "2-digit", minute: "2-digit" })} –{" "}
              {new Date(stage.pass.session.ends_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })} · Streamed in QuantumLive, no other app needed
            </p>
          </div>
          <div className="qlive-prejoin w-full max-w-md">
            <PreJoin
              defaults={{ username: user.name || "You", videoEnabled: stage.pass.role === "host", audioEnabled: stage.pass.role === "host" }}
              joinLabel={stage.pass.role === "host" ? "Start class" : "Join class"}
              micLabel="Microphone"
              camLabel="Camera"
              persistUserChoices
              onSubmit={(choices) => setStage({ kind: "live", pass: stage.pass, choices })}
              onError={() => {}}
            />
          </div>
        </main>
      )}
    </div>
  )
}

/** After class: save the host's recording to Recordings (ending the class first if it is still live), or keep a copy. */
function RecordingPanel({ file, ended, upload, onSave, onDiscard, title }: {
  file: Blob
  ended: boolean
  upload: { phase: "idle" | "uploading" | "done" | "error"; percent: number; message?: string }
  onSave: (endFirst: boolean) => void
  onDiscard: () => void
  title: string
}) {
  // A class the host ended saves on its own; one they only left asks first, because saving ends it for everyone.
  const started = useRef(false)
  useEffect(() => {
    if (ended && upload.phase === "idle" && !started.current) {
      started.current = true
      onSave(false)
    }
  }, [ended, upload.phase, onSave])
  const size = file.size >= 1e9 ? `${(file.size / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(file.size / 1e6))} MB`
  const download = () => {
    const url = URL.createObjectURL(file)
    const a = Object.assign(document.createElement("a"), { href: url, download: `${title.replace(/[^\w\- ]+/g, "").trim() || "class"}-recording.webm` })
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 10_000)
  }
  return (
    <section className="mx-auto mt-6 w-full max-w-md rounded-2xl border border-white/10 bg-white/5 p-5 text-white" aria-live="polite">
      <p className="flex items-center gap-2 text-sm font-semibold">
        {upload.phase === "done" ? <CheckCircle2 className="h-4 w-4 text-emerald-400" aria-hidden="true" /> : <UploadCloud className="h-4 w-4 text-[var(--lk-accent-bg)]" aria-hidden="true" />}
        {upload.phase === "done" ? "Recording saved to Recordings" : "Class recording"} <span className="font-normal text-white/50">· {size}</span>
      </p>
      {upload.phase === "done" ? (
        <p className="mt-1.5 text-caption text-white/65">It's processing now. Review it, add chapters and publish it from the batch's Recordings.</p>
      ) : upload.phase === "uploading" ? (
        <div className="mt-3">
          <div className="h-1.5 overflow-hidden rounded-full bg-white/10">
            <div className="h-full rounded-full bg-[var(--lk-accent-bg)] transition-[width]" style={{ width: `${upload.percent}%` }} />
          </div>
          <p className="mt-1.5 text-caption text-white/65">Uploading {upload.percent}%… keep this tab open.</p>
        </div>
      ) : (
        <>
          <p className="mt-1.5 text-caption text-white/65">
            {upload.phase === "error" ? upload.message : ended ? "Saving…" : "The class is still live. Saving the recording ends the class for everyone and adds it to Recordings."}
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            {!ended && (
              <Button size="sm" leftIcon={<UploadCloud aria-hidden="true" />} onClick={() => onSave(true)}>
                End class and save
              </Button>
            )}
            {upload.phase === "error" && ended && (
              <Button size="sm" leftIcon={<RotateCcw aria-hidden="true" />} onClick={() => onSave(false)}>
                Try again
              </Button>
            )}
            <Button size="sm" variant="secondary" leftIcon={<Download aria-hidden="true" />} onClick={download}>
              Download a copy
            </Button>
            <Button size="sm" variant="ghost" className="text-white/70 hover:bg-white/10 hover:text-white" onClick={onDiscard}>
              Discard
            </Button>
          </div>
        </>
      )}
    </section>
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
