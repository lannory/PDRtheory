/**
 * Persistence boundary of the app. The UI talks only to this interface, so
 * IndexedDB can later be swapped for a server API without touching the UI.
 */
import type { AnswerRecord, ProgressExport, QuestionStat, Session, SessionResult, Settings } from '../types/progress.ts'

export interface ProgressSnapshot {
  settings: Settings | null
  answers: AnswerRecord[]
  stats: QuestionStat[]
  results: SessionResult[]
  /** The test on screen (or the last one opened). */
  session: Session | null
  /** Other unfinished tests, one per kind (mode + topic); kept when another test is started. */
  paused: Session[]
}

export interface StorageAdapter {
  /** Everything at once (used on start-up). */
  load(): Promise<ProgressSnapshot>

  saveSettings(settings: Settings): Promise<void>

  /** Records an answer and the updated stat of its question atomically. */
  addAnswer(answer: AnswerRecord, stat: QuestionStat): Promise<void>

  addResult(result: SessionResult): Promise<void>

  /** The unfinished test; null clears it. */
  saveSession(session: Session | null): Promise<void>

  /** The other unfinished tests (replaces the stored list). */
  savePaused(sessions: Session[]): Promise<void>

  /** Replaces all progress (import from file / reset). */
  replaceAll(data: ProgressSnapshot): Promise<void>
}

export function toExport(s: ProgressSnapshot, settings: Settings): ProgressExport {
  return {
    format: 'pdr-progress',
    version: 1,
    exportedAt: new Date().toISOString(),
    settings,
    answers: s.answers,
    stats: s.stats,
    results: s.results,
    session: s.session,
    paused: s.paused,
  }
}
