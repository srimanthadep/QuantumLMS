import { useState, type FormEvent } from "react"
import { BookOpen, GraduationCap, KeyRound, Mail, Pencil, Plus, Search, UserRound, UserX, X } from "lucide-react"
import Stagger, { StaggerItem } from "@/components/motion/Stagger"
import { Avatar } from "@/components/ui/avatar"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { EmptyState } from "@/components/ui/empty-state"
import Field from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { PageHeader } from "@/components/ui/page-header"
import { SkeletonCard } from "@/components/ui/skeleton"
import { Switch } from "@/components/ui/switch"
import { SegmentedControl } from "@/components/ui/tabs"
import { useToast } from "@/components/ui/toast"
import ResetPasswordDialog from "./shared/ResetPasswordDialog"
import type { useAdminStore, AdminTeacher } from "@/data/adminStore"

interface TeachersViewProps {
  store: ReturnType<typeof useAdminStore>
  onOpenAddTeacher: () => void
}

type RoleFilter = "All" | "Lead Instructor" | "Evaluator"

const ROLE_FILTERS: { value: RoleFilter; label: string }[] = [
  { value: "All", label: "All" },
  { value: "Lead Instructor", label: "Instructors" },
  { value: "Evaluator", label: "Evaluators" },
]

function accountStatus(t: AdminTeacher) {
  if (t.status === "Off-Duty") return { label: "Disabled", tone: "neutral" as const }
  if (t.status === "In Review") return t.title.endsWith("failed") ? { label: "Sign-in failed", tone: "danger" as const } : { label: "No sign-in yet", tone: "warning" as const }
  return { label: "Active", tone: "success" as const }
}

export default function TeachersView({ store, onOpenAddTeacher }: TeachersViewProps) {
  const { teachers, updateTeacher, deleteTeacher, resetPassword } = store
  const [search, setSearch] = useState("")
  const [role, setRole] = useState<RoleFilter>("All")
  const [editing, setEditing] = useState<AdminTeacher | null>(null)
  const [editName, setEditName] = useState("")
  const [disabling, setDisabling] = useState<AdminTeacher | null>(null)
  const [resetting, setResetting] = useState<AdminTeacher | null>(null)
  const [saving, setSaving] = useState(false)
  const [sharing, setSharing] = useState<string | null>(null)
  const toast = useToast()
  const [operationError, setOperationError] = useState("")

  const q = search.trim().toLowerCase()
  const visible = teachers.filter((t) => (role === "All" || t.role === role) && [t.name, t.email, t.username ?? "", ...t.assignedCourses].some((v) => v.toLowerCase().includes(q)))
  const hasFilters = Boolean(q) || role !== "All"
  const clearFilters = () => {
    setSearch("")
    setRole("All")
  }

  const run = async (action: () => Promise<void>, fallback: string) => {
    setSaving(true)
    setOperationError("")
    try {
      await action()
      setEditing(null)
      setDisabling(null)
      setResetting(null)
    } catch (error) {
      setOperationError(error instanceof Error ? error.message : fallback)
    } finally {
      setSaving(false)
    }
  }
  const allowDocuments = async (t: AdminTeacher, on: boolean) => {
    setSharing(t.id)
    try {
      await updateTeacher(t.id, { canShareFiles: on })
      toast.success(on ? `${t.name} can share documents in class` : `${t.name} can no longer share documents in class`)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not change this permission")
    } finally {
      setSharing(null)
    }
  }
  const saveEdit = (e: FormEvent) => {
    e.preventDefault()
    if (editing && editName.trim()) void run(() => updateTeacher(editing.id, { name: editName.trim() }), "Could not update teacher")
  }

  return (
    <Stagger className="flex flex-col gap-5" stagger={0.05}>
      <StaggerItem>
        <PageHeader
          className="mb-0"
          title="Teachers"
          description="Everyone who teaches or evaluates, and the courses they're assigned to."
          actions={
            <Button onClick={onOpenAddTeacher} leftIcon={<Plus aria-hidden="true" />}>
              Add teacher
            </Button>
          }
        />
      </StaggerItem>

      <StaggerItem>
        <Card className="flex flex-col gap-3 p-3 sm:p-4 lg:flex-row lg:items-center">
          <Input
            leading={<Search className="h-3.5 w-3.5" aria-hidden="true" />}
            trailing={
              search ? (
                <button type="button" onClick={() => setSearch("")} aria-label="Clear search" className="text-muted-foreground transition-colors hover:text-foreground">
                  <X className="h-3.5 w-3.5" />
                </button>
              ) : null
            }
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by name, email or course"
            aria-label="Search teachers"
            wrapperClassName="lg:max-w-sm lg:flex-1"
          />
          <SegmentedControl
            size="sm"
            className="self-start lg:ml-auto [&_button]:whitespace-nowrap"
            aria-label="Filter by role"
            value={role}
            onChange={setRole}
            options={ROLE_FILTERS.map((f) => ({ value: f.value, label: `${f.label} ${f.value === "All" ? teachers.length : teachers.filter((t) => t.role === f.value).length}` }))}
          />
        </Card>
      </StaggerItem>

      <StaggerItem>
        {!store.loaded && teachers.length === 0 ? (
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {[0, 1, 2].map((i) => (
              <SkeletonCard key={i} className="h-56" />
            ))}
          </div>
        ) : visible.length === 0 ? (
          <EmptyState
            icon={<GraduationCap aria-hidden="true" />}
            title={hasFilters ? "No matching teachers" : "No teachers yet"}
            description={hasFilters ? "Try another search or clear the filters." : "Add someone and you'll get their username and starting password."}
            action={
              hasFilters ? (
                <Button variant="outline" onClick={clearFilters}>
                  Clear filters
                </Button>
              ) : (
                <Button onClick={onOpenAddTeacher} leftIcon={<Plus aria-hidden="true" />}>
                  Add teacher
                </Button>
              )
            }
          />
        ) : (
          <ul className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {visible.map((t) => {
              const status = accountStatus(t)
              return (
                <li key={t.id} className="min-w-0">
                  <Card className="flex h-full flex-col gap-4 p-4">
                    <div className="flex items-start gap-3">
                      <Avatar src={t.avatar} name={t.name} size="lg" />
                      <div className="min-w-0 flex-1">
                        <h3 className="truncate text-[15px] font-semibold leading-5 text-foreground" title={t.name}>
                          {t.name}
                        </h3>
                        <p className="mt-0.5 text-caption font-medium text-primary-text">{t.role}</p>
                        <p className="mt-1 flex items-center gap-1.5 text-caption text-muted-foreground" title={t.email}>
                          <Mail className="h-3 w-3 shrink-0" aria-hidden="true" />
                          <span className="truncate">{t.email}</span>
                        </p>
                        {t.username && (
                          <p className="mt-0.5 flex items-center gap-1.5 text-caption text-muted-foreground" title={`Username: ${t.username}`}>
                            <UserRound className="h-3 w-3 shrink-0" aria-hidden="true" />
                            <span className="truncate">{t.username}</span>
                          </p>
                        )}
                      </div>
                      <Badge tone={status.tone} dot className="shrink-0">
                        {status.label}
                      </Badge>
                    </div>

                    <dl className="grid grid-cols-3 divide-x divide-border rounded-md border border-border bg-surface-2/60 text-center">
                      {[
                        { label: "Learners", value: t.studentCount },
                        { label: "Courses", value: t.assignedCourses.length },
                        { label: "Batches", value: t.activeBatches.length },
                      ].map((m) => (
                        <div key={m.label} className="px-2 py-2">
                          <dt className="text-[11px] text-muted-foreground">{m.label}</dt>
                          <dd className="mt-0.5 text-sm font-semibold tabular-nums text-foreground">{m.value.toLocaleString("en-IN")}</dd>
                        </div>
                      ))}
                    </dl>

                    {t.assignedCourses.length > 0 ? (
                      <ul aria-label="Assigned courses" className="flex flex-wrap gap-1.5">
                        {t.assignedCourses.map((c, i) => (
                          <li key={i} className="min-w-0 max-w-full">
                            <Badge tone="neutral" className="max-w-full gap-1.5" title={c}>
                              <BookOpen className="h-3 w-3 shrink-0 text-primary-text" aria-hidden="true" />
                              <span className="truncate">{c}</span>
                            </Badge>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="text-caption text-muted-foreground">No courses assigned</p>
                    )}

                    {t.role !== "Evaluator" && (
                      <div className="mt-auto flex items-center justify-between gap-3 text-sm text-foreground">
                        <span>
                          Share documents in class
                          <span className="block text-caption text-muted-foreground">Upload files to the live class chat</span>
                        </span>
                        <Switch
                          aria-label={`Let ${t.name} share documents in class`}
                          checked={Boolean(t.canShareFiles)}
                          disabled={sharing === t.id}
                          onCheckedChange={(on) => void allowDocuments(t, on)}
                        />
                      </div>
                    )}

                    <div className="mt-auto flex justify-end gap-1 border-t border-border pt-3">
                      <Button
                        variant="ghost"
                        size="sm"
                        leftIcon={<Pencil aria-hidden="true" />}
                        aria-label={`Edit ${t.name}`}
                        onClick={() => {
                          setOperationError("")
                          setEditName(t.name)
                          setEditing(t)
                        }}
                      >
                        Edit
                      </Button>
                      {t.status !== "Off-Duty" && (
                        <Button
                          variant="ghost"
                          size="sm"
                          leftIcon={<KeyRound aria-hidden="true" />}
                          aria-label={`Reset password for ${t.name}`}
                          onClick={() => {
                            setOperationError("")
                            setResetting(t)
                          }}
                        >
                          Reset password
                        </Button>
                      )}
                      {t.status !== "Off-Duty" && (
                        <Button
                          variant="ghost"
                          size="sm"
                          leftIcon={<UserX aria-hidden="true" />}
                          aria-label={`Disable ${t.name}`}
                          className="text-danger hover:bg-danger-soft hover:text-danger"
                          onClick={() => {
                            setOperationError("")
                            setDisabling(t)
                          }}
                        >
                          Disable
                        </Button>
                      )}
                    </div>
                  </Card>
                </li>
              )
            })}
          </ul>
        )}
      </StaggerItem>

      <Dialog open={!!editing} onOpenChange={(open) => !open && setEditing(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Edit teacher</DialogTitle>
            <DialogDescription>{editing?.email}</DialogDescription>
          </DialogHeader>
          <form onSubmit={saveEdit} className="space-y-4">
            <Field label="Full name" required error={operationError || undefined}>
              <Input required minLength={2} maxLength={120} value={editName} onChange={(e) => setEditName(e.target.value)} />
            </Field>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setEditing(null)}>
                Cancel
              </Button>
              <Button type="submit" loading={saving}>
                Save changes
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={!!disabling} onOpenChange={(open) => !open && setDisabling(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Disable {disabling?.name}?</DialogTitle>
            <DialogDescription>They'll lose sign-in access. Their teaching history is kept.</DialogDescription>
          </DialogHeader>
          {operationError && (
            <p role="alert" className="text-sm text-danger">
              {operationError}
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setDisabling(null)}>
              Cancel
            </Button>
            <Button type="button" variant="danger" loading={saving} onClick={() => disabling && void run(() => deleteTeacher(disabling.id), "Could not disable teacher")}>
              Disable account
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <ResetPasswordDialog name={resetting?.name ?? null} busy={saving} error={operationError} onClose={() => setResetting(null)} onConfirm={() => resetting && void run(() => resetPassword(resetting.id), "Could not reset the password")} />
    </Stagger>
  )
}
