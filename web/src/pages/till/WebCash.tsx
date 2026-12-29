import { useT } from '@/i18n/core'
import { posting } from '@/i18n/posting.id'
import { till as words } from '@/i18n/till.id'
import { add, formatMoneyWithSymbol, subtract } from '@/lib/money'
import { AccountCombobox, AccountEcho } from '@/ui/AccountCombobox'
import { Button } from '@/ui/Button'
import { FieldRow, FormGrid, TextInput } from '@/ui/Field'
import { AmountEcho, MoneyInput } from '@/ui/MoneyInput'
import { PolicyNote } from '@/ui/posting/EffectBlock'
import { WebSide } from '@/ui/posting/EraPage'
import { controlsOf } from '@/ui/posting/eras'
import { PreviewEntries } from '@/ui/posting/PreviewEntries'
import { CountField } from './CountField'
import { COUNT_FIELD } from './rules'
import styles from './Till.module.css'
import type { CashControls } from './useCash'

export function WebCash({ desk, twinned }: { desk: CashControls; twinned: boolean }) {
  const t = useT(posting)
  const say = useT(words)
  const { kind, work, eras, open, amount, counted, lines, policy, help } = desk
  const { draft, change, errorOf, readOnly } = work
  const control = controlsOf(eras, 'web', work, twinned)
  const [account, money, narrative, pieces] = [control('account'), control('amount'), control('narrative'), control('pieces')]
  const label = t(kind === 'deposit' ? 'to' : 'from')
  return (
    <WebSide
      work={work}
      eras={eras}
      effect={
        <>
          <PreviewEntries title={t('entries')} lines={lines} waiting={t('entries.waiting')} />
          {/* Once the outcome is open, the till may contain this cash already, and nobody can say what is in it afterwards. */}
          {amount && open && work.intent.phase.at !== 'UNKNOWN' && (
            <dl className={styles.tillEffect}>
              <div>
                <dt>{say('cash.now')}</dt>
                <dd>{formatMoneyWithSymbol(open.expectedAmount, 'IDR')}</dd>
              </div>
              <div>
                <dt>{say('cash.after')}</dt>
                <dd>{formatMoneyWithSymbol((kind === 'deposit' ? add : subtract)(open.expectedAmount, amount), 'IDR')}</dd>
              </div>
            </dl>
          )}
          {(lines.length > 0 || policy.blocked) && <PolicyNote policy={policy} />}
          <p className="visually-hidden" role="status">
            {amount && counted === amount ? say('count.matches') : ''}
          </p>
        </>
      }
    >
      <FormGrid>
        <FieldRow id={account.id} label={label} error={errorOf('account')} hint={<AccountEcho text={draft.account} />}>
          <AccountCombobox {...account} hinted label={label} value={draft.account} onChange={(next) => change({ account: next })} />
        </FieldRow>
        <FieldRow id={money.id} label={say(`${kind}.amount`)} error={errorOf('amount')} hint={errorOf('amount') ? undefined : <AmountEcho text={draft.amount} currency="IDR" />}>
          <MoneyInput {...money} hinted={!errorOf('amount')} currency="IDR" value={draft.amount} onChange={(next) => change({ amount: next })} />
        </FieldRow>
        <FieldRow id={narrative.id} label={t('receipt.description')} optional>
          <TextInput {...narrative} maxLength={140} value={draft.narrative} onChange={(event) => change({ narrative: event.target.value })} />
        </FieldRow>
      </FormGrid>
      <CountField
        id={pieces.id}
        label={say(`${kind}.count`)}
        pieces={draft.pieces}
        onChange={(next) => change({ pieces: next })}
        readOnly={readOnly}
        error={errorOf(COUNT_FIELD)}
        expected={amount}
        help={
          !readOnly && (
            <Button className={styles.countHelp} onClick={help.run} disabled={kind === 'withdrawal' && !amount}>
              {help.label}
            </Button>
          )
        }
        twin={twinned && eras.era !== 'web' && eras.field?.startsWith('pieces-') ? Number(eras.field.slice(7)) : undefined}
        onFocus={(note) => control(`pieces-${note}`).onFocus()}
      />
    </WebSide>
  )
}
