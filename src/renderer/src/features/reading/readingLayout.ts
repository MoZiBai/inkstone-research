export interface ReadingPanelWidths {
  documents: number
  inspector: number
}

export type ReadingPanel = keyof ReadingPanelWidths
type HiddenPanels = Partial<Record<ReadingPanel, boolean>>

export const DEFAULT_READING_PANEL_WIDTHS: ReadingPanelWidths = {
  documents: 240,
  inspector: 250
}

export const READING_PANEL_LIMITS = {
  documents: { min: 180, max: 520 },
  inspector: { min: 210, max: 520 },
  pdfMin: 360,
  handleTotal: 14
} as const

export function normalizeReadingPanelWidths(value: unknown): ReadingPanelWidths {
  if (!value || typeof value !== 'object') return { ...DEFAULT_READING_PANEL_WIDTHS }
  const candidate = value as Partial<ReadingPanelWidths>
  return {
    documents: clampNumber(
      candidate.documents,
      READING_PANEL_LIMITS.documents.min,
      READING_PANEL_LIMITS.documents.max,
      DEFAULT_READING_PANEL_WIDTHS.documents
    ),
    inspector: clampNumber(
      candidate.inspector,
      READING_PANEL_LIMITS.inspector.min,
      READING_PANEL_LIMITS.inspector.max,
      DEFAULT_READING_PANEL_WIDTHS.inspector
    )
  }
}

export function fitReadingPanelWidths(
  value: ReadingPanelWidths,
  layoutWidth: number,
  hidden: HiddenPanels = {}
): ReadingPanelWidths {
  const normalized = normalizeReadingPanelWidths(value)
  if (!Number.isFinite(layoutWidth) || layoutWidth <= 0) return normalized
  if (hidden.documents || hidden.inspector) {
    if (hidden.documents && hidden.inspector) return normalized
    const visible = hidden.documents ? 'inspector' : 'documents'
    const remaining = layoutWidth - READING_PANEL_LIMITS.pdfMin - (hidden.documents ? 48 + 14 : 7)
    return {
      ...normalized,
      [visible]: Math.max(READING_PANEL_LIMITS[visible].min, Math.min(normalized[visible], remaining))
    }
  }

  const minimumFixed =
    READING_PANEL_LIMITS.documents.min + READING_PANEL_LIMITS.inspector.min
  const availableFixed = Math.max(
    minimumFixed,
    layoutWidth - READING_PANEL_LIMITS.pdfMin - READING_PANEL_LIMITS.handleTotal
  )
  const currentFixed = normalized.documents + normalized.inspector
  if (currentFixed <= availableFixed) return normalized

  const overflow = currentFixed - availableFixed
  const documentCapacity = normalized.documents - READING_PANEL_LIMITS.documents.min
  const inspectorCapacity = normalized.inspector - READING_PANEL_LIMITS.inspector.min
  const totalCapacity = documentCapacity + inspectorCapacity
  if (totalCapacity <= 0) return normalized

  const documentReduction = Math.min(
    documentCapacity,
    overflow * (documentCapacity / totalCapacity)
  )
  const inspectorReduction = Math.min(inspectorCapacity, overflow - documentReduction)
  return {
    documents: Math.round(normalized.documents - documentReduction),
    inspector: Math.min(Math.round(normalized.inspector - inspectorReduction), Math.floor(availableFixed) - Math.round(normalized.documents - documentReduction))
  }
}

export function resizeReadingPanel(
  value: ReadingPanelWidths,
  panel: ReadingPanel,
  pointerX: number,
  bounds: { left: number; right: number },
  hidden: HiddenPanels = {}
): ReadingPanelWidths {
  const layoutWidth = Math.max(0, bounds.right - bounds.left)
  if (hidden[panel]) return value
  const fitted = fitReadingPanelWidths(value, layoutWidth, hidden)
  const otherWidth = panel === 'documents'
    ? (hidden.inspector ? 0 : fitted.inspector)
    : (hidden.documents ? 48 : fitted.documents)
  const handles = hidden.inspector ? 7 : READING_PANEL_LIMITS.handleTotal
  const available = Math.floor(layoutWidth - otherWidth - READING_PANEL_LIMITS.pdfMin - handles)
  const { min, max } = READING_PANEL_LIMITS[panel]
  const requested = panel === 'documents' ? pointerX - bounds.left : bounds.right - pointerX
  const width = Math.round(clamp(requested, min, Math.max(min, Math.min(max, available))))
  return width === fitted[panel] ? value : { ...value, [panel]: width }
}

export function adjustReadingPanel(
  value: ReadingPanelWidths,
  panel: ReadingPanel,
  delta: number,
  layoutWidth: number,
  hidden: HiddenPanels = {}
): ReadingPanelWidths {
  const width = fitReadingPanelWidths(value, layoutWidth, hidden)[panel] + delta
  return resizeReadingPanel(value, panel, panel === 'documents' ? width : layoutWidth - width, { left: 0, right: layoutWidth }, hidden)
}

function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.round(clamp(value, min, max))
    : fallback
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}
