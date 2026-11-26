/** StorageAdapter on top of IndexedDB (via the small `idb` wrapper). */
import { openDB, type DBSchema, type IDBPDatabase } from 'idb'
import type { AnswerRecord, QuestionStat, Session, SessionResult, Settings } from '../types/progress.ts'
import type { ProgressSnapshot, StorageAdapter } from './StorageAdapter.ts'

interface PdrDB extends DBSchema {
  kv: { key: string; value: Settings | Session | Session[] }
  answers: { key: number; value: AnswerRecord; indexes: { byQuestion: string } }
  stats: { key: string; value: QuestionStat }
  results: { key: string; value: SessionResult }
}

const SETTINGS = 'settings'
const SESSION = 'session'
const PAUSED = 'paused'

export class IndexedDbStorage implements StorageAdapter {
  private db: Promise<IDBPDatabase<PdrDB>>

  constructor(name = 'pdr-exam') {
    this.db = openDB<PdrDB>(name, 1, {
      upgrade(db) {
        db.createObjectStore('kv')
        const answers = db.createObjectStore('answers', { autoIncrement: true })
        answers.createIndex('byQuestion', 'questionId')
        db.createObjectStore('stats', { keyPath: 'questionId' })
        db.createObjectStore('results', { keyPath: 'id' })
      },
    })
  }

  async load(): Promise<ProgressSnapshot> {
    const db = await this.db
    const [settings, session, paused, answers, stats, results] = await Promise.all([
      db.get('kv', SETTINGS),
      db.get('kv', SESSION),
      db.get('kv', PAUSED),
      db.getAll('answers'),
      db.getAll('stats'),
      db.getAll('results'),
    ])
    return {
      settings: (settings as Settings | undefined) ?? null,
      session: (session as Session | undefined) ?? null,
      paused: Array.isArray(paused) ? paused : [],
      answers,
      stats,
      results: results.sort((a, b) => a.finishedAt - b.finishedAt),
    }
  }

  async saveSettings(settings: Settings): Promise<void> {
    await (await this.db).put('kv', settings, SETTINGS)
  }

  async addAnswer(answer: AnswerRecord, stat: QuestionStat): Promise<void> {
    const tx = (await this.db).transaction(['answers', 'stats'], 'readwrite')
    await Promise.all([tx.objectStore('answers').add(answer), tx.objectStore('stats').put(stat), tx.done])
  }

  async addResult(result: SessionResult): Promise<void> {
    await (await this.db).put('results', result)
  }

  async saveSession(session: Session | null): Promise<void> {
    const db = await this.db
    if (session) await db.put('kv', session, SESSION)
    else await db.delete('kv', SESSION)
  }

  async savePaused(sessions: Session[]): Promise<void> {
    await (await this.db).put('kv', sessions, PAUSED)
  }

  async replaceAll(data: ProgressSnapshot): Promise<void> {
    const db = await this.db
    const tx = db.transaction(['kv', 'answers', 'stats', 'results'], 'readwrite')
    const ops: Promise<unknown>[] = [
      tx.objectStore('kv').clear(),
      tx.objectStore('answers').clear(),
      tx.objectStore('stats').clear(),
      tx.objectStore('results').clear(),
    ]
    if (data.settings) ops.push(tx.objectStore('kv').put(data.settings, SETTINGS))
    if (data.session) ops.push(tx.objectStore('kv').put(data.session, SESSION))
    if (data.paused.length) ops.push(tx.objectStore('kv').put(data.paused, PAUSED))
    for (const a of data.answers) ops.push(tx.objectStore('answers').add(a))
    for (const s of data.stats) ops.push(tx.objectStore('stats').put(s))
    for (const r of data.results) ops.push(tx.objectStore('results').put(r))
    ops.push(tx.done)
    await Promise.all(ops)
  }
}
