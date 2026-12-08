import type { Integration } from "./api"
import { Providers } from "./Providers"

export type SettingsSection = "providers" | "appearance"
export type Theme = "dark" | "light"

export function Settings({
  section,
  integrations,
  reload,
  theme,
  setTheme,
  showContext,
  setShowContext,
}: {
  section: SettingsSection
  integrations: Integration[]
  reload: () => void
  theme: Theme
  setTheme: (theme: Theme) => void
  showContext: boolean
  setShowContext: (show: boolean) => void
}) {
  if (section === "providers") return <Providers integrations={integrations} reload={reload} />

  return (
    <div className="settings-section">
      <h2>Appearance</h2>
      <div className="setting-row">
        <div>
          <strong>Theme</strong>
          <span>Choose how Cerebro looks.</span>
        </div>
        <div className="theme-options">
          {(["dark", "light"] as const).map((option) => (
            <button
              key={option}
              className={theme === option ? "on" : ""}
              aria-pressed={theme === option}
              onClick={() => setTheme(option)}
            >
              {option === "dark" ? "Dark" : "Light"}
            </button>
          ))}
        </div>
      </div>
      <div className="setting-row">
        <div>
          <strong>Context usage</strong>
          <span>Show used tokens and the model limit in the composer.</span>
        </div>
        <button
          className={"switch" + (showContext ? " on" : "")}
          role="switch"
          aria-checked={showContext}
          onClick={() => setShowContext(!showContext)}
        >
          <span />
        </button>
      </div>
    </div>
  )
}
