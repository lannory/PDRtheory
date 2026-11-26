/**
 * Turns the scanned answer table (answers-scan.ts) into "topic-number → answer".
 *
 * Key idea: question numbers in the table are known in advance — every
 * topic ("Розділ") lists 1..N in order and starts on a new row, and N is
 * known from tests.pdf. So the question rows give thousands of digit glyphs
 * with a known label. From them we learn digit templates of this very scan
 * and use them to read the answer digits. Reading the question numbers back
 * with the same templates measures how reliable the reader is.
 */
import { buildTemplates, classify, knn, type Templates } from './glyphs.ts'
import { decodeVec, type ScanResult, type ScanRow } from './answers-scan.ts'

export interface TopicCount {
  id: string
  count: number
}

const ANSWER_DIGITS = ['1', '2', '3', '4', '5']

export type RowKind = 'question' | 'answer' | 'junk'

export interface DecodedAnswer {
  topicId: string
  number: number
  /** Answer digit or null when it could not be read. */
  answer: number | null
  /** 0..1 separation between the best and second-best digit template. */
  margin: number
  /** Answer of the second reader (k-NN over all digit samples) and its votes out of 7. */
  knnAnswer: number | null
  knnVotes: number
  runnerUp: string
  /** What the question cell read as (for alignment checks). */
  readNumber: string
  page: number
  /** Row images and cell boxes of the number and of the answer (for review sheets). */
  qImage: string
  qBox: [number, number, number, number]
  aImage: string | null
  aBox: [number, number, number, number] | null
  col: number
  issues: string[]
}

export interface DecodeResult {
  answers: DecodedAnswer[]
  /** Accuracy of reading the question-number glyphs (leave-one-out free estimate). */
  numberAccuracy: { cells: number; correct: number }
  rowKinds: { page: number; index: number; kind: RowKind; labelWidth: number }[]
  /** Global problems (alignment, leftover rows...). */
  problems: string[]
}

/** Splits label widths into "Питання" (short) and "Відповідь" (long) with 2-means. */
export function classifyRows(rows: ScanRow[]): RowKind[] {
  const valid = rows.map((r) => r.labelWidth).filter((w) => w >= 60 && w <= 125)
  let a = Math.min(...valid)
  let b = Math.max(...valid)
  for (let it = 0; it < 20; it++) {
    const mid = (a + b) / 2
    const lo = valid.filter((w) => w < mid)
    const hi = valid.filter((w) => w >= mid)
    a = lo.reduce((s, x) => s + x, 0) / Math.max(1, lo.length)
    b = hi.reduce((s, x) => s + x, 0) / Math.max(1, hi.length)
  }
  const mid = (a + b) / 2
  return rows.map((r) => {
    if (r.labelWidth < 60 || r.labelWidth > 125) return 'junk'
    if (!r.cells.some((c) => c.glyphs.length)) return 'junk'
    return r.labelWidth < mid ? 'question' : 'answer'
  })
}

interface Slot {
  topicId: string
  number: number
  qRow: ScanRow
  aRow: ScanRow | null
  col: number
}

export function decodeAnswers(scan: ScanResult, topics: TopicCount[]): DecodeResult {
  const problems: string[] = []
  const kinds = classifyRows(scan.rows)
  const rowKinds = scan.rows.map((r, i) => ({ page: r.page, index: r.index, kind: kinds[i], labelWidth: r.labelWidth }))

  // --- 1. pair question rows with the following answer rows ----------------
  const pairs: { q: ScanRow; a: ScanRow | null }[] = []
  for (let i = 0; i < scan.rows.length; i++) {
    if (kinds[i] !== 'question') continue
    let j = i + 1
    while (j < scan.rows.length && kinds[j] === 'junk') j++
    const a = j < scan.rows.length && kinds[j] === 'answer' ? scan.rows[j] : null
    if (!a) problems.push(`с. ${scan.rows[i].page}, рядок ${scan.rows[i].index}: після «Питання» немає рядка «Відповідь»`)
    pairs.push({ q: scan.rows[i], a })
  }
  for (let i = 0; i < scan.rows.length; i++) {
    if (kinds[i] !== 'answer') continue
    let j = i - 1
    while (j >= 0 && kinds[j] === 'junk') j--
    if (j < 0 || kinds[j] !== 'question') problems.push(`с. ${scan.rows[i].page}, рядок ${scan.rows[i].index}: «Відповідь» без рядка «Питання» перед ним`)
  }

  // --- 2. assign expected numbers --------------------------------------------
  // Every topic lists 1..N and starts on a new row; N is known from tests.pdf.
  // When a topic is full, the next question row starts the next topic.
  // The ruling line across the "Розділ" column (blockStart) is an independent
  // check that a new section really starts there.
  const slots: Slot[] = []
  let t = 0
  let filled = 0
  const perTopic = new Map<string, number>()
  for (const { q, a } of pairs) {
    // A slot exists when either the number or its answer has ink
    // (on the faded last page some numbers are too light).
    const cells = q.cells.filter((c) => c.glyphs.length > 0 || (a?.cells[c.col].glyphs.length ?? 0) > 0)
    if (!cells.length) continue
    if (t < topics.length && filled >= topics[t].count) {
      t++
      filled = 0
    }
    if (t >= topics.length) {
      problems.push(`с. ${q.page}, рядок ${q.index}: зайвий рядок питань після останньої теми`)
      continue
    }
    const topic = topics[t]
    if (filled === 0 && !q.blockStart) problems.push(`с. ${q.page}, рядок ${q.index}: тема ${topic.id} починається тут, але межі розділу в скані не видно — перевірити вирівнювання`)
    for (const c of cells) {
      filled++
      if (filled > topic.count) {
        problems.push(`с. ${q.page}, рядок ${q.index}: у темі ${topic.id} більше номерів, ніж питань у tests.pdf (${topic.count})`)
        break
      }
      slots.push({ topicId: topic.id, number: filled, qRow: q, aRow: a, col: c.col })
    }
    perTopic.set(topic.id, Math.min(filled, topic.count))
  }
  for (const topic of topics) {
    const got = perTopic.get(topic.id) ?? 0
    if (got !== topic.count) problems.push(`тема ${topic.id}: у таблиці знайдено ${got} номерів, у tests.pdf — ${topic.count} питань`)
  }

  // --- 3. learn digit templates from question numbers ----------------------
  const samples: { label: string; vec: number[] }[] = []
  for (const s of slots) {
    const glyphs = s.qRow.cells[s.col].glyphs
    const digits = String(s.number)
    if (glyphs.length !== digits.length) continue
    glyphs.forEach((g, i) => samples.push({ label: digits[i], vec: decodeVec(g.v) }))
  }
  const templates: Templates = buildTemplates(samples)
  const answerSamples = samples.filter((x) => ANSWER_DIGITS.includes(x.label))

  // --- 4. read numbers back (reader quality) and the answers ---------------
  let correct = 0
  const answers: DecodedAnswer[] = []
  for (const s of slots) {
    const readNumber = s.qRow.cells[s.col].glyphs.map((g) => classify(decodeVec(g.v), templates).label).join('')
    if (readNumber === String(s.number)) correct++
    const issues: string[] = []
    if (readNumber !== String(s.number)) issues.push(`номер у таблиці прочитано як «${readNumber}», очікувався ${s.number}`)

    let answer: number | null = null
    let margin = 0
    let runnerUp = ''
    let knnAnswer: number | null = null
    let knnVotes = 0
    const aCell = s.aRow?.cells[s.col]
    if (!aCell || aCell.glyphs.length === 0) issues.push('порожня клітинка відповіді')
    else {
      if (aCell.glyphs.length > 1) issues.push(`у клітинці відповіді ${aCell.glyphs.length} фрагменти`)
      // An answer is a single digit: classify all ink of the cell as one glyph.
      const cls = classify(decodeVec(aCell.whole ?? aCell.glyphs[0].v), templates, ANSWER_DIGITS)
      answer = Number(cls.label)
      margin = cls.margin
      runnerUp = cls.runnerUp
      const second = knn(decodeVec(aCell.whole ?? aCell.glyphs[0].v), answerSamples, 7, ANSWER_DIGITS)
      knnAnswer = Number(second.label)
      knnVotes = second.votes
      if (knnAnswer !== answer) issues.push(`читачі розходяться: шаблон → ${answer}, k-NN → ${knnAnswer}`)
    }
    answers.push({
      topicId: s.topicId,
      number: s.number,
      answer,
      margin,
      runnerUp,
      knnAnswer,
      knnVotes,
      readNumber,
      page: (s.aRow ?? s.qRow).page,
      qImage: s.qRow.image,
      qBox: s.qRow.boxes[s.col],
      aImage: s.aRow?.image ?? null,
      aBox: s.aRow?.boxes[s.col] ?? null,
      col: s.col,
      issues,
    })
  }

  return { answers, numberAccuracy: { cells: slots.length, correct }, rowKinds, problems }
}
