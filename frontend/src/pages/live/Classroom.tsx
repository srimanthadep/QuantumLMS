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
  useLocalParticipant,
  useChat,
  useLocalParticipantPermissions,
  useParticipants,
  usePinnedTracks,
  useRoomContext,
  useTrackToggle,
  useTracks,
  type LocalUserChoices,
} from "@livekit/components-react"
import { DisconnectReason, RoomEvent, Track, VideoPresets, type Participant, type Room, type ScreenShareCaptureOptions } from "livekit-client"
import { Circle, Hand, Lock, MessageSquare, Mic, MicOff, MonitorUp, PhoneOff, Power, Square, UserMinus, Users, Video, VideoOff, X, type LucideIcon } from "lucide-react"
import { api } from "@/lib/api"
import { cn } from "@/lib/utils"
import { useToast } from "@/components/ui/toast"
import { CustomSelect } from "@/components/ui/select"
import type { RoomPass } from "./QuantumLiveRoom"
import { startClassRecording, type ClassRecorder } from "./recorder"

/** LiveKit's protocol number for screen sharing in a participant's publish permissions. */
const SCREEN_SHARE_SOURCE = 3
/** Private messages: LiveKit routes these only to the named recipient. */
const DM_TOPIC = "qlive-dm"

function roleOf(p: Participant) {
  try {
    return (JSON.parse(p.metadata || "{}") as { role?: string }).role
  } catch {
    return undefined
  }
}

export default function Classroom({ pass, choices, onLeft, onRecording }: { pass: RoomPass; choices: LocalUserChoices; onLeft: (reason?: DisconnectReason) => void; onRecording: (file: Blob) => void }) {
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
        <Stage pass={pass} onRecording={onRecording} />
      </LayoutContextProvider>
      <RoomAudioRenderer />
      <ConnectionStateToast />
    </LiveKitRoom>
  )
}

type Panel = "chat" | "people" | null

function Stage({ pass, onRecording }: { pass: RoomPass; onRecording: (file: Blob) => void }) {
  const room = useRoomContext()
  const toast = useToast()
  const host = pass.role === "host"
  const { localParticipant } = useLocalParticipant()
  const permissions = useLocalParticipantPermissions()
  const participants = useParticipants()
  const [panel, setPanel] = useState<Panel>(null)
  const chat = useClassChat(room)
  // Unread messages while the chat panel is closed. The history lives here, so closing the panel keeps it.
  const incoming = chat.messages.filter((m) => !m.mine).length
  const [readCount, setReadCount] = useState(0)
  useEffect(() => {
    if (panel === "chat") setReadCount(incoming)
  }, [panel, incoming])
  const unread = panel === "chat" ? 0 : incoming - readCount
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
  const focus = pinned ?? screen
  const others = focus ? tracks.filter((t) => !same(t, focus) && (t.source === Track.Source.Camera || t.publication)) : cameras

  // Hosts hear about raised hands.
  const raised = participants.filter((p) => p.attributes?.hand)
  const seen = useRef(new Set<string>())
  useEffect(() => {
    if (!host) return
    for (const p of raised) if (!seen.current.has(p.identity)) toast.show(`${p.name || "A learner"} raised their hand`)
    seen.current = new Set(raised.map((p) => p.identity))
  }, [host, raised, toast])

  // Recording (host only). Everyone sees the REC badge while it runs.
  const recorder = useRef<ClassRecorder | null>(null)
  const [recordingSince, setRecordingSince] = useState<number | null>(null)
  const recordingNow = participants.some((p) => p.attributes?.recording === "1")
  // Leaving (or being disconnected) while recording still keeps the file.
  const keep = useRef(onRecording)
  keep.current = onRecording
  useEffect(
    () => () => {
      const r = recorder.current
      recorder.current = null
      if (r) void r.stop().then((file) => file.size && keep.current(file))
    },
    [],
  )
  // The recording lives in memory: closing or reloading the tab mid-recording would lose it.
  useEffect(() => {
    if (recordingSince === null) return
    const warn = (e: BeforeUnloadEvent) => e.preventDefault()
    window.addEventListener("beforeunload", warn)
    return () => window.removeEventListener("beforeunload", warn)
  }, [recordingSince])
  const stopRecording = async () => {
    const r = recorder.current
    if (!r) return
    recorder.current = null
    setRecordingSince(null)
    void localParticipant.setAttributes({ recording: "" }).catch(() => {})
    const file = await r.stop()
    if (file.size) {
      onRecording(file)
      toast.success("Recording saved. It uploads to Recordings when the class ends.")
    }
  }
  const startRecording = async () => {
    try {
      const r = await startClassRecording(room)
      recorder.current = r
      r.onEnded(() => void stopRecording())
      setRecordingSince(Date.now())
      void localParticipant.setAttributes({ recording: "1" }).catch(() => {})
    } catch (e) {
      if ((e as Error)?.name !== "NotAllowedError") toast.error(e instanceof Error ? e.message : "Couldn't start recording.")
    }
  }

  const myHand = Boolean(localParticipant.attributes?.hand)
  // Through the API: learners can't change their own attributes (or name) in the room.
  const askToPresent = () => {
    toast.show("The host has to let you share your screen. Your hand is up so they know you're asking.")
    if (!myHand) toggleHand()
  }
  const toggleHand = () => void api.post(`/sessions/${pass.session.id}/live-room/hand`, { raised: !myHand }).catch(() => toast.error("Couldn't raise your hand. Try again."))

  const endForAll = async () => {
    if (!window.confirm("End the class for everyone? Everyone will be disconnected.")) return
    await stopRecording()
    try {
      await api.post(`/sessions/${pass.session.id}/live-room/moderate`, { action: "end" })
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't end the class.")
    }
  }

  const now = useNow()
  const recording = recordingSince !== null

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div className="flex min-h-0 flex-1 gap-3 px-2 pt-2 sm:px-4 sm:pt-4">
        <main className="qlive-stage relative min-w-0 flex-1">
          {focus ? (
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
              Live <span className="tabular-nums text-white/70">{elapsedLabel(now, pass.session.starts_at)}</span>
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
          <StartAudio label="Click to hear the class" className="qlive-start-audio" />
        </main>

        {panel && (
          <aside className="qlive-panel absolute inset-2 z-20 flex flex-col sm:static sm:inset-auto sm:w-[360px] sm:shrink-0" aria-label={panel === "chat" ? "Class chat" : "People in class"}>
            <div className="flex items-center justify-between px-5 pb-2 pt-4">
              <p className="text-[15px] font-medium text-white">{panel === "chat" ? "In-call messages" : "People"}</p>
              <button type="button" aria-label="Close panel" onClick={() => setPanel(null)} className="qlive-icon-btn h-9 w-9 rounded-full">
                <X className="h-5 w-5" />
              </button>
            </div>
            {panel === "people" && <p className="px-5 pb-2 text-[11px] font-medium uppercase tracking-wider text-white/45">In class · {participants.length}</p>}
            {panel === "chat" ? <ClassChat chat={chat} participants={participants} host={host} /> : <People participants={participants} pass={pass} />}
          </aside>
        )}
      </div>

      <footer className="flex flex-wrap items-center justify-center gap-2 px-3 py-3 md:grid md:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] md:px-5 md:py-4">
        <div className="hidden min-w-0 items-center gap-3 text-[15px] text-white md:flex">
          <span className="tabular-nums">{new Date(now).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}</span>
          <span className="h-4 w-px bg-white/25" aria-hidden="true" />
          <span className="truncate font-medium" title={pass.session.title}>{pass.session.title}</span>
        </div>

        <div className="flex items-center gap-2 sm:gap-3 md:col-start-2">
          <MediaToggle source={Track.Source.Microphone} on={Mic} off={MicOff} label={(on) => (on ? "Turn off microphone" : "Turn on microphone")} />
          <MediaToggle source={Track.Source.Camera} on={Video} off={VideoOff} label={(on) => (on ? "Turn off camera" : "Turn on camera")} />
          {canShare && (
            <MediaToggle
              source={Track.Source.ScreenShare}
              on={MonitorUp}
              off={MonitorUp}
              label={(on) => (on ? "Stop presenting" : "Present your screen")}
              captureOptions={{ audio: true, selfBrowserSurface: "exclude" }}
            />
          )}
          {!canShare && (
            <button type="button" onClick={askToPresent} className="qlive-btn" aria-label="Ask to share your screen" title="Ask to share your screen">
              <MonitorUp className="h-5 w-5" aria-hidden="true" />
            </button>
          )}
          {host && (
            <button
              type="button"
              aria-pressed={recording}
              onClick={() => void (recording ? stopRecording() : startRecording())}
              className={cn("qlive-btn", recording && "qlive-btn-rec w-auto px-4")}
              aria-label={recording ? "Stop recording" : "Record this class"}
              title={recording ? "Stop recording" : "Record this class (choose this tab, with tab audio)"}
            >
              {recording ? (
                <>
                  <Square className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
                  <RecordingClock since={recordingSince} />
                </>
              ) : (
                <Circle className="h-5 w-5 fill-red-500 text-red-500" aria-hidden="true" />
              )}
            </button>
          )}
          {!host && (
            <button type="button" aria-pressed={myHand} onClick={toggleHand} className="qlive-btn" aria-label={myHand ? "Lower hand" : "Raise hand"} title={myHand ? "Lower hand" : "Raise hand"}>
              <Hand className="h-5 w-5" aria-hidden="true" />
            </button>
          )}
          <LeaveButton host={host} onLeave={() => void room.disconnect()} onEndForAll={() => void endForAll()} />
        </div>

        <div className="flex items-center justify-end gap-1 md:col-start-3">
          <button
            type="button"
            aria-pressed={panel === "people"}
            onClick={() => setPanel(panel === "people" ? null : "people")}
            className="qlive-side-btn"
            aria-label={`People (${participants.length})`}
            title="People"
          >
            <Users className="h-5 w-5" aria-hidden="true" />
            <span className="qlive-count">{participants.length}</span>
            {host && raised.length > 0 && <span className="qlive-dot bg-amber-400" aria-hidden="true" />}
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
function MediaToggle({ source, on, off, label, captureOptions }: {
  source: Track.Source.Microphone | Track.Source.Camera | Track.Source.ScreenShare
  on: LucideIcon
  off: LucideIcon
  label: (enabled: boolean) => string
  captureOptions?: ScreenShareCaptureOptions
}) {
  const { buttonProps, enabled } = useTrackToggle({ source, captureOptions } as Parameters<typeof useTrackToggle>[0])
  const Icon = enabled ? on : off
  return (
    <button {...buttonProps} className={cn(buttonProps.className, "qlive-btn")} aria-label={label(enabled)} title={label(enabled)}>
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
function elapsedLabel(now: number, startsAt: string) {
  const started = Date.parse(startsAt)
  if (now < started) return `starts ${new Date(started).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`
  const s = Math.floor((now - started) / 1000)
  const h = Math.floor(s / 3600)
  return `${h ? `${h}:` : ""}${String(Math.floor((s % 3600) / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`
}

function RecordingClock({ since }: { since: number }) {
  const now = useNow()
  const s = Math.max(0, Math.floor((now - since) / 1000))
  return <span className="tabular-nums">{`${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`}</span>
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

interface ClassMessage {
  id: string
  at: number
  text: string
  from?: Participant
  mine: boolean
  /** Set for a private message: the other person. */
  privateWith?: string
}

/** Messages to everyone (LiveKit chat) and private ones, kept for as long as you are in the class. */
function useClassChat(room: Room) {
  const everyone = useChat()
  const [direct, setDirect] = useState<ClassMessage[]>([])
  useEffect(() => {
    room.registerTextStreamHandler(DM_TOPIC, async (reader, info) => {
      const text = await reader.readAll()
      const from = room.getParticipantByIdentity(info.identity)
      setDirect((list) => [...list, { id: reader.info.id, at: reader.info.timestamp, text, from, mine: false, privateWith: from?.name || "someone" }])
    })
    return () => room.unregisterTextStreamHandler(DM_TOPIC)
  }, [room])
  const messages = useMemo(
    () =>
      [
        ...everyone.chatMessages.map((m): ClassMessage => ({ id: m.id, at: m.timestamp, text: m.message, from: m.from, mine: Boolean(m.from?.isLocal) })),
        ...direct,
      ].sort((a, b) => a.at - b.at),
    [everyone.chatMessages, direct],
  )
  const send = async (text: string, to?: Participant) => {
    if (!to) return void (await everyone.send(text))
    const info = await room.localParticipant.sendText(text, { topic: DM_TOPIC, destinationIdentities: [to.identity] })
    setDirect((list) => [...list, { id: info.id, at: Date.now(), text, from: room.localParticipant, mine: true, privateWith: to.name || "them" }])
  }
  return { messages, send }
}

/** In-call messages. Learners can message everyone or a host privately; hosts can message anyone privately. */
function ClassChat({ chat, participants, host }: { chat: ReturnType<typeof useClassChat>; participants: Participant[]; host: boolean }) {
  const toast = useToast()
  const [draft, setDraft] = useState("")
  const [to, setTo] = useState("")
  const [sending, setSending] = useState(false)
  const list = useRef<HTMLUListElement>(null)
  const recipients = participants.filter((p) => !p.isLocal && (host || roleOf(p) === "host"))
  const recipient = recipients.find((p) => p.identity === to)
  useEffect(() => {
    list.current?.scrollTo({ top: list.current.scrollHeight })
  }, [chat.messages.length])
  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    const text = draft.trim()
    if (!text || sending) return
    setSending(true)
    try {
      await chat.send(text, recipient)
      setDraft("")
    } catch {
      toast.error("Couldn't send your message. Try again.")
    } finally {
      setSending(false)
    }
  }
  return (
    <div className="lk-chat">
      <ul ref={list} className="lk-chat-messages" aria-live="polite">
        {chat.messages.length === 0 && <li className="py-6 text-center text-sm text-white/45">No messages yet</li>}
        {chat.messages.map((m) => (
          <li key={m.id} className="lk-chat-entry" data-lk-message-origin={m.mine ? "local" : "remote"}>
            <span className="lk-meta-data">
              <strong className="lk-participant-name">{m.mine ? "You" : m.from?.name || "Someone"}</strong>
              {m.privateWith && (
                <span className="ml-1.5 inline-flex items-center gap-1 text-[11px] text-amber-200">
                  <Lock className="h-3 w-3" aria-hidden="true" /> {m.mine ? `Private to ${m.privateWith}` : "Private to you"}
                </span>
              )}
              <span className="lk-timestamp">{new Date(m.at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}</span>
            </span>
            <span className="lk-message-body">{m.text}</span>
          </li>
        ))}
      </ul>
      <form className="lk-chat-form flex-col items-stretch" onSubmit={(e) => void submit(e)}>
        {/* Only offered when there is someone to message privately; "Everyone" alone is no choice. */}
        {recipients.length > 0 && (
          <div className="dark flex items-center gap-2 text-[12px] text-white/60">
            To
            <CustomSelect
              value={recipient ? to : ""}
              onValueChange={setTo}
              aria-label="Send to"
              options={[{ value: "", label: "Everyone" }, ...recipients.map((p) => ({ value: p.identity, label: `${p.name || "Guest"} (private)` }))]}
              className="min-w-0 flex-1"
              triggerClassName="h-8 border-white/10 bg-white/5 text-[13px] shadow-none"
              contentClassName="dark"
            />
          </div>
        )}
        <div className="flex items-center gap-2">
          <input className="lk-form-control lk-chat-form-input min-w-0 flex-1" value={draft} onChange={(e) => setDraft(e.target.value)} maxLength={1000} placeholder={recipient ? `Message ${recipient.name || "them"} privately` : "Send a message to everyone"} aria-label="Message" />
          <button type="submit" className="lk-button lk-chat-form-button" disabled={!draft.trim() || sending}>
            Send
          </button>
        </div>
      </form>
    </div>
  )
}
