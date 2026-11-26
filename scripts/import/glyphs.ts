/**
 * Tiny glyph toolkit for reading printed digits from a scanned table:
 * segmentation into glyphs (connected components), normalisation to a fixed
 * grid and nearest-template classification.
 */

export const GW = 20
export const GH = 24

/** Binary image: 1 = ink. */
export interface Bitmap {
  width: number
  height: number
  data: Uint8Array
}

export interface Glyph {
  /** Bounding box inside the cell. */
  x0: number
  y0: number
  x1: number
  y1: number
  /** Normalised GW×GH intensities 0..1, row-major. */
  vec: number[]
}

interface Box {
  x0: number
  y0: number
  x1: number
  y1: number
  area: number
}

/** Connected components (8-neighbourhood) with their bounding boxes. */
export function components(b: Bitmap): Box[] {
  const { width: w, height: h, data } = b
  const seen = new Uint8Array(w * h)
  const out: Box[] = []
  const stack: number[] = []
  for (let i = 0; i < data.length; i++) {
    if (!data[i] || seen[i]) continue
    const box: Box = { x0: w, y0: h, x1: -1, y1: -1, area: 0 }
    stack.push(i)
    seen[i] = 1
    while (stack.length) {
      const j = stack.pop()!
      const x = j % w
      const y = (j - x) / w
      box.area++
      if (x < box.x0) box.x0 = x
      if (x > box.x1) box.x1 = x
      if (y < box.y0) box.y0 = y
      if (y > box.y1) box.y1 = y
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx
          const ny = y + dy
          if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue
          const k = ny * w + nx
          if (data[k] && !seen[k]) {
            seen[k] = 1
            stack.push(k)
          }
        }
    }
    out.push(box)
  }
  return out
}

/** Normalises a region of a bitmap into a GW×GH vector, keeping aspect ratio. */
export function normalise(b: Bitmap, x0: number, y0: number, x1: number, y1: number): number[] {
  const w = x1 - x0 + 1
  const h = y1 - y0 + 1
  const s = Math.min(GW / w, GH / h)
  const tw = w * s
  const th = h * s
  const ox = (GW - tw) / 2
  const oy = (GH - th) / 2
  const vec = new Array<number>(GW * GH).fill(0)
  // Area sampling: every source pixel adds to the target cell it falls in.
  const cnt = new Array<number>(GW * GH).fill(0)
  for (let y = y0; y <= y1; y++)
    for (let x = x0; x <= x1; x++) {
      const tx = Math.min(GW - 1, Math.floor(ox + (x - x0 + 0.5) * s))
      const ty = Math.min(GH - 1, Math.floor(oy + (y - y0 + 0.5) * s))
      vec[ty * GW + tx] += b.data[y * b.width + x]
      cnt[ty * GW + tx]++
    }
  return vec.map((v, i) => (cnt[i] ? v / cnt[i] : 0))
}

export interface SegmentOptions {
  /** Components smaller than this (pixels) are noise. */
  minArea: number
  /** A glyph must be at least this tall (pixels). */
  minHeight: number
  /** Typical width of a digit, used to split touching digits (0 = never split). */
  digitWidth: number
}

/** Splits a cell bitmap into digit glyphs ordered left to right. */
export function segment(b: Bitmap, opt: SegmentOptions): Glyph[] {
  const comps = components(b).filter((c) => c.area >= opt.minArea)
  comps.sort((a, c) => a.x0 - c.x0)
  // Merge components that overlap horizontally (broken strokes of one digit).
  const groups: Box[] = []
  for (const c of comps) {
    const g = groups[groups.length - 1]
    const overlap = g ? Math.min(g.x1, c.x1) - Math.max(g.x0, c.x0) : -1
    if (g && (overlap >= 2 || overlap >= Math.min(c.x1 - c.x0, g.x1 - g.x0) * 0.3)) {
      g.x0 = Math.min(g.x0, c.x0)
      g.x1 = Math.max(g.x1, c.x1)
      g.y0 = Math.min(g.y0, c.y0)
      g.y1 = Math.max(g.y1, c.y1)
      g.area += c.area
      continue
    }
    groups.push({ ...c })
  }
  const tall = groups.filter((g) => g.y1 - g.y0 + 1 >= opt.minHeight)
  const out: Glyph[] = []
  for (const g of tall) {
    const w = g.x1 - g.x0 + 1
    const parts = opt.digitWidth > 0 && w > opt.digitWidth * 1.55 ? Math.round(w / opt.digitWidth) : 1
    for (let p = 0; p < parts; p++) {
      const x0 = g.x0 + Math.round((w * p) / parts)
      const x1 = g.x0 + Math.round((w * (p + 1)) / parts) - 1
      // tighten vertical bounds to ink inside the slice
      let y0 = g.y1
      let y1 = g.y0
      for (let y = g.y0; y <= g.y1; y++)
        for (let x = x0; x <= x1; x++)
          if (b.data[y * b.width + x]) {
            if (y < y0) y0 = y
            if (y > y1) y1 = y
          }
      if (y1 < y0) continue
      out.push({ x0, y0, x1, y1, vec: normalise(b, x0, y0, x1, y1) })
    }
  }
  return out
}

export type Templates = Map<string, number[]>

/** Average vector per label. */
export function buildTemplates(samples: { label: string; vec: number[] }[]): Templates {
  const sum = new Map<string, { v: number[]; n: number }>()
  for (const s of samples) {
    const e = sum.get(s.label) ?? { v: new Array<number>(s.vec.length).fill(0), n: 0 }
    s.vec.forEach((x, i) => (e.v[i] += x))
    e.n++
    sum.set(s.label, e)
  }
  const t: Templates = new Map()
  for (const [k, e] of sum) t.set(k, e.v.map((x) => x / e.n))
  return t
}

export interface Classification {
  label: string
  distance: number
  /** Second-best label and distance. */
  runnerUp: string
  runnerUpDistance: number
  /** 0..1: how much better the best match is than the runner-up. */
  margin: number
}

export function classify(vec: number[], templates: Templates, allowed?: string[]): Classification {
  const scored: { label: string; d: number }[] = []
  for (const [label, t] of templates) {
    if (allowed && !allowed.includes(label)) continue
    let d = 0
    for (let i = 0; i < t.length; i++) d += (t[i] - vec[i]) ** 2
    scored.push({ label, d: Math.sqrt(d) })
  }
  scored.sort((a, b) => a.d - b.d)
  const [best, second] = scored
  const margin = second ? (second.d - best.d) / Math.max(1e-9, second.d) : 1
  return { label: best.label, distance: best.d, runnerUp: second?.label ?? '', runnerUpDistance: second?.d ?? Infinity, margin }
}

/** k-nearest-neighbours vote over labelled samples (a second, independent reader). */
export function knn(vec: number[], samples: { label: string; vec: number[] }[], k = 7, allowed?: string[]): { label: string; votes: number } {
  const best: { label: string; d: number }[] = []
  for (const s of samples) {
    if (allowed && !allowed.includes(s.label)) continue
    let d = 0
    for (let i = 0; i < vec.length; i++) d += (s.vec[i] - vec[i]) ** 2
    if (best.length < k || d < best[best.length - 1].d) {
      best.push({ label: s.label, d })
      best.sort((a, b) => a.d - b.d)
      if (best.length > k) best.pop()
    }
  }
  const votes = new Map<string, number>()
  for (const b of best) votes.set(b.label, (votes.get(b.label) ?? 0) + 1)
  let label = ''
  let n = 0
  for (const [l, v] of votes) if (v > n) [label, n] = [l, v]
  return { label, votes: n }
}
