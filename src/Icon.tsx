export function Icon({ name, className = "icon" }: { name: string; className?: string }) {
  return <span className={`symbol ${className}`} aria-hidden="true">{name}</span>
}
