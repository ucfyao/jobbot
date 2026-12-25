import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { cn } from '@/lib/utils'

/** Markdown laid out for reading. Single line breaks are kept; notes in <!-- --> are left out. */
export function Markdown({ text, className }: { text: string; className?: string }) {
  return (
    <div className={cn('prose prose-sm prose-neutral max-w-none min-w-0 wrap-anywhere text-foreground/90 dark:prose-invert prose-code:before:content-none prose-code:after:content-none [&_li]:my-0.5 [&_p]:whitespace-pre-line [&>:first-child]:mt-0 [&>:last-child]:mb-0', className)}>
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={{ a: ({ href, children }) => <a href={href} target="_blank" rel="noreferrer">{children}</a> }}>
        {text.replace(/<!--[\s\S]*?-->/g, '')}
      </ReactMarkdown>
    </div>
  )
}
