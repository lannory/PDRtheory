/**
 * Manual text fixes for tests.pdf (data/text-fixes.json): some lines in the PDF
 * have no spaces between words ("гальмівнихмеханізмів") or a Latin letter
 * inside a Cyrillic word. Each key is replaced everywhere it occurs.
 */
export interface TextFixes {
  fixes: Record<string, string>
}

export interface TextFixer {
  apply(text: string): string
  /** Keys that never matched (stale entries after the PDF changes). */
  unused(): string[]
  /** Total number of replacements made. */
  count(): number
}

export function textFixer(fixes: Record<string, string>): TextFixer {
  // Longest keys first, so a long glued phrase wins over a shorter key inside it.
  const keys = Object.keys(fixes).sort((a, b) => b.length - a.length)
  const used = new Set<string>()
  let n = 0
  return {
    apply(text) {
      let out = text
      for (const k of keys) {
        if (!out.includes(k)) continue
        const parts = out.split(k)
        n += parts.length - 1
        used.add(k)
        out = parts.join(fixes[k])
      }
      return out
    },
    unused: () => keys.filter((k) => !used.has(k)),
    count: () => n,
  }
}
