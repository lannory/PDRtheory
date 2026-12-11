import { describe, expect, it } from 'vitest'
import { textFixer } from './text-fixes.ts'

describe('textFixer', () => {
  it('splits glued words, preferring the longest key, and reports unused keys', () => {
    const fix = textFixer({
      гальмівногомеханізму: 'гальмівного механізму',
      Різкезменшенняефективностігальмівногомеханізму: 'Різке зменшення ефективності гальмівного механізму',
      'Нi,': 'Ні,',
      нічогонезбігається: 'нічого не збігається',
    })
    expect(fix.apply('Різкезменшенняефективностігальмівногомеханізму.')).toBe('Різке зменшення ефективності гальмівного механізму.')
    expect(fix.apply('Перегрів гальмівногомеханізму, а також гальмівногомеханізму.')).toBe('Перегрів гальмівного механізму, а також гальмівного механізму.')
    expect(fix.apply('Нi, не належить.')).toBe('Ні, не належить.')
    expect(fix.apply('Звичайний текст.')).toBe('Звичайний текст.')
    expect(fix.count()).toBe(4)
    expect(fix.unused()).toEqual(['нічогонезбігається'])
  })
})
