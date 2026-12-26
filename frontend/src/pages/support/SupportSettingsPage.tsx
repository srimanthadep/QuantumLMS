import { useEffect, useState } from "react"
import { Save } from "lucide-react"
import { Button, Card, CardContent, CardDescription, CardHeader, CardTitle, Field, Input, PageHeader, Switch, Textarea } from "@/components/ui"
import ChangePasswordCard from "@/components/shared/ChangePasswordCard"
import { loadSettings, saveSettings, type SupportSettings } from "./deskApi"

interface SupportSettingsPageProps {
  onToast?: (msg: string) => void
}

/** Desk settings, saved on the server: learners see the hours and email, and the chat uses the automatic messages. */
export default function SupportSettingsPage({ onToast }: SupportSettingsPageProps) {
  const [values, setValues] = useState<SupportSettings | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const set = <K extends keyof SupportSettings>(key: K, value: SupportSettings[K]) => setValues((v) => (v ? { ...v, [key]: value } : v))

  useEffect(() => {
    loadSettings()
      .then(setValues)
      .catch((e: Error) => setError(e.message))
  }, [])

  const save = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!values || saving) return
    setSaving(true)
    setError(null)
    try {
      setValues(await saveSettings(values))
      onToast?.("Support settings saved.")
    } catch (err) {
      setError(err instanceof Error ? err.message : "The settings couldn't be saved.")
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Settings"
        description="Opening hours, live chat, response targets and the automatic chat replies."
        breadcrumb={[{ label: "Support", href: "/support" }, { label: "Settings" }]}
      />

      {!values ? (
        <p className={error ? "text-sm text-danger" : "text-sm text-muted-foreground"}>{error ?? "Loading settings…"}</p>
      ) : (
        <form onSubmit={save} className="max-w-2xl space-y-6">
          {error && (
            <div role="alert" className="rounded-lg border border-danger/25 bg-danger-soft px-3 py-2 text-xs text-danger">
              {error}
            </div>
          )}

          <Card>
            <CardHeader className="border-b border-border pb-3">
              <CardTitle className="text-base">Desk</CardTitle>
              <CardDescription>Learners see the name, email and hours on their Help page.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4 pt-4">
              <Field label="Desk name" id="s-name">
                <Input value={values.desk_name} maxLength={120} onChange={(e) => set("desk_name", e.target.value)} />
              </Field>
              <Field label="Contact email" id="s-email">
                <Input type="email" value={values.contact_email} maxLength={200} onChange={(e) => set("contact_email", e.target.value)} />
              </Field>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <Field label="Opens" id="s-open">
                  <Input type="time" value={values.opens_at} onChange={(e) => set("opens_at", e.target.value)} />
                </Field>
                <Field label="Closes" id="s-close">
                  <Input type="time" value={values.closes_at} onChange={(e) => set("closes_at", e.target.value)} />
                </Field>
                <Field label="Timezone" id="s-tz" hint="For example Asia/Kolkata">
                  <Input value={values.timezone} maxLength={60} onChange={(e) => set("timezone", e.target.value)} />
                </Field>
              </div>
              <div className="flex items-center justify-between gap-4 rounded-md border border-border p-3">
                <div>
                  <p className="text-xs font-semibold text-foreground">Live chat</p>
                  <p className="text-xs text-muted-foreground">When off, learners can't start a chat and are pointed to tickets.</p>
                </div>
                <Switch checked={values.live_chat_enabled} onCheckedChange={(v) => set("live_chat_enabled", v)} aria-label="Live chat" />
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="border-b border-border pb-3">
              <CardTitle className="text-base">Response targets</CardTitle>
              <CardDescription>The dashboard compares the average first response with these.</CardDescription>
            </CardHeader>
            <CardContent className="grid grid-cols-1 gap-4 pt-4 sm:grid-cols-2">
              <Field label="Urgent tickets (minutes)" id="s-urgent">
                <Input type="number" min={1} max={1440} value={values.urgent_target_minutes} onChange={(e) => set("urgent_target_minutes", Number(e.target.value))} />
              </Field>
              <Field label="High-priority tickets (hours)" id="s-high">
                <Input type="number" min={1} max={168} value={values.high_target_hours} onChange={(e) => set("high_target_hours", Number(e.target.value))} />
              </Field>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="border-b border-border pb-3">
              <CardTitle className="text-base">Automatic chat replies</CardTitle>
              <CardDescription>Sent once when a learner starts a new chat. {"{student_name}"} becomes their first name; leave empty to send nothing.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4 pt-4">
              <Field label="During opening hours" id="s-welcome">
                <Textarea rows={3} maxLength={1000} value={values.welcome_message} onChange={(e) => set("welcome_message", e.target.value)} />
              </Field>
              <Field label="Outside opening hours" id="s-away">
                <Textarea rows={3} maxLength={1000} value={values.away_message} onChange={(e) => set("away_message", e.target.value)} />
              </Field>
            </CardContent>
          </Card>

          <div className="flex justify-end">
            <Button type="submit" loading={saving} leftIcon={<Save aria-hidden="true" />}>
              Save settings
            </Button>
          </div>
        </form>
      )}
      <div className="max-w-2xl"><ChangePasswordCard onToast={(m) => onToast?.(m)} /></div>
    </div>
  )
}
