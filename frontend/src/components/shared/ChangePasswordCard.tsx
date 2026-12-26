import { useState, type FormEvent } from "react"
import { KeyRound } from "lucide-react"
import { Button, Card, CardContent, CardHeader, CardTitle } from "@/components/ui"
import Field from "@/components/ui/field"
import PasswordInput from "@/components/ui/password-input"
import { changePassword, MIN_PASSWORD, passwordProblem } from "@/lib/auth"

/** Changes the signed-in person's password. Used on every portal's settings page. */
export default function ChangePasswordCard({ disabled, onToast }: { disabled?: boolean; onToast: (m: string) => void }) {
  const [old, setOld] = useState("")
  const [next, setNext] = useState("")
  const [repeat, setRepeat] = useState("")
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    const problem = passwordProblem(next, repeat, old)
    setError(problem)
    if (problem) return
    setSaving(true)
    try {
      await changePassword(old, next)
      setOld("")
      setNext("")
      setRepeat("")
      onToast("Password changed")
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't change your password.")
    } finally {
      setSaving(false)
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <KeyRound className="h-4 w-4 text-primary-text" aria-hidden="true" /> Change password
        </CardTitle>
      </CardHeader>
      <CardContent>
        <form onSubmit={submit}>
          <fieldset disabled={disabled || saving} className="grid max-w-md gap-4">
            <Field label="Current password"><PasswordInput required autoComplete="current-password" value={old} onChange={(e) => setOld(e.target.value)} /></Field>
            <Field label="New password" hint={`At least ${MIN_PASSWORD} characters.`}><PasswordInput required autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} /></Field>
            <Field label="Repeat new password" error={error}><PasswordInput required autoComplete="new-password" value={repeat} onChange={(e) => setRepeat(e.target.value)} /></Field>
            <Button type="submit" className="justify-self-start" loading={saving}>Change password</Button>
          </fieldset>
        </form>
      </CardContent>
    </Card>
  )
}
