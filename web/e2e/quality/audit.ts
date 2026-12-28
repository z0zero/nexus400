export interface Finding {
  /** sideways, outside, cut, overlap, spill, covered, target, focus, motion, or axe with its impact and rule. */
  rule: string
  text: string
  detail: string
}

/**
 * Reads the layout of the page the way a person sees it: is a text cut off, does it leave the window or its box, do two texts
 * lie on each other, is a control large enough. Runs inside the browser, so it must not refer to anything outside of itself.
 */
export function auditLayout({ touch, paper = false, wide = false }: { touch: boolean; paper?: boolean; wide?: boolean }): Finding[] {
  const found: Finding[] = []
  const add = (rule: string, text: string, detail: string) => found.push({ rule, text: text.trim().replace(/\s+/g, ' ').slice(0, 60), detail })
  const root = document.documentElement
  const width = root.clientWidth
  if (!paper && root.scrollWidth > width) add('sideways', document.title, `${root.scrollWidth} of ${width} pixels`)

  // A tablet may scroll a wide table inside its frame. A desktop has the room to show it whole, unless its letters are widened.
  if (!paper && !wide && width >= 1200)
    for (const frame of document.querySelectorAll('main :has(> table)')) if (frame.scrollWidth > frame.clientWidth + 1) add('sideways', frame.querySelector('caption')?.textContent ?? 'table', `the table needs ${frame.scrollWidth} of ${frame.clientWidth} pixels`)

  const styles = new Map<Element, CSSStyleDeclaration>()
  const styleOf = (element: Element) => {
    let style = styles.get(element)
    if (!style) styles.set(element, (style = getComputedStyle(element)))
    return style
  }
  const parentOf = (element: Element): Element | null => element.parentElement
  const modal = document.querySelector('dialog[open]')
  const shown = (element: Element) => (!modal || modal.contains(element)) && element.checkVisibility({ opacityProperty: true, visibilityProperty: true, contentVisibilityAuto: true })
  /** Text for screen readers only has a box of one pixel. */
  const forReaders = (element: Element) => {
    for (let at: Element | null = element; at; at = parentOf(at)) if (styleOf(at).clipPath === 'inset(50%)') return true
    return false
  }
  const clips = (value: string) => value === 'hidden' || value === 'clip'
  const scrolls = (value: string) => value === 'auto' || value === 'scroll'
  /** Things that float above the page, such as the message line, hide what is behind them until the page is scrolled. */
  const layerOf = (element: Element): Element | null => {
    for (let at: Element | null = element; at; at = parentOf(at)) if (at.tagName === 'DIALOG' || ['fixed', 'sticky'].includes(styleOf(at).position)) return at
    return null
  }
  const name = (element: Element) => {
    const part = (at: Element) => at.tagName.toLowerCase() + (at.id ? `#${at.id}` : typeof at.className === 'string' && at.className ? `.${at.className.split(/\s+/)[0]}` : '')
    return `${element.parentElement ? `${part(element.parentElement)} > ` : ''}${part(element)}`
  }

  interface Line { rect: DOMRect; owner: Element; layer: Element | null; text: string }
  const lines: Line[] = []
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
  const range = document.createRange()
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node.textContent ?? ''
    const owner = node.parentElement
    if (!owner || !text.trim() || ['SCRIPT', 'STYLE', 'OPTION', 'TITLE'].includes(owner.tagName) || owner.closest('svg') || !shown(owner) || forReaders(owner)) continue
    range.selectNodeContents(node)
    const rects = [...range.getClientRects()].filter((rect) => rect.width > 1 && rect.height > 1)
    if (!rects.length) continue
    const layer = layerOf(owner)
    const left = Math.min(...rects.map((rect) => rect.left))
    const right = Math.max(...rects.map((rect) => rect.right))
    const top = Math.min(...rects.map((rect) => rect.top))
    const bottom = Math.max(...rects.map((rect) => rect.bottom))
    let frame: Element | undefined
    let clipped = false
    for (let at: Element | null = owner; at && at !== document.body; at = parentOf(at)) {
      const { overflowX, overflowY, display } = styleOf(at)
      if (display === 'inline' || display === 'contents') continue
      const box = at.getBoundingClientRect()
      if (scrolls(overflowX) || scrolls(overflowY)) frame ??= at
      if (!frame && clips(overflowX) && (right > box.right + 1 || left < box.left - 1)) {
        add('cut', text, `${name(at)} shows ${Math.round(box.width)} of ${Math.round(right - left)} pixels`)
        clipped = true
      } else if (!frame && clips(overflowY) && (bottom > box.bottom + 3 || top < box.top - 3)) {
        add('cut', text, `${name(at)} shows ${Math.round(box.height)} of ${Math.round(bottom - top)} pixels in height`)
        clipped = true
      }
    }
    if (clipped) continue
    if (!frame && (right > width + 1 || left < -1)) add('outside', text, `${name(owner)} from ${Math.round(left)} to ${Math.round(right)} in ${width} pixels`)
    // The nearest box that is laid out as a block. Text that is wider is drawn over whatever stands beside it.
    let block: Element | null = owner
    while (block && ['inline', 'contents'].includes(styleOf(block).display)) block = parentOf(block)
    // The cells of a 5250 screen are as wide as their number of letters. Wide letters use the free cells beside them, and "overlap"
    // reports where there are none.
    if (block && !(wide && owner.closest('[data-screen="5250"]'))) {
      const box = block.getBoundingClientRect()
      if (right > box.right + 1 || left < box.left - 1) add('spill', text, `${name(block)} has ${Math.round(box.width)} pixels, the text needs ${Math.round(right - left)}`)
    }
    if (!frame) for (const rect of rects) lines.push({ rect, owner, layer, text })
  }

  lines.sort((one, other) => one.rect.top - other.rect.top)
  const seen = new Set<string>()
  lines.forEach((line, index) => {
    for (let next = index + 1; next < lines.length && lines[next]!.rect.top < line.rect.bottom; next += 1) {
      const other = lines[next]!
      if (other.layer !== line.layer || other.owner === line.owner) continue
      const wide = Math.min(line.rect.right, other.rect.right) - Math.max(line.rect.left, other.rect.left)
      const high = Math.min(line.rect.bottom, other.rect.bottom) - Math.max(line.rect.top, other.rect.top)
      // The boxes of two lines of text may touch by a few pixels while the letters keep their distance.
      if (wide <= 2 || high <= 0.4 * Math.min(line.rect.height, other.rect.height)) continue
      const key = `${line.text}|${other.text}`
      if (seen.has(key)) continue
      seen.add(key)
      add('overlap', line.text, `${name(line.owner)} lies on "${other.text.trim().slice(0, 40)}" by ${Math.round(wide)} x ${Math.round(high)} pixels`)
    }
  })
  if (paper) return found

  // At the end of the page the message line and the keys must not lie on the last lines of the work.
  const dock = document.querySelector('footer')
  const work = document.querySelector('main')?.lastElementChild
  if (dock && work && !modal) {
    const hidden = Math.round(work.getBoundingClientRect().bottom + scrollY - (Math.max(root.scrollHeight, root.clientHeight) - dock.getBoundingClientRect().height))
    if (hidden > 0) add('covered', document.title, `${hidden} pixels stay behind the message line at the end of the page`)
  }

  // A value that is longer than its field, and the chosen entry of a list that is longer than the list. With wide letters the
  // opened list and the arrow keys show the rest.
  const pen = document.createElement('canvas').getContext('2d')!
  /** How wide a list is that shows this entry whole. The arrow of the list takes room that no style tells. */
  const wholeEntry = (list: HTMLSelectElement, entry: string) => {
    const twin = list.cloneNode(false) as HTMLSelectElement
    twin.append(new Option(entry))
    twin.style.cssText = 'position: absolute; width: max-content; min-width: 0; max-width: none'
    list.after(twin)
    const width = twin.offsetWidth
    twin.remove()
    return width
  }
  for (const field of wide ? [] : document.querySelectorAll<HTMLInputElement | HTMLSelectElement>('input:not([type=checkbox], [type=radio], [type=hidden], [type=date]), select')) {
    if (!shown(field) || forReaders(field)) continue
    const style = styleOf(field)
    const room = field.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
    const text = field instanceof HTMLSelectElement ? (field.selectedOptions[0]?.label ?? '') : field.value || field.placeholder
    // A number, a name or a chosen entry has to stand whole. A sentence runs on inside its field, as in every form.
    if (field instanceof HTMLInputElement && field.value.trim().split(/\s+/).length > 3) continue
    pen.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`
    pen.letterSpacing = style.letterSpacing === 'normal' ? '0px' : style.letterSpacing
    const need = field instanceof HTMLSelectElement ? wholeEntry(field, text) - field.offsetWidth + room : pen.measureText(text).width
    if (need > room + 1) add('cut', text, `${name(field)} shows ${Math.round(room)} of ${Math.round(need)} pixels`)
  }

  // 24 pixels are the minimum of WCAG 2.2, 44 the rule of this product for fingers. A link inside a sentence follows its line.
  // The grid of a 5250 screen has 24 lines, and its fields are as high as a line: 20 pixels, 24 for a finger. See the README.
  const leastOf = (target: Element) => (target.closest('[data-screen="5250"]') ? (touch ? 24 : 20) : touch ? 44 : 24)
  for (const target of document.querySelectorAll<HTMLElement>('a[href], button, input:not([type=hidden]), select, textarea, summary, [role=tab], [role=option], [tabindex="0"]')) {
    if (!shown(target) || forReaders(target) || target.matches('[tabindex="0"]:not(a, button, input, select, textarea, summary, [role])')) continue
    if (styleOf(target).display === 'inline' && target.tagName === 'A') continue
    // A choice is as large as the label around it.
    const choice = target.matches('[type=checkbox], [type=radio]') ? target.closest('label') : null
    const box = (choice ?? target).getBoundingClientRect()
    // The link past the menu stands above the window until the keyboard reaches it.
    if (box.bottom + scrollY <= 0) continue
    const least = leastOf(target)
    // A link may cover its whole row with a part of its own.
    const covers = ['::before', '::after'].map((part) => getComputedStyle(target, part)).filter(({ content, position }) => content !== 'none' && position === 'absolute')
    const [across, down] = (['width', 'height'] as const).map((side) => Math.max(box[side], ...covers.map((part) => parseFloat(part[side]) || 0))) as [number, number]
    if (across < least - 0.5 || down < least - 0.5) add('target', target.getAttribute('aria-label') ?? target.textContent ?? '', `${name(target)} is ${Math.round(across)} x ${Math.round(down)} pixels`)
  }
  return found
}
