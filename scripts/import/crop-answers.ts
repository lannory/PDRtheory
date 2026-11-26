// Review helper: renders a region of answers.pdf (fractions of the page) at 6x with a contrast stretch.
// npx tsx scripts/import/crop-answers.ts out.png <page> <x0> <y0> <x1> <y1> [lo] [hi]
import { createCanvas } from '@napi-rs/canvas'
import fs from 'node:fs'
import { openPdf } from './pdf-layout.ts'
const [out, p, fx0, fy0, fx1, fy1, lo = '160', hi = '250'] = process.argv.slice(2)
const doc = await openPdf('answers.pdf'); const page = await doc.getPage(Number(p))
const S = 6, [, , pw, ph] = page.view
const r = [Number(fx0) * pw, Number(fy0) * ph, Number(fx1) * pw, Number(fy1) * ph]
const vp = page.getViewport({ scale: S, offsetX: -r[0] * S, offsetY: -r[1] * S })
const c = createCanvas(Math.round((r[2] - r[0]) * S), Math.round((r[3] - r[1]) * S))
const ctx = c.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height)
await page.render({ canvasContext: ctx as any, viewport: vp }).promise
const d = ctx.getImageData(0, 0, c.width, c.height)
for (let i = 0; i < d.data.length; i += 4) { const g = 0.3 * d.data[i] + 0.59 * d.data[i + 1] + 0.11 * d.data[i + 2]; const v = Math.max(0, Math.min(255, (g - Number(lo)) * 255 / (Number(hi) - Number(lo)))); d.data[i] = d.data[i + 1] = d.data[i + 2] = v }
ctx.putImageData(d, 0, 0)
fs.writeFileSync(out, c.toBuffer('image/png'))
process.exit(0)
