import { useEffect, useRef, useState, type FormEvent } from "react"
import { BookOpenText, CheckCircle2, Code2, FileText, FileUp, FlaskConical, Loader2, Presentation, Video, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import Field from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { api } from "@/lib/api"
import { uploadLessonVideo } from "@/lib/lessonVideoUpload"
import { cn } from "@/lib/utils"
import type { LessonRowItem, LessonType } from "./courseContent"

const TYPES: { type: LessonType; label: string; hint: string; icon: typeof Video }[] = [
  { type: "video", label: "Video", hint: "MP4, MOV, MKV or WebM", icon: Video },
  { type: "slides", label: "Slides", hint: "PowerPoint or PDF", icon: Presentation },
  { type: "notes", label: "Interactive notes", hint: "An HTML page", icon: BookOpenText },
  { type: "code", label: "Coding exercise", hint: "Python, run in the browser", icon: Code2 },
  { type: "reading", label: "Reading", hint: "Text in the summary", icon: FileText },
  { type: "lab", label: "Hands-on lab", hint: "Instructions in the summary", icon: FlaskConical },
]

const ACCEPT: Partial<Record<LessonType, string>> = {
  video: "video/mp4,video/quicktime,video/x-matroska,video/webm,.mp4,.mov,.mkv,.webm",
  slides: ".pdf,.ppt,.pptx,.odp",
  notes: ".html,.htm",
}

const sizeLabel = (bytes: number) => (bytes > 1024 ** 3 ? `${(bytes / 1024 ** 3).toFixed(1)} GB` : `${Math.max(1, Math.round(bytes / 1024 ** 2))} MB`)

interface Props {
  courseId: string
  /** Where the new lesson goes, or the lesson being edited. Null closes the dialog. */
  target: { moduleId: string; lesson?: LessonRowItem } | null
  moduleTitle: string
  onClose: () => void
  mutate: (action: () => Promise<unknown>, message: string) => Promise<boolean>
  /** Opens the full exercise editor (problem, starter code, solution) for a code lesson. */
  onEditExercise: (lesson: LessonRowItem) => void
}

/**
 * One step to add or edit a lesson: title, kind, its content (video, deck, notes file or exercise files) and a summary.
 * The length is never typed: it comes from the video, the number of slides or the notes' reading time.
 */
export default function LessonDialog({ courseId, target, moduleTitle, onClose, mutate, onEditExercise }: Props) {
  const editing = target?.lesson
  const [title, setTitle] = useState("")
  const [type, setType] = useState<LessonType>("video")
  const [summary, setSummary] = useState("")
  const [file, setFile] = useState<File | null>(null)
  const [exercise, setExercise] = useState<{ statement?: File; starter?: File; solution?: File }>({})
  const [status, setStatus] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const input = useRef<HTMLInputElement>(null)
  // A lesson created before its upload failed is reused on retry, so it isn't created twice.
  const created = useRef<string | null>(null)

  useEffect(() => {
    if (!target) return
    setTitle(target.lesson?.title ?? "")
    setType(target.lesson?.type ?? "video")
    setSummary(target.lesson?.summary ?? "")
    setFile(null)
    setExercise({})
    setStatus(null)
    setError(null)
    created.current = null
  }, [target])

  const busy = status !== null
  const needsFile = !editing && (type === "video" || type === "slides" || type === "notes")
  const hasContent = editing ? (editing.type === "video" ? Boolean(editing.video_url) : editing.type === "code" ? Boolean(editing.content?.has_exercise) : Boolean(editing.content_key)) : false

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (!target || !title.trim() || busy) return
    setError(null)
    let lessonId = editing?.id ?? created.current ?? undefined
    const message = file
      ? type === "video"
        ? "Lesson saved. The video is processing and attaches itself when it's ready."
        : "Lesson saved with its content. The course is back in Draft until you publish."
      : editing
        ? "Lesson saved. Learner progress is kept."
        : "Lesson added."
    const ok = await mutate(async () => {
      try {
        setStatus(editing ? "Saving…" : "Creating the lesson…")
        const body = { title: title.trim(), type, summary: summary.trim() }
        if (lessonId) await api.patch(`/admin/courses/${courseId}/lessons/${lessonId}`, body)
        else lessonId = created.current = (await api.post<{ lesson: { id: string } }>(`/admin/courses/${courseId}/lessons`, { moduleId: target.moduleId, ...body })).lesson.id

        if (file && lessonId && type === "video") {
          setStatus("Uploading the video… 0%")
          await uploadLessonVideo({ courseId, lessonId, file, onProgress: (p) => setStatus(`Uploading the video… ${p}%`) })
        } else if (file && lessonId && (type === "slides" || type === "notes")) {
          const deck = /\.(pptx?|odp)$/i.test(file.name)
          setStatus(deck ? "Converting the presentation to slides…" : "Uploading…")
          await api.postBuffer(`/admin/courses/${courseId}/lessons/${lessonId}/content?filename=${encodeURIComponent(file.name)}`, file, {
            headers: { "Content-Type": file.type || "application/octet-stream" },
            fallback: "The upload failed.",
          })
        } else if (lessonId && type === "code" && (exercise.statement || exercise.starter || exercise.solution)) {
          setStatus("Saving the exercise…")
          await api.put(`/admin/courses/${courseId}/lessons/${lessonId}/code`, {
            statement: (await exercise.statement?.text()) ?? "",
            starter: (await exercise.starter?.text()) ?? "",
            solution: (await exercise.solution?.text()) ?? "",
          })
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : "Something went wrong.")
        throw err
      } finally {
        setStatus(null)
      }
    }, message)
    if (ok) onClose()
  }

  const kind = TYPES.find((t) => t.type === type)!
  const pickExercise = (part: keyof typeof exercise, accept: string) => {
    const el = document.createElement("input")
    el.type = "file"
    el.accept = accept
    el.onchange = () => el.files?.[0] && setExercise((x) => ({ ...x, [part]: el.files![0] }))
    el.click()
  }

  return (
    <Dialog open={Boolean(target)} onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{editing ? "Edit lesson" : "Add lesson"}</DialogTitle>
          <DialogDescription>In {moduleTitle}</DialogDescription>
        </DialogHeader>

        <form onSubmit={submit} className="space-y-5">
          <Field label="Lesson title" required>
            <Input autoFocus required value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Graph state checkpoints" disabled={busy} />
          </Field>

          <fieldset disabled={busy || Boolean(editing)}>
            <legend className="mb-2 text-sm font-medium text-foreground">Lesson type</legend>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {TYPES.map((t) => {
                const selected = type === t.type
                return (
                  <button
                    key={t.type}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => {
                      setType(t.type)
                      setFile(null)
                    }}
                    className={cn(
                      "flex flex-col items-start gap-1 rounded-lg border p-3 text-left transition-colors disabled:cursor-not-allowed",
                      selected ? "border-primary bg-primary-soft ring-1 ring-primary" : "border-border hover:border-border-strong hover:bg-surface-2",
                      editing && !selected && "opacity-40",
                    )}
                  >
                    <t.icon className={cn("h-4 w-4", selected ? "text-primary-text" : "text-muted-foreground")} aria-hidden="true" />
                    <span className="text-sm font-medium text-foreground">{t.label}</span>
                    <span className="text-[11px] leading-tight text-muted-foreground">{t.hint}</span>
                  </button>
                )
              })}
            </div>
            {editing && <p className="mt-2 text-caption text-muted-foreground">The type is fixed once a lesson exists. Add a new lesson for a different kind.</p>}
          </fieldset>

          {ACCEPT[type] && (
            <div>
              <p className="mb-2 text-sm font-medium text-foreground">
                {kind.label === "Video" ? "Video file" : kind.label === "Slides" ? "Presentation" : "HTML file"}
                {needsFile ? <span className="text-danger"> *</span> : editing && hasContent ? <span className="font-normal text-muted-foreground"> · optional, replaces the current one</span> : null}
              </p>
              <div
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault()
                  const f = e.dataTransfer.files[0]
                  if (f && !busy) setFile(f)
                }}
                className={cn("flex items-center gap-3 rounded-lg border-2 border-dashed p-4", file ? "border-primary/50 bg-primary-soft/40" : "border-border-strong bg-surface-2/40")}
              >
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-surface text-primary-text shadow-[var(--elev-xs)]">
                  <kind.icon className="h-5 w-5" aria-hidden="true" />
                </span>
                <div className="min-w-0 flex-1">
                  {file ? (
                    <>
                      <p className="truncate text-sm font-medium text-foreground">{file.name}</p>
                      <p className="text-caption text-muted-foreground">{sizeLabel(file.size)}</p>
                    </>
                  ) : (
                    <>
                      <p className="text-sm font-medium text-foreground">{editing && hasContent ? "Drop a new file to replace it" : "Drop a file here, or choose one"}</p>
                      <p className="text-caption text-muted-foreground">
                        {type === "video" ? "The lesson's length is read from the video." : type === "slides" ? "PowerPoint is converted to slides. Length: about a minute per slide." : "Its scripts keep working for learners. Length: reading time."}
                      </p>
                    </>
                  )}
                </div>
                {file ? (
                  <Button type="button" size="icon-sm" variant="ghost" aria-label="Remove the file" onClick={() => setFile(null)} disabled={busy}>
                    <X aria-hidden="true" />
                  </Button>
                ) : (
                  <Button type="button" size="sm" variant="outline" leftIcon={<FileUp aria-hidden="true" />} onClick={() => input.current?.click()} disabled={busy}>
                    Choose
                  </Button>
                )}
                <input
                  ref={input}
                  type="file"
                  hidden
                  accept={ACCEPT[type]}
                  onChange={(e) => {
                    const f = e.target.files?.[0]
                    e.target.value = ""
                    if (f) setFile(f)
                  }}
                />
              </div>
            </div>
          )}

          {type === "code" &&
            (editing ? (
              <div className="flex items-center justify-between gap-3 rounded-lg border border-border bg-surface-2/40 p-3">
                <p className="text-sm text-muted-foreground">{hasContent ? "Edit the problem, starter code and solution in the exercise editor." : "No exercise yet. Write it in the exercise editor."}</p>
                <Button type="button" size="sm" variant="outline" leftIcon={<Code2 aria-hidden="true" />} onClick={() => editing && onEditExercise(editing)} disabled={busy}>
                  Exercise editor
                </Button>
              </div>
            ) : (
              <div>
                <p className="mb-2 text-sm font-medium text-foreground">
                  Exercise files <span className="font-normal text-muted-foreground">· optional, you can also write them after</span>
                </p>
                <ul className="divide-y divide-border rounded-lg border border-border">
                  {(
                    [
                      ["statement", "Problem", "README.md", ".md,.markdown,.txt"],
                      ["starter", "Starter code", "assignment.py", ".py,.txt"],
                      ["solution", "Solution (authors only)", "solution.py", ".py,.txt"],
                    ] as const
                  ).map(([part, label, example, accept]) => (
                    <li key={part} className="flex items-center gap-3 px-3 py-2.5">
                      {exercise[part] ? <CheckCircle2 className="h-4 w-4 shrink-0 text-success" aria-hidden="true" /> : <FileText className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />}
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-medium text-foreground">{label}</p>
                        <p className="truncate text-caption text-muted-foreground">{exercise[part]?.name ?? `e.g. ${example}`}</p>
                      </div>
                      <Button type="button" size="sm" variant="ghost" onClick={() => pickExercise(part, accept)} disabled={busy}>
                        {exercise[part] ? "Change" : "Choose"}
                      </Button>
                    </li>
                  ))}
                </ul>
              </div>
            ))}

          <Field label="Summary" hint={type === "reading" || type === "lab" ? "Learners read this as the lesson." : undefined}>
            <Textarea rows={3} value={summary} onChange={(e) => setSummary(e.target.value)} placeholder="What learners will cover in this lesson" disabled={busy} />
          </Field>

          {error && <p role="alert" className="rounded-md border border-danger/30 bg-danger-soft px-3 py-2 text-sm text-danger">{error}</p>}

          <DialogFooter className="items-center gap-2 pt-1">
            {status && (
              <p role="status" className="mr-auto flex items-center gap-2 text-caption text-muted-foreground">
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> {status}
              </p>
            )}
            <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
              Cancel
            </Button>
            <Button type="submit" loading={busy} disabled={!title.trim() || (needsFile && !file)}>
              {editing ? "Save changes" : "Add lesson"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
