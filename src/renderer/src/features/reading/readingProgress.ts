import { clampPdfScale } from './pdfZoom'
import { readPreference, writePreference } from '../../lib/preferences'

export interface ReadingProgress {
  page: number
  scale: number
  fitWidth: boolean
  offset: number
  left: number
  // The scrollable width can grow when a later landscape page is loaded.
  // Keep the point on this page as well as the legacy scrollbar fraction.
  centerX?: number
  topGap?: number
}
export const INITIAL_READING_PROGRESS: ReadingProgress = { page: 1, scale: 1, fitWidth: true, offset: 0, left: 0 }
export function normalizeReadingProgress(value: Partial<ReadingProgress>): ReadingProgress {
  const finite = (value: unknown, fallback: number): number => typeof value === 'number' && Number.isFinite(value) ? value : fallback
  const result: ReadingProgress = {
    page: Math.max(1, Math.floor(finite(value.page, 1))),
    scale: clampPdfScale(finite(value.scale, 1)),
    fitWidth: typeof value.fitWidth === 'boolean' ? value.fitWidth : true,
    offset: Math.max(0, Math.min(1, finite(value.offset, 0))),
    left: Math.max(0, Math.min(1, finite(value.left, 0)))
  }
  if (typeof value.centerX === 'number' && Number.isFinite(value.centerX)) {
    result.centerX = Math.max(0, Math.min(1, value.centerX))
  }
  if (typeof value.topGap === 'number' && Number.isFinite(value.topGap)) {
    result.topGap = Math.max(0, Math.min(1, value.topGap))
  }
  return result
}

interface PageRect { top: number; left: number; width: number; height: number }
interface ReaderViewport extends PageRect { scrollLeft: number; scrollTop: number; scrollWidth: number }

export function pagePosition(view: ReaderViewport, page: PageRect): Pick<ReadingProgress, 'offset' | 'left' | 'centerX' | 'topGap'> {
  return {
    offset: Math.max(0, (view.top - page.top) / page.height),
    topGap: Math.max(0, (page.top - view.top) / view.height),
    centerX: (view.left + view.width / 2 - page.left) / page.width,
    left: view.scrollLeft / Math.max(1, view.scrollWidth - view.width)
  }
}

export function restorePagePosition(view: ReaderViewport, page: PageRect, progress: ReadingProgress): { top: number; left: number } {
  const gap = progress.topGap === undefined ? 16 : progress.topGap * view.height
  const offset = progress.offset > 0 ? progress.offset * page.height : -gap
  const left = progress.centerX === undefined
    ? progress.left * Math.max(0, view.scrollWidth - view.width)
    : view.scrollLeft + page.left - view.left + progress.centerX * page.width - view.width / 2
  return { top: Math.max(0, view.scrollTop + page.top - view.top + offset), left }
}

// The scroll area is as wide as the widest sheet. After panning a foldout,
// the next portrait page may be entirely outside the horizontal viewport.
export function visiblePageLeft(view: ReaderViewport, page: PageRect, targetX?: number): number {
  const start = view.scrollLeft + page.left - view.left
  const end = start + page.width - view.width
  if (end <= start) return (start + end) / 2
  if (targetX !== undefined) return Math.max(start, Math.min(end, start + targetX - view.width / 2))
  if (view.scrollLeft < start - 36 || view.scrollLeft > end + 36) return start
  return view.scrollLeft
}

export function readerViewport(element: HTMLElement): ReaderViewport {
  const { top, left } = element.getBoundingClientRect()
  const { clientWidth: width, clientHeight: height, scrollLeft, scrollTop, scrollWidth } = element
  return { top, left, width, height, scrollLeft, scrollTop, scrollWidth }
}

// The original preference has no hash. Keep it for the first file opened after
// upgrading and store subsequent versions separately. A move of the same PDF
// retains the original key.
function progressKey(documentId: string, fileHash?: string | null): string {
  const base = 'inkstone:reading-position:' + documentId
  if (!fileHash) return base
  const original = readPreference<{ fileHash?: string }>(base, {})
  return original.fileHash && original.fileHash !== fileHash ? base + ':' + fileHash : base
}

export function readReadingProgress(documentId: string, fileHash?: string | null): ReadingProgress {
  return normalizeReadingProgress(readPreference(progressKey(documentId, fileHash), INITIAL_READING_PROGRESS))
}
export function saveReadingProgress(documentId: string, progress: ReadingProgress, fileHash?: string | null): void {
  const value = normalizeReadingProgress(progress)
  writePreference(progressKey(documentId, fileHash), fileHash ? { ...value, fileHash } : value)
}
export function canvasOutputScale(width: number, height: number, deviceScale: number): number {
  return Math.min(Math.max(1, deviceScale), 2, Math.sqrt(20_000_000 / Math.max(1, width * height)), 8192 / Math.max(1, width, height))
}
