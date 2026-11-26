import { describe, expect, it } from 'vitest'
import type { QuestionBank } from '../types/question.ts'
import { applyAnswer, examOutcome, newSession, questionsForCategory, score, toResult, topicsForCategory } from './progress.ts'

describe('applyAnswer (mistakes list)', () => {
  const settings = { mistakesStreakToClear: 2 }

  it('a wrong answer adds the question to mistakes', () => {
    const s = applyAnswer(undefined, 'q', false, 100, settings)
    expect(s).toMatchObject({ seen: 1, wrong: 1, streak: 0, inMistakes: true, lastSeenAt: 100, lastWrongAt: 100 })
  })

  it('leaves mistakes only after N correct answers in a row', () => {
    let s = applyAnswer(undefined, 'q', false, 1, settings)
    s = applyAnswer(s, 'q', true, 2, settings)
    expect(s.inMistakes).toBe(true)
    s = applyAnswer(s, 'q', false, 3, settings) // streak broken
    s = applyAnswer(s, 'q', true, 4, settings)
    expect(s.inMistakes).toBe(true)
    s = applyAnswer(s, 'q', true, 5, settings)
    expect(s).toMatchObject({ inMistakes: false, seen: 5, wrong: 2, streak: 2 })
  })

  it('respects the configured streak', () => {
    let s = applyAnswer(undefined, 'q', false, 1, { mistakesStreakToClear: 3 })
    s = applyAnswer(s, 'q', true, 2, { mistakesStreakToClear: 3 })
    s = applyAnswer(s, 'q', true, 3, { mistakesStreakToClear: 3 })
    expect(s.inMistakes).toBe(true)
    s = applyAnswer(s, 'q', true, 4, { mistakesStreakToClear: 3 })
    expect(s.inMistakes).toBe(false)
  })

  it('correct answers never add a question to mistakes', () => {
    expect(applyAnswer(undefined, 'q', true, 1, settings).inMistakes).toBe(false)
  })
})

describe('exam rules', () => {
  const correct: Record<string, number> = { a: 1, b: 1, c: 1, d: 1, e: 1 }
  const exam = (answers: Record<string, number>, remainingMs = 60_000) => {
    const s = newSession('exam', Object.keys(correct), { exam: { remainingMs, limitMs: 1_200_000, maxMistakes: 2 } })
    s.answers = answers
    return examOutcome(s, score(s, (q) => correct[q]), { remainingMs })
  }

  it('runs while answers are missing', () => expect(exam({ a: 1, b: 2 })).toBeNull())
  it('passes with ≤ 2 mistakes', () => expect(exam({ a: 1, b: 2, c: 2, d: 1, e: 1 })).toBe('passed'))
  it('fails on the 3rd mistake immediately', () => expect(exam({ a: 2, b: 2, c: 2 })).toBe('failed-mistakes'))
  it('fails when time is over', () => expect(exam({ a: 1 }, 0)).toBe('failed-time'))

  it('builds a result', () => {
    const s = newSession('exam', ['a', 'b'], { now: 10, exam: { remainingMs: 1000, limitMs: 5000, maxMistakes: 2 } })
    s.answers = { a: 1, b: 2 }
    const r = toResult(s, score(s, (q) => correct[q]), 99, 'passed')
    expect(r).toMatchObject({ total: 2, correct: 1, wrong: 1, durationMs: 4000, outcome: 'passed', finishedAt: 99 })
  })
})

describe('category pools', () => {
  const bank: QuestionBank = {
    generatedAt: '',
    source: { tests: '', answers: '' },
    topics: [
      { id: '1', order: 0, title: 'Загальні', categories: [], questionCount: 1 },
      { id: '44', order: 1, title: 'B', categories: ['B1', 'B'], questionCount: 1 },
      { id: '48', order: 2, title: 'C', categories: ['C1', 'C'], questionCount: 1 },
    ],
    questions: [
      { id: '1-1', topicId: '1', number: 1, text: '', options: [], correct: 1, images: [], page: 1 },
      { id: '44-1', topicId: '44', number: 1, text: '', options: [], correct: 1, images: [], page: 1 },
      { id: '48-1', topicId: '48', number: 1, text: '', options: [], correct: 1, images: [], page: 1 },
    ],
  }
  it('takes general topics plus the category topics', () => {
    expect(topicsForCategory(bank, 'B').map((t) => t.id)).toEqual(['1', '44'])
    expect(questionsForCategory(bank, 'C').map((q) => q.id)).toEqual(['1-1', '48-1'])
  })
})
