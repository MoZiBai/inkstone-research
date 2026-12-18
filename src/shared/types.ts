export type SynthesisState = 'active' | 'excluded'
export type CardOriginKind = 'normal' | 'insight' | 'critique'
export type OutlinePlacement = 'before' | 'inside' | 'after'
export type PdfAnnotationKind = 'highlight' | 'underline'
export type ReadingNoteKind = 'insight' | 'critique'

export interface ProjectSummary {
  id: string
  name: string
  description: string
  color: string
  sortOrder: number
  documentCount: number
  cardCount: number
  hasContent?: boolean
  createdAt: string
  updatedAt: string
}

export interface DocumentSummary {
  sharedProjects?: string[]
  previousPdfPath?: string | null
  id: string
  title: string
  authors: string
  year: number | null
  journal: string
  volume: string
  issue: string
  pages: string
  doi: string
  publisher: string
  metadataRaw: string
  isRemoved: boolean
  filePath: string | null
  fileHash: string | null
  fileAvailable: boolean
  printPagePdfAnchor: number | null
  printPageNumberAnchor: number | null
  groupId: string | null
  sortOrder: number
  cardCount: number
  createdAt: string
  updatedAt: string
}

export interface DocumentGroup {
  id: string
  projectId: string
  parentId: string | null
  name: string
  sortOrder: number
  createdAt: string
  updatedAt: string
}

export interface SynthesisCategory {
  id: string
  projectId: string
  name: string
  color: string
  sortOrder: number
  isDefault: boolean
  createdAt: string
  updatedAt: string
}

export interface ResearchRole {
  id: string
  projectId: string
  name: string
  color: string
  sortOrder: number
  isDefault: boolean
  isArchived: boolean
  createdAt: string
  updatedAt: string
}

export interface CardSource {
  rawText: string
  cleanText: string
  locatorJson: string
  contextBefore: string
  contextAfter: string
}

export interface ProjectCardView {
  id: string
  projectId: string
  excerptId: string
  documentId: string
  documentTitle: string
  documentAuthors: string
  documentYear: number | null
  isCorrected: boolean
  displayText: string
  pdfPage: number | null
  printPage: string | null
  printPageOverride: string | null
  sourceHash: string | null
  comment: string
  originKind: CardOriginKind
  researchRoles: ResearchRole[]
  categoryId: string | null
  synthesisState: SynthesisState
  tags: string[]
  createdAt: string
  updatedAt: string
}

export interface PdfAnnotation {
  sourceHash?: string | null
  id: string
  projectId: string
  documentId: string
  kind: PdfAnnotationKind
  pageNumber: number
  color: string
  selectedText: string
  locatorJson: string
  comment: string
  createdAt: string
  updatedAt: string
}

export interface ReadingNote {
  sourceHash?: string | null
  contextBefore?: string
  contextAfter?: string
  id: string
  projectId: string
  documentId: string
  kind: ReadingNoteKind
  content: string
  selectedText: string
  pageNumber: number | null
  locatorJson: string
  createdAt: string
  updatedAt: string
}

export interface PdfRect {
  x: number
  y: number
  width: number
  height: number
}

export interface PdfLocator {
  version?: number
  page: number
  coordinateSpace?: 'page-normalized'
  rects: PdfRect[]
}

export interface OutlineNode {
  id: string
  projectId: string
  parentId: string | null
  title: string
  notes: string
  coreArgument: string
  openQuestions: string
  sortOrder: number
  createdAt: string
  updatedAt: string
}

export interface OutlineCardLink {
  id: string
  outlineNodeId: string
  projectCardId: string
  note: string
  sortOrder: number
  createdAt: string
}

export type WorkspaceSection = 'documents' | 'documentGroups' | 'categories' | 'researchRoles' | 'cards' | 'pdfAnnotations' | 'readingNotes' | 'outlineNodes' | 'outlineLinks'

export interface CreatedCard {
  cardId: string
  annotationId: string
}

export interface ReadingIds {
  annotationId?: string
  noteId?: string
}

export interface WorkspaceSnapshot {
  projects: ProjectSummary[]
  currentProjectId: string | null
  documents: DocumentSummary[]
  documentGroups: DocumentGroup[]
  categories: SynthesisCategory[]
  researchRoles: ResearchRole[]
  cards: ProjectCardView[]
  pdfAnnotations: PdfAnnotation[]
  readingNotes: ReadingNote[]
  outlineNodes: OutlineNode[]
  outlineLinks: OutlineCardLink[]
}

export interface CreateProjectInput {
  name: string
  description?: string
  color?: string
}

export interface UpdateProjectInput extends CreateProjectInput {
  projectId: string
}

export interface BibliographicMetadataInput {
  title: string
  authors?: string
  year?: number | null
  journal?: string
  volume?: string
  issue?: string
  pages?: string
  doi?: string
  publisher?: string
  metadataRaw?: string
}

export interface CreateDocumentInput extends BibliographicMetadataInput {
  projectId: string
}

export interface ImportPdfInput extends BibliographicMetadataInput {
  expectedHash?: string
  replaceHash?: string | null
  projectId: string
  sourcePath: string
  targetDocumentId?: string | null
}

export interface UpdateDocumentInput extends BibliographicMetadataInput {
  documentId: string
}

export interface UpdateDocumentPrintPageMappingInput {
  documentId: string
  pdfPageAnchor: number | null
  printPageAnchor: number | null
}

export interface RemoveDocumentInput {
  projectId: string
  documentId: string
  keepCards: boolean
}

export interface CreateDocumentGroupInput {
  projectId: string
  parentId?: string | null
  name: string
}

export interface UpdateDocumentGroupInput {
  groupId: string
  parentId?: string | null
  name: string
}

export interface MoveDocumentToGroupInput {
  projectId: string
  documentId: string
  groupId?: string | null
}

export interface PdfImportPreview {
  fileHash: string
  existingDocumentId: string | null
  existingTitle: string
  existingAuthors: string
  existingYear: number | null
  existingJournal: string
  existingDoi: string
  removed: boolean
}

export interface ImportPdfResult {
  restoredDocument: boolean
  documentId: string
  reusedManagedFile: boolean
  reusedDocument: boolean
  relinkedDocument: boolean
  hashChanged: boolean
}

export interface DatabaseImportResult {
  safetyBackupPath: string | null
  missingPdfCount: number
  sourceProjectCount: number
  sourceDocumentCount: number
  sourceCardCount: number
  sourceAnnotationCount: number
  sourceOutlineNodeCount: number
  sourceItemCount: number
  createdProjectCount: number
  mergedProjectCount: number
  addedItemCount: number
  skippedItemCount: number
  conflictItemCount: number
  backupWarning: string | null
  cleanupDeletedCount: number
  cleanupFreedBytes: number
}

export interface DatabaseImportPreview {
  optionalOutlineLinks: number
  preservedCardRelations: number
  convertedNoteCount: number
  sourceProjectCount: number
  sourceDocumentCount: number
  sourceCardCount: number
  sourceAnnotationCount: number
  sourceOutlineNodeCount: number
  sourceItemCount: number
  createdProjectCount: number
  mergedProjectCount: number
  addedItemCount: number
  skippedItemCount: number
  conflictItemCount: number
  missingPdfCount: number
}

export type BackupKind = 'auto' | 'full' | 'project'

export interface BackupRecord {
  id: string
  path: string
  kind: BackupKind
  projectId: string | null
  sizeBytes: number
  createdAt: string
  isAvailable: boolean
  managed: boolean
  restoreProblem: string | null
}

export interface BackupSettings {
  defaultDirectory: string
  customDirectory: string | null
  effectiveDirectory: string
  retentionDays: number | null
  retentionCount: number | null
  automaticIntervalMinutes: number
  lastAutomaticBackupAt: string | null
  lastAutomaticBackupResult: string | null
  directoryWarning: string | null
  lastCleanupAt: string | null
  lastCleanupResult: string | null
}

export interface BackupRuntimeStatus {
  nextBackupAt: string | null
  lastError: string | null
  running: boolean
}

export interface BackupManagerState {
  settings: BackupSettings
  records: BackupRecord[]
  totalSizeBytes: number
}

export interface BackupCleanupResult {
  deletedCount: number
  freedBytes: number
  failedCount: number
}

export interface UpdateBackupSettingsInput {
  customDirectory: string | null
  retentionDays: number | null
  retentionCount: number | null
  automaticIntervalMinutes: number
}

export interface CreateCardFromSelectionInput {
  highlightColor?: string
  projectId: string
  documentId: string
  rawText: string
  displayText: string
  pdfPage: number
  printPage?: string | null
  locatorJson: string
  contextBefore?: string
  contextAfter?: string
  comment?: string
  tags?: string[]
  sourceReadingNoteId?: string | null
}

export interface CreatePdfAnnotationInput {
  projectId: string
  documentId: string
  kind: PdfAnnotationKind
  pageNumber: number
  color: string
  selectedText?: string
  locatorJson: string
  comment?: string
}

export interface UpdatePdfAnnotationInput {
  annotationId: string
  color: string
  comment: string
}

export interface CreateReadingNoteInput {
  contextBefore?: string
  contextAfter?: string
  projectId: string
  documentId: string
  kind: ReadingNoteKind
  content: string
  selectedText?: string
  pageNumber?: number | null
  locatorJson?: string
}

export interface UpdateReadingNoteInput {
  noteId: string
  content: string
}

export interface UpdateCardInput {
  expectedUpdatedAt?: string
  cardId: string
  displayText: string
  printPageOverride?: string | null
  comment: string
  researchRoleIds: string[]
  tags: string[]
}

export interface BatchUpdateCardsInput {
  projectId: string
  cardIds: string[]
  addTags?: string[]
  removeTags?: string[]
  categoryId?: string | null
  synthesisState?: SynthesisState | null
}

export interface CreateResearchRoleInput {
  projectId: string
  name: string
  color: string
}

export interface UpdateResearchRoleInput {
  researchRoleId: string
  name: string
  color: string
}

export interface CreateCategoryInput {
  projectId: string
  name: string
  color: string
}

export interface UpdateCategoryInput {
  categoryId: string
  name: string
  color: string
}

export interface CreateOutlineNodeInput {
  projectId: string
  parentId?: string | null
  title: string
}

export interface UpdateOutlineNodeInput {
  nodeId: string
  title: string
  notes: string
  coreArgument: string
  openQuestions: string
}

export interface MoveOutlineNodeInput {
  nodeId: string
  targetNodeId: string
  placement: OutlinePlacement
}

export interface UpdateOutlineCardLinkInput {
  linkId: string
  note: string
}

export interface InkstoneApi {
  getWorkspace: (projectId?: string, sections?: WorkspaceSection[], cardIds?: string[], readingIds?: ReadingIds) => Promise<WorkspaceSnapshot>
  getCardSource: (projectId: string, cardId: string) => Promise<CardSource>
  createProject: (input: CreateProjectInput) => Promise<string>
  updateProject: (input: UpdateProjectInput) => Promise<void>
  removeProject: (projectId: string) => Promise<void>
  exportProjectDatabase: (projectId: string, destinationPath: string) => Promise<string>
  createDocument: (input: CreateDocumentInput) => Promise<string>
  updateDocument: (input: UpdateDocumentInput) => Promise<void>
  updateDocumentPrintPageMapping: (input: UpdateDocumentPrintPageMappingInput) => Promise<void>
  removeDocument: (input: RemoveDocumentInput) => Promise<void>
  restoreDocument: (projectId: string, documentId: string) => Promise<void>
  createDocumentGroup: (input: CreateDocumentGroupInput) => Promise<string>
  updateDocumentGroup: (input: UpdateDocumentGroupInput) => Promise<void>
  deleteDocumentGroup: (groupId: string) => Promise<void>
  moveDocumentToGroup: (input: MoveDocumentToGroupInput) => Promise<void>
  inspectPdfImport: (sourcePath: string, projectId: string) => Promise<PdfImportPreview>
  importPdf: (input: ImportPdfInput) => Promise<ImportPdfResult>
  exportDatabase: (destinationPath: string) => Promise<string>
  importDatabase: (sourcePath: string, restoreLinks?: boolean) => Promise<DatabaseImportResult>
  importProjectDatabase: (sourcePath: string, restoreLinks?: boolean) => Promise<DatabaseImportResult>
  previewDatabaseImport: (sourcePath: string, projectOnly: boolean) => Promise<DatabaseImportPreview>
  getBackupRuntime: () => Promise<BackupRuntimeStatus>
  getBackupManager: () => Promise<BackupManagerState>
  createBackupSnapshot: () => Promise<BackupManagerState>
  hideToTray: () => Promise<void>
  exitApplication: () => Promise<void>
  updateBackupSettings: (input: UpdateBackupSettingsInput) => Promise<BackupManagerState>
  cleanupBackups: () => Promise<BackupCleanupResult>
  deleteAutomaticBackup: (backupId: string) => Promise<void>
  revealBackup: (backupId: string) => Promise<void>
  revealBackupDirectory: () => Promise<void>
  readPdf: (documentId: string) => Promise<ArrayBuffer>
  revealPdfInFileManager: (documentId: string) => Promise<void>
  createCardFromSelection: (input: CreateCardFromSelectionInput) => Promise<CreatedCard>
  createPdfAnnotation: (input: CreatePdfAnnotationInput) => Promise<string>
  updatePdfAnnotation: (input: UpdatePdfAnnotationInput) => Promise<void>
  deletePdfAnnotation: (annotationId: string) => Promise<void>
  createReadingNote: (input: CreateReadingNoteInput) => Promise<string>
  updateReadingNote: (input: UpdateReadingNoteInput) => Promise<void>
  deleteReadingNote: (noteId: string) => Promise<void>
  updateCard: (input: UpdateCardInput) => Promise<void>
  batchUpdateCards: (input: BatchUpdateCardsInput) => Promise<number>
  createResearchRole: (input: CreateResearchRoleInput) => Promise<string>
  updateResearchRole: (input: UpdateResearchRoleInput) => Promise<void>
  setResearchRoleArchived: (researchRoleId: string, archived: boolean) => Promise<void>
  reorderResearchRoles: (projectId: string, orderedIds: string[]) => Promise<void>
  moveCard: (cardId: string, categoryId: string) => Promise<void>
  setCardExcluded: (cardId: string, excluded: boolean) => Promise<void>
  deleteCard: (cardId: string) => Promise<void>
  createCategory: (input: CreateCategoryInput) => Promise<string>
  updateCategory: (input: UpdateCategoryInput) => Promise<void>
  deleteCategory: (categoryId: string) => Promise<void>
  reorderCategories: (projectId: string, orderedIds: string[]) => Promise<void>
  createOutlineNode: (input: CreateOutlineNodeInput) => Promise<string>
  updateOutlineNode: (input: UpdateOutlineNodeInput) => Promise<void>
  moveOutlineNode: (input: MoveOutlineNodeInput) => Promise<void>
  deleteOutlineNode: (nodeId: string) => Promise<void>
  linkCardToOutline: (nodeId: string, cardId: string) => Promise<string>
  updateOutlineCardLink: (input: UpdateOutlineCardLinkInput) => Promise<void>
  removeOutlineLink: (linkId: string) => Promise<void>
  restoreOutlineLink: (link: OutlineCardLink, index: number) => Promise<void>
  moveOutlineCard: (linkId: string, direction: -1 | 1) => Promise<void>
}
