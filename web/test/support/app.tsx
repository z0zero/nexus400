import { render } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { App } from '@/app/App'
import { SessionProvider } from '@/app/SessionProvider'
import type { BankClient } from '@/data/client'
import { BankContext } from '@/data/context'
import { QueryCache } from '@/data/query'
import { createSimClient } from '@/data/sim-client'

/** The whole application at one address, on the real simulation engine. */
export function openApp(path = '/', client: BankClient = createSimClient()) {
  window.location.hash = path
  return { client, user: userEvent.setup(), ...render(<App client={client} />) }
}

/** One component inside the providers every page has. */
export function mount(children: ReactNode, client: BankClient = createSimClient()) {
  const bank = { client, cache: new QueryCache() }
  return {
    client,
    user: userEvent.setup(),
    ...render(
      <BankContext value={bank}>
        <SessionProvider>{children}</SessionProvider>
      </BankContext>,
    ),
  }
}

/** Pretends a window width for the media queries of the layout. */
export function setWidth(width: number): void {
  window.matchMedia = (query: string) =>
    ({
      matches: (/max-width: (\d+)px/.exec(query)?.[1] ? width <= Number(/max-width: (\d+)px/.exec(query)![1]) : true) && (/min-width: (\d+)px/.exec(query)?.[1] ? width >= Number(/min-width: (\d+)px/.exec(query)![1]) : true),
      media: query,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }) as unknown as MediaQueryList
}
