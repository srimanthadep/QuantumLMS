import { lazy, Suspense } from "react"
import { CheckCircle2, Code2, Presentation, Terminal } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { api } from "@/lib/api"
import { useResource } from "@/lib/resource"
import { timeAgo } from "@/lib/utils"
import NotesViewer from "./NotesViewer"
import type { CodeSubmission } from "./code/CodeWorkspace"

const SlidesViewer = lazy(() => import("./SlidesViewer"))
const CodeWorkspace = lazy(() => import("./code/CodeWorkspace"))

type Content =
  | { type: "slides"; file_name: string | null; has_file: boolean }
  | { type: "notes"; file_name?: string | null; html: string | null }
  | { type: "code"; language: "python"; statement: string; starter: string; submissions: CodeSubmission[] }

export const CONTENT_LESSON_TYPES = ["slides", "notes", "code"] as const

interface LessonContentStageProps {
  lesson: { id: string; title: string; type: string; summary?: string }
  moduleTitle: string
  completed: boolean
  onComplete: () => void
  /** Students submit code; staff previewing a course only read it. */
  canSubmit?: boolean
  /**
   * Opens the coding workspace somewhere else. Inside a dialog (the admin preview) the dialog would treat the
   * full-screen workspace as an outside click, so the host closes the dialog and shows the workspace itself.
   */
  onOpenWorkspace?: (exercise: { lessonId: string; title: string; statement: string; starter: string }) => void
}

/** The lesson stage for slides, interactive notes and coding exercises. */
export default function LessonContentStage({ lesson, moduleTitle, completed, onComplete, canSubmit = true, onOpenWorkspace }: LessonContentStageProps) {
  const res = useResource(`lesson-content:${lesson.id}`, () => api.get<Content>(`/lessons/${encodeURIComponent(lesson.id)}/content`, { bypassCache: true }), 60_000)

  if (res.loading) return <Skeleton className="aspect-video w-full rounded-xl" />
  if (!res.data) {
    return (
      <div className="flex aspect-video w-full items-center justify-center rounded-xl border border-border bg-surface p-6 text-center">
        <p className="text-sm text-muted-foreground">{res.error?.message ?? "This lesson's content couldn't be loaded."}</p>
      </div>
    )
  }
  const content = res.data

  if (content.type === "slides") {
    if (!content.has_file) return <Empty icon={Presentation} text="The slides for this lesson haven't been uploaded yet." />
    return (
      <div className="space-y-3">
        <Suspense fallback={<Skeleton className="aspect-video w-full rounded-xl" />}>
          <SlidesViewer lessonId={lesson.id} title={lesson.title} />
        </Suspense>
        <p className="text-caption text-muted-foreground">Use ← → to move between slides, or Present for full screen.</p>
      </div>
    )
  }

  if (content.type === "notes") {
    if (!content.html) return <Empty icon={Presentation} text="The notes for this lesson haven't been uploaded yet." />
    return <NotesViewer html={content.html} title={lesson.title} />
  }

  if (!onOpenWorkspace) {
    return (
      <Suspense fallback={<Skeleton className="h-[560px] w-full rounded-xl" />}>
        <CodeWorkspace
          key={lesson.id}
          inline
          lessonId={lesson.id}
          title={lesson.title}
          statement={content.statement}
          starter={content.starter}
          submissions={content.submissions}
          canSubmit={canSubmit}
          onSubmitted={(submission, isAccepted) => {
            res.mutate((c) => (c.type === "code" ? { ...c, submissions: [submission, ...c.submissions] } : c))
            if (isAccepted && !completed && canSubmit) onComplete()
          }}
        />
      </Suspense>
    )
  }

  const latest = content.submissions[0]
  const accepted = content.submissions.some((s) => s.total > 0 && s.passed === s.total)
  return (
    <>
      <div className="relative isolate overflow-hidden rounded-xl border border-border bg-ink-950 p-6 text-white sm:p-8">
        <div aria-hidden="true" className="pointer-events-none absolute -right-16 -top-20 h-64 w-64 rounded-full bg-primary/30 blur-3xl" />
        <p className="text-[11px] font-semibold uppercase tracking-wider text-white/70">{moduleTitle} · Coding exercise</p>
        <h2 className="mt-1 text-xl font-semibold">{lesson.title}</h2>
        {lesson.summary && <p className="mt-1 max-w-2xl text-sm text-white/80">{lesson.summary}</p>}
        <div className="mt-5 grid gap-3 sm:grid-cols-3">
          {[
            { icon: Code2, label: "Language", value: "Python 3" },
            { icon: Terminal, label: "Runs", value: "In your browser" },
            { icon: CheckCircle2, label: "Your best", value: latest ? (accepted ? "Accepted" : latest.total ? `${Math.max(...content.submissions.map((s) => s.passed))} / ${latest.total} checks` : "Submitted") : "Not submitted" },
          ].map((m) => (
            <div key={m.label} className="rounded-lg border border-white/10 bg-white/5 p-3">
              <p className="flex items-center gap-1.5 text-caption text-white/70">
                <m.icon className="h-3.5 w-3.5" aria-hidden="true" /> {m.label}
              </p>
              <p className="mt-1 text-sm font-semibold">{m.value}</p>
            </div>
          ))}
        </div>
        <div className="mt-6 flex flex-wrap items-center gap-3">
          <Button
            variant="glass"
            size="lg"
            leftIcon={<Code2 aria-hidden="true" />}
            onClick={() => onOpenWorkspace({ lessonId: lesson.id, title: lesson.title, statement: content.statement, starter: content.starter })}
          >
            {latest ? "Continue coding" : "Start coding"}
          </Button>
          {latest && <span className="text-caption text-white/70">Last submitted {timeAgo(latest.created_at)}</span>}
          {completed && (
            <span className="inline-flex items-center gap-1.5 text-sm font-medium text-success">
              <CheckCircle2 className="h-4 w-4" aria-hidden="true" /> Completed
            </span>
          )}
        </div>
      </div>
    </>
  )
}

function Empty({ icon: Icon, text }: { icon: typeof Presentation; text: string }) {
  return (
    <div className="flex aspect-video w-full flex-col items-center justify-center gap-3 rounded-xl border border-dashed border-border-strong bg-surface p-6 text-center">
      <Icon className="h-6 w-6 text-subtle-foreground" aria-hidden="true" />
      <p className="text-sm text-muted-foreground">{text}</p>
    </div>
  )
}
