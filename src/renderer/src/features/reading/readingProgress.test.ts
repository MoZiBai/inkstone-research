import { afterEach, describe, expect, it, vi } from 'vitest'
import { readPreference, writePreference } from '../../lib/preferences'
import {
  canvasOutputScale, INITIAL_READING_PROGRESS, normalizeReadingProgress, pagePosition, readReadingProgress,
  restorePagePosition, saveReadingProgress, visiblePageLeft
} from './readingProgress'

afterEach(() => vi.unstubAllGlobals())

describe('reading preferences', () => {
  it('normalizes invalid positions and scale without changing the source', () => {
    const source = { page: -2, scale: 100, offset: Infinity, left: -1 }
    expect(normalizeReadingProgress(source)).toEqual({ page: 1, scale: 5, fitWidth: true, offset: 0, left: 0 })
    expect(source.scale).toBe(100)
    expect(normalizeReadingProgress({ page: 10.8, offset: 0.45, left: 0.2 }).page).toBe(10)
  })
  it('isolates positions by document and survives a simulated reload', () => {
    const data = new Map<string, string>()
    vi.stubGlobal('window', { localStorage: { getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => data.set(key, value) } })
    const progress = { page: 28, scale: 2.5, fitWidth: false, offset: 0.34, left: 0.7 }
    saveReadingProgress('book-a', progress)
    expect(readReadingProgress('book-a')).toEqual(progress)
    expect(readReadingProgress('book-b')).toEqual(INITIAL_READING_PROGRESS)
    data.set('broken', '{bad json')
    expect(readPreference('broken', 'fallback')).toBe('fallback')
    data.set('bad-set', '[1,2]')
    expect(readPreference<string[]>('bad-set', [])).toEqual([])
  })
  it('does not break reading if local preferences are unavailable', () => {
    vi.stubGlobal('window', { get localStorage() { throw new Error('disabled') } })
    expect(() => writePreference('test', 'value')).not.toThrow()
    expect(readReadingProgress('book')).toEqual(INITIAL_READING_PROGRESS)
  })
  it('adopts pre-upgrade progress once and resumes each PDF version independently', () => {
    const data = new Map<string, string>()
    vi.stubGlobal('window', { localStorage: { getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => data.set(key, value) } })
    const first = { page: 28, scale: 2.5, fitWidth: false, offset: 0.34, left: 0.7 }
    const revision = { page: 3, scale: 1.5, fitWidth: true, offset: 0.72, left: 0 }
    saveReadingProgress('book-a', first)
    expect(readReadingProgress('book-a', 'original')).toEqual(first)
    saveReadingProgress('book-a', first, 'original')
    expect(readReadingProgress('book-a', 'revision')).toEqual(INITIAL_READING_PROGRESS)
    saveReadingProgress('book-a', revision, 'revision')
    expect(readReadingProgress('book-a', 'original')).toEqual(first)
    expect(readReadingProgress('book-a', 'revision')).toEqual(revision)
    expect(readReadingProgress('book-b', 'original')).toEqual(INITIAL_READING_PROGRESS)
  })
})

describe('PDF page positions', () => {
  const view = { top: 160, left: 480, width: 680, height: 800, scrollWidth: 2720, scrollLeft: 1304, scrollTop: 4000 }
  const page = { top: -375, left: -229, width: 1530, height: 1980 }

  it('retains the content at the centre even before the widest page is known', () => {
    const position = normalizeReadingProgress({ ...pagePosition(view, page), page: 180 })
    const initial = { ...view, scrollWidth: 1590, scrollLeft: 0, scrollTop: 0 }
    const initialPage = { ...page, left: 510, top: 5200 }
    const target = restorePagePosition(initial, initialPage, position)
    expect(target.left).toBeCloseTo(739)
    expect(target.top).toBeCloseTo(5575)
    expect(restorePagePosition(view, page, position)).toEqual({ left: 1304, top: 4000 })
  })

  it('preserves the margin above a short page and still supports old scrollbar-only records', () => {
    const figure = { ...page, height: 330, top: view.top + 72 }
    const position = normalizeReadingProgress(pagePosition(view, figure))
    expect(restorePagePosition(view, figure, position).top).toBe(view.scrollTop)
    expect(restorePagePosition(view, figure, { ...INITIAL_READING_PROGRESS, left: 0.55 }))
      .toEqual({ left: 1122, top: view.scrollTop + 72 - 16 })
    expect(normalizeReadingProgress({ centerX: Infinity, topGap: NaN })).toEqual(INITIAL_READING_PROGRESS)
  })

  it('keeps same-width panning and brings a narrower page back after a foldout', () => {
    const narrow = { ...view, left: 445, width: 360, scrollLeft: 1268 }
    expect(visiblePageLeft(narrow, { ...page, left: -808, width: 1598 })).toBe(1268)
    expect(visiblePageLeft(narrow, { ...page, left: -468, width: 918 })).toBe(355)
    expect(visiblePageLeft(narrow, { ...page, left: -168, width: 318 })).toBe(634)
    expect(visiblePageLeft(view, page)).toBe(1304)
  })

  it('keeps a targeted card or search term at either edge in view after leaving the foldout', () => {
    const narrow = { ...view, left: 445, width: 360, scrollLeft: 1268 }
    const portrait = { ...page, left: -468, width: 918 }
    expect(visiblePageLeft(narrow, portrait, 4)).toBe(355)
    expect(visiblePageLeft(narrow, portrait, 435)).toBe(610)
    expect(visiblePageLeft(narrow, portrait, 906)).toBe(913)
  })
})

describe('PDF canvas memory budget', () => {
  it('caps high-zoom render surfaces without changing the CSS zoom', () => {
    for (const [width, height] of [[600, 800], [3000, 4200], [9000, 12000]] as const) {
      const scale = canvasOutputScale(width, height, 3)
      expect(width * height * scale * scale).toBeLessThanOrEqual(20_000_001)
      expect(Math.max(width, height) * scale).toBeLessThanOrEqual(8192)
      expect(scale).toBeLessThanOrEqual(2)
    }
  })
})
