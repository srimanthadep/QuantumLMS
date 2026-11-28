import { lazy, Suspense, useState } from "react"
import { Link, useNavigate, useSearchParams } from "react-router-dom"
import { CalendarDays, Clapperboard, ListChecks } from "lucide-react"
import Stagger, { StaggerItem } from "@/components/motion/Stagger"
import { Button } from "@/components/ui/button"
import { PageHeader } from "@/components/ui/page-header"
import { CustomSelect } from "@/components/ui/select"
import { Skeleton } from "@/components/ui/skeleton"
import { SegmentedControl } from "@/components/ui/tabs"
import { api } from "@/lib/api"
import { useResource } from "@/lib/resource"
import BatchSessionsPanel from "@/pages/admin/views/batches/sessions/BatchSessionsPanel"
import type { TeacherBatchRow } from "./batches/teacherBatch"

const ClassCalendar = lazy(() => import("./live/ClassCalendar"))

const ALL = "all"
type View = "agenda" | "calendar"

/** Every class across the teacher's batches: an agenda with every class action, or a week/month calendar. */
export default function LiveClassesPage() {
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const view: View = params.get("view") === "calendar" ? "calendar" : "agenda"
  const setView = (v: View) => setParams(v === "calendar" ? { view: v } : {}, { replace: true })
  // Same cache key as My Batches, so switching between the two pages doesn't refetch.
  const batches = useResource("teacher-batches", () => api.get<{ batches: TeacherBatchRow[] }>("/teacher/batches", { bypassCache: true }).then((r) => r.batches), 30_000)
  const list = (batches.data ?? []).map((b) => ({ id: b.id, name: b.name }))
  const [batch, setBatch] = useState(ALL)
  const picked = list.find((b) => b.id === batch)

  return (
    <Stagger className="flex flex-col gap-5" stagger={0.05}>
      <StaggerItem>
        <PageHeader
          className="mb-0"
          eyebrow="Teaching"
          title="Live classes"
          description="Host, start and manage every class across your batches."
          actions={
            <>
              <SegmentedControl
                size="sm"
                aria-label="Layout"
                value={view}
                onChange={setView}
                options={[
                  { value: "agenda" as View, label: "Agenda", icon: <ListChecks className="h-3.5 w-3.5" aria-hidden="true" /> },
                  { value: "calendar" as View, label: "Calendar", icon: <CalendarDays className="h-3.5 w-3.5" aria-hidden="true" /> },
                ]}
              />
              {view === "agenda" && (
                <CustomSelect
                  aria-label="Filter by batch"
                  value={batch}
                  onChange={setBatch}
                  options={[{ value: ALL, label: "All my batches" }, ...list.map((b) => ({ value: b.id, label: b.name }))]}
                  className="w-full sm:w-56"
                />
              )}
              <Button asChild variant="outline">
                <Link to="/teacher/recordings">
                  <Clapperboard aria-hidden="true" />
                  Recordings
                </Link>
              </Button>
            </>
          }
        />
      </StaggerItem>

      <StaggerItem>
        {view === "calendar" ? (
          <Suspense fallback={<Skeleton className="h-[600px] w-full" />}>
            <ClassCalendar />
          </Suspense>
        ) : (
          <BatchSessionsPanel
            key={batch}
            batchId={picked?.id}
            role="Teacher"
            batches={list}
            title={picked ? picked.name : "Your schedule"}
            description={picked ? "Classes for this batch, in its timezone." : "Classes from all your batches, each shown in its batch's timezone."}
            onOpenStudio={(s) => navigate(`/teacher/live-class/studio/${s.id}`)}
            onManageRecording={() => navigate("/teacher/recordings")}
          />
        )}
      </StaggerItem>
    </Stagger>
  )
}
