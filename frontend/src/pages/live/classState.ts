/** What the API keeps for a class: chat, polls, the whiteboard and the host's settings. */
export interface ClassMessage {
  id: string
  at: string
  kind: "text" | "file" | "code"
  body: string
  from: { id: string; name: string }
  /** The other person of a private message. */
  to: { id: string; name: string } | null
  size?: number
  lines?: number
}
export interface ClassPoll {
  id: string
  question: string
  options: string[]
  closed: boolean
  counts: number[]
  mine: number | null
}
export interface Stroke {
  id: string
  by: string
  color: string
  width: number
  /** x, y, x, y … from 0 to 10000 across and down the board. */
  points: number[]
}
export type BoardMode = "off" | "hosts" | "everyone"
export interface ClassState {
  messages: ClassMessage[]
  polls: ClassPoll[]
  board: BoardMode
  strokes: Stroke[]
  waiting_room: boolean
  can_share_files: boolean
}
export type ClassEvent =
  | { type: "message"; message: ClassMessage }
  | { type: "poll"; poll: Omit<ClassPoll, "mine"> & { mine?: number | null } }
  | { type: "stroke"; stroke: Stroke }
  | { type: "stroke_removed"; id: string }
  | { type: "board_clear" }
  | { type: "settings"; waiting_room?: boolean; board?: BoardMode; can_share_files?: boolean }

const upsert = <T extends { id: string }>(list: T[], item: T) => (list.some((x) => x.id === item.id) ? list.map((x) => (x.id === item.id ? item : x)) : [...list, item])

export function applyEvent(s: ClassState, e: ClassEvent): ClassState {
  switch (e.type) {
    case "message":
      return { ...s, messages: upsert(s.messages, e.message) }
    case "poll":
      // Everyone gets the same counts; which answer is yours is only known here.
      return { ...s, polls: upsert(s.polls, { ...e.poll, mine: e.poll.mine ?? s.polls.find((p) => p.id === e.poll.id)?.mine ?? null }) }
    case "stroke":
      return { ...s, strokes: upsert(s.strokes, e.stroke) }
    case "stroke_removed":
      return { ...s, strokes: s.strokes.filter((x) => x.id !== e.id) }
    case "board_clear":
      return { ...s, strokes: [] }
    case "settings":
      return { ...s, waiting_room: e.waiting_room ?? s.waiting_room, board: e.board ?? s.board, can_share_files: e.can_share_files ?? s.can_share_files }
    default:
      return s
  }
}
