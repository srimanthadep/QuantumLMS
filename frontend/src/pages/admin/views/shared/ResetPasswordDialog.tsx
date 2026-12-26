import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"

/** Confirms a password reset; the new starting password then shows in SignInDetailsDialog. */
export default function ResetPasswordDialog({ name, busy, error, onClose, onConfirm }: { name: string | null; busy: boolean; error: string; onClose: () => void; onConfirm: () => void }) {
  return (
    <Dialog open={name !== null} onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Reset {name}'s password?</DialogTitle>
          <DialogDescription>They're signed out everywhere and get a new starting password, which you'll see next. They choose their own when they sign in.</DialogDescription>
        </DialogHeader>
        {error && <p role="alert" className="text-sm text-danger">{error}</p>}
        <DialogFooter>
          <Button type="button" variant="outline" disabled={busy} onClick={onClose}>Cancel</Button>
          <Button type="button" loading={busy} onClick={onConfirm}>Reset password</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
