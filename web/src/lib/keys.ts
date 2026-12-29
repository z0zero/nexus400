import { useEffect, useId, useRef } from 'react'
import { createStore, useStore } from './store'

export const FUNCTION_KEYS = ['F1', 'F3', 'F4', 'F5', 'F6', 'F8', 'F9', 'F12'] as const
export type FunctionKey = (typeof FUNCTION_KEYS)[number]

export interface KeyAction {
  key: FunctionKey
  label: string
  run: () => void
}

export interface KeyLayer {
  id: string
  actions: readonly KeyAction[]
  /** A modal layer hides every key of the layers below it. */
  modal: boolean
}

const layers = createStore<readonly KeyLayer[]>([])

/** Keys in force right now, nearest layer first, in the order of the legend. */
export function effectiveKeys(stack: readonly KeyLayer[]): readonly KeyAction[] {
  const found = new Map<FunctionKey, KeyAction>()
  for (const layer of [...stack].reverse()) {
    for (const action of layer.actions) if (!found.has(action.key)) found.set(action.key, action)
    if (layer.modal) break
  }
  return FUNCTION_KEYS.flatMap((key) => found.get(key) ?? [])
}

/** Declares function keys while the component is mounted. Labels appear in the key bar and the 5250 legend. */
export function useKeys(actions: readonly KeyAction[], options: { modal?: boolean } = {}): void {
  const id = useId()
  const { modal = false } = options
  const latest = useRef(actions)
  useEffect(() => {
    latest.current = actions
  })
  useEffect(() => {
    layers.set((stack) => [...stack, { id, actions: [], modal }])
    return () => layers.set((stack) => stack.filter((layer) => layer.id !== id))
  }, [id, modal])
  const signature = actions.map(({ key, label }) => `${key}=${label}`).join('|')
  useEffect(() => {
    const declared = latest.current.map(({ key, label }) => ({ key, label, run: () => latest.current.find((action) => action.key === key)?.run() }))
    layers.set((stack) => stack.map((layer) => (layer.id === id ? { ...layer, actions: declared } : layer)))
  }, [id, signature, modal])
}

/** The page's own keys, ignoring an open dialog, so that the key bar does not change behind it. */
export function usePageKeys(): readonly KeyAction[] {
  return effectiveKeys(useStore(layers).filter((layer) => !layer.modal))
}

/** Remembers the last field with a list, because F4 on the key bar must still know which field is meant. */
let promptTarget: { element: HTMLElement; open: () => void } | undefined

export function registerPrompt(element: HTMLElement, open: () => void): void {
  promptTarget = { element, open }
}

export function openPrompt(): boolean {
  if (!promptTarget?.element.isConnected) return false
  promptTarget.element.focus()
  promptTarget.open()
  return true
}

function onKeyDown(event: KeyboardEvent): void {
  if (event.defaultPrevented || event.ctrlKey || event.altKey || event.metaKey || event.shiftKey || event.isComposing) return
  const wanted = event.key === 'Escape' ? 'F12' : event.key
  const action = effectiveKeys(layers.get()).find(({ key }) => key === wanted)
  if (!action) return
  event.preventDefault()
  action.run()
}

export function listenForKeys(): () => void {
  window.addEventListener('keydown', onKeyDown)
  return () => window.removeEventListener('keydown', onKeyDown)
}
