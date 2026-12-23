import { useEffect, useMemo, useState } from "react"
import { Search, Users } from "lucide-react"
import { Avatar, Badge, Card, CardContent, EmptyState, Input, PageHeader, StatCard } from "@/components/ui"
import { timeAgo } from "@/lib/utils"
import { loadAgents, type SupportAgent } from "./deskApi"

interface SupportAgentsPageProps {
  onToast?: (msg: string) => void
}

const minutes = (m: number | null) => (m === null ? "—" : m < 60 ? `${m}m` : `${Math.floor(m / 60)}h ${m % 60}m`)

/**
 * Everyone who works the desk: Support accounts, plus admins who have answered tickets or chats, with their last 30 days
 * of activity. New agents are added as Support users by an administrator.
 */
export default function SupportAgentsPage({ onToast }: SupportAgentsPageProps) {
  const [agents, setAgents] = useState<SupportAgent[] | null>(null)
  const [query, setQuery] = useState("")

  useEffect(() => {
    loadAgents()
      .then(setAgents)
      .catch((e: Error) => {
        setAgents([])
        onToast?.(e.message)
      })
  }, [onToast])

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase()
    return (agents ?? []).filter((a) => !q || a.name.toLowerCase().includes(q) || a.email.toLowerCase().includes(q))
  }, [agents, query])

  const totals = useMemo(() => {
    const list = agents ?? []
    const timed = list.filter((a) => a.avg_first_response_minutes !== null)
    return {
      replies: list.reduce((s, a) => s + a.ticket_replies + a.chat_replies, 0),
      resolved: list.reduce((s, a) => s + a.tickets_resolved, 0),
      firstResponse: timed.length ? Math.round(timed.reduce((s, a) => s + (a.avg_first_response_minutes ?? 0), 0) / timed.length) : null,
      active: list.filter((a) => a.last_active_at && Date.now() - Date.parse(a.last_active_at) < 7 * 86_400_000).length,
    }
  }, [agents])

  return (
    <div className="space-y-6">
      <PageHeader
        title="Agents"
        description="Who answers tickets and chats, and how they've done over the last 30 days."
        breadcrumb={[{ label: "Support", href: "/support" }, { label: "Agents" }]}
      />

      <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
        <StatCard loading={!agents} title="Agents" value={agents ? String(agents.length) : "—"} subtitle={`${totals.active} active this week`} />
        <StatCard loading={!agents} title="Replies sent" value={String(totals.replies)} subtitle="Tickets and chats, 30 days" />
        <StatCard loading={!agents} title="Tickets resolved" value={String(totals.resolved)} subtitle="30 days" />
        <StatCard loading={!agents} title="First response" value={minutes(totals.firstResponse)} subtitle="Average, 30 days" />
      </div>

      <div className="relative max-w-sm">
        <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
        <Input placeholder="Search by name or email" aria-label="Search agents" value={query} onChange={(e) => setQuery(e.target.value)} className="h-9 pl-8 text-sm" />
      </div>

      {!agents ? (
        <p className="text-sm text-muted-foreground">Loading agents…</p>
      ) : visible.length === 0 ? (
        <EmptyState
          icon={<Users className="h-5 w-5" />}
          title={agents.length ? "No agents match" : "No agents yet"}
          description={agents.length ? "Try another name or email." : "An administrator adds agents as Support users. Admins who answer tickets appear here too."}
        />
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {visible.map((a) => (
            <Card key={a.id}>
              <CardContent className="space-y-4 p-4">
                <div className="flex items-center gap-3">
                  <Avatar name={a.name} src={a.avatar_url} className="h-10 w-10" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold text-foreground">{a.name}</p>
                    <p className="truncate text-xs text-muted-foreground">{a.email}</p>
                  </div>
                  <Badge tone={a.role === "Support" ? "primary" : "neutral"}>{a.role}</Badge>
                </div>
                <dl className="grid grid-cols-2 gap-3 text-xs">
                  {[
                    ["Ticket replies", a.ticket_replies],
                    ["Chat replies", a.chat_replies],
                    ["Tickets resolved", a.tickets_resolved],
                    ["First response", minutes(a.avg_first_response_minutes)],
                  ].map(([label, value]) => (
                    <div key={label} className="rounded-md border border-border bg-surface-2/50 px-3 py-2">
                      <dt className="text-muted-foreground">{label}</dt>
                      <dd className="mt-0.5 text-sm font-semibold tabular-nums text-foreground">{value}</dd>
                    </div>
                  ))}
                </dl>
                <p className="text-[11px] text-muted-foreground">{a.last_active_at ? `Last reply ${timeAgo(a.last_active_at)}` : "No replies yet"}</p>
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  )
}
