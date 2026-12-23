import { apiUrl } from './health'
import type { Source, TaskHint } from '../robotics/commands/commands'

export interface ProviderStatus { available: boolean; connected: boolean | null; model: string | null; detail: string; configured?: boolean }
export interface ProvidersStatus { preferred: Source; gemini: ProviderStatus; ollama: ProviderStatus }

async function query<T>(path: string, signal: AbortSignal, payload?: unknown) {
  const response = await fetch(apiUrl + '/api/ai/' + path, {
    signal, cache: 'no-store',
    ...(payload === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) }),
  })
  const body = await response.json()
  if (!response.ok) throw Error(typeof body.detail === 'string' ? body.detail : 'AI request failed with HTTP ' + response.status + '.')
  return body as T
}

export const getAiStatus = (signal: AbortSignal) => query<ProvidersStatus>('providers', signal)
export const requestInterpretation = (provider: Exclude<Source, 'deterministic'>, instruction: string, tasks: readonly TaskHint[], context: object, recent: string[], signal: AbortSignal) =>
  query<{ schemaVersion: number; source: string; actions: unknown; explanation: string }>('interpret', signal, { provider, instruction, tasks, context, recent })
