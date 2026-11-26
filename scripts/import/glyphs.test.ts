import { describe, expect, it } from 'vitest'
import { buildTemplates, classify, components, knn, segment, type Bitmap } from './glyphs.ts'

/** Builds a bitmap from ASCII art ('#' = ink). */
function bitmap(rows: string[]): Bitmap {
  const width = rows[0].length
  const data = new Uint8Array(width * rows.length)
  rows.forEach((r, y) => [...r].forEach((c, x) => (data[y * width + x] = c === '#' ? 1 : 0)))
  return { width, height: rows.length, data }
}

// "1" and "7" side by side, plus a speck
const cell = bitmap([
  '...................',
  '...#.....######....',
  '..##..........#....',
  '...#.........#.....',
  '...#.........#.....',
  '...#........#......',
  '...#........#......',
  '...#.......#.......',
  '..###......#.....#.',
  '...................',
])

describe('glyph segmentation', () => {
  it('finds connected components', () => {
    expect(components(cell)).toHaveLength(3)
  })

  it('splits digits, drops specks, orders left to right', () => {
    const g = segment(cell, { minArea: 3, minHeight: 5, digitWidth: 0 })
    expect(g).toHaveLength(2)
    expect(g[0].x0).toBeLessThan(g[1].x0)
    expect(g[0].vec).toHaveLength(20 * 24)
  })
})

describe('template classification', () => {
  const [one, seven] = segment(cell, { minArea: 3, minHeight: 5, digitWidth: 0 })
  const samples = [
    { label: '1', vec: one.vec },
    { label: '7', vec: seven.vec },
  ]

  it('classifies by nearest template', () => {
    const t = buildTemplates(samples)
    expect(classify(one.vec, t).label).toBe('1')
    expect(classify(seven.vec, t).label).toBe('7')
    expect(classify(seven.vec, t, ['1']).label).toBe('1')
    expect(classify(one.vec, t).margin).toBeGreaterThan(0)
  })

  it('k-NN votes over samples', () => {
    expect(knn(seven.vec, samples, 1).label).toBe('7')
  })
})
