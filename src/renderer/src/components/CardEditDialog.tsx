import { useEffect, useMemo, useState } from 'react'
import type { CardSource, ProjectCardView, ResearchRole, UpdateCardInput, WorkspaceSnapshot } from '@shared/types'
import { api } from '../lib/api'
import { cardOutlineUsages } from '../lib/workspaceCollections'
import { Modal } from './Modal'
import { TagInput } from './TagInput'
import { joinTagDraft, parseTags } from '../lib/tags'

interface CardEditDialogProps {
  card: ProjectCardView
  researchRoles: ResearchRole[]
  availableTags?: string[]
  outline?: Pick<WorkspaceSnapshot, 'outlineLinks' | 'outlineNodes'>
  onSave: (input: UpdateCardInput) => Promise<void>
  onClose: () => void
  onOpenSource?: () => void
  placement?: 'center' | 'reading'
}

const originLabels: Record<ProjectCardView['originKind'], string> = {
  normal: '普通摘录',
  insight: '由灵感转换',
  critique: '由质疑转换'
}

export function CardEditDialog({
  card,
  researchRoles,
  availableTags = [],
  outline,
  onSave,
  onClose,
  onOpenSource,
  placement = 'center'
}: CardEditDialogProps): React.JSX.Element {
  const [displayText, setDisplayText] = useState(card.displayText)
  const [printPageOverride, setPrintPageOverride] = useState(card.printPageOverride ?? '')
  const [comment, setComment] = useState(card.comment)
  const [selectedRoleIds, setSelectedRoleIds] = useState<Set<string>>(
    () => new Set(card.researchRoles.map((role) => role.id))
  )
  const [tags, setTags] = useState(joinTagDraft(card.tags))

  const [saving, setSaving] = useState(false)
  const [original] = useState(card)
  const [source, setSource] = useState<CardSource | null>(null)
  const [sourceFailed, setSourceFailed] = useState(false)
  const [sourceAttempt, setSourceAttempt] = useState(0)
  useEffect(() => {
    let cancelled = false
    setSourceFailed(false)
    void api.getCardSource(original.projectId, original.id).then((result) => {
      if (!cancelled) setSource(result)
    }).catch(() => { if (!cancelled) setSourceFailed(true) })
    return () => { cancelled = true }
  }, [original, sourceAttempt])
  const isCorrected = source ? displayText !== source.rawText : original.isCorrected
  const outlineUsages = useMemo(() => outline ? cardOutlineUsages(outline, card.id) : [],
    [outline?.outlineLinks, outline?.outlineNodes, card.id])

  const visibleRoles = useMemo(
    () => researchRoles.filter((role) => !role.isArchived || selectedRoleIds.has(role.id)),
    [researchRoles, selectedRoleIds]
  )
  const hasUnsavedChanges =
    displayText !== card.displayText ||
    printPageOverride !== (card.printPageOverride ?? '') ||
    comment !== card.comment ||
    parseTags(tags).join('、') !== card.tags.join('、') ||
    Array.from(selectedRoleIds).sort().join('\u0000') !==
      card.researchRoles.map((role) => role.id).sort().join('\u0000')

  const submit = async (event: React.FormEvent): Promise<void> => {
    event.preventDefault()
    if (saving) return
    setSaving(true)
    try {
      await onSave({
        cardId: original.id, expectedUpdatedAt: original.updatedAt,
        displayText, printPageOverride, comment,
        researchRoleIds: Array.from(selectedRoleIds),
        tags: parseTags(tags)
      })
    } finally {
      setSaving(false)
    }
  }

  const toggleRole = (roleId: string): void => {
    setSelectedRoleIds((current) => {
      const next = new Set(current)
      if (next.has(roleId)) next.delete(roleId)
      else next.add(roleId)
      return next
    })
  }

  return (
    <Modal
      title="阅读卡片详情"
      subtitle={`${card.documentAuthors || '未知作者'} · ${card.documentTitle}`}
      onClose={onClose}
      width="large"
      placement={placement}
      hasUnsavedChanges={hasUnsavedChanges}
    >
      <form className="card-editor" onSubmit={submit} inert={saving}>
        <div className="card-detail-origin-row">
          <span className={`soft-pill origin-${card.originKind}`}>{originLabels[card.originKind]}</span>
          <span>PDF 第 {card.pdfPage ?? '—'} 页</span>
        </div>
        <label className="field">
          <span>我的笔记</span>
          <textarea
            disabled={saving}
            data-initial-focus
            rows={4}
            value={comment}
            onChange={(event) => setComment(event.target.value)}
            placeholder="记录这段材料为什么重要、如何使用或有哪些疑问……"
          />
        </label>
        <label className="field excerpt-text-editor">
          <span>卡片摘录文字 {isCorrected ? '· 已校订' : ''} <small>修改不会改变原始选区和 PDF 定位</small></span>
          <textarea
            required
            rows={3}
            maxLength={50_000}
            value={displayText}
            onChange={(event) => setDisplayText(event.target.value)}
          />
        </label>
        <div>
          <label className="field">
            <span>标签（可选）</span>
            <TagInput value={tags} onChange={setTags} suggestions={availableTags} />
          </label>
        </div>
        <details className="card-source-details">
          <summary>卡片用途与印刷页码（可选）</summary>
          <label className="field">
            <span>这张卡片的印刷页码 <small>留空则自动计算</small></span>
            <input
              value={printPageOverride}
              onChange={(event) => setPrintPageOverride(event.target.value)}
              placeholder={card.printPage && !card.printPageOverride ? `自动计算为 ${card.printPage}` : '例如 103 或 103a'}
            />
            <small>
              {card.printPageOverride
                ? '清空并保存后，将按文献设置自动计算。'
                : card.printPage
                  ? `当前按文献映射自动计算为第 ${card.printPage} 页。`
                  : '当前文献尚未设置印刷页映射。'}
            </small>
          </label>
        <fieldset className="research-role-picker">
          <legend>卡片用途（可多选）</legend>
          {visibleRoles.length > 0 ? (
            <div className="research-role-options">
              {visibleRoles.map((role) => (
                <label key={role.id} className={role.isArchived ? 'archived' : ''}>
                  <input
                    type="checkbox"
                    checked={selectedRoleIds.has(role.id)}
                    onChange={() => toggleRole(role.id)}
                  />
                  <i style={{ backgroundColor: role.color }} />
                  <span>{role.name}</span>
                  {role.isArchived ? <small>已归档</small> : null}
                </label>
              ))}
            </div>
          ) : (
            <p className="field-hint">可在二次整理中设置卡片用途。</p>
          )}
        </fieldset>
        </details>
        <details className="card-source-details">
          <summary>原始文字、上下文与来源信息</summary>
          {source ? <>
          <div className="original-selection-details">
            <span>未修改的 PDF 选区文字</span>
            <blockquote className="dialog-quote compact">{source.rawText}</blockquote>
          </div>
          <div className="source-context">
            <div>
              <span>前文</span>
              <p>{source.contextBefore || '暂无上下文'}</p>
            </div>
            <div>
              <span>后文</span>
              <p>{source.contextAfter || '暂无上下文'}</p>
            </div>
          </div>
          <p className="field-hint">
            {card.documentTitle} · PDF 第 {card.pdfPage ?? '—'} 页{source.locatorJson && ' · 已保存原文位置'}
          </p>
          </> : sourceFailed ? <p role="alert">原文暂时无法读取。
            <button className="button ghost compact" type="button" onClick={() => setSourceAttempt((value) => value + 1)}>重试</button>
          </p> : <p role="status">正在读取原始选区…</p>}
        </details>
        <section className="card-outline-usages">
          <h3>提纲使用位置</h3>
          {outlineUsages.length > 0 ? (
            <ul>
              {outlineUsages.map((usage) => (
                <li key={usage.linkId}>
                  <strong>{usage.nodeTitle}</strong>
                  <span>{usage.note || '尚未填写章节内使用说明'}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p>这张卡片尚未关联到写作提纲。</p>
          )}
        </section>
        <div className="modal-actions">
          {onOpenSource ? (
            <button
              className="button secondary source-dialog-action"
              type="button"
              disabled={hasUnsavedChanges}
              title={hasUnsavedChanges ? '请先保存或放弃当前修改，再打开 PDF 原文。' : undefined}
              onClick={onOpenSource}
            >
              查看 PDF 原文
            </button>
          ) : null}
          <button className="button ghost" type="button" data-modal-close>
            取消
          </button>
          <button className="button primary" type="submit" disabled={saving}>
            {saving ? '正在保存…' : '保存修改'}
          </button>
        </div>
      </form>
    </Modal>
  )
}
