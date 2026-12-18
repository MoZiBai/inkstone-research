import { useLayoutEffect, useRef, type RefObject } from 'react'
import { searchFragments, type PdfTextSearchMatch } from './pdfSearch'

interface PdfSearchOverlayProps {
  textLayerRef: RefObject<HTMLDivElement | null>
  textLayerVersion: number
  matches: readonly PdfTextSearchMatch[]
  activeId: string | null
  onMatchReady: (id: string, element: HTMLElement) => void
}

// Keep the PDF.js text nodes intact so finding a term never changes the
// browser's selection, the context of an excerpt, or the original PDF.
export function PdfSearchOverlay({
  textLayerRef, textLayerVersion, matches, activeId, onMatchReady
}: PdfSearchOverlayProps): React.JSX.Element {
  const overlayRef = useRef<HTMLDivElement>(null)
  const markers = useRef(new Map<string, HTMLElement[]>())

  useLayoutEffect(() => {
    const host = textLayerRef.current
    const overlay = overlayRef.current
    if (!host || !overlay) return
    const bounds = host.getBoundingClientRect()
    if (!bounds.width || !bounds.height) return
    const walker = document.createTreeWalker(host, NodeFilter.SHOW_TEXT)
    const nodes: Text[] = []
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (node instanceof Text && node.length && !node.parentElement?.closest('.endOfContent')) {
        nodes.push(node)
      }
    }
    const range = document.createRange()
    const fragment = document.createDocumentFragment()
    const byMatch = markers.current
    for (const part of searchFragments(nodes.map(node => node.length), matches)) {
      const node = nodes[part.node]!
      range.setStart(node, part.start)
      range.setEnd(node, part.end)
      for (const rect of range.getClientRects()) {
        if (rect.width <= 0 || rect.height <= 0) continue
        const marker = document.createElement('span')
        marker.className = 'pdf-search-match'
        marker.dataset.matchId = part.id
        marker.style.left = rect.left - bounds.left + 'px'
        marker.style.top = rect.top - bounds.top + 'px'
        marker.style.width = rect.width + 'px'
        marker.style.height = rect.height + 'px'
        fragment.appendChild(marker)
        const group = byMatch.get(part.id) ?? []
        group.push(marker)
        byMatch.set(part.id, group)
      }
    }
    overlay.replaceChildren(fragment)
    return () => {
      byMatch.clear()
      overlay.replaceChildren()
    }
  }, [matches, textLayerRef, textLayerVersion])

  // Navigating within the same page only changes the old and new markers.
  useLayoutEffect(() => {
    if (!activeId) return
    const group = markers.current.get(activeId)
    if (!group?.[0]) return
    for (const marker of group) marker.classList.add('current')
    onMatchReady(activeId, group[0])
    return () => {
      for (const marker of group) marker.classList.remove('current')
    }
  }, [activeId, matches, onMatchReady, textLayerRef, textLayerVersion])

  return <div className="pdf-search-overlay" ref={overlayRef} aria-hidden="true" />
}
