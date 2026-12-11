/**
 * Model of the learner's progress. Everything here is persisted through
 * the storage layer (src/storage) and can be exported to a JSON file.
 */

export type Mode = 'topic' | 'all' | 'exam' | 'mistakes' | 'single'

export const MODE_LABEL: Record<Mode, string> = {
  topic: 'По темах',
  all: 'Усі підряд',
  exam: 'Іспит',
  mistakes: 'Робота над помилками',
  single: 'Окреме питання',
}

/** One given answer (history; append-only). */
export interface AnswerRecord {
  questionId: string
  topicId: string
  /** Number of the chosen option. */
  chosen: number
  correct: boolean
  /** Unix ms when answered. */
  at: number
  /** Time spent on the question, ms (capped, see MAX_ANSWER_TIME_MS). */
  timeMs: number
  mode: Mode
  sessionId: string
}

/** Per-question aggregate, kept up to date on every answer. */
export interface QuestionStat {
  questionId: string
  seen: number
  wrong: number
  lastSeenAt: number
  lastWrongAt: number
  /** Consecutive correct answers since the last mistake. */
  streak: number
  /** Question is in "Робота над помилками". */
  inMistakes: boolean
}

export interface ExamState {
  /** Time left, ms. Updated while the exam runs (paused while the tab is closed). */
  remainingMs: number
  limitMs: number
  maxMistakes: number
}

/**
 * A test in progress; persisted so it survives a reload. One is on screen
 * (AppState.session); unfinished tests of other kinds wait in AppState.paused.
 */
export interface Session {
  id: string
  mode: Mode
  /** Topic for mode "topic" / filter for mode "mistakes". */
  topicId?: string
  questionIds: string[]
  /** questionId → chosen option. */
  answers: Record<string, number>
  /** Index of the question on screen. */
  current: number
  startedAt: number
  updatedAt: number
  /** Active study time, ms (sum of per-answer times). */
  activeMs: number
  exam?: ExamState
}

export type ExamOutcome = 'passed' | 'failed-mistakes' | 'failed-time'

/** A finished test or exam. */
export interface SessionResult {
  id: string
  mode: Mode
  topicId?: string
  startedAt: number
  finishedAt: number
  durationMs: number
  questionIds: string[]
  answers: Record<string, number>
  total: number
  correct: number
  wrong: number
  /** Exams only. */
  outcome?: ExamOutcome
}

export interface Settings {
  /** Licence category for the exam pool (general topics + this category's topics). */
  category: string
  /** Correct answers in a row that remove a question from the mistakes list. */
  mistakesStreakToClear: number
  /** Practice: go to the next question by itself after a correct answer. */
  autoAdvance: boolean
  examQuestionCount: number
  examMinutes: number
  examMaxMistakes: number
  theme: 'dark' | 'light' | 'system'
}

export const DEFAULT_SETTINGS: Settings = {
  category: 'B',
  mistakesStreakToClear: 2,
  autoAdvance: false,
  examQuestionCount: 20,
  examMinutes: 20,
  examMaxMistakes: 2,
  theme: 'dark',
}

/** Long pauses are not study time. */
export const MAX_ANSWER_TIME_MS = 5 * 60 * 1000

/** Shape of the exported progress file. */
export interface ProgressExport {
  format: 'pdr-progress'
  version: 1
  exportedAt: string
  settings: Settings
  answers: AnswerRecord[]
  stats: QuestionStat[]
  results: SessionResult[]
  session: Session | null
  /** Other unfinished tests (absent in files exported before this field existed). */
  paused?: Session[]
}
