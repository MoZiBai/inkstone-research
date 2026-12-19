export const MIN_PDF_SCALE = 0.1
export const MAX_PDF_SCALE = 5
export const PDF_SCALE_STEP = 0.1

export type PdfZoom =
  | { mode: 'manual'; scale: number }
  | { mode: 'fit'; availableWidth: number }

export function clampPdfScale(value: number): number {
  return Math.round(Math.max(MIN_PDF_SCALE, Math.min(MAX_PDF_SCALE, value)) * 100) / 100
}

// Round down so the far edge and outline do not create a horizontal scrollbar.
export function scaleForPage(zoom: PdfZoom, pageWidth: number): number {
  if (zoom.mode === 'manual') return zoom.scale
  if (pageWidth <= 0 || zoom.availableWidth <= 0) return 1
  return clampPdfScale(Math.floor((zoom.availableWidth - 2) * 100 / pageWidth) / 100)
}

// A short landscape figure can be fully visible while the viewport centre
// falls on the next page. Keep the current page in place for toolbar zooms.
export function pageZoomAnchor(viewTop: number, viewHeight: number, pageTop: number, pageHeight: number): number {
  const centre = viewTop + viewHeight / 2
  if (centre >= pageTop && centre <= pageTop + pageHeight) return centre
  return pageTop + pageHeight / 2
}

export function scaleFromCtrlWheel(currentScale: number, deltaY: number): number {
  if (deltaY === 0) return clampPdfScale(currentScale)
  const factor = deltaY < 0 ? 1.1 : 1 / 1.1
  return clampPdfScale(currentScale * factor)
}

export function scaleFromStep(currentScale: number, direction: -1 | 1): number {
  return clampPdfScale(currentScale + direction * PDF_SCALE_STEP)
}
