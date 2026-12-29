import { compose, isThere, start } from './stack'

/** Uses the project when it is there already. Otherwise builds and starts it, and removes it with its data at the end. */
export default function setup(): (() => void) | undefined {
  if (isThere()) {
    start()
    return undefined
  }
  const remove = () => void compose('down', '--volumes', '--remove-orphans')
  try {
    compose('build')
    start()
  } catch (error) {
    remove()
    throw error
  }
  return remove
}
