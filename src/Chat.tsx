import "katex/dist/katex.min.css"
import ReactMarkdown from "react-markdown"
import rehypeKatex from "rehype-katex"
import remarkGfm from "remark-gfm"
import remarkMath from "remark-math"
import { useCallback, useEffect, useRef, useState } from "react"
import { Icon } from "./Icon"
import { EffortPicker, ModelPicker } from "./ModelPicker"
import { api, type EngineEvent, type Message, type Model, type ModelRef, type Part, type Provider, type Session } from "./api"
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
}

const formatTokens = (value: number) =>
  new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 }).format(value).toLowerCase()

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
  return (
    <>
      {parts.map((part, i) => {
        if (part.type === "text") return <Text key={i} text={part.text} />
        if (part.type === "reasoning")
          return (
            part.text && (
              <details key={i} className="think">
                <summary>Thinking</summary>
                <div>{part.text}</div>
              </details>
            )
          )
        return (
          <div key={i} className="tool">
            <span>{part.name}</span>
            <span className="dim">{part.state.status}</span>
          </div>
        )
      })}
    </>
  )
}

export function Chat(props: Props) {
  const [messages, setMessages] = useState<Message[]>([])
  const [pending, setPending] = useState<string>()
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
    })
  }, [])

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
    setMessages([])
    setLive({ text: "", reasoning: "" })
    setBusy(false)
    setError("")
    setPending(undefined)
    if (props.sessionID) load(props.sessionID)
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
    setPending(text)
    setBusy(true)
    try {
      const created = props.sessionID ? undefined : await api.createSession(props.model)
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

  const attach = async (selected: FileList | null) => {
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
  const showPending = pending && !shown.some((m) => m.type === "user" && m.text === pending)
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

  return (
    <div className={"chat" + (empty ? " empty-chat" : "")}>
      <div className="thread">
        <div className="col">
          {shown.map((m) =>
            m.type === "user" ? (
              <div key={m.id} className="msg user">
                {m.text}
              </div>
            ) : (
              m.type === "assistant" && (
                <div key={m.id} className="msg bot">
                  <Parts parts={m.content} />
                  {m.error?.message && <div className="err">{m.error.message}</div>}
                </div>
              )
            ),
          )}
          {showPending && <div className="msg user">{pending}</div>}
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
          {empty && <div className="empty-brand">Cerebro</div>}
          <div className="box">
            {files.length > 0 && (
              <div className="attachments">
                {files.map((file, index) => (
                  <div className="attachment" key={`${file.name}-${index}`}>
                    <img src={file.uri} alt="" />
                    <button title={`Remove ${file.name}`} onClick={() => setFiles((current) => current.filter((_, i) => i !== index))}>
                      <Icon name="close" />
                    </button>
                  </div>
                ))}
              </div>
            )}
            <textarea
              autoFocus
              rows={1}
              placeholder="Message"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key !== "Enter" || e.shiftKey) return
                e.preventDefault()
                send()
              }}
            />
            <div className="box-row">
              {props.models.length > 0 ? (
                <div className="box-tools">
                  <button className="attach-btn" title="Add images" onClick={() => fileInput.current?.click()}>
                    <Icon name="add" />
                  </button>
                  <div className="voice-control">
                    <button
                      className={`mic-btn${voiceStatus ? ` active ${voiceStatus}` : ""}`}
                      title={voiceStatus ? "End voice conversation" : "Start voice conversation"}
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
                          title={`Context: ${context.percent}%`}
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
                            <div className="context-available">
                              <span>Available</span>
                              <span>{formatTokens(Math.max(context.limit - context.used, 0))} tokens</span>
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
                <button className="send-btn busy" title="Stop" onClick={() => api.interrupt(props.sessionID!)}>
                  <Icon name="stop" />
                </button>
              ) : (
                <button className="send-btn" title="Send" disabled={(!input.trim() && files.length === 0) || !props.model} onClick={send}>
                  <Icon name="arrow_upward" />
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
      <div className="composer-spacer" />
    </div>
  )
}
