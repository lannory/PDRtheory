/**
 * SQLite storage of accounts, refresh tokens and per-user progress
 * (built-in node:sqlite, no native dependencies).
 *
 * Progress rows carry a per-user `seq` (users.seq is the counter), so a client
 * can ask for "everything changed after cursor N". `epoch` changes when the
 * account's progress is replaced (reset / import), which tells other devices
 * to drop their copy instead of merging it back.
 */
import { DatabaseSync } from 'node:sqlite'
import fs from 'node:fs'
import path from 'node:path'
import type { AnswerRecord, SessionResult } from '../src/types/progress.ts'
import { answerKey, type Register, type SyncData, type SyncRequest, type SyncResponse } from '../src/sync/protocol.ts'

export interface UserRow {
  id: number
  email: string
  password_hash: string
  epoch: number
  seq: number
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  epoch INTEGER NOT NULL DEFAULT 1,
  seq INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS refresh_tokens (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS refresh_tokens_user ON refresh_tokens(user_id);
CREATE TABLE IF NOT EXISTS answers (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  key TEXT NOT NULL,
  seq INTEGER NOT NULL,
  data TEXT NOT NULL,
  PRIMARY KEY (user_id, key)
);
CREATE INDEX IF NOT EXISTS answers_seq ON answers(user_id, seq);
CREATE TABLE IF NOT EXISTS results (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  seq INTEGER NOT NULL,
  data TEXT NOT NULL,
  PRIMARY KEY (user_id, id)
);
CREATE INDEX IF NOT EXISTS results_seq ON results(user_id, seq);
CREATE TABLE IF NOT EXISTS registers (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  seq INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  data TEXT NOT NULL,
  PRIMARY KEY (user_id, name)
);
`

type RegisterName = 'settings' | 'sessions'

export class Db {
  readonly sql: DatabaseSync

  constructor(file: string) {
    if (file !== ':memory:') fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true })
    this.sql = new DatabaseSync(file)
    this.sql.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;')
    this.sql.exec(SCHEMA)
  }

  close() {
    this.sql.close()
  }

  private tx<T>(fn: () => T): T {
    this.sql.exec('BEGIN IMMEDIATE')
    try {
      const out = fn()
      this.sql.exec('COMMIT')
      return out
    } catch (e) {
      this.sql.exec('ROLLBACK')
      throw e
    }
  }

  /* --- users & tokens ------------------------------------------------------ */

  createUser(email: string, passwordHash: string, now = Date.now()): UserRow | null {
    const row = this.sql.prepare('INSERT INTO users (email, password_hash, created_at) VALUES (?, ?, ?) ON CONFLICT(email) DO NOTHING RETURNING *').get(email, passwordHash, now)
    return (row as unknown as UserRow | undefined) ?? null
  }

  userByEmail(email: string): UserRow | null {
    return (this.sql.prepare('SELECT * FROM users WHERE email = ?').get(email) as unknown as UserRow | undefined) ?? null
  }

  userById(id: number): UserRow | null {
    return (this.sql.prepare('SELECT * FROM users WHERE id = ?').get(id) as unknown as UserRow | undefined) ?? null
  }

  addRefreshToken(tokenHash: string, userId: number, expiresAt: number, now = Date.now()) {
    this.sql.prepare('DELETE FROM refresh_tokens WHERE user_id = ? AND expires_at <= ?').run(userId, now)
    this.sql.prepare('INSERT INTO refresh_tokens (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)').run(tokenHash, userId, now, expiresAt)
  }

  /** Removes a refresh token and returns its user if it was valid (one-time use: rotation). */
  takeRefreshToken(tokenHash: string, now = Date.now()): number | null {
    const row = this.sql.prepare('DELETE FROM refresh_tokens WHERE token_hash = ? RETURNING user_id, expires_at').get(tokenHash) as { user_id: number; expires_at: number } | undefined
    if (!row || row.expires_at <= now) return null
    return row.user_id
  }

  deleteRefreshToken(tokenHash: string) {
    this.sql.prepare('DELETE FROM refresh_tokens WHERE token_hash = ?').run(tokenHash)
  }

  /* --- progress sync ------------------------------------------------------- */

  /** Applies a sync request for a user and returns what the client needs. Atomic. */
  sync(userId: number, req: SyncRequest): SyncResponse {
    return this.tx(() => {
      const user = this.userById(userId)
      if (!user) throw new Error('user not found')
      let epoch = user.epoch
      let seq = user.seq
      const next = () => ++seq

      let full = false
      let reset = false
      if (req.replace) {
        epoch++
        for (const table of ['answers', 'results', 'registers']) this.sql.prepare(`DELETE FROM ${table} WHERE user_id = ?`).run(userId)
        this.write(userId, req.replace, next)
        full = true
      } else if (req.epoch !== null && req.epoch !== epoch) {
        // Reset elsewhere: what this device has belongs to the old data.
        full = true
        reset = true
      } else {
        if (req.push) this.write(userId, req.push, next)
        full = req.epoch === null
      }

      this.sql.prepare('UPDATE users SET epoch = ?, seq = ? WHERE id = ?').run(epoch, seq, userId)
      const since = full ? -1 : req.since
      return { epoch, cursor: seq, full, reset, ...this.read(userId, since) }
    })
  }

  private write(userId: number, data: Partial<SyncData>, next: () => number) {
    const answer = this.sql.prepare('INSERT INTO answers (user_id, key, seq, data) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING')
    const exists = this.sql.prepare('SELECT 1 FROM answers WHERE user_id = ? AND key = ?')
    for (const a of data.answers ?? []) {
      const key = answerKey(a)
      if (!exists.get(userId, key)) answer.run(userId, key, next(), JSON.stringify(a))
    }
    // Results are immutable once finished; the first copy wins.
    const result = this.sql.prepare('INSERT INTO results (user_id, id, seq, data) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING')
    const resultExists = this.sql.prepare('SELECT 1 FROM results WHERE user_id = ? AND id = ?')
    for (const r of data.results ?? []) if (!resultExists.get(userId, r.id)) result.run(userId, r.id, next(), JSON.stringify(r))
    if (data.settings) this.writeRegister(userId, 'settings', data.settings, next)
    if (data.sessions) this.writeRegister(userId, 'sessions', data.sessions, next)
  }

  private writeRegister(userId: number, name: RegisterName, reg: Register<unknown>, next: () => number) {
    const cur = this.sql.prepare('SELECT updated_at FROM registers WHERE user_id = ? AND name = ?').get(userId, name) as { updated_at: number } | undefined
    if (cur && cur.updated_at >= reg.updatedAt) return
    this.sql
      .prepare('INSERT INTO registers (user_id, name, seq, updated_at, data) VALUES (?, ?, ?, ?, ?) ON CONFLICT(user_id, name) DO UPDATE SET seq = excluded.seq, updated_at = excluded.updated_at, data = excluded.data')
      .run(userId, name, next(), reg.updatedAt, JSON.stringify(reg.value))
  }

  private read(userId: number, since: number): SyncData {
    const rows = (table: string) => (this.sql.prepare(`SELECT data FROM ${table} WHERE user_id = ? AND seq > ? ORDER BY seq`).all(userId, since) as { data: string }[]).map((r) => JSON.parse(r.data) as unknown)
    const reg = (name: RegisterName) => {
      const r = this.sql.prepare('SELECT updated_at, data FROM registers WHERE user_id = ? AND name = ? AND seq > ?').get(userId, name, since) as { updated_at: number; data: string } | undefined
      return r ? { value: JSON.parse(r.data), updatedAt: r.updated_at } : null
    }
    return {
      answers: rows('answers') as AnswerRecord[],
      results: rows('results') as SessionResult[],
      settings: reg('settings'),
      sessions: reg('sessions'),
    }
  }
}
