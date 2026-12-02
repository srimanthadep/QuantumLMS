import { useEffect, useMemo, useState } from "react"
import { ArrowRight } from "lucide-react"
import { Button } from "@/components/ui/button"
import { DatePicker } from "@/components/ui/date-picker"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import Field from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { CustomSelect } from "@/components/ui/select"
import type { AdminCourse } from "@/data/adminStore"
import BatchPriceField from "./BatchPriceField"
import { createBatchFields, toBatchPayload, validateBatchFields, type BatchEditableFields, type BatchFormValues } from "./batchTheme"

interface BatchCreateDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  courses: AdminCourse[]
  instructors?: string[]
  onSubmit: (values: BatchFormValues) => Promise<void> | void
}

/** "13 weeks" (or "10 days" for short runs) between two YYYY-MM-DD dates, both days included. */
function lengthLabel(start: string, end: string): string {
  if (!start || !end || end < start) return ""
  const days = Math.round((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86_400_000) + 1
  if (days < 14) return `${days} ${days === 1 ? "day" : "days"}`
  const weeks = Math.round(days / 7)
  return `${weeks} weeks`
}

/**
 * Only what a batch needs to exist: its name, course, teacher, dates and price. Seats (100), class timings, timezone,
 * format, replays, access length and notes start from defaults and are set in the batch's Settings.
 */
export default function BatchCreateDialog({ open, onOpenChange, courses, instructors = [], onSubmit }: BatchCreateDialogProps) {
  const teachers = useMemo(() => Array.from(new Set(instructors.map((n) => n.trim()).filter(Boolean))), [instructors])
  const [fields, setFields] = useState<BatchEditableFields>(() => createBatchFields(null, courses))
  const [error, setError] = useState<{ message: string; field?: keyof BatchEditableFields } | null>(null)
  const [saving, setSaving] = useState(false)
  const patch = (p: Partial<BatchEditableFields>) => setFields((prev) => ({ ...prev, ...p }))

  useEffect(() => {
    if (!open) return
    setFields(createBatchFields(null, courses, teachers.length === 1 ? teachers[0] : ""))
    setError(null)
    setSaving(false)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (saving) return
    if (!fields.instructor.trim()) return setError({ message: "Choose a lead instructor.", field: "instructor" })
    const { error: message, field, selectedCourse } = validateBatchFields(fields, courses)
    if (message) return setError({ message, field })
    setError(null)
    setSaving(true)
    try {
      await onSubmit(toBatchPayload(fields, selectedCourse))
      onOpenChange(false)
    } catch (err) {
      setError({ message: err instanceof Error ? err.message : "Could not create the batch. Please try again." })
    } finally {
      setSaving(false)
    }
  }
  const errFor = (f: keyof BatchEditableFields) => (error?.field === f ? error.message : undefined)
  const dateError = errFor("startDate") ?? errFor("endDate")
  const length = lengthLabel(fields.startDate, fields.endDate)

  return (
    <Dialog open={open} onOpenChange={(next) => !saving && onOpenChange(next)}>
      <DialogContent className="max-w-lg gap-0 p-0">
        <DialogHeader className="px-6 pb-2 pt-6">
          <DialogTitle>New batch</DialogTitle>
          <DialogDescription>Saved as a draft. Seats, class timings and the rest live in its Settings.</DialogDescription>
        </DialogHeader>

        <form onSubmit={submit}>
          <fieldset disabled={saving} className="min-w-0 space-y-5 px-6 py-4">
            {error && !error.field && (
              <div role="alert" className="rounded-lg border border-danger/25 bg-danger-soft px-3 py-2 text-xs text-danger">
                {error.message}
              </div>
            )}

            <Field label="Batch name" required error={errFor("name")} id="bc-name">
              <Input autoFocus maxLength={150} placeholder="e.g. GenAI Engineering Cohort 15" value={fields.name} onChange={(e) => patch({ name: e.target.value })} />
            </Field>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field label="Course" error={errFor("courseId")} id="bc-course">
                <CustomSelect
                  aria-label="Course"
                  placeholder="No course"
                  value={fields.courseId}
                  options={[{ value: "", label: "No course" }, ...courses.map((c) => ({ value: c.id, label: c.title }))]}
                  onChange={(courseId) => patch({ courseId })}
                />
              </Field>
              <Field label="Lead instructor" required error={errFor("instructor")} id="bc-instructor" hint={teachers.length ? undefined : "Add a teacher in Teachers first."}>
                <CustomSelect
                  aria-label="Lead instructor"
                  placeholder={teachers.length ? "Select a teacher" : "No teachers yet"}
                  value={fields.instructor}
                  options={teachers.map((n) => ({ value: n, label: n }))}
                  onChange={(instructor) => patch({ instructor })}
                  disabled={!teachers.length}
                />
              </Field>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-baseline justify-between gap-3">
                <p id="bc-dates-label" className="text-xs font-semibold text-foreground">
                  Dates
                </p>
                {length && <span className="text-[11px] tabular-nums text-subtle-foreground">{length}</span>}
              </div>
              <div role="group" aria-labelledby="bc-dates-label" className="flex items-center gap-2">
                <DatePicker aria-label="Start date" value={fields.startDate} onChange={(startDate) => patch({ startDate })} placeholder="Start" className="min-w-0 flex-1" />
                <ArrowRight className="h-4 w-4 shrink-0 text-subtle-foreground" aria-hidden="true" />
                <DatePicker aria-label="End date" value={fields.endDate} onChange={(endDate) => patch({ endDate })} placeholder="End" min={fields.startDate || undefined} className="min-w-0 flex-1" />
              </div>
              {dateError && <p className="text-[11px] text-danger">{dateError}</p>}
            </div>

            <BatchPriceField id="bc-price" value={fields.price} onChange={(price) => patch({ price })} error={errFor("price")} />
          </fieldset>

          <DialogFooter className="border-t border-border px-6 py-4">
            <Button type="button" variant="ghost" disabled={saving} onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={saving}>
              Create batch
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
