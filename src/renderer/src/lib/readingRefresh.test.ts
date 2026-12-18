import { beforeEach, describe, expect, it } from 'vitest'
import type { DocumentSummary, PdfAnnotation, ProjectCardView, ProjectSummary, ReadingNote, WorkspaceSnapshot } from '@shared/types'
import { mergeReadingChange, readingIds, type ReadingChange } from './readingRefresh'
import { consumeWorkspaceChanges, recordWorkspaceCommand } from './workspaceRefresh'

const card = (id: string, documentTitle = '书') => ({
  id, documentTitle, projectId: 'p', documentId: 'd', pdfPage: 5, createdAt: '2026-01-01'
} as ProjectCardView)
const mark = (id: string, pageNumber = 5) => ({
  id, pageNumber, projectId: 'p', documentId: 'd', createdAt: '2026-01-01', kind: 'highlight'
} as PdfAnnotation)
const note = (id: string, createdAt = '2026-01-01') => ({
  id, createdAt, documentId: 'd', projectId: 'p'
} as ReadingNote)
const workspace = (count: number): WorkspaceSnapshot => ({
  currentProjectId: 'p', projects: [{ id: 'p', cardCount: count } as ProjectSummary],
  cards: [], pdfAnnotations: [], readingNotes: [], outlineLinks: [], outlineNodes: [],
  documents: [], documentGroups: [], categories: [], researchRoles: []
})
function sample() {
  const previous = workspace(3)
  previous.cards = [card('a', '书'), card('c', '书'), { ...card('d', '𠀀'), documentId: 'other' }]
  previous.documents = [{ id: 'd', cardCount: 2 }, { id: 'other', cardCount: 1 }] as DocumentSummary[]
  previous.pdfAnnotations = [mark('a', 1), mark('c', 9)]
  previous.readingNotes = [note('unrelated'), note('original')]
  const next = workspace(4)
  next.cards = [card('b')]
  next.pdfAnnotations = [mark('b')]
  const change: ReadingChange = {
    kind: 'excerpt', documentId: 'd', created: { cardId: 'b', annotationId: 'b' }
  }
  return { previous, next, change }
}

beforeEach(() => { consumeWorkspaceChanges() })

describe('incremental reading updates', () => {
  it('limits a single successful conversion to the new card and its actual highlight', () => {
    const { previous, next, change } = sample()
    previous.pdfAnnotations.splice(1, 0, mark('b'))
    next.pdfAnnotations[0]!.comment = '我手写的批注'
    recordWorkspaceCommand('create_card_from_selection', {
      input: { documentId: 'd', sourceReadingNoteId: 'original' }
    }, change.created)
    const refresh = consumeWorkspaceChanges()
    expect(refresh.sections).toEqual(['cards', 'pdfAnnotations'])
    expect(refresh.cardIds).toEqual(['b'])
    expect(readingIds(refresh.reading)).toEqual({ annotationId: 'b' })
    const result = mergeReadingChange(previous, next, refresh.reading!)!
    expect(result.cards.map((item) => item.id)).toEqual(['a', 'b', 'c', 'd'])
    expect(result.cards[0]).toBe(previous.cards[0])
    expect(result.documents.map((item) => item.cardCount)).toEqual([3, 1])
    expect(result.documents[1]).toBe(previous.documents[1])
    expect(result.projects[0]!.cardCount).toBe(4)
    expect(result.readingNotes.map((item) => item.id)).toEqual(['unrelated'])
    expect(result.pdfAnnotations).toHaveLength(3)
    expect(result.pdfAnnotations[1]!.comment).toBe('我手写的批注')
    expect(previous.cards).toHaveLength(3)
    expect(previous.documents[0]!.cardCount).toBe(2)
    expect(previous.readingNotes).toHaveLength(2)
    expect(consumeWorkspaceChanges().reading).toBeUndefined()
  })

  it('keeps the SQLite order for titles outside the BMP and for page numbers, without replacing notes', () => {
    const { previous, next, change } = sample()
    next.cards[0]!.documentTitle = '﨑'
    const result = mergeReadingChange(previous, next, change)!
    expect(result.cards.map((item) => item.id)).toEqual(['a', 'c', 'b', 'd'])
    expect(result.pdfAnnotations.map((item) => item.pageNumber)).toEqual([1, 5, 9])
    expect(result.readingNotes).toBe(previous.readingNotes)
  })

  it('requests a full refresh for stale counts, wrong sources, missing rows or a different project', () => {
    const { previous, next, change } = sample()
    const invalid = [
      { ...next, currentProjectId: 'other' }, { ...next, projects: previous.projects },
      { ...next, cards: [] }, { ...next, cards: [card('unexpected')] },
      { ...next, cards: [{ ...card('b'), documentId: 'other' }] },
      { ...next, cards: [{ ...card('b'), projectId: 'other' }] },
      { ...next, pdfAnnotations: [] }, { ...next, pdfAnnotations: [mark('b', 2)] }
    ]
    for (const data of invalid) expect(mergeReadingChange(previous, data, change)).toBeNull()
    expect(mergeReadingChange(previous, next, { ...change, convertedNoteId: 'unknown' })).toBeNull()
    expect(mergeReadingChange(null, next, change)).toBeNull()
  })

  it('combines separate commands using complete affected sections and keeps imports unfiltered', () => {
    recordWorkspaceCommand('create_pdf_annotation', undefined, 'a')
    recordWorkspaceCommand('update_pdf_annotation', { input: { annotationId: 'b' } })
    const combined = consumeWorkspaceChanges()
    expect(combined.reading).toBeUndefined()
    expect(combined.sections).toEqual(['pdfAnnotations'])
    recordWorkspaceCommand('create_reading_note', undefined, 'n')
    recordWorkspaceCommand('import_project_database')
    const imported = consumeWorkspaceChanges()
    expect(imported.sections).toBeUndefined()
    expect(imported.reading).toBeUndefined()
    recordWorkspaceCommand('create_card_from_selection', { input: { documentId: 'd' } }, 'missing-annotation-id')
    expect(consumeWorkspaceChanges().sections).toEqual(['cards', 'documents', 'pdfAnnotations', 'readingNotes'])
  })

  it('merges one note in reverse chronological order, edits it and verifies deletion', () => {
    const { previous } = sample()
    const next = workspace(3)
    next.readingNotes = [note('new', '2026-03-01')]
    recordWorkspaceCommand('create_reading_note', {}, 'new')
    const change = consumeWorkspaceChanges().reading!
    expect(readingIds(change)).toEqual({ noteId: 'new' })
    const added = mergeReadingChange(previous, next, change)!
    expect(added.readingNotes[0]?.id).toBe('new')
    next.readingNotes = [{ ...next.readingNotes[0]!, content: '已修改' }]
    recordWorkspaceCommand('update_reading_note', { input: { noteId: 'new' } })
    const edited = mergeReadingChange(added, next, consumeWorkspaceChanges().reading!)!
    expect(edited.readingNotes[0]!.content).toBe('已修改')
    expect(edited.readingNotes).toHaveLength(3)
    recordWorkspaceCommand('delete_reading_note', { noteId: 'new' })
    const removed = consumeWorkspaceChanges().reading!
    expect(mergeReadingChange(edited, next, removed)).toBeNull()
    expect(mergeReadingChange(edited, workspace(3), removed)!.readingNotes).toEqual(previous.readingNotes)
  })

  it('retains other annotations and drops the deleted highlight without touching cards', () => {
    const { previous } = sample()
    recordWorkspaceCommand('delete_pdf_annotation', { annotationId: 'a' })
    const change = consumeWorkspaceChanges().reading!
    const result = mergeReadingChange(previous, workspace(3), change)!
    expect(result.pdfAnnotations).toEqual([previous.pdfAnnotations[1]])
    expect(result.cards).toBe(previous.cards)
    expect(result.documents).toBe(previous.documents)
  })
})
