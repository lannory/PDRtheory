/**
 * Detects the ruling lines of a scanned table from a grayscale bitmap
 * using projection profiles (share of dark pixels per row / column).
 */

export interface Gray {
  width: number
  height: number
  /** 0 = black … 255 = white, row-major. */
  data: Uint8Array
}

export function toGray(rgba: Uint8ClampedArray | Uint8Array, width: number, height: number): Gray {
  const data = new Uint8Array(width * height)
  for (let i = 0, j = 0; j < data.length; i += 4, j++) {
    data[j] = Math.round(0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2])
  }
  return { width, height, data }
}

/**
 * Darkness threshold for a page: halfway between paper and ink,
 * estimated from percentiles (copes with faded scans).
 */
export function inkThreshold(g: Gray): number {
  const hist = new Array<number>(256).fill(0)
  for (const v of g.data) hist[v]++
  const pct = (p: number) => {
    let acc = 0
    const target = g.data.length * p
    for (let v = 0; v < 256; v++) {
      acc += hist[v]
      if (acc >= target) return v
    }
    return 255
  }
  const paper = pct(0.5)
  const ink = pct(0.005)
  return Math.round(ink + (paper - ink) * 0.55)
}

/** Groups consecutive indices whose score passes `min` into line centres. */
function peaks(profile: number[], min: number): number[] {
  const out: number[] = []
  let start = -1
  for (let i = 0; i <= profile.length; i++) {
    const on = i < profile.length && profile[i] >= min
    if (on && start < 0) start = i
    if (!on && start >= 0) {
      out.push(Math.round((start + i - 1) / 2))
      start = -1
    }
  }
  return out
}

/** Merges lines closer than `minGap` (double detections). */
function dedupe(lines: number[], minGap: number): number[] {
  const out: number[] = []
  for (const l of lines) {
    if (out.length && l - out[out.length - 1] < minGap) out[out.length - 1] = Math.round((out[out.length - 1] + l) / 2)
    else out.push(l)
  }
  return out
}

/**
 * Longest dark run along a scan line, allowing short gaps (scan noise)
 * and checking ±`spread` neighbouring scan lines (slight skew).
 */
function longestRun(len: number, isDark: (i: number) => boolean, maxGap = 6): number {
  let best = 0
  let run = 0
  let gap = 0
  for (let i = 0; i < len; i++) {
    if (isDark(i)) {
      run += gap + 1
      gap = 0
    } else if (run > 0 && gap < maxGap) gap++
    else {
      run = 0
      gap = 0
    }
    if (run > best) best = run
  }
  return best
}

export interface Grid {
  /** x of vertical lines at y = 0 (left to right). */
  cols: number[]
  /** y of horizontal lines at x = 0 (top to bottom). */
  rows: number[]
  /** Horizontal lines: y(x) = row + hSlope * x. */
  hSlope: number
  /** Vertical lines: x(y) = col + vSlope * y. */
  vSlope: number
}

/**
 * Longest dark run of every scan line (0..across-1), looking only at
 * positions from..to along it, following the given slope.
 * `sample(a, c)` tells if the pixel at position a along scan line c is dark.
 */
function lineProfile(
  across: number,
  from: number,
  to: number,
  slope: number,
  sample: (a: number, c: number) => boolean,
): number[] {
  const prof: number[] = []
  for (let c = 0; c < across; c++) {
    prof.push(
      longestRun(to - from, (i) => {
        const a = from + i
        return sample(a, Math.round(c + slope * a))
      }),
    )
  }
  return prof
}

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b)
  return s.length ? s[Math.floor(s.length / 2)] : 0
}

/** Slope estimate: find lines in two halves and compare their positions. */
function estimateSlope(
  across: number,
  along: number,
  minRunShare: number,
  sample: (a: number, c: number) => boolean,
): number {
  const half = Math.floor(along / 2)
  const a = dedupe(peaks(lineProfile(across, 0, half, 0, sample), half * minRunShare), 12)
  const b = dedupe(peaks(lineProfile(across, half, along, 0, sample), half * minRunShare), 12)
  const d: number[] = []
  for (const pa of a) {
    const pb = b.reduce((best, x) => (Math.abs(x - pa) < Math.abs(best - pa) ? x : best), Number.POSITIVE_INFINITY)
    if (Math.abs(pb - pa) < 40) d.push(pb - pa)
  }
  return d.length >= 3 ? median(d) / half : 0
}

/**
 * Ruling lines are long continuous dark runs; text and right-aligned digit
 * columns are not (they have gaps between glyphs / rows). Scans can be
 * slightly skewed, so lines are searched along an estimated slope.
 */
export function detectGrid(g: Gray, threshold = inkThreshold(g), spread = 2): Grid {
  const { width, height, data } = g
  const dark = (x: number, y: number) => x >= 0 && y >= 0 && x < width && y < height && data[y * width + x] < threshold
  const nearV = (x: number, y: number) => {
    for (let k = -spread; k <= spread; k++) if (dark(x + k, y)) return true
    return false
  }
  const nearH = (x: number, y: number) => {
    for (let k = -spread; k <= spread; k++) if (dark(x, y + k)) return true
    return false
  }

  // Vertical lines: scan lines are columns (c = x), position along = y.
  const vSample = (y: number, x: number) => nearV(x, y)
  const vSlope = estimateSlope(width, height, 0.15, vSample)
  const cols = dedupe(peaks(lineProfile(width, 0, height, vSlope, vSample), height * 0.15), 12)

  // Horizontal lines: scan lines are rows (c = y), position along = x.
  const hSample = (x: number, y: number) => nearH(x, y)
  const hSlope = estimateSlope(height, width, 0.3, hSample)
  const rows = dedupe(peaks(lineProfile(height, 0, width, hSlope, hSample), width * 0.35), 12)
  return { cols, rows, hSlope, vSlope }
}

/** Number of dark pixels inside a rectangle (to detect empty cells). */
export function inkCount(g: Gray, x0: number, y0: number, x1: number, y1: number, threshold: number): number {
  let n = 0
  for (let y = Math.max(0, y0); y < Math.min(g.height, y1); y++) {
    for (let x = Math.max(0, x0); x < Math.min(g.width, x1); x++) if (g.data[y * g.width + x] < threshold) n++
  }
  return n
}
