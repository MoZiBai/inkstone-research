import type { PDFPageProxy, PageViewport, RenderTask } from 'pdfjs-dist'

const MAX_CANVAS_PIXELS = 20_000_000
const MAX_CANVAS_EDGE = 8192
const MAX_SUPERSAMPLED_PIXELS = 8_000_000

// Snap the display size first. An exact 2:1 reduction keeps thin strokes
// consistent even at fractional Windows scaling and non-integer PDF zooms.
export function pdfRasterSize(viewWidth: number, viewHeight: number, deviceScale: number) {
  const pixelsWide = Math.max(1, Math.round(viewWidth * deviceScale))
  const pixelsHigh = Math.max(1, Math.round(viewHeight * deviceScale))
  const area = pixelsWide * pixelsHigh
  const longest = Math.max(pixelsWide, pixelsHigh)
  const canSupersample = area * 4 <= MAX_SUPERSAMPLED_PIXELS && longest * 2 <= MAX_CANVAS_EDGE
  // Large figures already have plenty of samples. Retain native resolution
  // until the full page would exceed the canvas limits.
  const factor = canSupersample ? 2 : Math.min(1, Math.sqrt(MAX_CANVAS_PIXELS / area), MAX_CANVAS_EDGE / longest)
  return {
    width: Math.max(1, Math.floor(pixelsWide * factor)),
    height: Math.max(1, Math.floor(pixelsHigh * factor)),
    cssWidth: pixelsWide / deviceScale,
    cssHeight: pixelsHigh / deviceScale
  }
}

export function renderPdfCanvas(
  page: PDFPageProxy, viewport: PageViewport, canvas: HTMLCanvasElement, deviceScale: number
): RenderTask {
  const size = pdfRasterSize(viewport.width, viewport.height, deviceScale)
  canvas.width = size.width
  canvas.height = size.height
  canvas.style.width = size.cssWidth + 'px'
  canvas.style.height = size.cssHeight + 'px'
  // Opaque canvases can use LCD subpixel text in WebView2. Resampling the
  // coloured edges produces fringes, especially on small CJK glyphs.
  const context = canvas.getContext('2d', { alpha: true })
  if (!context) throw new Error('当前环境无法创建画布。')
  return page.render({
    canvasContext: context,
    canvas,
    viewport,
    background: '#ffffff',
    transform: [size.width / viewport.width, 0, 0, size.height / viewport.height, 0, 0]
  })
}
