import { describe, expect, it, vi } from 'vitest'
import type { PDFPageProxy, PageViewport } from 'pdfjs-dist'
import { pdfRasterSize, renderPdfCanvas } from './pdfRaster'

describe('PDF raster size', () => {
  it('samples small text twice per axis after rounding to physical pixels', () => {
    for (const density of [1, 1.25, 1.5, 1.75, 2]) {
      for (const zoom of [0.7, 0.84, 1.03]) {
        const width = 528 * zoom
        const height = 754 * zoom
        const raster = pdfRasterSize(width, height, density)
        expect(raster.width).toBe(2 * Math.round(width * density))
        expect(raster.height).toBe(2 * Math.round(height * density))
        expect(raster.cssWidth * density).toBeCloseTo(raster.width / 2)
        expect(raster.cssHeight * density).toBeCloseTo(raster.height / 2)
      }
    }
  })

  it('uses native pixels for large pages, including displays above 200%', () => {
    expect(pdfRasterSize(800, 1000, 2.5)).toEqual({
      width: 2000, height: 2500, cssWidth: 800, cssHeight: 1000
    })
    expect(pdfRasterSize(3000, 4200, 1).width).toBe(3000)
  })

  it('bounds full-page memory without shrinking the displayed page', () => {
    for (const [width, height] of [[3000, 4200], [9000, 12000], [16000, 300], [2, 26000]] as const) {
      const raster = pdfRasterSize(width, height, 3)
      expect(raster.width * raster.height).toBeLessThanOrEqual(20_000_000)
      expect(Math.max(raster.width, raster.height)).toBeLessThanOrEqual(8192)
      expect(Math.min(raster.width, raster.height)).toBeGreaterThanOrEqual(1)
      expect(raster.cssWidth).toBe(width)
      expect(raster.cssHeight).toBe(height)
    }
  })

  it('maps the whole page onto the rounded bitmap while keeping the original text viewport', () => {
    const viewport = { width: 528 * 1.03, height: 754 * 1.03 } as PageViewport
    const render = vi.fn()
    const context = {}
    const getContext = vi.fn(() => context)
    const canvas = { style: {}, getContext } as unknown as HTMLCanvasElement
    renderPdfCanvas({ render } as unknown as PDFPageProxy, viewport, canvas, 1.25)
    expect(getContext).toHaveBeenCalledWith('2d', { alpha: true })
    expect(canvas.width).toBe(1360)
    expect(canvas.height).toBe(1942)
    expect(render).toHaveBeenCalledWith({
      canvas, canvasContext: context, viewport, background: '#ffffff',
      transform: [1360 / viewport.width, 0, 0, 1942 / viewport.height, 0, 0]
    })
  })
})
