import { useMemo, useState } from "react"
import { motion } from "framer-motion"
import {
  BookOpen,
  ClipboardCheck,
  LifeBuoy,
  Mail,
  MessageCircleQuestion,
  PlayCircle,
  Radio,
  Search,
  Send,
  ShieldCheck,
  Ticket,
  X,
  type LucideIcon,
} from "lucide-react"
import {
  Accordion,
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  EmptyState,
  Field,
  Input,
  PageHeader,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Skeleton,
  Textarea,
  type BadgeTone,
} from "@/components/ui"
import Stagger, { StaggerItem } from "@/components/motion/Stagger"
import CopyButton from "@/components/student/CopyButton"
import IconTile, { type IconTone } from "@/components/teacher/IconTile"
import { api, type Tables } from "@/lib/api"
import { useResource } from "@/lib/resource"
import { cn, formatDate, formatDateTime } from "@/lib/utils"
import { spring } from "@/lib/motion"
import { useTeacherData } from "./teacherStore"
import { firstName } from "./teacherUtils"

type TicketRow = Tables<"support_tickets">
type ReplyRow = Tables<"ticket_replies">

type TopicId =
  | "account"
  | "live"
  | "assignments"
  | "courses"
  | "technical"
  | "payments"
  | "notifications"
  | "others"
  | "recordings"
  | "grading"
  | "doubts"

const TOPICS: { id: TopicId; title: string; detail: string; icon: LucideIcon; tone: IconTone }[] = [
  { id: "account", title: "Login & Account", detail: "Authentication, security, password and profile access", icon: ShieldCheck, tone: "success" },
  { id: "live", title: "Live Class", detail: "Starting, recording and running live classrooms", icon: Radio, tone: "danger" },
  { id: "assignments", title: "Assignments & Exams", detail: "Grading, evaluations, rubrics and deadline appeals", icon: ClipboardCheck, tone: "warning" },
  { id: "courses", title: "Course Content", detail: "Course builder, syllabus, lessons and materials", icon: BookOpen, tone: "primary" },
  { id: "technical", title: "Technical Problem", detail: "Platform errors, streaming bugs and tool outages", icon: PlayCircle, tone: "danger" },
  { id: "payments", title: "Payments & Certificates", detail: "Payouts, invoicing and certificate issuing", icon: Ticket, tone: "secondary" },
  { id: "notifications", title: "Notifications", detail: "Email broadcasts, in-app alerts and SMS updates", icon: Mail, tone: "info" },
  { id: "others", title: "Others", detail: "General teacher support and feedback", icon: MessageCircleQuestion, tone: "neutral" },
]

const FAQ: { id: string; topic: TopicId; q: string; a: string }[] = [
  { id: "f1", topic: "live", q: "How do I start a class early?", a: "Open Live classes and choose Start on today's class. Learners get a notification straight away, and recording starts with the class." },
  { id: "f2", topic: "live", q: "Can I pause the recording during a class?", a: "Yes. Use the record button in the classroom's control bar. The paused part is left out of the recording and the transcript." },
  { id: "f3", topic: "live", q: "How do raised hands work?", a: "Raised hands queue up in the People panel in the order they were raised. Call on someone to let them speak, or lower their hand." },
  { id: "f4", topic: "recordings", q: "When is a recording ready?", a: "Usually about 10 minutes after the class ends. You get a notification when the transcript, chapters and summary are done." },
  { id: "f5", topic: "recordings", q: "Who can see a recording?", a: "Only you, until you publish it. Published recordings appear in the course for enrolled learners." },
  { id: "f6", topic: "recordings", q: "Can I fix a mistake in the class summary?", a: "Yes. Open the recording, choose Edit on the class summary and save. Learners see the new text right away." },
  { id: "f7", topic: "grading", q: "How do I grade quickly?", a: "Open an assignment's grading sheet and use Save and next. The score chips fill common marks, and Suggest feedback drafts a comment you can edit." },
  { id: "f8", topic: "grading", q: "Can I remind learners who haven't submitted?", a: "In the grading sheet, filter to Missing and choose Remind all. Each learner and their family gets a reminder." },
  { id: "f9", topic: "courses", q: "How do I reorder modules?", a: "Use the up and down arrows on a module in the course workspace. Learners see the new order immediately." },
  { id: "f10", topic: "courses", q: "What does “delivered” mean on a lesson?", a: "Tick a lesson once you've taught it. A course's progress is the share of its lessons you've delivered." },
  { id: "f11", topic: "doubts", q: "Which questions should I answer first?", a: "High-priority questions stay at the top of the inbox. Send and resolve closes a question once your answer covers it." },
  { id: "f12", topic: "account", q: "How do I change which notifications I get?", a: "Go to Settings, then Notifications, and choose what you want by email, in the app, or both." },
]

/** One of the teacher's tickets: the desk's replies, and a box to answer them. */
function TicketCard({ ticket, replies, onChanged }: { ticket: TicketRow; replies: ReplyRow[]; onChanged: () => void }) {
  const [open, setOpen] = useState(false)
  const [reply, setReply] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const run = async (work: () => Promise<unknown>) => {
    setBusy(true)
    setError(null)
    try {
      await work()
      setReply("")
      onChanged()
    } catch (err) {
      setError(err instanceof Error ? err.message : "That didn't work. Please try again.")
    } finally {
      setBusy(false)
    }
  }
  const url = `/teacher/support/tickets/${encodeURIComponent(ticket.id)}`
  const done = ticket.status === "Resolved" || ticket.status === "Closed"

  return (
    <li className="rounded-md border border-border">
      <button type="button" aria-expanded={open} onClick={() => setOpen((v) => !v)} className="w-full rounded-md p-3 text-left transition-colors hover:bg-surface-2">
        <span className="flex items-start justify-between gap-3">
          <span className="min-w-0 text-sm font-medium text-foreground">{ticket.subject}</span>
          <Badge tone={TICKET_TONE[ticket.status] || "info"}>{ticket.status}</Badge>
        </span>
        <span className="mt-1 block text-caption text-muted-foreground">
          {ticket.id} · {ticket.category} · {formatDate(ticket.created_at)}
        </span>
      </button>
      {open && (
        <div className="border-t border-border p-3">
          <ul className="flex flex-col gap-3">
            {replies.map((r) => (
              <li key={r.id} className="text-sm">
                <p className="text-caption text-muted-foreground">
                  <span className="font-medium text-foreground">{r.author_role === "Student" ? "You" : r.author_name}</span> · {formatDateTime(r.created_at)}
                </p>
                <p className="mt-0.5 whitespace-pre-wrap break-words text-foreground">{r.content}</p>
              </li>
            ))}
          </ul>
          <form
            className="mt-3 grid gap-2"
            onSubmit={(e) => {
              e.preventDefault()
              if (reply.trim()) void run(() => api.post(`${url}/replies`, { content: reply.trim() }, "Your reply couldn't be sent."))
            }}
          >
            <Textarea value={reply} onChange={(e) => setReply(e.target.value)} aria-label={`Reply on ${ticket.id}`} placeholder={done ? "Replying reopens this request" : "Write a reply"} maxLength={5000} />
            {error && (
              <p role="alert" className="text-caption text-danger">
                {error}
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              <Button type="submit" size="sm" disabled={busy || !reply.trim()}>
                Send reply
              </Button>
              {!done && (
                <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => void run(() => api.patch(url, { status: "Resolved" }, "The request couldn't be updated."))}>
                  Mark resolved
                </Button>
              )}
            </div>
          </form>
        </div>
      )}
    </li>
  )
}

const TICKET_TONE: Record<string, BadgeTone> = {
  Open: "warning",
  "In Progress": "info",
  Resolved: "success",
  Closed: "neutral",
}

/** Help for teaching on Quantum: searchable guides and the teacher's own requests to the support desk. */
export default function SupportPage() {
  const { teacherName, notify } = useTeacherData()
  const [query, setQuery] = useState("")
  const [topic, setTopic] = useState<TopicId | null>(null)
  const desk = useResource(
    "teacher-support",
    () => api.get<{ tickets: TicketRow[]; replies: ReplyRow[]; contact_email: string }>("/teacher/support/tickets", { bypassCache: true, fallback: "Your requests couldn't be loaded." }),
    15_000,
  )
  const tickets = desk.data?.tickets ?? []
  const [formTopic, setFormTopic] = useState<TopicId>("live")
  const [subject, setSubject] = useState("")
  const [message, setMessage] = useState("")
  const [errors, setErrors] = useState<{ subject?: string; message?: string; form?: string }>({})
  const [isSubmitting, setIsSubmitting] = useState(false)

  const faqs = useMemo(() => {
    const q = query.trim().toLowerCase()
    return FAQ.filter((f) => (!topic || f.topic === topic) && (!q || `${f.q} ${f.a}`.toLowerCase().includes(q)))
  }, [query, topic])

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    const next = {
      subject: subject.trim().length < 8 ? "Summarise the issue in at least 8 characters." : undefined,
      message: message.trim().length < 20 ? "Describe what happened in at least 20 characters." : undefined,
    }
    setErrors(next)
    if (next.subject || next.message) return

    setIsSubmitting(true)
    const categoryTitle = TOPICS.find((t) => t.id === formTopic)?.title || "General"

    try {
      const { ticket } = await api.post<{ ticket: TicketRow }>(
        "/teacher/support/tickets",
        {
          category: categoryTitle,
          subject: subject.trim(),
          description: message.trim(),
          priority: formTopic === "live" || formTopic === "technical" ? "Urgent" : "Medium",
        },
        "Your request couldn't be sent.",
      )
      setSubject("")
      setMessage("")
      notify(`Request ${ticket.id} sent to the support desk`)
      void desk.reload()
    } catch (err) {
      setErrors({ form: err instanceof Error ? err.message : "Your request couldn't be sent." })
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <div className="flex w-full min-w-0 flex-col">
      <PageHeader title="Help & support" description="Guides for teaching on Quantum, and a direct line to the support desk." />

        <Stagger className="flex flex-col gap-5" stagger={0.05}>
          <StaggerItem>
            <Card className="relative isolate overflow-hidden border-primary-border">
              <div aria-hidden="true" className="pointer-events-none absolute -right-16 -top-20 -z-10 h-64 w-64 rounded-full bg-primary/15 blur-3xl" />
              <div aria-hidden="true" className="pointer-events-none absolute -bottom-24 left-10 -z-10 h-56 w-56 rounded-full bg-secondary/10 blur-3xl" />
              <div className="flex flex-col gap-4 p-6 sm:p-8">
                <div className="flex items-center gap-3">
                  <IconTile icon={LifeBuoy} size="lg" />
                  <div>
                    <h2 className="text-h3 font-semibold text-foreground">How can we help, {firstName(teacherName)}?</h2>
                    <p className="text-sm text-muted-foreground">Search the teaching guides, or send the support desk a request.</p>
                  </div>
                </div>
                <Input
                  leading={<Search aria-hidden="true" />}
                  trailing={
                    query ? (
                      <button type="button" onClick={() => setQuery("")} aria-label="Clear search" className="rounded p-1 text-muted-foreground transition-colors hover:text-foreground">
                        <X className="h-4 w-4" aria-hidden="true" />
                      </button>
                    ) : undefined
                  }
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="e.g. pause recording, remind learners, publish"
                  aria-label="Search help"
                  className="h-11 text-[15px]"
                  wrapperClassName="max-w-2xl"
                />
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-caption text-muted-foreground">Popular:</span>
                  {["publish", "raised hands", "remind", "reorder"].map((p) => (
                    <button
                      key={p}
                      type="button"
                      onClick={() => setQuery(p)}
                      className="rounded-full border border-border bg-surface px-2.5 py-0.5 text-[11px] font-medium text-muted-foreground transition-colors hover:border-border-strong/60 hover:text-foreground"
                    >
                      {p}
                    </button>
                  ))}
                </div>
              </div>
            </Card>
          </StaggerItem>

          <StaggerItem>
            <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3" aria-label="Help topics">
              {TOPICS.map((t) => {
                const active = topic === t.id
                const n = FAQ.filter((f) => f.topic === t.id).length
                return (
                  <li key={t.id}>
                    <motion.button
                      type="button"
                      aria-pressed={active}
                      onClick={() => setTopic(active ? null : t.id)}
                      whileHover={{ y: -2 }}
                      whileTap={{ scale: 0.985 }}
                      transition={spring.snappy}
                      className={cn(
                        "flex w-full items-start gap-3 rounded-lg border bg-surface p-4 text-left shadow-[var(--elev-xs)] transition-[border-color,box-shadow] duration-200 hover:shadow-[var(--elev-md)]",
                        active ? "border-primary ring-1 ring-primary" : "border-border hover:border-border-strong/60",
                      )}
                    >
                      <IconTile icon={t.icon} tone={t.tone} />
                      <span className="min-w-0 flex-1">
                        <span className="block text-sm font-semibold text-foreground">{t.title}</span>
                        <span className="block text-caption text-muted-foreground">{t.detail}</span>
                      </span>
                      <span className="shrink-0 text-caption tabular-nums text-muted-foreground">
                        {n} {n === 1 ? "guide" : "guides"}
                      </span>
                    </motion.button>
                  </li>
                )
              })}
            </ul>
          </StaggerItem>

          <StaggerItem>
            <div className="grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,1.4fr)_minmax(320px,0.8fr)]">
              <section aria-label="Guides" className="min-w-0">
                <div className="mb-3 flex flex-wrap items-center gap-2">
                  <h2 className="text-base font-semibold text-foreground">{topic ? TOPICS.find((t) => t.id === topic)?.title : "Common questions"}</h2>
                  <span className="text-caption text-muted-foreground">{faqs.length} answers</span>
                  {(topic || query) && (
                    <Button
                      size="sm"
                      variant="ghost"
                      className="ml-auto"
                      onClick={() => {
                        setTopic(null)
                        setQuery("")
                      }}
                    >
                      Show all
                    </Button>
                  )}
                </div>
                {faqs.length === 0 ? (
                  <EmptyState
                    icon={<Search aria-hidden="true" />}
                    title="No guide for that yet"
                    description="Send us the question and we'll answer it, and add a guide if others need it too."
                    action={
                      <Button
                        variant="outline"
                        onClick={() => {
                          setSubject(query)
                          document.getElementById("support-subject")?.focus()
                        }}
                      >
                        Ask the support team
                      </Button>
                    }
                  />
                ) : (
                  <Accordion key={`${topic}-${query}`} items={faqs.map((f) => ({ id: f.id, title: f.q, content: <p className="leading-6">{f.a}</p> }))} defaultOpen={faqs.length ? [faqs[0].id] : []} />
                )}
              </section>

              <div className="flex flex-col gap-5">
                <Card>
                  <CardHeader className="pb-3">
                    <div className="flex items-center gap-2.5">
                      <IconTile icon={Send} />
                      <CardTitle>Ask the support team</CardTitle>
                    </div>
                    <p className="text-caption text-muted-foreground">The support desk answers here, in Your requests.</p>
                  </CardHeader>
                  <CardContent>
                    <form onSubmit={submit} noValidate className="grid gap-4">
                      <Field label="Category">
                        <Select value={formTopic} onValueChange={(v) => setFormTopic(v as TopicId)}>
                          <SelectTrigger>
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {TOPICS.map((t) => (
                              <SelectItem key={t.id} value={t.id}>
                                {t.title}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </Field>
                      <Field label="Subject" required error={errors.subject} id="support-subject">
                        <Input value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="One line about the problem" />
                      </Field>
                      <Field label="What happened?" required error={errors.message}>
                        <Textarea value={message} onChange={(e) => setMessage(e.target.value)} placeholder="What you did, what you expected, and what you saw instead" />
                      </Field>
                      {errors.form && (
                        <p role="alert" className="text-sm text-danger">
                          {errors.form}
                        </p>
                      )}
                      <Button type="submit" leftIcon={<Send aria-hidden="true" />} disabled={isSubmitting}>
                        {isSubmitting ? "Sending..." : "Send request"}
                      </Button>
                    </form>
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader className="pb-3">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2.5">
                        <IconTile icon={Ticket} tone="info" />
                        <CardTitle>Your requests</CardTitle>
                      </div>
                      {desk.data && <Badge tone="neutral" size="sm">{tickets.length} total</Badge>}
                    </div>
                  </CardHeader>
                  <CardContent>
                    {desk.error && !desk.data ? (
                      <div role="alert" className="flex flex-col items-start gap-2">
                        <p className="text-sm text-danger">{desk.error.message}</p>
                        <Button size="sm" variant="outline" onClick={() => void desk.reload()}>
                          Try again
                        </Button>
                      </div>
                    ) : !desk.data ? (
                      <Skeleton className="h-16 w-full" />
                    ) : tickets.length === 0 ? (
                      <p className="py-4 text-center text-sm text-muted-foreground">You haven't sent any requests yet.</p>
                    ) : (
                      <ul className="flex flex-col gap-2">
                        {tickets.map((t) => (
                          <TicketCard key={t.id} ticket={t} replies={desk.data!.replies.filter((r) => r.ticket_id === t.id)} onChanged={() => void desk.reload()} />
                        ))}
                      </ul>
                    )}
                  </CardContent>
                </Card>

                {desk.data?.contact_email && (
                  <Card className="flex items-center gap-2 p-4 text-sm text-foreground">
                    <Mail className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                    <span className="min-w-0 flex-1 truncate">{desk.data.contact_email}</span>
                    <CopyButton text={desk.data.contact_email} size="icon-sm" aria-label="Copy support email" onCopied={() => notify("Support email copied")} />
                  </Card>
                )}
              </div>
            </div>
          </StaggerItem>
        </Stagger>
    </div>
  )
}
