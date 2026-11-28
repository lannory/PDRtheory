/**
 * Wire format of the progress sync API (POST /api/sync). Shared by the
 * browser (src/sync) and the server (server/), so it holds types only plus
 * the answer key both sides dedupe by.
 */
import type { AnswerRecord, Session, SessionResult, Settings } from '../types/progress.ts'

/** A value that is replaced as a whole; the newest `updatedAt` (client clock, ms) wins. */
export interface Register<T> {
  value: T
  updatedAt: number
}

/** Unfinished tests travel together: the one on screen and the paused ones. */
export interface SessionsValue {
  session: Session | null
  paused: Session[]
}

export interface SyncData {
  answers: AnswerRecord[]
  results: SessionResult[]
  settings: Register<Settings> | null
  sessions: Register<SessionsValue> | null
}

export interface SyncRequest {
  /**
   * Data generation the client last saw. null = this device has never synced
   * with the account: its data is merged in and everything is returned.
   */
  epoch: number | null
  /** Server cursor from the last response; only newer changes are returned. */
  since: number
  /** Changes made on this device since the last sync (merged on the server). */
  push?: Partial<SyncData>
  /** Reset / import: the account's data is replaced with this, and a new epoch starts. */
  replace?: SyncData
}

export interface SyncResponse extends SyncData {
  epoch: number
  cursor: number
  /** The data is the account's complete state, not just changes since `since`. */
  full: boolean
  /**
   * The account was reset or replaced elsewhere (client epoch was stale):
   * the push was ignored and the client must replace its data with this.
   */
  reset: boolean
}

/** Identity of an answer across devices (answers have no id of their own). */
export const answerKey = (a: Pick<AnswerRecord, 'at' | 'sessionId' | 'questionId'>): string => `${a.at}|${a.sessionId}|${a.questionId}`

export interface AuthUser {
  id: number
  email: string
}

export interface AuthResponse {
  accessToken: string
  /** Seconds until the access token expires. */
  expiresIn: number
  refreshToken: string
  user: AuthUser
}
