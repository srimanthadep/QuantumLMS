import { useCallback, useEffect, useRef, useState } from "react"
import { RoomEvent, type RemoteParticipant, type Room } from "livekit-client"
import { api } from "@/lib/api"
import { applyEvent, type ClassEvent, type ClassState } from "./classState"

const EMPTY: ClassState = { messages: [], polls: [], board: "off", strokes: [], waiting_room: false, can_share_files: false }

export function useClassroom(room: Room, sessionId: string, onEvent: (e: ClassEvent) => void) {
  const [state, setState] = useState(EMPTY)
  // News that arrives while the saved state is loading is replayed on top of it.
  const early = useRef<ClassEvent[] | null>(null)
  const listener = useRef(onEvent)
  listener.current = onEvent
  const apply = useCallback((e: ClassEvent) => {
    early.current?.push(e)
    setState((s) => applyEvent(s, e))
  }, [])

  useEffect(() => {
    let active = true, retry: number | undefined
    const load = async () => {
      early.current = []
      try {
        const saved = await api.get<ClassState>(`/sessions/${sessionId}/live-room/state`, { bypassCache: true })
        const missed = early.current ?? []
        early.current = null
        if (active) setState(missed.reduce(applyEvent, saved))
      } catch {
        if (active) retry = window.setTimeout(() => void load(), 4000)
      }
    }
    const onData = (payload: Uint8Array, from?: RemoteParticipant, _kind?: unknown, topic?: string) => {
      // Only the server sends without a participant, so nobody in the room can fake these.
      if (topic !== "qlive" || from) return
      try {
        const e = JSON.parse(new TextDecoder().decode(payload)) as ClassEvent
        apply(e)
        listener.current(e)
      } catch {
        // not one of ours
      }
    }
    void load()
    const reload = () => void load()
    room.on(RoomEvent.DataReceived, onData)
    room.on(RoomEvent.Connected, reload)
    room.on(RoomEvent.Reconnected, reload)
    return () => {
      active = false
      window.clearTimeout(retry)
      room.off(RoomEvent.DataReceived, onData)
      room.off(RoomEvent.Connected, reload)
      room.off(RoomEvent.Reconnected, reload)
    }
  }, [room, sessionId, apply])

  return { ...state, apply }
}
export type Classroom = ReturnType<typeof useClassroom>
