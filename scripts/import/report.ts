/**
 * Validation of the imported question bank and the Markdown quality report.
 */
import fs from 'node:fs'
import path from 'node:path'
import type { QuestionBank } from '../../src/types/question.ts'
import type { ParseResult } from './parse-tests.ts'
import type { DecodeResult } from './answers-decode.ts'

export interface Override {
  answer: number
  source: 'manual' | 'content'
  note?: string
}

export interface Overrides {
  answers: Record<string, Override>
}

export interface ProblemGroup {
  title: string
  /** Why it matters / what to do. */
  hint: string
  items: { id: string; text: string }[]
}

export interface ValidationResult {
  summary: string[]
  topicsTable: string[]
  groups: ProblemGroup[]
  /** Number of hard errors (missing answers, broken options...). */
  errors: number
}

/** Question texts that usually refer to a picture. */
const MENTIONS_PICTURE =
  /зображен|малюнку|малюнках|малюнків|наведен(?:ий|ому|ій|ого) (?:знак|малюн|ситуац|дорожн|сигнал|розміт|індикатор)|показан|на фото|у цьому місці|в цьому місці|цій ситуації|даній ситуації|цьому випадку|даному випадку|вказан|цей знак|цього знак|такий знак|таким знак|ця розмітка|цією розмітк|дана розмітк|даний знак|такий розпізнавальн/i

const short = (s: string, n = 90) => (s.length > n ? `${s.slice(0, n - 1)}…` : s)

export function validate(input: {
  bank: QuestionBank
  parsed: ParseResult
  decoded: DecodeResult
  overrides: Overrides
  imageNotes: string[]
  publicDir: string
}): ValidationResult {
  const { bank, parsed, decoded, overrides, imageNotes, publicDir } = input
  const q = bank.questions
  const groups: ProblemGroup[] = []
  let errors = 0
  const add = (title: string, hint: string, items: { id: string; text: string }[], isError = false) => {
    groups.push({ title, hint, items })
    if (isError) errors += items.length
  }

  // --- hard checks ----------------------------------------------------------
  const ids = new Set<string>()
  const dup = q.filter((x) => (ids.has(x.id) ? true : (ids.add(x.id), false)))
  add('Дублікати id', 'Кожне питання має мати унікальний id.', dup.map((x) => ({ id: x.id, text: short(x.text) })), true)

  add(
    'Без правильної відповіді',
    'Відповідь не знайдена ні в OCR, ні в ручних правках.',
    q.filter((x) => !x.correct).map((x) => ({ id: x.id, text: short(x.text) })),
    true,
  )
  add(
    'Відповідь поза межами варіантів',
    'Номер правильної відповіді більший за кількість варіантів — помилка OCR або парсингу.',
    q.filter((x) => x.correct && x.correct > x.options.length).map((x) => ({ id: x.id, text: `відповідь ${x.correct}, варіантів ${x.options.length}` })),
    true,
  )
  add(
    'Менше двох варіантів відповіді',
    'Ймовірно, варіанти не розпізнані.',
    q.filter((x) => x.options.length < 2).map((x) => ({ id: x.id, text: short(x.text) })),
    true,
  )
  add(
    'Порожній текст питання чи варіанта',
    '',
    q.filter((x) => !x.text.trim() || x.options.some((o) => !o.text.trim())).map((x) => ({ id: x.id, text: short(x.text) })),
    true,
  )
  add(
    'Файл картинки відсутній',
    'Шлях є в JSON, але файлу немає.',
    q.flatMap((x) => x.images.filter((im) => !fs.existsSync(path.join(publicDir, im)) || fs.statSync(path.join(publicDir, im)).size < 200).map((im) => ({ id: x.id, text: im }))),
    true,
  )
  add('Нерозібрані фрагменти tests.pdf', 'Текст чи картинки поза будь-яким питанням.', parsed.orphans.map((o) => ({ id: '—', text: o })), true)
  add('Проблеми вирівнювання таблиці відповідей', 'Номери в answers.pdf не збігаються з кількістю питань у tests.pdf.', decoded.problems.map((p) => ({ id: '—', text: p })), true)

  // --- needs a human decision ------------------------------------------------
  add(
    'Потребує вашого підтвердження',
    'У скані answers.pdf цифру не видно; відповідь встановлено за змістом питання.',
    Object.entries(overrides.answers)
      .filter(([, o]) => o.source === 'content')
      .map(([id, o]) => {
        const qq = q.find((x) => x.id === id)
        return { id, text: `${short(qq?.text ?? '', 70)} → ${o.answer}) ${short(qq?.options.find((op) => op.n === o.answer)?.text ?? '', 60)}` }
      }),
  )

  // --- informational -------------------------------------------------------------
  add(
    'Попередження парсера tests.pdf',
    'Розібрано, але варто глянути очима.',
    parsed.questions.filter((x) => x.warnings.length).map((x) => ({ id: `${x.topicId}-${x.number}`, text: x.warnings.join('; ') })),
  )
  add(
    'Текст згадує малюнок/ситуацію, але картинки немає',
    'Евристика за словами («зображений», «у цій ситуації»…). Частина — хибні спрацювання: питання про знак, описаний словами.',
    q.filter((x) => !x.images.length && MENTIONS_PICTURE.test(x.text)).map((x) => ({ id: x.id, text: short(x.text) })),
  )
  add(
    'Кілька картинок в одному питанні',
    'Збережено окремими файлами (зображення далеко одне від одного).',
    q.filter((x) => x.images.length > 1).map((x) => ({ id: x.id, text: x.images.join(', ') })),
  )
  add('Дрібні зображення-мітки пропущено', 'Наприклад, номери варіантів, намальовані картинками.', imageNotes.map((n) => ({ id: n.split(':')[0], text: n })))

  const manual = Object.entries(overrides.answers).filter(([, o]) => o.source === 'manual')
  const ocrById = new Map(decoded.answers.map((a) => [`${a.topicId}-${a.number}`, a]))
  const changed = manual.filter(([id, o]) => ocrById.get(id)?.answer !== o.answer)
  add(
    'Відповіді, виправлені вручну (OCR помилявся)',
    'Звірено зі сканом; правки в data/answer-overrides.json.',
    changed.map(([id, o]) => ({ id, text: `OCR ${ocrById.get(id)?.answer ?? '—'} → ${o.answer}${o.note ? ` (${o.note})` : ''}` })),
  )

  // --- topics table -------------------------------------------------------------
  const topicsTable = [
    '| Тема | Назва | Категорії | Питань | З картинками | Відповідей | Перевірено вручну |',
    '|---|---|---|--:|--:|--:|--:|',
    ...bank.topics.map((t) => {
      const tq = q.filter((x) => x.topicId === t.id)
      const answered = tq.filter((x) => x.correct >= 1 && x.correct <= x.options.length).length
      const manualN = tq.filter((x) => overrides.answers[x.id]).length
      return `| ${t.id} | ${t.title} | ${t.categories.join(', ') || 'усі'} | ${tq.length} | ${tq.filter((x) => x.images.length).length} | ${answered} | ${manualN} |`
    }),
  ]

  const withImages = q.filter((x) => x.images.length).length
  const imageFiles = q.reduce((n, x) => n + x.images.length, 0)
  const disagree = decoded.answers.filter((a) => a.knnAnswer !== a.answer).length
  const summary = [
    `Тем: ${bank.topics.length} (загальних: ${bank.topics.filter((t) => !t.categories.length).length}, категорійних: ${bank.topics.filter((t) => t.categories.length).length})`,
    `Питань: ${q.length}; з правильною відповіддю: ${q.filter((x) => x.correct >= 1 && x.correct <= x.options.length).length}`,
    `Питань з картинками: ${withImages}; файлів картинок: ${imageFiles}`,
    `Варіантів відповіді: ${[2, 3, 4, 5].map((n) => `${n} — ${q.filter((x) => x.options.length === n).length}`).join(', ')}`,
    `OCR answers.pdf: номери питань прочитано правильно ${decoded.numberAccuracy.correct}/${decoded.numberAccuracy.cells}; два читачі розійшлися у ${disagree} клітинках`,
    `Ручні правки: ${Object.keys(overrides.answers).length} (з них змінили результат OCR: ${changed.length}; встановлено за змістом: ${Object.values(overrides.answers).filter((o) => o.source === 'content').length})`,
    `Критичних помилок: ${errors}`,
  ]
  return { summary, topicsTable, groups, errors }
}

export function writeReport(file: string, r: ValidationResult): void {
  const lines: string[] = ['# Звіт імпорту питань ПДР', '', `_Згенеровано: ${new Date().toISOString()}_`, '', '## Підсумок', '', ...r.summary.map((s) => `- ${s}`), '']
  lines.push('## Проблемні питання', '')
  for (const g of r.groups) {
    lines.push(`### ${g.title} — ${g.items.length}`, '')
    if (g.hint) lines.push(`_${g.hint}_`, '')
    if (!g.items.length) {
      lines.push('Немає.', '')
      continue
    }
    for (const it of g.items) lines.push(`- **${it.id}** — ${it.text}`)
    lines.push('')
  }
  lines.push('## Теми', '', ...r.topicsTable, '')
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, lines.join('\n'))
}
