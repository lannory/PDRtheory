/** Ukrainian plural: plural(5, ['питання', 'питання', 'питань']) */
export function plural(n: number, forms: [string, string, string]): string {
  const a = Math.abs(n) % 100
  const b = a % 10
  if (a > 10 && a < 20) return forms[2]
  if (b > 1 && b < 5) return forms[1]
  if (b === 1) return forms[0]
  return forms[2]
}

export const nQuestions = (n: number) => `${n} ${plural(n, ['питання', 'питання', 'питань'])}`
export const nMistakes = (n: number) => `${n} ${plural(n, ['помилка', 'помилки', 'помилок'])}`
export const nAnswers = (n: number) => `${n} ${plural(n, ['відповідь', 'відповіді', 'відповідей'])}`
export const nTests = (n: number) => `${n} ${plural(n, ['тест', 'тести', 'тестів'])}`

export function percent(part: number, total: number): string {
  if (!total) return '—'
  return `${Math.round((part / total) * 100)}%`
}

/** 75_000 → "1 хв 15 с", 3_900_000 → "1 год 5 хв" */
export function duration(ms: number): string {
  const s = Math.round(ms / 1000)
  if (s < 60) return `${s} с`
  const m = Math.floor(s / 60)
  if (m < 60) return `${m} хв${s % 60 ? ` ${s % 60} с` : ''}`
  const h = Math.floor(m / 60)
  return `${h} год${m % 60 ? ` ${m % 60} хв` : ''}`
}

/** Timer text "mm:ss". */
export function clock(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000))
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`
}

export function dateTime(ts: number): string {
  return new Date(ts).toLocaleString('uk-UA', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })
}
