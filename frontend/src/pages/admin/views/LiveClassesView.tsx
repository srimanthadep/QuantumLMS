import { useDeferredValue, useEffect, useState, type FormEvent } from "react"
import { useNavigate } from "react-router-dom"
import { Search, Video, X } from "lucide-react"
import type { DatedSession } from "@/components/live/LiveSessionsPanel"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { DatePicker, TimePicker } from "@/components/ui/date-picker"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import Field from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { SegmentedControl } from "@/components/ui/tabs"
import type { useAdminStore } from "@/data/adminStore"
import { api } from "@/lib/api"
import { CAMPUS_TZ, dayInZone, zoneLabel } from "@/lib/utils"
import BatchSessionsPanel from "./batches/sessions/BatchSessionsPanel"
import { InlineAlert } from "./batches/parts"

type Store = Pick<ReturnType<typeof useAdminStore>, "batches" | "fetchCandidates">
type Person = { id: string; name: string; email: string }
interface Audience {
  batches: string[]
  students: Person[]
}
const NOBODY: Audience = { batches: [], students: [] }
const toBody = (a: Audience) => ({ batch_ids: a.batches, student_ids: a.students.map((s) => s.id) })
const message = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong. Please try again.")

const LIST = "max-h-40 divide-y divide-border overflow-y-auto rounded-lg border border-border"
const ROW = "flex cursor-pointer items-center gap-3 px-3 py-2 text-sm hover:bg-surface-2"

/** Who gets invited: whole batches, single students, or both. */
function AudiencePicker({ store, value, onChange }: { store: Store; value: Audience; onChange: (a: Audience) => void }) {
  const { fetchCandidates } = store
  const batches = store.batches.filter((b) => b.status === "Active" || b.status === "Upcoming")
  const [search, setSearch] = useState("")
  const query = useDeferredValue(search).trim().slice(0, 200)
  const [found, setFound] = useState<Person[] | null>(null)
  const [error, setError] = useState("")
  useEffect(() => {
    let active = true
    fetchCandidates("", query, 20)
      .then((r) => { if (active) { setFound(r.students); setError("") } })
      .catch((e) => { if (active) setError(message(e)) })
    return () => { active = false }
  }, [fetchCandidates, query])
  const toggle = (p: Person) => onChange({ ...value, students: value.students.some((s) => s.id === p.id) ? value.students.filter((s) => s.id !== p.id) : [...value.students, { id: p.id, name: p.name, email: p.email }] })

  return (
    <div className="space-y-4">
      <div className="space-y-1.5">
        <p className="text-xs font-semibold text-foreground">Batches</p>
        {batches.length ? (
          <ul className={LIST}>
            {batches.map((b) => (
              <li key={b.id}>
                <label className={ROW}>
                  <Checkbox aria-label={b.name} checked={value.batches.includes(b.id)} onCheckedChange={(on) => onChange({ ...value, batches: on ? [...value.batches, b.id] : value.batches.filter((id) => id !== b.id) })} />
                  <span className="min-w-0 flex-1 truncate font-medium text-foreground">{b.name}</span>
                  <span className="shrink-0 text-caption tabular-nums text-muted-foreground">{b.enrolledSeats} {b.enrolledSeats === 1 ? "learner" : "learners"}</span>
                </label>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-caption text-muted-foreground">No current batches.</p>
        )}
      </div>
      <div className="space-y-1.5">
        <p className="text-xs font-semibold text-foreground">Students</p>
        <Input aria-label="Search students" leading={<Search className="h-3.5 w-3.5" aria-hidden="true" />} placeholder="Search name or email" value={search} onChange={(e) => setSearch(e.target.value)} />
        {value.students.length > 0 && (
          <ul aria-label="Chosen students" className="flex flex-wrap gap-1.5">
            {value.students.map((s) => (
              <li key={s.id}>
                <Badge tone="primary" className="gap-1">
                  {s.name}
                  <button type="button" aria-label={`Remove ${s.name}`} onClick={() => toggle(s)}><X className="h-3 w-3" /></button>
                </Badge>
              </li>
            ))}
          </ul>
        )}
        {error && <InlineAlert tone="danger">{error}</InlineAlert>}
        {found?.length ? (
          <ul className={LIST}>
            {found.map((s) => (
              <li key={s.id}>
                <label className={ROW}>
                  <Checkbox aria-label={`Invite ${s.name}`} checked={value.students.some((x) => x.id === s.id)} onCheckedChange={() => toggle(s)} />
                  <span className="min-w-0">
                    <span className="block truncate font-medium text-foreground">{s.name}</span>
                    <span className="block truncate text-caption text-muted-foreground">{s.email}</span>
                  </span>
                </label>
              </li>
            ))}
          </ul>
        ) : (
          !error && <p className="text-caption text-muted-foreground">{found ? "No students found." : "Loading students…"}</p>
        )}
      </div>
    </div>
  )
}

function NewClassDialog({ store, onClose, onSaved }: { store: Store; onClose: () => void; onSaved: () => void }) {
  const navigate = useNavigate()
  const [title, setTitle] = useState("")
  const [when, setWhen] = useState<"now" | "later">("now")
  const [date, setDate] = useState("")
  const [time, setTime] = useState("")
  const [minutes, setMinutes] = useState("60")
  const [audience, setAudience] = useState(NOBODY)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    const length = Number(minutes)
    if (title.trim().length < 3) return setError("Give the class a title of at least 3 characters.")
    if (when === "later" && (!date || !time)) return setError("Choose a date and a time.")
    if (!Number.isInteger(length) || length < 5 || length > 720) return setError("Length must be 5 to 720 minutes.")
    if (!audience.batches.length && !audience.students.length) return setError("Choose at least one batch or student.")
    setSaving(true)
    setError("")
    try {
      const r = await api.post<{ id: string }>("/sessions/meetings", { title: title.trim(), duration_minutes: length, timezone: CAMPUS_TZ, ...toBody(audience), ...(when === "later" ? { date, local_start: time } : {}) })
      onSaved()
      onClose()
      if (when === "now") navigate(`/live/${r.id}`)
    } catch (err) {
      setError(message(err))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !saving && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>New live class</DialogTitle>
          <DialogDescription>Everyone you choose gets an email with the join link.</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-4">
          <fieldset disabled={saving} className="min-w-0 space-y-4">
            <Field label="Title" required>
              <Input autoFocus maxLength={200} placeholder="e.g. Doubt clearing session" value={title} onChange={(e) => setTitle(e.target.value)} />
            </Field>
            <SegmentedControl aria-label="When" block value={when} onChange={setWhen} options={[{ value: "now" as const, label: "Start now" }, { value: "later" as const, label: "Pick a day" }]} />
            <div className="grid gap-4 sm:grid-cols-3">
              {when === "later" && (
                <>
                  <Field label="Date" required>
                    <DatePicker value={date} min={dayInZone(new Date().toISOString())} onChange={setDate} placeholder="Date" clearable={false} />
                  </Field>
                  <Field label="Time" required hint={zoneLabel(CAMPUS_TZ)}>
                    <TimePicker value={time} onChange={setTime} placeholder="Time" clearable={false} />
                  </Field>
                </>
              )}
              <Field label="Minutes" required>
                <Input type="number" min={5} max={720} value={minutes} onChange={(e) => setMinutes(e.target.value)} />
              </Field>
            </div>
            <AudiencePicker store={store} value={audience} onChange={setAudience} />
          </fieldset>
          {error && <InlineAlert tone="danger">{error}</InlineAlert>}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={saving} onClick={onClose}>Cancel</Button>
            <Button type="submit" loading={saving} leftIcon={<Video aria-hidden="true" />}>{when === "now" ? "Start and invite" : "Schedule and invite"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function InviteDialog({ store, session, onClose, onSaved }: { store: Store; session: DatedSession; onClose: () => void; onSaved: () => void }) {
  const [people, setPeople] = useState<(Person & { role: string })[] | null>(null)
  const [audience, setAudience] = useState(NOBODY)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")
  useEffect(() => {
    let active = true
    api.get<{ people: NonNullable<typeof people> }>(`/sessions/${session.id}/invites`, { bypassCache: true })
      .then((r) => { if (active) setPeople(r.people) })
      .catch((e) => { if (active) setError(message(e)) })
    return () => { active = false }
  }, [session.id])
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setSaving(true)
    setError("")
    try {
      await api.post(`/sessions/${session.id}/invites`, toBody(audience))
      onSaved()
      onClose()
    } catch (err) {
      setError(message(err))
      setSaving(false)
    }
  }
  return (
    <Dialog open onOpenChange={(open) => !open && !saving && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Invited people</DialogTitle>
          <DialogDescription>{session.title}</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-4">
          <ul aria-label="Already invited" className={LIST}>
            {people?.map((p) => (
              <li key={p.id} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
                <span className="min-w-0 truncate text-foreground">{p.name}</span>
                <span className="shrink-0 text-caption text-muted-foreground">{p.role}</span>
              </li>
            )) ?? <li className="px-3 py-2 text-caption text-muted-foreground">Loading…</li>}
          </ul>
          <p className="text-sm font-semibold text-foreground">Invite more</p>
          <AudiencePicker store={store} value={audience} onChange={setAudience} />
          {error && <InlineAlert tone="danger">{error}</InlineAlert>}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={saving} onClick={onClose}>Close</Button>
            <Button type="submit" loading={saving} disabled={!audience.batches.length && !audience.students.length}>Send invites</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

/** Classes an administrator starts or schedules for any batches and students, on any day. */
export default function LiveClassesView({ store }: { store: Store }) {
  const [creating, setCreating] = useState(false)
  const [inviting, setInviting] = useState<DatedSession | null>(null)
  const [version, setVersion] = useState(0)
  const saved = () => setVersion((v) => v + 1)
  return (
    <>
      <BatchSessionsPanel title="Live classes" description="Start a class now or on any day, and invite batches or single students by email." meetings={{ onNew: () => setCreating(true), onInvite: setInviting, version }} />
      {creating && <NewClassDialog store={store} onClose={() => setCreating(false)} onSaved={saved} />}
      {inviting && <InviteDialog store={store} session={inviting} onClose={() => setInviting(null)} onSaved={saved} />}
    </>
  )
}
