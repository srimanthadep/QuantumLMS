import { ChevronDown, LogOut, RotateCcw, Settings } from "lucide-react"
import type { CurrentUser } from "@/types"
import { Avatar } from "@/components/ui/avatar"
import { Badge } from "@/components/ui/badge"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"

interface UserMenuProps {
  user: CurrentUser
  onLogout: () => void
  /** Omitted when the account has no demo data to reset. */
  onResetDemo?: () => void
  /** Shared demo accounts only. */
  storageNote?: string
  onOpenSettings?: () => void
}

const itemClasses = "h-9 gap-2.5 px-2.5 font-medium text-muted-foreground data-[highlighted]:text-foreground data-[highlighted]:[&_svg]:text-current"

/** Account menu: who is signed in, settings, reset demo data, sign out. */
export default function UserMenu({ user, onLogout, onResetDemo, storageNote, onOpenSettings }: UserMenuProps) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={`Account menu for ${user.name}`}
          className="group flex h-9 w-9 items-center justify-center gap-2 rounded-md border border-border bg-surface text-muted-foreground transition-colors hover:bg-surface-2 hover:text-foreground data-[state=open]:bg-surface-2 data-[state=open]:text-foreground md:w-auto md:pl-1.5 md:pr-2.5"
        >
          <Avatar src={user.avatar} name={user.name} size="xs" />
          <span className="hidden max-w-[140px] truncate text-sm font-medium text-foreground md:block">{user.name}</span>
          <ChevronDown className="hidden h-3.5 w-3.5 transition-transform duration-150 group-data-[state=open]:rotate-180 md:block" aria-hidden="true" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-64 p-1.5">
        <div className="px-2.5 pb-2.5 pt-2">
          <div className="flex items-center justify-between gap-3">
            <p className="truncate text-sm font-semibold text-foreground">{user.name}</p>
            <Badge tone="primary" className="shrink-0">{user.role}</Badge>
          </div>
          <p className="mt-0.5 truncate text-caption text-muted-foreground" title={user.email}>{user.email}</p>
          {storageNote && <p className="mt-2 text-caption text-subtle-foreground">{storageNote}</p>}
        </div>
        <DropdownMenuSeparator className="-mx-1.5 mb-1.5 mt-0" />
        {onOpenSettings && (
          <DropdownMenuItem className={itemClasses} onSelect={onOpenSettings}>
            <Settings /> Settings
          </DropdownMenuItem>
        )}
        {onResetDemo && (
          <DropdownMenuItem className={itemClasses} onSelect={onResetDemo}>
            <RotateCcw /> Reset demo data
          </DropdownMenuItem>
        )}
        <DropdownMenuItem className={`${itemClasses} data-[highlighted]:bg-danger-soft data-[highlighted]:text-danger`} onSelect={onLogout}>
          <LogOut /> Sign out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
