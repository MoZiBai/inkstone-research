import { useState, type ReactNode } from 'react'
import type { PageItemPartition } from './readingPageItems'

interface InspectorListProps<T> {
  items: PageItemPartition<T>
  scope: 'all' | 'page'
  page: number
  label: string
  notes?: boolean
  empty: string
  renderItem: (item: T, group: 'current' | 'other' | 'version') => ReactNode
}

const BATCH_SIZE = 30

// Each section has its own scroll area and display limit. Changing section
// scope, source or page resets the list through the key supplied by the caller.
export function InspectorList<T>({
  items, scope, page, label, notes, empty, renderItem
}: InspectorListProps<T>): React.JSX.Element {
  const [limit, setLimit] = useState(BATCH_SIZE)
  const { currentPageItems, otherPageItems, otherVersionItems } = items
  const all = scope === 'all'
  const total = currentPageItems.length + (all ? otherPageItems.length + otherVersionItems.length : 0)
  if (!total) return <p className="reading-inspector-empty">{empty}</p>
  const remaining = total - limit
  const otherLimit = all ? Math.max(0, limit - currentPageItems.length) : 0
  const versionLimit = Math.max(0, otherLimit - otherPageItems.length)
  return (
    <div className={notes ? 'reading-note-list' : 'reading-reference-items'}>
      {currentPageItems.length > 0 && !notes && (
        <div className="reading-page-group-label current">当前第 {page} 页</div>
      )}
      {currentPageItems.slice(0, limit).map((item) => renderItem(item, 'current'))}
      {otherLimit > 0 && otherPageItems.length > 0 && (
        <div className="reading-page-group-label">其他页</div>
      )}
      {otherPageItems.slice(0, otherLimit).map((item) => renderItem(item, 'other'))}
      {versionLimit > 0 && otherVersionItems.length > 0 && (
        <div className="reading-page-group-label">其他版本 · {otherVersionItems.length}</div>
      )}
      {otherVersionItems.slice(0, versionLimit).map((item) => renderItem(item, 'version'))}
      {remaining > 0 && (
        <button type="button" className="button ghost compact inspector-show-more"
          aria-label={`再显示 ${Math.min(BATCH_SIZE, remaining)} 条${label}`}
          onClick={() => setLimit((value) => value + BATCH_SIZE)}>
          再显示 {Math.min(BATCH_SIZE, remaining)} 条
          <span>还剩 {remaining} 条</span>
        </button>
      )}
    </div>
  )
}
