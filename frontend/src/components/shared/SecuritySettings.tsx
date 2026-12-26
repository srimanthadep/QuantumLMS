import { useState } from "react"
import { useNavigate } from "react-router-dom"
import { LogOut } from "lucide-react"
import { useSession } from "@/app/session"
import ChangePasswordCard from "@/components/shared/ChangePasswordCard"
import { Button, Card, CardContent, CardHeader, CardTitle } from "@/components/ui"
import { api } from "@/lib/api"

interface SecuritySettingsProps {
  /** Shared demo accounts can't change their password or sessions. */
  isDemo: boolean
  /** Which kind of account to suggest creating instead of the demo one ("student account"). */
  ownAccountHint: string
  onToast: (m: string) => void
  onLogout?: () => void
}

/** Account security: password and signing out of devices. */
export default function SecuritySettings({ isDemo, ownAccountHint, onToast, onLogout }: SecuritySettingsProps) {
  const session = useSession()
  const navigate = useNavigate()
  const [signingOut, setSigningOut] = useState(false)

  const signOutEverywhere = async () => {
    setSigningOut(true)
    try {
      // The API ends every session and refuses tokens issued before now.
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
          This is the shared demo account, so its password and sessions can't be changed. Create your own {ownAccountHint} to try them.
        </p>
      )}

      <ChangePasswordCard disabled={isDemo} onToast={onToast} />

      <Card>
        <CardHeader className="flex-row items-center justify-between">
          <CardTitle>Where you're signed in</CardTitle>
          <Button variant="ghost" size="sm" disabled={isDemo} loading={signingOut} onClick={() => void signOutEverywhere()}>
            Sign out of all devices
          </Button>
        </CardHeader>
        <CardContent className="space-y-2">
          <p className="text-sm text-muted-foreground">Signing out of all devices ends every session of your account, this one included. You'll sign in again here.</p>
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
