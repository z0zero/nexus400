import { href } from '@/lib/router'
import { formatAccountNo } from '@/lib/format'
import { useRowText } from './rowText'

/** References, accounts and job names are always monospaced, because the text face draws I and l alike. */
export function Identifier({ value, to, label }: { value: string; to?: string; label?: string }) {
  const text = formatAccountNo(value)
  const textOnly = useRowText()
  return to && !textOnly ? (
    <a className="mono nowrap" href={href(to)} aria-label={label}>
      {text}
    </a>
  ) : (
    <span className="mono nowrap">{text}</span>
  )
}
