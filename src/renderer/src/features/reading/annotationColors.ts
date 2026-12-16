import type { PdfAnnotationKind } from '@shared/types'

export const ANNOTATION_COLORS = ['#e8bd55', '#7fa88b', '#6f9fb4', '#c97d77', '#a45f45', '#8b7eae']
const keys = { highlight: 'inkstone:pdf-highlight-color:v1', underline: 'inkstone:pdf-underline-color:v1' }
const defaults = { highlight: '#e8bd55', underline: '#a45f45' }

export function loadDefaultAnnotationColors(): Record<PdfAnnotationKind, string> {
  return { highlight: loadDefaultAnnotationColor('highlight'), underline: loadDefaultAnnotationColor('underline') }
}

export function loadDefaultAnnotationColor(kind: PdfAnnotationKind): string {
  try {
    const saved = window.localStorage.getItem(keys[kind])?.toLowerCase()
    if (saved && ANNOTATION_COLORS.includes(saved)) return saved
  } catch { /* Local storage can be unavailable. */ }
  return defaults[kind]
}

export function saveDefaultAnnotationColor(kind: PdfAnnotationKind, color: string): void {
  defaults[kind] = color
  try { window.localStorage.setItem(keys[kind], color) } catch { /* Use the session preference. */ }
}
