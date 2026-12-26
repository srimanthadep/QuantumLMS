import { useLayoutEffect, useState, type CSSProperties } from "react"
import * as Dialog from "@radix-ui/react-dialog"
import { Button } from "@/components/ui"
import { cn } from "@/lib/utils"

interface Step {
  /** Nav item the step is about; its page opens behind the card. */
  nav?: string
  /** What to point at when it isn't a nav item. */
  target?: string
  title: string
  text: string
  points?: string[]
}

const STEPS: Step[] = [
  { title: "Welcome, {name}", text: "Here's a quick look at every page, so you know where to find your classes, your work and help. It takes about two minutes." },
  { nav: "dashboard", title: "Dashboard", text: "Start here each day.", points: ["See your next class and what's due", "Press Join now when a class is open", "Follow your progress and day streak"] },
  { nav: "courses", title: "My Courses", text: "Everything you're learning, and more you can add.", points: ["Enrolled: open a course for its lessons, class replays and materials", "Q&A, inside a course: ask your teacher a question", "Explore and Live batches: find something new to join"] },
  { nav: "schedule", title: "Schedule", text: "Your live classes, all in one place.", points: ["Classes open inside this app, so there's nothing to install", "You get an email with the join link before each batch class", "Attendance and school announcements have their own tabs"] },
  { nav: "assessments", title: "Assessments", text: "Hand in assignments and take quizzes.", points: ["Check Upcoming deadlines so you don't miss a date", "Quizzes are timed, and the clock keeps running if you leave", "Your marks and feedback appear here after grading"] },
  { nav: "grades", title: "Grades & Certificates", text: "Your results and what you've earned.", points: ["Grades: every score, with a transcript you can download", "Certificates: yours when you complete a course"] },
  { nav: "alumni", title: "Alumni", text: "Read how past students moved into their jobs." },
  { nav: "notes", title: "Notes", text: "Write notes while you study. They're saved to your account, so you can open them on any device." },
  { nav: "community", title: "Community", text: "Ask questions, share ideas and study with other students. Everyone in the community can see your posts." },
  { nav: "career", title: "Career", text: "Get ready for work.", points: ["Find jobs and follow your applications", "Practise with mock interviews", "Build and improve your resume"] },
  { nav: "support", title: "Support", text: "Stuck? Get help here.", points: ["Search the help articles", "Chat with the support team or raise a ticket", "Take this tour again whenever you like"] },
  { nav: "settings", title: "Settings", text: "Change your photo, phone number, theme, notifications and password." },
  { target: '[aria-label^="Notifications"]', title: "Search and notifications", text: "This bell tells you about new marks, replies and class changes. Use Search, also at the top, to jump straight to a page or course." },
  { target: '[aria-label="Open Clover assistant"]', title: "Clover, your AI assistant", text: "Ask Clover about your lessons at any time. It's always in this corner." },
  { title: "You're ready", text: "Start with My Courses, or check Schedule for your next class. You can take this tour again from Support." },
]

const visible = (selector: string) => [...document.querySelectorAll<HTMLElement>(selector)].map((el) => el.getBoundingClientRect()).find((r) => r.width > 0)
const GAP = 14

/** A walk through every page, shown on a learner's first visit and again on request. */
export default function StudentTour({ name, onShow, onClose }: { name: string; onShow: (navId: string) => void; onClose: () => void }) {
  const [index, setIndex] = useState(0)
  const [spot, setSpot] = useState<{ rect: DOMRect; hidden: boolean } | null>(null)
  const step = STEPS[index], last = index === STEPS.length - 1

  useLayoutEffect(() => {
    const { nav, target } = STEPS[index]
    if (nav) onShow(nav)
    const place = () => {
      const own = visible(target ?? `[data-nav="${nav}"]`)
      // On a phone the bottom bar has room for four pages; the others are under More.
      const rect = own ?? (nav ? visible('[data-nav="more"]') : undefined)
      setSpot(rect ? { rect, hidden: !own } : null)
    }
    place()
    window.addEventListener("resize", place)
    return () => window.removeEventListener("resize", place)
  }, [index, onShow])

  let card: CSSProperties | undefined
  if (spot) {
    const { rect } = spot, { innerWidth: w, innerHeight: h } = window
    if (w < 1024) card = { left: 12, right: 12, ...(rect.top < h / 2 ? { top: rect.bottom + GAP } : { bottom: h - rect.top + GAP }) }
    else {
      card = rect.left < w / 2 ? { left: rect.right + GAP } : { right: w - rect.left + GAP }
      if (rect.top < h / 2) card.top = rect.top
      else card.bottom = h - rect.bottom
    }
  }

  return (
    <Dialog.Root open onOpenChange={(open) => !open && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className={cn("fixed inset-0 z-50", !spot && "bg-overlay")}>
          {spot && (
            // The shadow dims everything around the thing being explained, lightly, so its page can still be seen.
            <div className="absolute rounded-[10px] shadow-[0_0_0_9999px_color-mix(in_srgb,var(--overlay)_60%,transparent)] ring-2 ring-primary ring-offset-2 ring-offset-background" style={{ left: spot.rect.left, top: spot.rect.top, width: spot.rect.width, height: spot.rect.height }} />
          )}
        </Dialog.Overlay>
        <Dialog.Content
          onPointerDownOutside={(e) => e.preventDefault()}
          style={card}
          className={cn(
            "fixed z-50 rounded-xl border border-border bg-surface-3 p-5 text-foreground shadow-[var(--elev-lg)] focus:outline-none lg:w-96",
            !spot && "inset-x-3 top-1/2 mx-auto max-w-md -translate-y-1/2 sm:p-7 lg:w-full",
          )}
        >
          <div aria-live="polite">
            <Dialog.Title className="text-h3 font-semibold">{step.title.replace("{name}", name)}</Dialog.Title>
            <Dialog.Description className="mt-1.5 text-body text-muted-foreground">{step.text}</Dialog.Description>
            {step.points && (
              <ul className="mt-3 list-disc space-y-1.5 pl-4 text-body marker:text-primary-text">
                {step.points.map((p) => <li key={p}>{p}</li>)}
              </ul>
            )}
            {spot?.hidden && <p className="mt-3 text-body text-muted-foreground">On this screen, open it from <strong className="font-semibold text-foreground">More</strong>.</p>}
          </div>
          <div className="mt-5 flex items-center gap-2">
            {last ? null : <Button variant="ghost" size="sm" className="-ml-2.5" onClick={onClose}>Skip tour</Button>}
            <span className="ml-auto mr-1 text-caption tabular-nums text-muted-foreground">{index + 1} of {STEPS.length}</span>
            {index > 0 && <Button variant="secondary" size="sm" onClick={() => setIndex(index - 1)}>Back</Button>}
            <Button size="sm" autoFocus onClick={() => (last ? onClose() : setIndex(index + 1))}>{last ? "Start learning" : index ? "Next" : "Show me around"}</Button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
