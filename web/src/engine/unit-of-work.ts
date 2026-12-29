/**
 * The only writer of engine state. Each change records its inverse, so rollback restores the exact
 * previous state without copying it. Commit forgets the inverses.
 */
type Writable<T> = { -readonly [K in keyof T]: T[K] }

/** As a property of its own. A plain assignment would change the prototype when somebody calls a request `__proto__`. */
const define = (target: object, key: string, value: unknown) => Object.defineProperty(target, key, { value, writable: true, enumerable: true, configurable: true })

export class UnitOfWork {
  private inverses: (() => void)[] = []

  patch<T extends object>(target: T, changes: Partial<Writable<T>>): void {
    const writable = target as Record<string, unknown>
    for (const [key, value] of Object.entries(changes)) this.assign(writable, key, value)
  }

  put<T>(target: Readonly<Record<string, T>>, key: string, value: T): void {
    this.assign(target as Record<string, unknown>, key, value)
  }

  append<T>(target: readonly T[], item: T): void {
    const list = target as T[]
    list.push(item)
    this.inverses.push(() => list.pop())
  }

  commit(): void {
    this.inverses = []
  }

  rollback(): void {
    for (let index = this.inverses.length - 1; index >= 0; index -= 1) this.inverses[index]?.()
    this.inverses = []
  }

  private assign(target: Record<string, unknown>, key: string, value: unknown): void {
    const existed = Object.hasOwn(target, key)
    const previous = target[key]
    this.inverses.push(() => {
      if (existed) define(target, key, previous)
      else delete target[key]
    })
    define(target, key, value)
  }
}
