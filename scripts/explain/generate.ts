/**
 * npm run explain — generates short explanations for the questions with Claude
 * and stores them in public/data/explanations.json (the site never calls the API).
 *
 * Resumable: questions that already have an explanation are skipped, and the
 * file is saved after every batch, so the run can be stopped and continued.
 *
 * Flags:
 *   --limit N         explain at most N questions in this run
 *   --topic ID        only this topic (e.g. 16.2)
 *   --ids a,b,c       only these question ids (re-generates them)
 *   --batch N         questions per request (default 8)
 *   --concurrency N   parallel requests (default 2)
 *   --effort LEVEL    low | medium | high (default medium)
 *   --model ID        default claude-opus-5-5
 *   --dry-run         print what would be sent, call nothing
 *
 * Credentials: ANTHROPIC_API_KEY (environment or .env file), or `ant auth login`.
 */
import fs from 'node:fs'
import path from 'node:path'
import Anthropic from '@anthropic-ai/sdk'
import type { Explanation, QuestionBank } from '../../src/types/question.ts'
import { OUTPUT_SCHEMA, SYSTEM_PROMPT, batchContent, makeBatches, validateOutput } from './prompt.ts'

interface ExplanationsFile {
  updatedAt: string
  explanations: Record<string, Explanation>
  /** Questions where the model doubts the official answer — for manual review. */
  doubts: Record<string, string>
}

const ROOT = process.cwd()
const PUBLIC = path.join(ROOT, 'public')
const OUT = path.join(PUBLIC, 'data/explanations.json')

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`)
  return i >= 0 ? process.argv[i + 1] : undefined
}
const flag = (name: string) => process.argv.includes(`--${name}`)

const model = arg('model') ?? 'claude-opus-5-5'
const effort = (arg('effort') ?? 'medium') as 'low' | 'medium' | 'high'
const batchSize = Number(arg('batch') ?? 8)
const concurrency = Math.max(1, Number(arg('concurrency') ?? 2))
const limit = arg('limit') ? Number(arg('limit')) : Infinity
const onlyTopic = arg('topic')
const onlyIds = arg('ids')?.split(',').map((s) => s.trim())
const dryRun = flag('dry-run')

if (fs.existsSync(path.join(ROOT, '.env'))) process.loadEnvFile(path.join(ROOT, '.env'))

const bank = JSON.parse(fs.readFileSync(path.join(PUBLIC, 'data/questions.json'), 'utf8')) as QuestionBank
const topics = new Map(bank.topics.map((t) => [t.id, t]))
const store: ExplanationsFile = fs.existsSync(OUT)
  ? (JSON.parse(fs.readFileSync(OUT, 'utf8')) as ExplanationsFile)
  : { updatedAt: '', explanations: {}, doubts: {} }
store.doubts ??= {}

function save() {
  store.updatedAt = new Date().toISOString()
  const tmp = `${OUT}.tmp`
  fs.writeFileSync(tmp, JSON.stringify(store, null, 1))
  fs.renameSync(tmp, OUT) // atomic: an interrupted run never leaves a broken file
}

let todo = bank.questions.filter((q) => (onlyIds ? onlyIds.includes(q.id) : !store.explanations[q.id]))
if (onlyTopic) todo = todo.filter((q) => q.topicId === onlyTopic)
todo = todo.slice(0, limit)
const batches = makeBatches(todo, batchSize)

const done = Object.keys(store.explanations).length
console.log(`Пояснень уже є: ${done}/${bank.questions.length}. У цьому запуску: ${todo.length} питань, ${batches.length} запитів (${model}, effort ${effort}).`)

if (dryRun) {
  const first = batches[0]
  if (first) {
    const content = batchContent(first, topics, PUBLIC)
    console.log('\n--- system ---\n' + SYSTEM_PROMPT)
    console.log('\n--- перший запит ---')
    for (const b of content) console.log(b.type === 'text' ? b.text + '\n' : `[зображення webp, ${Math.round((b.source.data.length * 3) / 4 / 1024)} КБ]`)
  }
  process.exit(0)
}

const client = new Anthropic()
let completed = 0
let failedTotal = 0
const usage = { input: 0, output: 0 }

async function runBatch(questions: typeof todo): Promise<void> {
  const ids = questions.map((q) => q.id)
  try {
    const response = await client.beta.messages.create({
      model,
      max_tokens: 16000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      system: SYSTEM_PROMPT,
      output_config: { effort, format: { type: 'json_schema', schema: OUTPUT_SCHEMA } },
      messages: [{ role: 'user', content: batchContent(questions, topics, PUBLIC) }],
    })
    usage.input += response.usage.input_tokens
    usage.output += response.usage.output_tokens

    if (response.stop_reason === 'refusal') {
      console.warn(`  ✗ ${ids.join(', ')}: модель відмовила (${response.stop_details?.category ?? 'без категорії'})`)
      failedTotal += ids.length
      return
    }
    if (response.stop_reason === 'max_tokens') {
      console.warn(`  ✗ ${ids.join(', ')}: відповідь обрізано (max_tokens) — спробуйте менший --batch`)
      failedTotal += ids.length
      return
    }
    const text = response.content.find((b) => b.type === 'text')
    if (!text || text.type !== 'text') throw new Error('немає текстової відповіді')

    const { ok, failed } = validateOutput(text.text, ids)
    for (const e of ok) {
      store.explanations[e.id] = { text: e.text, rules: e.rules, source: 'generated', model: response.model }
      if (e.doubt) store.doubts[e.id] = e.doubtNote || 'модель сумнівається в офіційній відповіді'
      else delete store.doubts[e.id]
    }
    for (const f of failed) console.warn(`  ✗ ${f.id}: ${f.reason}`)
    failedTotal += failed.length
    completed += ok.length
    save()
    console.log(`  ✓ ${ids[0]}…${ids[ids.length - 1]} (${completed}/${todo.length})`)
  } catch (e) {
    failedTotal += ids.length
    if (e instanceof Anthropic.AuthenticationError) {
      console.error('Немає доступу до API: задайте ANTHROPIC_API_KEY (у середовищі або у файлі .env) або виконайте `ant auth login`.')
      process.exit(1)
    } else if (e instanceof Anthropic.RateLimitError) console.warn(`  ✗ ${ids.join(', ')}: ліміт запитів — запустіть пізніше, готове збережено`)
    else if (e instanceof Anthropic.APIError) console.warn(`  ✗ ${ids.join(', ')}: помилка API ${e.status}: ${e.message}`)
    else if (e instanceof SyntaxError) console.warn(`  ✗ ${ids.join(', ')}: некоректний JSON у відповіді`)
    else throw e
  }
}

// Simple worker pool.
let next = 0
await Promise.all(
  Array.from({ length: Math.min(concurrency, batches.length) }, async () => {
    while (next < batches.length) await runBatch(batches[next++])
  }),
)

console.log(`\nГотово: +${completed}, не вдалося: ${failedTotal}. Токени: вхід ${usage.input}, вихід ${usage.output}.`)
console.log(`Усього пояснень: ${Object.keys(store.explanations).length}/${bank.questions.length}. Сумнівних ключів: ${Object.keys(store.doubts).length} (поле "doubts" у ${path.relative(ROOT, OUT)}).`)
