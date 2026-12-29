const MARK = 'data-tour-target'
const FOCUSABLE = 'a[href], button, input, select, textarea, [tabindex]'

/** The dialog in front, if any. Everything behind it is out of reach. */
export const frontDialog = (): Element | undefined => [...document.querySelectorAll('dialog[open]')].at(-1)

const isFilled = (element: Element) => element instanceof HTMLInputElement && element.type === 'text' && element.value !== ''

/** The first control on the screen that still has something to do. A field with a value is done, and the guide never points at itself. */
export function findTarget(selectors: readonly string[]): HTMLElement | undefined {
  const dialog = frontDialog()
  for (const selector of selectors)
    for (const element of document.querySelectorAll<HTMLElement>(selector)) if (element.getClientRects().length > 0 && !isFilled(element) && !element.closest('[data-tour]') && (!dialog || dialog.contains(element))) return element
  return undefined
}

/** Puts the ring around one element, or around none. */
export function mark(target: HTMLElement | undefined): void {
  for (const element of document.querySelectorAll(`[${MARK}]`)) if (element !== target) element.removeAttribute(MARK)
  if (target && !target.hasAttribute(MARK)) target.setAttribute(MARK, '')
}

/**
 * Brings the control into view and gives it the keyboard. False when the page has none.
 * It is looked up again, because the ring follows a change of the page a moment later.
 */
export function goToTarget(selectors: readonly string[]): boolean {
  const target = findTarget(selectors)
  if (!target) return false
  mark(target)
  target.scrollIntoView({ block: 'center' })
  const control = target.matches(FOCUSABLE) ? target : target.querySelector<HTMLElement>(FOCUSABLE)
  control?.focus({ preventScroll: true })
  return true
}
