import { useTheme } from 'next-themes'
import { cn } from '@/lib/utils'

const THEMES = [
  ['light', 'Light'],
  ['dark', 'Dark'],
  ['system', 'System'],
] as const

export function ThemeToggle({ className }: { className?: string }) {
  const { theme, setTheme } = useTheme()
  return (
    <div className={className}>
      <div id="theme-label" className="mb-1.5 text-xs font-medium text-muted-foreground">
        Theme
      </div>
      <div role="group" aria-labelledby="theme-label" className="flex max-w-60 gap-0.5 rounded-lg bg-muted p-0.5">
        {THEMES.map(([id, title]) => (
          <button
            key={id}
            type="button"
            aria-pressed={theme === id}
            onClick={() => setTheme(id)}
            className={cn(
              'flex-1 rounded-md py-1.5 pointer-coarse:min-h-11 text-xs text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
              theme === id && 'bg-background font-medium text-foreground shadow-sm',
            )}
          >
            {title}
          </button>
        ))}
      </div>
    </div>
  )
}
