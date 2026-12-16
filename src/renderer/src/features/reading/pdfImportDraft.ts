export function samePdfVersion(hash?: string | null, sourceHash?: string | null): boolean {
  return !sourceHash || !hash || hash === sourceHash
}

export function metadataAfterSelection<T extends { title: string }>(
  path: string, previousPath: string | undefined, target: string | null, draft: T, empty: T
): T {
  if (target || previousPath === path) return draft
  const base = previousPath ? empty : draft
  return { ...base, title: titleAfterPdfSelection(path, target, base.title) }
}

export function titleAfterPdfSelection(
  path: string,
  targetDocumentId: string | null,
  currentTitle: string
): string {
  if (targetDocumentId) return currentTitle
  return fileName(path).replace(/\.pdf$/i, '')
}

function fileName(path: string): string {
  return path.split(/[\\/]/).pop() ?? path
}
