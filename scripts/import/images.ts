/**
 * Question pictures.
 *
 * Instead of dumping raw image XObjects we render the page *region* that the
 * images occupy. This keeps overlays (small icons drawn on top of a photo)
 * and side-by-side pictures together exactly as they look in the PDF.
 */
import fs from 'node:fs'
import path from 'node:path'
import { createCanvas } from '@napi-rs/canvas'
import type { PDFDocumentProxy } from 'pdfjs-dist/types/src/display/api.js'
import type { ImageItem } from './pdf-layout.ts'

export interface Region {
  page: number
  x0: number
  y0: number
  x1: number
  y1: number
}

/** Images this small are labels/markers (e.g. "1)" drawn as a picture), not illustrations. */
const TINY = 20
/** Images closer than this (points) are treated as parts of one picture. */
const JOIN_GAP = 16

const isTiny = (i: ImageItem) => i.width < TINY && i.height < TINY

function intersects(r: Region, i: ImageItem, gap: number): boolean {
  return (
    r.page === i.page &&
    i.x <= r.x1 + gap &&
    i.x + i.width >= r.x0 - gap &&
    i.y <= r.y1 + gap &&
    i.y + i.height >= r.y0 - gap
  )
}

/**
 * Groups the images of one question into picture regions:
 * overlapping / adjacent images are merged; tiny images are kept only when
 * they lie on top of a real picture (overlay icons).
 */
export function imageRegions(images: ImageItem[]): Region[] {
  const regions: Region[] = []
  for (const img of images.filter((i) => !isTiny(i))) {
    const hit = regions.find((r) => intersects(r, img, JOIN_GAP))
    if (hit) {
      hit.x0 = Math.min(hit.x0, img.x)
      hit.y0 = Math.min(hit.y0, img.y)
      hit.x1 = Math.max(hit.x1, img.x + img.width)
      hit.y1 = Math.max(hit.y1, img.y + img.height)
    } else {
      regions.push({ page: img.page, x0: img.x, y0: img.y, x1: img.x + img.width, y1: img.y + img.height })
    }
  }
  // Merging can make two earlier regions touch; repeat until stable.
  let merged = true
  while (merged) {
    merged = false
    outer: for (let a = 0; a < regions.length; a++) {
      for (let b = a + 1; b < regions.length; b++) {
        const rb = regions[b]
        const asImage: ImageItem = { kind: 'image', page: rb.page, name: '', x: rb.x0, y: rb.y0, width: rb.x1 - rb.x0, height: rb.y1 - rb.y0 }
        if (intersects(regions[a], asImage, JOIN_GAP)) {
          const ra = regions[a]
          ra.x0 = Math.min(ra.x0, rb.x0)
          ra.y0 = Math.min(ra.y0, rb.y0)
          ra.x1 = Math.max(ra.x1, rb.x1)
          ra.y1 = Math.max(ra.y1, rb.y1)
          regions.splice(b, 1)
          merged = true
          break outer
        }
      }
    }
  }
  // Keep document order (top to bottom, page by page).
  return regions.sort((a, b) => a.page - b.page || b.y1 - a.y1 || a.x0 - b.x0)
}

/** Ignored tiny images that are not part of any picture (for the report). */
export function strayTinyImages(images: ImageItem[], regions: Region[]): ImageItem[] {
  return images.filter((i) => isTiny(i) && !regions.some((r) => intersects(r, i, 0)))
}

/** Render scale: aim for ~1000 px wide pictures, between 2x and 6x (small signs get sharper). */
export function renderScale(r: Region): number {
  const w = r.x1 - r.x0
  return Math.min(6, Math.max(2, 1000 / w))
}

/** Renders a page region to a WebP file. */
export async function renderRegion(doc: PDFDocumentProxy, r: Region, outFile: string): Promise<{ width: number; height: number }> {
  const page = await doc.getPage(r.page)
  const scale = renderScale(r)
  const pageHeight = page.view[3]
  const viewport = page.getViewport({
    scale,
    offsetX: -r.x0 * scale,
    offsetY: -(pageHeight - r.y1) * scale,
  })
  const width = Math.max(1, Math.round((r.x1 - r.x0) * scale))
  const height = Math.max(1, Math.round((r.y1 - r.y0) * scale))
  const canvas = createCanvas(width, height)
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, width, height)
  // pdf.js expects a DOM-like 2D context; @napi-rs/canvas is compatible.
  await page.render({ canvasContext: ctx as unknown as CanvasRenderingContext2D, viewport }).promise
  fs.mkdirSync(path.dirname(outFile), { recursive: true })
  fs.writeFileSync(outFile, await canvas.encode('webp', 82))
  return { width, height }
}
