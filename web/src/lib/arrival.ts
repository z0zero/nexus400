/** After navigation the focus belongs on the new heading, but a page may load its code first. */
let expected = false

export function focusHeading(): void {
  const heading = expected ? document.querySelector<HTMLElement>('[data-page-title]') : null
  if (!heading) return
  expected = false
  heading.focus({ preventScroll: true })
}

/** Called once per navigation. The heading takes the focus now or as soon as it exists. */
export function expectHeading(): void {
  expected = true
  focusHeading()
}
