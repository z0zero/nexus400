import { useT } from '@/i18n/core'
import { common } from '@/i18n/common.id'
import { transfer } from '@/i18n/transfer.id'
import { formatMoneyWithSymbol } from '@/lib/money'
import { AccountCombobox, AccountEcho } from '@/ui/AccountCombobox'
import { Entries } from '@/ui/Entries'
import { ErrorSummary } from '@/ui/ErrorSummary'
import { FieldRow, FormGrid, TextInput } from '@/ui/Field'
import { AmountEcho, MoneyInput } from '@/ui/MoneyInput'
import type { TransferField } from './rules'
import type { TransferControls } from './useTransfer'
import styles from './Transfer.module.css'

export const WEB_FORM = 'transfer-web'
export const webId = (field: TransferField) => `web-${field}`

export function WebTransfer({ desk, twinned }: { desk: TransferControls; twinned: boolean }) {
  const t = useT(transfer)
  const word = useT(common)
  const { draft, change, readOnly, currency, problems, attempt } = desk
  const errorOf = (field: TransferField) => problems.find((problem) => problem.field === field)?.text
  const control = (field: TransferField) => ({
    id: webId(field),
    invalid: errorOf(field) !== undefined,
    readOnly,
    twin: twinned && desk.view.era === '5250' && desk.field === field,
    onFocus: () => {
      desk.setField(field)
      desk.setEra('web')
    },
  })
  return (
    <div className={styles.web}>
      <form
        id={WEB_FORM}
        noValidate
        onSubmit={(event) => {
          event.preventDefault()
          void desk.review()
        }}
      >
        {desk.view.era === 'web' && <ErrorSummary attempt={attempt} errors={problems.map(({ field, text }) => ({ field: webId(field), text }))} />}
        <FormGrid>
          <FieldRow id={webId('from')} label={t('from')} error={errorOf('from')} hint={<AccountEcho text={draft.from} />}>
            <AccountCombobox {...control('from')} hinted label={t('from')} value={draft.from} except={draft.to} onChange={(from) => change({ from })} />
          </FieldRow>
          <FieldRow id={webId('to')} label={t('to')} error={errorOf('to')} hint={<AccountEcho text={draft.to} />}>
            <AccountCombobox {...control('to')} hinted label={t('to')} value={draft.to} except={draft.from} onChange={(to) => change({ to })} />
          </FieldRow>
          <FieldRow id={webId('amount')} label={t('amount', { currency })} error={errorOf('amount')} hint={errorOf('amount') ? undefined : <AmountEcho text={draft.amount} currency={currency} />}>
            <MoneyInput {...control('amount')} hinted={!errorOf('amount')} currency={currency} value={draft.amount} onChange={(amount) => change({ amount })} />
          </FieldRow>
          <FieldRow id={webId('narrative')} label={t('narrative')} optional>
            <TextInput {...control('narrative')} maxLength={140} value={draft.narrative} onChange={(event) => change({ narrative: event.target.value })} />
          </FieldRow>
        </FormGrid>
        {/* The visible button sits in the key bar. This one keeps Enter working where that bar is hidden. */}
        <button type="submit" className="visually-hidden" tabIndex={-1} aria-hidden="true">
          {word('key.enter')}
        </button>
      </form>
      <div className={styles.entries}>
        <Entries title={t('entries')} currency={currency} lines={desk.lines} waiting={t('entries.waiting')} />
        {desk.needsApproval && desk.lines.length > 0 && <p className={styles.note}>{t('overAuthority', { limit: formatMoneyWithSymbol(desk.authority, currency) })}</p>}
      </div>
    </div>
  )
}
