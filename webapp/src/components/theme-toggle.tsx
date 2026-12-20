import { MoonIcon, SunIcon } from 'lucide-react'
import { useTheme } from 'next-themes'
import { cn } from '@/lib/utils'

export function ThemeToggle({ className }: { className?: string }) {
  const { resolvedTheme, setTheme } = useTheme()
  const dark = resolvedTheme === 'dark'
  return (
    <button
      type="button"
      onClick={() => setTheme(dark ? 'light' : 'dark')}
      className={cn(
        'flex shrink-0 cursor-pointer items-center gap-2 rounded-md px-3 py-2 text-sm whitespace-nowrap hover:bg-muted [&_svg]:size-4 [&_svg]:text-muted-foreground',
        className,
      )}
    >
      {dark ? <SunIcon /> : <MoonIcon />}
      {dark ? 'Light mode' : 'Dark mode'}
    </button>
  )
}
