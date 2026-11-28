/**
 * Sync bookkeeping of this device, kept in localStorage (survives reloads and
 * offline periods): where the last sync ended and which local changes the
 * server has not received yet.
 *
 * Every change is a read-modify-write of one key, so tabs of the same site do
 * not overwrite each other's pending changes.
 */
import type { AnswerRecord, SessionResult } from '../types/progress.ts'
import { answerKey } from './protocol.ts'

export interface SyncState {
  /** Data generation of the account this device has; null = never synced (merge on next sync). */
  epoch: number | null
  cursor: number
  /** When this device last changed settings / unfinished tests (or adopted them from the server). */
  settingsAt: number
  sessionsAt: number
  settingsDirty: boolean
  sessionsDirty: boolean
  /** The progress was reset or imported here (ms; 0 = no): the next sync replaces the account's data. */
  replaceAt: number
  answers: AnswerRecord[]
  results: SessionResult[]
}

export interface KeyValue {
  get(key: string): string | null
  set(key: string, value: string): void
  remove(key: string): void
}

export const browserKv: KeyValue = {
  get: (k) => {
    try {
      return localStorage.getItem(k)
    } catch {
      return null
    }
  },
  set: (k, v) => {
    try {
      localStorage.setItem(k, v)
    } catch (e) {
      console.error('localStorage write failed', e)
    }
  },
  remove: (k) => {
    try {
      localStorage.removeItem(k)
    } catch {
      /* ignore */
    }
  },
}

export function memoryKv(): KeyValue {
  const m = new Map<string, string>()
  return { get: (k) => m.get(k) ?? null, set: (k, v) => void m.set(k, v), remove: (k) => void m.delete(k) }
}

const fresh = (): SyncState => ({ epoch: null, cursor: 0, settingsAt: 0, sessionsAt: 0, settingsDirty: false, sessionsDirty: false, replaceAt: 0, answers: [], results: [] })

/** What a sync request carried, to clear exactly that from the outbox afterwards. */
export interface Sent {
  answerKeys: Set<string>
  resultIds: Set<string>
  settingsAt: number | null
  sessionsAt: number | null
  replaceAt: number
}

export class Outbox {
  private kv: KeyValue
  private key: string

  constructor(kv: KeyValue = browserKv, key = 'pdr-sync') {
    this.kv = kv
    this.key = key
  }

  read(): SyncState {
    const raw = this.kv.get(this.key)
    if (!raw) return fresh()
    try {
      return { ...fresh(), ...(JSON.parse(raw) as Partial<SyncState>) }
    } catch {
      return fresh()
    }
  }

  private update(fn: (s: SyncState) => void) {
    const s = this.read()
    fn(s)
    this.kv.set(this.key, JSON.stringify(s))
  }

  /** Forget everything (logout) or start over for a new account (login). */
  clear() {
    this.kv.remove(this.key)
  }

  get pending(): number {
    const s = this.read()
    return s.answers.length + s.results.length + (s.settingsDirty ? 1 : 0) + (s.sessionsDirty ? 1 : 0) + (s.replaceAt || s.epoch === null ? 1 : 0)
  }

  addAnswer(a: AnswerRecord) {
    this.update((s) => void s.answers.push(a))
  }

  addResult(r: SessionResult) {
    this.update((s) => void s.results.push(r))
  }

  touchSettings(now = Date.now()) {
    this.update((s) => {
      s.settingsAt = Math.max(now, s.settingsAt + 1)
      s.settingsDirty = true
    })
  }

  touchSessions(now = Date.now()) {
    this.update((s) => {
      s.sessionsAt = Math.max(now, s.sessionsAt + 1)
      s.sessionsDirty = true
    })
  }

  /** Reset / import: everything local is sent as a whole next time, so the queue is dropped. */
  markReplace(now = Date.now()) {
    this.update((s) => {
      s.replaceAt = Math.max(now, s.replaceAt + 1)
      s.answers = []
      s.results = []
      s.settingsAt = Math.max(now, s.settingsAt + 1)
      s.sessionsAt = Math.max(now, s.sessionsAt + 1)
      s.settingsDirty = s.sessionsDirty = false
    })
  }

  /** After a successful sync: new cursor/epoch, clock of adopted registers, and the sent items are done. */
  acknowledge(sent: Sent, res: { epoch: number; cursor: number; clock: { settingsAt: number; sessionsAt: number } }) {
    this.update((s) => {
      s.epoch = res.epoch
      s.cursor = res.cursor
      s.answers = s.answers.filter((a) => !sent.answerKeys.has(answerKey(a)))
      s.results = s.results.filter((r) => !sent.resultIds.has(r.id))
      if (sent.replaceAt && s.replaceAt === sent.replaceAt) s.replaceAt = 0
      // A register changed again while the request was in flight stays dirty.
      if (sent.settingsAt !== null && s.settingsAt === sent.settingsAt) s.settingsDirty = false
      if (sent.sessionsAt !== null && s.sessionsAt === sent.sessionsAt) s.sessionsDirty = false
      if (res.clock.settingsAt > s.settingsAt) s.settingsAt = res.clock.settingsAt
      if (res.clock.sessionsAt > s.sessionsAt) s.sessionsAt = res.clock.sessionsAt
    })
  }

  /** The account was reset elsewhere: local pending changes belong to the old data. */
  dropPending(res: { epoch: number; cursor: number; clock: { settingsAt: number; sessionsAt: number } }) {
    this.update((s) => {
      Object.assign(s, fresh(), { epoch: res.epoch, cursor: res.cursor, ...res.clock })
    })
  }
}
