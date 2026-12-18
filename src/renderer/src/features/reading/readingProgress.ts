import { clampPdfScale } from './pdfZoom'
import { readPreference, writePreference } from '../../lib/preferences'

export interface ReadingProgress { page: number; scale: number; fitWidth: boolean; offset: number; left: number }
export const INITIAL_READING_PROGRESS: ReadingProgress = { page: 1, scale: 1, fitWidth: true, offset: 0, left: 0 }
export function normalizeReadingProgress(value: Partial<ReadingProgress>): ReadingProgress {
  const finite = (value: unknown, fallback: number): number => typeof value === 'number' && Number.isFinite(value) ? value : fallback
  return {
    page: Math.max(1, Math.floor(finite(value.page, 1))),
    scale: clampPdfScale(finite(value.scale, 1)),
    fitWidth: typeof value.fitWidth === 'boolean' ? value.fitWidth : true,
    offset: Math.max(0, Math.min(1, finite(value.offset, 0))),
    left: Math.max(0, Math.min(1, finite(value.left, 0)))
  }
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
