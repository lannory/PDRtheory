/**
 * Scanning of answers.pdf — a scanned (image-only) table:
 *
 *   | Розділ N | Питання   | 1 | 2 | 3 | ... | 8 |
 *   |          | Відповідь | 3 | 1 | 4 | ... | 2 |
 *
 * Every page is rendered, ruling lines are detected (table-grid.ts) and the
 * ink of every cell is split into digit glyphs (glyphs.ts). Reading the
 * digits happens later in answers-decode.ts, where the known question
 * numbering is used to learn digit templates from this very scan.
 *
 * The scan is cached in data/cache/answers-scan.json (rendering is slow);
 * row images are saved to data/cache/answer-rows/ for manual review.
 */
import fs from 'node:fs'
import path from 'node:path'
import { createCanvas, type Canvas } from '@napi-rs/canvas'
import { openPdf } from './pdf-layout.ts'
import { normalise, segment, type Bitmap } from './glyphs.ts'
import { detectGrid, inkCount, inkThreshold, toGray, type Gray, type Grid } from './table-grid.ts'

const SCALE = 3
export const DATA_COLS = 8

export interface ScanGlyph {
  x0: number
  x1: number
  y0: number
  y1: number
  /** GW×GH intensities 0..1 encoded as hex digits 0..f. */
  v: string
}

export interface ScanCell {
  col: number
  glyphs: ScanGlyph[]
  /** All ink of the cell normalised as one glyph (answer cells hold one digit). */
  whole: string | null
}

export interface ScanRow {
  page: number
  /** Row index on the page. */
  index: number
  /** Width of the ink in the label cell ("Питання" is shorter than "Відповідь"). */
  labelWidth: number
  /**
   * True when the ruling line above the row crosses the "Розділ N" column,
   * i.e. a new section block starts here (also true for the first row of a page).
   */
  blockStart: boolean
  cells: ScanCell[]
  /** Row image for manual review (relative to project root). */
  image: string
  /** Cell boxes [x0, y0, x1, y1] inside the row image, data columns 0..7. */
  boxes: [number, number, number, number][]
}

export interface ScanResult {
  source: string
  createdAt: string
  rows: ScanRow[]
}

export const encodeVec = (v: number[]) => v.map((x) => Math.round(x * 15).toString(16)).join('')
export const decodeVec = (s: string) => [...s].map((c) => parseInt(c, 16) / 15)

/* ---------------------------------------------------------------------- */

function renderGray(canvas: Canvas): Gray {
  const img = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height)
  return toGray(img.data, canvas.width, canvas.height)
}

/**
 * Picks the table columns (label column + 8 data columns = 10 lines)
 * from detected vertical lines: data columns are ~equally spaced,
 * the label column is wider.
 */
export function pickColumns(lines: number[]): number[] | null {
  for (let end = lines.length - 1; end >= DATA_COLS; end--) {
    const cand = [lines[end]]
    let step = 0
    for (let i = end - 1; i >= 0 && cand.length < DATA_COLS + 1; i--) {
      const d = cand[0] - lines[i]
      if (d < 60) continue
      if (!step) step = d
      if (Math.abs(d - step) <= step * 0.15) cand.unshift(lines[i])
      else if (d > step * 1.15) break
    }
    if (cand.length < DATA_COLS + 1) continue
    const first = cand[0]
    const label = [...lines].reverse().find((x) => first - x > step * 1.1 && first - x < step * 2.2)
    if (label === undefined) continue
    return [label, ...cand]
  }
  return null
}

/** Stable columns + the best row detection over a few thresholds (faded scans need a higher one). */
export function bestGrid(g: Gray): { grid: Grid; threshold: number } {
  let cols: number[] | null = null
  let vSlope = 0
  for (const th of [235, inkThreshold(g), 240]) {
    const grid = detectGrid(g, th)
    cols = pickColumns(grid.cols)
    vSlope = grid.vSlope
    if (cols) break
  }
  if (!cols) throw new Error('table columns not found')
  let best: { grid: Grid; threshold: number } | null = null
  for (const th of [inkThreshold(g), 235, 240]) {
    const grid = detectGrid(g, th)
    if (!best || grid.rows.length > best.grid.rows.length) best = { grid, threshold: th }
  }
  best!.grid.cols = cols
  best!.grid.vSlope = vSlope
  return best!
}

/** Adds rows cut off by the page edge (no ruling line above / below them). */
export function addEdgeRows(g: Gray, grid: Grid, threshold: number): void {
  const rows = grid.rows
  if (rows.length < 3) return
  const gaps = rows
    .slice(1)
    .map((r, i) => r - rows[i])
    .sort((a, b) => a - b)
  const h = gaps[Math.floor(gaps.length / 2)]
  const x0 = grid.cols[1]
  const x1 = grid.cols[grid.cols.length - 1]
  const hasInk = (y0: number, y1: number) => inkCount(g, x0 + 10, y0, x1 - 10, y1, threshold) > 150
  const first = rows[0]
  if (first - h > 0 && hasInk(first - h + 8, first - 8)) rows.unshift(first - h)
  const last = rows[rows.length - 1]
  if (last + h < g.height && hasInk(last + 8, last + h - 8)) rows.push(last + h)
}

interface Rect {
  x0: number
  y0: number
  x1: number
  y1: number
}

/** Cell rectangle between two row lines and two column lines (skew-aware). */
export function cellRect(grid: Grid, r: number, c: number, inset = 4): Rect {
  const yAt = (row: number, x: number) => grid.rows[row] + grid.hSlope * x
  const xAt = (col: number, y: number) => grid.cols[col] + grid.vSlope * y
  const xl = grid.cols[c]
  const xr = grid.cols[c + 1]
  const yt = Math.max(yAt(r, xl), yAt(r, xr))
  const yb = Math.min(yAt(r + 1, xl), yAt(r + 1, xr))
  const x0 = Math.max(xAt(c, yt), xAt(c, yb))
  const x1 = Math.min(xAt(c + 1, yt), xAt(c + 1, yb))
  return { x0: Math.round(x0 + inset), y0: Math.round(yt + inset), x1: Math.round(x1 - inset), y1: Math.round(yb - inset) }
}

/** Paper and ink grey levels of a page (robust percentiles). */
export function grayLevels(g: Gray): { ink: number; paper: number } {
  const hist = new Array<number>(256).fill(0)
  for (const v of g.data) hist[v]++
  const pct = (p: number) => {
    let acc = 0
    for (let v = 0; v < 256; v++) {
      acc += hist[v]
      if (acc >= g.data.length * p) return v
    }
    return 255
  }
  return { ink: pct(0.003), paper: pct(0.5) }
}

/**
 * Binary bitmap of a cell with a per-cell adaptive threshold (halfway between
 * the darkest interior pixel and the paper), so thin grey strokes and faded
 * pages still binarise well. Remnants of ruling lines along the borders are wiped.
 */
export function cellBitmap(g: Gray, rect: Rect, levels: { ink: number; paper: number }): Bitmap {
  const w = Math.max(1, rect.x1 - rect.x0)
  const h = Math.max(1, rect.y1 - rect.y0)
  const data = new Uint8Array(w * h)
  const at = (x: number, y: number) => {
    const gx = rect.x0 + x
    const gy = rect.y0 + y
    return gx >= 0 && gy >= 0 && gx < g.width && gy < g.height ? g.data[gy * g.width + gx] : 255
  }
  // Darkest interior pixel (15th darkest, to ignore single specks; independent of cell size).
  const interior: number[] = []
  for (let y = 6; y < h - 6; y++) for (let x = 6; x < w - 6; x++) interior.push(at(x, y))
  interior.sort((a, b) => a - b)
  const cellInk = interior.length > 15 ? interior[15] : 255
  // Too light compared to the page contrast → treat the cell as empty.
  if (levels.paper - cellInk < (levels.paper - levels.ink) * 0.12) return { width: w, height: h, data }
  const thr = levels.paper - (levels.paper - cellInk) * 0.3
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data[y * w + x] = at(x, y) < thr ? 1 : 0
  const edge = 10
  void edge
  for (let x = 0; x < w; x++) {
    if (x >= edge && x < w - edge) continue
    let n = 0
    for (let y = 0; y < h; y++) n += data[y * w + x]
    if (n > h * 0.85) for (let y = 0; y < h; y++) data[y * w + x] = 0
  }
  // Horizontal ruling lines can run through the middle of a cell (skewed or
  // doubled lines); digits never cover half of the cell width, so wipe any
  // row that dark, plus its immediate neighbours (line thickness).
  const wipe: number[] = []
  for (let y = 0; y < h; y++) {
    let n = 0
    for (let x = 0; x < w; x++) n += data[y * w + x]
    if (n > w * 0.5) wipe.push(y)
  }
  for (const y of wipe) {
    for (let x = 0; x < w; x++) data[y * w + x] = 0
    // remove thin line pixels just above/below, keep digit strokes (dark on both rows)
    for (const yy of [y - 1, y + 1]) {
      if (yy < 0 || yy >= h || wipe.includes(yy)) continue
      for (let x = 0; x < w; x++) {
        const above = yy - 1 >= 0 ? data[(yy - 1) * w + x] : 0
        const below = yy + 1 < h ? data[(yy + 1) * w + x] : 0
        if (!above || !below) data[yy * w + x] = 0
      }
    }
  }
  return { width: w, height: h, data }
}

/** Horizontal extent of the ink in a bitmap (ignores specks). */
function inkWidth(b: Bitmap): number {
  let x0 = b.width
  let x1 = -1
  for (let x = 0; x < b.width; x++) {
    let n = 0
    for (let y = 0; y < b.height; y++) n += b.data[y * b.width + x]
    if (n >= 2) {
      if (x < x0) x0 = x
      x1 = x
    }
  }
  return x1 >= x0 ? x1 - x0 + 1 : 0
}

/** Share of dark pixels along a (skewed) horizontal line between x0 and x1. */
function lineCoverage(g: Gray, grid: Grid, row: number, x0: number, x1: number, threshold: number): number {
  let n = 0
  let total = 0
  for (let x = Math.max(0, Math.round(x0)); x < Math.min(g.width, Math.round(x1)); x++) {
    const y = Math.round(grid.rows[row] + grid.hSlope * x)
    total++
    for (let k = -3; k <= 3; k++) {
      const yy = y + k
      if (yy >= 0 && yy < g.height && g.data[yy * g.width + x] < threshold) {
        n++
        break
      }
    }
  }
  return total ? n / total : 0
}

/* Glyph geometry at SCALE = 3 (digits are ~20 px tall, ~11 px wide). */
const SEGMENT = { minArea: 8, minHeight: 13, digitWidth: 13 }

export async function scanAnswers(file: string, cacheDir: string, log: (s: string) => void = console.log): Promise<ScanResult> {
  const doc = await openPdf(file)
  const rowsDir = path.join(cacheDir, 'answer-rows')
  fs.rmSync(rowsDir, { recursive: true, force: true })
  fs.mkdirSync(rowsDir, { recursive: true })
  const rows: ScanRow[] = []

  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p)
    const vp = page.getViewport({ scale: SCALE })
    const canvas = createCanvas(Math.round(vp.width), Math.round(vp.height))
    await page.render({ canvasContext: canvas.getContext('2d') as unknown as CanvasRenderingContext2D, viewport: vp }).promise
    const g = renderGray(canvas)
    const { grid, threshold } = bestGrid(g)
    addEdgeRows(g, grid, threshold)
    const levels = grayLevels(g)

    for (let r = 0; r + 1 < grid.rows.length; r++) {
      const labelRect = cellRect(grid, r, 0)
      if (labelRect.y1 - labelRect.y0 < 15) continue
      const labelWidth = inkWidth(cellBitmap(g, labelRect, levels))
      // The "Розділ" column is ~1.3 label columns wide, left of the label column.
      const labelW = grid.cols[1] - grid.cols[0]
      const blockStart = r === 0 || lineCoverage(g, grid, r, grid.cols[0] - labelW * 1.2, grid.cols[0] - 12, threshold) > 0.6

      const cells: ScanCell[] = []
      const rects: Rect[] = []
      for (let c = 0; c < DATA_COLS; c++) {
        const rect = cellRect(grid, r, c + 1)
        rects.push(rect)
        const bmp = cellBitmap(g, rect, levels)
        const glyphs = segment(bmp, SEGMENT).map((gl) => ({ x0: gl.x0, x1: gl.x1, y0: gl.y0, y1: gl.y1, v: encodeVec(gl.vec) }))
        let whole: string | null = null
        if (glyphs.length) {
          const x0 = Math.min(...glyphs.map((gl) => gl.x0))
          const x1 = Math.max(...glyphs.map((gl) => gl.x1))
          const y0 = Math.min(...glyphs.map((gl) => gl.y0))
          const y1 = Math.max(...glyphs.map((gl) => gl.y1))
          whole = encodeVec(normalise(bmp, x0, y0, x1, y1))
        }
        cells.push({ col: c, glyphs, whole })
      }

      // Save the row strip for manual review.
      const top = Math.round(Math.min(grid.rows[r], grid.rows[r] + grid.hSlope * canvas.width)) - 4
      const bottom = Math.round(Math.max(grid.rows[r + 1], grid.rows[r + 1] + grid.hSlope * canvas.width)) + 4
      const x0 = Math.max(0, grid.cols[0] - 4)
      const strip = createCanvas(Math.max(1, canvas.width - x0 - 40), Math.max(1, bottom - top))
      const sctx = strip.getContext('2d')
      sctx.drawImage(canvas, x0, top, strip.width, strip.height, 0, 0, strip.width, strip.height)
      const image = path.join(rowsDir, `p${String(p).padStart(2, '0')}_r${String(r).padStart(2, '0')}.png`)
      fs.writeFileSync(image, strip.toBuffer('image/png'))

      const boxes = rects.map((b) => [b.x0 - x0, b.y0 - top, b.x1 - x0, b.y1 - top] as [number, number, number, number])
      rows.push({ page: p, index: r, labelWidth, blockStart, cells, boxes, image: path.relative('.', image).replace(/\\/g, '/') })
    }
    log(`  answers.pdf, с. ${p}: ${grid.rows.length - 1} рядків таблиці`)
    page.cleanup()
  }
  return { source: path.basename(file), createdAt: new Date().toISOString(), rows }
}
