import { createContext, useContext } from 'react'

/** True while a panel is shown as one readable column on a phone. Columns lose their meaning there. */
export const LinearPanel = createContext(false)
export const useLinear = (): boolean => useContext(LinearPanel)
