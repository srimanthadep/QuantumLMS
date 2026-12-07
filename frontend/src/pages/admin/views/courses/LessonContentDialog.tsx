import { lazy, Suspense, useEffect, useRef, useState } from "react"
import { CheckCircle2, FileUp, Loader2, Play, Save, Upload, XCircle } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Skeleton, SkeletonCard } from "@/components/ui/skeleton"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Textarea } from "@/components/ui/textarea"
import Markdown from "@/components/lesson/Markdown"
import NotesViewer from "@/components/lesson/NotesViewer"
import { runPython, type RunResult } from "@/components/lesson/code/pythonRunner"
import { api } from "@/lib/api"
import { cn, timeAgo } from "@/lib/utils"
import type { LessonRowItem } from "./courseContent"

const SlidesViewer = lazy(() => import("@/components/lesson/SlidesViewer"))
const CodeEditor = lazy(() => import("@/components/lesson/code/CodeEditor"))

interface Props {
  courseId: string
  lesson: LessonRowItem | null
  onClose: () => void
  /** Runs a change, reloads the course and shows a toast. */
  mutate: (action: () => Promise<unknown>, message: string) => Promise<boolean>
}

type SubmissionRow = { id: string; student_name: string; email: string; passed: number; total: number; best: number; attempts: number; created_at: string }

const readText = (file: File) => file.text()

/** Upload slides or notes for a lesson, or write a coding exercise (problem, starter code, solution). */
export default function LessonContentDialog({ courseId, lesson, onClose, mutate }: Props) {
  return (
    <Dialog open={Boolean(lesson)} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92dvh] max-w-5xl overflow-y-auto">
        {lesson && (
          <>
            <DialogHeader>
              <DialogTitle>{lesson.title}</DialogTitle>
              <DialogDescription>
                {lesson.type === "slides" ? "Upload a PowerPoint or PDF. Learners page through it as a slideshow." : lesson.type === "notes" ? "Upload an HTML document. Learners read it with its interactive parts working." : "Write the problem and starter code. Learners solve it in a coding workspace that runs Python in their browser."}
              </DialogDescription>
            </DialogHeader>
            {lesson.type === "code" ? <CodeLessonEditor courseId={courseId} lesson={lesson} mutate={mutate} /> : <FileLessonEditor courseId={courseId} lesson={lesson} mutate={mutate} />}
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}

function FileLessonEditor({ courseId, lesson, mutate }: { courseId: string; lesson: LessonRowItem; mutate: Props["mutate"] }) {
  const slides = lesson.type === "slides"
  const input = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [version, setVersion] = useState(0)
  const [html, setHtml] = useState<string | null>(null)
  const hasFile = Boolean(lesson.content_key) || version > 0

  useEffect(() => {
    if (slides || !hasFile) return
    let active = true
    api.get<{ html: string | null }>(`/lessons/${encodeURIComponent(lesson.id)}/content`, { bypassCache: true }).then((r) => active && setHtml(r.html)).catch(() => {})
    return () => {
      active = false
    }
  }, [slides, hasFile, lesson.id, version])

  const upload = async (file: File) => {
    setError(null)
    const ext = file.name.split(".").pop()?.toLowerCase() ?? ""
    setBusy(["ppt", "pptx", "odp"].includes(ext) ? "Converting the presentation to slides… this can take a minute." : "Uploading…")
    const ok = await mutate(
      () =>
        api
          .postBuffer(`/admin/courses/${encodeURIComponent(courseId)}/lessons/${encodeURIComponent(lesson.id)}/content?filename=${encodeURIComponent(file.name)}`, file, {
            headers: { "Content-Type": file.type || "application/octet-stream" },
            fallback: "The upload failed.",
          })
          .catch((e: Error) => {
            setError(e.message)
            throw e
          }),
      slides ? "Slides uploaded. The course is back in Draft until you publish." : "Notes uploaded. The course is back in Draft until you publish.",
    )
    setBusy(null)
    if (ok) setVersion((v) => v + 1)
  }

  return (
    <div className="space-y-4">
      <div
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault()
          const f = e.dataTransfer.files[0]
          if (f && !busy) void upload(f)
        }}
        className="flex flex-col items-center gap-3 rounded-xl border-2 border-dashed border-border-strong bg-surface-2/40 px-6 py-8 text-center"
      >
        <span className="flex h-11 w-11 items-center justify-center rounded-full bg-primary-soft text-primary-text">
          {busy ? <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" /> : <FileUp className="h-5 w-5" aria-hidden="true" />}
        </span>
        <div>
          <p className="text-sm font-medium text-foreground">{busy ?? (hasFile ? "Replace the file" : slides ? "Drop a .pptx, .ppt or .pdf here" : "Drop an .html file here")}</p>
          <p className="mt-0.5 text-caption text-muted-foreground">
            {slides ? "PowerPoint files are converted to slides on the server. Up to 60 MB." : "The page's own scripts and styles keep working. Up to 15 MB."}
            {lesson.content?.file_name && !busy && <> Current file: <b className="font-medium text-foreground">{lesson.content.file_name}</b></>}
          </p>
        </div>
        <input ref={input} type="file" hidden accept={slides ? ".pdf,.ppt,.pptx,.odp" : ".html,.htm"} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void upload(f) }} />
        <Button size="sm" leftIcon={<Upload aria-hidden="true" />} disabled={Boolean(busy)} onClick={() => input.current?.click()}>
          Choose file
        </Button>
      </div>
      {error && <p role="alert" className="rounded-md border border-danger/30 bg-danger-soft px-3 py-2 text-sm text-danger">{error}</p>}
      {hasFile && !busy && (
        <div className="space-y-2">
          <p className="text-caption font-semibold uppercase tracking-wider text-muted-foreground">Preview</p>
          {slides ? (
            <Suspense fallback={<Skeleton className="aspect-video w-full" />}>
              <SlidesViewer key={version} lessonId={lesson.id} title={lesson.title} />
            </Suspense>
          ) : html ? (
            <NotesViewer html={html} title={lesson.title} />
          ) : (
            <SkeletonCard className="h-64" />
          )}
        </div>
      )}
    </div>
  )
}

type Exercise = { statement: string; starter: string; solution: string }

function CodeLessonEditor({ courseId, lesson, mutate }: { courseId: string; lesson: LessonRowItem; mutate: Props["mutate"] }) {
  const base = `/admin/courses/${encodeURIComponent(courseId)}/lessons/${encodeURIComponent(lesson.id)}`
  const [saved, setSaved] = useState<Exercise | null>(null)
  const [statement, setStatement] = useState("")
  const [starter, setStarter] = useState("")
  const [solution, setSolution] = useState("")
  const [loadError, setLoadError] = useState<string | null>(null)
  useEffect(() => {
    let active = true
    api
      .get<{ content: Partial<Exercise> }>(`${base}/content`, { bypassCache: true })
      .then(({ content }) => {
        if (!active) return
        const e = { statement: content.statement ?? "", starter: content.starter ?? "", solution: content.solution ?? "" }
        setSaved(e)
        setStatement(e.statement)
        setStarter(e.starter)
        setSolution(e.solution)
      })
      .catch((e: Error) => active && setLoadError(e.message))
    return () => {
      active = false
    }
  }, [base])
  const [saving, setSaving] = useState(false)
  const [checking, setChecking] = useState<string | null>(null)
  const [check, setCheck] = useState<RunResult | { failure: string } | null>(null)
  const [subs, setSubs] = useState<SubmissionRow[] | null>(null)
  const dirty = Boolean(saved) && (statement !== saved!.statement || starter !== saved!.starter || solution !== saved!.solution)

  const loadFile = (accept: string, set: (v: string) => void) => {
    const el = document.createElement("input")
    el.type = "file"
    el.accept = accept
    el.onchange = () => el.files?.[0] && void readText(el.files[0]).then(set)
    el.click()
  }
  const save = async () => {
    setSaving(true)
    const ok = await mutate(() => api.put(`${base}/code`, { statement, starter, solution }), "Exercise saved. The course is back in Draft until you publish.")
    if (ok) setSaved({ statement, starter, solution })
    setSaving(false)
  }
  const runSolution = async () => {
    setCheck(null)
    setChecking("Starting…")
    try {
      setCheck(await runPython(solution, { project: false, onStatus: setChecking }))
    } catch (e) {
      setCheck({ failure: e instanceof Error ? e.message : "The solution couldn't run." })
    } finally {
      setChecking(null)
    }
  }

  if (loadError) return <p role="alert" className="text-sm text-danger">{loadError}</p>
  if (!saved) return <SkeletonCard className="h-96" />

  return (
    <Tabs defaultValue="problem" variant="underline" onValueChange={(v) => v === "submissions" && !subs && void api.get<{ submissions: SubmissionRow[] }>(`${base}/submissions`, { bypassCache: true }).then((r) => setSubs(r.submissions)).catch(() => setSubs([]))}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <TabsList aria-label="Exercise parts">
          <TabsTrigger value="problem">Problem</TabsTrigger>
          <TabsTrigger value="starter">Starter code</TabsTrigger>
          <TabsTrigger value="solution">Solution</TabsTrigger>
          <TabsTrigger value="submissions">Submissions</TabsTrigger>
        </TabsList>
        <Button size="sm" leftIcon={<Save aria-hidden="true" />} loading={saving} disabled={!dirty} onClick={() => void save()}>
          Save exercise
        </Button>
      </div>

      <TabsContent value="problem" className="mt-4 space-y-2">
        <div className="flex justify-end">
          <Button size="sm" variant="outline" leftIcon={<FileUp aria-hidden="true" />} onClick={() => loadFile(".md,.markdown,.txt", setStatement)}>Load README.md</Button>
        </div>
        <div className="grid gap-3 lg:grid-cols-2">
          <Textarea value={statement} onChange={(e) => setStatement(e.target.value)} rows={18} placeholder="Problem statement in Markdown: what to build, examples, hints…" className="font-mono text-xs" aria-label="Problem statement (Markdown)" />
          <div className="max-h-[420px] overflow-y-auto rounded-md border border-border p-4">{statement.trim() ? <Markdown source={statement} /> : <p className="text-sm text-muted-foreground">Preview appears here.</p>}</div>
        </div>
      </TabsContent>

      <TabsContent value="starter" className="mt-4 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <p className="text-caption text-muted-foreground">What learners start from. Put each task in a function and list checks in <code className="font-mono">CHECKS = [(name, fn), …]</code>; each check runs as a test.</p>
          <Button size="sm" variant="outline" leftIcon={<FileUp aria-hidden="true" />} onClick={() => loadFile(".py,.txt", setStarter)}>Load .py</Button>
        </div>
        <div className="h-[420px] overflow-hidden rounded-md border border-border">
          <Suspense fallback={<Skeleton className="h-full w-full" />}><CodeEditor value={starter} onChange={setStarter} ariaLabel="Starter code" /></Suspense>
        </div>
      </TabsContent>

      <TabsContent value="solution" className="mt-4 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <p className="text-caption text-muted-foreground">Only authors see this. Run it to confirm every check passes before you publish.</p>
          <div className="flex gap-2">
            <Button size="sm" variant="outline" leftIcon={<FileUp aria-hidden="true" />} onClick={() => loadFile(".py,.txt", setSolution)}>Load .py</Button>
            <Button size="sm" variant="secondary" leftIcon={checking ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Play aria-hidden="true" />} disabled={Boolean(checking) || !solution.trim()} onClick={() => void runSolution()}>Check solution</Button>
          </div>
        </div>
        <div className="h-[380px] overflow-hidden rounded-md border border-border">
          <Suspense fallback={<Skeleton className="h-full w-full" />}><CodeEditor value={solution} onChange={setSolution} ariaLabel="Solution code" /></Suspense>
        </div>
        {checking && <p role="status" className="text-sm text-muted-foreground">{checking}</p>}
        {check && "failure" in check && <p role="alert" className="text-sm text-danger">{check.failure}</p>}
        {check && !("failure" in check) && (
          <div className="rounded-md border border-border p-3 text-sm">
            {check.error ? (
              <pre className="overflow-x-auto font-mono text-xs text-danger">{check.error}</pre>
            ) : (
              <ul className="flex flex-wrap gap-x-4 gap-y-1">
                {check.checks.map((c) => (
                  <li key={c.name} className={cn("flex items-center gap-1.5 font-mono text-xs", c.status === "ok" ? "text-success" : "text-danger")}>
                    {c.status === "ok" ? <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" /> : <XCircle className="h-3.5 w-3.5" aria-hidden="true" />} {c.name}
                  </li>
                ))}
                {!check.checks.length && <li className="text-muted-foreground">No CHECKS found; the file ran without errors.</li>}
              </ul>
            )}
          </div>
        )}
      </TabsContent>

      <TabsContent value="submissions" className="mt-4">
        {!subs ? (
          <SkeletonCard className="h-32" />
        ) : !subs.length ? (
          <p className="text-sm text-muted-foreground">No learner has submitted this exercise yet.</p>
        ) : (
          <ul className="divide-y divide-border rounded-md border border-border">
            {subs.map((s) => (
              <li key={s.id} className="flex items-center gap-3 px-3 py-2.5">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium text-foreground">{s.student_name}</p>
                  <p className="truncate text-caption text-muted-foreground">{s.email} · {s.attempts} {s.attempts === 1 ? "attempt" : "attempts"} · last {timeAgo(s.created_at)}</p>
                </div>
                <Badge tone={s.total > 0 && s.best === s.total ? "success" : "warning"} size="sm">
                  {s.total > 0 && s.best === s.total ? "Accepted" : `Best ${s.best} / ${s.total}`}
                </Badge>
              </li>
            ))}
          </ul>
        )}
      </TabsContent>
    </Tabs>
  )
}
