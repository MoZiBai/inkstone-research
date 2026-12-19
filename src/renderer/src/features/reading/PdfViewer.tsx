import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  Highlighter,
  LoaderCircle,
  Maximize2,
  MessageSquareText,
  MousePointer2,
  Search,
  Trash2,
  Underline,
  X,
  ZoomIn,
  ZoomOut
} from 'lucide-react'
import {
  getDocument,
  GlobalWorkerOptions,
  type PDFDocumentLoadingTask,
  type PDFDocumentProxy,
  type PDFPageProxy,
  type RenderTask
} from 'pdfjs-dist'
import { TextLayerBuilder } from 'pdfjs-dist/web/pdf_viewer.mjs'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type {
  DocumentSummary,
  PdfAnnotation,
  PdfAnnotationKind,
  PdfLocator,
  ProjectCardView
} from '@shared/types'
import { api } from '../../lib/api'
import { ANNOTATION_COLORS, loadDefaultAnnotationColors, saveDefaultAnnotationColor } from './annotationColors'
import {
  pagePosition, readerViewport, readReadingProgress, restorePagePosition, saveReadingProgress,
  visiblePageLeft
} from './readingProgress'
import { ContextMenu } from '../../components/ContextMenu'
import type { Notify } from '../../types'
import {
  contextFromRange,
  locatorFromRange,
  parsePdfLocator,
  pdfLocatorContainsPoint,
  type PdfSelection
} from './pdfLocator'
import { MAX_PDF_SCALE, MIN_PDF_SCALE, pageZoomAnchor, scaleForPage, scaleFromCtrlWheel, scaleFromStep, type PdfZoom } from './pdfZoom'
import { findPdfTextMatches, nextPdfSearchIndex, type PdfTextSearchMatch } from './pdfSearch'
import { PdfSearchOverlay } from './PdfSearchOverlay'
import { PdfPageStack } from './PdfPageStack'
import { renderPdfCanvas } from './pdfRaster'

GlobalWorkerOptions.workerSrc = workerUrl

const EMPTY_PDF_ANNOTATIONS: PdfAnnotation[] = []
const EMPTY_PDF_SEARCH_MATCHES: PdfTextSearchMatch[] = []
const ZOOM_REDRAW_DELAY_MS = 80

// Moving a window between displays can change the device scale without
// changing the PDF zoom or firing a resize on the reading pane.
function useDeviceScale(): number {
  const [density, setDensity] = useState(() => window.devicePixelRatio || 1)
  useEffect(() => {
    const resolution = window.matchMedia(`(resolution: ${density}dppx)`)
    const update = (): void => setDensity(window.devicePixelRatio || 1)
    resolution.addEventListener('change', update)
    window.addEventListener('resize', update)
    window.addEventListener('focus', update)
    update()
    return () => {
      resolution.removeEventListener('change', update)
      window.removeEventListener('resize', update)
      window.removeEventListener('focus', update)
    }
  }, [density])
  return density
}

interface PdfViewerProps {
  isActive: boolean
  document: DocumentSummary
  annotations: PdfAnnotation[]
  cards: ProjectCardView[]
  focusToken: number
  focusPage: number | null
  focusLocator: PdfLocator | null
  onCreateCard: (selection: PdfSelection) => void
  onCreateAnnotation: (selection: PdfSelection, kind: PdfAnnotationKind, color: string) => void
  onCreateReadingNote: (selection: PdfSelection, kind: 'insight' | 'critique') => void
  onRequestDeleteAnnotation: (annotation: PdfAnnotation) => void
  onRequestEditAnnotation: (annotation: PdfAnnotation) => void
  onUpdateAnnotation: (annotation: PdfAnnotation, color: string, comment: string) => Promise<boolean>
  onCurrentPageChange: (pageNumber: number) => void
  onFocusHandled: () => void
  onNotify: Notify
}

interface PageInfo {
  pageNumber: number
  width: number
  height: number
}

interface ToolbarPosition {
  left: number
  top: number
}

interface AnnotationMenuState extends ToolbarPosition {
  pageNumber: number
  annotations: PdfAnnotation[]
}

interface SelectionColorPickerState extends ToolbarPosition {
  kind: PdfAnnotationKind
}

export function PdfViewer({
  isActive,
  document,
  annotations,
  cards,
  focusToken,
  focusPage,
  focusLocator,
  onCreateCard,
  onCreateAnnotation,
  onCreateReadingNote,
  onRequestDeleteAnnotation,
  onRequestEditAnnotation,
  onUpdateAnnotation,
  onCurrentPageChange,
  onFocusHandled,
  onNotify
}: PdfViewerProps): React.JSX.Element {
  const deviceScale = useDeviceScale()
  const [resume] = useState(() => readReadingProgress(document.id, document.fileHash))
  const latestProgressRef = useRef(resume)
  const [positionRestored, setPositionRestored] = useState(false)
  const currentPageRef = useRef(resume.page)
  const stageRef = useRef<HTMLDivElement>(null)
  const pageRefs = useRef(new Map<number, HTMLDivElement>())
  const pageRefCallbacks = useRef(
    new Map<number, (element: HTMLDivElement | null) => void>()
  )
  const [zoom, setZoom] = useState<PdfZoom>(() => resume.fitWidth
    ? { mode: 'fit', availableWidth: 0 }
    : { mode: 'manual', scale: resume.scale })
  const zoomRef = useRef(zoom)
  const zoomAnchor = useRef<{ page: number; x: number; y: number; left: number; top: number } | null>(null)
  const searchJump = useRef<PdfTextSearchMatch | null>(null)
  const navigation = useRef(0)
  const [searchStep, setSearchStep] = useState(0)
  const [pageDraft, setPageDraft] = useState<string | null>(null)
  const focusHandledRef = useRef(0)
  const searchInputRef = useRef<HTMLInputElement>(null)
  const searchGenerationRef = useRef(0)
  const pageTextCacheRef = useRef(new Map<number, string>())
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null)
  const [textLanguage, setTextLanguage] = useState('und')
  const [pages, setPages] = useState<PageInfo[]>([])
  const widestPage = useMemo(() => pages.reduce((width, page) => Math.max(width, page.width), 0), [pages])
  const [numPages, setNumPages] = useState(0)
  const [currentPage, setCurrentPage] = useState(resume.page)
  const scale = scaleForPage(zoom, pages[currentPage - 1]?.width ?? 0)
  const [visiblePages, setVisiblePages] = useState<Set<number>>(() => new Set([resume.page]))
  const [loadState, setLoadState] = useState<'loading' | 'ready' | 'error'>('loading')
  const [loadError, setLoadError] = useState('')
  const [selection, setSelection] = useState<PdfSelection | null>(null)
  const selectionToolbarRef = useRef<HTMLDivElement>(null)
  const [annotationMenu, setAnnotationMenu] = useState<AnnotationMenuState | null>(null)
  const [searchOpen, setSearchOpen] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  const [searchMatches, setSearchMatches] = useState<PdfTextSearchMatch[]>([])
  const [activeSearchIndex, setActiveSearchIndex] = useState(-1)
  const [searchState, setSearchState] = useState<'idle' | 'searching' | 'ready' | 'error'>('idle')
  const [viewerContextMenu, setViewerContextMenu] = useState<{ x: number; y: number } | null>(null)
  const [annotationColors, setAnnotationColors] = useState<Record<PdfAnnotationKind, string>>(
    loadDefaultAnnotationColors
  )
  const [selectionColorPicker, setSelectionColorPicker] = useState<SelectionColorPickerState | null>(null)

  const clearSelection = useCallback((): void => {
    setSelection(null)
    setAnnotationMenu(null)
    setSelectionColorPicker(null)
    window.getSelection()?.removeAllRanges()
  }, [])

  const closeSearch = useCallback((): void => {
    searchJump.current = null
    searchGenerationRef.current += 1
    setSearchOpen(false)
    setSearchQuery('')
    setSearchMatches([])
    setActiveSearchIndex(-1)
    setSearchState('idle')
  }, [])

  useEffect(() => {
    const handleFindShortcut = (event: KeyboardEvent): void => {
      if (!isActive || window.document.querySelector('[aria-modal="true"]') || !(event.ctrlKey || event.metaKey) || event.key.toLocaleLowerCase() !== 'f') return
      const target = event.target instanceof Element ? event.target : null
      if (target?.closest('input, textarea, [contenteditable="true"]') && !stageRef.current?.parentElement?.contains(target)) return
      event.preventDefault()
      setSearchOpen(true)
      window.setTimeout(() => searchInputRef.current?.focus(), 0)
    }
    window.addEventListener('keydown', handleFindShortcut)
    return () => window.removeEventListener('keydown', handleFindShortcut)
  }, [isActive])

  useLayoutEffect(() => {
    const toolbar = selectionToolbarRef.current
    const rect = selection?.clientRect
    if (!toolbar || !rect) return
    const { width, height } = toolbar.getBoundingClientRect()
    const left = rect.left + (rect.width - width) / 2
    const above = rect.top - height - 9
    const top = above >= 12 ? above : rect.bottom + 9
    toolbar.style.left = Math.max(12, Math.min(left, window.innerWidth - width - 12)) + 'px'
    toolbar.style.top = Math.max(12, Math.min(top, window.innerHeight - height - 12)) + 'px'
  }, [selection])

  useEffect(() => {
    if (!selection && !annotationMenu) return
    if (!isActive) {
      setSelection(null)
      setAnnotationMenu(null)
      setSelectionColorPicker(null)
      return
    }
    const dismissOnOutsidePointerDown = (event: PointerEvent): void => {
      const target = event.target instanceof Element ? event.target : null
      if (target?.closest('.pdf-selection-toolbar, .selection-annotation-colors, .pdf-annotation-menu')) return
      clearSelection()
    }
    const onEscape = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing ||
        window.document.querySelector('[aria-modal="true"]')) return
      event.preventDefault()
      if (selectionColorPicker) setSelectionColorPicker(null)
      else clearSelection()
    }
    window.addEventListener('pointerdown', dismissOnOutsidePointerDown, true)
    window.addEventListener('keydown', onEscape)
    window.addEventListener('resize', clearSelection)
    return () => {
      window.removeEventListener('pointerdown', dismissOnOutsidePointerDown, true)
      window.removeEventListener('keydown', onEscape)
      window.removeEventListener('resize', clearSelection)
    }
  }, [annotationMenu, clearSelection, isActive, selection, selectionColorPicker])

  useEffect(() => {
    let cancelled = false
    let loadingTask: PDFDocumentLoadingTask | null = null
    let loadedPdf: PDFDocumentProxy | null = null
    focusHandledRef.current = 0
    setPdf(null)
    setTextLanguage('und')
    setPages([])
    pageRefs.current.clear()
    setNumPages(0)
    setCurrentPage(resume.page)
    setSelection(null)
    setAnnotationMenu(null)
    setSelectionColorPicker(null)
    setLoadState('loading')
    setLoadError('')
    pageTextCacheRef.current.clear()
    searchGenerationRef.current += 1
    setSearchQuery('')
    setSearchMatches([])
    setActiveSearchIndex(-1)
    setSearchState('idle')

    const load = async (): Promise<void> => {
      try {
        const buffer = await api.readPdf(document.id)
        if (cancelled) return
        const data = new Uint8Array(buffer)
        loadingTask = getDocument({ data })
        loadedPdf = await loadingTask.promise
        if (cancelled) {
          await loadedPdf.cleanup()
          return
        }
        setPdf(loadedPdf)
        setNumPages(loadedPdf.numPages)
        // PDF.js measures generic fonts using the catalog language (or the
        // browser default). Inheriting zh-CN from the app can stretch a line
        // past the edge of the page, especially in untagged Latin PDFs.
        void loadedPdf.getMetadata().then(({ info }) => {
          const language = (info as { Language?: unknown }).Language
          if (!cancelled && typeof language === 'string' && language.trim()) {
            setTextLanguage(language.trim())
          }
        }).catch(() => { /* Missing metadata must not block the reader. */ })

        // Only the cover and the reader's saved page are needed to resume.
        // Refine the other page sizes in batches while the user reads.
        const pageDocument = loadedPdf
        const startPage = Math.min(resume.page, pageDocument.numPages)
        const [firstPage, resumedPage] = await Promise.all([
          pageDocument.getPage(1),
          startPage > 1 ? pageDocument.getPage(startPage).catch(() => null) : null
        ])
        if (cancelled) return
        const firstViewport = firstPage.getViewport({ scale: 1 })
        const estimatedSize = {
          width: firstViewport.width,
          height: firstViewport.height
        }
        firstPage.cleanup()
        const initialPages = Array.from({ length: pageDocument.numPages }, (_, index) => ({
          pageNumber: index + 1,
          ...estimatedSize
        }))
        if (resumedPage) {
          const { width, height } = resumedPage.getViewport({ scale: 1 })
          initialPages[startPage - 1] = { pageNumber: startPage, width, height }
          resumedPage.cleanup()
        }
        setPages(initialPages)
        setVisiblePages(new Set([startPage]))
        setLoadState('ready')

        const batchSize = 4
        let pending = new Map<number, PageInfo>()
        let lastUpdate = performance.now()
        for (let start = 2; start <= pageDocument.numPages; start += batchSize) {
          if (cancelled) return
          const pageNumbers = Array.from(
            { length: Math.min(batchSize, pageDocument.numPages - start + 1) },
            (_, index) => start + index
          ).filter((pageNumber) => !resumedPage || pageNumber !== startPage)
          const batch = await Promise.all(
            pageNumbers.map(async (pageNumber): Promise<PageInfo | null> => {
              let page: PDFPageProxy | null = null
              try {
                page = await pageDocument.getPage(pageNumber)
                const viewport = page.getViewport({ scale: 1 })
                return {
                  pageNumber,
                  width: viewport.width,
                  height: viewport.height
                }
              } catch {
                // Keep the estimated page size if one page has a recoverable
                // metadata error; the page renderer will report a more useful
                // error if the user scrolls to it.
                return null
              } finally {
                page?.cleanup()
              }
            })
          )
          if (cancelled) return
          for (const page of batch) {
            if (page && (page.width !== estimatedSize.width || page.height !== estimatedSize.height)) {
              pending.set(page.pageNumber, page)
            }
          }
          if (pending.size && (performance.now() - lastUpdate >= 80 || start + batchSize > pageDocument.numPages)) {
            const refined = pending
            pending = new Map()
            lastUpdate = performance.now()
            setPages((current) => current.map((page) => refined.get(page.pageNumber) ?? page))
          }
          // Yield between batches so scrolling and selection remain responsive.
          await new Promise<void>((resolve) => window.setTimeout(resolve, 0))
        }
      } catch (error) {
        if (cancelled) return
        setLoadState('error')
        setLoadError(normalizePdfError(error))
      }
    }

    void load()
    return () => {
      cancelled = true
      if (loadingTask) void loadingTask.destroy()
      if (loadedPdf) void loadedPdf.cleanup()
    }
  }, [document.id, resume])

  useEffect(() => {
    if (!searchOpen || !pdf) return undefined
    const request = navigation.current
    searchJump.current = null
    const query = searchQuery.trim()
    const generation = searchGenerationRef.current + 1
    searchGenerationRef.current = generation
    setSearchMatches([])
    setActiveSearchIndex(-1)
    setSearchState(query ? 'searching' : 'idle')
    if (!query) return

    const timeout = window.setTimeout(() => {
      const search = async (): Promise<void> => {
        const matches: PdfTextSearchMatch[] = []
        try {
          for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
            if (searchGenerationRef.current !== generation) return
            let pageText = pageTextCacheRef.current.get(pageNumber)
            if (pageText === undefined) {
              const page = await pdf.getPage(pageNumber)
              try {
                // TextLayerBuilder also disables normalization. Keep both offsets identical.
                const content = await page.getTextContent({ disableNormalization: true })
                if (searchGenerationRef.current !== generation) return
                pageText = content.items
                  .map((item) => ('str' in item ? item.str : ''))
                  .join('')
                pageTextCacheRef.current.set(pageNumber, pageText)
              } finally {
                page.cleanup()
              }
            }
            matches.push(...findPdfTextMatches(
              pageText,
              query,
              pageNumber,
              matches.length,
              20_000 - matches.length
            ))
            if (matches.length >= 20_000) break
            if (pageNumber % 8 === 0) {
              await new Promise<void>((resolve) => window.setTimeout(resolve, 0))
            }
          }
          if (searchGenerationRef.current !== generation) return
          if (request === navigation.current && matches[0]) {
            searchJump.current = matches[0]
            setSearchStep(step => step + 1)
          }
          setSearchMatches(matches)
          setActiveSearchIndex(matches.length > 0 ? 0 : -1)
          setSearchState('ready')
        } catch {
          if (searchGenerationRef.current !== generation) return
          setSearchMatches([])
          setActiveSearchIndex(-1)
          setSearchState('error')
        }
      }
      void search()
    }, 180)

    return () => { window.clearTimeout(timeout); searchGenerationRef.current += 1 }
  }, [pdf, searchOpen, searchQuery])

  const cancelSearchJump = useCallback(() => {
    navigation.current += 1
    searchJump.current = null
  }, [])
  useLayoutEffect(() => {
    if (!isActive || focusToken) cancelSearchJump()
  }, [isActive, focusToken, cancelSearchJump])

  useLayoutEffect(() => {
    currentPageRef.current = currentPage
    if (!isActive || !positionRestored) return
    const root = stageRef.current
    const element = pageRefs.current.get(currentPage)
    if (root?.clientWidth && element && root.scrollWidth > root.clientWidth) {
      const left = visiblePageLeft(readerViewport(root), element.getBoundingClientRect())
      if (Math.abs(left - root.scrollLeft) >= 0.5) root.scrollLeft = left
    }
    onCurrentPageChange(currentPage)
  }, [currentPage, isActive, onCurrentPageChange, positionRestored])

  useLayoutEffect(() => {
    if (!isActive || loadState !== 'ready' || pages.length === 0 || positionRestored) return
    if (zoom.mode === 'fit' && !zoom.availableWidth) return
    const root = stageRef.current
    if (!root || root.clientWidth === 0) return
    const page = Math.min(resume.page, pages.length)
    const element = pageRefs.current.get(page)
    if (!element) return
    const target = restorePagePosition(readerViewport(root), element.getBoundingClientRect(), resume)
    root.scrollTo({ ...target, behavior: 'instant' })
    currentPageRef.current = page
    setCurrentPage(page)
    setPositionRestored(true)
  }, [isActive, loadState, pages.length, positionRestored, resume, zoom])

  useEffect(() => {
    if (!isActive || !positionRestored) return
    const root = stageRef.current
    if (!root) return
    const capture = (): void => {
      const page = currentPageRef.current
      const element = pageRefs.current.get(page)
      const rect = element?.getBoundingClientRect()
      const view = readerViewport(root)
      // Hidden views have zero-sized bounds. Keep the last visible position.
      if (!rect?.height || !rect.width || !view.width || !view.height) return
      if (rect.bottom <= view.top || rect.top >= view.top + view.height) return
      latestProgressRef.current = {
        page, scale: Number(element?.dataset.scale), fitWidth: zoomRef.current.mode === 'fit',
        ...pagePosition(view, rect)
      }
    }
    const save = (): void => saveReadingProgress(document.id, latestProgressRef.current, document.fileHash)
    let timer: number | undefined
    const flush = (): void => { window.clearTimeout(timer); capture(); save() }
    const onScroll = (): void => { capture(); window.clearTimeout(timer); timer = window.setTimeout(flush, 150) }
    root.addEventListener('scroll', onScroll, { passive: true })
    window.addEventListener('pagehide', flush)
    flush()
    return () => {
      flush()
      root.removeEventListener('scroll', onScroll)
      window.removeEventListener('pagehide', flush)
    }
  }, [document.id, document.fileHash, isActive, positionRestored, zoom])


  useEffect(() => {
    const root = stageRef.current
    if (!isActive || !root || pages.length === 0 || !positionRestored) return

    const renderObserver = new IntersectionObserver(
      (entries) => {
        setVisiblePages((current) => {
          const next = new Set(current)
          for (const entry of entries) {
            const pageNumber = Number((entry.target as HTMLElement).dataset.pageNumber)
            if (!Number.isInteger(pageNumber)) continue
            if (entry.isIntersecting) next.add(pageNumber)
            else next.delete(pageNumber)
          }
          return next
        })
      },
      { root, rootMargin: '900px 0px' }
    )

    const actualVisibility = new Map<number, number>()
    const horizontalMargin = Math.ceil(widestPage * scaleForPage(zoom, widestPage))
    const pageObserver = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const pageNumber = Number((entry.target as HTMLElement).dataset.pageNumber)
          if (!Number.isInteger(pageNumber)) continue
          // Horizontal panning of a wide figure must not switch to a narrower page.
          if (entry.isIntersecting && entry.boundingClientRect.height > 0) {
            actualVisibility.set(pageNumber, entry.intersectionRect.height / entry.boundingClientRect.height)
          } else actualVisibility.delete(pageNumber)
        }
        setCurrentPage((current) => {
          let next = current
          let bestRatio = actualVisibility.get(current) ?? -1
          for (const [pageNumber, ratio] of actualVisibility) {
            if (ratio > bestRatio + 0.001) {
              next = pageNumber
              bestRatio = ratio
            }
          }
          return next
        })
      },
      // Track vertical visibility even when panning a much wider neighbouring
      // page. The rendering observer above still paints only nearby pages.
      { root, rootMargin: `0px ${horizontalMargin}px`, threshold: [0, 0.1, 0.25, 0.5, 0.75, 0.9, 1] }
    )

    for (const element of pageRefs.current.values()) {
      renderObserver.observe(element)
      pageObserver.observe(element)
    }
    return () => {
      renderObserver.disconnect()
      pageObserver.disconnect()
    }
  }, [document.id, isActive, pages.length, positionRestored, widestPage, zoom])

  const changeZoom = useCallback((next: PdfZoom, pointer?: WheelEvent): void => {
    const root = stageRef.current
    const previous = zoomRef.current
    if (!root?.clientWidth) return
    if (next.mode === 'manual' && previous.mode === 'manual' && next.scale === previous.scale) return
    if (next.mode === 'fit' && previous.mode === 'fit' && next.availableWidth === previous.availableWidth) return
    zoomRef.current = next
    setZoom(next)
    if (!positionRestored) return
    cancelSearchJump()
    clearSelection()
    const bounds = root.getBoundingClientRect()
    const hit = pointer && root.ownerDocument.elementFromPoint(pointer.clientX, pointer.clientY)?.closest<HTMLElement>('[data-page-number]')
    const element = hit && root.contains(hit) ? hit : pageRefs.current.get(currentPageRef.current)
    const rect = element?.getBoundingClientRect()
    if (element && rect?.height && rect.width) {
      const x = pointer?.clientX ?? bounds.left + root.clientWidth / 2
      const y = pointer?.clientY ?? pageZoomAnchor(bounds.top, root.clientHeight, rect.top, rect.height)
      zoomAnchor.current = { page: Number(element.dataset.pageNumber),
        x: (x - rect.left) / rect.width, y: (y - rect.top) / rect.height,
        left: x - bounds.left, top: y - bounds.top }
    }
  }, [cancelSearchJump, clearSelection, positionRestored])

  const stepZoom = (direction: -1 | 1): void => {
    changeZoom({ mode: 'manual', scale: scaleFromStep(scale, direction) })
  }

  // Apply the new page geometry before paint, even for consecutive wheel events.
  useLayoutEffect(() => {
    const root = stageRef.current
    const anchor = zoomAnchor.current
    zoomAnchor.current = null
    if (!root || !anchor || !isActive) return
    const page = pageRefs.current.get(anchor.page)?.getBoundingClientRect()
    if (!page?.height) return
    const bounds = root.getBoundingClientRect()
    root.scrollTo({
      top: root.scrollTop + page.top - bounds.top + anchor.y * page.height - anchor.top,
      left: root.scrollLeft + page.left - bounds.left + anchor.x * page.width - anchor.left,
      behavior: 'instant'
    })
  }, [zoom, isActive])

  useEffect(() => {
    const root = stageRef.current
    if (!root || !isActive || loadState !== 'ready') return
    const handleWheel = (event: WheelEvent): void => {
      if (!event.ctrlKey) return
      event.preventDefault()
      const previous = zoomRef.current
      const hovered = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-scale]') : null
      const from = previous.mode === 'manual' ? previous.scale : Number(hovered?.dataset.scale) || scale
      changeZoom({ mode: 'manual', scale: scaleFromCtrlWheel(from, event.deltaY) }, event)
    }
    root.addEventListener('wheel', handleWheel, { passive: false })
    return () => root.removeEventListener('wheel', handleWheel)
  }, [changeZoom, isActive, loadState, scale])

  const fitToWidth = useCallback((): void => {
    const root = stageRef.current
    if (!root?.clientWidth) return
    const horizontalPadding = (element: Element): number => {
      const style = window.getComputedStyle(element)
      return parseFloat(style.paddingLeft) + parseFloat(style.paddingRight)
    }
    const padding = horizontalPadding(root) + (root.firstElementChild ? horizontalPadding(root.firstElementChild) : 0)
    changeZoom({ mode: 'fit', availableWidth: root.clientWidth - padding })
  }, [changeZoom])

  useLayoutEffect(() => {
    if (!isActive || pages.length === 0) return
    const root = stageRef.current
    if (!root) return
    const fit = (): void => {
      if (root.clientWidth > 0 && zoomRef.current.mode === 'fit') fitToWidth()
    }
    fit()
    let resizeTimeout: number | null = null
    const observer = new ResizeObserver(() => {
      if (resizeTimeout !== null) window.clearTimeout(resizeTimeout)
      resizeTimeout = window.setTimeout(fit, 180)
    })
    observer.observe(root)
    return () => {
      observer.disconnect()
      if (resizeTimeout !== null) window.clearTimeout(resizeTimeout)
    }
  }, [fitToWidth, isActive, pages.length])

  const scrollToPage = useCallback((pageNumber: number, locator?: PdfLocator | null): void => {
    const root = stageRef.current
    const pageElement = pageRefs.current.get(pageNumber)
    if (!root || !pageElement) return
    cancelSearchJump()
    setCurrentPage(pageNumber)
    currentPageRef.current = pageNumber
    const view = readerViewport(root)
    const pageRect = pageElement.getBoundingClientRect()
    const target = locator?.rects[0]
    const top = view.scrollTop + pageRect.top - view.top + (target?.y ?? 0) * pageRect.height - 72
    const targetX = target ? (target.x + target.width / 2) * pageRect.width : undefined
    const left = visiblePageLeft(view, pageRect, targetX)
    root.scrollTo({ top: Math.max(0, top), left, behavior: 'instant' })
  }, [cancelSearchJump])

  const activeSearchMatch = activeSearchIndex >= 0 ? searchMatches[activeSearchIndex] ?? null : null

  const finishSearchJump = useCallback((matchId: string, result: HTMLElement): void => {
    const pending = searchJump.current
    const root = stageRef.current
    if (!root || !pending || pending.id !== matchId || !root.clientWidth || !result.isConnected) return
    const page = pageRefs.current.get(pending.pageNumber)?.getBoundingClientRect()
    if (!page?.width) return
    const view = readerViewport(root)
    const rect = result.getBoundingClientRect()
    searchJump.current = null
    currentPageRef.current = pending.pageNumber
    setCurrentPage(pending.pageNumber)
    root.scrollTo({
      top: view.scrollTop + rect.top - view.top - Math.min(view.height / 3, 120),
      left: visiblePageLeft(view, page, rect.left - page.left + Math.min(rect.width, view.width - 24) / 2),
      behavior: 'instant'
    })
  }, [])

  useLayoutEffect(() => {
    if (!isActive || !positionRestored || !activeSearchMatch || searchJump.current !== activeSearchMatch) return
    const page = pageRefs.current.get(activeSearchMatch.pageNumber)
    const root = stageRef.current
    if (!page || !root) return
    const match = page.querySelector<HTMLElement>('.pdf-search-match.current')
    if (match?.dataset.matchId === activeSearchMatch.id) {
      finishSearchJump(activeSearchMatch.id, match)
      return
    }
    if (!page.querySelector('.textLayer')) {
      const view = readerViewport(root)
      const rect = page.getBoundingClientRect()
      root.scrollTo({ top: view.scrollTop + rect.top - view.top - 18, left: visiblePageLeft(view, rect), behavior: 'instant' })
    }
    setVisiblePages((current) => {
      if (current.has(activeSearchMatch.pageNumber)) return current
      const next = new Set(current)
      next.add(activeSearchMatch.pageNumber)
      return next
    })
  }, [activeSearchMatch, isActive, positionRestored, finishSearchJump, searchStep])

  const moveSearchResult = (direction: -1 | 1): void => {
    if (searchMatches.length === 0) return
    const index = nextPdfSearchIndex(activeSearchIndex, searchMatches.length, direction)
    searchJump.current = searchMatches[index] ?? null
    setActiveSearchIndex(index)
    setSearchStep(step => step + 1)
  }

  useEffect(() => {
    if (!isActive || !positionRestored || !focusToken || focusToken === focusHandledRef.current || pages.length === 0) return
    const timeout = window.setTimeout(() => {
      if (focusPage && focusPage >= 1 && focusPage <= pages.length) scrollToPage(focusPage, focusLocator)
      else if (focusPage) onNotify('原记录的页码超出当前 PDF 范围，请核对重新链接的文件。', 'warning')
      focusHandledRef.current = focusToken
      onFocusHandled()
    }, 80)
    return () => window.clearTimeout(timeout)
  }, [isActive, positionRestored, focusLocator, focusPage, focusToken, pages.length, scrollToPage, onFocusHandled, onNotify])

  const handleSelection = useCallback(
    (pageNumber: number, pageElement: HTMLDivElement): void => {
      window.requestAnimationFrame(() => {
        const browserSelection = window.getSelection()
        if (!browserSelection || browserSelection.rangeCount === 0 || browserSelection.isCollapsed) {
          return
        }
        const range = browserSelection.getRangeAt(0)
        const selectedText = browserSelection.toString()
        if (!selectedText.trim()) return

        const textLayers = stageRef.current?.querySelectorAll<HTMLElement>('.pdf-text-layer-host')
        if (!textLayers) return
        const rangeRects = selectionClientRects(range, textLayers)
        if (rangeRects.length === 0) {
          onNotify('没有取得有效的文字范围，请重新选择文字。')
          return
        }
        const touchedPages = Array.from(textLayers).filter((candidate) => {
          const candidateRect = candidate.getBoundingClientRect()
          return rangeRects.some((rect) => rectanglesOverlap(rect, candidateRect))
        })
        if (touchedPages.length > 1) {
          onNotify('暂只支持在同一页内创建摘录或批注，请分开选择。')
          clearSelection()
          return
        }
        const locator = locatorFromRange(range, pageElement, pageNumber, rangeRects)
        if (!locator) {
          onNotify('没有取得有效的文字位置，请重新选择文字。')
          return
        }
        const textLayer = pageElement.querySelector<HTMLElement>('.textLayer')
        const context = contextFromRange(textLayer, range)
        const clientRect = unionRects(rangeRects)
        setSelection({
          pageNumber,
          text: selectedText,
          locator,
          contextBefore: context.before,
          contextAfter: context.after,
          clientRect
        })
        setAnnotationMenu(null)
      })
    },
    [clearSelection, onNotify]
  )

  const openAnnotationMenu = useCallback(
    (
      pageNumber: number,
      matchedAnnotations: PdfAnnotation[],
      clientX: number,
      clientY: number
    ): void => {
      clearSelection()
      const menuWidth = Math.min(310, Math.max(0, window.innerWidth - 24))
      const menuHeight = Math.min(274, 46 + matchedAnnotations.length * 54)
      const left = Math.min(
        window.innerWidth - menuWidth - 12,
        Math.max(12, clientX - menuWidth / 2)
      )
      const preferredTop = clientY > window.innerHeight * 0.65
        ? clientY - menuHeight - 12
        : clientY + 12
      const top = Math.max(12, Math.min(window.innerHeight - menuHeight - 12, preferredTop))
      setAnnotationMenu({ pageNumber, annotations: matchedAnnotations, left, top })
    },
    [clearSelection]
  )

  const createCard = (): void => {
    if (!selection) return
    onCreateCard(selection)
    clearSelection()
  }

  const createAnnotation = (kind: PdfAnnotationKind, color = annotationColors[kind]): void => {
    if (!selection) return
    onCreateAnnotation(selection, kind, color)
    clearSelection()
  }

  const chooseAnnotationColor = (kind: PdfAnnotationKind, color: string): void => {
    setAnnotationColors((current) => ({ ...current, [kind]: color }))
    saveDefaultAnnotationColor(kind, color)
    createAnnotation(kind, color)
  }

  const toggleSelectionColorPicker = (
    event: React.MouseEvent<HTMLButtonElement>,
    kind: PdfAnnotationKind
  ): void => {
    const rect = event.currentTarget.getBoundingClientRect()
    const menuWidth = 166
    const menuHeight = 38
    const preferredTop = rect.bottom + 7
    setSelectionColorPicker((current) => current?.kind === kind
      ? null
      : {
          kind,
          left: Math.min(
            window.innerWidth - menuWidth - 12,
            Math.max(12, rect.left + rect.width / 2 - menuWidth / 2)
          ),
          top: preferredTop + menuHeight <= window.innerHeight - 12
            ? preferredTop
            : Math.max(12, rect.top - menuHeight - 7)
        })
  }

  const createReadingNote = (kind: 'insight' | 'critique'): void => {
    if (!selection) return
    onCreateReadingNote(selection, kind)
    clearSelection()
  }

  const pageAnnotations = useMemo(() => {
    const byPage = new Map<number, PdfAnnotation[]>()
    for (const annotation of annotations) {
      const current = byPage.get(annotation.pageNumber) ?? []
      current.push(annotation)
      byPage.set(annotation.pageNumber, current)
    }
    return byPage
  }, [annotations])

  const pageSearchMatches = useMemo(() => {
    const byPage = new Map<number, PdfTextSearchMatch[]>()
    for (const match of searchMatches) {
      const current = byPage.get(match.pageNumber) ?? []
      current.push(match)
      byPage.set(match.pageNumber, current)
    }
    return byPage
  }, [searchMatches])

  const cardsByPage = useMemo(() => {
    const byPage = new Map<number, number>()
    for (const card of cards) {
      if (card.pdfPage === null) continue
      byPage.set(card.pdfPage, (byPage.get(card.pdfPage) ?? 0) + 1)
    }
    return byPage
  }, [cards])

  const pageRefFor = useCallback((pageNumber: number) => {
    const existing = pageRefCallbacks.current.get(pageNumber)
    if (existing) return existing
    const callback = (element: HTMLDivElement | null): void => {
      if (element) pageRefs.current.set(pageNumber, element)
      else pageRefs.current.delete(pageNumber)
    }
    pageRefCallbacks.current.set(pageNumber, callback)
    return callback
  }, [])

  if (loadState === 'loading') {
    return (
      <div className="pdf-viewer-state">
        <LoaderCircle className="spin" size={24} />
        <strong>正在打开 PDF</strong>
        <span>只在需要时渲染页面，文字层随后加载。</span>
      </div>
    )
  }

  if (loadState === 'error') {
    return (
      <div className="pdf-viewer-state error">
        <AlertTriangle size={24} />
        <strong>PDF 无法打开</strong>
        <span>{loadError || '文件可能已损坏，或暂不支持该加密方式。'}</span>
      </div>
    )
  }

  if (!pdf || pages.length === 0) {
    return (
      <div className="pdf-viewer-state">
        <LoaderCircle className="spin" size={24} />
        <strong>正在准备页面</strong>
      </div>
    )
  }

  return (
    <div
      className="pdf-viewer"
      onContextMenu={(event) => {
        event.preventDefault()
        event.stopPropagation()
        setViewerContextMenu({ x: event.clientX, y: event.clientY })
      }}
    >
      <div className="pdf-toolbar" role="toolbar" aria-label="PDF 阅读工具">
        <div className="pdf-toolbar-group">
          <button
            className="pdf-tool-button"
            type="button"
            onClick={() => scrollToPage(Math.max(1, currentPage - 1))}
            disabled={currentPage <= 1}
            aria-label="上一页"
            title="上一页"
          >
            <ChevronLeft size={16} />
          </button>
          <label className="pdf-page-input">
            <span className="sr-only">当前页</span>
            <input
              type="number"
              min={1}
              max={numPages}
              value={pageDraft ?? currentPage}
              onChange={(event) => setPageDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') event.currentTarget.blur()
                if (event.key === 'Escape') setPageDraft(null)
              }}
              onBlur={() => {
                const next = Number(pageDraft)
                if (pageDraft && Number.isInteger(next)) scrollToPage(Math.min(numPages, Math.max(1, next)))
                setPageDraft(null)
              }}
            />
            <span>/ {numPages}</span>
          </label>
          <button
            className="pdf-tool-button"
            type="button"
            onClick={() => scrollToPage(Math.min(numPages, currentPage + 1))}
            disabled={currentPage >= numPages}
            aria-label="下一页"
            title="下一页"
          >
            <ChevronRight size={16} />
          </button>
        </div>
        <div className="pdf-toolbar-divider" />
        <div className="pdf-toolbar-group">
          <button
            className="pdf-tool-button"
            type="button"
            onClick={() => stepZoom(-1)}
            disabled={scale <= MIN_PDF_SCALE}
            aria-label="缩小"
            title="缩小"
          >
            <ZoomOut size={15} />
          </button>
          <span className="pdf-zoom-value">{Math.round(scale * 100)}%</span>
          <button
            className="pdf-tool-button"
            type="button"
            onClick={() => stepZoom(1)}
            disabled={scale >= MAX_PDF_SCALE}
            aria-label="放大"
            title="放大"
          >
            <ZoomIn size={15} />
          </button>
          <button className={`pdf-tool-button text-tool ${zoom.mode === 'fit' ? 'active' : ''}`} type="button" onClick={fitToWidth} title="适合宽度" aria-label="适合宽度" aria-pressed={zoom.mode === 'fit'}>
            <Maximize2 size={14} />
            <span>适合宽度</span>
          </button>
        </div>
        <div className="pdf-toolbar-divider" />
        <button
          className={`pdf-tool-button text-tool ${searchOpen ? 'active' : ''}`}
          type="button"
          onClick={() => {
            if (searchOpen) closeSearch()
            else {
              setSearchOpen(true)
              window.setTimeout(() => searchInputRef.current?.focus(), 0)
            }
          }}
          title="在当前 PDF 中查找（Ctrl+F）"
          aria-label="在当前 PDF 中查找"
          aria-pressed={searchOpen}
        >
          <Search size={14} /><span>查找</span>
        </button>
        <div className="pdf-toolbar-hint">
          <MousePointer2 size={14} /> 选中文字后可摘录、划线或高亮 · Ctrl + 滚轮缩放
        </div>
      </div>

      {searchOpen ? (
        <div className="pdf-search-panel" role="search" aria-label="在当前 PDF 中查找">
          <Search size={15} />
          <input
            ref={searchInputRef}
            value={searchQuery}
            onChange={(event) => setSearchQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return
              if (event.key === 'Enter') {
                event.preventDefault()
                moveSearchResult(event.shiftKey ? -1 : 1)
              } else if (event.key === 'Escape') {
                event.preventDefault()
                closeSearch()
              }
            }}
            placeholder="输入关键词"
            aria-label="PDF 搜索关键词"
          />
          <span className={`pdf-search-count ${searchState === 'error' ? 'error' : ''}`}>
            {searchState === 'searching'
              ? '正在检索…'
              : searchState === 'error'
                ? '检索失败'
                : searchMatches.length > 0
                  ? `${activeSearchIndex + 1} / ${searchMatches.length}`
                  : searchQuery.trim()
                    ? '0 / 0'
                    : '输入后搜索'}
          </span>
          <button type="button" disabled={searchMatches.length === 0} onClick={() => moveSearchResult(-1)} aria-label="上一个匹配" title="上一个匹配（Shift+Enter）"><ChevronLeft size={15} /></button>
          <button type="button" disabled={searchMatches.length === 0} onClick={() => moveSearchResult(1)} aria-label="下一个匹配" title="下一个匹配（Enter）"><ChevronRight size={15} /></button>
          <button type="button" onClick={closeSearch} aria-label="关闭 PDF 搜索"><X size={15} /></button>
        </div>
      ) : null}

      <div
        className="pdf-scroll"
        onPointerDown={cancelSearchJump}
        onWheel={cancelSearchJump}
        ref={stageRef}
        onScroll={() => {
          if (selection || annotationMenu) clearSelection()
        }}
        onMouseDown={(event) => {
          if (event.target === event.currentTarget) clearSelection()
        }}
      >
        <PdfPageStack
          stageRef={stageRef}
          pageRefs={pageRefs}
          currentPageRef={currentPageRef}
          pages={pages}
          zoom={zoom}
          active={isActive && positionRestored}
        >
          {pages.map((pageInfo) => (
            <PdfPageView
              key={pageInfo.pageNumber}
              pageInfo={pageInfo}
              pdf={pdf}
              textLanguage={textLanguage}
              scale={scaleForPage(zoom, pageInfo.width)}
              deviceScale={deviceScale}
              visible={visiblePages.has(pageInfo.pageNumber)}
              annotations={visiblePages.has(pageInfo.pageNumber) ? pageAnnotations.get(pageInfo.pageNumber) ?? EMPTY_PDF_ANNOTATIONS : EMPTY_PDF_ANNOTATIONS}
              cardCount={cardsByPage.get(pageInfo.pageNumber) ?? 0}
              searchMatches={isActive && visiblePages.has(pageInfo.pageNumber) ? pageSearchMatches.get(pageInfo.pageNumber) ?? EMPTY_PDF_SEARCH_MATCHES : EMPTY_PDF_SEARCH_MATCHES}
              activeSearchMatchId={activeSearchMatch?.pageNumber === pageInfo.pageNumber ? activeSearchMatch.id : null}
              onSearchMatchReady={finishSearchJump}
              onSelection={handleSelection}
              onAnnotationClick={openAnnotationMenu}
              pageRef={pageRefFor(pageInfo.pageNumber)}
            />
          ))}
        </PdfPageStack>
      </div>

      {selection ? (
        <div
          className="pdf-selection-toolbar"
          ref={selectionToolbarRef}
          onMouseDown={(event) => event.preventDefault()}
          role="toolbar"
          aria-label="选区操作"
        >
          <button type="button" onClick={createCard} title="创建阅读卡片">
            <span className="selection-tool-mark card-mark">卡</span>摘录成卡片
          </button>
          <div className="selection-annotation-tool">
            <button type="button" onClick={() => createAnnotation('highlight')} title="使用当前颜色保存高亮">
              <Highlighter size={14} />高亮
              <span className="selection-current-color" style={{ '--swatch-color': annotationColors.highlight } as React.CSSProperties} />
            </button>
            <button
              className="selection-color-trigger"
              type="button"
              onClick={(event) => toggleSelectionColorPicker(event, 'highlight')}
              title="选择高亮颜色"
              aria-label="选择高亮颜色"
              aria-expanded={selectionColorPicker?.kind === 'highlight'}
            >
              <ChevronRight size={12} />
            </button>
          </div>
          <div className="selection-annotation-tool">
            <button type="button" onClick={() => createAnnotation('underline')} title="使用当前颜色保存下划线">
              <Underline size={14} />下划线
              <span className="selection-current-color" style={{ '--swatch-color': annotationColors.underline } as React.CSSProperties} />
            </button>
            <button
              className="selection-color-trigger"
              type="button"
              onClick={(event) => toggleSelectionColorPicker(event, 'underline')}
              title="选择下划线颜色"
              aria-label="选择下划线颜色"
              aria-expanded={selectionColorPicker?.kind === 'underline'}
            >
              <ChevronRight size={12} />
            </button>
          </div>
          <button type="button" onClick={() => createReadingNote('insight')} title="记录与原文关联的灵感">
            <span className="selection-tool-mark insight-mark">灵</span>灵感
          </button>
          <button type="button" onClick={() => createReadingNote('critique')} title="记录对原文的质疑">
            <span className="selection-tool-mark critique-mark">疑</span>质疑
          </button>
        </div>
      ) : null}

      {selection && selectionColorPicker ? (
        <SelectionAnnotationColors
          kind={selectionColorPicker.kind}
          currentColor={annotationColors[selectionColorPicker.kind]}
          position={selectionColorPicker}
          onChoose={chooseAnnotationColor}
        />
      ) : null}

      {annotationMenu ? (
        <aside
          className="pdf-annotation-menu"
          style={{ left: annotationMenu.left, top: annotationMenu.top }}
          role="dialog"
          aria-label={`PDF 第 ${annotationMenu.pageNumber} 页批注`}
        >
          <header>
            <span>
              第 {annotationMenu.pageNumber} 页
              {annotationMenu.annotations.length > 1
                ? ` · ${annotationMenu.annotations.length} 条重叠批注`
                : ' · 当前批注'}
            </span>
            <button type="button" onClick={() => setAnnotationMenu(null)} aria-label="关闭批注菜单">
              <X size={13} />
            </button>
          </header>
          <div className="pdf-annotation-menu-items">
            {annotationMenu.annotations.map((annotation) => (
              <div className="pdf-annotation-menu-row" key={annotation.id}>
                <span className={`annotation-kind ${annotation.kind}`}>
                  {annotation.kind === 'highlight' ? <Highlighter size={13} /> : <Underline size={13} />}
                </span>
                <span>
                  <strong>{annotation.kind === 'highlight' ? '高亮' : '下划线'}</strong>
                  <small>{annotation.selectedText || '未记录文字'}</small>
                </span>
                <div className="pdf-annotation-menu-controls">
                  <div className="pdf-annotation-swatches" aria-label="批注颜色">
                    {ANNOTATION_COLORS.map((color) => (
                      <button
                        className={annotation.color.toLocaleLowerCase() === color ? 'active' : ''}
                        key={color}
                        type="button"
                        style={{ '--swatch-color': color } as React.CSSProperties}
                        title={`改为 ${color}`}
                        aria-label={`将批注颜色改为 ${color}`}
                        onClick={() => {
                          void onUpdateAnnotation(annotation, color, annotation.comment).then((succeeded) => {
                            if (succeeded) setAnnotationMenu(null)
                          })
                        }}
                      />
                    ))}
                  </div>
                  <button
                    className="annotation-menu-action"
                    type="button"
                    title="编辑批注评论"
                    aria-label="编辑批注评论"
                    onClick={() => {
                      setAnnotationMenu(null)
                      onRequestEditAnnotation(annotation)
                    }}
                  >
                    <MessageSquareText size={13} />
                  </button>
                  <button
                    className="annotation-menu-action danger"
                    type="button"
                    title="删除这条批注"
                    aria-label={`删除${annotation.kind === 'highlight' ? '高亮' : '下划线'}`}
                    onClick={() => {
                      setAnnotationMenu(null)
                      onRequestDeleteAnnotation(annotation)
                    }}
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </aside>
      ) : null}

      {viewerContextMenu ? (
        <ContextMenu
          x={viewerContextMenu.x}
          y={viewerContextMenu.y}
          ariaLabel="PDF 阅读操作"
          onClose={() => setViewerContextMenu(null)}
          items={[
            { id: 'zoom-in', label: '放大 PDF', icon: <ZoomIn size={14} />, disabled: scale >= MAX_PDF_SCALE, onSelect: () => stepZoom(1) },
            { id: 'zoom-out', label: '缩小 PDF', icon: <ZoomOut size={14} />, disabled: scale <= MIN_PDF_SCALE, onSelect: () => stepZoom(-1) },
            { id: 'fit-width', label: '适合阅读区宽度', icon: <Maximize2 size={14} />, separatorBefore: true, onSelect: fitToWidth },
            { id: 'find', label: '在文献中查找', icon: <Search size={14} />, onSelect: () => {
              setSearchOpen(true)
              window.setTimeout(() => searchInputRef.current?.focus(), 0)
            } }
          ]}
        />
      ) : null}
    </div>
  )
}

interface SelectionAnnotationColorsProps {
  kind: PdfAnnotationKind
  currentColor: string
  position: ToolbarPosition
  onChoose: (kind: PdfAnnotationKind, color: string) => void
}

function SelectionAnnotationColors({
  kind,
  currentColor,
  position,
  onChoose
}: SelectionAnnotationColorsProps): React.JSX.Element {
  return (
    <div
      className="selection-annotation-colors"
      style={{ left: position.left, top: position.top }}
      onMouseDown={(event) => event.preventDefault()}
      role="group"
      aria-label={`${kind === 'highlight' ? '高亮' : '下划线'}颜色`}
    >
      {ANNOTATION_COLORS.map((color) => (
        <button
          className={currentColor.toLocaleLowerCase() === color ? 'active' : ''}
          key={color}
          type="button"
          style={{ '--swatch-color': color } as React.CSSProperties}
          title={`使用 ${color} 并设为默认`}
          aria-label={`使用 ${color} 并设为默认`}
          onClick={() => onChoose(kind, color)}
        />
      ))}
    </div>
  )
}

interface PdfPageViewProps {
  pageInfo: PageInfo
  pdf: PDFDocumentProxy
  textLanguage: string
  scale: number
  deviceScale: number
  visible: boolean
  annotations: PdfAnnotation[]
  cardCount: number
  searchMatches: PdfTextSearchMatch[]
  activeSearchMatchId: string | null
  onSearchMatchReady: (id: string, element: HTMLElement) => void
  onSelection: (pageNumber: number, pageElement: HTMLDivElement) => void
  onAnnotationClick: (
    pageNumber: number,
    annotations: PdfAnnotation[],
    clientX: number,
    clientY: number
  ) => void
  pageRef: (element: HTMLDivElement | null) => void
}

const PdfPageView = memo(function PdfPageView({
  pageInfo,
  pdf,
  textLanguage,
  scale,
  deviceScale,
  visible,
  annotations,
  cardCount,
  searchMatches,
  activeSearchMatchId,
  onSearchMatchReady,
  onSelection,
  onAnnotationClick,
  pageRef
}: PdfPageViewProps): React.JSX.Element {
  const surfaceRef = useRef<HTMLDivElement>(null)
  const textLayerRef = useRef<HTMLDivElement>(null)
  const activeTextLayer = useRef<TextLayerBuilder | null>(null)
  const [renderError, setRenderError] = useState<string | null>(null)
  const [textLayerVersion, setTextLayerVersion] = useState(0)
  const pageWidth = pageInfo.width * scale
  const pageHeight = pageInfo.height * scale

  useLayoutEffect(() => {
    const surface = surfaceRef.current
    return () => releaseCanvas(surface?.firstElementChild)
  }, [visible])

  // Only a change of document geometry invalidates selection and search.
  useLayoutEffect(() => () => {
    activeTextLayer.current?.cancel()
    activeTextLayer.current = null
  }, [pageInfo.pageNumber, pdf, scale, visible])

  useLayoutEffect(() => {
    const surface = surfaceRef.current
    const textLayerContainer = textLayerRef.current
    if (!visible || !surface || !textLayerContainer) return
    let cancelled = false
    let renderTask: RenderTask | null = null
    let textLayer: TextLayerBuilder | null = null

    const render = async (): Promise<void> => {
      let page: PDFPageProxy | null = null
      const canvas = document.createElement('canvas')
      setRenderError(null)
      try {
        page = await pdf.getPage(pageInfo.pageNumber)
        if (cancelled) return
        const viewport = page.getViewport({ scale })
        canvas.className = 'pdf-page-canvas'
        renderTask = renderPdfCanvas(page, viewport, canvas, deviceScale)
        await renderTask.promise
        renderTask = null
        if (cancelled) return
        surface.replaceChildren(canvas)
        releaseCanvas(previous)
        if (activeTextLayer.current) return
        textLayer = new TextLayerBuilder({ pdfPage: page })
        await textLayer.render({ viewport })
        if (cancelled) return
        textLayerContainer.replaceChildren(textLayer.div)
        activeTextLayer.current = textLayer
        textLayer = null
        setTextLayerVersion((version) => version + 1)
      } catch (error) {
        if (!cancelled) setRenderError(normalizePdfError(error))
      } finally {
        if (!canvas.parentNode) releaseCanvas(canvas)
        page?.cleanup()
      }
    }

    // Fit the previous frame to the new bounds before the next paint. Render
    // from the PDF once a burst of wheel events settles.
    const previous = surface.firstElementChild
    let timer: number | undefined
    if (previous instanceof HTMLCanvasElement) {
      previous.style.removeProperty('width')
      previous.style.removeProperty('height')
      timer = window.setTimeout(render, ZOOM_REDRAW_DELAY_MS)
    } else {
      void render()
    }
    return () => {
      cancelled = true
      window.clearTimeout(timer)
      renderTask?.cancel()
      textLayer?.cancel()
    }
  }, [pageInfo.pageNumber, pdf, scale, deviceScale, visible])

  return (
    <div
      className="pdf-page-shell"
      ref={pageRef}
      data-page-number={pageInfo.pageNumber}
      data-scale={scale}
      style={{
        width: pageWidth,
        height: pageHeight,
        '--total-scale-factor': scale,
        '--scale-round-x': '1px',
        '--scale-round-y': '1px'
      } as React.CSSProperties}
      onMouseUp={(event) => {
        const pageElement = event.currentTarget
        onSelection(pageInfo.pageNumber, pageElement)
      }}
      onClick={(event) => {
        const browserSelection = window.getSelection()
        if (browserSelection && !browserSelection.isCollapsed) return
        const pageRect = event.currentTarget.getBoundingClientRect()
        if (pageRect.width <= 0 || pageRect.height <= 0) return
        const x = (event.clientX - pageRect.left) / pageRect.width
        const y = (event.clientY - pageRect.top) / pageRect.height
        const matched = annotations.filter((annotation) => {
          const locator = parsePdfLocator(annotation.locatorJson, pageInfo.pageNumber)
          return locator ? pdfLocatorContainsPoint(locator, x, y) : false
        })
        if (matched.length > 0) {
          onAnnotationClick(pageInfo.pageNumber, matched, event.clientX, event.clientY)
        }
      }}
      aria-label={`PDF 第 ${pageInfo.pageNumber} 页`}
    >
      {visible ? (
        <>
          <div ref={surfaceRef} aria-hidden="true" />
          <div ref={textLayerRef} className="pdf-text-layer-host" lang={textLanguage} />
          {searchMatches.length > 0 && (
            <PdfSearchOverlay
              key={scale}
              textLayerRef={textLayerRef}
              textLayerVersion={textLayerVersion}
              matches={searchMatches}
              activeId={activeSearchMatchId}
              onMatchReady={onSearchMatchReady}
            />
          )}
        </>
      ) : (
        <div className="pdf-page-lazy-placeholder">
          <span>第 {pageInfo.pageNumber} 页</span>
          <small>滚动到附近后渲染</small>
        </div>
      )}
      {annotations.length > 0 && <div className="pdf-user-annotation-layer" aria-hidden="true">
        {annotations.map((annotation) => (
          <PdfAnnotationOverlay
            key={annotation.id}
            annotation={annotation}
          />
        ))}
      </div>}
      {renderError ? (
        <div className="pdf-page-error">
          <AlertTriangle size={14} /> {renderError}
        </div>
      ) : null}
      {cardCount > 0 ? <span className="pdf-page-card-count">{cardCount} 张卡片</span> : null}
    </div>
  )
})

function releaseCanvas(element: Element | null | undefined): void {
  if (element instanceof HTMLCanvasElement) element.width = element.height = 0
}

interface PdfAnnotationOverlayProps {
  annotation: PdfAnnotation
}

function PdfAnnotationOverlay({ annotation }: PdfAnnotationOverlayProps): React.JSX.Element | null {
  const locator: PdfLocator | null = parsePdfLocator(annotation.locatorJson, annotation.pageNumber)
  if (!locator) return null
  return (
    <>
      {locator.rects.map((rect, index) => (
        <span
          className={`pdf-user-annotation ${annotation.kind}`}
          key={`${annotation.id}-${index}`}
          style={{
            left: `${rect.x * 100}%`,
            top: `${rect.y * 100}%`,
            width: `${rect.width * 100}%`,
            height: `${rect.height * 100}%`,
            '--annotation-color': annotation.color
          } as React.CSSProperties}
          title={
            annotation.comment ||
            `${annotation.kind === 'highlight' ? '高亮' : '下划线'}：${annotation.selectedText.slice(0, 120)}`
          }
        />
      ))}
    </>
  )
}

function rectanglesOverlap(first: DOMRect, second: DOMRect): boolean {
  return (
    first.right > second.left &&
    first.left < second.right &&
    first.bottom > second.top &&
    first.top < second.bottom
  )
}

function selectionClientRects(
  range: Range,
  pageElements: Iterable<HTMLElement>
): DOMRect[] {
  const endMarkers = Array.from(pageElements).flatMap((pageElement) =>
    Array.from(pageElement.querySelectorAll<HTMLElement>('.textLayer .endOfContent'))
  )
  const previousDisplay = endMarkers.map((marker) => marker.style.display)
  for (const marker of endMarkers) marker.style.display = 'none'
  try {
    return Array.from(range.getClientRects()).filter(
      (rect) => rect.width > 0.1 && rect.height > 0.1
    )
  } finally {
    endMarkers.forEach((marker, index) => {
      const display = previousDisplay[index]
      if (display) marker.style.display = display
      else marker.style.removeProperty('display')
    })
  }
}

function unionRects(rects: DOMRect[]): DOMRect {
  if (rects.length === 0) return new DOMRect(0, 0, 0, 0)
  const left = Math.min(...rects.map((rect) => rect.left))
  const top = Math.min(...rects.map((rect) => rect.top))
  const right = Math.max(...rects.map((rect) => rect.right))
  const bottom = Math.max(...rects.map((rect) => rect.bottom))
  return new DOMRect(left, top, right - left, bottom - top)
}

function normalizePdfError(error: unknown): string {
  if (error instanceof Error) return error.message
  if (typeof error === 'string') return error
  return '未知 PDF 错误。'
}
