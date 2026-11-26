import { describe, expect, it } from 'vitest'
import type { Question } from '../types/question.ts'
import type { AnswerRecord, QuestionStat, SessionResult } from '../types/progress.ts'
import { dailyProgress, dayRange, groupProgress, hardestQuestions, overview } from './stats.ts'

const q = (id: string): Question => ({ id, topicId: '1', number: 1, text: '', options: [], correct: 1, images: [], page: 1 })
const stat = (questionId: string, seen: number, wrong: number, lastWrongIsLast: boolean, inMistakes = false): QuestionStat => ({
  questionId,
  seen,
  wrong,
  lastSeenAt: 10,
  lastWrongAt: lastWrongIsLast ? 10 : wrong ? 5 : 0,
  streak: 0,
  inMistakes,
})
const ans = (at: number, correct: boolean, timeMs = 1000): AnswerRecord => ({ questionId: 'a', topicId: '1', chosen: 1, correct, at, timeMs, mode: 'topic', sessionId: 's' })

describe('groupProgress', () => {
  it('counts coverage, accuracy and last-answer state', () => {
    const stats = new Map([
      ['a', stat('a', 3, 1, false)],
      ['b', stat('b', 1, 1, true, true)],
    ])
    const p = groupProgress([q('a'), q('b'), q('c')], stats)
    expect(p).toMatchObject({ total: 3, seen: 2, answers: 4, wrongAnswers: 2, accuracy: 0.5, inMistakes: 1, lastCorrect: 1, lastWrong: 1 })
    expect(groupProgress([q('c')], stats).accuracy).toBeNull()
  })
})

describe('overview', () => {
  it('summarises answers, time and exams', () => {
    const results = [
      { mode: 'exam', outcome: 'passed', durationMs: 600_000 },
      { mode: 'exam', outcome: 'failed-time', durationMs: 1_200_000 },
      { mode: 'topic', durationMs: 50_000 },
    ] as SessionResult[]
    expect(overview([ans(1, true, 2000), ans(2, false, 4000)], results)).toEqual({
      answers: 2,
      correctAnswers: 1,
      studyMs: 6000,
      avgAnswerMs: 3000,
      testsDone: 1,
      examsDone: 2,
      examsPassed: 1,
      avgExamMs: 900_000,
    })
    expect(overview([], []).avgExamMs).toBeNull()
  })
})

describe('hardestQuestions', () => {
  it('orders by mistakes, then error rate', () => {
    const top = hardestQuestions([stat('a', 10, 3, false), stat('b', 3, 3, true), stat('c', 5, 0, false), stat('d', 4, 1, true)])
    expect(top.map((t) => t.questionId)).toEqual(['b', 'a', 'd'])
    expect(top[0].rate).toBe(1)
  })
})

describe('daily progress', () => {
  it('groups answers by local day', () => {
    const day1 = new Date(2026, 10, 20, 10).getTime()
    const day2 = new Date(2026, 10, 22, 23).getTime()
    expect(dailyProgress([ans(day1, true), ans(day1 + 1000, false), ans(day2, true)])).toEqual([
      { day: '2026-11-20', answers: 2, correct: 1, accuracy: 0.5 },
      { day: '2026-11-22', answers: 1, correct: 1, accuracy: 1 },
    ])
  })

  it('builds a continuous range of days with gaps filled', () => {
    const points = [
      { day: '2026-11-20', answers: 2, correct: 1, accuracy: 0.5 },
      { day: '2026-11-22', answers: 1, correct: 1, accuracy: 1 },
    ]
    const range = dayRange(points, new Date(2026, 10, 23).getTime(), 30)
    expect(range.map((d) => d.day)).toEqual(['2026-11-20', '2026-11-21', '2026-11-22', '2026-11-23'])
    expect(range[1]).toEqual({ day: '2026-11-21', answers: 0, correct: 0, accuracy: null })
    expect(dayRange(points, new Date(2026, 10, 23).getTime(), 2).map((d) => d.day)).toEqual(['2026-11-22', '2026-11-23'])
    expect(dayRange([], 0, 30)).toEqual([])
  })
})
