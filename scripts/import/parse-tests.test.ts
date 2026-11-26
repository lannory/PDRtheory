import { describe, expect, it } from 'vitest'
import type { ImageItem, LayoutItem, LineItem } from './pdf-layout.ts'
import { joinText, parseTests, topicCategories, topicTitle } from './parse-tests.ts'

let y = 800
const line = (text: string, bold = false, page = 1): LineItem => ({ kind: 'line', page, x: 85, y: (y -= 15), text, bold, fonts: [] })
const img = (page = 1): ImageItem => ({ kind: 'image', page, name: 'img', x: 85, y: (y -= 100), width: 300, height: 90 })

describe('parseTests', () => {
  it('parses topics, questions, options and images', () => {
    const items: LayoutItem[] = [
      line('Тестові питання до екзаменаційних білетів', true),
      line('1. ЗАГАЛЬНІ ПОЛОЖЕННЯ', true),
      line('1. Трамвайна колія обмежується по ширині:', true),
      line('1) Вимощенням.'),
      line('2) Розміткою.'),
      line('2. Як називається даний', true),
      line('маневр?', true),
      img(),
      line('1) Обгін.', false, 2),
      line('2) Об’їзд, якщо водій', false, 2),
      line('не змінює смугу.', false, 2),
      line('7. ВИМОГИ ДО ОСІБ, ЯКІ КЕРУЮТЬ ГУЖОВИМ', true, 2),
      line('ТРАНСПОРТОМ', true, 2),
      line('1. Питання?', true, 2),
      line('1) Так.', false, 2),
      line('2) Ні.', false, 2),
    ]
    const r = parseTests(items)
    expect(r.topics.map((t) => t.id)).toEqual(['1', '7'])
    expect(r.topics[1].rawTitle).toBe('ВИМОГИ ДО ОСІБ, ЯКІ КЕРУЮТЬ ГУЖОВИМ ТРАНСПОРТОМ')
    expect(r.questions).toHaveLength(3)
    const [q1, q2, q3] = r.questions
    expect(q1).toMatchObject({ topicId: '1', number: 1, text: 'Трамвайна колія обмежується по ширині:' })
    expect(q1.options.map((o) => o.text)).toEqual(['Вимощенням.', 'Розміткою.'])
    expect(q2.text).toBe('Як називається даний маневр?')
    expect(q2.images).toHaveLength(1)
    expect(q2.options[1].text).toBe('Об’їзд, якщо водій не змінює смугу.')
    expect(q3).toMatchObject({ topicId: '7', number: 1 })
    expect(r.orphans).toEqual([])
    expect(r.questions.every((q) => q.warnings.length === 0)).toBe(true)
  })

  it('accepts sub-topic ids and "1." option numbering', () => {
    const r = parseTests([line('16.2. ПРОЇЗД ПЕРЕХРЕСТЬ', true), line('1. Чи дозволено?', true), line('1. Дозволено.'), line('2. Заборонено.')])
    expect(r.topics[0].id).toBe('16.2')
    expect(r.questions[0].options).toHaveLength(2)
  })

  it('recovers options whose numbers are drawn as pictures', () => {
    const r = parseTests([
      line('45. ДОДАТКОВІ ПИТАННЯ', true),
      line('1. Індикатор інформує про:', true),
      line('Відчинені двері.'),
      line('Блокування дверей.'),
      line('Відчинений багажник.'),
    ])
    const q = r.questions[0]
    expect(q.text).toBe('Індикатор інформує про:')
    expect(q.options.map((o) => o.n)).toEqual([1, 2, 3])
    expect(q.warnings[0]).toMatch(/без номерів/)
  })
})

describe('joinText', () => {
  it('keeps hyphenated compounds', () => {
    expect(joinText('дорожньо-', 'транспортна')).toBe('дорожньо-транспортна')
    expect(joinText('рух', 'дозволено')).toBe('рух дозволено')
  })
})

describe('topic titles', () => {
  it('normalises case, spacing and category codes', () => {
    const raw = 'ДОДАТКОВІ ПИТАННЯ ЩОДОКАТЕГОРІЙD1, D (ЮРИДИЧНА ВІДПОВІЛЬНІСТЬ)'
    expect(topicCategories(raw)).toEqual(['D1', 'D'])
    expect(topicTitle(raw)).toBe('Додаткові питання щодо категорій D1, D (юридична відповідальність)')
    // Cyrillic look-alikes become Latin codes
    expect(topicCategories('ДОДАТКОВІ ПИТАННЯ ЩОДО КАТЕГОРІЙ А1, А (ЗАГАЛЬНІ)')).toEqual(['A1', 'A'])
    expect(topicCategories('ЗАГАЛЬНІ ПОЛОЖЕННЯ')).toEqual([])
    expect(topicTitle("ОБОВ'ЯЗКИ І ПРАВА ВОДІЇВ")).toBe('Обов’язки і права водіїв')
  })
})
