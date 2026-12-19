import { Component, type ReactNode, type RefObject } from 'react'
import type { PdfZoom } from './pdfZoom'

interface PageStackProps {
  stageRef: RefObject<HTMLDivElement | null>
  pageRefs: RefObject<Map<number, HTMLDivElement>>
  currentPageRef: RefObject<number>
  pages: readonly { pageNumber: number }[]
  zoom: PdfZoom
  active: boolean
  children: ReactNode
}

interface PageAnchor {
  page: number
  x: number
  y: number
  top: number
}

// PDF page sizes become known in batches. React's pre-mutation snapshot reads
// the live scroll position immediately before the old page boxes are replaced.
// This also covers user navigation while a metadata request is in flight.
export class PdfPageStack extends Component<PageStackProps, {}, PageAnchor | null> {
  private hiddenAnchor: PageAnchor | null = null

  getSnapshotBeforeUpdate(previous: PageStackProps): PageAnchor | null {
    if (!previous.active || previous.zoom !== this.props.zoom) return null
    if (this.props.active && previous.pages === this.props.pages) return null
    const root = previous.stageRef.current
    const page = previous.currentPageRef.current
    const rect = previous.pageRefs.current.get(page)?.getBoundingClientRect()
    if (!root?.clientWidth || !rect?.height || !rect.width) return null
    const bounds = root.getBoundingClientRect()
    return {
      page,
      x: (bounds.left + root.clientWidth / 2 - rect.left) / rect.width,
      y: Math.max(0, bounds.top - rect.top) / rect.height,
      top: Math.max(0, rect.top - bounds.top)
    }
  }

  componentDidUpdate(_previous: PageStackProps, _state: {}, snapshot: PageAnchor | null): void {
    if (!this.props.active) {
      if (snapshot) this.hiddenAnchor = snapshot
      return
    }
    const anchor = snapshot ?? this.hiddenAnchor
    this.hiddenAnchor = null
    const root = this.props.stageRef.current
    if (!anchor || !root?.clientWidth) return
    const rect = this.props.pageRefs.current.get(anchor.page)?.getBoundingClientRect()
    if (!rect?.height || !rect.width) return
    const bounds = root.getBoundingClientRect()
    const dy = rect.top - bounds.top + anchor.y * rect.height - anchor.top
    const dx = rect.left - bounds.left + anchor.x * rect.width - root.clientWidth / 2
    if (Math.abs(dy) >= 0.5 || Math.abs(dx) >= 0.5) {
      root.scrollBy({ top: dy, left: dx, behavior: 'instant' })
    }
  }

  render(): ReactNode {
    return <div className="pdf-page-stack">{this.props.children}</div>
  }
}
