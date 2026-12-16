import { useState } from 'react'
import { AlertTriangle, Clock3, Download, Upload, DatabaseBackup, History, RefreshCw, FolderOpen, LoaderCircle, HardDrive, Trash2 } from 'lucide-react'
import type { BackupManagerState, BackupRecord, BackupRuntimeStatus } from '@shared/types'
import { Modal } from '../../components/Modal'
import { formatBytes, formatDateTime, fileName, backupKindLabel } from '../../lib/formatting'

interface DatabaseTransferDialogProps {
  hasProjects: boolean
  busy: boolean
  managerBusy: boolean
  manager: BackupManagerState | null
  runtime: BackupRuntimeStatus | null
  onImportBackup: (backup: BackupRecord) => void
  managerError: string | null
  onExport: () => void
  onMerge: () => void
  onImportProject: () => void
  onRefresh: () => void
  onChooseDirectory: () => void
  onResetDirectory: () => void
  onUpdateRetention: (retentionDays: number | null, retentionCount: number | null) => void
  onUpdateInterval: (automaticIntervalMinutes: number) => void
  onCreateSnapshot: () => void
  onCleanup: () => void
  onRevealDirectory: () => void
  onRevealBackup: (backupId: string) => void
  onDeleteBackup: (backup: BackupRecord) => void
  onClose: () => void
}

export function DatabaseTransferDialog({
  hasProjects,
  busy,
  managerBusy,
  manager,
  runtime,
  onImportBackup,
  managerError,
  onExport,
  onMerge,
  onImportProject,
  onRefresh,
  onChooseDirectory,
  onResetDirectory,
  onUpdateRetention,
  onUpdateInterval,
  onCreateSnapshot,
  onCleanup,
  onRevealDirectory,
  onRevealBackup,
  onDeleteBackup,
  onClose
}: DatabaseTransferDialogProps): React.JSX.Element {
  const retentionDays = manager?.settings.retentionDays ?? null
  const retentionCount = manager?.settings.retentionCount ?? null
  const automaticIntervalMinutes = manager?.settings.automaticIntervalMinutes ?? 120
  const retentionValue = retentionCount !== null
    ? `count:${retentionCount}`
    : retentionDays !== null
      ? `days:${retentionDays}`
      : 'never'

  const [recordLimit, setRecordLimit] = useState(30)
  const allBusy = busy || managerBusy || Boolean(runtime?.running)
  const availableCount = manager?.records.filter((record) => record.isAvailable && !record.restoreProblem).length ?? 0
  const unavailableCount = (manager?.records.length ?? 0) - availableCount
  const nextBackup = runtime?.running ? '正在备份…'
    : automaticIntervalMinutes === 0 ? '已关闭'
      : runtime?.nextBackupAt ? formatDateTime(runtime.nextBackupAt) : '正在读取…'
  return (
    <Modal
      title="备份与导入"
      subtitle="数据库备份不包含 PDF 文件。导入时会合并缺失记录，不会把现有修改回退到旧版本。"
      onClose={onClose}
      width="large"
    >
      <section className="backup-manager-section">
        <div className="database-transfer-options">
          <button className="button primary" type="button" disabled={!hasProjects || !manager || allBusy} onClick={onCreateSnapshot}
            title="在备份目录创建一份全库备份，按当前保留规则管理">
            <DatabaseBackup size={16} /> 立即备份
          </button>
          <button className="button secondary" type="button" disabled={!hasProjects || allBusy} onClick={onExport}
            title="自行选择导出位置，导出的文件不参与自动清理">
            <Download size={15} /> 导出全部记录
          </button>
          <button className="button secondary" type="button" disabled={allBusy} onClick={onImportProject}
            title="从单项目文件补入资料，保留已有项目">
            <Upload size={15} /> 导入单个项目
          </button>
          <button className="button secondary" type="button" disabled={allBusy} onClick={onMerge}
            title="预览备份中的项目和缺失内容，再确认是否合并">
            <HardDrive size={15} /> 导入完整备份
          </button>
        </div>
        {managerBusy ? <div className="backup-progress" role="status"><LoaderCircle className="spin" size={15} /> 正在处理备份…</div> : null}
        {managerError ? (
          <div className="backup-manager-warning" role="alert"><AlertTriangle size={16} /><span>{managerError}</span></div>
        ) : null}

        {manager ? (
          <>
            <div className="backup-control-panel">
              <div className="backup-runtime-status" role="status">
                <div>
                  <span><History size={14} /> 最近成功备份</span>
                  <strong>{manager.settings.lastAutomaticBackupAt ? formatDateTime(manager.settings.lastAutomaticBackupAt) : '尚无主动或周期备份'}</strong>
                </div>
                <div>
                  <span><Clock3 size={14} /> 下次自动备份</span>
                  <strong>{hasProjects ? nextBackup : '暂无项目'}</strong>
                </div>
              </div>
              {runtime?.lastError ? (
                <p className="backup-manager-warning" role="alert"><AlertTriangle size={15} /> 上次自动备份未完成。{runtime.lastError}</p>
              ) : null}
              <div className="backup-location-row">
                <div className="backup-location-copy">
                  <span className="backup-setting-label">备份位置</span>
                  <code title={manager.settings.effectiveDirectory}>{manager.settings.effectiveDirectory}</code>
                </div>
                <div className="backup-setting-actions">
                  <button className="button ghost compact" type="button" disabled={allBusy} onClick={onRevealDirectory}>
                    <FolderOpen size={14} /> 打开
                  </button>
                  <button className="button ghost compact" type="button" disabled={allBusy} onClick={onChooseDirectory}>
                    更换
                  </button>
                  {manager.settings.customDirectory ? (
                    <button className="button ghost compact" type="button" disabled={allBusy} onClick={onResetDirectory}>
                      恢复默认
                    </button>
                  ) : null}
                </div>
              </div>

              {manager.settings.directoryWarning ? (
                <p className="backup-manager-warning"><AlertTriangle size={14} /><span>{manager.settings.directoryWarning}</span></p>
              ) : null}

              <div className="backup-policy-row">
                <label>
                  <span>自动备份周期</span>
                  <select
                    value={String(automaticIntervalMinutes)}
                    disabled={allBusy}
                    onChange={(event) => onUpdateInterval(Number(event.target.value))}
                  >
                    <option value="0">关闭周期备份</option>
                    <option value="30">每 30 分钟</option>
                    <option value="60">每 1 小时</option>
                    <option value="120">每 2 小时（默认）</option>
                    <option value="360">每 6 小时</option>
                    <option value="720">每 12 小时</option>
                    <option value="1440">每 24 小时</option>
                  </select>
                </label>
                <label>
                  <span>保留规则</span>
                  <select
                    value={retentionValue}
                    disabled={allBusy}
                    onChange={(event) => {
                      const [mode, amount] = event.target.value.split(':')
                      onUpdateRetention(
                        mode === 'days' ? Number(amount) : null,
                        mode === 'count' ? Number(amount) : null
                      )
                    }}
                  >
                    <option value="never">不自动清理</option>
                    {retentionCount !== null && ![5, 12, 30].includes(retentionCount) && (
                      <option value={retentionValue}>保留最近 {retentionCount} 份</option>
                    )}
                    {retentionDays !== null && ![7, 30, 90].includes(retentionDays) && (
                      <option value={retentionValue}>保留最近 {retentionDays} 天</option>
                    )}
                    <option value="count:5">保留最近 5 份</option>
                    <option value="count:12">保留最近 12 份</option>
                    <option value="count:30">保留最近 30 份</option>
                    <option value="days:7">保留最近 7 天</option>
                    <option value="days:30">保留最近 30 天</option>
                    <option value="days:90">保留最近 90 天</option>
                  </select>
                </label>
                <button
                  className="button secondary small"
                  type="button"
                  disabled={allBusy || retentionValue === 'never'}
                  title={manager.settings.lastCleanupAt ? `最近清理 ${formatDateTime(manager.settings.lastCleanupAt)} ${manager.settings.lastCleanupResult ?? ''}` : '按当前保留规则清理'}
                  onClick={onCleanup}
                >
                  清理旧备份
                </button>
              </div>

              <div className="backup-policy-hint">
                <p>周期从启动时算起，收起到托盘后继续计时，退出后停止。</p>
                <p>只清理当前目录中由砚台管理的可用备份。升级前备份、单独导出和扫描发现的文件均保留。</p>
              </div>
            </div>

            <div className="backup-records-heading">
              <div>
                <h4>备份记录</h4>
                <span>{availableCount} 份可导入{unavailableCount > 0 && ` · ${unavailableCount} 份不可用`} · 共 {formatBytes(manager.totalSizeBytes)}</span>
              </div>
              <button className="icon-button" type="button" disabled={allBusy} onClick={onRefresh} title="刷新备份列表" aria-label="刷新备份列表">
                <RefreshCw className={managerBusy ? 'spin' : undefined} size={15} />
              </button>
            </div>
            <div className="backup-records-list">
              {manager.records.length === 0 ? (
                <div className="backup-empty"><HardDrive size={20} /><span>{hasProjects ? '尚无已登记备份。点击“立即备份”创建第一份。' : '创建或导入项目后即可备份。'}</span></div>
              ) : manager.records.slice(0, recordLimit).map((record) => (
                <article className={`backup-record ${record.isAvailable && !record.restoreProblem ? '' : 'unavailable'}`} key={record.id}>
                  <span className={`backup-kind backup-kind-${record.kind}`}>{backupKindLabel(record)}</span>
                  <div className="backup-record-copy">
                    <strong title={record.path}>{fileName(record.path)}</strong>
                    <small>{formatDateTime(record.createdAt)} · {formatBytes(record.sizeBytes)}</small>
                    <details className="backup-file-location"><summary>文件位置</summary><code>{record.path}</code></details>
                    {!record.isAvailable ? <em>文件已不在登记位置</em> : record.restoreProblem ? <em>{record.restoreProblem}</em> : null}
                  </div>
                  <div className="backup-record-actions">
                    <button className="button secondary compact" type="button" disabled={!record.isAvailable || !!record.restoreProblem || allBusy} onClick={() => onImportBackup(record)}>导入此备份</button>
                    <button className="button ghost compact" type="button" disabled={!record.isAvailable || allBusy} onClick={() => onRevealBackup(record.id)}>
                      <FolderOpen size={13} /> 定位
                    </button>
                    {record.kind === 'auto' && record.managed ? (
                      <button className="button ghost compact danger-text" type="button" disabled={allBusy} onClick={() => onDeleteBackup(record)}>
                        <Trash2 size={13} /> 删除
                      </button>
                    ) : null}
                  </div>
                </article>
              ))}
            </div>
            {recordLimit < manager.records.length ? <button className="button ghost" type="button" onClick={() => setRecordLimit((count) => count + 30)}>再显示 30 份备份</button> : null}
          </>
        ) : !managerBusy ? (
          <button className="button secondary" type="button" onClick={onRefresh} disabled={allBusy}><RefreshCw size={15} /> 重新读取备份记录</button>
        ) : null}
      </section>
    </Modal>
  )
}
