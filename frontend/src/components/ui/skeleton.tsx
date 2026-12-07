import * as React from "react"
import { cn } from "@/lib/utils"

/** Placeholder block with a transform-only shimmer band. */
function Skeleton({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div aria-hidden="true" className={cn("relative overflow-hidden rounded-md bg-surface-2", className)} {...props}>
      <div className="absolute inset-0 -translate-x-full animate-[q-shimmer_1.6s_ease-in-out_infinite] bg-gradient-to-r from-transparent via-foreground/[0.06] to-transparent" />
    </div>
  )
}

/** A few lines of text-shaped skeletons. */
export function SkeletonText({ lines = 3, className }: { lines?: number; className?: string }) {
  return (
    <div className={cn("space-y-2", className)} aria-hidden="true">
      {Array.from({ length: lines }, (_, i) => (
        <Skeleton key={i} className={cn("h-3", i === lines - 1 ? "w-3/5" : "w-full")} />
      ))}
    </div>
  )
}

/** A loading card: the same frame as Card and StatCard, with a few placeholder lines. Set its height with className. */
export function SkeletonCard({ className }: { className?: string }) {
  return (
    <div aria-hidden="true" className={cn("flex flex-col gap-2.5 overflow-hidden rounded-lg border border-border bg-surface p-4 shadow-[var(--elev-xs)]", className)}>
      <Skeleton className="h-3 w-2/5" />
      <Skeleton className="h-3 w-3/4" />
      <Skeleton className="h-3 w-1/2" />
    </div>
  )
}

/** A loading page: the PageHeader shape, a row of stat cards and two content cards. */
export function PageSkeleton({ stats = 4 }: { stats?: number }) {
  return (
    <div className="space-y-6" role="status" aria-label="Loading">
      <div className="space-y-2">
        <Skeleton className="h-3 w-20" />
        <Skeleton className="h-8 w-64 max-w-full" />
        <Skeleton className="h-4 w-96 max-w-full" />
      </div>
      {stats > 0 && (
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          {Array.from({ length: stats }, (_, i) => (
            <SkeletonCard key={i} className="min-h-[112px]" />
          ))}
        </div>
      )}
      <div className="grid gap-4 lg:grid-cols-3">
        <SkeletonCard className="h-72 lg:col-span-2" />
        <SkeletonCard className="h-72" />
      </div>
      <span className="sr-only">Loading</span>
    </div>
  )
}

export { Skeleton }
export default Skeleton
