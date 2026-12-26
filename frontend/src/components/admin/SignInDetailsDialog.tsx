import CopyButton from "@/components/student/CopyButton"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"

export interface SignInDetails {
  username: string
  password: string
}

/** Shown once, right after an account is created or its password is reset. */
export default function SignInDetailsDialog({ details, onClose }: { details: SignInDetails | null; onClose: () => void }) {
  return (
    <Dialog open={Boolean(details)} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Sign-in details</DialogTitle>
          <DialogDescription>Give these to the person. They choose their own password when they first sign in, and you won't see this one again.</DialogDescription>
        </DialogHeader>
        {details && (
          <dl className="divide-y divide-border rounded-lg border border-border">
            {[["Username", details.username], ["Starting password", details.password]].map(([label, value]) => (
              <div key={label} className="flex items-center justify-between gap-3 px-3 py-2.5">
                <div className="min-w-0">
                  <dt className="text-caption text-muted-foreground">{label}</dt>
                  <dd className="truncate font-mono text-sm text-foreground">{value}</dd>
                </div>
                <CopyButton text={value} size="icon-sm" aria-label={`Copy ${label.toLowerCase()}`} />
              </div>
            ))}
          </dl>
        )}
        <DialogFooter>
          <Button type="button" onClick={onClose}>Done</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
