import { useEffect, useRef, useState } from "react"
import { Maximize, Minimize } from "lucide-react"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"

/**
 * An uploaded HTML lesson, interactive as its author built it.
 * The frame runs the page's own scripts in a sandbox without same-origin access, so it can't read the app's
 * sign-in or call the API; links open in a new tab.
 */
export default function NotesViewer({ html, title }: { html: string; title: string }) {
  const shell = useRef<HTMLDivElement>(null)
  const [fullscreen, setFullscreen] = useState(false)
  useEffect(() => {
    const sync = () => setFullscreen(document.fullscreenElement === shell.current)
    document.addEventListener("fullscreenchange", sync)
    return () => document.removeEventListener("fullscreenchange", sync)
  }, [])
  // Links inside the notes open outside the frame instead of navigating it away.
  const doc = /<base\s/i.test(html) ? html : html.replace(/<head([^>]*)>/i, `<head$1><base target="_blank">`)

  return (
    <div ref={shell} className={cn("flex w-full flex-col overflow-hidden rounded-xl border border-border bg-surface", fullscreen && "h-full rounded-none border-0")}>
      <div className="flex items-center justify-between gap-2 border-b border-border bg-surface-2/60 px-3 py-2">
        <p className="min-w-0 truncate text-caption font-medium text-muted-foreground">Interactive notes · {title}</p>
        <Button
          size="sm"
          variant="ghost"
          leftIcon={fullscreen ? <Minimize aria-hidden="true" /> : <Maximize aria-hidden="true" />}
          onClick={() => (document.fullscreenElement ? void document.exitFullscreen().catch(() => {}) : void shell.current?.requestFullscreen?.().catch(() => {}))}
        >
          {fullscreen ? "Exit full screen" : "Full screen"}
        </Button>
      </div>
      <iframe
        title={`${title} notes`}
        srcDoc={doc}
        sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox allow-forms allow-modals"
        referrerPolicy="no-referrer"
        className={cn("w-full border-0 bg-white", fullscreen ? "min-h-0 flex-1" : "h-[calc(100dvh-var(--shell-topbar-h)-2rem)] min-h-[400px]")}
      />
    </div>
  )
}
