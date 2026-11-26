/** Reads the whole PDF into one reading-ordered layout stream. */
import type { PDFDocumentProxy } from 'pdfjs-dist/types/src/display/api.js'
import { pageLayout, type LayoutItem } from './pdf-layout.ts'

export async function layoutAll(doc: PDFDocumentProxy, onPage?: (p: number) => void): Promise<LayoutItem[]> {
  const items: LayoutItem[] = []
  for (let p = 1; p <= doc.numPages; p++) {
    const { items: pageItems } = await pageLayout(doc, p)
    items.push(...pageItems)
    onPage?.(p)
  }
  return items
}
