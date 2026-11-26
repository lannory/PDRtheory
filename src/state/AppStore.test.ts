import { describe, expect, it } from 'vitest'
import type { QuestionBank } from '../types/question.ts'
import { MemoryStorage } from '../storage/memory.ts'
import { AppStore, indexBank } from './AppStore.ts'

const bank: QuestionBank = {
  generatedAt: '',
  source: { tests: '', answers: '' },
  topics: [{ id: '1', order: 0, title: 'Т', categories: [], questionCount: 5 }],
  questions: Array.from({ length: 5 }, (_, i) => ({
    id: `1-${i + 1}`,
    topicId: '1',
    number: i + 1,
    text: `Питання ${i + 1}`,
    options: [
      { n: 1, text: 'a' },
      { n: 2, text: 'b' },
    ],
    correct: 1,
    images: [],
    page: 1,
  })),
}
const ids = bank.questions.map((q) => q.id)

async function makeStore() {
  const storage = new MemoryStorage()
  const store = new AppStore(storage, indexBank(bank), await storage.load())
  return { store, storage }
}

describe('AppStore', () => {
  it('records answers, stats and mistakes and persists them', async () => {
    const { store, storage } = await makeStore()
    store.startSession('topic', ids, { topicId: '1' })
    expect(store.choose('1-1', 2, 3000)).toEqual({ correct: false })
    expect(store.choose('1-1', 1, 1000)).toBeNull() // answers are final
    store.choose('1-2', 1, 10 * 60_000) // long pause is capped

    const st = store.getState()
    expect(st.stats.get('1-1')).toMatchObject({ wrong: 1, inMistakes: true })
    expect(st.session?.answers).toEqual({ '1-1': 2, '1-2': 1 })
    expect(st.session?.activeMs).toBe(3000 + 5 * 60_000)

    const snap = await storage.load()
    expect(snap.answers).toHaveLength(2)
    expect(snap.session?.answers).toEqual({ '1-1': 2, '1-2': 1 })
  })

  it('records a standalone answer without touching the session', async () => {
    const { store } = await makeStore()
    const session = store.startSession('topic', ids)
    expect(store.answerStandalone('1-3', 2, 100)).toBe(false)
    expect(store.getState().stats.get('1-3')?.inMistakes).toBe(true)
    expect(store.getState().session).toEqual(session)
  })

  it('finishes a practice session into history', async () => {
    const { store, storage } = await makeStore()
    store.startSession('topic', ids)
    store.choose('1-1', 1, 1)
    const r = store.finishSession()
    expect(r).toMatchObject({ mode: 'topic', total: 5, correct: 1, wrong: 0 })
    expect(store.getState().session).toBeNull()
    expect((await storage.load()).results).toHaveLength(1)
  })

  it('fails an exam on the 3rd mistake', async () => {
    const { store } = await makeStore()
    store.startSession('exam', ids)
    store.choose('1-1', 2, 1)
    store.choose('1-2', 2, 1)
    const r = store.choose('1-3', 2, 1)
    expect(r?.finished?.outcome).toBe('failed-mistakes')
    expect(store.getState().session).toBeNull()
  })

  it('passes an exam with 2 mistakes when all questions are answered', async () => {
    const { store } = await makeStore()
    store.startSession('exam', ids)
    for (const [i, id] of ids.entries()) store.choose(id, i < 2 ? 2 : 1, 1)
    expect(store.getState().results.at(-1)).toMatchObject({ outcome: 'passed', wrong: 2 })
  })

  it('fails an exam when time is over and keeps the remaining time otherwise', async () => {
    const { store, storage } = await makeStore()
    store.updateSettings({ examMinutes: 1 })
    store.startSession('exam', ids)
    expect(store.tickExam(20_000)).toBeNull()
    expect((await storage.load()).session?.exam?.remainingMs).toBe(40_000)
    expect(store.tickExam(40_000)?.outcome).toBe('failed-time')
  })

  it('handing an exam in early counts unanswered questions as mistakes', async () => {
    const { store } = await makeStore()
    store.startSession('exam', ids)
    store.choose('1-1', 1, 1)
    expect(store.finishSession()?.outcome).toBe('failed-mistakes')
  })
})
