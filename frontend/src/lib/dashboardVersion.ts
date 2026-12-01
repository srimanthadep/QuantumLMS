import { useSyncExternalStore } from "react"

/** Which student dashboard design to show: v1 (the original) or v2 (the redesign). Kept per browser. */
export type DashboardVersion = "v1" | "v2"

const KEY = "student-dashboard-version"
const listeners = new Set<() => void>()

function read(): DashboardVersion {
  try {
    return localStorage.getItem(KEY) === "v1" ? "v1" : "v2"
  } catch {
    return "v2"
  }
}

export function setDashboardVersion(v: DashboardVersion) {
  try {
    localStorage.setItem(KEY, v)
  } catch {
    // Storage blocked: the switch still works until the page reloads.
  }
  current = v
  listeners.forEach((l) => l())
}

let current = read()

export function useDashboardVersion(): DashboardVersion {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => current,
  )
}
