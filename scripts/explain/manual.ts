/**
 * Helper for writing explanations by hand / in an assistant session (no API).
 *
 *   npx tsx scripts/explain/manual.ts status
 *   npx tsx scripts/explain/manual.ts show <topic> [from] [to]     compact list, ✓ = official answer
 *   npx tsx scripts/explain/manual.ts sheet <topic> [from] [to]    picture sheets → data/cache/explain-sheets/
 *   npx tsx scripts/explain/manual.ts add <file.json>              merge { "id": ["text"] | ["text", ["rule", ...]] | ["text", [...], "doubt" | null] }
 *   npx tsx scripts/explain/manual.ts weak [maxNewWords] [topic]   explanations that mostly repeat the question and answer
 *
 * Entries are validated like API output (rule format, text length, known ids)
 * and stored with source "generated".
 */
import fs from 'node:fs'
import path from 'node:path'
import { createCanvas, loadImage } from '@napi-rs/canvas'
import type { Explanation, QuestionBank } from '../../src/types/question.ts'
import { isValidRule } from './prompt.ts'

const ROOT = process.cwd()
const PUBLIC = path.join(ROOT, 'public')
const OUT = path.join(PUBLIC, 'data/explanations.json')
const MODEL = 'claude-opus-5-5 (сесія Claude Code, без API)'

interface ExplanationsFile {
  updatedAt: string
  explanations: Record<string, Explanation>
  doubts: Record<string, string>
}

const bank = JSON.parse(fs.readFileSync(path.join(PUBLIC, 'data/questions.json'), 'utf8')) as QuestionBank
const load = (): ExplanationsFile =>
  fs.existsSync(OUT) ? (JSON.parse(fs.readFileSync(OUT, 'utf8')) as ExplanationsFile) : { updatedAt: '', explanations: {}, doubts: {} }

function select(topic: string, from?: string, to?: string) {
  const lo = Number(from ?? 1)
  const hi = Number(to ?? Infinity)
  return bank.questions.filter((q) => q.topicId === topic && q.number >= lo && q.number <= hi)
}

const STOP = new Set(
  'і й та а в у з із зі на до за по від для що це як не ні або чи при під над між його її їх він вона вони ви ми тому тож так також лише тільки бо щоб коли якщо там тут цей ця ці той те яка який які яке є має мають може можуть треба потрібно'.split(' '),
)
const stems = (t: string) =>
  [...t.toLowerCase().matchAll(/[а-яіїєґ'’a-z0-9]+/g)]
    .map((m) => m[0])
    .filter((w) => w.length > 1 && !STOP.has(w))
    .map((w) => w.slice(0, 5))

/** How many (stemmed) words of an explanation are not already in the question + correct answer. */
function novelWords(explanation: string, source: string): number {
  const src = new Set(stems(source))
  return stems(explanation).filter((s) => !src.has(s)).length
}

const [cmd, ...args] = process.argv.slice(2)

if (cmd === 'status') {
  const f = load()
  let total = 0
  for (const t of bank.topics) {
    const qs = bank.questions.filter((q) => q.topicId === t.id)
    const done = qs.filter((q) => f.explanations[q.id]).length
    total += done
    if (done < qs.length) console.log(`${t.id.padEnd(5)} ${String(done).padStart(3)}/${qs.length}`)
  }
  console.log(`Усього: ${total}/${bank.questions.length}; сумнівів: ${Object.keys(f.doubts ?? {}).length}`)
} else if (cmd === 'show') {
  const f = load()
  for (const q of select(args[0], args[1], args[2])) {
    const mark = f.explanations[q.id] ? ' (є)' : ''
    console.log(`#${q.id}${q.images.length ? ' [IMG]' : ''}${mark} ${q.text}`)
    for (const o of q.options) console.log(`  ${o.n === q.correct ? '✓' : ' '}${o.n}) ${o.text}`)
  }
} else if (cmd === 'weak') {
  // Explanations that mostly repeat the question and the correct answer (few new words).
  const f = load()
  const max = Number(args[0] ?? 5)
  const topic = args[1]
  let n = 0
  for (const q of bank.questions) {
    if (topic && q.topicId !== topic) continue
    const e = f.explanations[q.id]
    if (!e) continue
    const novel = novelWords(e.text, `${q.text} ${q.options.find((o) => o.n === q.correct)?.text ?? ''}`)
    if (novel > max) continue
    n++
    console.log(`#${q.id} [нових слів: ${novel}]${q.images.length ? ' [IMG]' : ''} ${q.text}`)
    for (const o of q.options) console.log(`  ${o.n === q.correct ? '✓' : ' '}${o.n}) ${o.text}`)
    console.log(`  E: ${e.text}`)
  }
  console.log(`Усього: ${n}`)
} else if (cmd === 'sheet') {
  const qs = select(args[0], args[1], args[2]).filter((q) => q.images.length)
  const dir = path.join(ROOT, 'data/cache/explain-sheets')
  fs.rmSync(dir, { recursive: true, force: true })
  fs.mkdirSync(dir, { recursive: true })
  const items = qs.flatMap((q) => q.images.map((img) => ({ id: q.id, img })))
  const COLS = 3
  const W = 420
  const PER = 9
  for (let s = 0; s * PER < items.length; s++) {
    const chunk = items.slice(s * PER, s * PER + PER)
    const ims = await Promise.all(chunk.map((c) => loadImage(fs.readFileSync(path.join(PUBLIC, c.img)))))
    const hs = ims.map((im) => Math.round((im.height * W) / im.width))
    const rows = Math.ceil(chunk.length / COLS)
    const rowH = Array.from({ length: rows }, (_, r) => Math.max(...hs.slice(r * COLS, r * COLS + COLS)) + 26)
    const canvas = createCanvas(COLS * (W + 8), rowH.reduce((a, b) => a + b, 0))
    const ctx = canvas.getContext('2d')
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    let y = 0
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < COLS; c++) {
        const i = r * COLS + c
        if (i >= chunk.length) break
        const x = c * (W + 8)
        ctx.fillStyle = '#c00'
        ctx.font = 'bold 18px sans-serif'
        ctx.fillText(chunk[i].id, x + 4, y + 19)
        ctx.drawImage(ims[i], x, y + 24, W, hs[i])
      }
      y += rowH[r]
    }
    const file = path.join(dir, `${args[0]}-${String(s + 1).padStart(2, '0')}.png`)
    fs.writeFileSync(file, canvas.toBuffer('image/png'))
    console.log(file)
  }
} else if (cmd === 'add') {
  const input = JSON.parse(fs.readFileSync(args[0], 'utf8')) as Record<string, [string, string[]?, (string | null)?]>
  const f = load()
  f.doubts ??= {}
  const byId = new Map(bank.questions.map((q) => [q.id, q]))
  let added = 0
  for (const [id, [text, rulesIn, doubt]] of Object.entries(input)) {
    if (!byId.has(id)) throw new Error(`невідомий id ${id}`)
    const t = text.trim()
    if (t.length < 40 || t.length > 900) throw new Error(`${id}: підозріла довжина тексту (${t.length})`)
    // Rewriting an existing explanation: omitted rules / doubt keep their current values.
    const rules = rulesIn ?? f.explanations[id]?.rules ?? []
    const bad = rules.filter((r) => !isValidRule(r))
    if (bad.length) throw new Error(`${id}: некоректні пункти ПДР ${bad.join(', ')}`)
    f.explanations[id] = { text: t, rules, source: 'generated', model: MODEL }
    if (doubt) f.doubts[id] = doubt
    else if (doubt === null) delete f.doubts[id]
    added++
  }
  f.updatedAt = new Date().toISOString()
  // keep a stable order (bank order) for readable diffs
  const ordered: Record<string, Explanation> = {}
  for (const q of bank.questions) if (f.explanations[q.id]) ordered[q.id] = f.explanations[q.id]
  f.explanations = ordered
  fs.writeFileSync(`${OUT}.tmp`, JSON.stringify(f, null, 1))
  fs.renameSync(`${OUT}.tmp`, OUT)
  console.log(`+${added}; усього ${Object.keys(f.explanations).length}/${bank.questions.length}`)
} else {
  console.log('Команди: status | show <topic> [from] [to] | sheet <topic> [from] [to] | weak [maxNewWords] [topic] | add <file.json>')
}
process.exit(0)
