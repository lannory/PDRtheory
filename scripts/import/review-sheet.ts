/**
 * Renders "review sheets": for each answer, the question-number cell above
 * the answer cell, cropped from the scan, with the decoded value printed next
 * to it. Used to verify OCR results by eye.
 */
import fs from 'node:fs'
import path from 'node:path'
import { createCanvas, loadImage, type Image } from '@napi-rs/canvas'

export interface ReviewItem {
  id: string
  qImage: string
  qBox: [number, number, number, number]
  aImage: string | null
  aBox: [number, number, number, number] | null
  /** Text printed under the crop (decoded answer). */
  label: string
  /** Highlight (flagged items). */
  flag?: boolean
}

const CELL_W = 90
const CELL_H = 50

export async function renderReviewSheets(items: ReviewItem[], outDir: string, prefix: string, perSheet = 96, columns = 12): Promise<string[]> {
  fs.mkdirSync(outDir, { recursive: true })
  const cache = new Map<string, Image>()
  const img = async (p: string) => {
    let i = cache.get(p)
    if (!i) {
      i = await loadImage(fs.readFileSync(p))
      cache.set(p, i)
    }
    return i
  }
  const tileW = CELL_W + 8
  const tileH = CELL_H * 2 + 30
  const files: string[] = []
  for (let start = 0, n = 1; start < items.length; start += perSheet, n++) {
    const chunk = items.slice(start, start + perSheet)
    const rows = Math.ceil(chunk.length / columns)
    const canvas = createCanvas(columns * tileW, rows * tileH)
    const ctx = canvas.getContext('2d')
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    for (let i = 0; i < chunk.length; i++) {
      const it = chunk[i]
      const x = (i % columns) * tileW + 4
      const y = Math.floor(i / columns) * tileH + 2
      const draw = async (file: string, b: [number, number, number, number], dy: number) => {
        const w = b[2] - b[0]
        const h = b[3] - b[1]
        const s = Math.min(CELL_W / w, CELL_H / h)
        ctx.drawImage(await img(file), b[0], b[1], w, h, x + CELL_W - w * s, y + dy, w * s, h * s)
      }
      await draw(it.qImage, it.qBox, 0)
      if (it.aImage && it.aBox) await draw(it.aImage, it.aBox, CELL_H)
      ctx.strokeStyle = it.flag ? '#e00' : '#bbb'
      ctx.lineWidth = it.flag ? 3 : 1
      ctx.strokeRect(x - 2, y - 1, CELL_W + 4, CELL_H * 2 + 2)
      ctx.fillStyle = it.flag ? '#c00' : '#0a3'
      ctx.font = 'bold 15px sans-serif'
      ctx.fillText(it.label, x, y + CELL_H * 2 + 18)
      ctx.fillStyle = '#555'
      ctx.font = '11px sans-serif'
      ctx.fillText(it.id, x + 26, y + CELL_H * 2 + 17)
    }
    const file = path.join(outDir, `${prefix}-${String(n).padStart(2, '0')}.png`)
    fs.writeFileSync(file, canvas.toBuffer('image/png'))
    files.push(file)
  }
  return files
}
