import { describe, expect, it } from 'vitest'
import { titleAfterPdfSelection, metadataAfterSelection, samePdfVersion } from './pdfImportDraft'

it('clears previous bibliographic fields on file changes but preserves catalogued metadata', () => {
  const old = { title: '第一篇', authors: '甲', doi: '10.1000/a', year: '2023' }
  const empty = { title: '', authors: '', doi: '', year: '' }
  expect(metadataAfterSelection('第二篇.pdf', '第一篇.pdf', null, old, empty)).toEqual({ ...empty, title: '第二篇' })
  expect(metadataAfterSelection('第二篇.pdf', '第一篇.pdf', 'doc', old, empty)).toEqual(old)
  expect(metadataAfterSelection('第一篇.pdf', '第一篇.pdf', null, old, empty)).toEqual(old)
  expect(samePdfVersion('current', 'previous')).toBe(false)
  expect(samePdfVersion('current', 'current')).toBe(true)
})

describe('PDF import title', () => {
  it('refreshes the automatic title every time a different new PDF is selected', () => {
    const first = titleAfterPdfSelection('D:\\Downloads\\第一篇文章.pdf', null, '')
    const second = titleAfterPdfSelection('D:\\Downloads\\第二篇文章.pdf', null, first)

    expect(first).toBe('第一篇文章')
    expect(second).toBe('第二篇文章')
  })

  it('keeps the catalogued title when connecting a PDF to an existing document', () => {
    expect(
      titleAfterPdfSelection('D:\\Downloads\\下载文件名.pdf', 'existing-document', '手工登记的标题')
    ).toBe('手工登记的标题')
  })
})
