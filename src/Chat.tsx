import "katex/dist/katex.min.css"
import ReactMarkdown from "react-markdown"
import rehypeKatex from "rehype-katex"
import remarkGfm from "remark-gfm"
import remarkMath from "remark-math"
import { useCallback, useEffect, useRef, useState } from "react"
import { Icon } from "./Icon"
import { EffortPicker, ModelPicker } from "./ModelPicker"
import {
  api,
  type EngineEvent,
  type FileDiff,
  type Message,
  type Model,
  type ModelRef,
  type Part,
  type PermissionRequest,
  type Provider,
  type Session,
} from "./api"
import { connectVoice, type VoiceRole, type VoiceSession, type VoiceStatus } from "./voice"

type Props = {
  sessionID?: string
  models: Model[]
  providers: Provider[]
  model?: ModelRef
  setModel: (model: ModelRef) => void
  onCreated: (session: Session) => void
  listeners: Set<(event: EngineEvent) => void>
  openProviders: () => void
  showContext: boolean
  directory?: string
  showDiff?: boolean
}

const TOOL_ICONS: Record<string, string> = {
  read: "description",
  edit: "edit",
  write: "edit_document",
  shell: "terminal",
  grep: "search",
  glob: "search",
  webfetch: "language",
  websearch: "language",
}

function Patch({ patch }: { patch: string }) {
  const lines = patch.split("\n")
  const start = lines.findIndex((line) => line.startsWith("@@"))
  return (
    <pre className="patch">
      {lines.slice(Math.max(start, 0)).map((line, i) => (
        <div key={i} className={line.startsWith("+") ? "add" : line.startsWith("-") ? "del" : line.startsWith("@@") ? "hunk" : ""}>
          {line || " "}
        </div>
      ))}
    </pre>
  )
}

type ToolPart = Extract<Part, { type: "tool" }>

const EXPLORE = new Set(["read", "grep", "glob", "list", "webfetch", "websearch"])
const VERBS: Record<string, [string, string]> = {
  read: ["Read", "Reading"],
  list: ["Listed", "Listing"],
  grep: ["Searched for", "Searching for"],
  glob: ["Searched files", "Searching files"],
  webfetch: ["Fetched", "Fetching"],
  websearch: ["Searched the web for", "Searching the web for"],
  edit: ["Edited", "Editing"],
  write: ["Wrote", "Writing"],
}

function toolState(part: ToolPart) {
  const input = part.state.input ?? {}
  const target = [input.pattern, input.query, input.url, input.command, input.path].find((value) => typeof value === "string") as string | undefined
  return {
    target: target ?? "",
    files: part.state.metadata?.files,
    output: part.state.content?.map((item) => item.text ?? "").join("\n").trim(),
    failed: part.state.status === "error" || (part.state.metadata?.exit ?? 0) !== 0,
    running: part.state.status !== "completed" && part.state.status !== "error",
  }
}

function ToolLabel({ part }: { part: ToolPart }) {
  const state = toolState(part)
  const verb = VERBS[part.name]?.[state.running ? 1 : 0] ?? part.name
  const segments = state.target.split(/[\\/]/).filter(Boolean)
  const isPath = part.name === "read" || part.name === "list" || part.name === "edit" || part.name === "write"
  return (
    <span className={"tool-label" + (state.running ? " shimmer" : "")}>
      {verb}{" "}
      {isPath ? (
        <>
          <b>{segments[segments.length - 1]}</b>
          <span className="tool-dir">{segments.slice(-3, -1).join("/")}</span>
        </>
      ) : (
        state.target && <span className="tool-chip">{state.target}</span>
      )}
    </span>
  )
}

function Step({ part }: { part: ToolPart }) {
  const state = toolState(part)
  return (
    <details className={"tool" + (state.failed ? " failed" : "")}>
      <summary>
        <Icon key={String(state.running)} name={state.running ? "progress_activity" : (TOOL_ICONS[part.name] ?? "build")} className={state.running ? "icon spin" : "icon"} />
        <ToolLabel part={part} />
      </summary>
      {state.output && <pre className="tool-out">{state.output.slice(0, 4000)}</pre>}
    </details>
  )
}

function Explored({ parts }: { parts: ToolPart[] }) {
  const running = parts.some((part) => toolState(part).running)
  const files = parts.filter((part) => part.name === "read" || part.name === "list").length
  const searches = parts.length - files
  const plural = (count: number, word: string, many: string) => `${count} ${count === 1 ? word : many}`
  const summary = [files && plural(files, "file", "files"), searches && plural(searches, "search", "searches")].filter(Boolean).join(", ")
  return (
    <details className="tool-group" open={running || undefined}>
      <summary>
        <Icon name="chevron_right" />
        <span className={running ? "shimmer" : ""}>
          {running ? "Exploring" : "Explored"} {summary}
        </span>
      </summary>
      <div className="tool-steps">
        {parts.map((part) => (
          <Step key={part.id} part={part} />
        ))}
      </div>
    </details>
  )
}

function ToolCard({ part }: { part: ToolPart }) {
  const state = toolState(part)
  const shell = part.name === "shell"
  const exit = part.state.metadata?.exit
  return (
    <details className={"tool-card" + (state.failed ? " failed" : "")} open={!shell || state.failed || state.running || undefined}>
      <summary>
        <Icon key={String(state.running)} name={state.running ? "progress_activity" : (TOOL_ICONS[part.name] ?? "build")} className={state.running ? "icon spin" : "icon"} />
        {shell ? <span className={"tool-label" + (state.running ? " shimmer" : "")}>{state.target}</span> : <ToolLabel part={part} />}
        <span className="tool-stat">
          {state.files?.map((file) => (
            <span key={file.file}>
              <span className="add">+{file.additions}</span> <span className="del">-{file.deletions}</span>
            </span>
          ))}
          {shell && state.failed && <span className="del">{exit === undefined ? "failed" : `exit ${exit}`}</span>}
        </span>
      </summary>
      {state.files?.length
        ? state.files.map((file) => <Patch key={file.file} patch={file.patch} />)
        : state.output && <pre className="tool-out">{state.output.slice(0, 4000)}</pre>}
    </details>
  )
}

function Text({ text }: { text: string }) {
  return (
    <div className="markdown">
      <ReactMarkdown remarkPlugins={[remarkGfm, remarkMath]} rehypePlugins={[rehypeKatex]}>
        {text}
      </ReactMarkdown>
    </div>
  )
}

function Parts({ parts }: { parts: Part[] }) {
  // Consecutive read/search calls collapse into one "Explored" group.
  const blocks = parts.reduce<(Part | ToolPart[])[]>((list, part) => {
    const last = list[list.length - 1]
    if (part.type !== "tool" || !EXPLORE.has(part.name)) return [...list, part]
    if (Array.isArray(last)) return [...list.slice(0, -1), [...last, part]]
    return [...list, [part]]
  }, [])
  return (
    <>
      {blocks.map((block, i) => {
        if (Array.isArray(block)) return block.length === 1 ? <Step key={i} part={block[0]} /> : <Explored key={i} parts={block} />
        if (block.type === "text") return <Text key={i} text={block.text} />
        if (block.type === "reasoning")
          return (
            block.text && (
              <details key={i} className="think">
                <summary>Thinking</summary>
                <div>{block.text}</div>
              </details>
            )
          )
        return EXPLORE.has(block.name) || !["edit", "write", "shell"].includes(block.name) ? <Step key={i} part={block} /> : <ToolCard key={i} part={block} />
      })}
    </>
  )
}

function UserMessage(props: { text: string; images?: string[] }) {
  return (
    <>
      {props.images && props.images.length > 0 && (
        <div className="msg-images">
          {props.images.map((uri, index) => (
            <img key={index} src={uri} alt="" />
          ))}
        </div>
      )}
      {props.text && <div className="msg user">{props.text}</div>}
    </>
  )
}

export function Chat(props: Props) {
  const [messages, setMessages] = useState<Message[]>([])
  const [pending, setPending] = useState<{ text: string; images: string[] }>()
  const [live, setLive] = useState({ text: "", reasoning: "" })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [input, setInput] = useState("")
  const [files, setFiles] = useState<{ name: string; uri: string }[]>([])
  const [voiceStatus, setVoiceStatus] = useState<VoiceStatus>()
  const [voiceSetup, setVoiceSetup] = useState(false)
  const [voiceKey, setVoiceKey] = useState("")
  const [voiceTurns, setVoiceTurns] = useState<{ id: number; role: VoiceRole; text: string }[]>([])
  const [voiceLive, setVoiceLive] = useState({ user: "", assistant: "" })
  const [contextOpen, setContextOpen] = useState(false)
  const [requests, setRequests] = useState<PermissionRequest[]>([])
  const [diffs, setDiffs] = useState<FileDiff[]>([])
  const [openFile, setOpenFile] = useState<string>()
  const active = useRef(props.sessionID)
  const own = useRef<string>()
  const bottom = useRef<HTMLDivElement>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const contextRoot = useRef<HTMLDivElement>(null)
  const voice = useRef<VoiceSession>()
  const rememberedVoiceKey = useRef("")
  const voiceDraft = useRef({ user: "", assistant: "" })

  const load = useCallback((id: string) => {
    return api.messages(id).then((list) => {
      if (active.current !== id) return
      setMessages([...list].sort((a, b) => a.time.created - b.time.created || a.id.localeCompare(b.id)))
      if (!props.directory) return
      const prompts = list.filter((m) => m.type === "user").sort((a, b) => a.time.created - b.time.created)
      if (prompts.length === 0) return
      api
        .diff(id, prompts[0].id, prompts.length > 1 ? prompts[prompts.length - 1].id : undefined)
        .then((files) => active.current === id && setDiffs(files))
        .catch(() => undefined)
    })
  }, [props.directory])

  useEffect(() => {
    const mine = own.current !== undefined && own.current === props.sessionID
    own.current = undefined
    active.current = props.sessionID
    voice.current?.stop()
    voice.current = undefined
    voiceDraft.current = { user: "", assistant: "" }
    setVoiceStatus(undefined)
    setVoiceSetup(false)
    setVoiceTurns([])
    setVoiceLive({ user: "", assistant: "" })
    if (mine) return
    setInput("")
    setFiles([])
    setMessages([])
    setLive({ text: "", reasoning: "" })
    setBusy(false)
    setError("")
    setPending(undefined)
    setRequests([])
    setDiffs([])
    if (!props.sessionID) return
    const id = props.sessionID
    load(id)
    if (props.directory) api.permissions(id).then((list) => active.current === id && setRequests(list))
  }, [props.sessionID])

  useEffect(() => {
    return () => voice.current?.stop()
  }, [])

  useEffect(() => {
    if (!contextOpen) return
    const dismiss = (event: MouseEvent) => {
      if (!contextRoot.current?.contains(event.target as Node)) setContextOpen(false)
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setContextOpen(false)
    }
    window.addEventListener("mousedown", dismiss)
    window.addEventListener("keydown", escape)
    return () => {
      window.removeEventListener("mousedown", dismiss)
      window.removeEventListener("keydown", escape)
    }
  }, [contextOpen])

  useEffect(() => {
    const handler = (event: EngineEvent) => {
      if (event.data?.sessionID !== active.current || !active.current) return
      const id = active.current
      const delta = String(event.data.delta ?? "")
      if (event.type === "session.execution.started") setBusy(true)
      if (event.type === "permission.asked") {
        const request = event.data as unknown as PermissionRequest
        setRequests((current) => [...current.filter((item) => item.id !== request.id), request])
      }
      if (event.type === "permission.replied") setRequests((current) => current.filter((item) => item.id !== event.data.requestID))
      if (event.type.startsWith("session.execution.") && event.type !== "session.execution.started") setRequests([])
      if (event.type === "session.text.delta") setLive((l) => ({ ...l, text: l.text + delta }))
      if (event.type === "session.reasoning.delta") setLive((l) => ({ ...l, reasoning: l.reasoning + delta }))
      if (/^session\.(step\.ended|tool\.|execution\.(succeeded|failed|interrupted))/.test(event.type))
        load(id).then(() => {
          setLive({ text: "", reasoning: "" })
          setPending(undefined)
          if (event.type.startsWith("session.execution.")) setBusy(false)
        })
      if (event.type === "session.execution.failed") {
        const cause = event.data.error as { message?: string } | undefined
        setError(cause?.message ?? "The model request failed")
      }
    }
    props.listeners.add(handler)
    return () => {
      props.listeners.delete(handler)
    }
  }, [props.listeners, load])

  useEffect(() => {
    bottom.current?.scrollIntoView({ block: "end" })
  }, [messages, live, pending])

  const send = async () => {
    const text = input.trim()
    if ((!text && files.length === 0) || busy || !props.model) return
    const attached = files
    setInput("")
    setFiles([])
    setError("")
    setPending({ text, images: attached.map((file) => file.uri) })
    setBusy(true)
    try {
      const created = props.sessionID
        ? undefined
        : await api.createSession(
            props.model,
            props.directory
              ? {
                  location: { directory: props.directory },
                  permissions: [
                    { action: "edit", resource: "*", effect: "ask" },
                    { action: "shell", resource: "*", effect: "ask" },
                  ],
                }
              : undefined,
          )
      const id = created?.id ?? props.sessionID!
      active.current = id
      if (created) own.current = id
      if (created) props.onCreated(created)
      await api.prompt(id, text, attached)
    } catch (e) {
      setError(String(e))
      setBusy(false)
      setPending(undefined)
      setInput(text)
      setFiles(attached)
    }
  }

  const attach = async (selected: FileList | File[] | null) => {
    if (!selected) return
    const images = [...selected].filter((file) => file.type.startsWith("image/")).slice(0, 4 - files.length)
    const oversized = images.find((file) => file.size > 20 * 1024 * 1024)
    if (oversized) {
      setError(`${oversized.name} is larger than 20 MB`)
      return
    }
    const added = await Promise.all(
      images.map(
        (file) =>
          new Promise<{ name: string; uri: string }>((resolve, reject) => {
            const reader = new FileReader()
            reader.onload = () => resolve({ name: file.name, uri: String(reader.result) })
            reader.onerror = () => reject(reader.error)
            reader.readAsDataURL(file)
          }),
      ),
    )
    setFiles((current) => [...current, ...added].slice(0, 4))
    setError("")
  }

  const pickModel = (model: ModelRef) => {
    props.setModel(model)
    if (props.sessionID) api.switchModel(props.sessionID, model).catch((e) => setError(String(e)))
  }

  const finishVoiceTurn = () => {
    const draft = voiceDraft.current
    const turns = (["user", "assistant"] as const)
      .map((role) => ({ id: Date.now() + (role === "assistant" ? 1 : 0), role, text: draft[role].trim() }))
      .filter((turn) => turn.text)
    if (turns.length) setVoiceTurns((current) => [...current, ...turns])
    voiceDraft.current = { user: "", assistant: "" }
    setVoiceLive({ user: "", assistant: "" })
  }

  const transcript = (role: VoiceRole, text: string) => {
    voiceDraft.current = { ...voiceDraft.current, [role]: voiceDraft.current[role] + text }
    setVoiceLive({ user: "", assistant: voiceDraft.current.assistant })
  }

  const startVoice = async (key: string) => {
    setError("")
    setVoiceSetup(false)
    setVoiceStatus("connecting")
    rememberedVoiceKey.current = key
    try {
      voice.current = await connectVoice(key, {
        onStatus: setVoiceStatus,
        onTranscript: transcript,
        onTurnComplete: finishVoiceTurn,
        onError: setError,
        onClose: () => {
          voice.current = undefined
          setVoiceStatus(undefined)
        },
      })
      setVoiceKey("")
    } catch (reason) {
      voice.current = undefined
      setVoiceStatus(undefined)
      setError(reason instanceof Error ? reason.message : String(reason))
    }
  }

  const toggleVoice = () => {
    if (voice.current || voiceStatus) {
      voice.current?.stop()
      voice.current = undefined
      setVoiceStatus(undefined)
      finishVoiceTurn()
      return
    }
    if (rememberedVoiceKey.current) {
      startVoice(rememberedVoiceKey.current)
      return
    }
    setVoiceSetup(true)
  }

  const shown = messages.filter((m) => m.type === "user" || m.type === "assistant")
  const showPending = pending && !shown.some((m) => m.type === "user" && m.text === pending.text)
  const empty = shown.length === 0 && !pending && voiceTurns.length === 0 && !voiceLive.user && !voiceLive.assistant
  const compactedAt = messages.map((message) => message.type === "compaction" && message.status === "completed").lastIndexOf(true)
  const usageMessage = messages
    .slice(compactedAt + 1)
    .reverse()
    .find((message) => message.type === "assistant" && message.tokens)
  const usageModel = usageMessage?.type === "assistant" ? usageMessage.model : props.model
  const contextModel = props.models.find(
    (model) => model.id === usageModel?.id && model.providerID === usageModel.providerID,
  )
  const used =
    usageMessage?.type === "assistant" && usageMessage.tokens
      ? usageMessage.tokens.input +
        usageMessage.tokens.output +
        usageMessage.tokens.reasoning +
        usageMessage.tokens.cache.read +
        usageMessage.tokens.cache.write
      : 0
  const context =
    contextModel?.limit.context && contextModel.limit.context > 0
      ? {
          used,
          limit: contextModel.limit.context,
          percent: Math.round((used / contextModel.limit.context) * 100),
          breakdown: [
            { label: "Input", value: usageMessage?.type === "assistant" ? usageMessage.tokens?.input ?? 0 : 0 },
            {
              label: "Cache",
              value:
                usageMessage?.type === "assistant"
                  ? (usageMessage.tokens?.cache.read ?? 0) + (usageMessage.tokens?.cache.write ?? 0)
                  : 0,
            },
            { label: "Output", value: usageMessage?.type === "assistant" ? usageMessage.tokens?.output ?? 0 : 0 },
            { label: "Reasoning", value: usageMessage?.type === "assistant" ? usageMessage.tokens?.reasoning ?? 0 : 0 },
          ],
        }
      : undefined

  const reply = (request: PermissionRequest, decision: "once" | "always" | "reject") => {
    setRequests((current) => current.filter((item) => item.id !== request.id))
    api.replyPermission(request.sessionID, request.id, decision).catch((e) => setError(String(e)))
  }

  return (
    <div className={props.directory ? "code-view" : "chat-view"}>
    <div className={"chat" + (empty ? " empty-chat" : "")}>
      <div className="thread">
        <div className="col">
          {shown.map((m) =>
            m.type === "user" ? (
              <UserMessage key={m.id} text={m.text} images={m.files?.filter((file) => file.mime.startsWith("image/")).map((file) => `data:${file.mime};base64,${file.data}`)} />
            ) : (
              m.type === "assistant" && (
                <div key={m.id} className="msg bot">
                  <Parts parts={m.content} />
                  {m.error?.message && <div className="err">{m.error.message}</div>}
                </div>
              )
            ),
          )}
          {showPending && <UserMessage text={pending.text} images={pending.images} />}
          {voiceTurns.map((turn) => (
            <div key={turn.id} className={`msg ${turn.role === "user" ? "user" : "bot"} voice-msg`}>
              {turn.text}
            </div>
          ))}
          {voiceLive.user && <div className="msg user voice-msg live">{voiceLive.user}</div>}
          {voiceLive.assistant && <div className="msg bot voice-msg live">{voiceLive.assistant}</div>}
          {(live.text || live.reasoning) && (
            <div className="msg bot">
              <Parts
                parts={[
                  { type: "reasoning", text: live.text ? "" : live.reasoning },
                  { type: "text", text: live.text },
                ]}
              />
            </div>
          )}
          {busy && !live.text && <div className="dots">···</div>}
          {error && <div className="err">{error}</div>}
          <div ref={bottom} />
        </div>
      </div>
      <div className="composer">
        <div className="col">
          {empty && <div className="empty-brand">{props.directory ? props.directory.split(/[\\/]/).filter(Boolean).pop() : "Cerebro"}</div>}
          {requests.map((request) => (
            <div className="permission" key={request.id}>
              <div className="permission-head">
                <Icon name={TOOL_ICONS[request.action] ?? "build"} />
                <strong>{request.action === "shell" ? "Run command" : request.action === "edit" ? "Edit file" : request.action}</strong>
              </div>
              <code>{request.resources.join("\n")}</code>
              {request.metadata?.files?.map((file) => <Patch key={file.file} patch={file.patch} />)}
              <div className="permission-actions">
                <button className="btn" onClick={() => reply(request, "reject")}>
                  Deny
                </button>
                <button className="btn" onClick={() => reply(request, "always")}>
                  Always allow
                </button>
                <button className="btn light" onClick={() => reply(request, "once")}>
                  Allow
                </button>
              </div>
            </div>
          ))}
          <div className="box">
            {files.length > 0 && (
              <div className="attachments">
                {files.map((file, index) => (
                  <div className="attachment" key={`${file.name}-${index}`}>
                    <img src={file.uri} alt="" />
                    <button aria-label={`Remove ${file.name}`} onClick={() => setFiles((current) => current.filter((_, i) => i !== index))}>
                      <Icon name="close" />
                    </button>
                  </div>
                ))}
              </div>
            )}
            <textarea
              autoFocus
              rows={1}
              placeholder={props.directory ? "Describe a task" : "Message"}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onPaste={(e) => {
                const images = [...e.clipboardData.items]
                  .filter((item) => item.kind === "file" && item.type.startsWith("image/"))
                  .flatMap((item) => item.getAsFile() ?? [])
                if (images.length === 0) return
                e.preventDefault()
                attach(images).catch((reason) => setError(String(reason)))
              }}
              onKeyDown={(e) => {
                if (e.key !== "Enter" || e.shiftKey) return
                e.preventDefault()
                send()
              }}
            />
            <div className="box-row">
              {props.models.length > 0 ? (
                <div className="box-tools">
                  <button className="attach-btn" aria-label="Add images" onClick={() => fileInput.current?.click()}>
                    <Icon name="add" />
                  </button>
                  <div className="voice-control">
                    <button
                      className={`mic-btn${voiceStatus ? ` active ${voiceStatus}` : ""}`}
                      aria-label={voiceStatus ? "End voice conversation" : "Start voice conversation"}
                      onClick={toggleVoice}
                    >
                      <Icon name={voiceStatus ? "mic_off" : "mic"} />
                    </button>
                    {voiceSetup && (
                      <form
                        className="voice-key-pop"
                        onSubmit={(event) => {
                          event.preventDefault()
                          if (voiceKey.trim()) startVoice(voiceKey.trim())
                        }}
                      >
                        <strong>Gemini Live</strong>
                        <span>Key stays in memory until Cerebro closes.</span>
                        <input
                          autoFocus
                          type="password"
                          placeholder="Gemini API key"
                          value={voiceKey}
                          onChange={(event) => setVoiceKey(event.target.value)}
                        />
                        <div>
                          <button type="button" onClick={() => setVoiceSetup(false)}>
                            Cancel
                          </button>
                          <button className="connect-voice" type="submit" disabled={!voiceKey.trim()}>
                            Connect
                          </button>
                        </div>
                      </form>
                    )}
                  </div>
                  {voiceStatus && <span className="voice-status">{voiceStatus}</span>}
                  <input
                    ref={fileInput}
                    className="file-input"
                    type="file"
                    accept="image/*"
                    multiple
                    onChange={(event) => {
                      attach(event.target.files).catch((reason) => setError(String(reason)))
                      event.target.value = ""
                    }}
                  />
                  <div className="pickers">
                    <ModelPicker models={props.models} providers={props.providers} value={props.model} onChange={pickModel} />
                    <EffortPicker models={props.models} providers={props.providers} value={props.model} onChange={pickModel} />
                    {props.showContext && context && (
                      <div className="context-control" ref={contextRoot}>
                        <button
                          className={"context-button" + (contextOpen ? " on" : "") + (context.percent >= 80 ? " warning" : "")}
                          aria-label="View context usage"
                          aria-expanded={contextOpen}
                          onClick={() => setContextOpen(!contextOpen)}
                        >
                          <span
                            className="context-ring"
                            style={{
                              background: `conic-gradient(currentColor ${Math.min(context.percent, 100)}%, var(--edge) 0)`,
                            }}
                          />
                        </button>
                        {contextOpen && (
                          <div className="context-pop">
                            <div className="context-pop-head">
                              <strong>Context window</strong>
                              <span>{context.percent}%</span>
                            </div>
                            <div className="context-values">
                              <strong>{context.used.toLocaleString()}</strong>
                              <span> / {context.limit.toLocaleString()} tokens</span>
                            </div>
                            <div className="context-progress">
                              <span style={{ width: `${Math.min(context.percent, 100)}%` }} />
                            </div>
                            <div className="context-breakdown">
                              {context.breakdown.map((item) => (
                                <div className="context-detail" key={item.label}>
                                  <div>
                                    <span>{item.label}</span>
                                    <span>{item.value.toLocaleString()}</span>
                                  </div>
                                  <div>
                                    <span style={{ width: `${Math.round((item.value / Math.max(context.used, 1)) * 100)}%` }} />
                                  </div>
                                </div>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              ) : (
                <button className="btn" onClick={props.openProviders}>
                  Connect a provider
                </button>
              )}
              {busy && props.sessionID ? (
                <button className="send-btn busy" aria-label="Stop" onClick={() => api.interrupt(props.sessionID!)}>
                  <Icon name="stop" />
                </button>
              ) : (
                <button className="send-btn" aria-label="Send" disabled={(!input.trim() && files.length === 0) || !props.model} onClick={send}>
                  <Icon name="arrow_upward" />
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
      <div className="composer-spacer" />
    </div>
    {props.directory && props.showDiff && diffs.length > 0 && (
      <aside className="changes">
        <div className="changes-head">
          <strong>Changes</strong>
          <span>
            <span className="add">+{diffs.reduce((sum, file) => sum + file.additions, 0)}</span>{" "}
            <span className="del">-{diffs.reduce((sum, file) => sum + file.deletions, 0)}</span>
          </span>
        </div>
        <div className="changes-list">
          {diffs.map((file) => (
            <div className="change" key={file.file}>
              <button className={"change-file" + (openFile === file.file ? " on" : "")} onClick={() => setOpenFile(openFile === file.file ? undefined : file.file)}>
                <span>{file.file}</span>
                <span className="tool-stat">
                  <span className="add">+{file.additions}</span> <span className="del">-{file.deletions}</span>
                </span>
              </button>
              {openFile === file.file && <Patch patch={file.patch} />}
            </div>
          ))}
        </div>
      </aside>
    )}
    </div>
  )
}
