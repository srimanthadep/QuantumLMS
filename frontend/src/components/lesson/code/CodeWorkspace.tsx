import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react"
import { createPortal } from "react-dom"
import { CheckCircle2, Circle, CloudUpload, History, Lightbulb, Loader2, Maximize, Minimize, Play, RotateCcw, TerminalSquare, X, XCircle } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Kbd } from "@/components/ui/kbd"
import { api } from "@/lib/api"
import { cn, timeAgo } from "@/lib/utils"
import Markdown from "../Markdown"
import CodeEditor from "./CodeEditor"
import { missingPackage, runPython, type CheckResult, type RunResult } from "./pythonRunner"

export interface CodeSubmission {
  id: string
  code: string
  results: { checks: CheckResult[]; output?: string }
  passed: number
  total: number
  created_at: string
}

interface CodeWorkspaceProps {
  lessonId: string
  title: string
  statement: string
  starter: string
  submissions: CodeSubmission[]
  /** Shown in the page instead of over it; Full screen then uses the browser's full screen. */
  inline?: boolean
  onClose?: () => void
  /** False for staff previewing: Run works, Submit is hidden. */
  canSubmit?: boolean
  /** Called with each new submission; `accepted` when every check passed. */
  onSubmitted: (submission: CodeSubmission, accepted: boolean) => void
}

const draftKey = (lessonId: string) => `qlms.code-draft.${lessonId}`
const readDraft = (lessonId: string) => {
  try {
    return localStorage.getItem(draftKey(lessonId))
  } catch {
    return null
  }
}

const STATUS_ICON: Record<CheckResult["status"], { icon: typeof CheckCircle2; tone: string; label: string }> = {
  ok: { icon: CheckCircle2, tone: "text-success", label: "Passed" },
  todo: { icon: Circle, tone: "text-subtle-foreground", label: "Not done yet" },
  fail: { icon: XCircle, tone: "text-danger", label: "Wrong answer" },
  error: { icon: XCircle, tone: "text-danger", label: "Error" },
}

/** Drag handle between two panes; reports the new split as a percentage of the parent. */
function Divider({ axis, onMove }: { axis: "x" | "y"; onMove: (pct: number) => void }) {
  const start = (e: ReactPointerEvent<HTMLDivElement>) => {
    const parent = e.currentTarget.parentElement
    if (!parent) return
    e.currentTarget.setPointerCapture(e.pointerId)
    const rect = parent.getBoundingClientRect()
    const move = (ev: PointerEvent) => {
      const pct = axis === "x" ? ((ev.clientX - rect.left) / rect.width) * 100 : ((ev.clientY - rect.top) / rect.height) * 100
      onMove(Math.min(80, Math.max(20, pct)))
    }
    const stop = () => {
      window.removeEventListener("pointermove", move)
      window.removeEventListener("pointerup", stop)
    }
    window.addEventListener("pointermove", move)
    window.addEventListener("pointerup", stop)
  }
  return (
    <div
      role="separator"
      aria-orientation={axis === "x" ? "vertical" : "horizontal"}
      onPointerDown={start}
      className={cn("group hidden shrink-0 items-center justify-center lg:flex", axis === "x" ? "w-2 cursor-col-resize" : "h-2 cursor-row-resize")}
    >
      <span className={cn("rounded-full bg-border transition-colors group-hover:bg-primary", axis === "x" ? "h-10 w-0.5" : "h-0.5 w-10")} />
    </div>
  )
}

/** LeetCode-style workspace: the problem on the left, the editor on the right, and test results under the editor. */
export default function CodeWorkspace({ lessonId, title, statement, starter, submissions: initial, inline = false, onClose, onSubmitted, canSubmit = true }: CodeWorkspaceProps) {
  const [code, setCode] = useState(() => readDraft(lessonId) ?? initial[0]?.code ?? starter)
  const [submissions, setSubmissions] = useState(initial)
  const [leftTab, setLeftTab] = useState<"description" | "submissions">("description")
  const [bottomTab, setBottomTab] = useState<"results" | "output" | "hint">("results")
  const [aiHint, setAiHint] = useState<{ loading: boolean; text?: string; error?: string } | null>(null)
  const [busy, setBusy] = useState<"run" | "submit" | null>(null)
  const [status, setStatus] = useState("")
  const [result, setResult] = useState<(RunResult & { kind: "run" | "submit" }) | null>(null)
  const [failure, setFailure] = useState<string | null>(null)
  const [split, setSplit] = useState(42)
  const [editorPct, setEditorPct] = useState(60)
  const codeRef = useRef(code)
  codeRef.current = code
  const root = useRef<HTMLDivElement>(null)
  const [fullscreen, setFullscreen] = useState(false)
  useEffect(() => {
    const sync = () => setFullscreen(document.fullscreenElement === root.current)
    document.addEventListener("fullscreenchange", sync)
    return () => document.removeEventListener("fullscreenchange", sync)
  }, [])

  // Drafts survive closing the workspace or reloading the page.
  useEffect(() => {
    const t = window.setTimeout(() => {
      try {
        localStorage.setItem(draftKey(lessonId), code)
      } catch {
        // storage unavailable: the draft lives for this visit only
      }
    }, 400)
    return () => window.clearTimeout(t)
  }, [code, lessonId])

  useEffect(() => {
    if (inline) return
    const prev = document.body.style.overflow
    document.body.style.overflow = "hidden"
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !busy && onClose?.()
    window.addEventListener("keydown", onKey)
    return () => {
      document.body.style.overflow = prev
      window.removeEventListener("keydown", onKey)
    }
  }, [busy, inline, onClose])

  const execute = useCallback(
    async (kind: "run" | "submit") => {
      if (busy) return
      setBusy(kind)
      setFailure(null)
      setResult(null)
      setBottomTab("results")
      setStatus("Starting…")
      try {
        const source = codeRef.current
        const r = await runPython(source, { project: kind === "run", onStatus: setStatus })
        setResult({ ...r, kind })
        if (!r.checks.length && (r.output || r.figures.length)) setBottomTab("output")
        if (kind === "submit") {
          setStatus("Saving your submission…")
          const { submission } = await api.post<{ submission: CodeSubmission }>(`/lessons/${encodeURIComponent(lessonId)}/submissions`, {
            code: source,
            results: { checks: r.checks, output: (r.error ?? r.output).slice(-50_000) },
          })
          setSubmissions((list) => [submission, ...list])
          onSubmitted(submission, submission.total > 0 && submission.passed === submission.total)
        }
      } catch (e) {
        setFailure(e instanceof Error ? e.message : "Something went wrong running your code.")
      } finally {
        setBusy(null)
        setStatus("")
      }
    },
    [busy, lessonId, onSubmitted],
  )

  const checks = result?.checks ?? []
  const passed = checks.filter((c) => c.status === "ok").length
  const allPassed = checks.length > 0 && passed === checks.length && !result?.error
  const hint = result ? missingPackage(result) : null
  const best = submissions.length ? Math.max(...submissions.map((s) => s.passed)) : 0
  const bestTotal = submissions[0]?.total ?? 0
  const solved = submissions.some((s) => s.total > 0 && s.passed === s.total)
  // The results pane stays folded to its tab bar until there is something to show, so the editor gets the room.
  const showResults = Boolean(busy || failure || result || aiHint)

  // An AI hint about the code as it is now; the server keeps the reference solution to itself.
  const askHint = async () => {
    if (aiHint?.loading) return
    setBottomTab("hint")
    setAiHint({ loading: true })
    const summary = result
      ? result.error
        ? `Runtime error:\n${result.error.slice(-2000)}`
        : result.checks.map((c) => `${c.name}: ${c.status}${c.message ? ` (${c.message})` : ""}`).join("\n") || result.output.slice(-2000)
      : ""
    try {
      const { hint: text } = await api.post<{ hint: string }>(`/ai/lessons/${encodeURIComponent(lessonId)}/hint`, { code: codeRef.current, results: summary })
      setAiHint({ loading: false, text })
    } catch (e) {
      setAiHint({ loading: false, error: e instanceof Error ? e.message : "Couldn't get a hint. Try again." })
    }
  }

  const workspace = (
    <div
      ref={root}
      role={inline ? "region" : "dialog"}
      aria-modal={inline ? undefined : true}
      aria-label={`${title} coding workspace`}
      className={cn(
        "flex flex-col bg-background",
        inline ? "overflow-hidden rounded-xl border border-border lg:h-[calc(100dvh-var(--shell-topbar-h)-2rem)] lg:min-h-[400px]" : "fixed inset-0 z-50",
        fullscreen && "rounded-none border-0",
      )}
    >
      {/* Top bar */}
      <header className={cn("flex shrink-0 items-center gap-3 border-b border-border bg-surface px-3 sm:px-4", inline && !fullscreen ? "h-11" : "h-14")}>
        {!inline && (
          <Button size="icon-sm" variant="ghost" aria-label="Close the workspace" onClick={onClose} disabled={Boolean(busy)}>
            <X aria-hidden="true" />
          </Button>
        )}
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold text-foreground">{title}</p>
          {!inline && <p className="hidden text-[11px] text-muted-foreground sm:block">Python 3 · runs in your browser</p>}
        </div>
        {submissions.length > 0 && (
          <Badge tone={solved ? "success" : "neutral"} className="hidden sm:inline-flex">
            {solved ? "Solved" : bestTotal ? `Best ${best} / ${bestTotal} checks` : "Submitted"}
          </Badge>
        )}
        <div className="flex items-center gap-2">
          {inline && (
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label={fullscreen ? "Exit full screen" : "Full screen"}
              onClick={() => (document.fullscreenElement ? void document.exitFullscreen().catch(() => {}) : void root.current?.requestFullscreen?.().catch(() => {}))}
            >
              {fullscreen ? <Minimize aria-hidden="true" /> : <Maximize aria-hidden="true" />}
            </Button>
          )}
          <Button variant="ghost" size="sm" leftIcon={aiHint?.loading ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Lightbulb aria-hidden="true" />} disabled={aiHint?.loading} onClick={() => void askHint()}>
            Hint
          </Button>
          <Button variant="outline" size="sm" leftIcon={busy === "run" ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Play aria-hidden="true" />} disabled={Boolean(busy)} onClick={() => void execute("run")}>
            Run
          </Button>
          {canSubmit ? (
            <Button size="sm" leftIcon={busy === "submit" ? <Loader2 className="animate-spin" aria-hidden="true" /> : <CloudUpload aria-hidden="true" />} disabled={Boolean(busy)} onClick={() => void execute("submit")}>
              Submit
            </Button>
          ) : (
            <Badge tone="neutral">Preview · learners submit here</Badge>
          )}
        </div>
      </header>

      <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto p-2 lg:flex-row lg:gap-0 lg:overflow-hidden">
        {/* Problem */}
        <section className="flex max-h-[70vh] min-h-[50vh] min-w-0 flex-col overflow-hidden rounded-lg border border-border bg-surface lg:max-h-none lg:min-h-0" style={{ flexBasis: `${split}%` }}>
          <div className="flex shrink-0 items-center gap-1 border-b border-border bg-surface-2/60 px-2 py-1.5" role="tablist" aria-label="Problem sections">
            {(
              [
                ["description", "Description", null],
                ["submissions", "Submissions", submissions.length],
              ] as const
            ).map(([id, label, count]) => (
              <button
                key={id}
                role="tab"
                aria-selected={leftTab === id}
                onClick={() => setLeftTab(id)}
                className={cn("flex items-center gap-1.5 rounded-md px-2.5 py-1 text-caption font-medium transition-colors", leftTab === id ? "bg-surface text-foreground shadow-[var(--elev-xs)]" : "text-muted-foreground hover:text-foreground")}
              >
                {id === "submissions" && <History className="h-3.5 w-3.5" aria-hidden="true" />}
                {label}
                {count ? <span className="tabular-nums text-subtle-foreground">{count}</span> : null}
              </button>
            ))}
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto p-5">
            {leftTab === "description" ? (
              statement.trim() ? <Markdown source={statement} /> : <p className="text-sm text-muted-foreground">Complete the TODOs in the starter code, then Run to check your work and Submit when every check passes.</p>
            ) : submissions.length === 0 ? (
              <p className="text-sm text-muted-foreground">No submissions yet. Press Submit (Ctrl + Enter) when your checks pass.</p>
            ) : (
              <ul className="divide-y divide-border">
                {submissions.map((s) => {
                  const accepted = s.total > 0 && s.passed === s.total
                  return (
                    <li key={s.id} className="flex items-center gap-3 py-2.5">
                      <div className="min-w-0 flex-1">
                        <p className={cn("text-sm font-semibold", accepted ? "text-success" : "text-danger")}>{accepted ? "Accepted" : s.total ? `${s.passed} / ${s.total} checks passed` : "Submitted"}</p>
                        <p className="text-caption text-muted-foreground">{timeAgo(s.created_at)}</p>
                      </div>
                      <Button size="sm" variant="ghost" onClick={() => setCode(s.code)}>
                        Load code
                      </Button>
                    </li>
                  )
                })}
              </ul>
            )}
          </div>
        </section>

        <Divider axis="x" onMove={setSplit} />

        {/* Editor + results */}
        <div className="flex min-h-[80vh] min-w-0 flex-1 flex-col lg:min-h-0">
          <section className={cn("flex min-h-[45vh] flex-col overflow-hidden rounded-lg border border-border bg-surface lg:min-h-0", !showResults && "flex-1")} style={showResults ? { flexBasis: `${editorPct}%` } : undefined}>
            <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border bg-surface-2/60 px-3 py-1.5">
              <span className="flex items-center gap-1.5 text-caption font-medium text-muted-foreground">
                <span className="h-2 w-2 rounded-full bg-success" aria-hidden="true" /> Python 3
              </span>
              <div className="flex items-center gap-2">
                <span className="hidden items-center gap-1 text-[11px] text-subtle-foreground xl:flex">
                  <Kbd>Ctrl</Kbd>+<Kbd>'</Kbd> run · <Kbd>Ctrl</Kbd>+<Kbd>Enter</Kbd> submit
                </span>
                <Button size="sm" variant="ghost" leftIcon={<RotateCcw aria-hidden="true" />} disabled={Boolean(busy) || code === starter} onClick={() => setCode(starter)}>
                  Reset
                </Button>
              </div>
            </div>
            <div className="min-h-0 flex-1">
              <CodeEditor value={code} onChange={setCode} onRun={() => void execute("run")} onSubmit={canSubmit ? () => void execute("submit") : undefined} ariaLabel={`${title} code`} />
            </div>
          </section>

          {showResults && <Divider axis="y" onMove={setEditorPct} />}

          <section
            className={cn("mt-2 flex flex-col overflow-hidden rounded-lg border border-border bg-surface", showResults ? "min-h-[30vh] flex-1 lg:mt-0 lg:min-h-0" : "shrink-0")}
            aria-live="polite"
          >
            <div className="flex shrink-0 items-center gap-1 border-b border-border bg-surface-2/60 px-2 py-1.5" role="tablist" aria-label="Results">
              {(
                [
                  ["results", "Test results"],
                  ["output", "Output"],
                  ...(aiHint ? ([["hint", "AI hint"]] as const) : []),
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  role="tab"
                  aria-selected={bottomTab === id}
                  onClick={() => setBottomTab(id)}
                  className={cn("flex items-center gap-1.5 rounded-md px-2.5 py-1 text-caption font-medium transition-colors", bottomTab === id ? "bg-surface text-foreground shadow-[var(--elev-xs)]" : "text-muted-foreground hover:text-foreground")}
                >
                  {id === "output" ? <TerminalSquare className="h-3.5 w-3.5" aria-hidden="true" /> : id === "hint" ? <Lightbulb className="h-3.5 w-3.5" aria-hidden="true" /> : <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />}
                  {label}
                </button>
              ))}
              {!showResults && <span className="ml-auto truncate pr-1 text-caption text-subtle-foreground">Run your code to see each check here</span>}
            </div>
            {showResults && (
            <div className="min-h-0 flex-1 overflow-y-auto p-4">
              {bottomTab === "hint" && aiHint ? (
                aiHint.loading ? (
                  <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> Thinking about your code…
                  </p>
                ) : aiHint.error ? (
                  <p role="alert" className="rounded-md border border-danger/30 bg-danger-soft px-3 py-2 text-sm text-danger">{aiHint.error}</p>
                ) : (
                  <div className="rounded-lg border border-warning/30 bg-warning-soft/40 p-3">
                    <p className="mb-1 flex items-center gap-1.5 text-caption font-semibold text-foreground">
                      <Lightbulb className="h-3.5 w-3.5 text-warning" aria-hidden="true" /> Hint from Clover
                    </p>
                    <Markdown source={aiHint.text ?? ""} className="[&>*:first-child]:mt-0 [&>*:last-child]:mb-0" />
                  </div>
                )
              ) : busy ? (
                <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> {status || "Running…"}
                </p>
              ) : failure ? (
                <p role="alert" className="rounded-md border border-danger/30 bg-danger-soft px-3 py-2 text-sm text-danger">
                  {failure}
                </p>
              ) : !result ? (
                <p className="text-sm text-muted-foreground">Run your code to see each check here. Submit saves your code and your score.</p>
              ) : bottomTab === "results" ? (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                    <p className={cn("text-lg font-semibold", allPassed ? "text-success" : "text-danger")}>
                      {result.error ? "Runtime error" : allPassed ? (result.kind === "submit" ? "Accepted" : "All checks passed") : checks.length ? `${passed} / ${checks.length} checks passed` : "Finished"}
                    </p>
                    <span className="text-caption tabular-nums text-muted-foreground">Runtime {result.ms} ms</span>
                    {result.kind === "submit" && <Badge tone={allPassed ? "success" : "neutral"} size="sm">Submitted</Badge>}
                  </div>
                  {hint && <p className="rounded-md border border-warning/30 bg-warning-soft px-3 py-2 text-sm text-foreground">{hint}</p>}
                  {result.error && <pre className="overflow-x-auto rounded-md border border-danger/30 bg-danger-soft p-3 font-mono text-xs leading-relaxed text-danger">{result.error}</pre>}
                  {checks.length > 0 && (
                    <ul className="divide-y divide-border rounded-md border border-border">
                      {checks.map((c) => {
                        const s = STATUS_ICON[c.status]
                        return (
                          <li key={c.name} className="flex items-start gap-3 px-3 py-2.5">
                            <s.icon className={cn("mt-0.5 h-4 w-4 shrink-0", s.tone)} aria-label={s.label} />
                            <div className="min-w-0">
                              <p className="font-mono text-sm text-foreground">{c.name}</p>
                              {c.status !== "ok" && c.message && <p className={cn("mt-0.5 text-caption", c.status === "todo" ? "text-muted-foreground" : "text-danger")}>{c.message}</p>}
                            </div>
                          </li>
                        )
                      })}
                    </ul>
                  )}
                  {!checks.length && !result.error && <p className="text-sm text-muted-foreground">This exercise has no automatic checks. See the Output tab.</p>}
                </div>
              ) : (
                <div className="space-y-3">
                  <pre className="whitespace-pre-wrap break-words rounded-md bg-ink-950 p-3 font-mono text-xs leading-relaxed text-white/90">{result.output || "(no output)"}</pre>
                  {result.figures.map((f, i) => (
                    <img key={i} src={`data:image/png;base64,${f}`} alt={`Figure ${i + 1}`} className="max-w-full rounded-md border border-border bg-white" />
                  ))}
                </div>
              )}
            </div>
            )}
          </section>
        </div>
      </div>
    </div>
  )
  return inline ? workspace : createPortal(workspace, document.body)
}
