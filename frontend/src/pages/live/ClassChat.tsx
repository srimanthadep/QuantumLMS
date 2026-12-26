import { useEffect, useRef, useState } from "react"
import { formatChatMessageLinks } from "@livekit/components-react"
import type { Participant } from "livekit-client"
import { Code2, Download, FileText, Loader2, Lock, Paperclip, Play } from "lucide-react"
import { CustomSelect } from "@/components/ui/select"
import { useToast } from "@/components/ui/toast"
import { api } from "@/lib/api"
import { formatTime } from "@/lib/utils"
import type { ClassMessage, ClassState } from "./classState"
import type { Classroom } from "./useClassroom"

const MAX_FILE = 50 * 1024 * 1024
const fileSize = (bytes: number) => (bytes >= 1e6 ? `${(bytes / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1e3))} KB`)

/** Class chat. Everyone can write; documents need the administrator's permission. Learners write privately to a host, hosts to anyone. */
export default function ClassChat({ sessionId, classroom, recipients, me, host, onWriteCode, onOpenCode }: {
  sessionId: string
  classroom: Classroom
  recipients: Participant[]
  me: string
  host: boolean
  onWriteCode: () => void
  onOpenCode: (message: ClassMessage) => void
}) {
  const toast = useToast()
  const [draft, setDraft] = useState("")
  const [to, setTo] = useState("")
  const [sending, setSending] = useState(false)
  const [uploading, setUploading] = useState("")
  const list = useRef<HTMLUListElement>(null)
  const picker = useRef<HTMLInputElement>(null)
  const recipient = recipients.find((p) => p.identity === to)
  const base = `/sessions/${sessionId}/live-room`
  useEffect(() => {
    list.current?.scrollTo({ top: list.current.scrollHeight })
  }, [classroom.messages.length])

  const post = async (body: Record<string, unknown>) => {
    const { message } = await api.post<{ message: ClassMessage }>(`${base}/messages`, { ...body, to: recipient?.identity })
    classroom.apply({ type: "message", message })
  }
  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    const text = draft.trim()
    if (!text || sending) return
    setSending(true)
    try {
      await post({ kind: "text", body: text })
      setDraft("")
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't send your message. Try again.")
    } finally {
      setSending(false)
    }
  }
  const chooseFiles = async () => {
    // An administrator may have allowed it since the class started.
    const allowed = classroom.can_share_files || (await api.get<ClassState>(`${base}/state`, { bypassCache: true }).then((s) => s.can_share_files, () => false))
    if (!allowed) return void toast.show("An administrator has to allow you to share documents. They can turn it on from the Teachers page.")
    classroom.apply({ type: "settings", can_share_files: true })
    picker.current?.click()
  }
  const share = async (files: File[]) => {
    for (const file of files) {
      if (!file.size || file.size > MAX_FILE) {
        toast.error(file.size ? `${file.name} is larger than 50 MB.` : `${file.name} is empty.`)
        continue
      }
      setUploading(file.name)
      try {
        const { upload } = await api.post<{ upload: { key: string; url: string; method: string; headers: Record<string, string> } }>(`${base}/files`, { filename: file.name, content_type: file.type, bytes: file.size })
        const saved = await fetch(upload.url, { method: upload.method, headers: upload.headers, body: file })
        if (!saved.ok) throw new Error(`${file.name} couldn't be uploaded. Try again.`)
        await post({ kind: "file", body: file.name.slice(-200), key: upload.key })
      } catch (err) {
        toast.error(err instanceof Error ? err.message : `${file.name} couldn't be shared.`)
      }
    }
    setUploading("")
  }
  const openFile = async (m: ClassMessage) => {
    // Opened before the request, while the click still allows a new tab.
    const tab = window.open("", "_blank")
    try {
      const { url } = await api.get<{ url: string }>(`${base}/messages/${m.id}`, { bypassCache: true })
      if (tab) {
        tab.opener = null
        tab.location.href = url
      } else window.location.assign(url)
    } catch (err) {
      tab?.close()
      toast.error(err instanceof Error ? err.message : "Couldn't open this document.")
    }
  }

  return (
    <div className="lk-chat">
      <ul ref={list} className="lk-chat-messages" aria-live="polite">
        {classroom.messages.length === 0 && <li className="py-6 text-center text-sm text-white/45">No messages yet</li>}
        {classroom.messages.map((m) => {
          const mine = m.from.id === me
          return (
            <li key={m.id} className="lk-chat-entry" data-lk-message-origin={mine ? "local" : "remote"}>
              <span className="lk-meta-data">
                <strong className="lk-participant-name">{mine ? "You" : m.from.name}</strong>
                {m.to && (
                  <span className="ml-1.5 inline-flex items-center gap-1 text-[11px] text-amber-200">
                    <Lock className="h-3 w-3" aria-hidden="true" /> {mine ? `Private to ${m.to.name}` : "Private to you"}
                  </span>
                )}
                <span className="lk-timestamp">{formatTime(m.at)}</span>
              </span>
              {m.kind === "text" ? (
                <span className="lk-message-body whitespace-pre-wrap break-words">{formatChatMessageLinks(m.body)}</span>
              ) : (
                <button type="button" onClick={() => (m.kind === "file" ? void openFile(m) : onOpenCode(m))} className="qlive-attachment" aria-label={m.kind === "file" ? `Open ${m.body}` : `Open and run ${m.body}`}>
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-white/10">{m.kind === "file" ? <FileText className="h-4 w-4" aria-hidden="true" /> : <Code2 className="h-4 w-4" aria-hidden="true" />}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium text-white">{m.body}</span>
                    <span className="block text-[11px] text-white/55">{m.kind === "file" ? fileSize(m.size ?? 0) : `Python · ${m.lines} ${m.lines === 1 ? "line" : "lines"}`}</span>
                  </span>
                  {m.kind === "file" ? <Download className="h-4 w-4 shrink-0 text-white/60" aria-hidden="true" /> : <Play className="h-4 w-4 shrink-0 text-white/60" aria-hidden="true" />}
                </button>
              )}
            </li>
          )
        })}
      </ul>
      <form className="lk-chat-form" onSubmit={(e) => void submit(e)}>
        {/* Only offered when there is someone to message privately; "Everyone" alone is no choice. */}
        {recipients.length > 0 && (
          <div className="flex items-center gap-2 text-[12px] text-white/60">
            To
            <CustomSelect
              value={recipient ? to : ""}
              onValueChange={setTo}
              aria-label="Send to"
              options={[{ value: "", label: "Everyone" }, ...recipients.map((p) => ({ value: p.identity, label: `${p.name || "Guest"} (private)` }))]}
              className="min-w-0 flex-1"
              triggerClassName="h-8 border-white/10 bg-white/5 text-[13px] shadow-none"
             
            />
          </div>
        )}
        {uploading && (
          <p role="status" className="flex items-center gap-2 text-[12px] text-white/60">
            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> <span className="truncate">Sharing {uploading}…</span>
          </p>
        )}
        <input className="lk-form-control lk-chat-form-input w-full" value={draft} onChange={(e) => setDraft(e.target.value)} maxLength={2000} placeholder={recipient ? `Message ${recipient.name || "them"} privately` : "Send a message to everyone"} aria-label="Message" />
        <div className="flex items-center gap-1">
          {host && (
            <>
              <input ref={picker} type="file" multiple hidden onChange={(e) => {
                const files = [...(e.target.files ?? [])]
                e.target.value = ""
                void share(files)
              }} />
              <button
                type="button"
                className="qlive-icon-btn h-9 w-9"
                disabled={Boolean(uploading)}
                aria-label="Share a document"
                title={classroom.can_share_files ? "Share a document" : "An administrator has to allow you to share documents"}
                onClick={() => void chooseFiles()}
              >
                <Paperclip className="h-4 w-4" aria-hidden="true" />
              </button>
            </>
          )}
          <button type="button" className="qlive-icon-btn h-9 w-9" aria-label="Write and share code" title="Write and share code" onClick={onWriteCode}>
            <Code2 className="h-4 w-4" aria-hidden="true" />
          </button>
          <button type="submit" className="lk-button lk-chat-form-button ml-auto" disabled={!draft.trim() || sending}>
            Send
          </button>
        </div>
      </form>
    </div>
  )
}
