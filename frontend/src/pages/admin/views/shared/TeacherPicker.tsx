import { Avatar } from "@/components/ui/avatar"
import { Checkbox } from "@/components/ui/checkbox"
import { cn } from "@/lib/utils"

/** Tick any number of teachers. `selected` stays sorted, so it can be compared with the saved list. */
export default function TeacherPicker({ teachers, selected, onChange }: { teachers: { id: string; name: string }[]; selected: string[]; onChange: (ids: string[]) => void }) {
  if (!teachers.length) return <p className="rounded-md border border-dashed border-border-strong p-5 text-center text-sm text-muted-foreground">No active teachers yet. Add one from Teachers first.</p>
  return (
    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
      {teachers.map((t) => {
        const on = selected.includes(t.id)
        return (
          <label key={t.id} className={cn("flex cursor-pointer items-center gap-3 rounded-lg border p-3 transition-colors", on ? "border-primary-border bg-primary-soft/60" : "border-border hover:bg-surface-2")}>
            <Checkbox aria-label={t.name} checked={on} onCheckedChange={(checked) => onChange(checked ? [...selected, t.id].sort() : selected.filter((id) => id !== t.id))} />
            <Avatar name={t.name} size="sm" />
            <span className="min-w-0">
              <span className="block truncate text-sm font-medium text-foreground">{t.name}</span>
              <span className="block text-caption text-muted-foreground">Teacher</span>
            </span>
          </label>
        )
      })}
    </div>
  )
}
