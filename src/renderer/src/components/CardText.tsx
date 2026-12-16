import type { ProjectCardView } from '@shared/types'

export function CardSourceLine({ card, showTitle = true }: { card: ProjectCardView; showTitle?: boolean }): React.JSX.Element {
  const author = [card.documentAuthors || '未知作者', card.documentYear].filter(Boolean).join(' · ')
  const pages = [card.printPage && `印刷 ${card.printPage}`, card.pdfPage && `PDF ${card.pdfPage}`].filter(Boolean).join(' · ')
  return (
    <span className="card-source-line" title={[`${card.documentTitle} · ${author}`, pages].filter(Boolean).join(' · ')}>
      <span>{showTitle && `${card.documentTitle} · `}{author}</span>
      {pages && <span>{pages}</span>}
    </span>
  )
}

export function CardText({ card, compact = false }: { card: ProjectCardView; compact?: boolean }): React.JSX.Element {
  return <div className={`card-text ${compact ? 'compact' : ''}`}>
    {card.comment ? <div className="card-text-thought"><span>我的笔记</span><p>{card.comment}</p></div> : null}
    <div className="card-text-quote"><span>{card.isCorrected ? '摘录 · 已校订' : '原文摘录'}</span><blockquote>{card.displayText}</blockquote></div>
  </div>
}
