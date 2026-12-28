import { createStore } from '@/lib/store'

/** True once the whole application is kept in this browser and opens without a network. */
export const offlineStore = createStore(false)

/** The policy of the site lets a script come only from an address this names. */
const WORKER = './sw.js'
type Policies = { createPolicy(name: string, rules: { createScriptURL(url: string): string }): { createScriptURL(url: string): string } }
function workerAddress(): string {
  const { trustedTypes } = window as Window & { trustedTypes?: Policies }
  if (!trustedTypes) return WORKER
  const policy = trustedTypes.createPolicy('nexus400', {
    createScriptURL(url) {
      if (url !== WORKER) throw new TypeError(`${url} is not the worker of this site.`)
      return url
    },
  })
  return policy.createScriptURL(WORKER)
}

/** Starts after the page is ready, so that the first visit does not wait for pages nobody asked for yet. */
export async function keepForOffline(): Promise<void> {
  const { connection } = navigator as Navigator & { connection?: { saveData?: boolean } }
  if (!('serviceWorker' in navigator) || connection?.saveData) return
  try {
    await navigator.serviceWorker.register(workerAddress())
    await navigator.serviceWorker.ready
    offlineStore.set(true)
  } catch {
    // A private window or a policy may refuse it. The site works the same, only not without a network.
  }
}
