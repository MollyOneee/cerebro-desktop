import type React from "react"
import { useEffect, useMemo, useRef, useState } from "react"
import { ICONS } from "./icons"
import { Icon } from "./Icon"
import type { Model, ModelRef, Provider } from "./api"

type Props = {
  models: Model[]
  providers: Provider[]
  value?: ModelRef
  onChange: (model: ModelRef) => void
}

export function ProviderIcon({ id, name }: { id: string; name: string }) {
  if (!ICONS[id]) return <span className="glyph">{name[0]}</span>
  return <svg className="icon" viewBox="0 0 24 24" fill="currentColor" dangerouslySetInnerHTML={{ __html: ICONS[id] }} />
}

function useDismiss(open: boolean, root: React.RefObject<HTMLElement>, close: () => void) {
  useEffect(() => {
    if (!open) return
    const down = (e: MouseEvent) => {
      if (!root.current?.contains(e.target as Node)) close()
    }
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") close()
    }
    window.addEventListener("mousedown", down)
    window.addEventListener("keydown", key)
    return () => {
      window.removeEventListener("mousedown", down)
      window.removeEventListener("keydown", key)
    }
  }, [open])
}

const CHEVRON = <Icon name="expand_more" className="chev" />
const CHECK = <Icon name="check" className="chev" />

export function EffortPicker(props: Props) {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  useDismiss(open, root, () => setOpen(false))
  const current = props.models.find((m) => m.id === props.value?.id && m.providerID === props.value?.providerID)
  const variants = current?.variants ?? []
  if (!props.value || variants.length === 0) return null
  const value = props.value
  const options = [undefined, ...variants.map((v) => v.id)]
  return (
    <div className="picker" ref={root}>
      <button className="picker-btn effort-picker-btn" onClick={() => setOpen(!open)}>
        <span className="cap">{value.variant ?? "Default"}</span>
        {CHEVRON}
      </button>
      {open && (
        <div className="picker-pop narrow">
          <div className="picker-list">
            <div className="picker-group">Effort</div>
            {options.map((id) => (
              <button
                key={id ?? ""}
                className={"picker-item" + (id === value.variant ? " on" : "")}
                onClick={() => {
                  props.onChange({ id: value.id, providerID: value.providerID, ...(id ? { variant: id } : {}) })
                  setOpen(false)
                }}
              >
                <span className="cap">{id ?? "Default"}</span>
                {id === value.variant && CHECK}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

export function ModelPicker(props: Props) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState("")
  const root = useRef<HTMLDivElement>(null)
  const current = props.models.find((m) => m.id === props.value?.id && m.providerID === props.value?.providerID)
  const provider = props.providers.find((p) => p.id === current?.providerID)

  useDismiss(open, root, () => setOpen(false))

  const groups = useMemo(() => {
    const q = query.trim().toLowerCase()
    return props.providers
      .map((p) => ({
        provider: p,
        models: props.models.filter(
          (m) => m.providerID === p.id && (!q || m.name.toLowerCase().includes(q) || p.name.toLowerCase().includes(q)),
        ),
      }))
      .filter((g) => g.models.length > 0)
  }, [props.models, props.providers, query])

  return (
    <div className="picker" ref={root}>
      <button
        className="picker-btn model-picker-btn"
        onClick={() => {
          setQuery("")
          setOpen(!open)
        }}
      >
        {provider && <ProviderIcon id={provider.id} name={provider.name} />}
        <span>{current?.name ?? "Select model"}</span>
        {CHEVRON}
      </button>
      {open && (
        <div className="picker-pop">
          <input autoFocus placeholder="Search models" value={query} onChange={(e) => setQuery(e.target.value)} />
          <div className="picker-list">
            {groups.map((g) => (
              <div key={g.provider.id}>
                <div className="picker-group">
                  <ProviderIcon id={g.provider.id} name={g.provider.name} />
                  <span>{g.provider.name}</span>
                </div>
                {g.models.map((m) => (
                  <button
                    key={m.id}
                    className={"picker-item" + (m === current ? " on" : "")}
                    onClick={() => {
                      props.onChange({ id: m.id, providerID: m.providerID })
                      setOpen(false)
                    }}
                  >
                    <span>{m.name}</span>
                    {m === current && CHECK}
                  </button>
                ))}
              </div>
            ))}
            {groups.length === 0 && <div className="empty">Nothing found</div>}
          </div>
        </div>
      )}
    </div>
  )
}
