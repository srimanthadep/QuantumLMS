import { useEffect, useMemo, useState } from "react"
import { useNavigate } from "react-router-dom"
import { BookOpen, MapPin, PlayCircle } from "lucide-react"
import { Badge, Button } from "@/components/ui"
import CalendarBoard, { DetailRow, EventDetails, useCalendarState } from "@/components/calendar/CalendarBoard"
import ScheduleSessionDialog from "@/components/teacher/ScheduleSessionDialog"
import type { CalendarEventItem } from "@/types"
import { useTeacherData } from "../teacherStore"
import { sessionAsEvent } from "../teacherUtils"

type Category = CalendarEventItem["category"]

/** Teachers don't see campus events here; those are on the student calendar. */
const TEACHER_CATEGORIES: Category[] = ["Class", "Office Hours", "Deadline", "Quiz", "Meeting", "Reminder"]

/** The Live Classes calendar view: classes, office hours, deadlines and meetings, on a month board. */
export default function ClassCalendar() {
  const navigate = useNavigate()
  const { events, sessions, recordings } = useTeacherData()
  // Ticks every minute so "today" and live classes keep up.
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const tick = window.setInterval(() => setNow(new Date()), 60_000)
    return () => window.clearInterval(tick)
  }, [])
  const state = useCalendarState(now)
  const [scheduleOpen, setScheduleOpen] = useState(false)

  const all = useMemo(() => [...events, ...sessions.filter((s) => s.status !== "Cancelled").map(sessionAsEvent)], [events, sessions])

  const details = (e: CalendarEventItem) => {
    const sessionId = e.id.startsWith("session-") ? e.id.slice("session-".length) : null
    const session = sessionId ? sessions.find((s) => s.id === sessionId) : undefined
    const rec = session ? recordings.find((r) => r.sessionId === session.id && r.status !== "Not Available") : undefined
    const live = session?.status === "Live Now"
    return (
      <EventDetails
        event={e}
        badges={
          <>
            {live && (
              <Badge tone="live" dot>
                Live class
              </Badge>
            )}
            {e.status === "Completed" && <Badge tone="neutral">Done</Badge>}
          </>
        }
        meeting={session && { provider: session.platform, onJoin: live ? () => navigate(`/teacher/live-class/studio/${session.id}`) : undefined, joinLabel: "Enter studio" }}
        participants={session ? [session.instructorName] : undefined}
        rows={
          <>
            {!session && e.location && (
              <DetailRow icon={<MapPin aria-hidden="true" />}>
                <span className="truncate">{e.location}</span>
              </DetailRow>
            )}
            {e.courseName && (
              <DetailRow icon={<BookOpen aria-hidden="true" />}>
                <span className="truncate">{e.courseName}</span>
              </DetailRow>
            )}
          </>
        }
      >
        {session && (session.status === "Upcoming" || session.status === "Scheduled") && (
          <Button size="sm" variant="secondary" onClick={() => navigate("/teacher/live-class")}>
            Open in agenda
          </Button>
        )}
        {rec && (
          <Button size="sm" variant="secondary" leftIcon={<PlayCircle aria-hidden="true" />} onClick={() => navigate(`/teacher/recordings/${rec.id}`)}>
            Recording
          </Button>
        )}
        {!session && <span className="text-[11px] text-muted-foreground">From the school calendar</span>}
      </EventDetails>
    )
  }

  return (
    <>
      <CalendarBoard
        state={state}
        now={now}
        events={all}
        categories={TEACHER_CATEGORIES}
        renderDetails={details}
        isLive={(e) => e.id.startsWith("session-") && sessions.find((x) => `session-${x.id}` === e.id)?.status === "Live Now"}
        onNewEvent={() => setScheduleOpen(true)}
        newEventLabel="Schedule class"
      />
      <ScheduleSessionDialog open={scheduleOpen} onOpenChange={setScheduleOpen} />
    </>
  )
}
