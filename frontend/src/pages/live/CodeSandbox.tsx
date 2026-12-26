import { lazy, Suspense, useState } from "react"
import type { Participant } from "livekit-client"
import { ArrowLeft, Loader2, Play, Send } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { CustomSelect } from "@/components/ui/select"
import { useToast } from "@/components/ui/toast"
import { missingPackage, runPython, type RunResult } from "@/components/lesson/code/pythonRunner"
import { api } from "@/lib/api"
import type { ClassMessage } from "./classState"
import type { Classroom } from "./useClassroom"

const CodeEditor = lazy(() => import("@/components/lesson/code/CodeEditor"))

export interface CodeDraft {
  title: string
  source: string
  /** Set when this is someone's shared code: its message, who wrote it, and what they saw when they ran it. */
  id?: string
  from?: string
  output?: string
}

/** Write Python, run it here in the browser, then share it with the class or privately with a host. Opening shared code gives you your own copy. */
export default function CodeSandbox({ sessionId, classroom, draft, onChange, onBack, recipients }: {
  sessionId: string
  classroom: Classroom
  draft: CodeDraft
  onChange: (draft: CodeDraft) => void
  /** Back to your own code, when looking at someone else's. */
  onBack?: () => void
  recipients: Participant[]
}) {
  const toast = useToast()
  const [status, setStatus] = useState("")
  const [result, setResult] = useState<(RunResult & { source: string }) | null>(null)
  const [failure, setFailure] = useState("")
  const [to, setTo] = useState("")
  const [sharing, setSharing] = useState(false)
  const recipient = recipients.find((p) => p.identity === to)
  const shown = result ? [result.output, result.error].filter(Boolean).join("\n") : (draft.output ?? "")

  const run = async () => {
    if (status) return
    setStatus("Starting…")
    setFailure("")
    const source = draft.source
    try {
      setResult({ ...(await runPython(source, { project: false, onStatus: setStatus })), source })
    } catch (e) {
      setResult(null)
      setFailure(e instanceof Error ? e.message : "The code couldn't be run.")
    } finally {
      setStatus("")
    }
  }
  const share = async () => {
    setSharing(true)
    try {
      const { message } = await api.post<{ message: ClassMessage }>(`/sessions/${sessionId}/live-room/messages`, {
        kind: "code", body: draft.title.trim() || "Code question", code: draft.source, to: recipient?.identity,
        // Only what this exact code printed; an edit since the last run would make it wrong.
        output: result?.source === draft.source ? shown.slice(0, 4000) : "",
      })
      classroom.apply({ type: "message", message })
      toast.success(recipient ? `Sent to ${recipient.name}` : "Shared with the class")
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't share your code. Try again.")
    } finally {
      setSharing(false)
    }
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-4 pb-4 pt-1 text-foreground">
      {onBack && (
        <div className="flex items-center justify-between gap-2 text-[12px] text-white/60">
          <span>Shared by {draft.from}. Your changes stay with you until you share them.</span>
          <Button size="sm" variant="ghost" leftIcon={<ArrowLeft aria-hidden="true" />} onClick={onBack}>My code</Button>
        </div>
      )}
      <Input value={draft.title} maxLength={120} onChange={(e) => onChange({ ...draft, title: e.target.value })} placeholder="What's your question?" aria-label="Title or question" />
      <div className="min-h-32 flex-[3] overflow-hidden rounded-lg border border-border">
        <Suspense fallback={<p className="p-3 text-sm text-muted-foreground">Loading the editor…</p>}>
          <CodeEditor value={draft.source} onChange={(source) => onChange({ ...draft, source })} onRun={() => void run()} onSubmit={() => void run()} ariaLabel="Python code" />
        </Suspense>
      </div>
      <div className="flex items-center gap-2">
        <Button size="sm" onClick={() => void run()} disabled={Boolean(status) || !draft.source.trim()} leftIcon={status ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Play aria-hidden="true" />}>
          Run
        </Button>
        <span role="status" className="min-w-0 truncate text-caption text-muted-foreground">{status || (result ? `Finished in ${(result.ms / 1000).toFixed(1)} s` : "Python, runs in your browser")}</span>
      </div>
      <div className="min-h-20 flex-[2] overflow-auto rounded-lg border border-border bg-surface-2 p-3" aria-live="polite">
        {failure ? <p className="text-sm text-danger">{failure}</p> : (
          <>
            <pre className={`whitespace-pre-wrap break-words font-mono text-[12.5px] leading-relaxed ${result?.error ? "text-danger" : "text-foreground"}`}>{shown || (result ? "Finished without printing anything." : "The output appears here.")}</pre>
            {result && missingPackage(result) && <p className="mt-2 text-caption text-muted-foreground">{missingPackage(result)}</p>}
            {result?.figures.map((png, i) => <img key={i} src={`data:image/png;base64,${png}`} alt={`Chart ${i + 1}`} className="mt-2 max-w-full rounded-md bg-white" />)}
          </>
        )}
      </div>
      <div className="flex items-center gap-2">
        {recipients.length > 0 && (
          <CustomSelect value={recipient ? to : ""} onValueChange={setTo} aria-label="Share with" className="min-w-0 flex-1"
            options={[{ value: "", label: "Everyone" }, ...recipients.map((p) => ({ value: p.identity, label: `${p.name || "Guest"} (private)` }))]} />
        )}
        <Button className="ml-auto" variant="outline" loading={sharing} disabled={!draft.source.trim()} onClick={() => void share()} leftIcon={<Send aria-hidden="true" />}>
          {onBack ? "Send back" : "Share"}
        </Button>
      </div>
    </div>
  )
}
