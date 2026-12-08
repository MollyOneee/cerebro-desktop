export function Logo() {
  return (
    <svg className="logo" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <mask id="logo-cut">
        <rect width="24" height="24" fill="#fff" />
        <ellipse cx="12.3" cy="12" rx="8.6" ry="5" transform="rotate(-52 12.3 12)" fill="#000" />
        <rect x="16" y="10.2" width="8" height="3.6" fill="#000" />
      </mask>
      <rect x="1.5" y="1.5" width="21" height="21" rx="6.2" mask="url(#logo-cut)" />
    </svg>
  )
}
