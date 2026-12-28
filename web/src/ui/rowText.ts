import { createContext, useContext } from 'react'

/** True inside a row that is itself one button. Links and buttons may not nest there, so cells show text only. */
export const RowText = createContext(false)
export const useRowText = (): boolean => useContext(RowText)
