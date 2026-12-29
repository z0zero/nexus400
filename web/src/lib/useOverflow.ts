import { useEffect, useRef, useState, type RefObject } from 'react'

/** Whether a frame is narrower than what stands in it. Measured, because it depends on the texts and not on the window. */
export function useOverflow<Frame extends HTMLElement>(): [RefObject<Frame | null>, boolean] {
  const frame = useRef<Frame>(null)
  const [overflows, setOverflows] = useState(false)
  useEffect(() => {
    const box = frame.current
    if (!box || typeof ResizeObserver === 'undefined') return
    // The observer reports once at the start and after every change of the frame or its content.
    const observer = new ResizeObserver(() => setOverflows(box.scrollWidth > box.clientWidth))
    observer.observe(box)
    if (box.firstElementChild) observer.observe(box.firstElementChild)
    return () => observer.disconnect()
  }, [])
  return [frame, overflows]
}
