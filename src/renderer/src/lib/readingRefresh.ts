import type {
  CreatedCard, PdfAnnotation, ProjectCardView, ReadingIds, ReadingNote, WorkspaceSnapshot
} from '@shared/types'

// Only a single successful reading action uses a row-level refresh. Multiple
// mutations in one operation use the regular combined section refresh.
export type ReadingChange =
  | { kind: 'excerpt'; created: CreatedCard; documentId: string; convertedNoteId?: string }
  | { kind: 'annotation'; id: string; removed: boolean }
  | { kind: 'note'; id: string; removed: boolean }

function validId(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0
}

export function readingChange(
  command: string, args: Record<string, unknown> | undefined, result: unknown
): ReadingChange | undefined {
  const input = args?.input as Record<string, unknown> | undefined
  if (command === 'create_card_from_selection') {
    const created = result as CreatedCard | undefined
    if (!validId(created?.cardId) || !validId(created.annotationId) || !validId(input?.documentId)) return
    const note = input.sourceReadingNoteId
    if (note != null && !validId(note)) return
    return { kind: 'excerpt', created, documentId: input.documentId, convertedNoteId: note ?? undefined }
  }
  if (command === 'create_pdf_annotation' || command === 'update_pdf_annotation' || command === 'delete_pdf_annotation') {
    const removed = command === 'delete_pdf_annotation'
    const id = removed ? args?.annotationId : command === 'create_pdf_annotation' ? result : input?.annotationId
    if (validId(id)) return { kind: 'annotation', id, removed }
  }
  if (command === 'create_reading_note' || command === 'update_reading_note' || command === 'delete_reading_note') {
    const removed = command === 'delete_reading_note'
    const id = removed ? args?.noteId : command === 'create_reading_note' ? result : input?.noteId
    if (validId(id)) return { kind: 'note', id, removed }
  }
  return undefined
}

export function readingIds(change?: ReadingChange): ReadingIds | undefined {
  if (!change) return
  if (change.kind === 'excerpt') return { annotationId: change.created.annotationId }
  return change.kind === 'annotation' ? { annotationId: change.id } : { noteId: change.id }
}

// Match SQLite's default UTF-8 binary ordering even for supplementary CJK
// characters. String comparison in JS orders UTF-16 code units instead.
function compareText(a: string, b: string): number {
  if (a === b) return 0
  for (let i = 0; i < a.length && i < b.length;) {
    const x = a.codePointAt(i)!
    const y = b.codePointAt(i)!
    if (x !== y) return x - y
    i += x > 0xffff ? 2 : 1
  }
  return a.length - b.length
}

function cardOrder(a: ProjectCardView, b: ProjectCardView): number {
  return compareText(a.documentTitle, b.documentTitle) ||
    compareText(a.createdAt, b.createdAt) || compareText(a.id, b.id)
}
function annotationOrder(a: PdfAnnotation, b: PdfAnnotation): number {
  return compareText(a.documentId, b.documentId) || a.pageNumber - b.pageNumber ||
    compareText(a.createdAt, b.createdAt) || compareText(a.id, b.id)
}
function noteOrder(a: ReadingNote, b: ReadingNote): number {
  return compareText(a.documentId, b.documentId) ||
    compareText(b.createdAt, a.createdAt) || compareText(a.id, b.id)
}

function insertOrdered<T>(rows: T[], item: T, compare: (a: T, b: T) => number): T[] {
  let lo = 0
  let hi = rows.length
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2)
    if (compare(rows[mid]!, item) < 0) lo = mid + 1
    else hi = mid
  }
  const next = rows.slice()
  next.splice(lo, 0, item)
  return next
}

function refreshRow<T extends PdfAnnotation | ReadingNote>(
  rows: T[], incoming: T[], id: string, removed: boolean, projectId: string,
  compare: (a: T, b: T) => number
): T[] | null {
  const index = rows.findIndex((item) => item.id === id)
  if (removed) {
    if (incoming.length || index < 0) return null
    const next = rows.slice()
    next.splice(index, 1)
    return next
  }
  const item = incoming[0]
  if (incoming.length !== 1 || item?.id !== id || item.projectId !== projectId) return null
  if (index < 0) return insertOrdered(rows, item, compare)
  const next = rows.slice()
  next[index] = item
  return next
}

// Null means the base snapshot no longer matches the persisted change.
// The caller then reloads the complete project before displaying anything.
export function mergeReadingChange(
  previous: WorkspaceSnapshot | null, next: WorkspaceSnapshot, change: ReadingChange
): WorkspaceSnapshot | null {
  const projectId = next.currentProjectId
  if (!projectId || previous?.currentProjectId !== projectId) return null
  const project = next.projects.find((item) => item.id === projectId)
  const expectedCount = previous.cards.length + (change.kind === 'excerpt' ? 1 : 0)
  if (project?.cardCount !== expectedCount) return null
  const merged = { ...previous, projects: next.projects }
  if (change.kind === 'note') {
    const notes = refreshRow(previous.readingNotes, next.readingNotes, change.id, change.removed, projectId, noteOrder)
    return notes && { ...merged, readingNotes: notes }
  }
  const id = change.kind === 'excerpt' ? change.created.annotationId : change.id
  const marks = refreshRow(previous.pdfAnnotations, next.pdfAnnotations, id,
    change.kind === 'annotation' && change.removed, projectId, annotationOrder)
  if (!marks) return null
  merged.pdfAnnotations = marks
  if (change.kind === 'annotation') return merged

  const card = next.cards[0]
  const mark = next.pdfAnnotations[0]
  const document = previous.documents.find((item) => item.id === change.documentId)
  if (!document || next.cards.length !== 1 || card?.projectId !== projectId ||
      card.id !== change.created.cardId || card.documentId !== document.id ||
      mark?.documentId !== document.id || mark.kind !== 'highlight' || mark.pageNumber !== card.pdfPage ||
      previous.cards.some((item) => item.id === card.id)) return null
  merged.cards = insertOrdered(previous.cards, card, cardOrder)
  merged.documents = previous.documents.map((item) => item === document
    ? { ...item, cardCount: item.cardCount + 1 } : item)
  if (change.convertedNoteId) {
    const note = previous.readingNotes.find((item) => item.id === change.convertedNoteId)
    if (note?.documentId !== document.id || note.projectId !== projectId) return null
    merged.readingNotes = previous.readingNotes.filter((item) => item !== note)
  }
  return merged
}
