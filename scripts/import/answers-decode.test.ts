import { describe, expect, it } from 'vitest'
import { GH, GW } from './glyphs.ts'
import { encodeVec, type ScanCell, type ScanResult, type ScanRow } from './answers-scan.ts'
import { classifyRows, decodeAnswers } from './answers-decode.ts'

/** A distinct synthetic "glyph" per digit: a vertical bar at a digit-specific column. */
function digitVec(d: string): string {
  const v = new Array<number>(GW * GH).fill(0)
  const col = Number(d) * 2
  for (let y = 0; y < GH; y++) v[y * GW + col] = 1
  return encodeVec(v)
}

function cells(values: (string | null)[]): ScanCell[] {
  return Array.from({ length: 8 }, (_, col) => {
    const t = values[col]
    const glyphs = t ? [...t].map((d, i) => ({ x0: i * 12, x1: i * 12 + 10, y0: 0, y1: 20, v: digitVec(d) })) : []
    return { col, glyphs, whole: t && t.length === 1 ? digitVec(t) : null }
  })
}

let index = 0
function row(kind: 'q' | 'a', values: (string | null)[], blockStart = false): ScanRow {
  return {
    page: 1,
    index: index++,
    labelWidth: kind === 'q' ? 95 : 118,
    blockStart,
    cells: cells(values),
    image: 'x.png',
    boxes: Array.from({ length: 8 }, () => [0, 0, 1, 1] as [number, number, number, number]),
  }
}

describe('decodeAnswers', () => {
  // topic "1": 10 questions (with a blank cell mid-row), topic "2": 3 questions
  const scan: ScanResult = {
    source: 'answers.pdf',
    createdAt: '',
    rows: [
      { ...row('q', []), labelWidth: 0 }, // junk row (title)
      row('q', ['1', '2', '3', '4', '5', '6', '7', '8'], true),
      row('a', ['3', '1', '4', '1', '5', '2', '2', '3']),
      row('q', ['9', null, '10']),
      row('a', ['2', null, '4']),
      row('q', ['1', '2', '3'], true),
      row('a', ['5', '4', '3']),
    ],
  }

  it('tells question rows from answer rows by label width', () => {
    expect(classifyRows(scan.rows)).toEqual(['junk', 'question', 'answer', 'question', 'answer', 'question', 'answer'])
  })

  it('assigns numbers per topic and reads answers', () => {
    const r = decodeAnswers(scan, [
      { id: '1', count: 10 },
      { id: '2', count: 3 },
    ])
    expect(r.problems).toEqual([])
    expect(r.numberAccuracy).toEqual({ cells: 13, correct: 13 })
    const got = Object.fromEntries(r.answers.map((a) => [`${a.topicId}-${a.number}`, a.answer]))
    expect(got).toMatchObject({ '1-1': 3, '1-8': 3, '1-9': 2, '1-10': 4, '2-1': 5, '2-3': 3 })
  })

  it('reports a count mismatch with tests.pdf', () => {
    const r = decodeAnswers(scan, [
      { id: '1', count: 10 },
      { id: '2', count: 4 },
    ])
    expect(r.problems.some((p) => p.includes('тема 2'))).toBe(true)
  })
})
