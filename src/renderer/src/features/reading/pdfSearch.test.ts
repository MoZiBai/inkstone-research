import { describe, expect, it } from 'vitest'
import { findPdfTextMatches, nextPdfSearchIndex, searchFragments } from './pdfSearch'

describe('PDF text search', () => {
  it('finds every non-overlapping Chinese and case-insensitive match', () => {
    expect(findPdfTextMatches('墓葬 ABC 墓葬 abc', '墓葬', 3).map((match) => match.start)).toEqual([0, 7])
    expect(findPdfTextMatches('ABC abc', 'abc', 1).map((match) => match.start)).toEqual([0, 4])
  })

  it('keeps stable page-specific match identifiers and honors limits', () => {
    expect(findPdfTextMatches('aaaa', 'a', 2, 8, 2).map((match) => match.id)).toEqual(['2:0:8', '2:1:9'])
  })

  it('wraps previous and next navigation', () => {
    expect(nextPdfSearchIndex(2, 3, 1)).toBe(0)
    expect(nextPdfSearchIndex(0, 3, -1)).toBe(2)
    expect(nextPdfSearchIndex(0, 0, 1)).toBe(-1)
  })

  it('preserves original offsets and treats regular expression symbols as literal text', () => {
    const text = 'İ 𠀀文 A.B? [4] + (a) $ 鼠标'
    for (const phrase of ['A.B?', '[4]', '+', '(a)', '$', '鼠标', '𠀀文']) {
      const result = findPdfTextMatches(text, phrase, 1)
      expect(result).toHaveLength(1)
      expect(text.slice(result[0]!.start, result[0]!.end)).toBe(phrase)
    }
    expect(findPdfTextMatches('aab', 'a.b', 1)).toHaveLength(0)
  })

  it('distinguishes two words within one span and continues into the next span', () => {
    const parts = ['研究与研究的', '', '边', '界和证据']
    const words = findPdfTextMatches(parts.join(''), '研究', 2)
    const lengths = parts.map((part) => part.length)
    expect(searchFragments(lengths, words)).toEqual([
      { node: 0, start: 0, end: 2, id: words[0]!.id },
      { node: 0, start: 3, end: 5, id: words[1]!.id }
    ])
    const crossing = findPdfTextMatches(parts.join(''), '的边界', 2)
    const fragments = searchFragments(lengths, crossing)
    expect(fragments).toHaveLength(3)
    expect(fragments.map((hit) => parts[hit.node]!.slice(hit.start, hit.end)).join('')).toEqual('的边界')
    expect(new Set(fragments.map((hit) => hit.id))).toEqual(new Set([crossing[0]!.id]))
  })
})
