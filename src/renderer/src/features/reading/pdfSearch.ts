export interface PdfTextSearchMatch {
  id: string
  pageNumber: number
  start: number
  end: number
}

export function findPdfTextMatches(
  text: string,
  query: string,
  pageNumber: number,
  startSequence = 0,
  limit = 20_000
): PdfTextSearchMatch[] {
  const needle = query.trim()
  if (!needle || limit <= 0) return []
  const matches: PdfTextSearchMatch[] = []
  // Indices must refer to the original UTF-16 text. Lowercasing the whole
  // page can change its length (for example, capital I with a dot).
  const pattern = new RegExp(needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'giu')
  for (const hit of text.matchAll(pattern)) {
    const start = hit.index
    matches.push({
      id: `${pageNumber}:${start}:${startSequence + matches.length}`,
      pageNumber,
      start,
      end: start + hit[0].length
    })
    if (matches.length >= limit) break
  }
  return matches
}

export interface SearchFragment {
  id: string
  node: number
  start: number
  end: number
}

// A PDF.js span can contain an entire line or just one glyph. Match the
// combined text offsets to individual nodes without splitting the text layer.
export function searchFragments(lengths: readonly number[], matches: readonly PdfTextSearchMatch[]): SearchFragment[] {
  let offset = 0
  let index = 0
  const result: SearchFragment[] = []
  for (let node = 0; node < lengths.length && index < matches.length; node += 1) {
    const length = lengths[node]!
    if (!length) continue
    const end = offset + length
    while (index < matches.length) {
      const match = matches[index]!
      if (match.start >= end) break
      if (match.end > offset) {
        result.push({
          id: match.id, node,
          start: Math.max(0, match.start - offset),
          end: Math.min(length, match.end - offset)
        })
      }
      if (match.end > end) break
      index += 1
    }
    offset = end
  }
  return result
}

export function nextPdfSearchIndex(current: number, count: number, direction: -1 | 1): number {
  if (count <= 0) return -1
  const safeCurrent = current < 0 || current >= count ? 0 : current
  return (safeCurrent + direction + count) % count
}
