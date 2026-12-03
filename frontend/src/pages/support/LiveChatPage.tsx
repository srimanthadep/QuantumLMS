import { useCallback, useEffect, useRef, useState } from "react"
import { CheckCircle2, Headphones, Search, Send } from "lucide-react"
import { Avatar, Badge, Button, Card, EmptyState, Input, PageHeader } from "@/components/ui"
import Student360Sheet from "@/pages/admin/views/shared/Student360Sheet"
import { useChannel, useWsStatus } from "@/lib/ws"
import { cn, timeAgo } from "@/lib/utils"
import { loadChat, loadChats, resolveChat, sendChatReply, type ChatMessageRow, type ChatSummary } from "./deskApi"

interface LiveChatPageProps {
  onToast?: (msg: string) => void
}

type Filter = "all" | "waiting" | "resolved"

const STATUS: Record<ChatSummary["status"], { label: string; tone: "warning" | "success" | "neutral" }> = {
  waiting: { label: "Waiting", tone: "warning" },
  answered: { label: "Answered", tone: "success" },
  resolved: { label: "Resolved", tone: "neutral" },
}

const clock = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })

/** The support desk's live chat: every learner conversation from the last 30 days, answered in real time. */
export default function LiveChatPage({ onToast }: LiveChatPageProps) {
  const [chats, setChats] = useState<ChatSummary[] | null>(null)
  const [selected, setSelected] = useState<string | null>(null)
  const [messages, setMessages] = useState<ChatMessageRow[]>([])
  const [filter, setFilter] = useState<Filter>("all")
  const [query, setQuery] = useState("")
  const [draft, setDraft] = useState("")
  const [sending, setSending] = useState(false)
  const [profileOpen, setProfileOpen] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const wsStatus = useWsStatus()
  const end = useRef<HTMLDivElement>(null)

  const refreshQueue = useCallback(() => {
    loadChats()
      .then((list) => {
        setChats(list)
        setError(null)
        setSelected((cur) => cur ?? list.find((c) => c.status === "waiting")?.student_id ?? list[0]?.student_id ?? null)
      })
      .catch((e: Error) => setError(e.message))
  }, [])
  useEffect(refreshQueue, [refreshQueue])
  // Any new message or resolution anywhere on the desk refreshes the queue.
  useChannel("support", refreshQueue)

  useEffect(() => {
    if (!selected) return setMessages([])
    let live = true
    loadChat(selected).then((m) => live && setMessages(m)).catch((e: Error) => onToast?.(e.message))
    return () => {
      live = false
    }
  }, [selected, onToast])

  // The open conversation updates as the learner (or another agent) writes.
  useChannel(selected ? `chat:${selected}` : null, (event, payload) => {
    if (event !== "message" || !payload?.id) return
    setMessages((list) =>
      list.some((m) => String(m.id) === String(payload.id))
        ? list
        : [...list, { id: payload.id, sender: payload.sender === "student" ? "student" : "agent", body: payload.text, created_at: new Date().toISOString(), agent_name: payload.sender === "agent" ? payload.senderName : null }],
    )
  })

  useEffect(() => {
    end.current?.scrollIntoView({ behavior: "smooth", block: "end" })
  }, [messages.length])

  const current = chats?.find((c) => c.student_id === selected) ?? null
  const visible = (chats ?? []).filter((c) => {
    if (filter === "waiting" && c.status !== "waiting") return false
    if (filter === "resolved" && c.status !== "resolved") return false
    const q = query.trim().toLowerCase()
    return !q || c.name.toLowerCase().includes(q) || c.email.toLowerCase().includes(q) || c.last_message.toLowerCase().includes(q)
  })
  const waiting = (chats ?? []).filter((c) => c.status === "waiting").length

  const send = async (e: React.FormEvent) => {
    e.preventDefault()
    const text = draft.trim()
    if (!text || !current || sending) return
    setSending(true)
    try {
      const msg = await sendChatReply(current.student_id, text)
      setMessages((list) => (list.some((m) => String(m.id) === String(msg.id)) ? list : [...list, msg]))
      setDraft("")
      refreshQueue()
    } catch (err) {
      onToast?.(err instanceof Error ? err.message : "Your message couldn't be sent.")
    } finally {
      setSending(false)
    }
  }

  const resolve = async () => {
    if (!current) return
    try {
      await resolveChat(current.student_id)
      onToast?.(`Chat with ${current.name} resolved.`)
      refreshQueue()
    } catch (err) {
      onToast?.(err instanceof Error ? err.message : "The chat couldn't be resolved.")
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Live chat"
        description="Learner conversations from the last 30 days. Replies reach the learner instantly."
        breadcrumb={[{ label: "Support", href: "/support" }, { label: "Live chat" }]}
        actions={
          <Badge tone={wsStatus === "connected" ? "live" : "warning"} dot>
            {wsStatus === "connected" ? "Live" : "Reconnecting…"}
          </Badge>
        }
      />

      <Card className="flex h-[700px] flex-col overflow-hidden">
        <div className="grid h-full min-h-0 grid-cols-1 divide-y divide-border md:grid-cols-12 md:divide-x md:divide-y-0">
          <div className="flex h-full min-h-0 flex-col bg-surface md:col-span-4">
            <div className="space-y-2 border-b border-border p-3">
              <div className="relative">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
                <Input placeholder="Search conversations" aria-label="Search conversations" value={query} onChange={(e) => setQuery(e.target.value)} className="h-8 pl-8 text-xs" />
              </div>
              <div className="grid grid-cols-3 gap-1 rounded-md bg-surface-2 p-1 text-xs" role="tablist" aria-label="Filter conversations">
                {(["all", "waiting", "resolved"] as const).map((f) => (
                  <button
                    key={f}
                    type="button"
                    role="tab"
                    aria-selected={filter === f}
                    onClick={() => setFilter(f)}
                    className={cn("rounded py-1 font-medium capitalize transition-colors", filter === f ? "bg-surface font-semibold text-foreground shadow-xs" : "text-muted-foreground hover:text-foreground")}
                  >
                    {f === "waiting" && waiting ? `waiting · ${waiting}` : f}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex-1 divide-y divide-border overflow-y-auto">
              {error ? (
                <p className="p-6 text-center text-xs text-danger">{error}</p>
              ) : !chats ? (
                <p className="p-6 text-center text-xs text-muted-foreground">Loading conversations…</p>
              ) : visible.length === 0 ? (
                <p className="p-6 text-center text-xs text-muted-foreground">{chats.length ? "No conversations match." : "No learner has started a chat yet."}</p>
              ) : (
                visible.map((c) => (
                  <button
                    key={c.student_id}
                    type="button"
                    onClick={() => setSelected(c.student_id)}
                    className={cn("flex w-full items-start gap-3 p-3.5 text-left transition-colors", selected === c.student_id ? "border-l-2 border-primary bg-primary-soft/40" : "hover:bg-surface-2")}
                  >
                    <Avatar name={c.name} src={c.avatar_url ?? undefined} className="h-9 w-9 shrink-0 border border-border" />
                    <div className="min-w-0 flex-1">
                      <div className="mb-0.5 flex items-center justify-between gap-2 text-xs">
                        <span className="truncate font-semibold text-foreground">{c.name}</span>
                        <span className="shrink-0 text-[11px] text-muted-foreground">{timeAgo(c.last_at)}</span>
                      </div>
                      <p className="line-clamp-1 text-xs text-muted-foreground">{c.last_message}</p>
                      <Badge tone={STATUS[c.status].tone} className="mt-1">
                        {STATUS[c.status].label}
                      </Badge>
                    </div>
                  </button>
                ))
              )}
            </div>
          </div>

          <div className="flex h-full min-h-0 flex-col bg-surface md:col-span-8">
            {current ? (
              <>
                <div className="flex shrink-0 items-center justify-between gap-3 border-b border-border bg-surface-2/40 p-3.5">
                  <button type="button" onClick={() => setProfileOpen(true)} className="-m-1.5 flex min-w-0 items-center gap-3 rounded-lg p-1.5 text-left transition-colors hover:bg-surface-2" title="Open the learner's profile">
                    <Avatar name={current.name} src={current.avatar_url ?? undefined} className="h-9 w-9" />
                    <div className="min-w-0">
                      <h4 className="truncate text-sm font-semibold text-foreground">{current.name}</h4>
                      <p className="truncate text-xs text-muted-foreground">{[current.batch, current.email].filter(Boolean).join(" · ")}</p>
                    </div>
                  </button>
                  <Button variant="outline" size="sm" className="h-8 shrink-0 text-xs" onClick={resolve} disabled={current.status === "resolved"}>
                    <CheckCircle2 className="mr-1.5 h-3.5 w-3.5 text-success" aria-hidden="true" />
                    {current.status === "resolved" ? "Resolved" : "Resolve"}
                  </Button>
                </div>

                <div className="flex-1 space-y-3 overflow-y-auto p-4" aria-live="polite">
                  {messages.map((m) => {
                    const agent = m.sender === "agent"
                    return (
                      <div key={m.id} className={cn("flex flex-col", agent ? "items-end" : "items-start")}>
                        <div className={cn("max-w-[80%] space-y-1 rounded-lg p-3 text-xs shadow-xs sm:text-sm", agent ? "bg-primary text-primary-foreground" : "border border-border bg-surface-2 text-foreground")}>
                          <div className={cn("flex items-center justify-between gap-3 text-[10px] font-medium", agent ? "text-primary-foreground/80" : "text-muted-foreground")}>
                            <span>{agent ? (m.agent_name ?? "Automatic reply") : current.name}</span>
                            <span>{clock(m.created_at)}</span>
                          </div>
                          <p className="whitespace-pre-wrap leading-relaxed">{m.body}</p>
                        </div>
                      </div>
                    )
                  })}
                  <div ref={end} />
                </div>

                <form onSubmit={send} className="flex shrink-0 items-center gap-2 border-t border-border bg-surface p-3">
                  <Input placeholder={`Reply to ${current.name.split(" ")[0]}…`} aria-label="Your reply" value={draft} maxLength={2000} onChange={(e) => setDraft(e.target.value)} className="flex-1 text-xs sm:text-sm" />
                  <Button type="submit" size="sm" disabled={!draft.trim()} loading={sending} aria-label="Send">
                    <Send className="h-4 w-4" aria-hidden="true" />
                  </Button>
                </form>
              </>
            ) : (
              <div className="flex flex-1 items-center justify-center p-8">
                <EmptyState icon={<Headphones className="h-5 w-5" />} title="No conversation selected" description="Learners start chats from their Help page. Pick one on the left to answer it." />
              </div>
            )}
          </div>
        </div>
      </Card>

      <Student360Sheet
        studentId={profileOpen && current ? current.student_id : null}
        preview={current ? { name: current.name, email: current.email, avatar_url: current.avatar_url } : undefined}
        audience="support"
        onClose={() => setProfileOpen(false)}
      />
    </div>
  )
}
