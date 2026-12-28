/** The subset of JSON Schema used by contracts/schema, enough to validate the output without a dependency. */
interface Schema {
  readonly type?: string | readonly string[]
  readonly enum?: readonly unknown[]
  readonly const?: unknown
  readonly pattern?: string
  readonly minimum?: number
  readonly required?: readonly string[]
  readonly properties?: Readonly<Record<string, Schema>>
  readonly additionalProperties?: boolean | Schema
  readonly items?: Schema
  readonly minItems?: number
  readonly $ref?: string
  readonly $defs?: Readonly<Record<string, Schema>>
}

function typeOf(value: unknown): string {
  if (value === null) return 'null'
  if (Array.isArray(value)) return 'array'
  return Number.isInteger(value) ? 'integer' : typeof value
}

function resolve(schema: Schema, root: Schema): Schema {
  if (!schema.$ref) return schema
  const name = schema.$ref.replace('#/$defs/', '')
  const target = root.$defs?.[name]
  if (!target) throw new Error(`Unknown reference ${schema.$ref}`)
  return target
}

export function violations(value: unknown, declared: Schema, root: Schema = declared, path = '$'): string[] {
  const schema = resolve(declared, root)
  const found: string[] = []
  const type = typeOf(value)
  const allowed = schema.type === undefined ? null : Array.isArray(schema.type) ? schema.type : [schema.type]
  if (allowed && !allowed.includes(type) && !(type === 'integer' && allowed.includes('number'))) return [`${path} is ${type}`]
  if (schema.enum && !schema.enum.includes(value)) found.push(`${path} is not one of ${schema.enum.join(', ')}`)
  if (schema.const !== undefined && schema.const !== value) found.push(`${path} is not ${String(schema.const)}`)
  if (schema.pattern && typeof value === 'string' && !new RegExp(schema.pattern).test(value)) found.push(`${path} does not match ${schema.pattern}`)
  if (schema.minimum !== undefined && typeof value === 'number' && value < schema.minimum) found.push(`${path} is below ${schema.minimum}`)
  if (Array.isArray(value)) {
    if (value.length < (schema.minItems ?? 0)) found.push(`${path} has too few items`)
    if (schema.items) value.forEach((item, index) => found.push(...violations(item, schema.items as Schema, root, `${path}[${index}]`)))
  } else if (type === 'object') {
    const record = value as Record<string, unknown>
    for (const key of schema.required ?? []) if (!(key in record)) found.push(`${path}.${key} is missing`)
    for (const [key, item] of Object.entries(record)) {
      const property = schema.properties?.[key]
      if (property) found.push(...violations(item, property, root, `${path}.${key}`))
      else if (schema.additionalProperties === false) found.push(`${path}.${key} is not allowed`)
      else if (typeof schema.additionalProperties === 'object') found.push(...violations(item, schema.additionalProperties, root, `${path}.${key}`))
    }
  }
  return found
}

export type { Schema }
