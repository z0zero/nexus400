import type { BankClient } from '@/data/client'

/** Answers a command at once and every read after it only when released, as a slow line would. */
export function slowAfterCommand(client: BankClient) {
  let release: () => void = () => undefined
  let gate: Promise<void> | undefined
  const slow: BankClient = {
    ...client,
    read: async (resource, params, signal) => {
      await gate
      return client.read(resource, params, signal)
    },
    command: async (operation, payload, options) => {
      const outcome = await client.command(operation, payload, options)
      gate = new Promise((resolve) => (release = resolve))
      return outcome
    },
  }
  return { slow, release: () => release() }
}
