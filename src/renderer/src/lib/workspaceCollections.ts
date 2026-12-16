import type {
  OutlineCardLink,
  OutlineNode,
  ProjectCardView,
  WorkspaceSnapshot,
  SynthesisCategory
} from '@shared/types'

export type CardStateFilter = 'all' | 'active' | 'excluded'

export function filterProjectCards(
  cards: ProjectCardView[],
  normalizedQuery: string,
  state: CardStateFilter = 'all'
): ProjectCardView[] {
  return cards.filter((card) => {
    if (state !== 'all' && card.synthesisState !== state) return false
    if (!normalizedQuery) return true
    return [
      card.displayText,
      card.comment,
      card.documentTitle,
      card.documentAuthors,
      card.documentYear?.toString() ?? '',
      ...card.tags
    ]
      .join('\n')
      .toLocaleLowerCase()
      .includes(normalizedQuery)
  })
}

export function groupCardsByDocument(
  cards: ProjectCardView[]
): Map<string, ProjectCardView[]> {
  const grouped = new Map<string, ProjectCardView[]>()
  for (const card of cards) {
    const group = grouped.get(card.documentId) ?? []
    group.push(card)
    grouped.set(card.documentId, group)
  }
  return grouped
}

export function groupCardsByCategory(
  cards: ProjectCardView[],
  categories: SynthesisCategory[]
): Map<string, ProjectCardView[]> {
  const grouped = new Map<string, ProjectCardView[]>(
    categories.map((category) => [category.id, []])
  )
  const defaultCategoryId = categories.find((category) => category.isDefault)?.id ?? null
  for (const card of cards) {
    const categoryId = card.categoryId ?? defaultCategoryId
    if (!categoryId) continue
    const group = grouped.get(categoryId) ?? []
    group.push(card)
    grouped.set(categoryId, group)
  }
  return grouped
}

export function cardOutlineUsages(
  outline: Pick<WorkspaceSnapshot, 'outlineLinks' | 'outlineNodes'>,
  cardId: string
): Array<{ linkId: string; nodeTitle: string; note: string }> {
  const links = outline.outlineLinks.filter(link => link.projectCardId === cardId)
  const paths = buildOutlineWorkspaceIndexes(outline.outlineNodes, [], links).pathsByNodeId
  return links.map(link => ({ linkId: link.id, nodeTitle: paths.get(link.outlineNodeId) || '未知章节', note: link.note }))
}

export interface OutlineWorkspaceIndexes {
  pathsByNodeId: Map<string, string>
  cardsById: Map<string, ProjectCardView>
  nodesById: Map<string, OutlineNode>
  linksByNodeId: Map<string, OutlineCardLink[]>
  linkedCardIdsByNodeId: Map<string, Set<string>>
  usageTitlesByCardId: Map<string, string[]>
}

export function buildOutlineWorkspaceIndexes(
  nodes: OutlineNode[],
  cards: ProjectCardView[],
  links: OutlineCardLink[]
): OutlineWorkspaceIndexes {
  const cardsById = new Map(cards.map((card) => [card.id, card]))
  const nodesById = new Map(nodes.map((node) => [node.id, node]))
  const linksByNodeId = new Map<string, OutlineCardLink[]>()
  const linkedCardIdsByNodeId = new Map<string, Set<string>>()
  const usageTitlesByCardId = new Map<string, string[]>()

  const pathByNodeId = new Map<string, string>()
  const nodePath = (nodeId: string): string => {
    const cached = pathByNodeId.get(nodeId)
    if (cached) return cached
    const visited = new Set<string>()
    const parts: string[] = []
    let current = nodesById.get(nodeId)
    while (current && !visited.has(current.id)) {
      visited.add(current.id)
      parts.unshift(current.title)
      current = current.parentId ? nodesById.get(current.parentId) : undefined
    }
    const path = parts.join(' / ')
    pathByNodeId.set(nodeId, path)
    return path
  }

  for (const link of links) {
    const nodeLinks = linksByNodeId.get(link.outlineNodeId) ?? []
    nodeLinks.push(link)
    linksByNodeId.set(link.outlineNodeId, nodeLinks)

    const linkedIds = linkedCardIdsByNodeId.get(link.outlineNodeId) ?? new Set<string>()
    linkedIds.add(link.projectCardId)
    linkedCardIdsByNodeId.set(link.outlineNodeId, linkedIds)

    const nodeTitle = nodePath(link.outlineNodeId)
    if (nodeTitle) {
      const titles = usageTitlesByCardId.get(link.projectCardId) ?? []
      titles.push(nodeTitle)
      usageTitlesByCardId.set(link.projectCardId, titles)
    }
  }

  return {
    pathsByNodeId: pathByNodeId,
    cardsById,
    nodesById,
    linksByNodeId,
    linkedCardIdsByNodeId,
    usageTitlesByCardId
  }
}
