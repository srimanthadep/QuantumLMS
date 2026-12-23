import { useState } from "react"
import { BarChart3 } from "lucide-react"
import { EmptyState, SegmentedControl, Skeleton } from "@/components/ui"
import AreaChart from "@/components/charts/AreaChart"
import { api } from "@/lib/api"
import { useResource } from "@/lib/resource"
import { formatDate } from "@/lib/utils"

/** What GET /teacher/analytics returns. Percentages are null when there was nothing to measure. */
export interface TeacherAnalytics {
  weeks: { week: string; attendance: number | null; average: number | null }[]
  courses: { course_id: string; attendance: number | null; average: number | null }[]
  assignments: { id: string; title: string; course_id: string; average: number; graded: number }[]
}

export function useTeacherAnalytics(courseId?: string) {
  const query = courseId ? `?course_id=${encodeURIComponent(courseId)}` : ""
  return useResource(`teacher-analytics:${courseId ?? "all"}`, () => api.get<TeacherAnalytics>(`/teacher/analytics${query}`, { bypassCache: true }), 60_000)
}

type Metric = "attendance" | "average"
const METRICS: { value: Metric; label: string }[] = [
  { value: "attendance", label: "Attendance" },
  { value: "average", label: "Average score" },
]

/** Attendance or average score for each of the last eight weeks that had any. */
export default function ClassTrend({ analytics, height = 220 }: { analytics: ReturnType<typeof useTeacherAnalytics>; height?: number }) {
  const [metric, setMetric] = useState<Metric>("attendance")
  const label = METRICS.find((m) => m.value === metric)!.label
  const points = (analytics.data?.weeks ?? []).flatMap((w) => (w[metric] === null ? [] : [{ week: w.week, value: w[metric] }]))
  return (
    <div>
      <SegmentedControl size="sm" className="mb-4" aria-label="Trend measure" options={METRICS} value={metric} onChange={setMetric} />
      {analytics.error && !analytics.data ? (
        <p role="alert" className="text-sm text-danger">
          The trend didn't load. {analytics.error.message}
        </p>
      ) : !analytics.data ? (
        <Skeleton className="w-full" style={{ height }} />
      ) : points.length < 2 ? (
        <EmptyState
          size="sm"
          icon={<BarChart3 aria-hidden="true" />}
          title={points.length ? `${points[0].value}% in the week of ${formatDate(`${points[0].week}T12:00:00Z`)}` : "Nothing to chart yet"}
          description={metric === "attendance" ? "A trend appears once classes have ended in two different weeks." : "A trend appears once work has been graded in two different weeks."}
        />
      ) : (
        <AreaChart
          key={metric}
          labels={points.map((p) => formatDate(`${p.week}T12:00:00Z`, null, { day: "numeric", month: "short" }))}
          series={[{ name: label, values: points.map((p) => p.value), color: "var(--primary-text)" }]}
          height={height}
          yMin={0}
          yMax={100}
          formatValue={(v) => `${Math.round(v)}%`}
          label={`${label} by week, last eight weeks`}
        />
      )}
    </div>
  )
}
