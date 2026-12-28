import type { ReactNode } from 'react'

/** Keeps every account number of a heading on one line. A browser would break it after a hyphen. */
export const wholeNumbers = (text: string): ReactNode =>
  text.split(/(\d{3}-\d{3}-\d{6})/).map((part, index) =>
    index % 2 === 1 ? (
      <span key={index} className="nowrap">
        {part}
      </span>
    ) : (
      part
    ),
  )
