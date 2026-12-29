import type { ReactNode } from 'react'

/** Keeps every account number and every date of a text on one line. A browser would break them at a hyphen or a space. */
export const wholeNumbers = (text: string): ReactNode =>
  text.split(/(\d{3}-\d{3}-\d{6}|\d{1,2} [A-Z][a-z]{2} \d{4})/).map((part, index) =>
    index % 2 === 1 ? (
      <span key={index} className="nowrap">
        {part}
      </span>
    ) : (
      part
    ),
  )
