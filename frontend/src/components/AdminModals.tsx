import { useState } from "react"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "./ui/dialog"
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription } from "./ui/sheet"
import { Button } from "./ui/button"
import { Input } from "./ui/input"
import { Badge } from "./ui/badge"
import { CustomSelect } from "./ui/select"
import {
  ShieldAlert,
} from "lucide-react"
import { formatDateTime } from "@/lib/utils"
import type {
  AdminCourse,
  AdminTeacher,
  SecurityAuditLog,
} from "../data/adminStore"
import BatchCreateDialog from "../pages/admin/views/batches/BatchCreateDialog"
import type { BatchFormValues } from "../pages/admin/views/batches/batchTheme"
import { batchInstructorNames } from "../pages/admin/views/batches/batchTheme"

// 1. Add Teacher / Instructor Modal
export function AddTeacherModal({ isOpen, onClose, onAdd, courses }: {
  isOpen: boolean; onClose: () => void; courses: AdminCourse[];
  onAdd: (data: { name: string; email: string; title: string; specialization: string; role: "Lead Instructor" | "Evaluator"; assignedCourses: string[]; activeBatches: string[]; status: "Available"; avatar: string }) => Promise<void>
}) {
  const [name, setName] = useState("")
  const [email, setEmail] = useState("")
  const [role, setRole] = useState<"Lead Instructor" | "Evaluator">("Lead Instructor")
  const [courseId, setCourseId] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const submit = async (event: React.FormEvent) => {
    event.preventDefault(); setBusy(true); setError("")
    try {
      await onAdd({ name, email, role, title: "", specialization: "", assignedCourses: role === "Lead Instructor" && courseId ? [courseId] : [], activeBatches: [], status: "Available", avatar: "" })
      setName(""); setEmail(""); onClose()
    } catch (e) { setError(e instanceof Error ? e.message : "Unable to create the account") }
    finally { setBusy(false) }
  }
  return <Dialog open={isOpen} onOpenChange={open => { if (!open && !busy) onClose() }}><DialogContent className="max-w-lg">
    <DialogHeader><DialogTitle>Add teacher</DialogTitle><DialogDescription>Creates their account. You'll see their username and starting password next, and we email it to them.</DialogDescription></DialogHeader>
    <form onSubmit={submit} className="space-y-4">
      <label className="block space-y-2 text-sm">Full name<Input required minLength={2} value={name} onChange={e => setName(e.target.value)} /></label>
      <label className="block space-y-2 text-sm">Email<Input required type="email" value={email} onChange={e => setEmail(e.target.value)} /></label>
      <label className="block space-y-2 text-sm">Role<CustomSelect value={role} onChange={v => setRole(v as typeof role)} options={["Lead Instructor", "Evaluator"]} /></label>
      {role === "Lead Instructor" && <label className="block space-y-2 text-sm">Course assignment (optional)<select className="h-10 w-full rounded-lg border border-border bg-surface px-3" value={courseId} onChange={e => setCourseId(e.target.value)}><option value="">Assign later</option>{courses.map(c => <option key={c.id} value={c.id}>{c.title}</option>)}</select></label>}
      {error && <p role="alert" className="text-sm text-danger">{error}</p>}
      <DialogFooter><Button type="button" variant="outline" onClick={onClose} disabled={busy}>Cancel</Button><Button type="submit" disabled={busy}>{busy ? "Creating account…" : "Create account"}</Button></DialogFooter>
    </form>
  </DialogContent></Dialog>
}

export function CreateBatchModal({
  isOpen,
  onClose,
  onCreate,
  courses,
  teachers,
}: {
  isOpen: boolean
  onClose: () => void
  onCreate: (batch: BatchFormValues) => Promise<void> | void
  courses: AdminCourse[]
  teachers: AdminTeacher[]
}) {
  return (
    <BatchCreateDialog
      open={isOpen}
      onOpenChange={(open) => !open && onClose()}
      courses={courses}
      instructors={batchInstructorNames(teachers)}
      onSubmit={onCreate}
    />
  )
}

// 6. Audit Detail Sheet
export function AuditDetailSheet({
  log,
  isOpen,
  onClose,
}: {
  log: SecurityAuditLog | null
  isOpen: boolean
  onClose: () => void
}) {
  if (!log) return null

  return (
    <Sheet open={isOpen} onOpenChange={(open) => !open && onClose()}>
      <SheetContent className="w-full sm:max-w-md">
        <SheetHeader>
          <div className="flex items-center gap-2">
            <ShieldAlert className="h-5 w-5 text-primary-text" />
            <SheetTitle>Audit Log Inspection</SheetTitle>
          </div>
          <SheetDescription>Log ID: {log.id}</SheetDescription>
        </SheetHeader>

        <div className="space-y-4 py-4 text-xs">
          <div className="space-y-2 rounded-xl border border-border bg-surface-2 p-3">
            <div className="flex justify-between">
              <span className="text-muted-foreground">Timestamp:</span>
              <span className="font-medium text-foreground">{formatDateTime(log.timestamp)}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Actor:</span>
              <span className="font-semibold text-foreground">
                {log.actorName} ({log.actorRole})
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">IP Address:</span>
              <span className="font-mono text-foreground">{log.ip || "Not recorded"}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Status:</span>
              <Badge variant={log.status === "Success" ? "default" : "destructive"}>
                {log.status}
              </Badge>
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="font-semibold text-foreground">Action</div>
            <div className="p-2.5 rounded-lg border border-border bg-surface font-mono text-[11px] text-foreground">
              {log.action}
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="font-semibold text-foreground">Target Resource</div>
            <div className="p-2.5 rounded-lg border border-border bg-surface text-foreground">
              {log.target}
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="font-semibold text-foreground">Event Payload (JSON)</div>
            <pre className="p-3 rounded-lg border border-border bg-surface font-mono text-[11px] text-muted-foreground overflow-x-auto whitespace-pre-wrap">
              {log.details}
            </pre>
          </div>
        </div>
      </SheetContent>
    </Sheet>
  )
}
