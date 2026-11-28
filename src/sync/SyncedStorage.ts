/**
 * StorageAdapter that writes to the local store (IndexedDB) as before and,
 * while the user is logged in, also queues each change in the Outbox for the
 * sync server. Network work happens elsewhere (SyncController).
 */
import type { AnswerRecord, QuestionStat, Session, SessionResult, Settings } from '../types/progress.ts'
import type { ProgressSnapshot, StorageAdapter } from '../storage/StorageAdapter.ts'
import type { MergeDelta } from './merge.ts'
import type { Outbox } from './outbox.ts'
import { answerKey } from './protocol.ts'

export type ChangeKind = 'data' | 'register'

export class SyncedStorage implements StorageAdapter {
  private local: StorageAdapter
  private outbox: Outbox
  /** Queue changes for the server (logged in). */
  enabled = false
  /** Called after a change is queued. */
  onChange: (kind: ChangeKind) => void = () => {}

  constructor(local: StorageAdapter, outbox: Outbox) {
    this.local = local
    this.outbox = outbox
  }

  private queued(kind: ChangeKind, queue: () => void) {
    if (!this.enabled) return
    queue()
    this.onChange(kind)
  }

  async load(): Promise<ProgressSnapshot> {
    const s = await this.local.load()
    // Another tab may have stored the same synced answer too; keep one copy.
    const seen = new Set<string>()
    const answers = s.answers.filter((a) => {
      const k = answerKey(a)
      return !seen.has(k) && (seen.add(k), true)
    })
    return { ...s, answers: answers.sort((x, y) => x.at - y.at) }
  }

  saveSettings(settings: Settings): Promise<void> {
    this.queued('register', () => this.outbox.touchSettings())
    return this.local.saveSettings(settings)
  }

  addAnswer(answer: AnswerRecord, stat: QuestionStat): Promise<void> {
    // Queued first: if the tab dies in between, the server still gets it and sends it back.
    this.queued('data', () => this.outbox.addAnswer(answer))
    return this.local.addAnswer(answer, stat)
  }

  addResult(result: SessionResult): Promise<void> {
    this.queued('data', () => this.outbox.addResult(result))
    return this.local.addResult(result)
  }

  saveSession(session: Session | null): Promise<void> {
    this.queued('register', () => this.outbox.touchSessions())
    return this.local.saveSession(session)
  }

  savePaused(sessions: Session[]): Promise<void> {
    this.queued('register', () => this.outbox.touchSessions())
    return this.local.savePaused(sessions)
  }

  replaceAll(data: ProgressSnapshot): Promise<void> {
    this.queued('data', () => this.outbox.markReplace())
    return this.local.replaceAll(data)
  }

  /** Writes data that came from the server (not queued back). */
  async writeRemote(snapshot: ProgressSnapshot, delta: MergeDelta): Promise<void> {
    // Many new answers (first sync of a device): one big transaction beats thousands of small ones.
    if (delta.all || delta.answers.length > 300) return this.local.replaceAll(snapshot)
    const stats = new Map(delta.stats.map((s) => [s.questionId, s]))
    for (const a of delta.answers) await this.local.addAnswer(a, stats.get(a.questionId)!)
    for (const r of delta.results) await this.local.addResult(r)
    if (delta.settings && snapshot.settings) await this.local.saveSettings(snapshot.settings)
    if (delta.sessions) {
      await this.local.saveSession(snapshot.session)
      await this.local.savePaused(snapshot.paused)
    }
  }
}
