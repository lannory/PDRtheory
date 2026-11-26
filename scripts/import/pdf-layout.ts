/**
 * Turns a text-based PDF into a flat, reading-ordered stream of
 * text lines and images (with page coordinates), which is much easier
 * to parse than raw pdf.js text items.
 */
import fs from 'node:fs'
import { getDocument, OPS } from 'pdfjs-dist/legacy/build/pdf.mjs'
import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist/types/src/display/api.js'

export interface LineItem {
  kind: 'line'
  page: number
  /** Left x of the first glyph run (PDF points). */
  x: number
  /** Baseline y (PDF points, origin bottom-left). */
  y: number
  text: string
  /** True when most characters of the line are set in a bold font. */
  bold: boolean
  /** Font family names used in the line. */
  fonts: string[]
}

export interface ImageItem {
  kind: 'image'
  page: number
  /** pdf.js object id, used to fetch pixels later. */
  name: string
  x: number
  /** Bottom y. */
  y: number
  width: number
  height: number
}

export type LayoutItem = LineItem | ImageItem

/** Top edge of an item, used for vertical ordering. */
export function topOf(item: LayoutItem): number {
  return item.kind === 'image' ? item.y + item.height : item.y
}

export async function openPdf(file: string): Promise<PDFDocumentProxy> {
  const data = new Uint8Array(fs.readFileSync(file))
  return getDocument({ data, verbosity: 0, isEvalSupported: false }).promise
}

type Matrix = [number, number, number, number, number, number]
const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0]

function multiply(m: Matrix, n: Matrix): Matrix {
  return [
    m[0] * n[0] + m[2] * n[1],
    m[1] * n[0] + m[3] * n[1],
    m[0] * n[2] + m[2] * n[3],
    m[1] * n[2] + m[3] * n[3],
    m[0] * n[4] + m[2] * n[5] + m[4],
    m[1] * n[4] + m[3] * n[5] + m[5],
  ]
}

/** Finds every painted raster image and its bounding box on the page. */
export async function pageImages(page: PDFPageProxy, pageNo: number): Promise<ImageItem[]> {
  const ops = await page.getOperatorList()
  const stack: Matrix[] = [IDENTITY]
  const out: ImageItem[] = []
  for (let i = 0; i < ops.fnArray.length; i++) {
    const fn = ops.fnArray[i]
    const args = ops.argsArray[i]
    if (fn === OPS.save) stack.push(stack[stack.length - 1])
    else if (fn === OPS.restore) stack.pop()
    else if (fn === OPS.transform) stack[stack.length - 1] = multiply(stack[stack.length - 1], args as Matrix)
    else if (fn === OPS.paintImageXObject) {
      const m = stack[stack.length - 1]
      // Image space is the unit square; transform its corners.
      const xs = [m[4], m[4] + m[0], m[4] + m[2], m[4] + m[0] + m[2]]
      const ys = [m[5], m[5] + m[1], m[5] + m[3], m[5] + m[1] + m[3]]
      const x = Math.min(...xs)
      const y = Math.min(...ys)
      out.push({
        kind: 'image',
        page: pageNo,
        name: String(args[0]),
        x,
        y,
        width: Math.max(...xs) - x,
        height: Math.max(...ys) - y,
      })
    }
  }
  return out
}

interface RawRun {
  x: number
  y: number
  width: number
  str: string
  bold: boolean
  font: string
}

/** Groups text runs with (almost) the same baseline into lines. */
export async function pageLines(page: PDFPageProxy, pageNo: number): Promise<LineItem[]> {
  const tc = await page.getTextContent()
  const runs: RawRun[] = []
  for (const item of tc.items) {
    if (!('str' in item) || item.str === '') continue
    let font = item.fontName
    try {
      // commonObjs holds the loaded font; its name tells us the face.
      const f = page.commonObjs.get(item.fontName) as { name?: string } | undefined
      if (f?.name) font = f.name.replace(/^[A-Z]{6}\+/, '')
    } catch {
      /* font not resolved: keep internal id */
    }
    // Page numbers are set in Calibri; they sometimes share a baseline with
    // the first text line, so drop them before grouping.
    if (/calibri/i.test(font) && /^\s*\d*\s*$/.test(item.str)) continue
    runs.push({
      x: item.transform[4],
      y: item.transform[5],
      width: item.width,
      str: item.str,
      bold: /bold|black|heavy/i.test(font),
      font,
    })
  }

  runs.sort((a, b) => b.y - a.y || a.x - b.x)
  const groups: RawRun[][] = []
  for (const r of runs) {
    const g = groups[groups.length - 1]
    if (g && Math.abs(g[0].y - r.y) <= 2.5) g.push(r)
    else groups.push([r])
  }

  const lines: LineItem[] = []
  for (const g of groups) {
    g.sort((a, b) => a.x - b.x)
    let text = ''
    let prevEnd = -Infinity
    let boldChars = 0
    let chars = 0
    for (const r of g) {
      const gap = r.x - prevEnd
      if (text && gap > 1 && !text.endsWith(' ') && !r.str.startsWith(' ')) text += ' '
      text += r.str
      prevEnd = r.x + r.width
      const n = r.str.replace(/\s/g, '').length
      chars += n
      if (r.bold) boldChars += n
    }
    text = text.replace(/\s+/g, ' ').trim()
    if (!text) continue
    lines.push({
      kind: 'line',
      page: pageNo,
      x: g[0].x,
      y: g[0].y,
      text,
      bold: chars > 0 && boldChars / chars > 0.5,
      fonts: [...new Set(g.map((r) => r.font))],
    })
  }
  return lines
}

export interface PageLayout {
  page: number
  width: number
  height: number
  items: LayoutItem[]
}

/** Lines and images of one page sorted top-to-bottom. */
export async function pageLayout(doc: PDFDocumentProxy, pageNo: number): Promise<PageLayout> {
  const page = await doc.getPage(pageNo)
  const [, , width, height] = page.view
  // Operator list first: it loads fonts, so text runs can resolve font names.
  const images = await pageImages(page, pageNo)
  const lines = await pageLines(page, pageNo)
  const items: LayoutItem[] = [...lines, ...images]
  items.sort((a, b) => topOf(b) - topOf(a) || a.x - b.x)
  return { page: pageNo, width, height, items }
}
