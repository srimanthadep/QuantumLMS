import { useEffect, useMemo, useRef, useState } from "react"
import {
  CarouselLayout,
  ConnectionStateToast,
  FocusLayout,
  FocusLayoutContainer,
  GridLayout,
  LayoutContextProvider,
  LiveKitRoom,
  ParticipantTile,
  RoomAudioRenderer,
  StartAudio,
  useConnectionState,
  useLocalParticipant,
  useLocalParticipantPermissions,
  useParticipants,
  usePinnedTracks,
  useRoomContext,
  useSpeakingParticipants,
  useTrackToggle,
  useTracks,
  type LocalUserChoices,
} from "@livekit/components-react"
import { ConnectionState, DisconnectReason, RoomEvent, Track, VideoPresets, type Participant, type ScreenShareCaptureOptions } from "livekit-client"
import { BarChart3, Check, Circle, Code2, Hand, MessageSquare, Mic, MicOff, MonitorUp, PhoneOff, Power, UserMinus, Users, Video, VideoOff, X, type LucideIcon } from "lucide-react"
import { api } from "@/lib/api"
import { cn, formatTime } from "@/lib/utils"
import { useToast } from "@/components/ui/toast"
import type { RoomPass } from "./QuantumLiveRoom"
import { Button } from "@/components/ui/button"
import ClassChat from "./ClassChat"
import ClassMenu, { type ClassView } from "./ClassMenu"
import CodeSandbox, { type CodeDraft } from "./CodeSandbox"
import Polls from "./Polls"
import ReactionsButton, { ReactionStream, useReactions } from "./Reactions"
import Whiteboard from "./Whiteboard"
import { canRecord, captureTab, startClassRecording, type ClassRecorder } from "./recorder"
import type { ClassMessage } from "./classState"
import { useClassroom } from "./useClassroom"

/** LiveKit's protocol number for screen sharing in a participant's publish permissions. */
const SCREEN_SHARE_SOURCE = 3

function roleOf(p: Participant) {
  try {
    return (JSON.parse(p.metadata || "{}") as { role?: string }).role
  } catch {
    return undefined
  }
}

interface ClassroomProps {
  pass: RoomPass
  choices: LocalUserChoices
  onLeft: (reason?: DisconnectReason) => void
  /** This tab, captured as the host walked in; the class records itself from it. */
  capture: MediaStream | null
  /** The last of a recording is still on its way when the class closes. */
  onSaving: (saved: Promise<void>) => void
}

export default function Classroom({ pass, choices, onLeft, capture, onSaving }: ClassroomProps) {
  const options = useMemo(
    () => ({
      adaptiveStream: true,
      dynacast: true,
      videoCaptureDefaults: { resolution: VideoPresets.h720.resolution, deviceId: choices.videoDeviceId || undefined },
      // Three quality layers: each viewer gets the one their connection and tile size can take, and it changes as the network does.
      publishDefaults: { simulcast: true, videoSimulcastLayers: [VideoPresets.h180, VideoPresets.h360] },
      audioCaptureDefaults: { deviceId: choices.audioDeviceId || undefined, echoCancellation: true, noiseSuppression: true },
    }),
    [choices.videoDeviceId, choices.audioDeviceId],
  )
  return (
    <LiveKitRoom
      serverUrl={pass.url}
      token={pass.token}
      connect
      audio={choices.audioEnabled}
      video={choices.videoEnabled}
      options={options}
      onDisconnected={(reason) => onLeft(reason)}
      className="flex h-full flex-col"
    >
      <LayoutContextProvider>
        <Stage pass={pass} capture={capture} onSaving={onSaving} />
      </LayoutContextProvider>
      <RoomAudioRenderer />
      <ConnectionStateToast />
    </LiveKitRoom>
  )
}

type Panel = "chat" | "people" | "polls" | "code" | null
const PANEL_TITLES = { chat: "Class chat", people: "People", polls: "Polls", code: "Code" } as const
const NEW_CODE: CodeDraft = { title: "", source: "" }

function Stage({ pass, capture, onSaving }: Pick<ClassroomProps, "pass" | "capture" | "onSaving">) {
  const room = useRoomContext()
  const toast = useToast()
  const host = pass.role === "host"
  const { localParticipant } = useLocalParticipant()
  const permissions = useLocalParticipantPermissions()
  const participants = useParticipants()
  const [panel, setPanel] = useState<Panel>(null)
  const [view, setView] = useState<ClassView>("grid")
  const { reactions, react } = useReactions()
  const me = localParticipant.identity
  const stageBox = useRef<HTMLElement>(null)
  const classroom = useClassroom(room, pass.session.id, (e) => {
    if (e.type !== "poll" || host || e.poll.closed || classroom.polls.some((p) => p.id === e.poll.id)) return
    toast.show(`New poll: ${e.poll.question}`)
    setPanel((p) => p ?? "polls")
  })
  // Unread messages while the chat panel is closed. The history lives here, so closing the panel keeps it.
  const incoming = classroom.messages.filter((m) => m.from.id !== me).length
  const [readCount, setReadCount] = useState<number | null>(null)
  useEffect(() => {
    if (panel === "chat") setReadCount(incoming)
  }, [panel, incoming])
  const unread = panel === "chat" ? 0 : incoming - (readCount ?? 0)
  const unanswered = !host && classroom.polls.some((p) => !p.closed && p.mine === null)

  // Your own code stays put while you look at someone else's.
  const [myCode, setMyCode] = useState(NEW_CODE)
  const [opened, setOpened] = useState<CodeDraft | null>(null)
  const openCode = async (m: ClassMessage) => {
    try {
      const { code } = await api.get<{ code: { source: string; output: string } }>(`/sessions/${pass.session.id}/live-room/messages/${m.id}`, { bypassCache: true })
      setOpened({ id: m.id, title: m.body, source: code.source, output: code.output, from: m.from.id === me ? "you" : m.from.name })
      setPanel("code")
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't open this code.")
    }
  }
  const recipients = participants.filter((p) => !p.isLocal && (host || roleOf(p) === "host"))
  const canShare = host || Boolean(permissions?.canPublishSources?.includes(SCREEN_SHARE_SOURCE))

  const tracks = useTracks(
    [
      { source: Track.Source.Camera, withPlaceholder: true },
      { source: Track.Source.ScreenShare, withPlaceholder: false },
    ],
    { updateOnlyOn: [RoomEvent.ActiveSpeakersChanged], onlySubscribed: false },
  )
  const screen = tracks.find((t) => t.source === Track.Source.ScreenShare && t.publication)
  const cameras = tracks.filter((t) => t.source === Track.Source.Camera)
  // A tile's expand button pins it; otherwise a shared screen takes the stage.
  const same = (a: { participant: Participant; source: Track.Source }, b: { participant: Participant; source: Track.Source }) => a.participant.identity === b.participant.identity && a.source === b.source
  const pinned = usePinnedTracks().find((p) => tracks.some((t) => same(t, p)))
  // Speaker view follows whoever spoke last; until someone does, it shows the host.
  const speaking = useSpeakingParticipants().find((p) => !p.isLocal)
  const [lastSpeaker, setLastSpeaker] = useState("")
  useEffect(() => {
    if (speaking) setLastSpeaker(speaking.identity)
  }, [speaking])
  const speaker = view === "speaker" ? (cameras.find((t) => t.participant.identity === lastSpeaker) ?? cameras.find((t) => roleOf(t.participant) === "host")) : undefined
  const board = classroom.board !== "off" && !pinned
  const focus = board ? undefined : (pinned ?? screen ?? speaker)
  const others = focus ? tracks.filter((t) => !same(t, focus) && (t.source === Track.Source.Camera || t.publication)) : cameras

  // Hosts hear about raised hands.
  const raised = participants.filter((p) => p.attributes?.hand)
  const seen = useRef(new Set<string>())
  useEffect(() => {
    if (!host) return
    for (const p of raised) if (!p.isLocal && !seen.current.has(p.identity)) toast.show(`${p.name || "A learner"} raised their hand`)
    seen.current = new Set(raised.map((p) => p.identity))
  }, [host, raised, toast])

  // Recording starts by itself with the capture made as the host walked in. Everyone sees the REC badge while it runs.
  const recorder = useRef<ClassRecorder | null>(null)
  const recordingNow = participants.some((p) => p.attributes?.recording === "1")
  const [recording, setRecording] = useState(false)
  const gone = useRef(false)
  const record = async (display: MediaStream) => {
    try {
      if (!display.getAudioTracks().length) toast.show("Tab sound wasn't shared, so only your own voice will be in the recording.", { tone: "warning", duration: 8000 })
      recorder.current = await startClassRecording(room, pass.session.id, display, stageBox.current, () => {
        recorder.current = null
        setRecording(false)
        void localParticipant.setAttributes({ recording: "" }).catch(() => {})
      })
      if (gone.current) return saving.current(recorder.current.stop())
      setRecording(true)
      void localParticipant.setAttributes({ recording: "1" }).catch(() => {})
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't start recording.")
    }
  }
  const started = useRef(false)
  const connected = useConnectionState() === ConnectionState.Connected
  useEffect(() => {
    if (!capture || !connected || started.current) return
    started.current = true
    void record(capture)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [capture, connected])
  // Leaving, or being disconnected, finishes the recording. Its last piece goes out after this screen has closed.
  const saving = useRef(onSaving)
  saving.current = onSaving
  useEffect(() => {
    gone.current = false
    return () => {
      gone.current = true
      const r = recorder.current
      recorder.current = null
      if (r) saving.current(r.stop())
    }
  }, [])
  // Closing the tab stops the recording there and then.
  useEffect(() => {
    if (!recording) return
    const warn = (e: BeforeUnloadEvent) => e.preventDefault()
    window.addEventListener("beforeunload", warn)
    return () => window.removeEventListener("beforeunload", warn)
  }, [recording])
  // Give the recording a moment to start, and a co-host's badge a moment to arrive, before saying anything.
  const [settled, setSettled] = useState(false)
  useEffect(() => {
    const t = window.setTimeout(() => setSettled(true), 6000)
    return () => window.clearTimeout(t)
  }, [])

  // Hosts see who is waiting outside.
  const [outside, setOutside] = useState<Waiting[]>([])
  const known = useRef(new Set<string>())
  useEffect(() => {
    if (!host || !classroom.waiting_room) return setOutside([])
    const check = () => void api.get<{ waiting: Waiting[] }>(`/sessions/${pass.session.id}/live-room/waiting`, { bypassCache: true }).then((r) => {
      for (const w of r.waiting) if (!known.current.has(w.id)) toast.show(`${w.name} is waiting to join`)
      known.current = new Set(r.waiting.map((w) => w.id))
      setOutside(r.waiting)
    }).catch(() => {})
    check()
    const timer = window.setInterval(check, 5000)
    return () => window.clearInterval(timer)
  }, [host, classroom.waiting_room, pass.session.id, toast])
  const letIn = (admit: boolean, user?: string) => void api.post<{ waiting: Waiting[] }>(`/sessions/${pass.session.id}/live-room/waiting`, { admit, user_id: user }).then((r) => setOutside(r.waiting)).catch((e) => toast.error(e instanceof Error ? e.message : "That didn't work. Try again."))

  const myHand = Boolean(localParticipant.attributes?.hand)
  // Through the API: learners can't change their own attributes (or name) in the room.
  const askToPresent = () => {
    toast.show("The host has to let you share your screen. Your hand is up so they know you're asking.")
    if (!myHand) toggleHand()
  }
  const toggleHand = () => void api.post(`/sessions/${pass.session.id}/live-room/hand`, { raised: !myHand }).catch(() => toast.error("Couldn't raise your hand. Try again."))

  const endForAll = async () => {
    if (!window.confirm("End the class for everyone? Everyone will be disconnected.")) return
    try {
      await api.post(`/sessions/${pass.session.id}/live-room/moderate`, { action: "end" })
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't end the class.")
    }
  }

  const now = useNow()

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div className="flex min-h-0 flex-1 gap-3 px-2 pt-2 sm:px-4 sm:pt-4">
        <main ref={stageBox} className="qlive-stage relative min-w-0 flex-1">
          {board ? (
            <div className="flex h-full flex-col gap-3">
              <Whiteboard sessionId={pass.session.id} classroom={classroom} me={me} host={host} />
              {/* A row of faces under the board; a shared screen waits there too. */}
              <div className="qlive-strip">{[...(screen ? [screen] : []), ...cameras].slice(0, 12).map((t) => <ParticipantTile key={`${t.participant.identity}:${t.source}`} trackRef={t} />)}</div>
            </div>
          ) : focus ? (
            <FocusLayoutContainer className="h-full">
              <CarouselLayout tracks={others}>
                <ParticipantTile />
              </CarouselLayout>
              <FocusLayout trackRef={focus} />
            </FocusLayoutContainer>
          ) : (
            <GridLayout tracks={cameras} className="h-full">
              <ParticipantTile />
            </GridLayout>
          )}

          {/* Status floats over the stage instead of taking a bar of its own. */}
          <div className="pointer-events-none absolute left-3 top-3 z-10 flex flex-wrap items-center gap-2">
            <span className="qlive-chip">
              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-red-500" aria-hidden="true" />
              Live <span className="tabular-nums text-white/70">{elapsedLabel(now, pass.session.starts_at, pass.session.timezone)}</span>
            </span>
            {recordingNow && (
              <span className="qlive-chip" title="This class is being recorded">
                <Circle className="h-2.5 w-2.5 fill-red-500 text-red-500" aria-hidden="true" /> REC
              </span>
            )}
            {host && raised.length > 0 && (
              <span className="qlive-chip text-amber-200">
                <Hand className="h-3.5 w-3.5" aria-hidden="true" /> {raised.length} raised
              </span>
            )}
          </div>
          <ReactionStream reactions={reactions} />
          <StartAudio label="Click to hear the class" className="qlive-start-audio" />
        </main>

        {panel && (
          <aside className={cn("qlive-panel absolute inset-2 z-20 flex flex-col sm:static sm:inset-auto sm:shrink-0", panel === "code" ? "sm:w-[min(520px,48vw)]" : "sm:w-[360px]")} aria-label={PANEL_TITLES[panel]}>
            <div className="flex items-center justify-between px-5 pb-2 pt-4">
              <p className="text-[15px] font-medium text-white">{PANEL_TITLES[panel]}</p>
              <button type="button" aria-label="Close panel" onClick={() => setPanel(null)} className="qlive-icon-btn h-9 w-9 rounded-full">
                <X className="h-5 w-5" />
              </button>
            </div>
            {panel === "chat" && <ClassChat sessionId={pass.session.id} classroom={classroom} recipients={recipients} me={me} host={host} onWriteCode={() => { setOpened(null); setPanel("code") }} onOpenCode={(m) => void openCode(m)} />}
            {panel === "polls" && <Polls sessionId={pass.session.id} classroom={classroom} host={host} />}
            {panel === "code" && <CodeSandbox key={opened?.id ?? "mine"} sessionId={pass.session.id} classroom={classroom} draft={opened ?? myCode} onChange={opened ? setOpened : setMyCode} onBack={opened ? () => setOpened(null) : undefined} recipients={recipients} />}
            {panel === "people" && (
              <>
                {outside.length > 0 && <WaitingList people={outside} onAnswer={letIn} />}
                <p className="px-5 pb-2 text-[11px] font-medium uppercase tracking-wider text-white/45">In class · {participants.length}</p>
                <People participants={participants} pass={pass} />
              </>
            )}
          </aside>
        )}
      </div>

      {host && settled && !recordingNow && !recording && (
        <div role="status" className="mx-2 mt-2 flex flex-wrap items-center justify-center gap-3 rounded-xl bg-amber-400/15 px-4 py-2 text-sm text-amber-100 sm:mx-4">
          {canRecord() ? (
            <>
              This class isn't being recorded.
              <Button size="sm" onClick={() => void captureTab().then(record, () => {})}>Allow recording</Button>
            </>
          ) : (
            "This browser can't record the class. Use Chrome or Edge on a computer."
          )}
        </div>
      )}

      <footer className="flex flex-wrap items-center justify-center gap-2 px-3 py-3 md:grid md:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] md:px-5 md:py-4">
        <div className="hidden min-w-0 items-center gap-3 text-[15px] text-white md:flex">
          <span className="tabular-nums">{formatTime(now, pass.session.timezone)}</span>
          <span className="h-4 w-px bg-white/25" aria-hidden="true" />
          <span className="truncate font-medium" title={pass.session.title}>{pass.session.title}</span>
        </div>

        <div className="flex items-center gap-2 sm:gap-3 md:col-start-2">
          <MediaToggle source={Track.Source.Microphone} on={Mic} off={MicOff} label={(on) => (on ? "Turn off microphone" : "Turn on microphone")} />
          <MediaToggle source={Track.Source.Camera} on={Video} off={VideoOff} label={(on) => (on ? "Turn off camera" : "Turn on camera")} />
          {canShare && (
            <MediaToggle
              className="qlive-wide"
              source={Track.Source.ScreenShare}
              on={MonitorUp}
              off={MonitorUp}
              label={(on) => (on ? "Stop presenting" : "Present your screen")}
              captureOptions={{ audio: true, selfBrowserSurface: "exclude" }}
            />
          )}
          {!canShare && (
            <button type="button" onClick={askToPresent} className="qlive-btn qlive-wide" aria-label="Ask to share your screen" title="Ask to share your screen">
              <MonitorUp className="h-5 w-5" aria-hidden="true" />
            </button>
          )}
          <ReactionsButton onReact={react} />
          <button type="button" aria-pressed={myHand} onClick={toggleHand} className="qlive-btn" aria-label={myHand ? "Lower hand" : "Raise hand"} title={myHand ? "Lower hand" : "Raise hand"}>
            <Hand className="h-5 w-5" aria-hidden="true" />
          </button>
          <ClassMenu pass={pass} classroom={classroom} view={view} onView={setView} />
          <LeaveButton host={host} onLeave={() => void room.disconnect()} onEndForAll={() => void endForAll()} />
        </div>

        <div className="flex items-center justify-end gap-1 md:col-start-3">
          <button type="button" aria-pressed={panel === "code"} onClick={() => setPanel(panel === "code" ? null : "code")} className="qlive-side-btn" aria-label="Code" title="Write, run and share code">
            <Code2 className="h-5 w-5" aria-hidden="true" />
          </button>
          <button type="button" aria-pressed={panel === "polls"} onClick={() => setPanel(panel === "polls" ? null : "polls")} className="qlive-side-btn" aria-label={unanswered ? "Polls, one to answer" : "Polls"} title="Polls">
            <BarChart3 className="h-5 w-5" aria-hidden="true" />
            {unanswered && panel !== "polls" && <span className="qlive-dot bg-[var(--lk-accent-bg)]" aria-hidden="true" />}
          </button>
          <button
            type="button"
            aria-pressed={panel === "people"}
            onClick={() => setPanel(panel === "people" ? null : "people")}
            className="qlive-side-btn"
            aria-label={`People (${participants.length})${outside.length ? `, ${outside.length} waiting` : ""}`}
            title="People"
          >
            <Users className="h-5 w-5" aria-hidden="true" />
            <span className="qlive-count">{participants.length}</span>
            {host && raised.length + outside.length > 0 && <span className="qlive-dot bg-amber-400" aria-hidden="true" />}
          </button>
          <button
            type="button"
            aria-pressed={panel === "chat"}
            onClick={() => setPanel(panel === "chat" ? null : "chat")}
            className="qlive-side-btn"
            aria-label={unread ? `Chat, ${unread} unread` : "Chat"}
            title="Chat"
          >
            <MessageSquare className="h-5 w-5" aria-hidden="true" />
            {unread > 0 && panel !== "chat" && <span className="qlive-dot bg-[var(--lk-accent-bg)]" aria-hidden="true" />}
          </button>
        </div>
      </footer>
    </div>
  )
}

/** Mic, camera or screen share. Lucide icons instead of LiveKit's, whose artwork sits off centre in a round button. */
function MediaToggle({ source, on, off, label, captureOptions, className }: {
  source: Track.Source.Microphone | Track.Source.Camera | Track.Source.ScreenShare
  on: LucideIcon
  off: LucideIcon
  label: (enabled: boolean) => string
  captureOptions?: ScreenShareCaptureOptions
  className?: string
}) {
  const { buttonProps, enabled } = useTrackToggle({ source, captureOptions } as Parameters<typeof useTrackToggle>[0])
  const Icon = enabled ? on : off
  return (
    <button {...buttonProps} className={cn(buttonProps.className, "qlive-btn", className)} aria-label={label(enabled)} title={label(enabled)}>
      <Icon aria-hidden="true" />
    </button>
  )
}

/** Hang up. Hosts choose between leaving (the class goes on) and ending it for everyone. */
function LeaveButton({ host, onLeave, onEndForAll }: { host: boolean; onLeave: () => void; onEndForAll: () => void }) {
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const close = (e: PointerEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !box.current?.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener("pointerdown", close)
    document.addEventListener("keydown", close)
    return () => {
      document.removeEventListener("pointerdown", close)
      document.removeEventListener("keydown", close)
    }
  }, [open])
  return (
    <div ref={box} className="relative">
      <button
        type="button"
        onClick={() => (host ? setOpen((v) => !v) : onLeave())}
        className="qlive-hangup"
        aria-label={host ? "Leave or end the class" : "Leave class"}
        aria-haspopup={host ? "menu" : undefined}
        aria-expanded={host ? open : undefined}
        title="Leave"
      >
        <PhoneOff className="h-5 w-5" aria-hidden="true" />
      </button>
      {open && (
        <div role="menu" className="qlive-menu absolute bottom-full left-1/2 mb-3 w-64 -translate-x-1/2">
          <button type="button" role="menuitem" onClick={onLeave} className="qlive-menu-item">
            <span className="font-medium">Leave class</span>
            <span className="text-[12px] text-white/55">The class keeps going without you</span>
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setOpen(false)
              onEndForAll()
            }}
            className="qlive-menu-item text-red-300"
          >
            <span className="flex items-center gap-2 font-medium">
              <Power className="h-4 w-4" aria-hidden="true" /> End class for everyone
            </span>
            <span className="text-[12px] text-white/55">Everyone is disconnected</span>
          </button>
        </div>
      )}
    </div>
  )
}

function useNow(ms = 1000) {
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), ms)
    return () => window.clearInterval(t)
  }, [ms])
  return now
}

/** Time since the scheduled start (or when it starts, before then). */
function elapsedLabel(now: number, startsAt: string, timezone: string) {
  const started = Date.parse(startsAt)
  if (now < started) return `starts ${formatTime(started, timezone)}`
  const s = Math.floor((now - started) / 1000)
  const h = Math.floor(s / 3600)
  return `${h ? `${h}:` : ""}${String(Math.floor((s % 3600) / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`
}

interface Waiting { id: string; name: string }

function WaitingList({ people, onAnswer }: { people: Waiting[]; onAnswer: (admit: boolean, user?: string) => void }) {
  return (
    <section className="mx-4 mb-4 rounded-xl bg-white/5 p-3" aria-label="Waiting to join">
      <div className="mb-1 flex items-center justify-between">
        <p className="text-[11px] font-medium uppercase tracking-wider text-white/45">Waiting · {people.length}</p>
        {people.length > 1 && <Button size="sm" variant="ghost" className="text-white hover:bg-white/10" onClick={() => onAnswer(true)}>Let everyone in</Button>}
      </div>
      <ul>
        {people.map((w) => (
          <li key={w.id} className="flex items-center gap-1 py-1 text-sm text-white">
            <span className="min-w-0 flex-1 truncate">{w.name}</span>
            <button type="button" className="qlive-icon-btn text-emerald-300" aria-label={`Let ${w.name} in`} title="Let in" onClick={() => onAnswer(true, w.id)}><Check className="h-4 w-4" /></button>
            <button type="button" className="qlive-icon-btn hover:text-red-300" aria-label={`Turn ${w.name} away`} title="Turn away" onClick={() => onAnswer(false, w.id)}><X className="h-4 w-4" /></button>
          </li>
        ))}
      </ul>
    </section>
  )
}

function People({ participants, pass }: { participants: Participant[]; pass: RoomPass }) {
  const toast = useToast()
  const host = pass.role === "host"
  const [busy, setBusy] = useState<string | null>(null)
  // Raised hands first (oldest first), then hosts, then everyone else by name.
  const sorted = [...participants].sort((a, b) => {
    const ha = Number(a.attributes?.hand || 0), hb = Number(b.attributes?.hand || 0)
    if (ha || hb) return (ha || Infinity) - (hb || Infinity)
    const ra = roleOf(a) === "host" ? 0 : 1, rb = roleOf(b) === "host" ? 0 : 1
    return ra - rb || (a.name ?? "").localeCompare(b.name ?? "")
  })
  const moderate = async (p: Participant, body: Record<string, unknown>, done: string) => {
    setBusy(p.identity)
    try {
      await api.post(`/sessions/${pass.session.id}/live-room/moderate`, { identity: p.identity, ...body })
      toast.success(done)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "That didn't work. Try again.")
    } finally {
      setBusy(null)
    }
  }
  return (
    <ul className="min-h-0 flex-1 divide-y divide-white/5 overflow-y-auto">
      {sorted.map((p) => {
        const mic = p.getTrackPublication(Track.Source.Microphone)
        const presenting = Boolean(p.permissions?.canPublishSources?.includes(SCREEN_SHARE_SOURCE))
        const isHost = roleOf(p) === "host"
        const hand = Boolean(p.attributes?.hand)
        return (
          <li key={p.identity} className="flex items-center gap-3 px-4 py-2.5">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-white/10 text-xs font-semibold text-white">
              {(p.name || "?").split(/\s+/).map((w) => w[0]).join("").slice(0, 2).toUpperCase()}
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm text-white">
                {p.name || "Guest"}
                {p.isLocal && <span className="text-white/50"> (you)</span>}
              </p>
              <p className="text-[11px] text-white/50">{isHost ? "Host" : presenting ? "Can present" : "Learner"}</p>
            </div>
            {hand && (
              <span className="text-amber-300" title="Hand raised">
                <Hand className="h-4 w-4" aria-label="Hand raised" />
              </span>
            )}
            {!mic || mic.isMuted ? <MicOff className="h-4 w-4 text-white/40" aria-label="Muted" /> : <span className="h-2 w-2 rounded-full bg-emerald-400" aria-label="Mic on" />}
            {host && !p.isLocal && !isHost && (
              <div className="flex shrink-0 items-center gap-0.5">
                {hand && (
                  <button type="button" disabled={busy === p.identity} title="Lower hand" onClick={() => void moderate(p, { action: "lower_hand" }, `Lowered ${p.name}'s hand`)} className="qlive-icon-btn">
                    <Hand className="h-3.5 w-3.5" />
                  </button>
                )}
                {mic && !mic.isMuted && (
                  <button type="button" disabled={busy === p.identity} title="Mute" onClick={() => void moderate(p, { action: "mute", trackSid: mic.trackSid }, `Muted ${p.name}`)} className="qlive-icon-btn">
                    <MicOff className="h-3.5 w-3.5" />
                  </button>
                )}
                <button
                  type="button"
                  disabled={busy === p.identity}
                  title={presenting ? "Stop letting them present" : "Let them share their screen"}
                  onClick={() => void moderate(p, { action: "present", allow: !presenting }, presenting ? `${p.name} can no longer present` : `${p.name} can now share their screen`)}
                  className={cn("qlive-icon-btn", presenting && "text-[var(--lk-accent-bg)]")}
                >
                  <MonitorUp className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  disabled={busy === p.identity}
                  title="Remove from class"
                  onClick={() => window.confirm(`Remove ${p.name} from this class?`) && void moderate(p, { action: "remove" }, `Removed ${p.name}`)}
                  className="qlive-icon-btn hover:text-red-300"
                >
                  <UserMinus className="h-3.5 w-3.5" />
                </button>
              </div>
            )}
          </li>
        )
      })}
    </ul>
  )
}
