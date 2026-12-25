import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'

interface Props extends Omit<React.ComponentProps<typeof Button>, 'children'> {
  label: string // shown on hover and focus
  of?: string // of what, for a screen reader
  icon: React.ReactNode
  on?: boolean // for one that stays pressed
  danger?: boolean
  href?: string // opens in a new tab
}

/** A button that is only an icon, with its name on hover: the same everywhere in Settings. */
export function IconAction({ label, of, icon, on, danger, href, className, ...button }: Props) {
  return (
    <Tooltip disableHoverableContent>
      <TooltipTrigger asChild>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={of ? `${label}: ${of}` : label}
          aria-pressed={on}
          className={cn('text-muted-foreground pointer-coarse:size-11', on && 'bg-muted text-foreground', danger && 'hover:bg-destructive/10 hover:text-destructive', className)}
          asChild={href !== undefined}
          {...button}
        >
          {href !== undefined ? (
            <a href={href} target="_blank" rel="noreferrer">
              {icon}
            </a>
          ) : (
            icon
          )}
        </Button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  )
}
