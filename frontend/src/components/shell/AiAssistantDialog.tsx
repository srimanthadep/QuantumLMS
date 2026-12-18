import { createContext, lazy, Suspense, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { AnimatePresence, motion } from "framer-motion"
import { ArrowUp, BookOpen, RotateCcw, X } from "lucide-react"
import type { UserRole } from "@/types"
import { useSession } from "@/app/session"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import { api } from "@/lib/api"
import { cn } from "@/lib/utils"
import { duration, ease } from "@/lib/motion"
import { BotAvatar } from "./CloverAssistantButton"

const Markdown = lazy(() => import("@/components/lesson/Markdown"))

/** Clover's chat is kept in this browser per account so it survives reloads; sign-out clears it (lib/sessionBoundary.ts). */
const CHAT_PREFIX = "clover-chat:"
function loadChat(userId: string): { messages: Message[]; context?: AiContext } {
  try {
    const saved = JSON.parse(localStorage.getItem(CHAT_PREFIX + userId) || "null") as { messages?: Message[]; context?: AiContext } | null
    return { messages: Array.isArray(saved?.messages) ? saved.messages : [], context: saved?.context }
  } catch {
    return { messages: [] }
  }
}

interface Message {
  id: number
  from: "user" | "ai"
  text: string
  /** A failed request shown in the chat; not sent back to the AI as history. */
  error?: boolean
}

const SUGGESTIONS: Record<UserRole, string[]> = {
  Student: ["Explain attention in transformers simply", "Make me a 5-day revision plan for neural networks", "Quiz me on gradient descent"],
  Teacher: ["Suggest a 5-question quiz on vector search", "Draft chapter titles for a RAG lecture", "Explain backpropagation with an analogy for beginners"],
  Evaluator: ["How do I give feedback on a weak RAG evaluation?", "Write a rubric for a CNN project", "Phrases for kind but direct feedback"],
  Support: ["Draft a reply for a batch transfer request", "Draft a reply for a login problem", "How do I explain a refund timeline kindly?"],
  Admin: ["Outline a 6-week Generative AI course", "Write an announcement for a new batch", "Suggest names for an MLOps track"],
  "Super Admin": ["Outline a 6-week Generative AI course", "Write an announcement for a new batch", "Suggest names for an MLOps track"],
}
const LESSON_SUGGESTIONS = ["Explain this lesson simply", "Give me 3 practice questions on it", "What are the key takeaways?"]

/** What Clover is looking at when it was opened from a page, such as the lesson being studied. */
export interface AiContext {
  lessonId: string
  lessonTitle: string
}

interface OpenRequest {
  prefill?: string
  context?: AiContext
  ask?: boolean
  n: number
}

interface AiCtx {
  /** Opens Clover. With `context`, answers know about that lesson; with `ask`, the text is sent right away. */
  open: (prefill?: string, opts?: { context?: AiContext; ask?: boolean }) => void
}
const AiAssistantContext = createContext<AiCtx>({ open: () => {} })

/** Owns the assistant dialog; mount once around the routes. */
export function AiAssistantProvider({ children }: { children: ReactNode }) {
  const [isOpen, setOpen] = useState(false)
  const [request, setRequest] = useState<OpenRequest>({ n: 0 })
  const open = useCallback((text?: string, opts?: { context?: AiContext; ask?: boolean }) => {
    setRequest((r) => ({ prefill: text, context: opts?.context, ask: opts?.ask, n: r.n + 1 }))
    setOpen(true)
  }, [])
  const value = useMemo(() => ({ open }), [open])
  return (
    <AiAssistantContext.Provider value={value}>
      {children}
      <AiAssistantDialog open={isOpen} onOpenChange={setOpen} request={request} />
    </AiAssistantContext.Provider>
  )
}

export function useAiAssistant() {
  return useContext(AiAssistantContext)
}

/** Clover: the role-aware assistant, answered by the AI on the server. */
export default function AiAssistantDialog({ open, onOpenChange, request }: { open: boolean; onOpenChange: (o: boolean) => void; request: OpenRequest }) {
  const { role, user } = useSession()
  const [saved] = useState(() => loadChat(user.id))
  const [messages, setMessages] = useState<Message[]>(saved.messages)
  const [input, setInput] = useState("")
  const [thinking, setThinking] = useState(false)
  const [context, setContext] = useState<AiContext | undefined>(saved.context)
  const idRef = useRef(saved.messages.reduce((max, m) => Math.max(max, m.id), 0))
  useEffect(() => {
    try {
      if (messages.length) localStorage.setItem(CHAT_PREFIX + user.id, JSON.stringify({ messages: messages.slice(-60), context }))
      else localStorage.removeItem(CHAT_PREFIX + user.id)
    } catch {
      /* storage full or blocked: the chat still works for this visit */
    }
  }, [messages, context, user.id])
  const listRef = useRef<HTMLDivElement>(null)
  const history = useRef<Message[]>([])
  history.current = messages

  useEffect(() => {
    const el = listRef.current
    if (!el) return
    el.scrollTop = el.scrollHeight
  }, [messages, thinking])

  const ask = useCallback(
    async (text: string, about: AiContext | undefined) => {
      const q = text.trim()
      if (!q) return
      const next = [...history.current, { id: ++idRef.current, from: "user" as const, text: q }]
      history.current = next
      setMessages(next)
      setInput("")
      setThinking(true)
      try {
        const { reply } = await api.post<{ reply: string }>("/ai/chat", {
          messages: next.filter((m) => !m.error).map((m) => ({ role: m.from === "user" ? "user" : "model", text: m.text })),
          lessonId: about?.lessonId,
        })
        setMessages((m) => [...m, { id: ++idRef.current, from: "ai", text: reply }])
      } catch (e) {
        setMessages((m) => [...m, { id: ++idRef.current, from: "ai", text: e instanceof Error ? e.message : "Clover couldn't answer. Try again.", error: true }])
      } finally {
        setThinking(false)
      }
    },
    [],
  )
  const send = (text: string) => {
    if (!thinking) void ask(text, context)
  }

  // Each open() call: switch to its lesson (a new topic starts a fresh chat), fill the box, and send if asked.
  const handled = useRef(0)
  useEffect(() => {
    if (!open || request.n === handled.current) return
    handled.current = request.n
    if (request.context?.lessonId !== context?.lessonId) {
      setContext(request.context)
      history.current = []
      setMessages([])
    }
    if (request.ask && request.prefill) void ask(request.prefill, request.context)
    else if (request.prefill) setInput(request.prefill)
  }, [open, request, context, ask])

  if (!open && messages.length === 0) return null

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[min(680px,calc(100dvh-2rem))] max-w-2xl flex-col gap-0 overflow-hidden p-0">
        <div className="flex items-center gap-3 border-b border-border px-5 py-4">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center">
            <BotAvatar
              type="clover"
              face="mouth"
              state={thinking ? "working" : "default"}
              size={46}
              shading="plastic"
              highlight={1.1}
              rim={0.7}
              turn={0.6}
              jumpEvery={0}
              aria-hidden="true"
            />
          </span>
          <div className="min-w-0">
            <DialogTitle className="text-base">Clover</DialogTitle>
            <DialogDescription className="text-caption">Your AI assistant. It can't see your records or act for you.</DialogDescription>
          </div>
          {messages.length > 0 && (
            <button
              type="button"
              onClick={() => {
                history.current = []
                setMessages([])
              }}
              disabled={thinking}
              className="ml-auto mr-8 inline-flex shrink-0 items-center gap-1 rounded-md px-2 py-1 text-caption font-medium text-muted-foreground transition-colors hover:bg-surface-2 hover:text-foreground disabled:opacity-40"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" /> New chat
            </button>
          )}
        </div>
        {context && (
          <div className="flex items-center gap-2 border-b border-border bg-primary-soft/50 px-5 py-2 text-caption text-foreground">
            <BookOpen className="h-3.5 w-3.5 shrink-0 text-primary-text" aria-hidden="true" />
            <span className="min-w-0 flex-1 truncate">
              Helping with <span className="font-semibold">{context.lessonTitle}</span>
            </span>
            <button type="button" aria-label="Stop using this lesson" onClick={() => setContext(undefined)} className="rounded p-0.5 text-muted-foreground hover:bg-surface hover:text-foreground">
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        )}

        <div ref={listRef} className="min-h-[240px] flex-1 space-y-3 overflow-y-auto px-5 py-4" aria-live="polite">
          {messages.length === 0 && (
            <div className="space-y-3">
              <p className="text-sm text-muted-foreground">{context ? "Ask anything about this lesson, or try one of these:" : "Ask anything, or try one of these:"}</p>
              <div className="flex flex-col gap-2">
                {(context ? LESSON_SUGGESTIONS : SUGGESTIONS[role]).map((s, i) => (
                  <motion.button
                    key={s}
                    type="button"
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: duration.base, ease: ease.out, delay: i * 0.05 }}
                    onClick={() => send(s)}
                    className="rounded-md border border-border bg-surface px-3 py-2 text-left text-sm text-foreground transition-colors hover:border-primary-border hover:bg-primary-soft"
                  >
                    {s}
                  </motion.button>
                ))}
              </div>
            </div>
          )}
          <AnimatePresence initial={false}>
            {messages.map((m) => (
              <motion.div
                key={m.id}
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: duration.base, ease: ease.out }}
                className={cn("flex", m.from === "user" ? "justify-end" : "justify-start")}
              >
                <div
                  className={cn(
                    "max-w-[88%] rounded-lg px-3.5 py-2.5 text-sm leading-6",
                    m.from === "user"
                      ? "whitespace-pre-wrap bg-primary text-primary-foreground"
                      : m.error
                        ? "border border-danger/30 bg-danger-soft text-danger"
                        : "border border-border bg-surface text-foreground",
                  )}
                >
                  {m.from === "ai" && !m.error ? (
                    <Suspense fallback={<span className="whitespace-pre-wrap">{m.text}</span>}>
                      <Markdown source={m.text} className="[&>*:first-child]:mt-0 [&>*:last-child]:mb-0" />
                    </Suspense>
                  ) : (
                    m.text
                  )}
                </div>
              </motion.div>
            ))}
            {thinking && (
              <motion.div key="thinking" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="flex gap-1 px-1 py-2" aria-label="Thinking">
                {[0, 1, 2].map((i) => (
                  <motion.span
                    key={i}
                    className="h-1.5 w-1.5 rounded-full bg-muted-foreground"
                    animate={{ opacity: [0.3, 1, 0.3], y: [0, -2, 0] }}
                    transition={{ duration: 0.9, repeat: Infinity, delay: i * 0.15 }}
                  />
                ))}
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault()
            send(input)
          }}
          className="flex items-end gap-2 border-t border-border p-3"
        >
          <label htmlFor="ai-input" className="sr-only">
            Message Clover
          </label>
          <textarea
            id="ai-input"
            rows={1}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault()
                send(input)
              }
            }}
            placeholder={context ? `Ask about ${context.lessonTitle}…` : "Ask Clover anything…"}
            className="max-h-32 min-h-[40px] flex-1 resize-none rounded-md border border-border-strong bg-surface px-3 py-2 text-sm text-foreground placeholder:text-subtle-foreground focus-visible:border-primary focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-primary/20"
          />
          <button
            type="submit"
            disabled={!input.trim() || thinking}
            aria-label="Send"
            className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-primary text-primary-foreground transition-[opacity,transform] hover:bg-primary-hover active:scale-95 disabled:opacity-40"
          >
            <ArrowUp className="h-4 w-4" aria-hidden="true" />
          </button>
        </form>
      </DialogContent>
    </Dialog>
  )
}
