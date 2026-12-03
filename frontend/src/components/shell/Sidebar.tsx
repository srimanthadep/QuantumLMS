import type { ReactElement, ReactNode } from "react"
import { motion } from "framer-motion"
import { PanelLeft, Search } from "lucide-react"
import type { UserRole } from "@/types"
import { cn } from "@/lib/utils"
import { Tooltip } from "@/components/ui/tooltip"
import type { ShellNavItem } from "./navConfig"
import { ROLE_WORKSPACE } from "./navConfig"

export interface SidebarProps {
  role: UserRole
  items: ShellNavItem[]
  activeId?: string
  onNavigate: (id: string) => void
  collapsed?: boolean
  onToggleCollapse?: () => void
  /** Opens the command palette from the Quick Search pill. */
  onOpenSearch?: () => void
  /** The signed-in user's menu, shown at the top. */
  account?: ReactNode
  badges?: Record<string, number | string | undefined>
  /** Layout id namespace so desktop and mobile indicators don't fight. */
  instance?: "desktop" | "mobile"
  className?: string
}

const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform)

export function Brand({ role, compact }: { role: UserRole; compact?: boolean }) {
  return (
    <div className={cn("flex min-w-0 items-center gap-2.5", compact && "justify-center")}>
      <img src="/assets/logo.png" alt="" className="h-7 w-7 shrink-0 object-contain" />
      {!compact && (
        <div className="min-w-0 leading-tight">
          <p className="truncate text-sm font-semibold text-foreground">Quantum School of AI</p>
          <p className="truncate text-[11px] text-subtle-foreground">{ROLE_WORKSPACE[role]}</p>
        </div>
      )}
      <span className="sr-only">Quantum School of AI</span>
    </div>
  )
}

/** Shows a tooltip with the label when the rail hides it. */
function RailTip({ show, label, children }: { show: boolean; label: string; children: ReactElement }) {
  return show ? (
    <Tooltip content={label} side="right">
      {children}
    </Tooltip>
  ) : (
    children
  )
}

function NavButton({
  item,
  active,
  collapsed,
  badge,
  onClick,
  layoutId,
}: {
  item: ShellNavItem
  active: boolean
  collapsed: boolean
  badge?: number | string
  onClick: () => void
  layoutId: string
}) {
  const Icon = item.icon
  const hasBadge = badge !== undefined && badge !== 0
  return (
    <RailTip show={collapsed} label={item.label}>
      <button
        type="button"
        onClick={onClick}
        aria-current={active ? "page" : undefined}
        aria-label={collapsed ? item.label : undefined}
        className={cn(
          "group relative flex h-10 w-full items-center gap-3 rounded-xl px-3 text-sm font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-primary/40",
          collapsed && "mx-auto w-10 justify-center px-0",
          active ? "text-primary-foreground" : "text-muted-foreground hover:bg-foreground/[0.05] hover:text-foreground",
        )}
      >
        {active && (
          <motion.span
            layoutId={layoutId}
            transition={{ type: "spring", stiffness: 400, damping: 32 }}
            aria-hidden="true"
            className="absolute inset-0 z-0 rounded-xl bg-[linear-gradient(to_bottom,var(--btn-grad-start),var(--btn-grad-end))] shadow-[0_1px_2px_rgb(0_0_0/0.14),inset_0_1px_0_rgb(255_255_255/0.2)] ring-1 ring-[var(--btn-ring)]"
          />
        )}
        <Icon className="relative z-10 h-[18px] w-[18px] shrink-0" aria-hidden="true" />
        {!collapsed && <span className="relative z-10 min-w-0 flex-1 truncate text-left">{item.label}</span>}
        {hasBadge &&
          (collapsed ? (
            <span className={cn("absolute right-1 top-1 z-10 h-2 w-2 rounded-full ring-2 ring-surface-2", active ? "bg-primary-foreground" : "bg-primary")} />
          ) : (
            <span
              className={cn(
                "relative z-10 rounded-md px-1.5 text-xs font-medium leading-5 tabular-nums",
                active ? "bg-white/20 text-primary-foreground" : "bg-foreground/[0.06] text-muted-foreground",
              )}
            >
              {badge}
            </span>
          ))}
      </button>
    </RailTip>
  )
}

/** Role navigation in an inset panel: account and collapse toggle, Quick Search, the pages, then secondary pages and the brand. */
export default function Sidebar({
  role,
  items,
  activeId,
  onNavigate,
  collapsed = false,
  onToggleCollapse,
  onOpenSearch,
  account,
  badges,
  instance = "desktop",
  className,
}: SidebarProps) {
  const main = items.filter((item) => item.section === "main")
  const secondary = items.filter((item) => item.section === "secondary")
  const layoutId = `shell-nav-${instance}`
  const list = (group: ShellNavItem[]) => (
    <ul className="flex flex-col gap-0.5">
      {group.map((item) => (
        <li key={item.id}>
          <NavButton item={item} active={activeId === item.id} collapsed={collapsed} badge={badges?.[item.id]} onClick={() => onNavigate(item.id)} layoutId={layoutId} />
        </li>
      ))}
    </ul>
  )
  const toggle = onToggleCollapse && (
    <RailTip show={collapsed} label="Expand sidebar">
      <button
        type="button"
        onClick={onToggleCollapse}
        aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
        aria-pressed={collapsed}
        className="grid h-10 w-10 shrink-0 place-items-center rounded-xl text-muted-foreground transition-colors hover:bg-foreground/[0.05] hover:text-foreground"
      >
        <PanelLeft className="h-[18px] w-[18px]" aria-hidden="true" />
      </button>
    </RailTip>
  )

  return (
    <nav
      aria-label="Primary"
      className={cn(
        "flex h-full flex-col gap-3 overflow-y-auto p-2.5",
        instance === "desktop" && "rounded-[22px] border border-border bg-surface-2 shadow-2xs",
        collapsed && "items-center",
        className,
      )}
    >
      {collapsed ? (
        <div className="flex flex-col items-center gap-2">
          {toggle}
          {account}
        </div>
      ) : (
        <div className={cn("flex items-center gap-1", instance === "mobile" && "pr-9")}>
          <div className="min-w-0 flex-1">{account ?? <Brand role={role} />}</div>
          {toggle}
        </div>
      )}

      {onOpenSearch && (
        <RailTip show={collapsed} label="Quick Search">
          <button
            type="button"
            onClick={onOpenSearch}
            aria-label="Quick Search"
            aria-keyshortcuts={isMac ? "Meta+K" : "Control+K"}
            className={cn(
              "flex h-10 shrink-0 items-center gap-2.5 rounded-full bg-foreground/[0.05] text-sm text-muted-foreground transition-colors hover:bg-foreground/[0.08] hover:text-foreground",
              collapsed ? "w-10 justify-center" : "w-full pl-3 pr-2",
            )}
          >
            <Search className="h-[18px] w-[18px] shrink-0" aria-hidden="true" />
            {!collapsed && (
              <>
                <span className="flex-1 text-left">Quick Search</span>
                <kbd className="rounded-md bg-foreground/[0.07] px-1.5 font-sans text-[11px] font-semibold leading-5 text-muted-foreground">{isMac ? "⌘K" : "Ctrl K"}</kbd>
              </>
            )}
          </button>
        </RailTip>
      )}

      {list(main)}

      <div className={cn("mt-auto flex flex-col gap-3", collapsed && "items-center")}>
        {secondary.length > 0 && list(secondary)}
        {account && (
          <div className={cn("rounded-2xl bg-surface-3 shadow-2xs ring-1 ring-border", collapsed ? "grid h-10 w-10 place-items-center" : "px-2.5 py-2")}>
            <Brand role={role} compact={collapsed} />
          </div>
        )}
      </div>
    </nav>
  )
}
