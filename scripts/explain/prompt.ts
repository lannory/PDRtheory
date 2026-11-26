/**
 * Prompt building and response validation for explanation generation.
 * Pure functions (no API calls) — covered by unit tests.
 */
import fs from 'node:fs'
import path from 'node:path'
import { z } from 'zod'
import type { Question, Topic } from '../../src/types/question.ts'

export const SYSTEM_PROMPT = `Ти — досвідчений викладач автошколи в Україні. Пояснюєш учням офіційні екзаменаційні питання ТСЦ МВС з Правил дорожнього руху України (затверджені постановою КМУ від 10.10.2001 № 1306, у чинній редакції).

Для кожного питання тобі дано текст, варіанти, номер офіційно правильної відповіді й, за наявності, малюнок. Напиши пояснення, чому правильна саме ця відповідь.

Вимоги до пояснення:
- українською мовою, 2–4 короткі речення, без вступів на кшталт «Правильна відповідь — …, тому що»; одразу суть;
- спирайся на зміст ПДР і на те, що зображено на малюнку (знаки, розмітка, розташування транспорту);
- за потреби одним реченням поясни, чому привабливий неправильний варіант не підходить;
- не вигадуй фактів і чисел, яких немає в ПДР.

Поле rules — номери пунктів ПДР, на які спирається пояснення (наприклад "10.1", "16.12", "33" для розділу). Додавай пункт лише тоді, коли точно впевнений у його номері; якщо сумніваєшся — залиш масив порожнім. Не вказуй номери в самому тексті пояснення.

Поле doubt — true лише тоді, коли ти впевнений, що офіційна відповідь суперечить ПДР (наприклад, через помилку в ключі); у такому разі коротко поясни це в doubtNote. Пояснення однаково пиши для офіційної відповіді.`

export const OUTPUT_SCHEMA = {
  type: 'object',
  properties: {
    explanations: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          text: { type: 'string' },
          rules: { type: 'array', items: { type: 'string' } },
          doubt: { type: 'boolean' },
          doubtNote: { type: 'string' },
        },
        required: ['id', 'text', 'rules', 'doubt', 'doubtNote'],
        additionalProperties: false,
      },
    },
  },
  required: ['explanations'],
  additionalProperties: false,
} as const

const Item = z.object({
  id: z.string(),
  text: z.string(),
  rules: z.array(z.string()),
  doubt: z.boolean(),
  doubtNote: z.string(),
})
const Output = z.object({ explanations: z.array(Item) })
export type ExplanationItem = z.infer<typeof Item>

/** A rule reference like "10.1", "16.12", "33" — section numbers of ПДР go 1..34. */
export function isValidRule(r: string): boolean {
  const m = /^(\d{1,2})(\.\d{1,2}){0,2}$/.exec(r.trim())
  return !!m && Number(m[1]) >= 1 && Number(m[1]) <= 34
}

export interface ValidatedBatch {
  ok: ExplanationItem[]
  /** Requested ids that came back missing or unusable. */
  failed: { id: string; reason: string }[]
}

/** Parses the model's JSON and keeps only well-formed explanations for the requested ids. */
export function validateOutput(json: string, requested: string[]): ValidatedBatch {
  const parsed = Output.safeParse(JSON.parse(json))
  if (!parsed.success) return { ok: [], failed: requested.map((id) => ({ id, reason: 'відповідь не відповідає схемі' })) }
  const byId = new Map(parsed.data.explanations.map((e) => [e.id, e]))
  const ok: ExplanationItem[] = []
  const failed: ValidatedBatch['failed'] = []
  for (const id of requested) {
    const e = byId.get(id)
    if (!e) {
      failed.push({ id, reason: 'немає в відповіді' })
      continue
    }
    const text = e.text.trim()
    if (text.length < 40 || text.length > 900) {
      failed.push({ id, reason: `підозріла довжина тексту (${text.length})` })
      continue
    }
    ok.push({ ...e, text, rules: [...new Set(e.rules.map((r) => r.trim()).filter(isValidRule))] })
  }
  return { ok, failed }
}

/** Text block describing one question for the model. */
export function questionBlock(q: Question, topic: Topic | undefined): string {
  const opts = q.options.map((o) => `${o.n}) ${o.text}`).join('\n')
  return [
    `### Питання ${q.id}`,
    `Тема ${q.topicId}${topic ? ` «${topic.title}»` : ''}, №${q.number}${q.images.length ? ' (малюнок — зображення вище)' : ''}`,
    q.text,
    opts,
    `Офіційно правильна відповідь: ${q.correct}) ${q.options.find((o) => o.n === q.correct)?.text ?? ''}`,
  ].join('\n')
}

export type ContentBlock =
  | { type: 'text'; text: string }
  | { type: 'image'; source: { type: 'base64'; media_type: 'image/webp'; data: string } }

/** User message content for a batch: every question's pictures right before its text. */
export function batchContent(questions: Question[], topics: Map<string, Topic>, publicDir: string): ContentBlock[] {
  const blocks: ContentBlock[] = []
  for (const q of questions) {
    for (const img of q.images) {
      const data = fs.readFileSync(path.join(publicDir, img)).toString('base64')
      blocks.push({ type: 'image', source: { type: 'base64', media_type: 'image/webp', data } })
    }
    blocks.push({ type: 'text', text: questionBlock(q, topics.get(q.topicId)) })
  }
  blocks.push({
    type: 'text',
    text: `Поясни кожне з питань вище (${questions.map((q) => q.id).join(', ')}). Поверни по одному елементу для кожного id.`,
  })
  return blocks
}

/** Splits questions into batches that never mix topics. */
export function makeBatches(questions: Question[], size: number): Question[][] {
  const out: Question[][] = []
  for (const q of questions) {
    const last = out[out.length - 1]
    if (last && last.length < size && last[0].topicId === q.topicId) last.push(q)
    else out.push([q])
  }
  return out
}
