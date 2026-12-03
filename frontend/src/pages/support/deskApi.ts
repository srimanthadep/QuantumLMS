import { api } from "@/lib/api"

/* Live chat */
export interface ChatSummary {
  student_id: string
  name: string
  email: string
  avatar_url: string | null
  batch: string
  last_message: string
  last_at: string
  /** waiting: the learner is owed a reply; answered: an agent replied last; resolved: closed until the learner writes again. */
  status: "waiting" | "answered" | "resolved"
}
export interface ChatMessageRow {
  id: number | string
  sender: "student" | "agent"
  body: string
  created_at: string
  /** The agent who wrote it; null for the desk's automatic reply. */
  agent_name: string | null
}
export const loadChats = () => api.get<{ chats: ChatSummary[] }>("/support/chats", { bypassCache: true }).then((r) => r.chats)
export const loadChat = (studentId: string) => api.get<{ messages: ChatMessageRow[] }>(`/support/chats/${studentId}`, { bypassCache: true }).then((r) => r.messages)
export const sendChatReply = (studentId: string, body: string) =>
  api.post<{ message: ChatMessageRow }>(`/support/chats/${studentId}`, { body }, "Your message couldn't be sent.").then((r) => r.message)
export const resolveChat = (studentId: string) => api.post(`/support/chats/${studentId}/resolve`, {}, "The chat couldn't be resolved.")

/* Agents */
export interface SupportAgent {
  id: string
  name: string
  email: string
  avatar_url: string | null
  role: string
  created_at: string
  ticket_replies: number
  chat_replies: number
  tickets_resolved: number
  avg_first_response_minutes: number | null
  last_active_at: string | null
}
export const loadAgents = () => api.get<{ agents: SupportAgent[] }>("/support/agents", { bypassCache: true }).then((r) => r.agents)

/* Settings */
export interface SupportSettings {
  desk_name: string
  contact_email: string
  timezone: string
  opens_at: string
  closes_at: string
  live_chat_enabled: boolean
  urgent_target_minutes: number
  high_target_hours: number
  welcome_message: string
  away_message: string
}
export const loadSettings = () => api.get<{ settings: SupportSettings }>("/support/settings", { bypassCache: true }).then((r) => r.settings)
export const saveSettings = (s: SupportSettings) => api.put<{ settings: SupportSettings }>("/support/settings", s, "The settings couldn't be saved.").then((r) => r.settings)

/* Knowledge base: the help articles learners see in their Help page */
export interface HelpArticle {
  id: string
  category: string
  question: string
  answer: string
  position: number
  helpful: number
  not_helpful: number
}
export type HelpArticleInput = Pick<HelpArticle, "category" | "question" | "answer">
export const loadArticles = () => api.get<{ faqs: HelpArticle[] }>("/support/faqs", { bypassCache: true }).then((r) => r.faqs)
export const createArticle = (a: HelpArticleInput) => api.post<{ faq: HelpArticle }>("/support/faqs", a, "The article couldn't be saved.").then((r) => r.faq)
export const updateArticle = (id: string, a: HelpArticleInput) => api.patch<{ faq: HelpArticle }>(`/support/faqs/${encodeURIComponent(id)}`, a, "The article couldn't be saved.").then((r) => r.faq)
export const deleteArticle = (id: string) => api.delete(`/support/faqs/${encodeURIComponent(id)}`, "The article couldn't be deleted.")
