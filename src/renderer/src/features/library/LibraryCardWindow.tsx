import { useEffect, useRef, useState } from 'react'
import type { ProjectCardView } from '@shared/types'

// Share a single observer for the scrolling library. Filters and selection always
// operate on the parent collection, even while a block has no mounted articles.
export function createLibraryObserver() {
  const handlers = new Map<Element, (visible: boolean) => void>()
  let observer: IntersectionObserver | undefined
  return (element: HTMLElement, onChange: (visible: boolean) => void) => {
    if (typeof IntersectionObserver === 'undefined') {
      onChange(true)
      return
    }
    observer ??= new IntersectionObserver((entries) => {
      for (const entry of entries) handlers.get(entry.target)?.(entry.isIntersecting)
    }, { root: element.closest('.library-view'), rootMargin: '850px 0px' })
    handlers.set(element, onChange)
    observer.observe(element)
    return () => {
      handlers.delete(element)
      observer?.unobserve(element)
      if (!handlers.size) {
        observer?.disconnect()
        observer = undefined
      }
    }
  }
}

interface LibraryCardWindowProps {
  observe: ReturnType<typeof createLibraryObserver>
  count: number
  eager: boolean
  children: () => React.ReactNode
}

function LibraryCardWindow({ observe, count, eager, children }: LibraryCardWindowProps): React.JSX.Element {
  const element = useRef<HTMLDivElement>(null)
  const measured = useRef({ count: 0, height: 0 })
  const [nearby, setNearby] = useState(false)
  const [focused, setFocused] = useState(false)
  const render = eager || nearby || focused
  useEffect(() => {
    if (!eager && element.current) return observe(element.current, setNearby)
    return undefined
  }, [observe, eager])

  useEffect(() => {
    if (!render || !element.current || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(([entry]) => {
      const height = entry?.contentRect.height
      if (height) measured.current = { count, height }
    })
    observer.observe(element.current)
    return () => observer.disconnect()
  }, [count, render])

  const height = measured.current.count === count ? measured.current.height : count * 217
  return (
    <div
      className="library-card-window"
      ref={element}
      onFocusCapture={() => setFocused(true)}
      onBlurCapture={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false)
      }}
      style={render ? undefined : { height }}
    >
      {render ? children() : null}
    </div>
  )
}

interface LibraryCardBlocksProps {
  observe: LibraryCardWindowProps['observe']
  cards: ProjectCardView[]
  firstGroup: boolean
  children: (card: ProjectCardView) => React.ReactNode
}

export function LibraryCardBlocks({ cards, firstGroup, observe, children }: LibraryCardBlocksProps): React.JSX.Element {
  const blockSize = 10
  const blocks = []
  for (let start = 0; start < cards.length; start += blockSize) {
    const items = cards.slice(start, start + blockSize)
    blocks.push(
      <LibraryCardWindow key={start} count={items.length} observe={observe} eager={firstGroup && start === 0}>
        {() => items.map(children)}
      </LibraryCardWindow>
    )
  }
  return <>{blocks}</>
}
