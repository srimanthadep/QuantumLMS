import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react"
import { useNavigate } from "react-router-dom"
import type { UserRole } from "@/types"
import { useSession } from "@/app/session"
import useRoleSwitch from "@/app/useRoleSwitch"
import { useToast } from "@/components/ui/toast"
import { TooltipProvider } from "@/components/ui/tooltip"
import { cn } from "@/lib/utils"
import { isDemoStudentEmail, isDemoEvaluatorEmail } from "@/lib/api"
import CloverAssistantButton from "./CloverAssistantButton"
import UploadTray from "./UploadTray"
import { useAiAssistant } from "./AiAssistantDialog"
import CommandPalette from "./CommandPalette"
import MobileNav from "./MobileNav"
import Sidebar from "./Sidebar"
import TopBar from "./TopBar"
import UserMenu from "./UserMenu"
import { NAV } from "./navConfig"
import type { NotificationSource } from "./NotificationsMenu"

const COLLAPSE_KEY = "quantum_shell_collapsed"

export interface AppShellProps {
  role: UserRole
  /** Id of the active nav item (see navConfig). */
  activeId?: string
  /** Called with a nav item id; the portal routes or switches tabs. */
  onNavigate: (id: string) => void
  children: ReactNode
  /** Only show these nav ids (for portals whose remaining pages arrive in later phases). */
  availableIds?: string[]
  badges?: Record<string, number | string | undefined>
  notifications?: NotificationSource
  /** Override the content wrapper (default: centered, padded, max 1440px). */
  contentClassName?: string
  /** Optional top-bar slot. */
  topBarSlot?: ReactNode
}

function readCollapsed() {
  try {
    return localStorage.getItem(COLLAPSE_KEY) === "1"
  } catch {
    return false
  }
}

/**
 * The one app frame for every portal: skip link, sidebar (collapsible rail on
 * desktop, sheet on mobile), sticky top bar, fixed lower-right Clover assistant, <main id="main"> and ⌘K palette.
 */
export default function AppShell({
  role,
  activeId,
  onNavigate,
  children,
  availableIds,
  badges,
  notifications,
  contentClassName,
  topBarSlot,
}: AppShellProps) {
  const session = useSession()
  const navigate = useNavigate()
  const toast = useToast()
  const ai = useAiAssistant()
  const [collapsed, setCollapsed] = useState(readCollapsed)
  const [mobileOpen, setMobileOpen] = useState(false)
  const [paletteOpen, setPaletteOpen] = useState(false)

  const items = useMemo(() => NAV[role].filter((i) => !availableIds || availableIds.includes(i.id)), [role, availableIds])

  const toggleCollapsed = () =>
    setCollapsed((c) => {
      try {
        localStorage.setItem(COLLAPSE_KEY, c ? "0" : "1")
      } catch {
        // ignore
      }
      return !c
    })

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault()
        setPaletteOpen((o) => !o)
      }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [])

  const switchRole = useRoleSwitch()
  const logout = useCallback(() => {
    session.logout()
    navigate("/auth")
    toast.show("You have been signed out.")
  }, [navigate, session, toast])

  // Every portal keeps its data on the server; only the shared demo student and evaluator accounts have demo data to restore.
  const hasAccount = role === "Student" || role === "Evaluator"
  const canReset = role === "Student" ? isDemoStudentEmail(session.user.email) : role === "Evaluator" && isDemoEvaluatorEmail(session.user.email)
  const resetDemo = useCallback(() => {
    toast.show("Restoring the demo account's data…")
    session.resetDemoData().catch((e: Error) => toast.error(e.message || "The demo data couldn't be reset."))
  }, [session, toast])
  const storageNote = hasAccount
    ? canReset
      ? `Shared demo account · ${role === "Student" ? "progress" : "marking"} is saved online`
      : `Your ${role === "Student" ? "progress" : "marking"} is saved to your account`
    : undefined

  const hasSettings = items.some((i) => i.id === "settings")
  const openAi = () => ai.open()
  const openPalette = () => setPaletteOpen(true)
  const account = (compact: boolean) => (
    <UserMenu
      variant="sidebar"
      compact={compact}
      user={session.user}
      onSwitchRole={switchRole}
      onLogout={logout}
      onResetDemo={canReset ? resetDemo : undefined}
      storageNote={storageNote}
      onOpenSettings={hasSettings ? () => onNavigate("settings") : undefined}
    />
  )

  return (
    <TooltipProvider delayDuration={250}>
      <div className="relative flex h-dvh w-full overflow-hidden overflow-clip bg-background text-foreground">
        <a href="#main" className="skip-link">
          Skip to content
        </a>

        <aside
          className={cn(
            "hidden shrink-0 p-3 pr-0 lg:block",
            collapsed ? "w-[var(--shell-rail-w)]" : "w-[var(--shell-sidebar-w)]",
          )}
        >
          <Sidebar
            role={role}
            items={items}
            activeId={activeId}
            onNavigate={onNavigate}
            collapsed={collapsed}
            onToggleCollapse={toggleCollapsed}
            onOpenSearch={openPalette}
            account={account(collapsed)}
            badges={badges}
          />
        </aside>

        <div className="flex min-w-0 flex-1 flex-col">
          <TopBar
            role={role}
            user={session.user}
            onOpenNav={() => setMobileOpen(true)}
            onOpenPalette={openPalette}
            onSwitchRole={switchRole}
            onLogout={logout}
            onResetDemo={canReset ? resetDemo : undefined}
            storageNote={storageNote}
            onOpenSettings={hasSettings ? () => onNavigate("settings") : undefined}
            notifications={notifications}
          >
            {topBarSlot}
          </TopBar>
          <main id="main" tabIndex={-1} className="relative min-h-0 flex-1 overflow-y-auto overflow-x-hidden focus:outline-none">
            <div className={cn("mx-auto w-full max-w-[1440px] px-4 py-5 sm:px-6 lg:py-6", contentClassName)}>{children}</div>
          </main>
        </div>

        <MobileNav
          open={mobileOpen}
          onOpenChange={setMobileOpen}
          role={role}
          items={items}
          activeId={activeId}
          onNavigate={onNavigate}
          onOpenSearch={openPalette}
          account={account(false)}
          badges={badges}
        />
        <CloverAssistantButton onOpen={openAi} />
        <UploadTray />
        <CommandPalette
          open={paletteOpen}
          onOpenChange={setPaletteOpen}
          role={role}
          items={items}
          onNavigate={onNavigate}
          onSwitchRole={switchRole}
          onLogout={logout}
          onOpenAi={openAi}
        />
      </div>
    </TooltipProvider>
  )
}
