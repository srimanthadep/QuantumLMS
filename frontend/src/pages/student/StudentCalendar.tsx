import { useMemo } from "react"
import { BookOpen, CalendarClock, MapPin } from "lucide-react"
import { Badge, Button, EmptyState, Skeleton, SkeletonCard } from "@/components/ui"
import CalendarBoard, { DetailRow, EventDetails, useCalendarState } from "@/components/calendar/CalendarBoard"
import type { CalendarEventItem } from "@/types"
import { isoDate } from "@/pages/teacher/teacherUtils"
import { useJoinClass } from "@/components/live/useJoinClass"
import { joinOpenNow } from "./data/classAlerts"
import { useStudentData, useStudentResource } from "./data/StudentDataProvider"
import { loadCampusFeed, loadTimetable, type CampusFeed, type SlotRow } from "./data/schedule"
import type { StudentNavPage } from "./studentTypes"
import { inZone } from "@/lib/utils"

const STUDENT_CATEGORIES: CalendarEventItem["category"][] = ["Class", "Deadline", "Quiz", "Event"]
const pad = (n: number) => String(n).padStart(2, "0")
const clock = (d: Date) => `${pad(d.getHours())}:${pad(d.getMinutes())}`
const PROVIDER: Record<string, string> = { own_stream: "QuantumLive", zoom_link: "Zoom", meet_link: "Google Meet" }

/** A class on the day and clock of its batch's time zone. Deadlines and events use the school's zone. */
function classEvent(r: SlotRow): CalendarEventItem {
  const start = inZone(r.starts_at, r.timezone)
  const end = inZone(r.ends_at, r.timezone)
  const startDate = isoDate(start)
  return {
    id: `class-${r.id}`,
    title: r.title,
    startDate,
    startTime: clock(start),
    endTime: isoDate(end) !== startDate ? "23:59" : clock(end),
    category: "Class",
    courseId: r.course_id,
    courseName: r.batch_name,
    status: r.status === "Ended" ? "Completed" : "Scheduled",
    isReadOnly: true,
  }
}

/** A due time, as a single point on the day it falls on. */
function dueEvent(id: string, title: string, dueAt: string, category: "Deadline" | "Quiz", extra: Partial<CalendarEventItem>): CalendarEventItem {
  const due = inZone(dueAt)
  return { id, title, startDate: isoDate(due), startTime: clock(due), endTime: clock(due), category, isReadOnly: true, ...extra }
}

interface StudentCalendarProps {
  onNavigate: (page: StudentNavPage, courseId?: string) => void
  /** Switches to another Schedule tab. */
  onOpenTab: (tab: "timetable" | "events") => void
}

/** Classes, assignment and quiz deadlines and campus events on one month calendar. */
export default function StudentCalendar({ onNavigate, onOpenTab }: StudentCalendarProps) {
  const { view, now: nowMs } = useStudentData()
  const timetable = useStudentResource<SlotRow[]>("timetable", loadTimetable, 15_000)
  const feed = useStudentResource<CampusFeed>("campus", () => loadCampusFeed(), 120_000)
  const now = useMemo(() => inZone(nowMs), [nowMs])
  const state = useCalendarState(now)
  const { join } = useJoinClass()

  const { events, rows, campus } = useMemo(() => {
    const rows = new Map((timetable.data ?? []).filter((r) => r.status !== "Cancelled").map((r) => [`class-${r.id}`, r]))
    const classes = [...rows.values()].map(classEvent)

    const assignments = view.assignments
      .filter((a) => a.dueAt)
      .map((a) =>
        dueEvent(`assignment-${a.id}`, a.title, a.dueAt!, "Deadline", {
          courseId: a.courseId,
          courseName: a.course,
          description: `Assignment · ${a.maxMarks} marks`,
          status: a.status === "Pending" ? "Pending" : "Completed",
        }),
      )
    const quizzes = view.quizzes
      .filter((q) => q.dueAt)
      .map((q) =>
        dueEvent(`quiz-${q.id}`, q.title, q.dueAt!, "Quiz", {
          courseId: q.courseId,
          courseName: q.course,
          description: `${q.questionCount} questions · ${q.durationMinutes} min · pass at ${q.passingPct}%`,
          status: q.status === "Completed" || q.status === "Closed" ? "Completed" : "Scheduled",
        }),
      )

    const campus = new Map((feed.data?.events ?? []).map((e) => [`event-${e.id}`, e]))
    const campusEvents: CalendarEventItem[] = (feed.data?.events ?? []).flatMap((e) => {
      if (!e.startsAt) return []
      const start = inZone(e.startsAt)
      const end = e.endsAt ? inZone(e.endsAt) : null
      const sameDay = end && isoDate(end) === isoDate(start)
      const startTime = clock(start)
      // One block on the first day. A multi-day event gets an hour there; its date range is in the details.
      const endTime = sameDay && clock(end) > startTime ? clock(end) : clock(new Date(Math.min(start.getTime() + 3_600_000, new Date(start).setHours(23, 59, 0, 0))))
      return [
        {
          id: `event-${e.id}`,
          title: e.title,
          description: e.description,
          startDate: isoDate(start),
          startTime,
          endTime: endTime > startTime ? endTime : startTime,
          category: "Event" as const,
          location: e.location,
          status: end && end < now ? ("Completed" as const) : ("Scheduled" as const),
          isReadOnly: true,
        },
      ]
    })
    return { events: [...classes, ...assignments, ...quizzes, ...campusEvents], rows, campus }
  }, [timetable.data, feed.data, view.assignments, view.quizzes, now])

  const details = (e: CalendarEventItem) => {
    const session = rows.get(e.id)
    const campusEvent = campus.get(e.id)
    const live = session?.status === "Live"
    return (
      <EventDetails
        event={e}
        badges={
          <>
            {live && (
              <Badge tone="live" dot>
                Live now
              </Badge>
            )}
            {e.status === "Completed" && <Badge tone="neutral">{e.category === "Class" || e.category === "Event" ? "Done" : "Finished"}</Badge>}
            {campusEvent?.registered && <Badge tone="success">Registered</Badge>}
          </>
        }
        meeting={session && { provider: PROVIDER[session.provider] ?? "Online class", onJoin: joinOpenNow(session, nowMs) ? () => void join(session) : undefined }}
        timezone={session?.timezone}
        participants={session?.teacher_name ? [session.teacher_name] : undefined}
        rows={
          <>
            {campusEvent && <DetailRow icon={<CalendarClock aria-hidden="true" />}>{campusEvent.date}</DetailRow>}
            {e.location && (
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
        {e.category === "Class" && !live && (
          <Button size="sm" variant="secondary" onClick={() => onOpenTab("timetable")}>
            Open in timetable
          </Button>
        )}
        {e.category === "Deadline" && (
          <Button size="sm" variant="secondary" onClick={() => onNavigate("Assignments")}>
            Open assignments
          </Button>
        )}
        {e.category === "Quiz" && (
          <Button size="sm" variant="secondary" onClick={() => onNavigate("Quizzes")}>
            Open quizzes
          </Button>
        )}
        {e.category === "Event" && (
          <Button size="sm" variant="secondary" onClick={() => onOpenTab("events")}>
            {campusEvent?.registered ? "View event" : "View and register"}
          </Button>
        )}
      </EventDetails>
    )
  }

  const loading = !timetable.data && !feed.data && !timetable.error && !feed.error
  if (loading) {
    return (
      <div className="grid gap-3" role="status" aria-label="Loading calendar">
        <Skeleton className="h-10" />
        <SkeletonCard className="h-96" />
      </div>
    )
  }
  if (!timetable.data && !feed.data && timetable.error) {
    return (
      <EmptyState
        size="sm"
        icon={<CalendarClock aria-hidden="true" />}
        title="The calendar didn't load"
        description={timetable.error.message}
        action={
          <Button
            size="sm"
            variant="secondary"
            onClick={() => {
              void timetable.reload()
              void feed.reload()
            }}
          >
            Try again
          </Button>
        }
      />
    )
  }

  return (
    <CalendarBoard
      state={state}
      now={now}
      events={events}
      categories={STUDENT_CATEGORIES}
      renderDetails={details}
      isLive={(e) => rows.get(e.id)?.status === "Live"}
    />
  )
}
