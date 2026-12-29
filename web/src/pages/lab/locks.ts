/**
 * A model of the record locks of a database, small enough to read. A program holds what it was granted until it ends.
 * It says nothing about the speed or the choices of a real database: whoever closes the circle is told, nothing more.
 */
export class LockTable {
  readonly #holder = new Map<string, string>()
  readonly #waiting = new Map<string, string>()

  /** Asks for one record. DEADLOCK means that the holder waits, directly or through others, for the program that asks. */
  request(program: string, record: string): 'GRANTED' | 'WAITS' | 'DEADLOCK' {
    const holder = this.#holder.get(record)
    if (holder === undefined || holder === program) {
      this.#holder.set(record, program)
      this.#waiting.delete(program)
      return 'GRANTED'
    }
    this.#waiting.set(program, record)
    return this.#waitsFor(holder, program) ? 'DEADLOCK' : 'WAITS'
  }

  /** The program ends, by commit or by rollback. */
  release(program: string): void {
    this.#waiting.delete(program)
    for (const [record, holder] of [...this.#holder]) if (holder === program) this.#holder.delete(record)
  }

  #waitsFor(program: string, target: string): boolean {
    const seen = new Set<string>()
    for (let current: string | undefined = program; current !== undefined && !seen.has(current); ) {
      if (current === target) return true
      seen.add(current)
      const record = this.#waiting.get(current)
      current = record === undefined ? undefined : this.#holder.get(record)
    }
    return false
  }
}
