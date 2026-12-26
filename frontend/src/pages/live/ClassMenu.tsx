import { useState } from "react"
import { useLocalParticipant, useMediaDeviceSelect } from "@livekit/components-react"
import { Track, type LocalVideoTrack } from "livekit-client"
import { Download, Grid2x2, MicOff, MoreVertical, PenLine, UserSquare2 } from "lucide-react"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { CustomSelect } from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import { useToast } from "@/components/ui/toast"
import { api } from "@/lib/api"
import { csvCell, formatDateTime } from "@/lib/utils"
import { downloadTextFile } from "@/pages/student/studentUtils"
import type { RoomPass } from "./QuantumLiveRoom"
import type { Classroom } from "./useClassroom"

export type ClassView = "grid" | "speaker"

function DeviceSelect({ kind, label }: { kind: MediaDeviceKind; label: string }) {
  const { devices, activeDeviceId, setActiveMediaDevice } = useMediaDeviceSelect({ kind })
  const toast = useToast()
  const named = devices.filter((d) => d.deviceId && d.label)
  // Firefox and Safari don't let a page choose the speaker; nothing to offer there.
  if (!named.length) return null
  return (
    <div className="space-y-1">
      <p className="text-caption text-muted-foreground">{label}</p>
      <CustomSelect aria-label={label} value={named.some((d) => d.deviceId === activeDeviceId) ? activeDeviceId : named[0].deviceId}
        onValueChange={(id) => void setActiveMediaDevice(id).catch(() => toast.error(`Couldn't switch the ${label.toLowerCase()}.`))}
        options={named.map((d) => ({ value: d.deviceId, label: d.label }))} />
    </div>
  )
}

function BlurToggle() {
  const toast = useToast()
  const { cameraTrack } = useLocalParticipant()
  const track = cameraTrack?.track as LocalVideoTrack | undefined
  const [on, setOn] = useState(Boolean(track?.getProcessor()))
  const [busy, setBusy] = useState(false)
  const change = async (next: boolean) => {
    if (!track || track.source !== Track.Source.Camera) return void toast.show("Turn your camera on first.")
    setBusy(true)
    try {
      if (next) {
        const { BackgroundBlur, supportsBackgroundProcessors } = await import("@livekit/track-processors")
        if (!supportsBackgroundProcessors()) throw new Error("This browser can't blur your background. Use Chrome or Edge on a computer.")
        await track.setProcessor(BackgroundBlur(12))
      } else await track.stopProcessor()
      setOn(next)
    } catch (e) {
      toast.error(e instanceof Error && e.message ? e.message : "Couldn't blur your background.")
    } finally {
      setBusy(false)
    }
  }
  return <Row label="Blur my background" checked={on} disabled={busy} onChange={(v) => void change(v)} />
}

function Row({ label, hint, checked, disabled, onChange }: { label: string; hint?: string; checked: boolean; disabled?: boolean; onChange: (on: boolean) => void }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="text-sm">{label}{hint && <span className="block text-caption text-muted-foreground">{hint}</span>}</span>
      <Switch aria-label={label} checked={checked} disabled={disabled} onCheckedChange={onChange} />
    </div>
  )
}

/** Everything that doesn't need a button of its own: the view, devices, background blur and the host's class settings. */
export default function ClassMenu({ pass, classroom, view, onView }: { pass: RoomPass; classroom: Classroom; view: ClassView; onView: (v: ClassView) => void }) {
  const toast = useToast()
  const host = pass.role === "host"
  const [busy, setBusy] = useState(false)
  const url = `/sessions/${pass.session.id}/live-room`
  const act = async (work: () => Promise<unknown>, done?: string) => {
    setBusy(true)
    try {
      await work()
      if (done) toast.success(done)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "That didn't work. Try again.")
    } finally {
      setBusy(false)
    }
  }
  const settings = (change: { waiting_room?: boolean; board?: Classroom["board"] }) =>
    act(async () => {
      await api.patch(url, change)
      classroom.apply({ type: "settings", ...change })
    })
  const attendance = () =>
    act(async () => {
      const { records } = await api.get<{ records: { name: string; joined_at: string; last_joined_at: string; join_clicks: number; present_seconds?: number }[] }>(`/sessions/${pass.session.id}/attendance`, { bypassCache: true })
      const rows = [["Name", "First joined", "Last joined", "Times joined", "Minutes in class"], ...records.map((r) => [r.name, formatDateTime(r.joined_at, pass.session.timezone), formatDateTime(r.last_joined_at, pass.session.timezone), r.join_clicks, Math.round((r.present_seconds ?? 0) / 60)])]
      downloadTextFile(rows.map((r) => r.map(csvCell).join(",")).join("\n"), `${pass.session.title.replace(/[^\w\- ]+/g, "").trim() || "class"}-attendance.csv`, "text/csv;charset=utf-8")
    })
  const item = "flex w-full items-center gap-2.5 rounded-lg px-2 py-2 text-left text-sm transition-colors hover:bg-surface-2 disabled:opacity-50"
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button type="button" className="qlive-btn" aria-label="More options" title="More options"><MoreVertical aria-hidden="true" /></button>
      </PopoverTrigger>
      <PopoverContent side="top" sideOffset={12} className="max-h-[min(70dvh,560px)] w-80 space-y-3 overflow-y-auto">
        <div className="-mx-1">
          <button type="button" className={item} onClick={() => onView(view === "grid" ? "speaker" : "grid")}>
            {view === "grid" ? <UserSquare2 className="h-4 w-4" aria-hidden="true" /> : <Grid2x2 className="h-4 w-4" aria-hidden="true" />}
            {view === "grid" ? "Show who is speaking" : "Show everyone in a grid"}
          </button>
          {host && (
            <>
              <button type="button" className={item} disabled={busy} onClick={() => void settings({ board: classroom.board === "off" ? "hosts" : "off" })}><PenLine className="h-4 w-4" aria-hidden="true" /> {classroom.board === "off" ? "Open the whiteboard" : "Close the whiteboard"}</button>
              <button type="button" className={item} disabled={busy} onClick={() => void act(() => api.post(`${url}/moderate`, { action: "mute_all" }), "Everyone is muted")}><MicOff className="h-4 w-4" aria-hidden="true" /> Mute everyone</button>
              <button type="button" className={item} disabled={busy} onClick={() => void attendance()}><Download className="h-4 w-4" aria-hidden="true" /> Download attendance</button>
            </>
          )}
        </div>
        {host && (
          <div className="space-y-3 border-t border-border pt-3">
            <Row label="Waiting room" hint="Learners wait until you let them in" checked={classroom.waiting_room} disabled={busy} onChange={(v) => void settings({ waiting_room: v })} />
            {classroom.board !== "off" && <Row label="Everyone can draw" checked={classroom.board === "everyone"} disabled={busy} onChange={(v) => void settings({ board: v ? "everyone" : "hosts" })} />}
          </div>
        )}
        <div className="space-y-3 border-t border-border pt-3">
          <BlurToggle />
          <DeviceSelect kind="audioinput" label="Microphone" />
          <DeviceSelect kind="videoinput" label="Camera" />
          <DeviceSelect kind="audiooutput" label="Speaker" />
        </div>
      </PopoverContent>
    </Popover>
  )
}
