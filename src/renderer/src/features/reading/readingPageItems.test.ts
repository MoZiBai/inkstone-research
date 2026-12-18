import { describe, expect, it } from 'vitest'
import { partitionItemsByPage } from './readingPageItems'

describe('reading inspector page priority', () => {
  it('keeps current-page items first without changing order inside either group', () => {
    const items = [
      { id: 'other-a', page: 2 },
      { id: 'current-a', page: 5 },
      { id: 'other-b', page: null },
      { id: 'current-b', page: 5 }
    ]
    const result = partitionItemsByPage(items, 5, (item) => item.page)
    expect(result.currentPageItems.map((item) => item.id)).toEqual(['current-a', 'current-b'])
    expect(result.otherPageItems.map((item) => item.id)).toEqual(['other-a', 'other-b'])
    expect(items.map((item) => item.id)).toEqual(['other-a', 'current-a', 'other-b', 'current-b'])
  })
  it('separates other PDF versions before checking page numbers', () => {
    const items = [
      { id: 'same-page-old', page: 1, hash: 'old' },
      { id: 'current', page: 1, hash: 'new' },
      { id: 'same-file', page: 2, hash: 'new' },
      { id: 'other-page-old', page: 2, hash: 'old' }
    ]
    const result = partitionItemsByPage(items, 1, (item) => item.page, (item) => item.hash === 'new')
    expect(result.currentPageItems).toEqual([items[1]])
    expect(result.otherPageItems).toEqual([items[2]])
    expect(result.otherVersionItems).toEqual([items[0], items[3]])
  })
})
