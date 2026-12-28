import type { ReactNode } from 'react'

export type IconName =
  | 'camera'
  | 'gallery'
  | 'calendar'
  | 'bell'
  | 'list'
  | 'pin'
  | 'check'
  | 'warning'
  | 'chevron'
  | 'repeat'
  | 'settings'
  | 'share'
  | 'key'
  | 'briefcase'
  | 'accessible'

interface Props {
  name: IconName
  className?: string
  strokeWidth?: number
}

export default function Icon({ name, className = 'w-6 h-6', strokeWidth = 2 }: Props) {
  // An icon's w- and h- classes are its size: a flex item shrinks by
  // default, and beside an address on three lines the record's map pin was
  // drawn as narrow as 6 px. So shrink-0 goes on whatever a caller passes
  // (it does nothing outside a flex container).
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={`${className} shrink-0`}
      aria-hidden="true"
    >
      {PATHS[name]}
    </svg>
  )
}

const PATHS: Record<IconName, ReactNode> = {
  camera: (
    <>
      <path d="M4 8.5A2.5 2.5 0 0 1 6.5 6h2l1.2-1.8A1.5 1.5 0 0 1 11 3.5h2a1.5 1.5 0 0 1 1.3.7L15.5 6h2A2.5 2.5 0 0 1 20 8.5v8A2.5 2.5 0 0 1 17.5 19h-11A2.5 2.5 0 0 1 4 16.5z" />
      <circle cx="12" cy="12.5" r="3.5" />
    </>
  ),
  gallery: (
    <>
      <rect x="3.5" y="5" width="17" height="14" rx="2.5" />
      <circle cx="8.5" cy="9.5" r="1.2" />
      <path d="m5.5 17 4.2-4.2a1.5 1.5 0 0 1 2.1 0l1.2 1.2 2.2-2.2a1.5 1.5 0 0 1 2.1 0L20 14.5" />
    </>
  ),
  calendar: (
    <>
      <rect x="4" y="5" width="16" height="15" rx="2.5" />
      <path d="M8 3.5v3M16 3.5v3M4 9h16" />
      <path d="M8 13h.01M12 13h.01M16 13h.01M8 16.5h.01M12 16.5h.01" />
    </>
  ),
  bell: (
    <>
      <path d="M18 9.5a6 6 0 0 0-12 0c0 6-2 7-2 7h16s-2-1-2-7" />
      <path d="M9.8 19a2.4 2.4 0 0 0 4.4 0" />
      <path d="M12 3.5V3" />
    </>
  ),
  list: (
    <>
      <path d="M8 6h12M8 12h12M8 18h12" />
      <path d="M4 6h.01M4 12h.01M4 18h.01" />
    </>
  ),
  pin: (
    <>
      <path d="M19 10.2c0 5.2-7 10.3-7 10.3s-7-5.1-7-10.3A7 7 0 0 1 19 10.2Z" />
      <circle cx="12" cy="10.2" r="2.4" />
    </>
  ),
  check: <path d="m5 12.5 4.2 4.2L19.5 6.5" />,
  warning: (
    <>
      <path d="M10.4 4.4a1.8 1.8 0 0 1 3.2 0l7.1 13.2A1.8 1.8 0 0 1 19.1 20H4.9a1.8 1.8 0 0 1-1.6-2.4z" />
      <path d="M12 8.5v4.8M12 17h.01" />
    </>
  ),
  // Points down; a disclosure rotates it when open.
  chevron: <path d="m6 9.5 6 6 6-6" />,
  // Two arrows chasing round a loop: something that comes back every week.
  repeat: (
    <>
      <path d="M17 3.5 20 6.5l-3 3" />
      <path d="M4 12v-1.5a4 4 0 0 1 4-4h12" />
      <path d="M7 20.5 4 17.5l3-3" />
      <path d="M20 12v1.5a4 4 0 0 1-4 4H4" />
    </>
  ),
  // Two sliders: the home screen's Settings row.
  settings: (
    <>
      <path d="M4 7.5h9M17.5 7.5H20M4 16.5h2.5M11 16.5h9" />
      <circle cx="15.2" cy="7.5" r="2.2" />
      <circle cx="8.8" cy="16.5" r="2.2" />
    </>
  ),
  // An arrow leaving a tray: send this somewhere else (T7 share links).
  share: (
    <>
      <path d="M12 14.5V3.5" />
      <path d="m8 7.5 4-4 4 4" />
      <path d="M8.5 10.5H7A2.5 2.5 0 0 0 4.5 13v5A2.5 2.5 0 0 0 7 20.5h10a2.5 2.5 0 0 0 2.5-2.5v-5A2.5 2.5 0 0 0 17 10.5h-1.5" />
    </>
  ),
  // A car key: the round bow and a toothed blade (T7, hand the car over).
  key: (
    <>
      <circle cx="8" cy="15.5" r="4.5" />
      <path d="m11.2 12.3 8.3-8.3" />
      <path d="m16.5 7 2.5 2.5" />
      <path d="m14 9.5 2 2" />
    </>
  ),
  // Workday mode (T6b): a bag for a day at work.
  briefcase: (
    <>
      <rect x="3.5" y="7.5" width="17" height="12" rx="2.5" />
      <path d="M9 7.5V6a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v1.5M3.5 12.5h17" />
    </>
  ),
  // The accessible parking symbol, the International Symbol of Access: a
  // person seated in a wheelchair, its wheel a large open circle under the
  // seat. The answer card's accessible bay headline, and wherever a sign's
  // words show the symbol (SignWords, design audit F23). The head is
  // filled, and the body and wheel keep their own stroke whatever a caller
  // passes, so it reads the same at 1.25em in a sign's words and at 48 px.
  // Redrawn after the UI review of the audit fixes: the first drawing had
  // no wheel and read as a person on a chair.
  accessible: (
    <>
      <circle cx="10.5" cy="3.8" r="2.1" fill="currentColor" stroke="none" />
      <g strokeWidth={2.3}>
        <path d="M10.5 7.4v5.6h4.8l1.9 5.6" />
        <path d="M10.5 9.9h4" />
        <path d="M8 11.3a5.3 5.3 0 1 0 6.9 7.4" />
      </g>
    </>
  ),
}
