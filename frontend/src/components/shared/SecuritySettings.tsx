import { useState } from "react"
import { useNavigate } from "react-router-dom"
import { useClerk, useSessionList } from "@clerk/react"
import { KeyRound, Laptop, LogOut, ShieldCheck } from "lucide-react"
import { useSession } from "@/app/session"
import { Badge, Button, Card, CardContent, CardHeader, CardTitle } from "@/components/ui"
import { api } from "@/lib/api"

interface SecuritySettingsProps {
  /** Shared demo accounts can't change their password, two-factor settings or sessions. */
  isDemo: boolean
  /** Which kind of account to suggest creating instead of the demo one ("student account"). */
  ownAccountHint: string
  onToast: (m: string) => void
  onLogout?: () => void
}

/** Account security, run by Clerk: password, two-step verification, connected accounts and devices. */
export default function SecuritySettings({ isDemo, ownAccountHint, onToast, onLogout }: SecuritySettingsProps) {
  const clerk = useClerk()
  const { sessions } = useSessionList()
  const session = useSession()
  const navigate = useNavigate()
  const [signingOut, setSigningOut] = useState(false)

  const signOutEverywhere = async () => {
    setSigningOut(true)
    try {
      // The API ends every Clerk session and refuses tokens issued before now.
      await api.post("/me/sign-out-everywhere", {}, "Couldn't sign out of all devices.")
      session.logout()
      navigate("/auth", { replace: true })
    } catch (e) {
      onToast(e instanceof Error ? e.message : "Couldn't sign out of all devices.")
    } finally {
      setSigningOut(false)
    }
  }

  return (
    <div className="space-y-5">
      {isDemo && (
        <p className="rounded-lg border border-warning/30 bg-warning-soft px-4 py-3 text-sm text-foreground">
          This is the shared demo account, so its password, two-step verification and sessions can't be changed. Create your own {ownAccountHint} to try them.
        </p>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-primary-text" aria-hidden="true" /> Password and two-step verification
          </CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm text-muted-foreground">Change your password, add an authenticator app or passkey, and manage your email addresses and connected accounts.</p>
          <Button className="shrink-0" leftIcon={<KeyRound aria-hidden="true" />} disabled={isDemo} onClick={() => clerk.openUserProfile()}>
            Manage security
          </Button>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex-row items-center justify-between">
          <CardTitle>Where you're signed in</CardTitle>
          <Button variant="ghost" size="sm" disabled={isDemo} loading={signingOut} onClick={() => void signOutEverywhere()}>
            Sign out of all devices
          </Button>
        </CardHeader>
        <CardContent className="space-y-2">
          {(sessions ?? []).map((s) => (
            <div key={s.id} className="flex items-center gap-3 rounded-lg border border-border px-3 py-2.5">
              <Laptop className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium text-foreground">This browser</p>
                <p className="text-caption text-muted-foreground">Last active {s.lastActiveAt.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}</p>
              </div>
              {s.id === clerk.session?.id && (
                <Badge tone="success" size="sm">
                  Current
                </Badge>
              )}
            </div>
          ))}
          <p className="px-1 pt-1 text-caption text-muted-foreground">Signing out of all devices ends every session of your account, this one included. You'll sign in again here.</p>
        </CardContent>
      </Card>

      {onLogout && (
        <Card className="border-danger/30">
          <CardContent className="flex flex-col gap-3 pt-5 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="text-sm font-medium text-foreground">Sign out</p>
              <p className="text-caption text-muted-foreground">End your session on this device.</p>
            </div>
            <Button variant="danger" leftIcon={<LogOut aria-hidden="true" />} onClick={onLogout}>
              Sign out
            </Button>
          </CardContent>
        </Card>
      )}
    </div>
  )
}
