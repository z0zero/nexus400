import { useEffect, useState } from 'react'

export interface Loaded<T> {
  data: T | undefined
  failed: boolean
  retry: () => void
}

/** Something that has to be downloaded once. The caller keeps `load` stable, for example outside the component. */
export function useLoaded<T>(load: () => Promise<T>): Loaded<T> {
  const [attempt, setAttempt] = useState(0)
  const [state, setState] = useState<{ load: typeof load; data?: T; failed: boolean }>()
  useEffect(() => {
    let current = true
    load().then(
      (data) => current && setState({ load, data, failed: false }),
      () => current && setState({ load, failed: true }),
    )
    return () => {
      current = false
    }
  }, [load, attempt])
  // The answer of an earlier address is not shown at the next one.
  const own = state?.load === load ? state : undefined
  return {
    data: own?.data,
    failed: own?.failed ?? false,
    retry: () => {
      setState(undefined)
      setAttempt((count) => count + 1)
    },
  }
}
