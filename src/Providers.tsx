import { useEffect, useMemo, useRef, useState } from "react"
import { ProviderIcon } from "./ModelPicker"
import { Icon } from "./Icon"
import { api, type Attempt, type Field, type Integration, type Method } from "./api"

const TOP = ["xai", "anthropic", "openai", "google", "openrouter", "github-copilot", "deepseek", "groq", "mistral", "ollama"]
type OAuth = Extract<Method, { id: string }>

function visible(field: Field, answer: Record<string, string>) {
  if (field.hidden) return false
  return (field.when ?? []).every((w) => (w.op === "eq") === (answer[w.key] === w.value))
}

function Row({ item, reload }: { item: Integration; reload: () => void }) {
  const [open, setOpen] = useState(false)
  const [key, setKey] = useState("")
  const [error, setError] = useState("")
  const [working, setWorking] = useState(false)
  const [method, setMethod] = useState<OAuth>()
  const [answer, setAnswer] = useState<Record<string, string>>({})
  const [attempt, setAttempt] = useState<Attempt>()
  const [code, setCode] = useState("")
  const [tab, setTab] = useState<"account" | "key">()
  const timer = useRef<number>()

  const connected = item.connections.length > 0
  const hasKey = item.methods.some((m) => m.type === "key")
  const oauth = item.methods.filter((m): m is OAuth => m.type === "oauth")

  const way = tab ?? (oauth.length ? "account" : "key")

  useEffect(() => () => window.clearInterval(timer.current), [])

  const run = (task: Promise<unknown>) => {
    setWorking(true)
    setError("")
    return task
      .then(reload)
      .catch((e) => setError(String(e)))
      .finally(() => setWorking(false))
  }

  const finish = () => {
    window.clearInterval(timer.current)
    setAttempt(undefined)
    setMethod(undefined)
    setCode("")
    reload()
  }

  const begin = (m: OAuth, values: Record<string, string>) => {
    setError("")
    setWorking(true)
    api
      .connectOAuth(item.id, m.id, values)
      .then((a) => {
        setAttempt(a)
        api.open(a.url)
        if (a.mode !== "auto") return
        timer.current = window.setInterval(() => {
          api.oauthStatus(item.id, a.attemptID).then((s) => {
            if (s.status === "pending") return
            if (s.status === "failed") setError(s.message ?? "Login failed")
            finish()
          })
        }, 2000)
      })
      .catch((e) => setError(String(e)))
      .finally(() => setWorking(false))
  }

  const pick = (m: OAuth) => {
    const defaults = Object.fromEntries((m.form ?? []).filter((f) => f.default).map((f) => [f.key, f.default!]))
    setAnswer(defaults)
    setMethod(m)
    if (!(m.form ?? []).some((f) => visible(f, defaults))) begin(m, defaults)
  }

  return (
    <div className={"prov" + (open ? " open" : "")}>
      <button className="prov-head" onClick={() => setOpen(!open)}>
        <ProviderIcon id={item.id} name={item.name} />
        <span className="row-name">{item.name}</span>
        {connected && <span className="badge">Connected</span>}
        <Icon name="expand_more" className={"chev" + (open ? " up" : "")} />
      </button>
      <div className="prov-expand">
        <div className="prov-body">
          {item.connections.map((c, i) => (
            <div key={i} className="conn">
              <span>{c.label ?? c.name ?? c.type}</span>
              <span className="dim">{c.type === "env" ? "environment" : c.method}</span>
              {c.id && (
                <button className="btn" disabled={working} onClick={() => run(api.removeCredential(c.id!))}>
                  Remove
                </button>
              )}
            </div>
          ))}
          {!attempt && hasKey && oauth.length > 0 && (
            <div className="seg">
              <button className={way === "account" ? "on" : ""} onClick={() => setTab("account")}>
                Account
              </button>
              <button className={way === "key" ? "on" : ""} onClick={() => setTab("key")}>
                API key
              </button>
            </div>
          )}
          {!attempt && hasKey && way === "key" && (
            <form
              className="line"
              onSubmit={(e) => {
                e.preventDefault()
                if (key.trim()) run(api.connectKey(item.id, key.trim()).then(() => setKey("")))
              }}
            >
              <input type="password" placeholder="API key" value={key} onChange={(e) => setKey(e.target.value)} />
              <button className="btn light" disabled={working || !key.trim()}>
                Save
              </button>
            </form>
          )}
          {!attempt && way === "account" && oauth.length > 0 && (
            <div className="ways">
              {oauth.map((m) => (
                <button key={m.id} className="btn" disabled={working} onClick={() => pick(m)}>
                  {m.label}
                </button>
              ))}
            </div>
          )}
          {!attempt && way === "account" && method && (method.form ?? []).some((f) => visible(f, answer)) && (
            <form
              className="stack"
              onSubmit={(e) => {
                e.preventDefault()
                begin(method, answer)
              }}
            >
              {(method.form ?? [])
                .filter((f) => visible(f, answer))
                .map((f) => (
                  <label key={f.key}>
                    <span className="dim">{f.title ?? f.key}</span>
                    {f.options ? (
                      <select value={answer[f.key] ?? ""} onChange={(e) => setAnswer({ ...answer, [f.key]: e.target.value })}>
                        <option value="" disabled>
                          Select
                        </option>
                        {f.options.map((o) => (
                          <option key={o.value} value={o.value}>
                            {o.label}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <input
                        placeholder={f.placeholder}
                        value={answer[f.key] ?? ""}
                        onChange={(e) => setAnswer({ ...answer, [f.key]: e.target.value })}
                      />
                    )}
                  </label>
                ))}
              <button className="btn light" disabled={working}>
                Continue
              </button>
            </form>
          )}
          {attempt && (
            <div className="stack">
              <div className="dim">{attempt.instructions || "Finish signing in in your browser."}</div>
              <button className="link" onClick={() => api.open(attempt.url)}>
                {attempt.url}
              </button>
              {attempt.mode === "code" && (
                <form
                  className="line"
                  onSubmit={(e) => {
                    e.preventDefault()
                    run(api.oauthComplete(item.id, attempt.attemptID, code.trim()).then(finish))
                  }}
                >
                  <input placeholder="Paste code" value={code} onChange={(e) => setCode(e.target.value)} />
                  <button className="btn light" disabled={working || !code.trim()}>
                    Confirm
                  </button>
                </form>
              )}
              <button
                className="btn"
                onClick={() => {
                  api.oauthCancel(item.id, attempt.attemptID).catch(() => undefined)
                  finish()
                }}
              >
                Cancel
              </button>
            </div>
          )}
          {error && <div className="err">{error}</div>}
        </div>
      </div>
    </div>
  )
}

export function Providers({ integrations, reload }: { integrations: Integration[]; reload: () => void }) {
  const [query, setQuery] = useState("")
  const list = useMemo(() => {
    const rank = (i: Integration) => {
      if (i.connections.length) return -1
      const top = TOP.indexOf(i.id)
      return top < 0 ? TOP.length : top
    }
    const q = query.trim().toLowerCase()
    return integrations
      .filter((i) => i.methods.some((m) => m.type === "key" || m.type === "oauth"))
      .filter((i) => !q || i.name.toLowerCase().includes(q) || i.id.includes(q))
      .sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name))
  }, [integrations, query])

  return (
    <div className="page">
      <div className="col">
        <label className="search-wrap">
          <Icon name="search" />
          <input className="search" placeholder="Search providers" value={query} onChange={(e) => setQuery(e.target.value)} />
        </label>
        <div className="provs">
          {list.map((item) => (
            <Row key={item.id} item={item} reload={reload} />
          ))}
          {list.length === 0 && <div className="empty">Nothing found</div>}
        </div>
      </div>
    </div>
  )
}
