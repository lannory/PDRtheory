/** Debug helper: prints the layout stream of tests.pdf (npm run import:dump > file). */
import { openPdf, pageLayout } from './pdf-layout.ts'

const file = process.argv[2] ?? 'tests.pdf'
const doc = await openPdf(file)
const from = Number(process.argv[3] ?? 1)
const to = Number(process.argv[4] ?? doc.numPages)
for (let p = from; p <= to; p++) {
  const { items } = await pageLayout(doc, p)
  for (const it of items) {
    if (it.kind === 'image') console.log(`${p}\t${it.y.toFixed(0)}\tIMG ${it.name} ${it.width.toFixed(0)}x${it.height.toFixed(0)} @${it.x.toFixed(0)}`)
    else console.log(`${p}\t${it.y.toFixed(0)}\t${it.x.toFixed(0)}\t${it.bold ? 'B' : 'R'}\t${it.fonts.join(',')}\t${it.text}`)
  }
}
process.exit(0)
