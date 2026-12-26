import { useCallback, useEffect, useRef, useState } from "react"
import { useRoomContext } from "@livekit/components-react"
import { RoomEvent, type RemoteParticipant } from "livekit-client"
import { AnimatePresence, motion } from "framer-motion"
import { Smile } from "lucide-react"
import { Popover, PopoverClose, PopoverContent, PopoverTrigger } from "@/components/ui/popover"

const TOPIC = "qlive-react"
const EMOJI = [["👍", "Like"], ["❤️", "Love"], ["👏", "Applause"], ["😂", "Laugh"], ["😮", "Surprised"], ["🎉", "Celebrate"]] as const
interface Reaction { id: number; emoji: string; name: string; x: number }

/** Reactions go straight between browsers and are never kept. */
export function useReactions() {
  const room = useRoomContext()
  const [reactions, setReactions] = useState<Reaction[]>([])
  const next = useRef(0)
  const show = useCallback((emoji: string, name: string) => {
    const id = ++next.current
    setReactions((r) => [...r.slice(-20), { id, emoji, name, x: 10 + Math.random() * 25 }])
    window.setTimeout(() => setReactions((r) => r.filter((x) => x.id !== id)), 3200)
  }, [])
  useEffect(() => {
    const onData = (payload: Uint8Array, from?: RemoteParticipant, _kind?: unknown, topic?: string) => {
      if (topic !== TOPIC || !from) return
      const emoji = new TextDecoder().decode(payload)
      if (EMOJI.some(([e]) => e === emoji)) show(emoji, from.name || "Someone")
    }
    room.on(RoomEvent.DataReceived, onData)
    return () => void room.off(RoomEvent.DataReceived, onData)
  }, [room, show])
  const react = (emoji: string) => {
    show(emoji, "You")
    void room.localParticipant.publishData(new TextEncoder().encode(emoji), { reliable: true, topic: TOPIC }).catch(() => {})
  }
  return { reactions, react }
}

export function ReactionStream({ reactions }: { reactions: Reaction[] }) {
  return (
    <div className="pointer-events-none absolute inset-0 z-10 overflow-hidden" aria-live="polite">
      <AnimatePresence>
        {reactions.map((r) => (
          <motion.span key={r.id} className="absolute bottom-4 flex flex-col items-center" style={{ left: `${r.x}%` }}
            initial={{ opacity: 0, y: 0, scale: 0.6 }} animate={{ opacity: 1, y: -180, scale: 1 }} exit={{ opacity: 0 }} transition={{ y: { duration: 3, ease: "easeOut" }, default: { duration: 0.25 } }}>
            <span className="text-4xl">{r.emoji}</span>
            <span className="qlive-chip mt-1">{r.name}</span>
          </motion.span>
        ))}
      </AnimatePresence>
    </div>
  )
}

export default function ReactionsButton({ onReact }: { onReact: (emoji: string) => void }) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button type="button" className="qlive-btn" aria-label="React" title="React"><Smile aria-hidden="true" /></button>
      </PopoverTrigger>
      <PopoverContent side="top" sideOffset={12} className="flex w-auto gap-1 p-2">
        {EMOJI.map(([emoji, name]) => (
          <PopoverClose key={emoji} aria-label={name} title={name} onClick={() => onReact(emoji)} className="flex h-10 w-10 items-center justify-center rounded-lg text-2xl transition-transform hover:scale-110 focus-visible:outline-2 focus-visible:outline-primary">{emoji}</PopoverClose>
        ))}
      </PopoverContent>
    </Popover>
  )
}
