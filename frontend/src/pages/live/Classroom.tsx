import { useEffect, useMemo, useRef, useState } from "react"
import {
  CarouselLayout,
  Chat,
  ConnectionStateToast,
  FocusLayout,
  FocusLayoutContainer,
  GridLayout,
  LayoutContextProvider,
  LiveKitRoom,
  ParticipantTile,
  RoomAudioRenderer,
  StartAudio,
  TrackToggle,
  useLocalParticipant,
  useLocalParticipantPermissions,
  useParticipants,
  useRoomContext,
  useTracks,
  type LocalUserChoices,
} from "@livekit/components-react"
import { DisconnectReason, RoomEvent, Track, VideoPresets, type Participant } from "livekit-client"
import { Circle, Hand, MessageSquare, MicOff, MonitorUp, PhoneOff, Power, Radio, Square, UserMinus, Users, X } from "lucide-react"
import { api } from "@/lib/api"
import { cn } from "@/lib/utils"
import { useToast } from "@/components/ui/toast"
import type { RoomPass } from "./QuantumLiveRoom"
import { startClassRecording, type ClassRecorder } from "./recorder"

/** LiveKit's protocol number for screen sharing in a participant's publish permissions. */
const SCREEN_SHARE_SOURCE = 3

export default function Classroom({ pass, choices, onLeft, onRecording }: { pass: RoomPass; choices: LocalUserChoices; onLeft: (reason?: DisconnectReason) => void; onRecording: (file: Blob) => void }) {
  const options = useMemo(
    () => ({
      adaptiveStream: true,
      dynacast: true,
      videoCaptureDefaults: { resolution: VideoPresets.h720.resolution, deviceId: choices.videoDeviceId || undefined },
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
  const [unread, setUnread] = useState(0)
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

  // Unread chat badge while the chat panel is closed.
  useEffect(() => {
    const onData = (_: Uint8Array, __?: Participant, ___?: unknown, topic?: string) => {
      if (topic === "lk-chat-topic" && panel !== "chat") setUnread((n) => n + 1)
    }
    const onChat = () => panel !== "chat" && setUnread((n) => n + 1)
    room.on(RoomEvent.DataReceived, onData)
    room.on(RoomEvent.ChatMessage, onChat)
    return () => {
      room.off(RoomEvent.DataReceived, onData)
      room.off(RoomEvent.ChatMessage, onChat)
    }
  }, [room, panel])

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
  const toggleHand = () => void localParticipant.setAttributes({ hand: myHand ? "" : String(Date.now()) }).catch(() => toast.error("Couldn't raise your hand. Try again."))

  const endForAll = async () => {
    if (!window.confirm("End the class for everyone? Everyone will be disconnected.")) return
    await stopRecording()
    try {
      await api.post(`/sessions/${pass.session.id}/live-room/moderate`, { action: "end" })
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't end the class.")
    }
  }

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <TopBar pass={pass} count={participants.length} raised={raised.length} recording={recordingNow} onEnd={host ? endForAll : undefined} />

      <div className="flex min-h-0 flex-1">
        <main className="qlive-stage relative min-w-0 flex-1 p-2 sm:p-3">
          {screen ? (
            <FocusLayoutContainer className="h-full">
              <CarouselLayout tracks={cameras}>
                <ParticipantTile />
              </CarouselLayout>
              <FocusLayout trackRef={screen} />
            </FocusLayoutContainer>
          ) : (
            <GridLayout tracks={cameras} className="h-full">
              <ParticipantTile />
            </GridLayout>
          )}
          <StartAudio label="Click to hear the class" className="qlive-start-audio" />
        </main>

        {panel && (
          <aside className="qlive-panel absolute inset-0 z-20 flex flex-col sm:static sm:w-[340px] sm:shrink-0" aria-label={panel === "chat" ? "Class chat" : "People in class"}>
            <div className="flex items-center justify-between border-b border-white/10 px-4 py-3">
              <p className="text-sm font-semibold text-white">{panel === "chat" ? "Class chat" : `People (${participants.length})`}</p>
              <button type="button" aria-label="Close panel" onClick={() => setPanel(null)} className="rounded-md p-1 text-white/70 hover:bg-white/10 hover:text-white">
                <X className="h-4 w-4" />
              </button>
            </div>
            {panel === "chat" ? <Chat /> : <People participants={participants} pass={pass} />}
          </aside>
        )}
      </div>

      <footer className="qlive-controls flex items-center justify-center gap-2 px-3 py-3">
        <TrackToggle source={Track.Source.Microphone} className="qlive-ctrl" showIcon>
          <span className="hidden md:inline">Mic</span>
        </TrackToggle>
        <TrackToggle source={Track.Source.Camera} className="qlive-ctrl" showIcon>
          <span className="hidden md:inline">Camera</span>
        </TrackToggle>
        {canShare && (
          <TrackToggle source={Track.Source.ScreenShare} className="qlive-ctrl" showIcon captureOptions={{ audio: true, selfBrowserSurface: "exclude" }}>
            <span className="hidden md:inline">Share screen</span>
          </TrackToggle>
        )}
        {host && (
          <button
            type="button"
            aria-pressed={recordingSince !== null}
            onClick={() => void (recordingSince ? stopRecording() : startRecording())}
            className={cn("qlive-ctrl", recordingSince !== null && "qlive-ctrl-rec")}
            title={recordingSince ? "Stop recording" : "Record this class (choose this tab, with tab audio)"}
          >
            {recordingSince !== null ? <Square className="h-3.5 w-3.5 fill-current" aria-hidden="true" /> : <Circle className="h-4 w-4 fill-red-500 text-red-500" aria-hidden="true" />}
            <span className="hidden md:inline">{recordingSince !== null ? <>Stop <RecordingClock since={recordingSince} /></> : "Record"}</span>
          </button>
        )}
        {!host && (
          <button type="button" aria-pressed={myHand} onClick={toggleHand} className={cn("qlive-ctrl", myHand && "qlive-ctrl-on")}>
            <Hand className="h-4 w-4" aria-hidden="true" />
            <span className="hidden md:inline">{myHand ? "Lower hand" : "Raise hand"}</span>
          </button>
        )}
        <span className="mx-1 hidden h-6 w-px bg-white/15 sm:block" aria-hidden="true" />
        <button
          type="button"
          aria-pressed={panel === "chat"}
          onClick={() => {
            setPanel(panel === "chat" ? null : "chat")
            setUnread(0)
          }}
          className={cn("qlive-ctrl relative", panel === "chat" && "qlive-ctrl-on")}
        >
          <MessageSquare className="h-4 w-4" aria-hidden="true" />
          <span className="hidden md:inline">Chat</span>
          {unread > 0 && panel !== "chat" && <span className="qlive-badge">{unread > 9 ? "9+" : unread}</span>}
        </button>
        <button type="button" aria-pressed={panel === "people"} onClick={() => setPanel(panel === "people" ? null : "people")} className={cn("qlive-ctrl relative", panel === "people" && "qlive-ctrl-on")}>
          <Users className="h-4 w-4" aria-hidden="true" />
          <span className="hidden md:inline">People</span>
          {host && raised.length > 0 && <span className="qlive-badge qlive-badge-warn">{raised.length}</span>}
        </button>
        <button type="button" onClick={() => void room.disconnect()} className="qlive-ctrl qlive-ctrl-leave">
          <PhoneOff className="h-4 w-4" aria-hidden="true" />
          <span className="hidden md:inline">Leave</span>
        </button>
      </footer>
    </div>
  )
}

function RecordingClock({ since }: { since: number }) {
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(t)
  }, [])
  const s = Math.max(0, Math.floor((now - since) / 1000))
  return <span className="tabular-nums">{`${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`}</span>
}

function TopBar({ pass, count, raised, recording, onEnd }: { pass: RoomPass; count: number; raised: number; recording: boolean; onEnd?: () => void }) {
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(t)
  }, [])
  const started = Date.parse(pass.session.starts_at)
  const elapsed = Math.max(0, Math.floor((now - started) / 1000))
  const clock = now >= started ? `${Math.floor(elapsed / 3600) ? `${Math.floor(elapsed / 3600)}:` : ""}${String(Math.floor((elapsed % 3600) / 60)).padStart(2, "0")}:${String(elapsed % 60).padStart(2, "0")}` : `Starts ${new Date(started).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`
  return (
    <header className="qlive-topbar flex items-center gap-3 px-3 py-2.5 sm:px-4">
      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--lk-accent-bg)] text-white" title="QuantumLive">
        <Radio className="h-4 w-4" aria-hidden="true" />
      </span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-semibold text-white">{pass.session.title}</p>
        <p className="truncate text-[11px] text-white/60">{pass.session.batch_name} · QuantumLive</p>
      </div>
      {recording && (
        <span className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-2.5 py-1 text-[11px] font-semibold text-white ring-1 ring-white/20" title="This class is being recorded">
          <Circle className="h-2.5 w-2.5 animate-pulse fill-red-500 text-red-500" aria-hidden="true" /> REC
        </span>
      )}
      <span className="inline-flex items-center gap-1.5 rounded-full bg-red-500/15 px-2.5 py-1 text-[11px] font-semibold text-red-300 ring-1 ring-red-400/30">
        <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-red-400" aria-hidden="true" />
        LIVE <span className="tabular-nums text-red-200/90">{clock}</span>
      </span>
      <span className="hidden items-center gap-1 text-caption text-white/70 sm:inline-flex">
        <Users className="h-3.5 w-3.5" aria-hidden="true" /> {count}
        {raised > 0 && onEnd && (
          <span className="ml-2 inline-flex items-center gap-1 text-amber-300">
            <Hand className="h-3.5 w-3.5" aria-hidden="true" /> {raised}
          </span>
        )}
      </span>
      {onEnd && (
        <button type="button" onClick={onEnd} className="qlive-end inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-caption font-semibold">
          <Power className="h-3.5 w-3.5" aria-hidden="true" /> <span className="hidden sm:inline">End for all</span>
        </button>
      )}
    </header>
  )
}

function People({ participants, pass }: { participants: Participant[]; pass: RoomPass }) {
  const toast = useToast()
  const host = pass.role === "host"
  const [busy, setBusy] = useState<string | null>(null)
  const roleOf = (p: Participant) => {
    try {
      return (JSON.parse(p.metadata || "{}") as { role?: string }).role
    } catch {
      return undefined
    }
  }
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
