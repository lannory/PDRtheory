/**
 * Pure progress logic: per-question stats, the mistakes list and sessions.
 * No I/O here — the store (src/state) persists the results via StorageAdapter.
 */
import type { QuestionBank } from '../types/question.ts'
import type { ExamOutcome, Mode, QuestionStat, Session, SessionResult, Settings } from '../types/progress.ts'

export function emptyStat(questionId: string): QuestionStat {
  return { questionId, seen: 0, wrong: 0, lastSeenAt: 0, lastWrongAt: 0, streak: 0, inMistakes: false }
}

/**
 * Applies one answer to a question's stat.
 * A wrong answer puts the question into the mistakes list; it leaves the list
 * after `settings.mistakesStreakToClear` correct answers in a row.
 */
export function applyAnswer(prev: QuestionStat | undefined, questionId: string, correct: boolean, now: number, settings: Pick<Settings, 'mistakesStreakToClear'>): QuestionStat {
  const s = { ...(prev ?? emptyStat(questionId)) }
  s.seen++
  s.lastSeenAt = now
  if (correct) {
    s.streak++
    if (s.inMistakes && s.streak >= settings.mistakesStreakToClear) s.inMistakes = false
  } else {
    s.wrong++
    s.lastWrongAt = now
    s.streak = 0
    s.inMistakes = true
  }
  return s
}

let counter = 0
export function newId(now = Date.now()): string {
  counter = (counter + 1) % 1e6
  return `${now.toString(36)}-${counter.toString(36)}-${Math.random().toString(36).slice(2, 7)}`
}

export function newSession(mode: Mode, questionIds: string[], opts: { topicId?: string; now?: number; exam?: Session['exam']; current?: number } = {}): Session {
  const now = opts.now ?? Date.now()
  return {
    id: newId(now),
    mode,
    topicId: opts.topicId,
    questionIds,
    answers: {},
    current: opts.current ?? 0,
    startedAt: now,
    updatedAt: now,
    activeMs: 0,
    exam: opts.exam,
  }
}

export interface Score {
  answered: number
  correct: number
  wrong: number
}

export function score(session: Pick<Session, 'answers'>, correctOf: (questionId: string) => number | undefined): Score {
  let correct = 0
  let wrong = 0
  for (const [qid, chosen] of Object.entries(session.answers)) {
    if (correctOf(qid) === chosen) correct++
    else wrong++
  }
  return { answered: correct + wrong, correct, wrong }
}

/* ---------------------------------------------------------------------- */
/* Exam rules                                                              */
/* ---------------------------------------------------------------------- */

/** Exam state after an answer / tick: still running, or finished with an outcome. */
export function examOutcome(session: Session, s: Score, now: { remainingMs: number }): ExamOutcome | null {
  const exam = session.exam
  if (!exam) return null
  if (s.wrong > exam.maxMistakes) return 'failed-mistakes'
  if (now.remainingMs <= 0) return 'failed-time'
  if (s.answered >= session.questionIds.length) return 'passed'
  return null
}

export function toResult(session: Session, s: Score, now: number, outcome?: ExamOutcome): SessionResult {
  return {
    id: session.id,
    mode: session.mode,
    topicId: session.topicId,
    startedAt: session.startedAt,
    finishedAt: now,
    durationMs: session.exam ? session.exam.limitMs - Math.max(0, session.exam.remainingMs) : session.activeMs,
    questionIds: session.questionIds,
    answers: session.answers,
    total: session.questionIds.length,
    correct: s.correct,
    wrong: s.wrong,
    outcome,
  }
}

/* ---------------------------------------------------------------------- */
/* Bank helpers                                                            */
/* ---------------------------------------------------------------------- */

/** Topics that belong to the exam of a category: general ones + the category's own. */
export function topicsForCategory(bank: QuestionBank, category: string) {
  return bank.topics.filter((t) => t.categories.length === 0 || t.categories.includes(category))
}

export function questionsForCategory(bank: QuestionBank, category: string) {
  const ids = new Set(topicsForCategory(bank, category).map((t) => t.id))
  return bank.questions.filter((q) => ids.has(q.topicId))
}

/** All categories present in the bank, e.g. ["A1","A","B1","B",...]. */
export function allCategories(bank: QuestionBank): string[] {
  const out: string[] = []
  for (const t of bank.topics) for (const c of t.categories) if (!out.includes(c)) out.push(c)
  return out
}
