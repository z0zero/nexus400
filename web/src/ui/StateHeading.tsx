import { createContext, useContext, type ReactNode } from 'react'

/** True inside a section, whose stub already carries the second heading level. */
export const InsideSection = createContext(false)

/** Heading of a state: one level below the page, or below its section. */
export function StateHeading({ children }: { children: ReactNode }) {
  return useContext(InsideSection) ? <h3>{children}</h3> : <h2>{children}</h2>
}
