import { useMemo } from "react"
import { motion } from "framer-motion"
import { useNavigate, useSearchParams } from "react-router-dom"
import { AlertTriangle, BookOpen, Download, FileText, Gauge, MessageCircleQuestion, PieChart, Sparkles, Target, TrendingUp, Users, type LucideIcon } from "lucide-react"
import {
  Avatar,
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  DataTable,
  EmptyState,
  PageHeader,
  Progress,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  StatCard,
} from "@/components/ui"
import DonutChart from "@/components/charts/DonutChart"
import Stagger, { StaggerItem } from "@/components/motion/Stagger"
import ClassTrend, { useTeacherAnalytics } from "@/components/teacher/ClassTrend"
import IconTile, { type IconTone } from "@/components/teacher/IconTile"
import { cn, csvCell } from "@/lib/utils"
import { ease } from "@/lib/motion"
import type { StudentItem } from "@/types"
import { downloadTextFile } from "@/pages/student/studentUtils"
import { useTeacherData } from "./teacherStore"
import { averageOf, LOW_ATTENDANCE, LOW_AVERAGE, pct, riskReasons } from "./teacherUtils"

interface ChartCardProps {
  title: string
  icon: LucideIcon
  tone?: IconTone
  description?: string
  action?: React.ReactNode
  children: React.ReactNode
}

function ChartCard({ title, icon, tone, description, action, children }: ChartCardProps) {
  return (
    <Card className="min-w-0 overflow-hidden">
      <CardHeader className="gap-3 pb-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <div className="flex items-center gap-2.5">
            <IconTile icon={icon} tone={tone} />
            <CardTitle>{title}</CardTitle>
          </div>
          {description && <p className="mt-2 text-sm text-muted-foreground">{description}</p>}
        </div>
        {action}
      </CardHeader>
      <CardContent>{children}</CardContent>
    </Card>
  )
}

/** How the class is doing and where it's slipping, from recorded attendance, released scores and quiz results. */
export default function AnalyticsPage() {
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const { students, courses, doubts, loaded, notify } = useTeacherData()
  const course = courses.find((c) => c.id === params.get("course"))
  const analytics = useTeacherAnalytics(course?.id)

  const cohort = useMemo(() => (course ? students.filter((s) => s.courseIds?.includes(course.id)) : students), [students, course])
  const openDoubts = doubts.filter((d) => d.status !== "Resolved" && (!course || d.courseId === course.id))

  const mix = [
    { label: "Excelling", value: cohort.filter((s) => s.status === "Excelling").length, color: "var(--success)" },
    { label: "On track", value: cohort.filter((s) => s.status === "On Track").length, color: "var(--primary)" },
    { label: "Needs attention", value: cohort.filter((s) => s.status === "Needs Attention").length, color: "var(--warning)" },
  ]
  const top = cohort
    .filter((s): s is StudentItem & { average: number } => s.average !== null)
    .sort((a, b) => b.average - a.average)
    .slice(0, 3)

  const rows = useMemo(() => {
    const figures = new Map((analytics.data?.courses ?? []).map((c) => [c.course_id, c]))
    return (course ? [course] : courses).map((c) => {
      const enrolled = students.filter((s) => s.courseIds?.includes(c.id))
      return {
        c,
        completion: averageOf(enrolled.map((s) => s.completion)),
        attendance: figures.get(c.id)?.attendance ?? null,
        score: figures.get(c.id)?.average ?? null,
        doubts: doubts.filter((d) => d.courseId === c.id && d.status !== "Resolved").length,
      }
    })
  }, [course, courses, students, doubts, analytics.data])

  const atRisk = useMemo(
    () =>
      cohort
        .map((s) => ({ s, reasons: riskReasons(s) }))
        .filter((x) => x.reasons.length > 0)
        .sort((a, b) => b.reasons.length - a.reasons.length || (a.s.average ?? 100) - (b.s.average ?? 100)),
    [cohort],
  )

  const classAverage = averageOf(cohort.map((s) => s.average))
  const attendance = averageOf(cohort.map((s) => s.attendance))
  const graded = cohort.filter((s) => s.average !== null).length
  const results = analytics.data?.assignments ?? []

  const exportCsv = () => {
    const names = new Map(courses.map((c) => [c.id, c.name]))
    const lines = [
      ["Learner", "Roll", "Courses", "Completion %", "Average %", "Attendance %", "Assignments not submitted", "Status"],
      ...cohort.map((s) => [s.name, s.rollNumber, (s.courseIds ?? []).map((id) => names.get(id) ?? id).join("; "), s.completion, s.average ?? "", s.attendance ?? "", s.pendingAssignments ?? 0, s.status]),
    ]
    downloadTextFile(lines.map((l) => l.map(csvCell).join(",")).join("\n"), `${course?.code ?? "all-courses"}-analytics.csv`, "text/csv;charset=utf-8")
    notify(`Exported analytics for ${cohort.length} learners`)
  }

  return (
    <div className="flex w-full min-w-0 flex-col">
      <PageHeader
        title="Analytics"
        description={!loaded ? "Loading your classes…" : course ? `${course.name} · ${cohort.length} learners` : `All courses · ${students.length} learners`}
        actions={
          <Button variant="outline" leftIcon={<Download aria-hidden="true" />} onClick={exportCsv} disabled={!cohort.length}>
            Export CSV
          </Button>
        }
      />

      <Stagger className="flex flex-col gap-5" stagger={0.05}>
        <StaggerItem>
          <Select
            value={course?.id ?? "all"}
            onValueChange={(v) => {
              const next = new URLSearchParams(params)
              if (v === "all") next.delete("course")
              else next.set("course", v)
              setParams(next, { replace: true })
            }}
          >
            <SelectTrigger className="w-full sm:w-72" aria-label="Course">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All courses</SelectItem>
              {courses.map((c) => (
                <SelectItem key={c.id} value={c.id}>
                  {c.code} · {c.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </StaggerItem>

        <StaggerItem>
          <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
            <StatCard loading={!loaded} title="Class average" value={pct(classAverage)} trend={graded ? `${graded} of ${cohort.length} learners graded` : "Nothing graded yet"} tone="primary" icon={Target} />
            <StatCard loading={!loaded} title="Attendance" value={pct(attendance)} trend={attendance === null ? "No class has ended yet" : "Of classes that have ended"} tone="success" icon={Gauge} />
            <StatCard loading={!loaded} title="Learners" value={cohort.length} trend={`${atRisk.length} may need help`} tone="info" icon={Users} />
            <StatCard loading={!loaded} title="Open doubts" value={openDoubts.length} trend={openDoubts.length ? "Waiting for an answer" : "All answered"} tone="warning" icon={MessageCircleQuestion} onClick={() => navigate("/teacher/doubts")} />
          </div>
        </StaggerItem>

        <StaggerItem>
          <div className="grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,1.5fr)_minmax(300px,0.75fr)]">
            <ChartCard title="Performance trend" icon={TrendingUp} description="The last eight weeks. Weeks with nothing to measure are left out.">
              <ClassTrend analytics={analytics} height={300} />
            </ChartCard>

            <ChartCard title="Learner mix" icon={PieChart} tone="success" description="Where each learner stands right now.">
              {cohort.length === 0 ? (
                <EmptyState size="sm" icon={<Users aria-hidden="true" />} title={loaded ? "No learners yet" : "Loading…"} />
              ) : (
                <DonutChart
                  data={mix.filter((m) => m.value > 0)}
                  size={148}
                  thickness={18}
                  center={
                    <>
                      <span className="text-2xl font-semibold tabular-nums text-foreground">{cohort.length}</span>
                      <span className="text-[11px] text-muted-foreground">learners</span>
                    </>
                  }
                />
              )}
              {top.length > 0 && (
                <div className="mt-5 border-t border-border pt-4">
                  <p className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-subtle-foreground">Top of the class</p>
                  <ul className="flex flex-col gap-1">
                    {top.map((s) => (
                      <li key={s.id}>
                        <button
                          type="button"
                          onClick={() => navigate(`/teacher/students?student=${s.id}`)}
                          className="-mx-2 flex w-[calc(100%+1rem)] items-center gap-2.5 rounded-md px-2 py-1.5 text-left transition-colors hover:bg-surface-2"
                        >
                          <Avatar src={s.image} name={s.name} size="xs" />
                          <span className="min-w-0 flex-1 truncate text-sm text-foreground">{s.name}</span>
                          <span className="text-caption tabular-nums text-muted-foreground">{s.average}%</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </ChartCard>
          </div>
        </StaggerItem>

        <StaggerItem>
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            <ChartCard title="Assignment results" icon={FileText} tone="warning" description="Average released score on each graded assignment.">
              {results.length === 0 ? (
                <EmptyState size="sm" icon={<FileText aria-hidden="true" />} title={analytics.data ? "No graded work yet" : analytics.error ? "The results didn't load" : "Loading…"} />
              ) : (
                <ul className="flex flex-col gap-3">
                  {results.map((r, i) => (
                    <li key={r.id}>
                      <div className="mb-1 flex items-baseline justify-between gap-3 text-sm">
                        <span className="min-w-0 truncate text-foreground">
                          <span className="text-caption text-muted-foreground">{courses.find((c) => c.id === r.course_id)?.code ?? r.course_id} · </span>
                          {r.title}
                        </span>
                        <span className="shrink-0 font-semibold tabular-nums text-foreground">{r.average}%</span>
                      </div>
                      <div className="h-2 overflow-hidden rounded-full bg-surface-2 ring-1 ring-inset ring-border">
                        <motion.div
                          className={cn("h-full w-full origin-left rounded-full", r.average >= 85 ? "bg-success" : r.average >= LOW_AVERAGE ? "bg-primary" : "bg-warning")}
                          initial={{ scaleX: 0 }}
                          whileInView={{ scaleX: r.average / 100 }}
                          viewport={{ once: true }}
                          transition={{ duration: 0.7, ease: ease.out, delay: i * 0.05 }}
                        />
                      </div>
                      <p className="mt-0.5 text-[11px] text-muted-foreground">{r.graded} graded</p>
                    </li>
                  ))}
                </ul>
              )}
            </ChartCard>

            <ChartCard
              title="At-risk learners"
              icon={AlertTriangle}
              tone="danger"
              description={`Attendance under ${LOW_ATTENDANCE}%, an average under ${LOW_AVERAGE}%, or two or more assignments not submitted.`}
              action={loaded && <Badge tone={atRisk.length ? "danger" : "neutral"}>{atRisk.length}</Badge>}
            >
              {atRisk.length === 0 ? (
                <EmptyState size="sm" icon={<Sparkles aria-hidden="true" />} title={loaded ? "Nobody at risk" : "Loading…"} />
              ) : (
                <ul className="-mx-2 flex flex-col">
                  {atRisk.slice(0, 5).map(({ s, reasons }) => (
                    <li key={s.id}>
                      <button
                        type="button"
                        onClick={() => navigate(`/teacher/students?student=${s.id}`)}
                        className="flex w-full items-start gap-3 rounded-md px-2 py-2.5 text-left transition-colors hover:bg-surface-2"
                      >
                        <Avatar src={s.image} name={s.name} size="sm" />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-medium text-foreground">{s.name}</span>
                          <span className="block text-caption leading-5 text-muted-foreground">{reasons.map((r) => r.label).join(" · ")}</span>
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              {atRisk.length > 5 && (
                <Button size="sm" variant="ghost" className="mt-2" onClick={() => navigate("/teacher/students")}>
                  See all learners
                </Button>
              )}
            </ChartCard>
          </div>
        </StaggerItem>

        <StaggerItem>
          <ChartCard title="Course comparison" icon={BookOpen}>
            <DataTable
              caption="Course comparison"
              data={rows}
              rowKey={(r) => r.c.id}
              onRowClick={(r) => navigate(`/teacher/courses/${r.c.id}`)}
              columns={[
                {
                  id: "course",
                  header: "Course",
                  sortValue: (r) => r.c.name,
                  cell: (r) => (
                    <span className="block min-w-0">
                      <span className="block truncate font-medium text-foreground">{r.c.name}</span>
                      <span className="block text-caption text-muted-foreground">
                        {r.c.code} · {r.c.enrolledStudentsCount} learners
                      </span>
                    </span>
                  ),
                },
                {
                  id: "completion",
                  header: "Completed",
                  sortValue: (r) => r.completion ?? -1,
                  cell: (r) => (
                    <span className="flex items-center gap-2">
                      <Progress value={r.completion ?? 0} size="xs" className="w-16" label={`${pct(r.completion)} of lessons completed`} />
                      <span className="tabular-nums">{pct(r.completion)}</span>
                    </span>
                  ),
                },
                { id: "score", header: "Score", align: "right", sortValue: (r) => r.score ?? -1, cell: (r) => <span className="tabular-nums">{pct(r.score)}</span> },
                { id: "attendance", header: "Attendance", align: "right", hideOnMobile: true, sortValue: (r) => r.attendance ?? -1, cell: (r) => <span className="tabular-nums">{pct(r.attendance)}</span> },
                {
                  id: "doubts",
                  header: "Open doubts",
                  align: "right",
                  hideOnMobile: true,
                  sortValue: (r) => r.doubts,
                  cell: (r) => (r.doubts ? <Badge tone="warning">{r.doubts}</Badge> : <span className="text-muted-foreground">0</span>),
                },
              ]}
              mobileCard={(r) => (
                <div>
                  <p className="text-sm font-medium text-foreground">{r.c.name}</p>
                  <p className="text-caption text-muted-foreground">
                    {r.c.code} · {pct(r.completion)} completed · score {pct(r.score)}
                  </p>
                </div>
              )}
            />
          </ChartCard>
        </StaggerItem>
      </Stagger>
    </div>
  )
}
