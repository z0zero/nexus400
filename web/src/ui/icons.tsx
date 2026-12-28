/** Line icons on an 18 pixel grid. They always stand beside a word or carry an accessible name on the control. */
const PATHS = {
  menu: 'M2.5 5h13M2.5 9h13M2.5 13h13',
  close: 'M4.5 4.5l9 9M13.5 4.5l-9 9',
  copy: 'M6.5 6.5h8v8h-8zM11.5 6.5v-3h-8v8h3',
  check: 'M3.5 9.5l3.5 3.5 7.5-8',
  left: 'M11 4L6 9l5 5',
  right: 'M7 4l5 5-5 5',
  down: 'M4 7l5 5 5-5',
  print: 'M5 6.5v-3h8v3M5 12.5H3v-6h12v6h-2M5.5 10.5h7v4h-7z',
  arrow: 'M3 9h12M11 5l4 4-4 4',
} as const

export type IconName = keyof typeof PATHS

export function Icon({ name }: { name: IconName }) {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" strokeLinecap="square" aria-hidden="true" focusable="false">
      <path d={PATHS[name]} />
    </svg>
  )
}

export function Mark() {
  return (
    <svg viewBox="0 0 48 36" width="32" height="24" aria-hidden="true" focusable="false">
      <path fill="#155cff" d="M0 35 12 1H24L12 35ZM24 35 36 1H48L36 35Z" />
      <path fill="#1737b9" d="M12 1H24L36 35H24Z" />
    </svg>
  )
}
