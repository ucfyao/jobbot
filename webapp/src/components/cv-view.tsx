import { ExternalLinkIcon, Loader2Icon, PencilIcon } from 'lucide-react'
import { useState } from 'react'
import { SectionTitle } from '@/components/section-title'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

interface Props {
  title: string
  src: string // the PDF; a new address shows a new version
  onEdit?: () => void // left out when it cannot be edited now
  editDisabled?: boolean
  actions?: React.ReactNode // between Edit and Full size
  children?: React.ReactNode // above the page
  className?: string // of the page
}

/** A CV as the PDF it makes: your own ones and those for a job look and work the same. */
export function CvView({ title, src, onEdit, editDisabled, actions, children, className }: Props) {
  const [shown, setShown] = useState('') // the address that has loaded
  return (
    <>
      <SectionTitle>
        <span className="mr-auto min-w-0 truncate text-sm font-semibold text-foreground normal-case">{title}</span>
        {onEdit && (
          <Button variant="ghost" size="sm" disabled={editDisabled} onClick={onEdit}>
            <PencilIcon /> Edit
          </Button>
        )}
        {actions}
        <Button variant="ghost" size="sm" asChild>
          <a href={src} target="_blank" rel="noreferrer">
            Full size <ExternalLinkIcon />
          </a>
        </Button>
      </SectionTitle>
      {children}
      <div className={cn('relative flex h-[70vh] w-full', className)}>
        {shown !== src && (
          <p role="status" className="absolute inset-0 flex items-center justify-center gap-2 text-sm text-muted-foreground">
            <Loader2Icon className="size-4 animate-spin motion-reduce:animate-none" /> Laying out the page…
          </p>
        )}
        <iframe key={src} title={title} src={`${src}#view=FitH&navpanes=0`} onLoad={() => setShown(src)} className={cn('w-full flex-1 rounded-lg border bg-muted', shown !== src && 'opacity-0')} />
      </div>
    </>
  )
}
