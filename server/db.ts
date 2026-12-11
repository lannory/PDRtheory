/**
 * Storage of accounts, refresh tokens and per-user progress on libSQL:
 * a local SQLite file in development / tests / self-hosting, or a Turso
 * database (same SQL) when deployed on Vercel.
 *
 * Progress rows carry a per-user `seq` (users.seq is the counter), so a client
 * can ask for "everything changed after cursor N". Gaps in seq are fine.
 * `epoch` changes when the account's progress is replaced (reset / import),
 * which tells other devices to drop their copy instead of merging it back.
 *
 * Over the network every statement is a round trip, so a sync is one write
 * transaction of ~3 requests: read the user, one batch of writes + reads, commit.
 */
import { createClient, type Client, type InStatement, type Row } from '@libsql/client'
import fs from 'node:fs'
import path from 'node:path'
import type { AnswerRecord, SessionResult } from '../src/types/progress.ts'
import { answerKey, type SyncData, type SyncRequest, type SyncResponse } from '../src/sync/protocol.ts'

export interface UserRow {
  id: number
  email: string
  password_hash: string
  created_at: number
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

/** Rows per multi-row INSERT (4 parameters each, well under SQLite's limit). */
const CHUNK = 200

export interface DbConfig {
  /** libsql URL: `file:path/to.db` or `libsql://…turso.io`. */
  url: string
  authToken?: string
}

const toUser = (r: Row): UserRow => ({ id: Number(r.id), email: String(r.email), password_hash: String(r.password_hash), created_at: Number(r.created_at), epoch: Number(r.epoch), seq: Number(r.seq) })

export class Db {
  private client: Client
  private ready: Promise<void>

  constructor(cfg: DbConfig) {
    if (cfg.url.startsWith('file:')) fs.mkdirSync(path.dirname(path.resolve(cfg.url.slice(5))), { recursive: true })
    const client = createClient({ url: cfg.url, authToken: cfg.authToken, intMode: 'number', timeout: 5000 })
    this.client = client
    this.ready = (async () => {
      if (cfg.url.startsWith('file:')) await client.execute('PRAGMA journal_mode = WAL')
      await client.executeMultiple(SCHEMA)
    })()
    // Surface schema errors on first use, not as an unhandled rejection.
    this.ready.catch(() => {})
  }

  close() {
    this.client.close()
  }

  private async run(stmt: InStatement) {
    await this.ready
    return this.client.execute(stmt)
  }

  /* --- users & tokens ------------------------------------------------------ */

  async createUser(email: string, passwordHash: string, now = Date.now()): Promise<UserRow | null> {
    const rs = await this.run({ sql: 'INSERT INTO users (email, password_hash, created_at) VALUES (?, ?, ?) ON CONFLICT(email) DO NOTHING RETURNING *', args: [email, passwordHash, now] })
    return rs.rows[0] ? toUser(rs.rows[0]) : null
  }

  async userByEmail(email: string): Promise<UserRow | null> {
    const rs = await this.run({ sql: 'SELECT * FROM users WHERE email = ?', args: [email] })
    return rs.rows[0] ? toUser(rs.rows[0]) : null
  }

  async userById(id: number): Promise<UserRow | null> {
    const rs = await this.run({ sql: 'SELECT * FROM users WHERE id = ?', args: [id] })
    return rs.rows[0] ? toUser(rs.rows[0]) : null
  }

  async addRefreshToken(tokenHash: string, userId: number, expiresAt: number, now = Date.now()) {
    await this.ready
    await this.client.batch(
      [
        { sql: 'DELETE FROM refresh_tokens WHERE user_id = ? AND expires_at <= ?', args: [userId, now] },
        { sql: 'INSERT INTO refresh_tokens (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)', args: [tokenHash, userId, now, expiresAt] },
      ],
      'write',
    )
  }

  /** Removes a refresh token and returns its user if it was valid (one-time use: rotation). */
  async takeRefreshToken(tokenHash: string, now = Date.now()): Promise<number | null> {
    const rs = await this.run({ sql: 'DELETE FROM refresh_tokens WHERE token_hash = ? RETURNING user_id, expires_at', args: [tokenHash] })
    const row = rs.rows[0]
    if (!row || Number(row.expires_at) <= now) return null
    return Number(row.user_id)
  }

  async deleteRefreshToken(tokenHash: string) {
    await this.run({ sql: 'DELETE FROM refresh_tokens WHERE token_hash = ?', args: [tokenHash] })
  }

  /* --- progress sync ------------------------------------------------------- */

  /** Applies a sync request for a user and returns what the client needs. Atomic. */
  async sync(userId: number, req: SyncRequest): Promise<SyncResponse> {
    await this.ready
    const tx = await this.client.transaction('write')
    try {
      const rs = await tx.execute({ sql: 'SELECT * FROM users WHERE id = ?', args: [userId] })
      if (!rs.rows[0]) throw new Error('user not found')
      const user = toUser(rs.rows[0])
      let { epoch, seq } = user
      const writes: InStatement[] = []

      let full = false
      let reset = false
      if (req.replace) {
        epoch++
        for (const table of ['answers', 'results', 'registers']) writes.push({ sql: `DELETE FROM ${table} WHERE user_id = ?`, args: [userId] })
        seq = this.writes(userId, req.replace, seq, writes)
        full = true
      } else if (req.epoch !== null && req.epoch !== epoch) {
        // Reset elsewhere: what this device has belongs to the old data.
        full = true
        reset = true
      } else {
        if (req.push) seq = this.writes(userId, req.push, seq, writes)
        full = req.epoch === null
      }
      writes.push({ sql: 'UPDATE users SET epoch = ?, seq = ? WHERE id = ?', args: [epoch, seq, userId] })

      const since = full ? -1 : req.since
      const reads: InStatement[] = [
        { sql: 'SELECT data FROM answers WHERE user_id = ? AND seq > ? ORDER BY seq', args: [userId, since] },
        { sql: 'SELECT data FROM results WHERE user_id = ? AND seq > ? ORDER BY seq', args: [userId, since] },
        { sql: 'SELECT name, updated_at, data FROM registers WHERE user_id = ? AND seq > ?', args: [userId, since] },
      ]
      const out = await tx.batch([...writes, ...reads])
      await tx.commit()

      const [answers, results, registers] = out.slice(-3)
      const reg = (name: string) => {
        const r = registers!.rows.find((x) => x.name === name)
        return r ? { value: JSON.parse(String(r.data)), updatedAt: Number(r.updated_at) } : null
      }
      return {
        epoch,
        cursor: seq,
        full,
        reset,
        answers: answers!.rows.map((r) => JSON.parse(String(r.data)) as AnswerRecord),
        results: results!.rows.map((r) => JSON.parse(String(r.data)) as SessionResult),
        settings: reg('settings'),
        sessions: reg('sessions'),
      }
    } finally {
      tx.close()
    }
  }

  /**
   * Statements that store pushed data; returns the new seq. Answers and results are
   * immutable (first copy wins); a register is replaced only by a newer one.
   */
  private writes(userId: number, data: Partial<SyncData>, seq: number, out: InStatement[]): number {
    const rows = (table: string, keyCol: string, items: { key: string; data: unknown }[]) => {
      // Within one push the same key may repeat; keep the first.
      const seen = new Set<string>()
      const unique = items.filter((x) => !seen.has(x.key) && (seen.add(x.key), true))
      for (let i = 0; i < unique.length; i += CHUNK) {
        const chunk = unique.slice(i, i + CHUNK)
        const args = chunk.flatMap((x) => [userId, x.key, ++seq, JSON.stringify(x.data)])
        out.push({ sql: `INSERT INTO ${table} (user_id, ${keyCol}, seq, data) VALUES ${chunk.map(() => '(?, ?, ?, ?)').join(', ')} ON CONFLICT DO NOTHING`, args })
      }
    }
    rows('answers', 'key', (data.answers ?? []).map((a) => ({ key: answerKey(a), data: a })))
    rows('results', 'id', (data.results ?? []).map((r) => ({ key: r.id, data: r })))
    for (const name of ['settings', 'sessions'] as const) {
      const reg = data[name]
      if (!reg) continue
      out.push({
        sql: `INSERT INTO registers (user_id, name, seq, updated_at, data) VALUES (?, ?, ?, ?, ?)
              ON CONFLICT(user_id, name) DO UPDATE SET seq = excluded.seq, updated_at = excluded.updated_at, data = excluded.data
              WHERE excluded.updated_at > registers.updated_at`,
        args: [userId, name, ++seq, reg.updatedAt, JSON.stringify(reg.value)],
      })
    }
    return seq
  }
}
