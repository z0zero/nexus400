import type { CommandChannel } from '@/data/contract'
import { persistentStore, useStore, type Store } from '@/lib/store'
import { onWorkspaceReset, workspaceSlot } from '@/lib/workspace'
import type { ControlProps } from '../Field'
import type { Work } from './useWork'

/** Which interface has the keyboard. It is also the channel under which the command is sent. */
export type Era = 'web' | '5250'

export interface View {
  era: Era
  /** Both interfaces side by side. Only used where the window is wide enough. */
  compare: boolean
}

export interface EraStores {
  view: Store<View>
  /** Field in use, so that the other interface can mark its twin. */
  field: Store<string | undefined>
}

const isView = (value: unknown): value is View => typeof value === 'object' && value !== null && ['web', '5250'].includes((value as View).era) && typeof (value as View).compare === 'boolean'
const isField = (value: unknown): value is string | undefined => value === undefined || typeof value === 'string'

/** Shared by every user: how someone likes to look at a page says nothing about the money. */
export function eraStores(name: string): () => EraStores {
  let stores: EraStores | undefined
  onWorkspaceReset(() => {
    stores = undefined
  })
  return () => (stores ??= { view: persistentStore<View>(workspaceSlot(`${name}.view`, isView), { era: 'web', compare: true }), field: persistentStore<string | undefined>(workspaceSlot(`${name}.field`, isField), undefined) })
}

export interface Eras extends View {
  /** Start of the ids of a page. The form of an era is `${name}-${era}`, its fields add their own name. */
  name: string
  field: string | undefined
  channel: CommandChannel
  setEra: (era: Era) => void
  setCompare: (compare: boolean) => void
  setField: (field: string | undefined) => void
}

export function useEras(name: string, of: () => EraStores): Eras {
  const { view, field } = of()
  const current = useStore(view)
  return {
    ...current,
    name,
    field: useStore(field),
    channel: current.era === '5250' ? '5250' : 'TELLER',
    setEra: (era) => view.set((before) => ({ ...before, era })),
    setCompare: (compare) => view.set((before) => ({ ...before, compare })),
    setField: (next) => field.set(next),
  }
}

export const formOf = ({ name }: Pick<Eras, 'name'>, era: Era): string => `${name}-${era}`
export const fieldIdOf = (eras: Pick<Eras, 'name'>, era: Era, field: string): string => `${formOf(eras, era)}-${field}`

/** What every field of one interface needs: its id, its problem, and whether its twin is in use. */
export const controlsOf =
  <Draft>(eras: Eras, own: Era, work: Work<Draft>, twinned: boolean) =>
  (field: string): Required<Pick<ControlProps, 'id' | 'invalid' | 'twin'>> & { readOnly: boolean; onFocus: () => void } => ({
    id: fieldIdOf(eras, own, field),
    invalid: work.errorOf(field) !== undefined,
    readOnly: work.readOnly,
    twin: twinned && eras.era !== own && eras.field === field,
    onFocus: () => {
      eras.setField(field)
      if (eras.era !== own) eras.setEra(own)
    },
  })
