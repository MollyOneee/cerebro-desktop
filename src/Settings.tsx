import type { Integration } from "./api"
import { Providers } from "./Providers"

export type SettingsSection = "providers" | "appearance"

export function Settings({ section, integrations, reload }: { section: SettingsSection; integrations: Integration[]; reload: () => void }) {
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
          <button className="on">Dark</button>
          <button disabled>Light</button>
        </div>
      </div>
    </div>
  )
}
