import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { getBrief } from '@/api/client'
import { Card, CardContent } from '@/components/ui/card'
import { useRefreshable } from '@/hooks/useRefreshable'

export function BriefPage({ version }: { version: string }) {
  const { data } = useRefreshable(getBrief, [version])
  if (!data) return null
  return (
    <Card className="max-w-3xl">
      <CardContent>
        {data.text ? (
          <article className="prose prose-sm prose-neutral max-w-none dark:prose-invert prose-headings:font-semibold prose-h1:text-xl prose-h2:mt-6 prose-h2:text-base">
            <ReactMarkdown remarkPlugins={[remarkGfm]}>{data.text}</ReactMarkdown>
          </article>
        ) : (
          <p className="text-sm text-muted-foreground">No brief yet: one is written after each run.</p>
        )}
      </CardContent>
    </Card>
  )
}
