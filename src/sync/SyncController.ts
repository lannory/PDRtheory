/**
 * Keeps the local progress and the account on the sync server in step.
 *
 * - Local changes are queued by SyncedStorage and pushed shortly after
 *   (answers / results within seconds; settings and the running test's
 *   position at most every 10 s, the exam timer saves every second).
 * - Changes from other devices are pulled on start, when the tab becomes
 *   visible again, when the network comes back and every minute.
 * - The first sync of a device merges its local progress into the account.
 */
import type { AppStore } from '../state/AppStore.ts'
import type { ProgressSnapshot } from '../storage/StorageAdapter.ts'
import { ApiError, SessionExpired, type AuthClient } from './api.ts'
import { mergeRemote, snapshotFromRemote } from './merge.ts'
import type { Outbox, Sent } from './outbox.ts'
import { answerKey, type AuthUser, type Register, type SessionsValue, type SyncRequest, type SyncResponse } from './protocol.ts'
import type { ChangeKind, SyncedStorage } from './SyncedStorage.ts'

export type SyncState = 'off' | 'expired' | 'idle' | 'syncing' | 'offline' | 'error'

export interface SyncStatus {
  state: SyncState
  user: AuthUser | null
  lastSyncAt: number | null
  error: string | null
  pending: number
}

const DELAY: Record<ChangeKind, number> = { data: 2_000, register: 10_000 }
const PULL_EVERY_MS = 60_000
const RETRY_MS = 30_000

export class SyncController {
  private store: AppStore
  private storage: SyncedStorage
  private outbox: Outbox
  private auth: AuthClient
  private listeners = new Set<() => void>()
  private status: SyncStatus
  private timer: ReturnType<typeof setTimeout> | null = null
  private timerAt = 0
  private running: Promise<void> | null = null
  private again = false
  private detach: (() => void) | null = null

  constructor(store: AppStore, storage: SyncedStorage, outbox: Outbox, auth: AuthClient) {
    this.store = store
    this.storage = storage
    this.outbox = outbox
    this.auth = auth
    this.status = { state: 'off', user: auth.user, lastSyncAt: null, error: null, pending: 0 }
    storage.onChange = (kind) => {
      this.set({ pending: this.outbox.pending })
      this.schedule(DELAY[kind])
    }
  }

  getStatus = (): SyncStatus => this.status
  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }

  private set(patch: Partial<SyncStatus>) {
    this.status = { ...this.status, ...patch }
    for (const fn of this.listeners) fn()
  }

  /** On app start. */
  start() {
    const user = this.auth.user
    if (!user) return this.set({ state: 'off', user: null })
    // Keep queueing even when the session expired: logging in again sends it all.
    this.storage.enabled = true
    if (!this.auth.loggedIn) return this.set({ state: 'expired', user, pending: this.outbox.pending })
    this.set({ state: 'idle', user, pending: this.outbox.pending })
    this.listen()
    void this.syncNow()
  }

  stop() {
    this.detach?.()
    this.detach = null
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
  }

  private listen() {
    if (this.detach || typeof window === 'undefined') return
    const onVisibility = () => {
      // Leaving the tab: send what is queued; coming back: fetch other devices' changes.
      void this.syncNow({ keepalive: document.visibilityState === 'hidden' })
    }
    const onOnline = () => void this.syncNow()
    const interval = window.setInterval(() => document.visibilityState === 'visible' && void this.syncNow(), PULL_EVERY_MS)
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('online', onOnline)
    this.detach = () => {
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('online', onOnline)
      window.clearInterval(interval)
    }
  }

  /** Runs a sync at most `delayMs` from now (an earlier pending run is kept). */
  private schedule(delayMs: number) {
    if (!this.auth.loggedIn) return
    const at = Date.now() + delayMs
    if (this.timer && this.timerAt <= at) return
    if (this.timer) clearTimeout(this.timer)
    this.timerAt = at
    this.timer = setTimeout(() => {
      this.timer = null
      void this.syncNow()
    }, delayMs)
  }

  /* --- account ------------------------------------------------------------- */

  serverAvailable(): Promise<boolean> {
    return this.auth.health()
  }

  async login(email: string, password: string, mode: 'login' | 'register'): Promise<void> {
    const previous = this.auth.user
    const user = mode === 'register' ? await this.auth.register(email, password) : await this.auth.login(email, password)
    // The email decides whose progress this is (an account deleted and registered again gets a new id or reuses one).
    if (previous && previous.email !== user.email) {
      // Progress here belongs to another account (its session had expired): don't merge it into this one.
      this.storage.enabled = false
      await this.store.replaceProgress(emptyProgress(this.store.snapshot()))
    }
    // Always start with a full merge: the account may have lost data this device still has
    // (e.g. it was deleted and registered again), which an incremental sync would never resend.
    this.outbox.clear()
    this.storage.enabled = true
    this.set({ state: 'idle', user, error: null, pending: this.outbox.pending })
    this.listen()
    await this.syncNow()
  }

  /**
   * Logs out and removes the account's progress from this device (it stays in
   * the account). Returns false if there are changes the server has not got yet
   * and `force` is not set.
   */
  async logout(force = false): Promise<boolean> {
    if (this.auth.loggedIn && this.outbox.pending) await this.syncNow()
    if (this.outbox.pending && !force) return false
    this.stop()
    await this.auth.logout()
    this.outbox.clear()
    this.storage.enabled = false
    await this.store.replaceProgress(emptyProgress(this.store.snapshot()))
    this.set({ state: 'off', user: null, error: null, pending: 0, lastSyncAt: null })
    return true
  }

  /* --- sync ---------------------------------------------------------------- */

  /** Syncs now (waits for a run in progress and runs again if needed). */
  async syncNow(opts: { keepalive?: boolean } = {}): Promise<void> {
    if (!this.auth.loggedIn) return
    if (this.timer) {
      clearTimeout(this.timer)
      this.timer = null
    }
    if (this.running) {
      this.again = true
      return this.running
    }
    this.running = this.loop(opts).finally(() => (this.running = null))
    return this.running
  }

  private async loop(opts: { keepalive?: boolean }) {
    do {
      this.again = false
      await this.once(opts)
    } while (this.again && this.auth.loggedIn)
  }

  private async once(opts: { keepalive?: boolean }) {
    this.set({ state: 'syncing' })
    const { req, sent } = this.buildRequest()
    let res: SyncResponse
    try {
      const body = JSON.stringify(req)
      res = await this.auth.request<SyncResponse>('/api/sync', req, { keepalive: !!opts.keepalive && body.length < 60_000 })
    } catch (e) {
      if (e instanceof SessionExpired) return this.set({ state: 'expired', error: e.message })
      const offline = e instanceof ApiError && e.status === 0
      this.set({ state: offline ? 'offline' : 'error', error: e instanceof Error ? e.message : String(e) })
      this.schedule(RETRY_MS)
      return
    }
    await this.apply(res, sent)
    this.set({ state: 'idle', error: null, lastSyncAt: Date.now(), pending: this.outbox.pending })
    if (this.outbox.pending) this.schedule(DELAY.data)
  }

  private buildRequest(): { req: SyncRequest; sent: Sent } {
    const st = this.outbox.read()
    const local = this.store.snapshot()
    const settings: Register<NonNullable<ProgressSnapshot['settings']>> | null = local.settings ? { value: local.settings, updatedAt: st.settingsAt } : null
    const sessions: Register<SessionsValue> = { value: { session: local.session, paused: local.paused }, updatedAt: st.sessionsAt }
    const sent: Sent = {
      answerKeys: new Set(st.answers.map(answerKey)),
      resultIds: new Set(st.results.map((r) => r.id)),
      settingsAt: null,
      sessionsAt: null,
      replaceAt: st.replaceAt,
    }
    const everything = { answers: local.answers, results: local.results, settings, sessions }

    if (st.replaceAt) {
      sent.settingsAt = st.settingsAt
      sent.sessionsAt = st.sessionsAt
      return { req: { epoch: st.epoch, since: st.cursor, replace: everything }, sent }
    }
    if (st.epoch === null) {
      // First sync of this device: everything it has goes into the account. Unfinished
      // tests count from when they were last touched; settings made before logging in
      // lose to the account's (updatedAt 0) unless the account has none.
      const touched = Math.max(st.sessionsAt, ...[local.session, ...local.paused].map((s) => s?.updatedAt ?? 0))
      sent.settingsAt = st.settingsAt
      sent.sessionsAt = st.sessionsAt
      return { req: { epoch: null, since: 0, push: { ...everything, sessions: { ...sessions, updatedAt: touched } } }, sent }
    }
    if (st.settingsDirty) sent.settingsAt = st.settingsAt
    if (st.sessionsDirty) sent.sessionsAt = st.sessionsAt
    return {
      req: {
        epoch: st.epoch,
        since: st.cursor,
        push: { answers: st.answers, results: st.results, settings: st.settingsDirty ? settings : null, sessions: st.sessionsDirty ? sessions : null },
      },
      sent,
    }
  }

  private async apply(res: SyncResponse, sent: Sent) {
    // Merge into the state as it is now: the user may have answered while the request was in flight.
    const local = this.store.snapshot()
    const st = this.outbox.read()
    const clock = { settingsAt: st.settingsAt, sessionsAt: st.sessionsAt }
    const out = res.reset ? snapshotFromRemote(res, local.settings) : mergeRemote(local, res, clock)
    const ack = { epoch: res.epoch, cursor: res.cursor, clock: out.clock }
    if (res.reset) this.outbox.dropPending(ack)
    else this.outbox.acknowledge(sent, ack)
    if (!out.changed) return
    this.store.adoptSnapshot(out.snapshot)
    await this.storage.writeRemote(out.snapshot, out.delta).catch((e: unknown) => console.error('Saving synced progress locally failed', e))
  }
}

function emptyProgress(s: ProgressSnapshot): ProgressSnapshot {
  return { settings: s.settings, answers: [], stats: [], results: [], session: null, paused: [] }
}
