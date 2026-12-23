import { useEffect, useRef, useState } from "react"
import { ExternalLink, Maximize, Minimize } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { cn } from "@/lib/utils"

// Runs inside the notes: a click on a web link asks the app to open it, because the sandbox can't open windows itself.
const LINK_BRIDGE = `<script>addEventListener("click",function(e){var a=e.target.closest&&e.target.closest("a[href]");if(!a||a.getAttribute("href").charAt(0)==="#"||!/^https?:/i.test(a.href))return;e.preventDefault();parent.postMessage({notesLink:a.href},"*")})</script>`

/**
 * An uploaded HTML lesson, interactive as its author built it.
 * The frame runs the page's own scripts in a sandbox without same-origin access or pop-ups, so it can't read the app's
 * sign-in, call the API or open a look-alike page. Links show where they lead before they open in a new tab.
 */
export default function NotesViewer({ html, title }: { html: string; title: string }) {
  const shell = useRef<HTMLDivElement>(null)
  const frame = useRef<HTMLIFrameElement>(null)
  const [fullscreen, setFullscreen] = useState(false)
  const [link, setLink] = useState<string | null>(null)
  useEffect(() => {
    const sync = () => setFullscreen(document.fullscreenElement === shell.current)
    document.addEventListener("fullscreenchange", sync)
    return () => document.removeEventListener("fullscreenchange", sync)
  }, [])
  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (e.source !== frame.current?.contentWindow || !e.data) return
      // The frame's origin is opaque ("null"), so "*" is the only target that reaches it; the source check above is the guard.
      if (e.data.notesFrameReady) frame.current.contentWindow?.postMessage({ notesHtml: html + LINK_BRIDGE }, "*")
      else if (typeof e.data.notesLink === "string" && /^https?:\/\//i.test(e.data.notesLink)) {
        if (document.fullscreenElement) void document.exitFullscreen().catch(() => {})
        setLink(e.data.notesLink)
      }
    }
    window.addEventListener("message", onMessage)
    return () => window.removeEventListener("message", onMessage)
  }, [html])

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
        key={html}
        ref={frame}
        title={`${title} notes`}
        src="/notes-frame.html"
        sandbox="allow-scripts allow-forms allow-modals"
        referrerPolicy="no-referrer"
        className={cn("w-full border-0 bg-white", fullscreen ? "min-h-0 flex-1" : "h-[calc(100dvh-var(--shell-topbar-h)-2rem)] min-h-[400px]")}
      />
      <Dialog open={!!link} onOpenChange={(open) => !open && setLink(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Open this link?</DialogTitle>
            <DialogDescription>The notes link to another page. It opens in a new tab.</DialogDescription>
          </DialogHeader>
          <p className="break-all rounded-md bg-surface-2 px-3 py-2 text-sm text-foreground">{link}</p>
          <DialogFooter>
            <Button variant="outline" onClick={() => setLink(null)}>
              Cancel
            </Button>
            <Button asChild>
              <a href={link ?? undefined} target="_blank" rel="noopener noreferrer" onClick={() => setLink(null)}>
                <ExternalLink aria-hidden="true" />
                Open link
              </a>
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
