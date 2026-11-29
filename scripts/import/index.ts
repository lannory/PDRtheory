/**
 * npm run import — builds public/data/questions.json from tests.pdf + answers.pdf.
 *
 * Re-runnable; flags:
 *   --rescan        re-scan answers.pdf even if data/cache/answers-scan.json exists
 *   --skip-images   do not re-render pictures (keep existing files)
 *   --review        also render review sheets (data/cache/review/*.png) for checking answers by eye
 *
 * Inputs : tests.pdf, answers.pdf, data/answer-overrides.json (manual answer fixes),
 *          data/text-fixes.json (missing spaces etc. in the PDF text)
 * Outputs: public/data/questions.json, public/data/images/*.webp,
 *          data/import-report.md, data/cache/* (caches, not committed)
 */
import fs from 'node:fs'
import path from 'node:path'
import type { Question, QuestionBank, Topic } from '../../src/types/question.ts'
import { openPdf } from './pdf-layout.ts'
import { layoutAll } from './layout-all.ts'
import { parseTests, topicCategories, topicTitle } from './parse-tests.ts'
import { imageRegions, renderRegion, strayTinyImages } from './images.ts'
import { scanAnswers, type ScanResult } from './answers-scan.ts'
import { decodeAnswers } from './answers-decode.ts'
import { renderReviewSheets } from './review-sheet.ts'
import { validate, writeReport, type Overrides } from './report.ts'
import { textFixer, type TextFixes } from './text-fixes.ts'

const args = new Set(process.argv.slice(2))
const ROOT = process.cwd()
const TESTS = path.join(ROOT, 'tests.pdf')
const ANSWERS = path.join(ROOT, 'answers.pdf')
const CACHE = path.join(ROOT, 'data/cache')
const OUT_DIR = path.join(ROOT, 'public/data')
const IMG_DIR = path.join(OUT_DIR, 'images')
const OVERRIDES = path.join(ROOT, 'data/answer-overrides.json')
const TEXT_FIXES = path.join(ROOT, 'data/text-fixes.json')

const log = (s: string) => console.log(s)
const t0 = Date.now()
fs.mkdirSync(CACHE, { recursive: true })

/* 1. tests.pdf → topics + questions ------------------------------------ */
log('1/5 Читаю tests.pdf…')
const testsDoc = await openPdf(TESTS)
const items = await layoutAll(testsDoc, (p) => {
  if (p % 100 === 0) log(`  сторінка ${p}/${testsDoc.numPages}`)
})
const parsed = parseTests(items)
log(`  тем: ${parsed.topics.length}, питань: ${parsed.questions.length}`)

/* 2. pictures ----------------------------------------------------------- */
log('2/5 Картинки…')
const imagesOf = new Map<string, string[]>()
const imageNotes: string[] = []
if (!args.has('--skip-images')) fs.rmSync(IMG_DIR, { recursive: true, force: true })
fs.mkdirSync(IMG_DIR, { recursive: true })
let rendered = 0
for (const q of parsed.questions) {
  const id = `${q.topicId}-${q.number}`
  const regions = imageRegions(q.images)
  const stray = strayTinyImages(q.images, regions)
  if (stray.length) imageNotes.push(`${id}: пропущено ${stray.length} дрібних зображень-міток (не ілюстрації)`)
  const files: string[] = []
  for (let i = 0; i < regions.length; i++) {
    const name = `${id}${regions.length > 1 ? `-${i + 1}` : ''}.webp`
    const file = path.join(IMG_DIR, name)
    if (!args.has('--skip-images') || !fs.existsSync(file)) {
      await renderRegion(testsDoc, regions[i], file)
      rendered++
      if (rendered % 200 === 0) log(`  ${rendered} картинок`)
    }
    files.push(`data/images/${name}`)
  }
  imagesOf.set(id, files)
}
log(`  відрендерено: ${rendered}`)

/* 3. answers.pdf → scanned table (cached) -------------------------------- */
log('3/5 Таблиця відповідей…')
const scanFile = path.join(CACHE, 'answers-scan.json')
let scan: ScanResult
if (!args.has('--rescan') && fs.existsSync(scanFile)) {
  scan = JSON.parse(fs.readFileSync(scanFile, 'utf8')) as ScanResult
  log('  використовую кеш data/cache/answers-scan.json (--rescan, щоб пересканувати)')
} else {
  scan = await scanAnswers(ANSWERS, CACHE, log)
  fs.writeFileSync(scanFile, JSON.stringify(scan))
}

/* 4. decode + manual overrides ------------------------------------------ */
log('4/5 Розпізнаю відповіді…')
const topicCounts = parsed.topics.map((t) => ({ id: t.id, count: parsed.questions.filter((q) => q.topicId === t.id).length }))
const decoded = decodeAnswers(scan, topicCounts)
fs.writeFileSync(path.join(CACHE, 'answers-decoded.json'), JSON.stringify(decoded, null, 1))
const overrides: Overrides = fs.existsSync(OVERRIDES) ? JSON.parse(fs.readFileSync(OVERRIDES, 'utf8')) : { answers: {} }
log(`  точність читання номерів питань: ${decoded.numberAccuracy.correct}/${decoded.numberAccuracy.cells}`)

if (args.has('--review')) {
  const files = await renderReviewSheets(
    decoded.answers.map((a) => ({
      id: `${a.topicId}-${a.number}`,
      qImage: a.qImage,
      qBox: a.qBox,
      aImage: a.aImage,
      aBox: a.aBox,
      label: a.knnAnswer !== a.answer ? `${a.answer}/${a.knnAnswer}` : String(a.answer),
      flag: a.issues.length > 0 || a.margin < 0.1,
    })),
    path.join(CACHE, 'review'),
    'all',
    120,
    12,
  )
  log(`  аркуші перевірки: ${files.length} файлів у data/cache/review/`)
}

/* 5. assemble, validate, write ------------------------------------------- */
log('5/5 Збираю й перевіряю…')
const ocrById = new Map(decoded.answers.map((a) => [`${a.topicId}-${a.number}`, a]))
const textFixes: TextFixes = fs.existsSync(TEXT_FIXES) ? JSON.parse(fs.readFileSync(TEXT_FIXES, 'utf8')) : { fixes: {} }
const fixText = textFixer(textFixes.fixes)
const questions: Question[] = parsed.questions.map((q) => {
  const id = `${q.topicId}-${q.number}`
  const ov = overrides.answers[id]
  const ocr = ocrById.get(id)
  return {
    id,
    topicId: q.topicId,
    number: q.number,
    text: fixText.apply(q.text),
    options: q.options.map((o) => ({ ...o, text: fixText.apply(o.text) })),
    correct: ov?.answer ?? ocr?.answer ?? 0,
    images: imagesOf.get(id) ?? [],
    page: q.page,
  }
})

const topics: Topic[] = parsed.topics.map((t, order) => ({
  id: t.id,
  order,
  title: fixText.apply(topicTitle(t.rawTitle)),
  categories: topicCategories(t.rawTitle),
  questionCount: questions.filter((q) => q.topicId === t.id).length,
}))

const bank: QuestionBank = {
  generatedAt: new Date().toISOString(),
  source: { tests: path.basename(TESTS), answers: path.basename(ANSWERS) },
  topics,
  questions,
}

const result = validate({ bank, parsed, decoded, overrides, imageNotes, publicDir: path.join(ROOT, 'public') })
fs.mkdirSync(OUT_DIR, { recursive: true })
fs.writeFileSync(path.join(OUT_DIR, 'questions.json'), JSON.stringify(bank))
writeReport(path.join(ROOT, 'data/import-report.md'), result)

log('')
log(result.summary.join('\n'))
log(`Виправлень тексту (data/text-fixes.json): ${fixText.count()}`)
if (fixText.unused().length) log(`  Не знайдено в PDF (застарілі ключі): ${fixText.unused().join(', ')}`)
log(`\nГотово за ${((Date.now() - t0) / 1000).toFixed(0)} с. Звіт: data/import-report.md`)
process.exit(0)
