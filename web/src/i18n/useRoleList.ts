import { common } from './common.id'
import { useT } from './core'
import { useNames } from './useNames'

/** 'head teller, branch manager or back office', in the language of the page. */
export function useRoleList(): (roles: readonly string[]) => string {
  const t = useT(common)
  const name = useNames()
  return (roles) => {
    const words = roles.map((role) => name('role', role)).map((word) => word.charAt(0).toLowerCase() + word.slice(1))
    const last = words.at(-1) ?? ''
    return words.length < 2 ? last : t('list.or', { list: words.slice(0, -1).join(', '), last })
  }
}
