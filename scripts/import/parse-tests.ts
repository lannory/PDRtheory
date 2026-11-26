/**
 * Parses the layout stream of tests.pdf into topics and questions.
 *
 * Document conventions (observed):
 *  - topic heading: "33. ДОРОЖНІ ЗНАКИ" (upper-case, may wrap to several lines,
 *    sub-topics are numbered "8.1.", "16.2.")
 *  - question: bold line starting with "N." (numbering restarts in every topic)
 *  - option: regular line starting with "N)" (once "N.")
 *  - images are placed between the question text and its options
 *  - questions freely continue on the next page
 */
import type { ImageItem, LayoutItem, LineItem } from './pdf-layout.ts'

export interface ParsedOption {
  n: number
  text: string
}

export interface ParsedQuestion {
  topicId: string
  number: number
  text: string
  options: ParsedOption[]
  images: ImageItem[]
  page: number
  /** Parser warnings for the quality report. */
  warnings: string[]
  /** Question text built from bold lines only (used for recovery). */
  boldText: string
  /** Regular-font lines met before any option (used for recovery). */
  plainTail: string[]
}

export interface ParsedTopic {
  id: string
  rawTitle: string
  page: number
}

export interface ParseResult {
  topics: ParsedTopic[]
  questions: ParsedQuestion[]
  /** Things that could not be attached anywhere. */
  orphans: string[]
}

const HEADING = /^(\d{1,2}(?:\.\d)?)\.\s*(.+)$/
const QUESTION = /^(\d{1,3})\s*\.(?!\d)\s*(.*)$/
const OPTION = /^([1-9])\s*[).]\s*(.*)$/
const HAS_LOWER = /[a-zа-яіїєґ]/u
const HAS_LETTER = /[A-Za-zА-ЯІЇЄҐа-яіїєґ]/u

function isUpperLine(text: string): boolean {
  return HAS_LETTER.test(text) && !HAS_LOWER.test(text)
}

/** Joins wrapped lines; keeps hyphenated compounds together. */
export function joinText(prev: string, next: string): string {
  if (!prev) return next
  if (/[A-Za-zА-Яа-яІЇЄҐіїєґ]-$/u.test(prev)) return prev + next
  return `${prev} ${next}`
}

export function parseTests(items: LayoutItem[]): ParseResult {
  const topics: ParsedTopic[] = []
  const questions: ParsedQuestion[] = []
  const orphans: string[] = []

  let topic: ParsedTopic | null = null
  let q: ParsedQuestion | null = null
  /** True right after a heading line, so wrapped heading lines get appended. */
  let inHeading = false

  const startTopic = (line: LineItem, id: string, title: string) => {
    topic = { id, rawTitle: title, page: line.page }
    topics.push(topic)
    q = null
    inHeading = true
  }

  for (const item of items) {
    if (item.kind === 'image') {
      if (q) {
        q.images.push(item)
        // Tiny images (option labels, overlays) are fine; real pictures after options are suspicious.
        if (q.options.length > 0 && item.width > 20 && item.height > 20) q.warnings.push(`зображення після варіантів (с. ${item.page})`)
      }
      else orphans.push(`image ${item.name} on page ${item.page} before any question`)
      continue
    }

    const line = item
    const text = line.text

    // --- topic headings -------------------------------------------------
    const h = HEADING.exec(text)
    if (h && isUpperLine(h[2]) && line.bold) {
      startTopic(line, h[1], h[2])
      continue
    }
    if (inHeading && isUpperLine(text)) {
      topic!.rawTitle = `${topic!.rawTitle} ${text}`
      continue
    }
    inHeading = false

    if (!topic) continue // document title before the first topic

    const cur = q as ParsedQuestion | null

    // --- question start ---------------------------------------------------
    const qm = QUESTION.exec(text)
    if (qm && line.bold) {
      const number = Number(qm[1])
      const expected = cur ? cur.number + 1 : 1
      if (number === expected || !cur || cur.options.length > 0) {
        const t: ParsedTopic = topic
        const nq: ParsedQuestion = {
          topicId: t.id,
          number,
          text: qm[2].trim(),
          options: [],
          images: [],
          page: line.page,
          warnings: [],
          boldText: qm[2].trim(),
          plainTail: [],
        }
        if (number !== expected) nq.warnings.push(`номер ${number}, очікувався ${expected}`)
        questions.push(nq)
        q = nq
        continue
      }
    }

    if (!cur) {
      orphans.push(`p${line.page}: "${text}" (поза питанням у темі ${(topic as ParsedTopic).id})`)
      continue
    }

    // --- option start -----------------------------------------------------
    const om = OPTION.exec(text)
    if (om && !line.bold && Number(om[1]) === cur.options.length + 1) {
      cur.options.push({ n: Number(om[1]), text: om[2].trim() })
      continue
    }

    // --- continuation -----------------------------------------------------
    if (cur.options.length > 0) {
      const last = cur.options[cur.options.length - 1]
      last.text = joinText(last.text, text)
      if (line.bold) cur.warnings.push(`жирний текст після варіантів: "${text}"`)
    } else {
      cur.text = joinText(cur.text, text)
      if (line.bold) cur.boldText = joinText(cur.boldText, text)
      else cur.plainTail.push(text)
      if (!line.bold) cur.warnings.push(`звичайний (не жирний) текст у питанні: "${text}"`)
    }
  }

  for (const pq of questions) if (pq.options.length === 0) recoverUnnumberedOptions(pq)
  return { topics, questions, orphans }
}

/**
 * A few questions have option numbers drawn as tiny images instead of text
 * ("1)" "2)" ...), so their options end up glued to the question text.
 * The parser keeps the bold question text and the regular-font lines apart
 * via `plainTail`; each regular line that starts with a capital letter
 * begins a new option.
 */
function recoverUnnumberedOptions(q: ParsedQuestion): void {
  if (!q.plainTail.length) return
  const opts: ParsedOption[] = []
  for (const line of q.plainTail) {
    if (/^[A-ZА-ЯІЇЄҐ«"]/u.test(line) || !opts.length) opts.push({ n: opts.length + 1, text: line })
    else opts[opts.length - 1].text = joinText(opts[opts.length - 1].text, line)
  }
  if (opts.length < 2) return
  q.text = q.boldText
  q.options = opts
  q.warnings = [`варіанти без номерів у тексті PDF — відновлено ${opts.length} варіанти за рядками`]
}

/* ---------------------------------------------------------------------- */
/* Topic titles                                                            */
/* ---------------------------------------------------------------------- */

/** Cyrillic look-alikes used in category codes ("А1", "В", "Т"...). */
const LATIN: Record<string, string> = { А: 'A', В: 'B', С: 'C', Д: 'D', Е: 'E', Т: 'T' }

function toLatinCategory(code: string): string {
  return [...code].map((c) => LATIN[c] ?? c).join('')
}

/** Repairs missing spaces that the PDF lost in a few headings. */
function fixSpacing(title: string): string {
  return title
    .replace(/БУДОВА И ТЕРМІНИ/g, 'БУДОВА І ТЕРМІНИ')
    .replace(/ВІДПОВІЛЬНІСТЬ/g, 'ВІДПОВІДАЛЬНІСТЬ')
    .replace(/\s+/g, ' ')
    .replace(/ЩОДО(?=\S)/g, 'ЩОДО ')
    .replace(/(КАТЕГОРІ[ЙЇ])(?=[^\s,])/g, '$1 ')
    .trim()
}

/** Categories named in an "ДОДАТКОВІ ПИТАННЯ ЩОДО КАТЕГОРІЙ ..." heading. */
export function topicCategories(rawTitle: string): string[] {
  const t = fixSpacing(rawTitle)
  const m = /КАТЕГОРІ[ЙЇ]\s+(.+?)(?:\(|$)/.exec(t)
  if (!m) return []
  return m[1]
    .split(/[,\s]+/)
    .map((s) => s.trim())
    .filter(Boolean)
    .map(toLatinCategory)
    .filter((s) => /^[A-Z]\d?E?$/.test(s))
}

/** "ДОДАТКОВІ ПИТАННЯ ЩОДО КАТЕГОРІЙ А1, А (ЗАГАЛЬНІ)" → "Додаткові питання щодо категорій A1, A (загальні)" */
export function topicTitle(rawTitle: string): string {
  const t = fixSpacing(rawTitle)
  const cats = topicCategories(t)
  let s = t.toLocaleLowerCase('uk-UA')
  s = s.charAt(0).toLocaleUpperCase('uk-UA') + s.slice(1)
  if (cats.length) {
    // Re-write the category list with proper (Latin, upper-case) codes.
    s = s.replace(/(категорі[йї])\s+[^(]+/u, (_m, word: string) => `${word} ${cats.join(', ')} `).replace(/\s+\(/, ' (')
  }
  return s.replace(/\s+/g, ' ').replace(/'/g, '’').trim()
}
