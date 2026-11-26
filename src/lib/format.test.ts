import { describe, expect, it } from 'vitest'
import { clock, duration, nQuestions, percent } from './format.ts'

describe('format', () => {
  it('uses Ukrainian plural forms', () => {
    expect(nQuestions(1)).toBe('1 питання')
    expect(nQuestions(3)).toBe('3 питання')
    expect(nQuestions(5)).toBe('5 питань')
    expect(nQuestions(11)).toBe('11 питань')
    expect(nQuestions(21)).toBe('21 питання')
  })
  it('formats durations, timers and percents', () => {
    expect(duration(75_000)).toBe('1 хв 15 с')
    expect(duration(3_900_000)).toBe('1 год 5 хв')
    expect(clock(61_000)).toBe('01:01')
    expect(clock(-5)).toBe('00:00')
    expect(percent(1, 3)).toBe('33%')
    expect(percent(0, 0)).toBe('—')
  })
})
