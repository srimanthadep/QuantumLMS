import { motion } from "framer-motion"
import { MoreHorizontal, type LucideIcon } from "lucide-react"
import { cn } from "@/lib/utils"
import type { ShellNavItem } from "./navConfig"

interface MobileDockProps {
  items: ShellNavItem[]
  activeId?: string
  onNavigate: (id: string) => void
  /** Opens the full navigation sheet with every page. */
  onOpenMore: () => void
  badges?: Record<string, number | string | undefined>
}

const MAX_TABS = 5

function DockTab({
  id,
  icon: Icon,
  label,
  active,
  badge,
  onClick,
}: {
  id: string
  icon: LucideIcon
  label: string
  active: boolean
  badge?: number | string
  onClick: () => void
}) {
  return (
    <li className="min-w-0 flex-1">
      <button
        type="button"
        data-nav={id}
        onClick={onClick}
        aria-current={active ? "page" : undefined}
        className={cn(
          "relative flex h-[calc(var(--shell-dock-h)-0.5rem)] w-full flex-col items-center justify-center gap-0.5 rounded-[10px] px-1 text-[10.5px] font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-primary/40",
          active ? "font-semibold text-primary-foreground [text-shadow:0_1px_1px_rgba(0,0,0,0.16)]" : "text-muted-foreground active:bg-surface-2",
        )}
      >
        {active && (
          <motion.span
            layoutId="shell-nav-dock"
            transition={{ type: "spring", stiffness: 400, damping: 32 }}
            aria-hidden="true"
            // Same look as the active sidebar item (the .kumo-btn primary gradient).
            className="absolute inset-0 z-0 rounded-[10px] bg-[linear-gradient(to_bottom,var(--btn-grad-start),var(--btn-grad-end))] shadow-[0_0_0_1px_var(--btn-ring),0_1px_2px_rgba(0,0,0,0.06),inset_0_1px_0_0_var(--btn-bg)]"
          />
        )}
        <span className="relative z-10">
          <Icon className="h-5 w-5" aria-hidden="true" />
          {badge !== undefined && badge !== 0 && (
            <span className="absolute -right-2 -top-1.5 min-w-4 rounded-full bg-danger px-1 text-center text-[9px] font-semibold leading-4 tabular-nums text-white ring-2 ring-surface">
              {badge}
            </span>
          )}
        </span>
        <span className="relative z-10 max-w-full truncate leading-tight">{label}</span>
      </button>
    </li>
  )
}

/** Bottom tab bar for phones and tablets (below lg, where the sidebar is hidden): the first main pages, then "More" for the rest. */
export default function MobileDock({ items, activeId, onNavigate, onOpenMore, badges }: MobileDockProps) {
  const fitsAll = items.length <= MAX_TABS
  const main = items.filter((i) => i.section === "main")
  const tabs = fitsAll ? items : main.slice(0, MAX_TABS - 1)
  const moreActive = !fitsAll && !tabs.some((t) => t.id === activeId)
  const moreBadge = fitsAll ? undefined : items.filter((i) => !tabs.includes(i)).some((i) => badges?.[i.id]) ? "•" : undefined

  return (
    <nav
      aria-label="Primary"
      className="shell-dock shrink-0 border-t border-border bg-surface/95 px-1.5 pb-[env(safe-area-inset-bottom)] backdrop-blur-md lg:hidden"
    >
      <ul className="flex h-[var(--shell-dock-h)] items-center gap-1">
        {tabs.map((item) => (
          <DockTab key={item.id} id={item.id} icon={item.icon} label={item.label} active={activeId === item.id} badge={badges?.[item.id]} onClick={() => onNavigate(item.id)} />
        ))}
        {!fitsAll && <DockTab id="more" icon={MoreHorizontal} label="More" active={moreActive} badge={moreBadge} onClick={onOpenMore} />}
      </ul>
    </nav>
  )
}
