import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { getBrief } from '../api/client'
import { useRefreshable } from '../hooks/useRefreshable'

export function BriefPage({ version }: { version: string }) {
  const { data } = useRefreshable(getBrief, [version])
  if (!data) return null
  if (!data.text) return <div className="empty-state">No brief yet: it is written after each run.</div>
  return (
    <article className="card markdown">
      <ReactMarkdown remarkPlugins={[remarkGfm]}>{data.text}</ReactMarkdown>
    </article>
  )
}
