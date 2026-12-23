export const apiUrl = (import.meta.env.VITE_API_URL || '')
  .replace(/\/+$/, '')

export const healthUrl = `${apiUrl}/api/health`

export async function checkBackend(signal: AbortSignal): Promise<void> {
  const response = await fetch(healthUrl, { signal, cache: 'no-store' })
  if (!response.ok) {
    throw new Error(`Health check failed with HTTP ${response.status}`)
  }

  const result = await response.json()
  if (result?.status !== 'ok') {
    throw new Error('Unexpected health response')
  }
}
