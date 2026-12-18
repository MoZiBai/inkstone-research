export interface PageItemPartition<T> {
  currentPageItems: T[]
  otherPageItems: T[]
  otherVersionItems: T[]
}

export function partitionItemsByPage<T>(
  items: readonly T[],
  currentPage: number,
  pageOf: (item: T) => number | null,
  belongsToVersion: (item: T) => boolean = () => true
): PageItemPartition<T> {
  const currentPageItems: T[] = []
  const otherPageItems: T[] = []
  const otherVersionItems: T[] = []
  for (const item of items) {
    if (!belongsToVersion(item)) otherVersionItems.push(item)
    else if (pageOf(item) === currentPage) currentPageItems.push(item)
    else otherPageItems.push(item)
  }
  return { currentPageItems, otherPageItems, otherVersionItems }
}
