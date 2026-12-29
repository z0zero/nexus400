import { SimulationEngine } from '@/engine'
import type { BankClient, CommandOutcome, DemoControls } from './client'
import type { DataOf, Operation, ParamsOf, PayloadOf, Resource } from './contract'
import { createSimClient } from './sim-client'

/** A bank to break: fresh from the core seed, in memory only, and never the bank of this tab. */
export interface LabBank {
  client: BankClient
  controls: DemoControls
  /** Sends one command as a member of staff. The key is given, because reusing keys is what some experiments are about. */
  send: <O extends Operation>(userId: string, operation: O, payload: PayloadOf<O>, requestKey: string) => Promise<CommandOutcome>
  readAs: <R extends Resource>(userId: string, resource: R, params: ParamsOf<R>) => Promise<DataOf<R>>
}

export function openLabBank(): LabBank {
  const client = createSimClient(SimulationEngine.fromCoreSeed(), { keep: false })
  const controls = client.demo!
  return {
    client,
    controls,
    send: (userId, operation, payload, requestKey) => controls.senderAs(userId).command(operation, payload, { requestKey, channel: 'TELLER' }),
    readAs(userId, resource, params) {
      controls.actAs(userId)
      return client.read(resource, params)
    },
  }
}
