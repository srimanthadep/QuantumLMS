import { useMemo, useState, type ReactNode } from "react"
import { AnimatePresence, motion } from "framer-motion"
import { ArrowRight, ChevronLeft, ChevronRight, Clock, Flag, Globe, Plus, Users, Video } from "lucide-react"
import { Button, Popover, PopoverContent, PopoverTrigger } from "@/components/ui"
import { cn } from "@/lib/utils"
import { transition } from "@/lib/motion"
import type { CalendarEventItem } from "@/types"
import { addDays, EVENT_STYLE, isoDate, minutesOf, toDate } from "@/pages/teacher/teacherUtils"

export type CalendarCategory = CalendarEventItem["category"]

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]
/** Pills a day card shows before "+N more". */
const MAX_PILLS = 3

/** Which month, day and filters a calendar shows. Held by the page so it can react to them. */
export function useCalendarState(now: Date) {
  const [cursor, setCursor] = useState<Date>(() => new Date(now.getFullYear(), now.getMonth(), 1))
  const [day, setDay] = useState(isoDate(now))
  const [hidden, setHidden] = useState<Set<CalendarCategory>>(new Set())
  return { cursor, setCursor, day, setDay, hidden, setHidden }
}
export type CalendarState = ReturnType<typeof useCalendarState>

const longDate = (iso: string) => toDate(iso).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" })

function duration(start: string, end: string) {
  const mins = minutesOf(end) - minutesOf(start)
  if (mins <= 0) return ""
  const h = Math.floor(mins / 60)
  const m = mins % 60
  return h && m ? `${h}h ${m}m` : h ? `${h}h` : `${m}m`
}

interface EventDetailsProps {
  event: CalendarEventItem
  /** Status chips beside the title. */
  badges?: ReactNode
  /** The class's meeting room; the Join button shows only with onJoin. */
  meeting?: { provider: string; onJoin?: () => void; joinLabel?: string }
  timezone?: string
  participants?: string[]
  /** Extra rows (course, location…), in the same row style. */
  rows?: ReactNode
  /** Footer actions. */
  children?: ReactNode
}

/** One grey row of the event card. */
export function DetailRow({ icon, children, className }: { icon: ReactNode; children: ReactNode; className?: string }) {
  return (
    <div className={cn("flex min-h-10 items-center gap-2.5 rounded-xl bg-surface-2 px-3 py-2 text-sm text-foreground [&>svg]:h-4 [&>svg]:w-4 [&>svg]:shrink-0 [&>svg]:text-muted-foreground", className)}>
      {icon}
      {children}
    </div>
  )
}

/** The event card a calendar pill opens: title and date, meeting room, time, timezone, participants. Each row only when the event has it. */
export function EventDetails({ event: e, badges, meeting, timezone, participants, rows, children }: EventDetailsProps) {
  const due = e.startTime === e.endTime
  const length = duration(e.startTime, e.endTime)
  return (
    <PopoverContent align="start" className="flex w-80 flex-col gap-1.5 rounded-2xl p-2">
      <div className="rounded-xl bg-surface-2 px-3 py-2.5">
        <div className="flex items-start justify-between gap-2">
          <p className="min-w-0 text-base font-semibold leading-snug text-foreground">{e.title}</p>
          {badges && <div className="flex shrink-0 flex-wrap justify-end gap-1">{badges}</div>}
        </div>
        <p className="mt-0.5 text-sm text-muted-foreground">{toDate(e.startDate).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" })}</p>
      </div>
      {meeting && (
        <DetailRow icon={<Video aria-hidden="true" />}>
          <span className="min-w-0 flex-1 truncate font-medium">{meeting.provider}</span>
          {meeting.onJoin && (
            <Button size="sm" className="h-7" onClick={meeting.onJoin}>
              {meeting.joinLabel ?? "Join"}
            </Button>
          )}
        </DetailRow>
      )}
      <DetailRow icon={due ? <Flag aria-hidden="true" /> : <Clock aria-hidden="true" />}>
        {due ? (
          <span className="font-medium tabular-nums">Due {e.startTime}</span>
        ) : (
          <>
            <span className="font-medium tabular-nums">{e.startTime}</span>
            <ArrowRight className="h-3.5 w-3.5 text-muted-foreground" aria-label="to" />
            <span className="font-medium tabular-nums">{e.endTime}</span>
            {length && <span className="ml-auto rounded-md bg-surface px-1.5 py-0.5 text-xs text-muted-foreground">{length}</span>}
          </>
        )}
      </DetailRow>
      {timezone && (
        <DetailRow icon={<Globe aria-hidden="true" />}>
          <span className="truncate">{timezone}</span>
        </DetailRow>
      )}
      {rows}
      {participants && participants.length > 0 && (
        <div className="rounded-xl bg-surface-2 px-3 py-2.5">
          <p className="flex items-center gap-2.5 text-sm text-muted-foreground">
            <Users className="h-4 w-4" aria-hidden="true" />
            Participants
          </p>
          <ul className="mt-2 flex flex-col gap-2">
            {participants.map((p) => (
              <li key={p} className="flex items-center gap-2.5 text-sm font-medium text-foreground">
                <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-surface text-[10px] font-semibold uppercase text-muted-foreground ring-1 ring-border" aria-hidden="true">
                  {p.charAt(0)}
                </span>
                <span className="truncate">{p}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {e.description && <p className="line-clamp-4 px-3 py-1 text-caption leading-5 text-muted-foreground">{e.description}</p>}
      {children && <div className="flex flex-wrap items-center gap-2 px-1 pb-1 pt-0.5">{children}</div>}
    </PopoverContent>
  )
}

interface CalendarBoardProps {
  state: CalendarState
  /** "Now", for the today highlight. */
  now: Date
  events: CalendarEventItem[]
  /** Event types offered as filters; they double as the colour key. */
  categories: CalendarCategory[]
  /** The popover body for an event (usually an EventDetails). */
  renderDetails: (event: CalendarEventItem) => ReactNode
  /** Marks an event as happening right now. */
  isLive?: (event: CalendarEventItem) => boolean
  /** Shows the "New event" button. */
  onNewEvent?: () => void
  newEventLabel?: string
}

/** A month board of day cards with tinted event pills. Shared by the teacher and student portals. */
export default function CalendarBoard({ state, now, events, categories, renderDetails, isLive, onNewEvent, newEventLabel = "New event" }: CalendarBoardProps) {
  const { cursor, setCursor, day, setDay, hidden, setHidden } = state
  const [expanded, setExpanded] = useState<Set<string>>(new Set())
  const today = isoDate(now)

  const byDate = useMemo(() => {
    const map = new Map<string, CalendarEventItem[]>()
    for (const e of events) {
      if (hidden.has(e.category)) continue
      const list = map.get(e.startDate) ?? []
      list.push(e)
      map.set(e.startDate, list)
    }
    for (const list of map.values()) list.sort((a, b) => minutesOf(a.startTime) - minutesOf(b.startTime))
    return map
  }, [events, hidden])

  const monthStart = new Date(cursor.getFullYear(), cursor.getMonth(), 1)
  const gridStart = addDays(monthStart, -monthStart.getDay())
  const days = Array.from({ length: 42 }, (_, i) => addDays(gridStart, i))
  const label = monthStart.toLocaleDateString("en-GB", { month: "long", year: "numeric" })
  const isThisMonth = cursor.getFullYear() === now.getFullYear() && cursor.getMonth() === now.getMonth()

  const step = (dir: -1 | 1) => setCursor(new Date(cursor.getFullYear(), cursor.getMonth() + dir, 1))
  const toggle = <T,>(set: (fn: (cur: Set<T>) => Set<T>) => void, value: T) =>
    set((cur) => {
      const n = new Set(cur)
      if (n.has(value)) n.delete(value)
      else n.add(value)
      return n
    })

  const pill = (e: CalendarEventItem) => {
    const live = Boolean(isLive?.(e))
    return (
      <Popover key={e.id}>
        <PopoverTrigger asChild>
          <button
            type="button"
            className={cn(
              "flex w-full min-w-0 items-center gap-1.5 rounded-md px-1.5 py-[3px] text-left text-xs font-medium transition-[filter] hover:brightness-95 dark:hover:brightness-125",
              EVENT_STYLE[e.category].pill,
              live && "ring-1 ring-danger",
              e.status === "Completed" && "opacity-60",
            )}
          >
            {live && <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-danger" aria-label="Live now" />}
            <span className="min-w-0 flex-1 truncate">{e.title}</span>
            <span className="shrink-0 tabular-nums opacity-80">{e.startTime}</span>
          </button>
        </PopoverTrigger>
        {renderDetails(e)}
      </Popover>
    )
  }

  const selected = byDate.get(day) ?? []

  return (
    <section aria-label="Calendar">
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="text-xl font-semibold tracking-tight text-foreground" aria-live="polite">
          {label}
        </h2>
        <div className="flex w-full flex-wrap items-center gap-2 sm:ml-auto sm:w-auto">
          <div className="flex h-10 flex-1 items-center justify-between rounded-xl border border-border bg-surface px-1 shadow-2xs sm:flex-none">
            <button type="button" aria-label="Previous month" onClick={() => step(-1)} className="grid h-8 w-8 place-items-center rounded-lg text-muted-foreground transition-colors hover:bg-surface-2 hover:text-foreground">
              <ChevronLeft className="h-4 w-4" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => setCursor(new Date(now.getFullYear(), now.getMonth(), 1))}
              disabled={isThisMonth}
              title={isThisMonth ? undefined : "Back to this month"}
              className="min-w-[8.5rem] rounded-lg px-2 text-center text-sm font-medium text-foreground transition-colors enabled:hover:bg-surface-2 sm:min-w-[11rem]"
            >
              {label}
            </button>
            <button type="button" aria-label="Next month" onClick={() => step(1)} className="grid h-8 w-8 place-items-center rounded-lg text-muted-foreground transition-colors hover:bg-surface-2 hover:text-foreground">
              <ChevronRight className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
          {onNewEvent && (
            <Button className="h-10 rounded-xl" leftIcon={<Plus aria-hidden="true" />} onClick={onNewEvent}>
              {newEventLabel}
            </Button>
          )}
        </div>
      </div>

      {categories.length > 1 && (
        <div className="mt-3 flex flex-wrap gap-1.5" role="group" aria-label="Show event types">
          {categories.map((c) => {
            const on = !hidden.has(c)
            return (
              <button
                key={c}
                type="button"
                aria-pressed={on}
                onClick={() => toggle(setHidden, c)}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-xs font-medium transition-opacity",
                  EVENT_STYLE[c].pill,
                  !on && "opacity-40 line-through",
                )}
              >
                {c === "Class" ? "Classes" : c === "Event" ? "Events" : c}
              </button>
            )
          })}
        </div>
      )}

      <div className="mt-4 rounded-[28px] bg-surface-2 p-1.5 sm:p-3">
        <div className="grid grid-cols-7 gap-1 sm:gap-2.5" aria-hidden="true">
          {WEEKDAYS.map((d) => (
            <span key={d} className="py-1.5 text-center text-xs text-muted-foreground sm:py-2 sm:text-sm">
              <span className="sm:hidden">{d.charAt(0)}</span>
              <span className="hidden sm:inline">{d}</span>
            </span>
          ))}
        </div>
        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={label}
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4, transition: transition.fast }}
            transition={transition.base}
            className="grid grid-cols-7 gap-1 sm:gap-2.5"
          >
            {days.map((date) => {
              const d = isoDate(date)
              const list = byDate.get(d) ?? []
              const inMonth = date.getMonth() === monthStart.getMonth()
              const isToday = d === today
              const open = expanded.has(d)
              const shown = open ? list : list.slice(0, MAX_PILLS)
              return (
                <div
                  key={d}
                  className={cn(
                    "flex min-h-16 min-w-0 flex-col rounded-xl p-1 sm:min-h-[9.25rem] sm:rounded-2xl sm:p-2.5",
                    inMonth ? "bg-surface-3 shadow-2xs" : "bg-foreground/[0.045] dark:bg-background/50",
                    d === day && "max-sm:ring-2 max-sm:ring-primary",
                  )}
                >
                  <button
                    type="button"
                    onClick={() => setDay(d)}
                    aria-label={`${longDate(d)}, ${list.length ? `${list.length} event${list.length === 1 ? "" : "s"}` : "nothing scheduled"}`}
                    className={cn(
                      "grid h-6 min-w-6 place-items-center self-start rounded-md px-1 text-sm font-medium tabular-nums sm:cursor-default",
                      isToday ? "bg-primary text-primary-foreground" : inMonth ? "text-foreground" : "text-subtle-foreground",
                    )}
                  >
                    {date.getDate()}
                  </button>
                  {list.length > 0 && (
                    <div className="mt-auto hidden flex-col gap-1 pt-2 sm:flex">
                      {list.length > MAX_PILLS && (
                        <button type="button" onClick={() => toggle(setExpanded, d)} className="self-start px-1 text-xs text-muted-foreground hover:text-foreground">
                          {open ? "Show less" : `+${list.length - MAX_PILLS} more`}
                        </button>
                      )}
                      {shown.map(pill)}
                    </div>
                  )}
                  {list.length > 0 && (
                    <div className="mt-auto flex flex-wrap gap-0.5 px-1 pb-0.5 sm:hidden" aria-hidden="true">
                      {list.slice(0, 4).map((e) => (
                        <span key={e.id} className={cn("h-1.5 w-1.5 rounded-full", EVENT_STYLE[e.category].dot)} />
                      ))}
                    </div>
                  )}
                </div>
              )
            })}
          </motion.div>
        </AnimatePresence>
      </div>

      {/* Phones have no room for pills in the cards: the picked day's events are listed below. */}
      <div className="mt-3 sm:hidden">
        <p className="px-1 text-sm font-semibold text-foreground">{longDate(day)}</p>
        {selected.length ? <div className="mt-2 flex flex-col gap-1.5 [&_button]:py-2 [&_button]:text-sm">{selected.map(pill)}</div> : <p className="mt-1 px-1 text-caption text-muted-foreground">Nothing scheduled.</p>}
      </div>
    </section>
  )
}
