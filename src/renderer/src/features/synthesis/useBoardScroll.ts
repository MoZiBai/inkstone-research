import { useCallback, useEffect, useRef, useState } from 'react'

interface BoardEdges {
  left: boolean
  right: boolean
}

/** Watch the board and the column widths, including when the pane is reopened. */
export function useBoardScroll(columnLayout: string, active: boolean) {
  const board = useRef<HTMLDivElement>(null)
  const [edges, setEdges] = useState<BoardEdges>({ left: false, right: false })

  useEffect(() => {
    const element = board.current
    const columns = element?.firstElementChild
    if (!active || !element || !columns) return
    let frame = 0
    const measure = (): void => {
      frame = 0
      const left = element.scrollLeft > 1
      const right = element.scrollLeft + element.clientWidth + 1 < element.scrollWidth
      setEdges(previous => previous.left === left && previous.right === right ? previous : { left, right })
    }
    const schedule = (): void => {
      if (!frame) frame = requestAnimationFrame(measure)
    }
    const observer = new ResizeObserver(schedule)
    observer.observe(element)
    observer.observe(columns)
    element.addEventListener('scroll', schedule, { passive: true })
    schedule()
    return () => {
      cancelAnimationFrame(frame)
      observer.disconnect()
      element.removeEventListener('scroll', schedule)
    }
  }, [columnLayout, active])

  const scrollColumn = useCallback((direction: -1 | 1): void => {
    const element = board.current
    if (!element) return
    const start = element.getBoundingClientRect().left
    const columns = Array.from(element.querySelectorAll<HTMLElement>('.board-column'))
    const offsets = columns.map(column => column.getBoundingClientRect().left - start)
    const distance = direction === 1 ? offsets.find(value => value > 2) : offsets.reverse().find(value => value < -2)
    element.scrollBy({
      left: distance ?? direction * element.clientWidth,
      behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth'
    })
  }, [])

  const dragNearEdge = useCallback((clientX: number): void => {
    const element = board.current
    if (!element || element.scrollWidth <= element.clientWidth) return
    const { left, right } = element.getBoundingClientRect()
    const delta = clientX - left < 36 ? -1 : right - clientX < 36 ? 1 : 0
    if (delta) element.scrollLeft += delta * 32
  }, [])

  return { board, edges, scrollColumn, dragNearEdge }
}
