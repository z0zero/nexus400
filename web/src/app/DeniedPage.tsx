import { useT } from '@/i18n/core'
import { common } from '@/i18n/common.id'
import en from '@/i18n/purposes.en'
import { purposes } from '@/i18n/purposes.id'
import { usePageMessage } from '@/lib/dock'
import { Page, Sheet } from '@/ui/Sheet'
import { DeniedState } from '@/ui/States'
import type { PageRoute } from './area'

const hasPurpose = (code: string): code is keyof typeof en => Object.hasOwn(en, code)

/** Who may not open a page still learns what it is for, and so whom to ask. */
export default function DeniedPage({ route, title }: { route: PageRoute; title: string }) {
  const t = useT(common)
  const purpose = useT(purposes)
  usePageMessage({ text: t('denied.title'), tone: 'wait' })
  return (
    <Page title={title} code={route.code} sub={hasPurpose(route.code) && purpose(route.code)}>
      <Sheet>
        <DeniedState permissions={route.permissions} />
      </Sheet>
    </Page>
  )
}
