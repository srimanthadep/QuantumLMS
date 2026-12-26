import { motion } from "framer-motion"
import { CalendarClock, Play, Radio, Users } from "lucide-react"
import { Avatar, Badge, Button } from "@/components/ui"
import { cn, zoneLabel } from "@/lib/utils"
import { ease } from "@/lib/motion"
import type { LiveSessionItem } from "@/types"
import { useTeacherData } from "@/pages/teacher/teacherStore"
import { classAction, dayLabel, formatTime, formatTimeRange, relativeTo, sessionElapsed } from "@/pages/teacher/teacherUtils"

interface LiveSessionHeroProps {
  session: LiveSessionItem
  /** Opens what classAction() names: the classroom or the schedule. */
  onPrimary: () => void
  className?: string
}

/**
 * The teacher portal's focal surface: the class that is live right now, or the next one.
 * Dark in both themes, so its text is white.
 */
export default function LiveSessionHero({ session, onPrimary, className }: LiveSessionHeroProps) {
  const { students, courses } = useTeacherData()
  const live = session.status === "Live Now"
  const course = courses.find((c) => c.id === session.courseId)
  const { elapsed, total, pct } = sessionElapsed(session)
  const enrolled = course?.enrolledStudentsCount ?? 0
  const faces = students.filter((s) => s.image && s.courseIds?.includes(session.courseId)).slice(0, 5)

  return (
    <section
      aria-label={live ? "Live class" : "Next class"}
      className={cn("relative isolate overflow-hidden rounded-2xl border border-[#2B7AE4]/35 bg-ink-950 shadow-[0_14px_34px_-10px_rgba(3,49,108,0.45)]", className)}
      style={{ backgroundImage: "linear-gradient(90deg, #03316C 0%, #00326F 40%, #0E58B5 76%, #0B6FDE 100%)" }}
    >
      {course?.thumbnail && (
        <img
          src={course.thumbnail}
          alt=""
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-0 right-0 -z-10 h-full w-full object-cover opacity-[0.16] [mask-image:linear-gradient(90deg,transparent_8%,black_70%)] lg:w-2/3"
        />
      )}
      <svg aria-hidden="true" className="pointer-events-none absolute inset-0 -z-10 h-full w-full opacity-90 [mask-image:linear-gradient(90deg,transparent_22%,black_68%)]">
        <defs>
          <pattern id="teacher-live-geo" width="64" height="64" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <path d="M 0 32 L 32 32 L 32 0 M 32 64 L 32 32 L 64 32 M 16 16 L 48 16 L 48 48" fill="none" stroke="rgba(255,255,255,0.085)" strokeWidth="1.25" />
          </pattern>
        </defs>
        <rect width="100%" height="100%" fill="url(#teacher-live-geo)" />
      </svg>
      <div aria-hidden="true" className="pointer-events-none absolute -right-16 -top-20 -z-10 h-64 w-64 rounded-full bg-[#3898FF]/25 blur-3xl" />

      <div className="grid gap-8 p-6 sm:p-8 lg:grid-cols-[minmax(0,1.3fr)_minmax(280px,0.7fr)] lg:items-center">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            {live ? (
              <Badge tone="live" dot className="text-ink-950">
                Live now
              </Badge>
            ) : (
              <Badge className="border-white/15 bg-white/10 text-white">
                <CalendarClock className="h-3 w-3" aria-hidden="true" />
                Up next
              </Badge>
            )}
            <span className="text-caption font-medium text-blue-100/80">
              {live ? `${elapsed} min in · ${total - elapsed} min left` : `${dayLabel(session.scheduledDate)} · starts ${relativeTo(session.scheduledDate, session.startTime)}`}
            </span>
          </div>
          <p className="mt-4 text-[11px] font-semibold uppercase tracking-[0.12em] text-sky-200">
            {[session.courseCode, session.batchName].filter(Boolean).join(" · ")}
          </p>
          <h2 className="mt-1 max-w-2xl text-[26px] font-semibold leading-tight tracking-tight text-white sm:text-h2">{session.title}</h2>
          <p className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-white/85">
            <span>{formatTimeRange(session.startTime, session.endTime)} {zoneLabel(session.timezone)}</span>
          </p>

          {live ? (
            <div className="mt-6 max-w-xl">
              <div className="mb-2 flex items-center justify-between text-caption font-medium text-white">
                <span className="tabular-nums">{formatTime(session.startTime)}</span>
                <span className="text-white/80">Class progress</span>
                <span className="tabular-nums">{formatTime(session.endTime)}</span>
              </div>
              <div
                role="progressbar"
                aria-label="Class progress"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.round(pct * 100)}
                className="h-2 overflow-hidden rounded-full bg-white/15"
              >
                <motion.div
                  className="h-full w-full origin-left rounded-full bg-gradient-to-r from-sky-300 to-white"
                  initial={{ scaleX: 0 }}
                  animate={{ scaleX: pct }}
                  transition={{ duration: 0.9, ease: ease.out, delay: 0.2 }}
                />
              </div>
            </div>
          ) : (
            session.classNotes && <p className="mt-4 line-clamp-2 max-w-xl text-sm leading-6 text-white/80">{session.classNotes}</p>
          )}

          {session.topicsCovered && session.topicsCovered.length > 0 && (
            <ul className="mt-4 flex flex-wrap gap-1.5" aria-label="Topics">
              {session.topicsCovered.slice(0, 4).map((t) => (
                <li key={t} className="rounded-full border border-white/15 bg-white/10 px-2.5 py-0.5 text-[11px] font-medium text-white">
                  {t}
                </li>
              ))}
            </ul>
          )}

          <div className="mt-6 flex flex-wrap gap-2.5">
            <Button
              variant="ghost"
              onClick={onPrimary}
              leftIcon={live ? <Radio aria-hidden="true" /> : <Play className="fill-current" aria-hidden="true" />}
              className="rounded-xl bg-white px-5 font-semibold text-[#03265A] shadow-[0_8px_20px_-6px_rgba(0,0,0,0.35)] hover:bg-white/90 hover:text-[#03265A] active:scale-[0.98]"
            >
              {classAction(session).label}
            </Button>
          </div>
        </div>

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-1">
          <div className="rounded-2xl border border-white/15 bg-black/20 p-4">
              <div className="flex items-center gap-4">
                <span className="flex h-14 w-14 shrink-0 flex-col items-center justify-center rounded-lg border border-white/15 bg-white/10 text-center">
                  <span className="text-[10px] font-semibold uppercase tracking-wider text-white/80">{formatTime(session.startTime).split(" ")[1]}</span>
                  <span className="text-lg font-semibold tabular-nums leading-5 text-white">{formatTime(session.startTime).split(" ")[0]}</span>
                </span>
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-white">{session.durationMinutes} minute class</p>
                  {!live && <p className="mt-0.5 text-caption leading-5 text-white/80">Everyone in the batch gets an email 30 minutes before it starts.</p>}
                </div>
              </div>
          </div>
          <div className="rounded-2xl border border-white/15 bg-black/20 p-4">
            <div className="flex items-center justify-between gap-3">
              <div className="flex -space-x-2" aria-hidden="true">
                {faces.map((s) => (
                  <Avatar key={s.id} src={s.image} name={s.name} size="sm" className="rounded-full ring-2 ring-[#0E58B5] [&_img]:ring-0" />
                ))}
                {enrolled > faces.length && (
                  <span className="relative flex h-8 w-8 items-center justify-center rounded-full bg-white/15 text-[10px] font-semibold text-white ring-2 ring-[#0E58B5]">+{enrolled - faces.length}</span>
                )}
              </div>
              <span className="inline-flex items-center gap-1.5 text-caption text-white/80">
                <Users className="h-3.5 w-3.5" aria-hidden="true" />
                {enrolled} {enrolled === 1 ? "learner" : "learners"} on this course
              </span>
            </div>
          </div>
        </div>
      </div>
    </section>
  )
}
