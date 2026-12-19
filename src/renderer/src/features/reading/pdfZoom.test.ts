import { describe, expect, it } from 'vitest'
import {
  MAX_PDF_SCALE,
  MIN_PDF_SCALE,
  pageZoomAnchor,
  scaleFromCtrlWheel,
  scaleFromStep,
  scaleForPage
} from './pdfZoom'

describe('scaleFromCtrlWheel', () => {
  it('zooms in for an upward Ctrl+wheel gesture and out for a downward gesture', () => {
    expect(scaleFromCtrlWheel(1, -100)).toBe(1.1)
    expect(scaleFromCtrlWheel(1.1, 100)).toBe(1)
  })

  it('keeps repeated wheel zoom within the PDF reader limits', () => {
    expect(scaleFromCtrlWheel(MAX_PDF_SCALE, -100)).toBe(MAX_PDF_SCALE)
    expect(scaleFromCtrlWheel(MIN_PDF_SCALE, 100)).toBe(MIN_PDF_SCALE)
  })

  it('uses the same limits for toolbar and context-menu zoom steps', () => {
    expect(MAX_PDF_SCALE).toBe(5)
    expect(scaleFromStep(MAX_PDF_SCALE, 1)).toBe(MAX_PDF_SCALE)
    expect(scaleFromStep(MIN_PDF_SCALE, -1)).toBe(MIN_PDF_SCALE)
    expect(scaleFromStep(1, 1)).toBe(1.1)
  })

  it('fits a portrait page or wide figure inside the actual padded reading area', () => {
    for (const [viewport, padding, page] of [[360, 30, 612], [360, 30, 1190], [687, 62, 612], [1000, 62, 842]] as const) {
      const scale = scaleForPage({ mode: 'fit', availableWidth: viewport - padding }, page)
      expect(scale * page + padding + 2).toBeLessThanOrEqual(viewport)
      expect((scale + 0.01) * page + padding + 2).toBeGreaterThan(viewport)
    }
    expect(scaleForPage({ mode: 'fit', availableWidth: 938 }, 100)).toBe(MAX_PDF_SCALE)
  })

  it('fits each page of a mixed-size book separately and uses one scale in manual mode', () => {
    const widths = [612, 1065, 612]
    expect(widths.map(width => scaleForPage({ mode: 'fit', availableWidth: 626 }, width)))
      .toEqual([1.01, 0.58, 1.01])
    expect(widths.map(width => scaleForPage({ mode: 'manual', scale: 1.6 }, width)))
      .toEqual([1.6, 1.6, 1.6])
  })

  it('keeps a short landscape page in view when the viewport centre lies on the next page', () => {
    expect(pageZoomAnchor(164, 516, 180, 216)).toBe(288)
    expect(pageZoomAnchor(164, 516, -200, 1200)).toBe(422)
    expect(pageZoomAnchor(164, 516, 240, 410)).toBe(422)
  })
})
