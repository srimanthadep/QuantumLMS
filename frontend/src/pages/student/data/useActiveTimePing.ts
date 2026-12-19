import { useEffect } from "react"
import { api } from "@/lib/api"

const MINUTE = 60_000
/** No click, key or scroll for this long (and no video playing) counts as away. */
const IDLE_AFTER = 5 * MINUTE

/**
 * Active time: once a minute, while the tab is visible and the learner is using it (recent input, or a lesson video
 * playing), tell the server. Each ping is one minute of active time on the learner's activity heatmap.
 */
export function useActiveTimePing() {
  useEffect(() => {
    let lastInput = Date.now()
    const touch = () => {
      lastInput = Date.now()
    }
    const events = ["pointerdown", "keydown", "scroll", "pointermove"] as const
    for (const e of events) window.addEventListener(e, touch, { passive: true, capture: true })
    const timer = window.setInterval(() => {
      if (document.visibilityState !== "visible") return
      const watching = Array.from(document.querySelectorAll("video")).some((v) => !v.paused && !v.ended)
      if (!watching && Date.now() - lastInput > IDLE_AFTER) return
      void api.post("/student/activity/ping").catch(() => {})
    }, MINUTE)
    return () => {
      window.clearInterval(timer)
      for (const e of events) window.removeEventListener(e, touch, { capture: true })
    }
  }, [])
}
