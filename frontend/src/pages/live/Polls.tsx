import { useState } from "react"
import { BarChart3, Plus, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { useToast } from "@/components/ui/toast"
import { api } from "@/lib/api"
import { cn } from "@/lib/utils"
import type { ClassPoll } from "./classState"
import type { Classroom } from "./useClassroom"

/** Hosts ask, everyone answers once and may change their mind until the poll closes. Votes are anonymous. */
export default function Polls({ sessionId, classroom, host }: { sessionId: string; classroom: Classroom; host: boolean }) {
  const toast = useToast()
  const [asking, setAsking] = useState(false)
  const [question, setQuestion] = useState("")
  const [options, setOptions] = useState(["", ""])
  const [busy, setBusy] = useState(false)
  const base = `/sessions/${sessionId}/live-room/polls`
  const act = async (work: () => Promise<unknown>) => {
    setBusy(true)
    try {
      await work()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "That didn't work. Try again.")
    } finally {
      setBusy(false)
    }
  }
  const vote = (poll: ClassPoll, choice: number) =>
    act(async () => {
      const counts = poll.counts.map((n, i) => n + (i === choice ? 1 : 0) - (i === poll.mine ? 1 : 0))
      await api.post(`${base}/${poll.id}/vote`, { choice })
      classroom.apply({ type: "poll", poll: { ...poll, counts, mine: choice } })
    })
  const filled = options.map((o) => o.trim()).filter(Boolean)
  const launch = (e: React.FormEvent) => {
    e.preventDefault()
    void act(async () => {
      await api.post(base, { question: question.trim(), options: filled })
      setAsking(false)
      setQuestion("")
      setOptions(["", ""])
    })
  }
  return (
    <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 pb-4 text-foreground">
      {host && !asking && (
        <Button className="w-full" leftIcon={<Plus aria-hidden="true" />} onClick={() => setAsking(true)}>New poll</Button>
      )}
      {asking && (
        <form onSubmit={launch} className="space-y-3 rounded-xl border border-border bg-surface p-3">
          <Input value={question} onChange={(e) => setQuestion(e.target.value)} placeholder="Question" aria-label="Question" maxLength={300} autoFocus />
          {options.map((o, i) => (
            <div key={i} className="flex items-center gap-1">
              <Input wrapperClassName="flex-1" value={o} onChange={(e) => setOptions((v) => v.map((x, j) => (j === i ? e.target.value : x)))} placeholder={`Answer ${i + 1}`} aria-label={`Answer ${i + 1}`} maxLength={120} />
              {options.length > 2 && (
                <button type="button" className="qlive-icon-btn" aria-label={`Remove answer ${i + 1}`} onClick={() => setOptions((v) => v.filter((_, j) => j !== i))}><X className="h-4 w-4" /></button>
              )}
            </div>
          ))}
          <div className="flex flex-wrap gap-2">
            {options.length < 8 && <Button type="button" size="sm" variant="ghost" leftIcon={<Plus aria-hidden="true" />} onClick={() => setOptions((v) => [...v, ""])}>Answer</Button>}
            <Button type="button" size="sm" variant="ghost" className="ml-auto" onClick={() => setAsking(false)}>Cancel</Button>
            <Button type="submit" size="sm" loading={busy} disabled={question.trim().length < 3 || filled.length < 2}>Start poll</Button>
          </div>
        </form>
      )}
      {classroom.polls.length === 0 && !asking && (
        <p className="flex flex-col items-center gap-2 py-8 text-center text-sm text-muted-foreground"><BarChart3 className="h-5 w-5" aria-hidden="true" />{host ? "Ask the class a question and see the answers as they come in." : "Polls from your teacher appear here."}</p>
      )}
      {[...classroom.polls].reverse().map((p) => {
        const total = p.counts.reduce((a, b) => a + b, 0)
        const showCounts = host || p.closed || p.mine !== null
        return (
          <section key={p.id} className="space-y-2 rounded-xl border border-border bg-surface p-3">
            <h3 className="text-sm font-semibold">{p.question}</h3>
            <p className="text-caption text-muted-foreground">{p.closed ? "Closed" : "Open"} · {total} {total === 1 ? "answer" : "answers"}</p>
            {p.options.map((o, i) => {
              const share = total ? Math.round((p.counts[i] / total) * 100) : 0
              return (
                <button key={i} type="button" disabled={busy || p.closed} aria-pressed={p.mine === i} onClick={() => void vote(p, i)}
                  className={cn("relative block w-full overflow-hidden rounded-lg border px-3 py-2 text-left text-sm transition-colors", p.mine === i ? "border-primary" : "border-border", !p.closed && "hover:bg-surface-2")}>
                  {showCounts && <span aria-hidden="true" className="absolute inset-0 origin-left bg-primary/20 transition-transform duration-300" style={{ transform: `scaleX(${share / 100})` }} />}
                  <span className="relative flex justify-between gap-3"><span className="min-w-0 break-words">{o}</span>{showCounts && <span className="shrink-0 tabular-nums text-muted-foreground">{p.counts[i]} · {share}%</span>}</span>
                </button>
              )
            })}
            {host && !p.closed && <Button size="sm" variant="ghost" disabled={busy} onClick={() => void act(() => api.post(`${base}/${p.id}/close`, {}))}>Close poll</Button>}
          </section>
        )
      })}
    </div>
  )
}
