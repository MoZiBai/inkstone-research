import { beforeEach, describe, expect, it } from 'vitest'
import type { ProjectCardView, WorkspaceSnapshot } from '@shared/types'
import { consumeWorkspaceChanges, isCompleteCardUpdate, mergeWorkspace, recordWorkspaceCommand } from './workspaceRefresh'

const emptyWorkspace = (projectId = 'project-a'): WorkspaceSnapshot => ({
  currentProjectId: projectId, projects: [], documents: [], documentGroups: [], cards: [], categories: [], researchRoles: [], pdfAnnotations: [], readingNotes: [], outlineNodes: [], outlineLinks: []
})
beforeEach(() => { consumeWorkspaceChanges() })

describe('scoped workspace refresh', () => {
  it('combines changed sections and resets them after consumption', () => {
    recordWorkspaceCommand('create_pdf_annotation')
    recordWorkspaceCommand('update_reading_note')
    recordWorkspaceCommand('update_pdf_annotation')
    expect(consumeWorkspaceChanges().sections).toEqual(['pdfAnnotations', 'readingNotes'])
    expect(consumeWorkspaceChanges().sections).toBeUndefined()
  })
  it('refreshes every dependent section when a note becomes a card or a card is deleted', () => {
    recordWorkspaceCommand('create_card_from_selection')
    expect(consumeWorkspaceChanges().sections).toEqual(['cards', 'documents', 'pdfAnnotations', 'readingNotes'])
    recordWorkspaceCommand('delete_card')
    expect(consumeWorkspaceChanges().sections).toContain('outlineLinks')
  })
  it('uses a complete refresh for destructive structural changes and imports', () => {
    recordWorkspaceCommand('update_card')
    recordWorkspaceCommand('remove_document')
    expect(consumeWorkspaceChanges().sections).toBeUndefined()
    recordWorkspaceCommand('import_project_database')
    expect(consumeWorkspaceChanges().sections).toBeUndefined()
  })
  it('keeps unrelated and identical arrays stable, including source data', () => {
    const previous = emptyWorkspace()
    const next = emptyWorkspace()
    const merged = mergeWorkspace(previous, next, { sections: ['pdfAnnotations'] })
    expect(merged.cards).toBe(previous.cards)
    expect(merged.documents).toBe(previous.documents)
    expect(merged.pdfAnnotations).toBe(previous.pdfAnnotations)
    expect(merged.projects).toBe(previous.projects)
    expect(merged).not.toBe(previous)
  })
  it('does not carry sections from one project into another', () => {
    const previous = emptyWorkspace()
    const next = emptyWorkspace('project-b')
    expect(mergeWorkspace(previous, next, { sections: ['cards'] })).toBe(next)
  })
  it('refreshes only affected cards, preserving the existing order and untouched references', () => {
    recordWorkspaceCommand('move_card', { cardId: 'a' })
    recordWorkspaceCommand('update_card', { input: { cardId: 'a' } })
    recordWorkspaceCommand('set_card_excluded', { cardId: 'c' })
    recordWorkspaceCommand('batch_update_cards', { input: { cardIds: ['c', 'a'] } })
    const update = consumeWorkspaceChanges()
    expect(update).toEqual({ sections: ['cards'], cardIds: ['a', 'c'] })
    const previous = emptyWorkspace()
    previous.cards = ['a','b','c'].map((id) => ({ id, projectId: 'project-a' } as ProjectCardView))
    const next = emptyWorkspace()
    next.cards = [previous.cards[2]!, { ...previous.cards[0]!, comment: 'new' }]
    expect(isCompleteCardUpdate(next, ['a', 'c'])).toBe(true)
    expect(isCompleteCardUpdate(next, ['a', 'b'])).toBe(false)
    const merged = mergeWorkspace(previous, next, update)
    expect(merged.cards.map((card) => card.id)).toEqual(['a', 'b', 'c'])
    expect(merged.cards[0]!.comment).toBe('new')
    expect(merged.cards[1]).toBe(previous.cards[1])
    expect(consumeWorkspaceChanges().cardIds).toBeUndefined()
  })
  it('drops the partial card filter on structural or unscoped changes', () => {
    for (const command of ['create_card_from_selection', 'delete_card', 'update_research_role', 'import_database', 'update_card']) {
      recordWorkspaceCommand('move_card', { cardId: 'a' })
      recordWorkspaceCommand(command)
      expect(consumeWorkspaceChanges().cardIds).toBeUndefined()
    }
  })
})
