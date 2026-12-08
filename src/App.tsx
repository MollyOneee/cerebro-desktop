import { useCallback, useEffect, useRef, useState } from "react"
import { getCurrentWindow } from "@tauri-apps/api/window"
import { api, type EngineEvent, type Integration, type Model, type ModelRef, type Provider, type Session } from "./api"
import { Chat } from "./Chat"
import { Icon } from "./Icon"
import { Logo } from "./Logo"
import { Settings, type SettingsSection, type Theme } from "./Settings"

type Mode = "chat" | "study" | "code"
const MODES: { id: Mode; label: string; icon: string }[] = [
  { id: "chat", label: "Chat", icon: "chat_bubble" },
  { id: "study", label: "Study", icon: "school" },
  { id: "code", label: "Code", icon: "code" },
]

function folderName(directory: string) {
  return directory.split(/[\\/]/).filter(Boolean).pop() ?? directory
}

export function App() {
  const [status, setStatus] = useState<"starting" | "ready" | "failed">("starting")
  const [error, setError] = useState("")
  const [mode, setMode] = useState<Mode>("chat")
  const [view, setView] = useState<"main" | "settings">("main")
  const [models, setModels] = useState<Model[]>([])
  const [providers, setProviders] = useState<Provider[]>([])
  const [integrations, setIntegrations] = useState<Integration[]>([])
  const [sessions, setSessions] = useState<Session[]>([])
  const [current, setCurrent] = useState<string>()
  const [model, setModel] = useState<ModelRef>()
  const [sidebar, setSidebar] = useState(true)
  const [sidebarWidth, setSidebarWidth] = useState(() => Number(localStorage.getItem("sidebar-width")) || 232)
  const [draft, setDraft] = useState(0)
  const [removing, setRemoving] = useState<Session>()
  const [home, setHome] = useState<string>()
  const [project, setProject] = useState(() => localStorage.getItem("code-project") ?? undefined)
  const [codeCurrent, setCodeCurrent] = useState<string>()
  const [showDiff, setShowDiff] = useState(true)
  const [settingsSection, setSettingsSection] = useState<SettingsSection>("providers")
  const [sidebarSwap, setSidebarSwap] = useState(false)
  const [theme, setTheme] = useState<Theme>(() => {
    const saved = localStorage.getItem("theme")
    const initial = saved === "light" ? "light" : "dark"
    document.documentElement.dataset.theme = initial
    return initial
  })
  const [showContext, setShowContext] = useState(() => localStorage.getItem("show-context") !== "false")
  const listeners = useRef(new Set<(event: EngineEvent) => void>())

  useEffect(() => {
    document.documentElement.dataset.theme = theme
    localStorage.setItem("theme", theme)
  }, [theme])

  useEffect(() => {
    localStorage.setItem("show-context", String(showContext))
  }, [showContext])

  const loadCatalog = useCallback(() => {
    api.providers().then(setProviders)
    // The effort config in engine.rs lists MiniMax models even when MiniMax isn't connected.
    Promise.all([api.models(), api.integrations()]).then(([list, connected]) => {
      setIntegrations(connected)
      setModels(
        list.filter(
          (m) =>
            m.enabled !== false &&
            (!m.providerID.startsWith("minimax") ||
              connected.some((item) => item.id === m.providerID && item.connections.length > 0)),
        ),
      )
    })
  }, [])
  const loadSessions = useCallback(() => {
    api.sessions().then((list) => setSessions([...list].sort((a, b) => b.time.updated - a.time.updated)))
  }, [])

  useEffect(() => {
    api
      .sessions()
      .then(() => {
        setStatus("ready")
        loadCatalog()
        loadSessions()
        api.location().then((location) => setHome(location.directory))
      })
      .catch((e) => {
        setError(String(e))
        setStatus("failed")
      })
  }, [loadCatalog, loadSessions])

  useEffect(() => {
    const stop = api.subscribe((event) => {
      if (/^(model|provider|integration|credential)\.updated$/.test(event.type)) loadCatalog()
      if (/^session\.(created|renamed|removed|execution\.succeeded)$/.test(event.type)) loadSessions()
      listeners.current.forEach((fn) => fn(event))
    })
    return () => {
      stop.then((fn) => fn())
    }
  }, [loadCatalog, loadSessions])

  useEffect(() => {
    if (model && models.some((m) => m.id === model.id && m.providerID === model.providerID)) return
    if (models[0]) setModel({ id: models[0].id, providerID: models[0].providerID })
  }, [models, model])

  const switchView = (next: "main" | "settings") => {
    setSidebarSwap(true)
    window.setTimeout(() => {
      setView(next)
      window.requestAnimationFrame(() => setSidebarSwap(false))
    }, 100)
  }

  const openProject = (directory?: string | null) => {
    if (!directory) return
    localStorage.setItem("code-project", directory)
    setProject(directory)
    setCodeCurrent(undefined)
    setDraft((value) => value + 1)
    setView("main")
  }

  const select = (session?: Session) => {
    if (mode === "code") setCodeCurrent(session?.id)
    else setCurrent(session?.id)
    if (session?.model) setModel({ id: session.model.id, providerID: session.model.providerID })
    setView("main")
  }

  if (status !== "ready")
    return (
      <div className="window boot" data-tauri-drag-region>
        <div className="side-title">
          <Logo />
        </div>
        <div className="boot-text">{status === "starting" ? "starting engine" : error}</div>
      </div>
    )

  const title =
    view === "settings"
      ? "Settings"
      : mode === "study"
        ? "Study"
        : mode === "code"
          ? (sessions.find((s) => s.id === codeCurrent)?.title ?? (project ? folderName(project) : "Code"))
          : (sessions.find((s) => s.id === current)?.title ?? "New chat")
  const chats = sessions.filter((s) => !home || !s.location || s.location.directory === home)
  const codeSessions = sessions.filter((s) => home && s.location && s.location.directory !== home)
  const projects = [...new Set([...(project ? [project] : []), ...codeSessions.map((s) => s.location!.directory)])]
  const listed = mode === "code" ? codeSessions.filter((s) => s.location!.directory === project) : chats
  const selected = mode === "code" ? codeCurrent : current
  const win = getCurrentWindow()

  return (
    <div className="window">
      <aside className={"side" + (sidebar ? "" : " hidden")} style={{ width: sidebar ? sidebarWidth : 0 }}>
          <div className="side-title" data-tauri-drag-region>
            <Logo />
            <div className="mode-tabs">
              {MODES.map((m) => (
                <button
                  key={m.id}
                  aria-label={m.label}
                  className={mode === m.id && view === "main" ? "on" : ""}
                  onClick={() => {
                    setMode(m.id)
                    if (view === "settings") switchView("main")
                    else setView("main")
                  }}
                >
                  <Icon name={m.icon} />
                </button>
              ))}
            </div>
          </div>
          <div className={"scroll" + (sidebarSwap ? " swap" : "")}>
            {view === "settings" ? (
              <>
                <div className="label">Settings</div>
                <button className={"item" + (settingsSection === "providers" ? " on" : "")} onClick={() => setSettingsSection("providers")}>
                  <Icon name="electrical_services" />
                  <span>Providers</span>
                </button>
                <button className={"item" + (settingsSection === "appearance" ? " on" : "")} onClick={() => setSettingsSection("appearance")}>
                  <Icon name="palette" />
                  <span>Appearance</span>
                </button>
              </>
            ) : (
              <>
                {mode === "code" && (
                  <>
                    <div className="label">Projects</div>
                    {projects.map((directory) => (
                      <button
                        key={directory}
                        className={"item" + (directory === project ? " on" : "")}
                        onClick={() => openProject(directory)}
                      >
                        <Icon name="folder" />
                        <span>{folderName(directory)}</span>
                      </button>
                    ))}
                    <button className="item" onClick={() => api.pickFolder().then(openProject)}>
                      <Icon name="add" />
                      <span>Open folder</span>
                    </button>
                  </>
                )}
                <div className="label">Chats</div>
                {listed.map((s) => (
                  <div
                    key={s.id}
                    className={"item" + (s.id === selected && view === "main" && mode !== "study" ? " on" : "")}
                    onClick={() => {
                      if (mode === "study") setMode("chat")
                      select(s)
                    }}
                  >
                    <span>{s.title || "New chat"}</span>
                    <button
                      className="x"
                      onClick={(e) => {
                        e.stopPropagation()
                        setRemoving(s)
                      }}
                    >
                      <Icon name="close" />
                    </button>
                  </div>
                ))}
                {listed.length === 0 && <div className="empty">No chats yet</div>}
              </>
            )}
          </div>
          <button className={"item" + (view === "settings" ? " on" : "")} onClick={() => switchView(view === "settings" ? "main" : "settings")}>
            <Icon name={view === "settings" ? "arrow_back" : "settings"} />
            <span>{view === "settings" ? "Back to chats" : "Settings"}</span>
          </button>
        </aside>
      <div
        className={"side-resizer" + (sidebar ? "" : " hidden")}
        onPointerDown={(event) => {
          event.currentTarget.setPointerCapture(event.pointerId)
          document.body.classList.add("resizing")
        }}
        onPointerMove={(event) => {
          if (!event.currentTarget.hasPointerCapture(event.pointerId)) return
          const width = Math.min(360, Math.max(180, event.clientX))
          setSidebarWidth(width)
          localStorage.setItem("sidebar-width", String(width))
        }}
        onPointerUp={(event) => {
          event.currentTarget.releasePointerCapture(event.pointerId)
          document.body.classList.remove("resizing")
        }}
      />
      {removing && (
        <div
          className="confirm-backdrop"
          onMouseDown={() => setRemoving(undefined)}
          onKeyDown={(event) => {
            if (event.key === "Escape") setRemoving(undefined)
          }}
        >
          <div className="confirm" role="alertdialog" aria-modal="true" onMouseDown={(event) => event.stopPropagation()}>
            <strong>Delete chat?</strong>
            <span>“{removing.title || "New chat"}” will be deleted permanently.</span>
            <div className="confirm-actions">
              <button className="btn" onClick={() => setRemoving(undefined)}>
                Cancel
              </button>
              <button
                autoFocus
                className="btn danger"
                onClick={() => {
                  api.removeSession(removing.id).then(loadSessions)
                  if (removing.id === current) setCurrent(undefined)
                  if (removing.id === codeCurrent) setCodeCurrent(undefined)
                  setRemoving(undefined)
                }}
              >
                Delete
              </button>
            </div>
          </div>
        </div>
      )}
      <main className="main">
        <header className="bar" data-tauri-drag-region>
          <div className="group">
            <button aria-label={sidebar ? "Hide sidebar" : "Show sidebar"} onClick={() => setSidebar(!sidebar)}>
              <Icon name="side_navigation" />
            </button>
          </div>
          <div className="bar-title" data-tauri-drag-region>
            {title}
          </div>
          <div className="group">
            <button
              aria-label="New chat"
              onClick={() => {
                if (mode === "study") setMode("chat")
                if (mode === "code") setCodeCurrent(undefined)
                else setCurrent(undefined)
                setView("main")
                setDraft((value) => value + 1)
              }}
            >
              <Icon name="add_comment" />
            </button>
          </div>
          {view === "main" && mode === "code" && project && (
            <div className="group">
              <button aria-label="Toggle changes" className={showDiff ? "on" : ""} onClick={() => setShowDiff(!showDiff)}>
                <Icon name="difference" />
              </button>
            </div>
          )}
          <div className="group">
            <button aria-label="Minimize" onClick={() => win.minimize()}>
              <Icon name="remove" />
            </button>
            <button aria-label="Maximize" onClick={() => win.toggleMaximize()}>
              <Icon name="fullscreen" />
            </button>
            <button aria-label="Close" onClick={() => win.close()}>
              <Icon name="close" />
            </button>
          </div>
        </header>
        {view === "settings" && (
          <Settings
            section={settingsSection}
            integrations={integrations}
            reload={loadCatalog}
            theme={theme}
            setTheme={setTheme}
            showContext={showContext}
            setShowContext={setShowContext}
          />
        )}
        {view === "main" && mode === "chat" && (
          <Chat
            key={`${current ?? "new"}-${draft}`}
            sessionID={current}
            models={models}
            providers={providers}
            model={model}
            setModel={setModel}
            onCreated={(s) => {
              setCurrent(s.id)
              loadSessions()
            }}
            listeners={listeners.current}
            openProviders={() => switchView("settings")}
            showContext={showContext}
          />
        )}
        {view === "main" && mode === "code" && project && (
          <Chat
            key={`code-${codeCurrent ?? "new"}-${draft}`}
            sessionID={codeCurrent}
            directory={project}
            showDiff={showDiff}
            models={models}
            providers={providers}
            model={model}
            setModel={setModel}
            onCreated={(s) => {
              setCodeCurrent(s.id)
              if (s.location) {
                localStorage.setItem("code-project", s.location.directory)
                setProject(s.location.directory)
              }
              loadSessions()
            }}
            listeners={listeners.current}
            openProviders={() => switchView("settings")}
            showContext={showContext}
          />
        )}
        {view === "main" && mode === "code" && !project && (
          <div className="soon">
            <h1>Code</h1>
            <p>Open a project folder. The agent reads and edits files there and asks before it changes anything.</p>
            <button className="btn light" onClick={() => api.pickFolder().then(openProject)}>
              Open folder
            </button>
          </div>
        )}
        {view === "main" && mode === "study" && (
          <div className="soon">
            <span className="num">02</span>
            <h1>Study</h1>
            <p>A tutor that sees your screen, talks in real time and runs background agents.</p>
            <span className="num">in progress</span>
          </div>
        )}
      </main>
    </div>
  )
}
