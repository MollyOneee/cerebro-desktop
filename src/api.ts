import { invoke } from "@tauri-apps/api/core"
import { listen } from "@tauri-apps/api/event"
import { open } from "@tauri-apps/plugin-dialog"

export type ModelRef = { id: string; providerID: string; variant?: string }
export type Model = {
  id: string
  providerID: string
  name: string
  enabled?: boolean
  status?: string
  variants?: { id: string }[]
  limit: { context: number; input?: number; output: number }
}
export type Provider = { id: string; name: string }
export type Session = {
  id: string
  title?: string
  model?: ModelRef
  location?: { directory: string }
  time: { created: number; updated: number }
}
export type FileDiff = { file: string; patch: string; additions: number; deletions: number; status: "added" | "deleted" | "modified" }
export type PermissionRequest = {
  id: string
  sessionID: string
  action: string
  resources: string[]
  metadata?: { files?: FileDiff[] }
}
export type Rule = { action: string; resource: string; effect: "allow" | "deny" | "ask" }
export type TokenUsage = {
  input: number
  output: number
  reasoning: number
  cache: { read: number; write: number }
}
export type Field = {
  key: string
  type: string
  title?: string
  placeholder?: string
  hidden?: boolean
  default?: string
  options?: { value: string; label: string }[]
  when?: { key: string; op: "eq" | "neq"; value: unknown }[]
}
export type Method =
  | { type: "key"; label?: string }
  | { type: "env"; names: string[] }
  | { type: "oauth" | "external" | "command"; id: string; label: string; form?: Field[] }
export type Connection = { type: "credential" | "env"; id?: string; label?: string; method?: string; name?: string }
export type Integration = { id: string; name: string; methods: Method[]; connections: Connection[] }
export type Attempt = { attemptID: string; url: string; instructions: string; mode: "auto" | "code" }
export type Part =
  | { type: "text"; text: string }
  | { type: "reasoning"; text: string }
  | {
      type: "tool"
      id: string
      name: string
      state: {
        status: string
        input?: Record<string, unknown>
        content?: { type: string; text?: string }[]
        metadata?: { files?: FileDiff[]; exit?: number }
      }
    }
export type Message =
  | { id: string; type: "user"; text: string; files?: { data: string; mime: string; name?: string }[]; time: { created: number } }
  | {
      id: string
      type: "assistant"
      content: Part[]
      model: ModelRef
      tokens?: TokenUsage
      time: { created: number }
      error?: { message?: string }
    }
  | {
      id: string
      type: "compaction"
      status: "running" | "completed" | "failed"
      time: { created: number }
    }
  | { id: string; type: "idle" | "system" | "synthetic"; time: { created: number } }
export type EngineEvent = { id: string; type: string; data: Record<string, unknown> }

function request<T>(method: string, path: string, body?: unknown) {
  return invoke<{ data: T } | null>("engine_request", { method, path, body }).then((r) => r?.data as T)
}

export const api = {
  models: () => request<Model[]>("GET", "/api/model"),
  providers: () => request<Provider[]>("GET", "/api/provider"),
  integrations: () => request<Integration[]>("GET", "/api/integration"),
  sessions: () => request<Session[]>("GET", "/api/session?limit=100"),
  createSession: (model: ModelRef, options?: { location: { directory: string }; permissions: Rule[] }) =>
    request<Session>("POST", "/api/session", { model, ...options }),
  location: () => invoke<{ directory: string }>("engine_request", { method: "GET", path: "/api/location" }),
  permissions: (id: string) => request<PermissionRequest[]>("GET", `/api/session/${id}/permission`),
  replyPermission: (id: string, requestID: string, decision: "once" | "always" | "reject") =>
    request<void>("POST", `/api/session/${id}/permission/${requestID}/reply`, { decision }),
  diff: (id: string, from: string, to?: string) =>
    request<FileDiff[]>("GET", `/api/session/${id}/diff?context=3&from=${from}${to ? `&to=${to}` : ""}`),
  pickFolder: () => open({ directory: true, title: "Open project folder" }),
  removeSession: (id: string) => request<void>("DELETE", `/api/session/${id}`),
  switchModel: (id: string, model: ModelRef) => request<void>("POST", `/api/session/${id}/model`, { model }),
  messages: (id: string) => request<Message[]>("GET", `/api/session/${id}/message?limit=200`),
  prompt: (id: string, text: string, files?: { uri: string; name?: string }[]) =>
    request<unknown>("POST", `/api/session/${id}/prompt`, { text, ...(files?.length ? { files } : {}) }),
  interrupt: (id: string) => request<void>("POST", `/api/session/${id}/interrupt`, {}),
  connectKey: (id: string, key: string) => request<void>("POST", `/api/integration/${id}/connect/key`, { key }),
  connectOAuth: (id: string, methodID: string, answer?: Record<string, string>) =>
    request<Attempt>("POST", `/api/integration/${id}/connect/oauth`, { methodID, answer }),
  oauthStatus: (id: string, attempt: string) =>
    request<{ status: "pending" | "complete" | "failed"; message?: string }>(
      "GET",
      `/api/integration/${id}/connect/oauth/${attempt}`,
    ),
  oauthComplete: (id: string, attempt: string, code?: string) =>
    request<void>("POST", `/api/integration/${id}/connect/oauth/${attempt}/complete`, { code }),
  oauthCancel: (id: string, attempt: string) =>
    request<void>("DELETE", `/api/integration/${id}/connect/oauth/${attempt}`),
  removeCredential: (id: string) => request<void>("DELETE", `/api/credential/${id}`),
  open: (url: string) => invoke("plugin:opener|open_url", { url }),
  subscribe: (handler: (event: EngineEvent) => void) => listen<EngineEvent>("engine-event", (e) => handler(e.payload)),
}
