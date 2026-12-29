import { useEffect, useEffectEvent, useId, useRef, useState, type KeyboardEvent } from 'react'
import { registerPrompt } from '@/lib/keys'

interface ComboboxOptions<Option> {
  id: string
  options: readonly Option[]
  onAccept: (option: Option) => void
  /** Called when the list opens without typing, so that it can show every option. */
  onPrompt?: () => void
  /** The typed text is a name, which is no value of its own. Enter then takes the first option, as soon as the list belongs to the text. */
  naming?: 'WAITING' | 'READY'
}

/**
 * Editable combobox with a list popup, after the ARIA authoring practices. DOM focus stays on the input.
 * Down and F4 open the list, Enter accepts the highlighted option, Escape closes the list before anything else.
 */
export function useCombobox<Option>({ id, options, onAccept, onPrompt, naming }: ComboboxOptions<Option>) {
  const listId = `${id}-list${useId()}`
  const input = useRef<HTMLInputElement>(null)
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(-1)
  /** Enter came before the list. It counts as soon as the list is there, unless the person goes on typing or leaves. */
  const early = useRef(false)
  const first = naming === 'READY' && options.length > 0 ? 0 : -1
  const current = active >= 0 && active < options.length ? active : first

  const show = (index: number) => {
    early.current = false
    setOpen(true)
    setActive(index)
  }
  const prompt = () => {
    onPrompt?.()
    show(-1)
  }
  const hide = () => {
    early.current = false
    setOpen(false)
    setActive(-1)
  }
  const accept = (option: Option) => {
    onAccept(option)
    hide()
  }
  const answer = useEffectEvent(() => {
    if (!early.current) return
    const [option] = options
    if (option === undefined) hide()
    else accept(option)
  })
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the answer of the bank, not a render, takes the choice
    if (naming === 'READY') answer()
  }, [naming])

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    const last = options.length - 1
    const move = (index: number) => {
      event.preventDefault()
      if (open) setActive(index)
      else prompt()
    }
    switch (event.key) {
      case 'ArrowDown':
        return move(current >= last ? 0 : current + 1)
      case 'ArrowUp':
        return move(current <= 0 ? last : current - 1)
      case 'F4':
        event.preventDefault()
        return open ? hide() : prompt()
      case 'Escape':
        if (!open) return
        event.preventDefault()
        return hide()
      case 'Enter': {
        const option = options[current]
        if (open && naming === 'WAITING') {
          event.preventDefault()
          early.current = true
          return
        }
        if (!open || !option) return hide()
        event.preventDefault()
        return accept(option)
      }
    }
  }

  return {
    open,
    active: current,
    input,
    prompt,
    type: () => show(-1),
    inputProps: {
      ref: input,
      role: 'combobox' as const,
      'aria-autocomplete': 'list' as const,
      'aria-expanded': open,
      'aria-controls': open ? listId : undefined,
      'aria-activedescendant': open && current >= 0 ? `${listId}-${current}` : undefined,
      onKeyDown,
      onBlur: hide,
      onFocus: () => {
        if (input.current) registerPrompt(input.current, prompt)
      },
    },
    listProps: { id: listId, role: 'listbox' as const },
    optionProps: (option: Option, index: number) => ({
      id: `${listId}-${index}`,
      role: 'option' as const,
      'aria-selected': index === current,
      // Keeps focus on the input, otherwise the blur would close the list before the click lands.
      onMouseDown: (event: { preventDefault: () => void }) => event.preventDefault(),
      onMouseEnter: () => setActive(index),
      onClick: () => accept(option),
    }),
  }
}
