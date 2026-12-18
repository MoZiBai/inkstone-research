import type { WorkspaceSection, WorkspaceSnapshot } from '@shared/types'
import { readingChange, type ReadingChange } from './readingRefresh'

const sectionsByCommand: Record<string, WorkspaceSection[]> = {
  restore_outline_link: ['outlineLinks'],
  update_card: ['cards'], move_card: ['cards'], set_card_excluded: ['cards'], batch_update_cards: ['cards'],
  create_card_from_selection: ['cards', 'documents', 'pdfAnnotations', 'readingNotes'], delete_card: ['cards', 'documents', 'outlineLinks'],
  create_pdf_annotation: ['pdfAnnotations'], update_pdf_annotation: ['pdfAnnotations'], delete_pdf_annotation: ['pdfAnnotations'],
  create_reading_note: ['readingNotes'], update_reading_note: ['readingNotes'], delete_reading_note: ['readingNotes'],
  create_category: ['categories'], update_category: ['categories'], reorder_categories: ['categories'], delete_category: ['categories', 'cards'],
  create_research_role: ['researchRoles'], update_research_role: ['researchRoles', 'cards'], reorder_research_roles: ['researchRoles', 'cards'], set_research_role_archived: ['researchRoles', 'cards'],
  create_outline_node: ['outlineNodes'], update_outline_node: ['outlineNodes'], move_outline_node: ['outlineNodes'], delete_outline_node: ['outlineNodes', 'outlineLinks'],
  link_card_to_outline: ['outlineLinks'], remove_outline_link: ['outlineLinks'], move_outline_card: ['outlineLinks'], update_outline_card_link: ['outlineLinks'],
  create_document_group: ['documentGroups'], update_document_group: ['documentGroups'], delete_document_group: ['documentGroups', 'documents'], move_document_to_group: ['documents'],
  create_document: ['documents'], update_document: ['documents', 'cards'], update_document_print_page_mapping: ['documents', 'cards'], import_pdf: ['documents', 'cards']
}
export interface WorkspaceRefresh {
  sections?: WorkspaceSection[]
  cardIds?: string[]
  reading?: ReadingChange
}

const pending = new Set<WorkspaceSection>()
const changedCards = new Set<string>()
let allCards = false
let fullRefresh = false
let reading: ReadingChange | undefined

function affectedCardIds(command: string, args?: Record<string, unknown>): unknown[] {
  const input = args?.input as { cardId?: string; cardIds?: string[] } | undefined
  if (command === 'batch_update_cards') return input?.cardIds ?? []
  if (command === 'update_card') return [input?.cardId]
  if (command === 'move_card' || command === 'set_card_excluded') return [args?.cardId]
  return []
}

export function recordWorkspaceCommand(command: string, args?: Record<string, unknown>, result?: unknown): void {
  const sections = sectionsByCommand[command]
  if (!sections) {
    if (['create_project', 'update_project', 'remove_project', 'remove_document', 'restore_document', 'import_database', 'import_project_database'].includes(command)) fullRefresh = true
    return
  }
  reading = pending.size ? undefined : readingChange(command, args, result)
  for (const section of sections) pending.add(section)
  if (!allCards && sections.includes('cards')) {
    const ids = affectedCardIds(command, args)
    if (!ids.length) allCards = true
    for (const id of ids) {
      if (typeof id === 'string' && id.length > 0) changedCards.add(id)
      else allCards = true
    }
  }
}

export function consumeWorkspaceChanges(): WorkspaceRefresh {
  const sections = !fullRefresh && pending.size > 0 ? [...pending] : undefined
  const cardIds = sections && !allCards && changedCards.size ? [...changedCards] : undefined
  const change = sections && reading
  pending.clear()
  changedCards.clear()
  allCards = false
  fullRefresh = false
  reading = undefined
  if (change?.kind === 'excerpt') {
    return { sections: ['cards', 'pdfAnnotations'], cardIds: [change.created.cardId], reading: change }
  }
  return { sections, cardIds, reading: change }
}

export function isCompleteCardUpdate(next: WorkspaceSnapshot, ids: string[]): boolean {
  const missing = new Set(ids)
  return next.cards.length === missing.size &&
    next.cards.every((card) => card.projectId === next.currentProjectId && missing.delete(card.id))
}

export function mergeWorkspace(previous: WorkspaceSnapshot | null, next: WorkspaceSnapshot, refresh: WorkspaceRefresh = {}): WorkspaceSnapshot {
  const { sections, cardIds } = refresh
  if (!previous || !sections || previous.currentProjectId !== next.currentProjectId) return next
  const merged = { ...previous, projects: next.projects.length || previous.projects.length ? next.projects : previous.projects }
  for (const key of sections) {
    if (key === 'cards' && cardIds?.length) {
      const updated = new Map(next.cards.map((card) => [card.id, card]))
      merged.cards = previous.cards.map((card) => updated.get(card.id) ?? card)
    } else if (next[key].length || previous[key].length) {
      Object.assign(merged, { [key]: next[key] })
    }
  }
  return merged
}
