import { RoomEvent, Track, type LocalTrackPublication, type Room } from "livekit-client"
import { api } from "@/lib/api"

/**
 * Records a QuantumLive class in the host's browser: the classroom tab (everyone's video, the shared screen, everyone's
 * voices) plus the host's own microphone, which a tab capture can't hear. The file goes into the normal replay pipeline.
 * shortcut: the recording is held in memory (about 0.9 GB an hour at 2 Mbps) and depends on the host's tab staying open;
 * for long or unattended classes, move to LiveKit Egress (server-side recording) on the media server.
 */
export interface ClassRecorder {
  stop: () => Promise<Blob>
  /** Called when the host stops sharing the tab from the browser's own bar. */
  onEnded: (cb: () => void) => void
}

const MIME = ["video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/webm"].find((m) => typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported(m)) ?? "video/webm"

export async function startClassRecording(room: Room): Promise<ClassRecorder> {
  if (!navigator.mediaDevices?.getDisplayMedia || typeof MediaRecorder === "undefined") throw new Error("This browser can't record. Use Chrome or Edge on a computer.")
  const display = await navigator.mediaDevices.getDisplayMedia({
    video: { frameRate: 30, displaySurface: "browser" },
    audio: true,
    // Chrome: offer "this tab" first and keep the capture on it.
    preferCurrentTab: true,
    selfBrowserSurface: "include",
    surfaceSwitching: "exclude",
    systemAudio: "exclude",
  } as DisplayMediaStreamOptions)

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
  addMic(room.localParticipant.getTrackPublication(Track.Source.Microphone)?.track?.mediaStreamTrack)
  const onPublished = (pub: LocalTrackPublication) => pub.source === Track.Source.Microphone && addMic(pub.track?.mediaStreamTrack)
  room.on(RoomEvent.LocalTrackPublished, onPublished)

  const stream = new MediaStream([...display.getVideoTracks(), ...mix.stream.getAudioTracks()])
  const recorder = new MediaRecorder(stream, { mimeType: MIME, videoBitsPerSecond: 2_000_000, audioBitsPerSecond: 128_000 })
  const chunks: Blob[] = []
  recorder.ondataavailable = (e) => e.data.size && chunks.push(e.data)
  recorder.start(5000)

  let ended: (() => void) | undefined
  display.getVideoTracks()[0]?.addEventListener("ended", () => ended?.())

  return {
    onEnded: (cb) => {
      ended = cb
    },
    stop: () =>
      new Promise<Blob>((resolve) => {
        const finish = () => {
          room.off(RoomEvent.LocalTrackPublished, onPublished)
          display.getTracks().forEach((t) => t.stop())
          void audio.close()
          resolve(new Blob(chunks, { type: "video/webm" }))
        }
        if (recorder.state === "inactive") return finish()
        recorder.onstop = finish
        recorder.stop()
      }),
  }
}

/** Uploads a finished recording as the class's replay draft: upload, queue processing, attach to the class. */
export async function uploadClassRecording(sessionId: string, title: string, file: Blob, onProgress: (percent: number) => void) {
  const filename = `${title.replace(/[^\w\- ]+/g, "").trim().slice(0, 80) || "class"}-recording.webm`
  const target = await api.post<{ asset_id: string; upload: { url: string; method: string; headers: Record<string, string> } }>("/recordings/uploads", {
    session_id: sessionId,
    filename,
    content_type: "video/webm",
    bytes: file.size,
  })
  await new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open(target.upload.method, target.upload.url)
    Object.entries(target.upload.headers).forEach(([k, v]) => xhr.setRequestHeader(k, v))
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(Math.round((e.loaded / e.total) * 100))
    xhr.onerror = () => reject(new Error("The upload failed. Check your connection and try again."))
    xhr.onload = () => (xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new Error(`The upload was rejected (${xhr.status}).`)))
    xhr.send(file)
  })
  await api.post(`/recordings/assets/${target.asset_id}/finalize`, {})
  await api.post("/recordings/attach", { session_id: sessionId, asset_id: target.asset_id })
}
