import { PageSkeleton, Skeleton } from "@/components/ui/skeleton"

/** Same key AppShell saves, so the loading frame matches the sidebar the person left collapsed or open. */
function readCollapsed() {
  try {
    return localStorage.getItem("quantum_shell_collapsed") === "1"
  } catch {
    return false
  }
}

/** Suspense fallback shaped like the app shell (AppShell, Sidebar, TopBar) around a loading page. */
export default function RouteFallback({ variant = "app" }: { variant?: "app" | "page" }) {
  if (variant === "page") {
    return (
      <div className="mx-auto w-full max-w-5xl px-6 py-16">
        <PageSkeleton stats={0} />
      </div>
    )
  }
  const collapsed = readCollapsed()
  // Icon and label rows like the real menu; the rail shows icons only.
  const navItem = (width: string, key: number) => (
    <div key={key} className={`flex h-9 items-center gap-3 px-2.5 ${collapsed ? "justify-center px-0" : ""}`}>
      <Skeleton className="h-4 w-4 shrink-0 rounded" />
      {!collapsed && <Skeleton className={`h-3 ${width}`} />}
    </div>
  )
  const widths = ["w-20", "w-24", "w-16", "w-28", "w-20", "w-24", "w-16"]
  return (
    <div className="flex h-dvh w-full overflow-hidden bg-background" aria-busy="true">
      <aside className={`hidden shrink-0 border-r border-border bg-surface lg:block ${collapsed ? "w-[var(--shell-rail-w)]" : "w-[var(--shell-sidebar-w)]"}`}>
        <div className="flex h-full flex-col gap-1 p-3">
          <div className={`mb-4 flex h-10 items-center gap-2.5 px-1.5 ${collapsed ? "justify-center px-0" : ""}`}>
            <Skeleton className="h-7 w-7 shrink-0 rounded-md" />
            {!collapsed && (
              <div className="flex-1 space-y-1.5">
                <Skeleton className="h-3 w-32" />
                <Skeleton className="h-2.5 w-20" />
              </div>
            )}
          </div>
          <div className="flex flex-col gap-0.5">
            {widths.map(navItem)}
          </div>
          <div className="mx-2 my-3 h-px bg-border" />
          <div className="flex flex-col gap-0.5">
            {navItem("w-16", 0)}
            {navItem("w-20", 1)}
          </div>
          <div className="mt-auto">{navItem("w-16", 0)}</div>
        </div>
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-[var(--shell-topbar-h)] shrink-0 items-center gap-2 border-b border-border bg-background/80 px-3 sm:gap-3 sm:px-5">
          <Skeleton className="h-9 w-9 rounded-md lg:hidden" />
          <Skeleton className="ml-auto h-9 w-9 rounded-md sm:ml-0 sm:w-full sm:max-w-sm" />
          <div className="flex items-center gap-1.5 sm:ml-auto sm:gap-2">
            <Skeleton className="h-9 w-9 rounded-md" />
            <Skeleton className="h-9 w-9 rounded-md" />
            <Skeleton className="h-8 w-8 rounded-full" />
            <Skeleton className="hidden h-3 w-24 md:block" />
          </div>
        </header>
        <main className="min-h-0 flex-1 overflow-hidden">
          <div className="mx-auto w-full max-w-[1440px] px-4 py-5 sm:px-6 lg:py-6">
            <PageSkeleton />
          </div>
        </main>
      </div>
    </div>
  )
}
