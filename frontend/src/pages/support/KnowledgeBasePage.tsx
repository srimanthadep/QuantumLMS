import { useEffect, useMemo, useState } from "react"
import { BookOpen, Check, Copy, Pencil, Plus, Search, ThumbsDown, ThumbsUp, Trash2 } from "lucide-react"
import {
  Badge,
  Button,
  Card,
  CardContent,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  EmptyState,
  Field,
  Input,
  PageHeader,
  Textarea,
} from "@/components/ui"
import { CustomSelect } from "@/components/ui/select"
import { cn } from "@/lib/utils"
import { createArticle, deleteArticle, loadArticles, updateArticle, type HelpArticle, type HelpArticleInput } from "./deskApi"

interface KnowledgeBasePageProps {
  onToast?: (msg: string) => void
}

/** The categories learners filter by on their Help page. */
const CATEGORIES = ["Getting Started", "Courses & Labs", "Submissions & Quizzes", "Attendance & Leaves", "Technical"] as const
const EMPTY: HelpArticleInput = { category: "Getting Started", question: "", answer: "" }

/**
 * The help articles learners read (and rate) on their Help page. Agents keep them up to date here, and can copy an
 * answer straight into a ticket or chat reply.
 */
export default function KnowledgeBasePage({ onToast }: KnowledgeBasePageProps) {
  const [articles, setArticles] = useState<HelpArticle[] | null>(null)
  const [query, setQuery] = useState("")
  const [category, setCategory] = useState("all")
  const [editing, setEditing] = useState<HelpArticle | "new" | null>(null)
  const [form, setForm] = useState<HelpArticleInput>(EMPTY)
  const [saving, setSaving] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)
  const [copiedId, setCopiedId] = useState<string | null>(null)

  useEffect(() => {
    loadArticles()
      .then(setArticles)
      .catch((e: Error) => {
        setArticles([])
        onToast?.(e.message)
      })
  }, [onToast])

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase()
    return (articles ?? []).filter(
      (a) => (category === "all" || a.category === category) && (!q || a.question.toLowerCase().includes(q) || a.answer.toLowerCase().includes(q)),
    )
  }, [articles, query, category])

  const open = (target: HelpArticle | "new") => {
    setEditing(target)
    setFormError(null)
    setForm(target === "new" ? EMPTY : { category: target.category, question: target.question, answer: target.answer })
  }

  const save = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!editing || saving) return
    if (form.question.trim().length < 5 || form.answer.trim().length < 5) return setFormError("Write a question and an answer of at least 5 characters.")
    setSaving(true)
    setFormError(null)
    try {
      if (editing === "new") {
        const created = await createArticle(form)
        setArticles((list) => [...(list ?? []), created])
        onToast?.("Article published. Learners see it on their Help page.")
      } else {
        const updated = await updateArticle(editing.id, form)
        setArticles((list) => (list ?? []).map((a) => (a.id === editing.id ? { ...a, ...updated } : a)))
        onToast?.("Article updated.")
      }
      setEditing(null)
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "The article couldn't be saved.")
    } finally {
      setSaving(false)
    }
  }

  const remove = async (a: HelpArticle) => {
    if (!window.confirm(`Delete "${a.question}"? Learners will no longer see it.`)) return
    try {
      await deleteArticle(a.id)
      setArticles((list) => (list ?? []).filter((x) => x.id !== a.id))
      onToast?.("Article deleted.")
    } catch (err) {
      onToast?.(err instanceof Error ? err.message : "The article couldn't be deleted.")
    }
  }

  const copy = async (a: HelpArticle) => {
    try {
      await navigator.clipboard.writeText(a.answer)
      setCopiedId(a.id)
      setTimeout(() => setCopiedId((id) => (id === a.id ? null : id)), 2000)
    } catch {
      onToast?.("Couldn't copy. Select the text instead.")
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Knowledge base"
        description="The help articles learners read on their Help page. Keep them current and reuse answers in replies."
        breadcrumb={[{ label: "Support", href: "/support" }, { label: "Knowledge base" }]}
        actions={
          <Button size="sm" leftIcon={<Plus aria-hidden="true" />} onClick={() => open("new")}>
            New article
          </Button>
        }
      />

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <div className="relative max-w-sm flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <Input placeholder="Search articles" aria-label="Search articles" value={query} onChange={(e) => setQuery(e.target.value)} className="h-9 pl-8 text-sm" />
        </div>
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Category">
          {["all", ...CATEGORIES].map((c) => (
            <button
              key={c}
              type="button"
              aria-pressed={category === c}
              onClick={() => setCategory(c)}
              className={cn("rounded-full border px-3 py-1 text-xs font-medium transition-colors", category === c ? "border-primary-border bg-primary-soft text-primary-text" : "border-border text-muted-foreground hover:text-foreground")}
            >
              {c === "all" ? "All" : c}
            </button>
          ))}
        </div>
      </div>

      {!articles ? (
        <p className="text-sm text-muted-foreground">Loading articles…</p>
      ) : visible.length === 0 ? (
        <EmptyState
          icon={<BookOpen className="h-5 w-5" />}
          title={articles.length ? "No articles match" : "No articles yet"}
          description={articles.length ? "Try another search or category." : "Write the first answer learners will see on their Help page."}
        />
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {visible.map((a) => (
            <Card key={a.id}>
              <CardContent className="flex h-full flex-col gap-3 p-4">
                <div className="flex items-start justify-between gap-3">
                  <h3 className="text-sm font-semibold text-foreground">{a.question}</h3>
                  <Badge tone="neutral" className="shrink-0">
                    {a.category}
                  </Badge>
                </div>
                <p className="line-clamp-4 whitespace-pre-wrap text-sm text-muted-foreground">{a.answer}</p>
                <div className="mt-auto flex items-center justify-between gap-2 border-t border-border pt-3">
                  <span className="flex items-center gap-3 text-xs tabular-nums text-muted-foreground" title="How learners rated this answer">
                    <span className="inline-flex items-center gap-1">
                      <ThumbsUp className="h-3.5 w-3.5" aria-hidden="true" /> {a.helpful}
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <ThumbsDown className="h-3.5 w-3.5" aria-hidden="true" /> {a.not_helpful}
                    </span>
                  </span>
                  <div className="flex items-center gap-1">
                    <Button variant="ghost" size="sm" onClick={() => copy(a)} leftIcon={copiedId === a.id ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}>
                      {copiedId === a.id ? "Copied" : "Copy answer"}
                    </Button>
                    <Button variant="ghost" size="icon-sm" aria-label={`Edit "${a.question}"`} onClick={() => open(a)}>
                      <Pencil aria-hidden="true" />
                    </Button>
                    <Button variant="ghost" size="icon-sm" aria-label={`Delete "${a.question}"`} onClick={() => remove(a)}>
                      <Trash2 aria-hidden="true" />
                    </Button>
                  </div>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      <Dialog open={editing !== null} onOpenChange={(o) => !o && !saving && setEditing(null)}>
        <DialogContent className="max-w-lg">
          <form onSubmit={save} className="space-y-4">
            <DialogHeader>
              <DialogTitle>{editing === "new" ? "New article" : "Edit article"}</DialogTitle>
              <DialogDescription>Learners see it on their Help page, under its category.</DialogDescription>
            </DialogHeader>
            {formError && (
              <div role="alert" className="rounded-lg border border-danger/25 bg-danger-soft px-3 py-2 text-xs text-danger">
                {formError}
              </div>
            )}
            <Field label="Category" id="kb-category">
              <CustomSelect aria-label="Category" value={form.category} options={CATEGORIES.map((c) => ({ value: c, label: c }))} onChange={(category) => setForm((f) => ({ ...f, category }))} />
            </Field>
            <Field label="Question" id="kb-question">
              <Input autoFocus maxLength={300} placeholder="e.g. How do I reset my quiz attempt?" value={form.question} onChange={(e) => setForm((f) => ({ ...f, question: e.target.value }))} />
            </Field>
            <Field label="Answer" id="kb-answer">
              <Textarea rows={6} maxLength={5000} value={form.answer} onChange={(e) => setForm((f) => ({ ...f, answer: e.target.value }))} />
            </Field>
            <DialogFooter>
              <Button type="button" variant="ghost" disabled={saving} onClick={() => setEditing(null)}>
                Cancel
              </Button>
              <Button type="submit" loading={saving}>
                {editing === "new" ? "Publish" : "Save"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  )
}
