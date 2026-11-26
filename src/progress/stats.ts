/** Aggregations for progress bars and the statistics page (pure functions). */
import type { Question } from '../types/question.ts'
import type { AnswerRecord, QuestionStat, SessionResult } from '../types/progress.ts'

export interface GroupProgress {
  total: number
  /** Distinct questions answered at least once. */
  seen: number
  answers: number
  wrongAnswers: number
  /** Share of correct answers among all answers (0..1), null if none. */
  accuracy: number | null
  /** Questions currently in the mistakes list. */
  inMistakes: number
  /** Distinct questions whose last answer was correct / wrong (for progress bars). */
  lastCorrect: number
  lastWrong: number
}

export function groupProgress(questions: Question[], stats: Map<string, QuestionStat>): GroupProgress {
  const p: GroupProgress = { total: questions.length, seen: 0, answers: 0, wrongAnswers: 0, accuracy: null, inMistakes: 0, lastCorrect: 0, lastWrong: 0 }
  for (const q of questions) {
    const s = stats.get(q.id)
    if (!s || !s.seen) continue
    p.seen++
    p.answers += s.seen
    p.wrongAnswers += s.wrong
    if (s.inMistakes) p.inMistakes++
    if (s.lastWrongAt === s.lastSeenAt) p.lastWrong++
    else p.lastCorrect++
  }
  p.accuracy = p.answers ? (p.answers - p.wrongAnswers) / p.answers : null
  return p
}

export interface Overview {
  answers: number
  correctAnswers: number
  studyMs: number
  avgAnswerMs: number | null
  testsDone: number
  examsDone: number
  examsPassed: number
  /** Mean duration of finished exams (including those that ran out of time), null if none. */
  avgExamMs: number | null
}

export function overview(answers: AnswerRecord[], results: SessionResult[]): Overview {
  const studyMs = answers.reduce((s, a) => s + a.timeMs, 0)
  const exams = results.filter((r) => r.mode === 'exam')
  return {
    answers: answers.length,
    correctAnswers: answers.filter((a) => a.correct).length,
    studyMs,
    avgAnswerMs: answers.length ? studyMs / answers.length : null,
    testsDone: results.filter((r) => r.mode !== 'exam').length,
    examsDone: exams.length,
    examsPassed: exams.filter((r) => r.outcome === 'passed').length,
    avgExamMs: exams.length ? exams.reduce((s, r) => s + r.durationMs, 0) / exams.length : null,
  }
}

export interface HardQuestion {
  questionId: string
  wrong: number
  seen: number
  rate: number
}

/** Questions with the most mistakes (ties: higher error rate first). */
export function hardestQuestions(stats: Iterable<QuestionStat>, limit = 20): HardQuestion[] {
  return [...stats]
    .filter((s) => s.wrong > 0)
    .map((s) => ({ questionId: s.questionId, wrong: s.wrong, seen: s.seen, rate: s.wrong / s.seen }))
    .sort((a, b) => b.wrong - a.wrong || b.rate - a.rate || a.questionId.localeCompare(b.questionId))
    .slice(0, limit)
}

export interface DayPoint {
  /** YYYY-MM-DD (local time). */
  day: string
  answers: number
  correct: number
  accuracy: number
}

function localDay(ts: number): string {
  const d = new Date(ts)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** Answers per day with accuracy, for the progress chart. */
export function dailyProgress(answers: AnswerRecord[]): DayPoint[] {
  const days = new Map<string, { answers: number; correct: number }>()
  for (const a of answers) {
    const k = localDay(a.at)
    const d = days.get(k) ?? { answers: 0, correct: 0 }
    d.answers++
    if (a.correct) d.correct++
    days.set(k, d)
  }
  return [...days.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([day, d]) => ({ day, ...d, accuracy: d.correct / d.answers }))
}

export interface DaySlot {
  day: string
  answers: number
  correct: number
  /** null for days without answers (drawn as a gap). */
  accuracy: number | null
}

/**
 * Continuous range of calendar days ending today: from the first day with
 * answers, but at most `maxDays` long. Days without answers are filled in.
 */
export function dayRange(points: DayPoint[], now: number, maxDays: number): DaySlot[] {
  if (!points.length) return []
  const byDay = new Map(points.map((p) => [p.day, p]))
  const end = new Date(now)
  end.setHours(12, 0, 0, 0)
  const first = new Date(`${points[0].day}T12:00:00`)
  const out: DaySlot[] = []
  for (let i = maxDays - 1; i >= 0; i--) {
    const d = new Date(end)
    d.setDate(end.getDate() - i)
    if (d < first) continue
    const key = localDay(d.getTime())
    const p = byDay.get(key)
    out.push(p ? { ...p } : { day: key, answers: 0, correct: 0, accuracy: null })
  }
  return out
}
