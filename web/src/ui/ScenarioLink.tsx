import { href } from '@/lib/router'

/** Leads from the number of a shared scenario to its steps, its expected document and what each engine gave. */
export function ScenarioLink({ scenario }: { scenario: string }) {
  return (
    <a className="mono nowrap" href={href(`/parity/${scenario}`)}>
      {scenario}
    </a>
  )
}
