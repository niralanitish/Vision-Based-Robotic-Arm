import type { ExecutionRecord } from './executionRecord.ts'

const prefix = 'robot-arm.execution.pending.v1.'
const key = (id: string) => prefix + id
type QueueStorage = Pick<Storage, 'length' | 'key' | 'getItem' | 'setItem' | 'removeItem'>
interface QueueState { pending: number; warning: string; synced?: boolean }

export class ExecutionOutbox {
  private readonly pending = new Map<string, ExecutionRecord>()
  private writing = false
  private warning = ''
  private readonly storage: () => QueueStorage
  private readonly writer: (record: ExecutionRecord) => Promise<unknown>
  private readonly changed: (state: QueueState) => void

  constructor(storage: () => QueueStorage, writer: (record: ExecutionRecord) => Promise<unknown>,
    changed: (state: QueueState) => void) {
    this.storage = storage
    this.writer = writer
    this.changed = changed
    this.readPending()
  }

  private readPending() {
    try {
      const storage = this.storage()
      for (let i = 0; i < storage.length; i++) {
        const name = storage.key(i)
        if (!name?.startsWith(prefix)) continue
        const raw = storage.getItem(name)
        if (!raw) continue
        try {
          const record = JSON.parse(raw) as ExecutionRecord
          if (!record || typeof record.id !== 'string' || name !== key(record.id) || record.mode !== 'simulation') throw new Error()
          const queued = this.pending.get(record.id)
          if (!queued || (queued.status === 'running' && record.status !== 'running')) this.pending.set(record.id, record)
        } catch { this.warning = 'A browser execution record could not be read and was preserved.' }
      }
    } catch { this.warning = 'Browser storage is unavailable. Pending results can be retained in memory only.' }
  }

  snapshot() { return { pending: this.pending.size, warning: this.warning } }

  enqueue(record: ExecutionRecord) {
    this.pending.set(record.id, record)
    try {
      this.storage().setItem(key(record.id), JSON.stringify(record))
    } catch {
      this.warning = 'Browser storage is unavailable or full. This pending result is retained in memory.'
    }
    this.changed(this.snapshot())
  }

  async flush() {
    if (this.writing) return
    this.writing = true
    try {
      this.readPending()
      const attempted = new Set<string>()
      for (const id of this.pending.keys()) {
        if (attempted.has(id)) continue
        attempted.add(id)
        let record = this.pending.get(id)
        while (record) {
          try {
            await this.writer(record)
          } catch (error) {
            if (this.pending.get(id) !== record) {
              record = this.pending.get(id)
              continue
            }
            this.warning = 'An execution result has not synced. Retry after reconnecting. ' + (error as Error).message
            this.changed(this.snapshot())
            break
          }
          if (this.pending.get(id) === record) {
            this.pending.delete(id)
            try {
              const storage = this.storage()
              if (storage.getItem(key(id)) === JSON.stringify(record)) storage.removeItem(key(id))
              if (!this.pending.size) this.warning = ''
            } catch { this.warning = 'Database write succeeded, but the browser retry record could not be removed.' }
          }
          this.changed({ ...this.snapshot(), synced: true })
          record = this.pending.get(id)
        }
      }
    } finally {
      this.writing = false
    }
  }
}
