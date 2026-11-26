import { describe, expect, it } from 'vitest'
import type { Question } from '../../src/types/question.ts'
import { isValidRule, makeBatches, questionBlock, validateOutput } from './prompt.ts'

const q = (topicId: string, number: number): Question => ({
  id: `${topicId}-${number}`,
  topicId,
  number,
  text: 'Чи дозволено?',
  options: [
    { n: 1, text: 'Так.' },
    { n: 2, text: 'Ні.' },
  ],
  correct: 2,
  images: [],
  page: 1,
})

const item = (id: string, extra: Partial<Record<string, unknown>> = {}) => ({
  id,
  text: 'Розворот тут заборонено, бо видимість дороги менша за 100 м в одному з напрямків.',
  rules: ['10.11'],
  doubt: false,
  doubtNote: '',
  ...extra,
})

describe('isValidRule', () => {
  it('accepts ПДР item numbers only', () => {
    for (const ok of ['10.1', '16.12', '33', '2.3.1']) expect(isValidRule(ok)).toBe(true)
    for (const bad of ['п. 10.1', '0.5', '35.1', 'abc', '10.', '']) expect(isValidRule(bad)).toBe(false)
  })
})

describe('validateOutput', () => {
  it('keeps valid items, cleans rules and reports missing ones', () => {
    const json = JSON.stringify({ explanations: [item('1-1', { rules: ['10.11', 'п.5', '10.11'] }), item('1-2', { text: 'коротко' })] })
    const r = validateOutput(json, ['1-1', '1-2', '1-3'])
    expect(r.ok.map((e) => e.id)).toEqual(['1-1'])
    expect(r.ok[0].rules).toEqual(['10.11'])
    expect(r.failed.map((f) => f.id)).toEqual(['1-2', '1-3'])
  })

  it('rejects output that does not match the schema', () => {
    expect(validateOutput('{"foo":1}', ['1-1']).failed).toHaveLength(1)
  })
})

describe('batching and prompt', () => {
  it('never mixes topics in one batch', () => {
    const b = makeBatches([q('1', 1), q('1', 2), q('1', 3), q('2', 1)], 2)
    expect(b.map((x) => x.map((y) => y.id))).toEqual([['1-1', '1-2'], ['1-3'], ['2-1']])
  })

  it('describes the question with the official answer', () => {
    const text = questionBlock(q('1', 1), { id: '1', order: 0, title: 'Загальні положення', categories: [], questionCount: 1 })
    expect(text).toContain('### Питання 1-1')
    expect(text).toContain('«Загальні положення»')
    expect(text).toContain('Офіційно правильна відповідь: 2) Ні.')
  })
})
