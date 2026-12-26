import { RoomEvent, Track, type LocalTrackPublication, type Room } from "livekit-client"
import { api, ApiError } from "@/lib/api"

/**
 * Records a QuantumLive class in the host's browser: the classroom tab (everyone's video, the shared screen, everyone's
 * voices) plus the host's own microphone, which a tab capture can't hear. Pieces go to the server every few seconds while the
 * class runs; when it ends the server turns them into a recording and asks an administrator to approve it.
 * shortcut: it depends on the host's tab staying open; for unattended classes, move to LiveKit Egress on the media server.
 */
export interface ClassRecorder {
  /** Stops and finishes sending. Resolves once every piece is on the server. */
  stop: () => Promise<void>
}

const PIECE_MS = 10_000
const MIME = ["video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/webm"].find((m) => typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported(m)) ?? "video/webm"

export const canRecord = () => typeof navigator !== "undefined" && Boolean(navigator.mediaDevices?.getDisplayMedia) && typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported("video/webm")

/** Asks to capture this tab. Browsers only allow it straight from a click. */
export function captureTab(): Promise<MediaStream> {
  return navigator.mediaDevices.getDisplayMedia({
    video: { frameRate: 30, displaySurface: "browser" },
    audio: true,
    // Chrome: offer "this tab" first and keep the capture on it.
    preferCurrentTab: true,
    selfBrowserSurface: "include",
    surfaceSwitching: "exclude",
    systemAudio: "exclude",
  } as DisplayMediaStreamOptions)
}

/** Keeps the recording to the stage, so chat, private messages and the people list are never in it. */
async function cropTo(track: MediaStreamTrack, stage: HTMLElement) {
  const { CropTarget } = window as unknown as { CropTarget?: { fromElement(e: HTMLElement): Promise<unknown> } }
  const crop = (track as unknown as { cropTo?: (t: unknown) => Promise<void> }).cropTo
  if (CropTarget && crop) await crop.call(track, await CropTarget.fromElement(stage)).catch(() => {})
}

export async function startClassRecording(room: Room, sessionId: string, display: MediaStream, stage: HTMLElement | null, onEnded: () => void): Promise<ClassRecorder> {
  const video = display.getVideoTracks()[0]
  let id: string
  try {
    id = (await api.post<{ id: string }>(`/sessions/${sessionId}/live-room/recording`, {})).id
  } catch (e) {
    display.getTracks().forEach((t) => t.stop())
    throw e
  }
  if (stage) await cropTo(video, stage)

  // One audio track: the tab's sound (everyone else) mixed with the host's microphone, which can be turned on later.
  const audio = new AudioContext()
  const mix = audio.createMediaStreamDestination()
  const tabAudio = display.getAudioTracks()[0]
  if (tabAudio) audio.createMediaStreamSource(new MediaStream([tabAudio])).connect(mix)
  const connected = new Set<string>()
  const addMic = (track?: MediaStreamTrack) => {
    if (!track || connected.has(track.id)) return
    connected.add(track.id)
    audio.createMediaStreamSource(new MediaStream([track])).connect(mix)
  }
  const micOf = () => addMic(room.localParticipant.getTrackPublication(Track.Source.Microphone)?.track?.mediaStreamTrack)
  micOf()
  const onPublished = (pub: LocalTrackPublication) => pub.source === Track.Source.Microphone && addMic(pub.track?.mediaStreamTrack)
  room.on(RoomEvent.LocalTrackPublished, onPublished)
  // Turning the microphone back on, or choosing another one, can bring a new track.
  room.on(RoomEvent.TrackUnmuted, micOf)
  room.on(RoomEvent.ActiveDeviceChanged, micOf)

  // Pieces leave one at a time, in order; a failed one is sent again until it gets through.
  const waiting: Blob[] = []
  let position = 0, sending: Promise<void> | null = null, refused = false
  const send = async () => {
    while (waiting.length && !refused) {
      const piece = waiting[0]
      for (let attempt = 0; ; attempt++) {
        try {
          const target = await api.post<{ url: string; method: string; headers: Record<string, string> }>(`/sessions/${sessionId}/live-room/recording/${id}/parts`, { position, bytes: piece.size })
          const saved = await fetch(target.url, { method: target.method, headers: target.headers, body: piece })
          if (!saved.ok) throw new Error(`Upload failed (${saved.status})`)
          break
        } catch (e) {
          // The server no longer wants this recording (already handed over, or removed from the class).
          if (e instanceof ApiError && [403, 404, 409].includes(e.status ?? 0)) {
            refused = true
            return
          }
          await new Promise((r) => setTimeout(r, Math.min(15_000, 1000 * 2 ** attempt)))
        }
      }
      waiting.shift()
      position++
    }
  }
  const flush = () => (sending ??= send().finally(() => { sending = null }))

  const recorder = new MediaRecorder(new MediaStream([video, ...mix.stream.getAudioTracks()]), { mimeType: MIME, videoBitsPerSecond: 2_000_000, audioBitsPerSecond: 128_000 })
  recorder.ondataavailable = (e) => {
    if (!e.data.size) return
    waiting.push(e.data)
    void flush()
  }
  const finished = new Promise<void>((resolve) => { recorder.onstop = () => resolve() })
  recorder.start(PIECE_MS)

  let stopping: Promise<void> | null = null
  const stop = () => (stopping ??= (async () => {
    if (recorder.state !== "inactive") recorder.stop()
    await finished
    room.off(RoomEvent.LocalTrackPublished, onPublished)
    room.off(RoomEvent.TrackUnmuted, micOf)
    room.off(RoomEvent.ActiveDeviceChanged, micOf)
    display.getTracks().forEach((t) => t.stop())
    void audio.close()
    while (waiting.length && !refused) await flush()
    // Not telling the server is harmless: it notices the silence a few minutes later.
    if (!refused) await api.post(`/sessions/${sessionId}/live-room/recording/${id}/stop`, {}).catch(() => {})
  })())
  // The browser's own "Stop sharing" bar.
  video.addEventListener("ended", () => { if (!stopping) onEnded(); void stop() })
  return { stop }
}
