/**
 * Application state + actions. Plain TypeScript (no React) so it can be unit
 * tested with MemoryStorage; React binds to it via StoreContext.tsx.
 * Every mutation is persisted through the StorageAdapter right away.
 */
import type { Explanation, Question, QuestionBank, Topic } from '../types/question.ts'
import {
  DEFAULT_SETTINGS,
  MAX_ANSWER_TIME_MS,
  type AnswerRecord,
  type ExamOutcome,
  type Mode,
  type QuestionStat,
  type Session,
  type SessionResult,
  type Settings,
} from '../types/progress.ts'
import type { ProgressSnapshot, StorageAdapter } from '../storage/StorageAdapter.ts'
import { toExport } from '../storage/StorageAdapter.ts'
import { applyAnswer, examOutcome, newSession, score, toResult } from '../progress/progress.ts'

export interface AppData {
  bank: QuestionBank
  byId: Map<string, Question>
  topicById: Map<string, Topic>
  explanations: Record<string, Explanation>
}

export function indexBank(bank: QuestionBank, explanations: Record<string, Explanation> = {}): AppData {
  return {
    bank,
    byId: new Map(bank.questions.map((q) => [q.id, q])),
    topicById: new Map(bank.topics.map((t) => [t.id, t])),
    explanations,
  }
}

export interface AppState {
  settings: Settings
  stats: Map<string, QuestionStat>
  answers: AnswerRecord[]
  results: SessionResult[]
  /** The test on screen. */
  session: Session | null
  /** Other unfinished tests, newest first, at most one per kind (see sessionKind). */
  paused: Session[]
  /** Last persistence error, shown to the user. */
  storageError: string | null
}

/** Tests of the same kind replace each other; tests of different kinds are kept side by side. */
export const sessionKind = (s: Pick<Session, 'mode' | 'topicId'>): string => `${s.mode}:${s.topicId ?? ''}`

/** All unfinished tests: the one on screen first, then the paused ones. */
export const unfinishedSessions = (st: Pick<AppState, 'session' | 'paused'>): Session[] => (st.session ? [st.session, ...st.paused] : st.paused)

/** The unfinished test of a given kind, wherever it is. */
export function findUnfinished(st: Pick<AppState, 'session' | 'paused'>, mode: Mode, topicId?: string): Session | null {
  const kind = sessionKind({ mode, topicId })
  return unfinishedSessions(st).find((s) => sessionKind(s) === kind) ?? null
}

export interface ChooseResult {
  correct: boolean
  /** Set when this answer finished an exam. */
  finished?: SessionResult
}

export class AppStore {
  private state: AppState
  private listeners = new Set<() => void>()
  readonly data: AppData
  private storage: StorageAdapter

  constructor(storage: StorageAdapter, data: AppData, snapshot: ProgressSnapshot) {
    this.storage = storage
    this.data = data
    this.state = fromSnapshot(snapshot)
  }

  getState = (): AppState => this.state
  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }

  private set(patch: Partial<AppState>) {
    this.state = { ...this.state, ...patch }
    for (const fn of this.listeners) fn()
  }

  private persist(p: Promise<unknown>) {
    p.catch((e: unknown) => {
      console.error(e)
      this.set({ storageError: 'Не вдалося зберегти прогрес у браузері. Експортуйте прогрес у файл, щоб не втратити дані.' })
    })
  }

  correctOf = (questionId: string): number | undefined => this.data.byId.get(questionId)?.correct

  /* --- sessions ------------------------------------------------------------ */

  /**
   * Starts a new test. An unfinished test of another kind is paused (kept with
   * its answers and position); one of the same kind is replaced.
   */
  startSession(mode: Mode, questionIds: string[], opts: { topicId?: string; current?: number; now?: number } = {}): Session {
    const s = this.state.settings
    const exam = mode === 'exam' ? { remainingMs: s.examMinutes * 60_000, limitMs: s.examMinutes * 60_000, maxMistakes: s.examMaxMistakes } : undefined
    const session = newSession(mode, questionIds, { ...opts, exam })
    const kind = sessionKind(session)
    this.activate(session, unfinishedSessions(this.state).filter((x) => sessionKind(x) !== kind))
    return session
  }

  /** Brings a paused test back on screen; the one on screen is paused. */
  resumeSession(id: string): Session | null {
    const all = unfinishedSessions(this.state)
    const session = all.find((x) => x.id === id)
    if (!session) return null
    if (session !== this.state.session) this.activate(session, all.filter((x) => x.id !== id))
    return session
  }

  /** Drops an unfinished test (its answers stay in the statistics). */
  discardSession(id: string) {
    if (this.state.session?.id === id) this.saveSession(null)
    else this.savePaused(this.state.paused.filter((x) => x.id !== id))
  }

  private activate(session: Session, others: Session[]) {
    const paused = [...others].sort((a, b) => b.updatedAt - a.updatedAt)
    this.set({ session, paused })
    this.persist(this.storage.saveSession(session))
    this.persist(this.storage.savePaused(paused))
  }

  private savePaused(paused: Session[]) {
    this.set({ paused })
    this.persist(this.storage.savePaused(paused))
  }

  setCurrent(index: number) {
    const session = this.state.session
    if (!session) return
    const current = Math.max(0, Math.min(session.questionIds.length - 1, index))
    if (current === session.current) return
    this.saveSession({ ...session, current, updatedAt: Date.now() })
  }

  private saveSession(session: Session | null) {
    this.set({ session })
    this.persist(this.storage.saveSession(session))
  }

  /** Records an answer given outside of a session (single question page). */
  answerStandalone(questionId: string, chosen: number, timeMs: number, now = Date.now()): boolean | null {
    const question = this.data.byId.get(questionId)
    if (!question) return null
    const correct = question.correct === chosen
    this.recordAnswer({
      questionId,
      topicId: question.topicId,
      chosen,
      correct,
      at: now,
      timeMs: Math.max(0, Math.min(MAX_ANSWER_TIME_MS, timeMs)),
      mode: 'single',
      sessionId: 'single',
    })
    return correct
  }

  private recordAnswer(record: AnswerRecord) {
    const stat = applyAnswer(this.state.stats.get(record.questionId), record.questionId, record.correct, record.at, this.state.settings)
    const stats = new Map(this.state.stats)
    stats.set(record.questionId, stat)
    this.set({ stats, answers: [...this.state.answers, record] })
    this.persist(this.storage.addAnswer(record, stat))
  }

  /** Answers the question on screen. Answers are final (no changing). */
  choose(questionId: string, chosen: number, timeMs: number, now = Date.now()): ChooseResult | null {
    const session = this.state.session
    const question = this.data.byId.get(questionId)
    if (!session || !question || session.answers[questionId] !== undefined) return null
    const correct = question.correct === chosen
    const spent = Math.max(0, Math.min(MAX_ANSWER_TIME_MS, timeMs))

    this.recordAnswer({ questionId, topicId: question.topicId, chosen, correct, at: now, timeMs: spent, mode: session.mode, sessionId: session.id })

    const next: Session = { ...session, answers: { ...session.answers, [questionId]: chosen }, activeMs: session.activeMs + spent, updatedAt: now }
    if (next.exam) {
      const outcome = examOutcome(next, score(next, this.correctOf), next.exam)
      if (outcome) return { correct, finished: this.finish(next, outcome, now) }
    }
    this.saveSession(next)
    return { correct }
  }

  /** Exam timer: subtracts elapsed time; finishes the exam when time is over. */
  tickExam(elapsedMs: number, now = Date.now()): SessionResult | null {
    const session = this.state.session
    if (!session?.exam) return null
    const remainingMs = Math.max(0, session.exam.remainingMs - elapsedMs)
    const next: Session = { ...session, exam: { ...session.exam, remainingMs }, updatedAt: now }
    if (remainingMs <= 0) return this.finish(next, 'failed-time', now)
    this.saveSession(next)
    return null
  }

  /** Finishes the current session (practice: any time; exam: by the rules or early hand-in). */
  finishSession(now = Date.now()): SessionResult | null {
    const session = this.state.session
    if (!session) return null
    let outcome: ExamOutcome | undefined
    if (session.exam) {
      const s = score(session, this.correctOf)
      // Handing in early: unanswered questions count as mistakes.
      const unanswered = session.questionIds.length - s.answered
      outcome = s.wrong + unanswered > session.exam.maxMistakes ? 'failed-mistakes' : 'passed'
    }
    return this.finish(session, outcome, now)
  }

  private finish(session: Session, outcome: ExamOutcome | undefined, now: number): SessionResult {
    const result = toResult(session, score(session, this.correctOf), now, outcome)
    this.set({ results: [...this.state.results, result] })
    this.persist(this.storage.addResult(result))
    this.saveSession(null)
    return result
  }

  abandonSession() {
    this.saveSession(null)
  }

  /* --- settings & data ---------------------------------------------------- */

  updateSettings(patch: Partial<Settings>) {
    const settings = { ...this.state.settings, ...patch }
    this.set({ settings })
    this.persist(this.storage.saveSettings(settings))
  }

  exportProgress() {
    return toExport(this.snapshot(), this.state.settings)
  }

  /** Current progress in storage form. */
  snapshot(): ProgressSnapshot {
    const { answers, results, session, paused, settings, stats } = this.state
    return { settings, answers, results, session, paused, stats: [...stats.values()] }
  }

  /** Takes over progress that came from the sync server (the caller persists it). */
  adoptSnapshot(snapshot: ProgressSnapshot) {
    this.state = { ...fromSnapshot(snapshot), storageError: this.state.storageError }
    for (const fn of this.listeners) fn()
  }

  async replaceProgress(snapshot: ProgressSnapshot) {
    await this.storage.replaceAll(snapshot)
    this.state = fromSnapshot(snapshot)
    for (const fn of this.listeners) fn()
  }

  dismissStorageError() {
    this.set({ storageError: null })
  }
}

function fromSnapshot(s: ProgressSnapshot): AppState {
  return {
    settings: { ...DEFAULT_SETTINGS, ...(s.settings ?? {}) },
    stats: new Map(s.stats.map((x) => [x.questionId, x])),
    answers: s.answers,
    results: s.results,
    session: s.session,
    paused: s.paused ?? [],
    storageError: null,
  }
}
