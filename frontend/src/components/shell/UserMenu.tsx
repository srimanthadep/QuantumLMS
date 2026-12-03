import { ChevronDown, ChevronsUpDown, LogOut, RotateCcw, Settings } from "lucide-react"
import type { CurrentUser, UserRole } from "@/types"
import { Avatar } from "@/components/ui/avatar"
import { Badge } from "@/components/ui/badge"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { cn } from "@/lib/utils"
import RoleSwitcher from "./RoleSwitcher"

interface UserMenuProps {
  user: CurrentUser
  onSwitchRole: (role: UserRole) => void
  onLogout: () => void
  /** Omitted when the account has no demo data to reset. */
  onResetDemo?: () => void
  storageNote?: string
  onOpenSettings?: () => void
  /** "sidebar": a full-width row at the top of the side navigation (avatar only when `compact`). */
  variant?: "bar" | "sidebar"
  compact?: boolean
}

/** Avatar menu: identity, settings, role switcher, reset demo data, sign out. */
export default function UserMenu({ user, onSwitchRole, onLogout, onResetDemo, storageNote, onOpenSettings, variant = "bar", compact }: UserMenuProps) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        {variant === "sidebar" ? (
          <button
            type="button"
            aria-label={`Account menu for ${user.name}`}
            className={cn("flex h-10 items-center gap-2.5 rounded-xl text-left transition-colors hover:bg-foreground/[0.05]", compact ? "w-10 justify-center" : "w-full min-w-0 px-1.5")}
          >
            <Avatar src={user.avatar} name={user.name} size="sm" />
            {!compact && (
              <>
                <span className="min-w-0 flex-1 truncate text-[15px] font-medium text-foreground">{user.name}</span>
                <ChevronsUpDown className="h-4 w-4 shrink-0 text-subtle-foreground" aria-hidden="true" />
              </>
            )}
          </button>
        ) : (
        <button
          type="button"
          aria-label={`Account menu for ${user.name}`}
          className="flex h-9 items-center gap-2 rounded-md pl-1 pr-1.5 transition-colors hover:bg-surface-2 sm:pr-2"
        >
          <Avatar src={user.avatar} name={user.name} size="sm" status="online" />
          <span className="hidden min-w-0 text-left leading-tight md:block">
            <span className="block max-w-[140px] truncate text-sm font-medium text-foreground">{user.name}</span>
            <span className="block max-w-[140px] truncate text-[11px] text-subtle-foreground">{user.role}</span>
          </span>
          <ChevronDown className="hidden h-3.5 w-3.5 text-subtle-foreground md:block" aria-hidden="true" />
        </button>
        )}
      </DropdownMenuTrigger>
      <DropdownMenuContent align={variant === "sidebar" ? "start" : "end"} side={compact ? "right" : "bottom"} className="w-64">
        <div className="flex items-center gap-3 px-2 py-2">
          <Avatar src={user.avatar} name={user.name} size="md" />
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold text-foreground">{user.name}</p>
            <p className="truncate text-caption text-muted-foreground">{user.email}</p>
          </div>
        </div>
        <div className="px-2 pb-2">
          <Badge tone="primary">{user.role}</Badge>
          {user.title && <span className="ml-2 text-caption text-subtle-foreground">{user.title}</span>}
        </div>
        <DropdownMenuSeparator />
        {onOpenSettings && (
          <DropdownMenuItem onSelect={onOpenSettings}>
            <Settings /> Settings
          </DropdownMenuItem>
        )}
        <RoleSwitcher role={user.role} onSwitch={onSwitchRole} />
        {onResetDemo && (
          <DropdownMenuItem onSelect={onResetDemo}>
            <RotateCcw /> Reset demo data
          </DropdownMenuItem>
        )}
        <DropdownMenuSeparator />
        {storageNote && <DropdownMenuLabel className="normal-case tracking-normal">{storageNote}</DropdownMenuLabel>}
        <DropdownMenuItem destructive onSelect={onLogout}>
          <LogOut /> Sign out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
