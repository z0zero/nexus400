import type { BankClient, CommandOptions, CommandOutcome, CommandSender } from '@/data/client'
import type { SimulationEngine } from '@/engine'
import type { Operation, PayloadOf } from '@/data/contract'
import { newRequestKey } from '@/data/intent'

/** Sends a command and fails the test with the reason when it was refused. RAIL is the channel of an incoming payment, which no page can send. */
export async function must<O extends Operation>(client: CommandSender, operation: O, payload: PayloadOf<O>, channel: CommandOptions['channel'] | 'RAIL' = 'TELLER') {
  const outcome: CommandOutcome = await client.command(operation, payload, { requestKey: newRequestKey(), channel: channel as CommandOptions['channel'] })
  if (outcome.kind !== 'RESULT' || outcome.result.error) throw new Error(`${operation}: ${JSON.stringify(outcome)}`)
  return outcome.result
}

/** Ends the business day and leaves it closed, so that the bank takes no posting. Ends as the default teller. */
export async function endDay(client: BankClient): Promise<void> {
  for (const till of (await client.read('tills', {})).items) if (till.status === 'OPEN') await must(client, 'TILL_CLOSE', { countedAmount: till.expectedAmount })
  client.demo!.actAs('OPER01')
  await must(client, 'BATCH_RUN', (await client.read('system/business-day', {})).requiredBatch)
  client.demo!.actAs('TELLER01')
}

/** Ends the business day and starts the next one, as many times as asked. Ends as the default teller. */
export async function closeDays(client: BankClient, days: number, during?: (day: number) => Promise<unknown>): Promise<void> {
  const demo = client.demo!
  for (let day = 0; day < days; day += 1) {
    await during?.(day)
    await endDay(client)
    demo.actAs('OPER01')
    // The bank names the batch that has to run next: month end where it applies, then start of day.
    while ((await client.read('system/business-day', {})).state !== 'OPEN') await must(client, 'BATCH_RUN', (await client.read('system/business-day', {})).requiredBatch)
    demo.actAs('TELLER01')
  }
}

/** Changes the balance of one account behind the back of the books, the one thing no command can do. */
export function alterBalance(engine: SimulationEngine, accountNo: string, ledgerBalance: string): SimulationEngine {
  const snapshot = JSON.parse(engine.snapshot()) as { state: { accounts: Record<string, { ledgerBalance: string }> } }
  snapshot.state.accounts[accountNo]!.ledgerBalance = ledgerBalance
  engine.restore(JSON.stringify(snapshot))
  return engine
}
