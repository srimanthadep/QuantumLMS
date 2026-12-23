import { useDeferredValue, useMemo, useState } from "react"
import { useNavigate } from "react-router-dom"
import { AnimatePresence, motion } from "framer-motion"
import { CalendarClock, Layers, Radio, Search, Users, X } from "lucide-react"
import Stagger, { StaggerItem } from "@/components/motion/Stagger"
import { StatCard } from "@/components/ui/StatCard"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { EmptyState } from "@/components/ui/empty-state"
import { Input } from "@/components/ui/input"
import { PageHeader } from "@/components/ui/page-header"
import { SkeletonCard } from "@/components/ui/skeleton"
import { SegmentedControl } from "@/components/ui/tabs"
import { api } from "@/lib/api"
import { useResource } from "@/lib/resource"
import { formatDate, formatTime } from "@/lib/utils"
import BatchCard from "@/pages/admin/views/batches/BatchCard"
import { teacherBatchTheme, toAdminBatch, type TeacherBatchRow } from "./batches/teacherBatch"

type Filter = "all" | "running" | "upcoming" | "past"
const FILTERS: { value: Filter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "running", label: "Running" },
  { value: "upcoming", label: "Upcoming" },
  { value: "past", label: "Past" },
]
const phase = (b: TeacherBatchRow): Exclude<Filter, "all"> =>
  b.lifecycle === "Running" ? "running" : ["Completed", "Cancelled"].includes(b.lifecycle) || b.status === "Completed" || b.status === "Archived" ? "past" : "upcoming"

/** The batches the teacher is assigned to, in the admin batch card style. Each opens its own batch page. */
export default function BatchesPage() {
  const navigate = useNavigate()
  const res = useResource("teacher-batches", () => api.get<{ batches: TeacherBatchRow[] }>("/teacher/batches", { bypassCache: true }).then((r) => r.batches), 30_000)
  const rows = useMemo(() => res.data ?? [], [res.data])
  const [filter, setFilter] = useState<Filter>("all")
  const [search, setSearch] = useState("")
  const query = useDeferredValue(search.trim().toLowerCase())

  const visible = rows.filter(
    (b) => (filter === "all" || phase(b) === filter) && (!query || [b.name, b.course_title, b.course_code, ...b.teachers].some((v) => v?.toLowerCase().includes(query))),
  )
  const running = rows.filter((b) => phase(b) === "running")
  const learners = rows.reduce((n, b) => n + b.learners, 0)
  const upcomingClasses = rows.reduce((n, b) => n + b.sessions_upcoming, 0)
  const next = rows
    .map((b) => b.next_session && { ...b.next_session, batch: b.name, timezone: b.timezone })
    .filter((s): s is NonNullable<typeof s> => Boolean(s))
    .sort((a, b) => a.starts_at.localeCompare(b.starts_at))[0]

  return (
    <Stagger className="flex flex-col gap-5" stagger={0.05}>
      <StaggerItem>
        <PageHeader className="mb-0" eyebrow="Cohorts" title="My batches" description="The live cohorts you teach: their learners, schedule and next class." />
      </StaggerItem>

      <StaggerItem>
        <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
          <StatCard loading={res.loading} icon={Layers} title="Running now" value={running.length} trend={`${rows.length} assigned in total`} tone="primary" isActive={filter === "running"} onClick={() => setFilter((f) => (f === "running" ? "all" : "running"))} />
          <StatCard loading={res.loading} icon={Users} title="Learners" value={learners.toLocaleString("en-IN")} trend="Across your batches" tone="info" />
          <StatCard loading={res.loading} icon={CalendarClock} title="Upcoming classes" value={upcomingClasses} trend="Scheduled across batches" tone="success" />
          <StatCard
            loading={res.loading}
            icon={Radio}
            title={next?.status === "Live" ? "Live now" : "Next class"}
            value={next ? formatTime(next.starts_at, next.timezone) : "—"}
            trend={next ? `${next.batch} · ${formatDate(next.starts_at, next.timezone)}` : "Nothing scheduled"}
            tone="warning"
          />
        </div>
      </StaggerItem>

      <StaggerItem>
        <Card className="p-3 sm:p-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
            <Input
              leading={<Search className="h-3.5 w-3.5" aria-hidden="true" />}
              trailing={
                search ? (
                  <button type="button" onClick={() => setSearch("")} aria-label="Clear search" className="text-muted-foreground transition-colors hover:text-foreground">
                    <X className="h-3.5 w-3.5" />
                  </button>
                ) : null
              }
              aria-label="Search batches"
              placeholder="Search batch, course or co-teacher"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              wrapperClassName="sm:max-w-sm sm:flex-1"
            />
            <SegmentedControl size="sm" aria-label="Filter batches" options={FILTERS} value={filter} onChange={setFilter} className="sm:ml-auto" />
          </div>
        </Card>
      </StaggerItem>

      <StaggerItem>
        {res.loading ? (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3" role="status" aria-label="Loading batches">
            {[0, 1, 2].map((i) => <SkeletonCard key={i} className="h-80" />)}
          </div>
        ) : res.error ? (
          <EmptyState title="Batches couldn't be loaded" description={res.error.message} action={<Button variant="outline" onClick={() => void res.reload()}>Try again</Button>} />
        ) : !rows.length ? (
          <EmptyState icon={<Layers aria-hidden="true" />} title="No batches assigned yet" description="When an admin adds you to a batch's teaching team, it appears here." />
        ) : !visible.length ? (
          <EmptyState
            icon={<Search aria-hidden="true" />}
            title="No batches match"
            description="Try another search or filter."
            action={<Button variant="outline" onClick={() => { setSearch(""); setFilter("all") }}>Clear filters</Button>}
          />
        ) : (
          <motion.div layout className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
            <AnimatePresence mode="popLayout" initial={false}>
              {visible.map((row) => {
                const batch = toAdminBatch(row, { enrolled: row.learners, waitlisted: row.waitlisted })
                return (
                  <BatchCard
                    key={row.id}
                    batch={batch}
                    theme={teacherBatchTheme(batch, row.course_category)}
                    showPrice={false}
                    cta="Open batch"
                    onOpen={() => navigate(`/teacher/batches/${encodeURIComponent(row.id)}`)}
                  />
                )
              })}
            </AnimatePresence>
          </motion.div>
        )}
      </StaggerItem>
    </Stagger>
  )
}
