import type { ExecutionMode } from '@/data/contract'

/** An answer as an engine gives it: signed with its name. */
export const reply = (status: number, body: unknown, engine: ExecutionMode = 'REFERENCE') => new Response(JSON.stringify(body), { status, headers: { 'X-Nexus-Execution-Mode': engine } })

/** An answer that no engine wrote. */
export const proxyPage = (status: number, body = '<html>nginx</html>') => new Response(body, { status })

export const refusal = (symbol: string) => ({ error: { code: 'NXB0000', symbol, message: symbol } })
