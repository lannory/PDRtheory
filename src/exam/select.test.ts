import { describe, expect, it } from 'vitest'
import { MIN_RECENCY, UNSEEN_WEIGHT, questionWeight, seededRandom, selectExamQuestions, type History, type PoolQuestion } from './select.ts'

const DAY = 86_400_000
const NOW = 1_000 * DAY

/** topics t0..t{n-1}, topic i has sizes[i] questions */
function pool(sizes: number[]): PoolQuestion[] {
  return sizes.flatMap((n, t) => Array.from({ length: n }, (_, i) => ({ id: `t${t}-${i}`, topicId: `t${t}` })))
}

const noHistory = () => undefined

describe('questionWeight', () => {
  it('gives unseen questions the highest weight', () => {
    expect(questionWeight(undefined, NOW)).toBe(UNSEEN_WEIGHT)
    expect(questionWeight({ seen: 1, lastSeenAt: 0 }, NOW)).toBeLessThan(UNSEEN_WEIGHT)
  })

  it('decreases with frequency and recency', () => {
    const old = (seen: number): History => ({ seen, lastSeenAt: NOW - 30 * DAY })
    expect(questionWeight(old(1), NOW)).toBeGreaterThan(questionWeight(old(5), NOW))
    expect(questionWeight({ seen: 1, lastSeenAt: NOW - 10 * DAY }, NOW)).toBeGreaterThan(questionWeight({ seen: 1, lastSeenAt: NOW - DAY }, NOW))
    expect(questionWeight({ seen: 1, lastSeenAt: NOW }, NOW)).toBeCloseTo(0.5 * MIN_RECENCY)
  })
})

describe('selectExamQuestions', () => {
  it('returns the requested number of distinct questions', () => {
    for (let seed = 1; seed <= 50; seed++) {
      const ids = selectExamQuestions(pool([30, 5, 80, 12, 3, 40]), { count: 20, now: NOW, history: noHistory, random: seededRandom(seed) })
      expect(ids).toHaveLength(20)
      expect(new Set(ids).size).toBe(20)
    }
  })

  it('takes every question from a different topic when there are enough topics', () => {
    const p = pool(Array.from({ length: 45 }, (_, i) => 5 + (i % 7) * 20))
    for (let seed = 1; seed <= 50; seed++) {
      const ids = selectExamQuestions(p, { count: 20, now: NOW, history: noHistory, random: seededRandom(seed) })
      const topics = ids.map((id) => id.split('-')[0])
      expect(new Set(topics).size).toBe(20)
    }
  })

  it('spreads questions evenly when topics are fewer than questions', () => {
    const ids = selectExamQuestions(pool([100, 100, 3, 100]), { count: 20, now: NOW, history: noHistory, random: seededRandom(7) })
    const perTopic = new Map<string, number>()
    for (const id of ids) perTopic.set(id.split('-')[0], (perTopic.get(id.split('-')[0]) ?? 0) + 1)
    // rounds: every topic gives one question per round (t2 runs out after 3)
    expect(perTopic.get('t2')).toBe(3)
    expect(Math.max(...perTopic.values()) - Math.min(perTopic.get('t0')!, perTopic.get('t1')!, perTopic.get('t3')!)).toBeLessThanOrEqual(1)
  })

  it('returns the whole pool when it is smaller than a ticket', () => {
    const ids = selectExamQuestions(pool([3, 2]), { count: 20, now: NOW, history: noHistory, random: seededRandom(1) })
    expect(ids.sort()).toEqual(['t0-0', 't0-1', 't0-2', 't1-0', 't1-1'])
  })

  it('is reproducible with the same random source', () => {
    const p = pool([20, 20, 20, 20, 20, 20, 20, 20, 20, 20, 20, 20, 20, 20, 20, 20, 20, 20, 20, 20, 20, 20])
    const a = selectExamQuestions(p, { count: 20, now: NOW, history: noHistory, random: seededRandom(42) })
    const b = selectExamQuestions(p, { count: 20, now: NOW, history: noHistory, random: seededRandom(42) })
    expect(a).toEqual(b)
  })

  /** How often each question gets into a ticket over many tickets. */
  function frequencies(p: PoolQuestion[], history: (id: string) => History | undefined, runs = 3000) {
    const random = seededRandom(123)
    const f = new Map<string, number>()
    for (let i = 0; i < runs; i++) for (const id of selectExamQuestions(p, { count: 5, now: NOW, history, random })) f.set(id, (f.get(id) ?? 0) + 1)
    return f
  }

  it('prefers unseen questions', () => {
    // one topic of 10 questions: half seen long ago once, half unseen
    const p = pool([10, 10, 10, 10, 10])
    const seen = (id: string) => (id.endsWith('-0') || id.endsWith('-1') || id.endsWith('-2') || id.endsWith('-3') || id.endsWith('-4') ? { seen: 1, lastSeenAt: NOW - 30 * DAY } : undefined)
    const f = frequencies(p, seen)
    const avg = (pred: (id: string) => boolean) => {
      const ids = p.map((q) => q.id).filter(pred)
      return ids.reduce((s, id) => s + (f.get(id) ?? 0), 0) / ids.length
    }
    expect(avg((id) => !seen(id))).toBeGreaterThan(avg((id) => !!seen(id)) * 3)
  })

  it('rarely repeats recently or often seen questions', () => {
    const p = pool([10, 10, 10, 10, 10])
    const history = (id: string): History | undefined => {
      if (id.endsWith('-0')) return { seen: 1, lastSeenAt: NOW - 60_000 } // just now
      if (id.endsWith('-1')) return { seen: 12, lastSeenAt: NOW - 60 * DAY } // very often
      if (id.endsWith('-2')) return { seen: 1, lastSeenAt: NOW - 60 * DAY } // once, long ago
      return undefined
    }
    const f = frequencies(p, history)
    const sum = (suffix: string) => p.filter((q) => q.id.endsWith(suffix)).reduce((s, q) => s + (f.get(q.id) ?? 0), 0)
    expect(sum('-0')).toBeLessThan(sum('-2') / 5)
    expect(sum('-1')).toBeLessThan(sum('-2') / 3)
    expect(sum('-2')).toBeLessThan(sum('-3'))
  })
})
