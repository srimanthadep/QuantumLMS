import { useCallback, useState } from "react"
import { useNavigate } from "react-router-dom"
import { useToast } from "@/components/ui/toast"
import { api } from "@/lib/api"
import type { DatedSession } from "./LiveSessionsPanel"

export interface MeetingLink { url: string; passcode?: string | null }

/** Opens a Zoom or Meet class in a new tab. Call it straight from the click: the tab has to open before the link is fetched. */
export async function openMeetingLink(sessionId: string, as: "join" | "host"): Promise<MeetingLink & { opened: boolean }> {
  const popup = window.open("about:blank", "_blank")
  if (popup) popup.opener = null
  try {
    const link = await api.post<MeetingLink>(`/sessions/${sessionId}/${as}`, {})
    popup?.location.replace(link.url)
    return { ...link, opened: Boolean(popup) }
  } catch (e) {
    popup?.close()
    throw e
  }
}

/** Joins a class from anywhere in the student portal. The server checks the seat and the join window, and records the join. */
export function useJoinClass() {
  const navigate = useNavigate()
  const toast = useToast()
  const [joining, setJoining] = useState<string | null>(null)
  const join = useCallback(
    async (session: Pick<DatedSession, "id" | "provider">) => {
      if (session.provider === "own_stream") return navigate(`/live/${session.id}`)
      setJoining(session.id)
      try {
        const link = await openMeetingLink(session.id, "join")
        if (!link.opened || link.passcode) {
          toast.show(link.opened ? "Class opened in a new tab" : "Your browser blocked the new tab", {
            description: link.passcode ? `Passcode: ${link.passcode}` : undefined,
            tone: link.opened ? "success" : "warning",
            duration: 60_000,
            action: { label: "Open class", onClick: () => window.open(link.url, "_blank", "noopener,noreferrer") },
          })
        }
      } catch (e) {
        toast.error(e instanceof Error ? e.message : "Couldn't join this class")
      } finally {
        setJoining(null)
      }
    },
    [navigate, toast],
  )
  return { join, joining }
}
