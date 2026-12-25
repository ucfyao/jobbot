import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { ApiError, getConfig, saveConfigValues } from '@/api/client'
import type { ConfigView, FieldProblem, FormFile } from '@/api/types'
import { errorText } from '@/lib/format'

const PART = { 'settings.yaml': 'settings', 'employers.yaml': 'employers', 'sites.yaml': 'sites', 'profile.yaml': 'profile', 'answers.yaml': 'answers' } as const

/** `data` with the value at a dotted path replaced; what is not on the path is kept as it is. */
function withValue(data: unknown, path: string[], value: unknown): unknown {
  if (path.length === 0) return value
  const [key, ...rest] = path
  const object = (data ?? {}) as Record<string, unknown>
  return { ...object, [key]: withValue(object[key], rest, value) }
}

/**
 * The config behind the Run dialog, read again each time it opens. Every change is saved at once, alone,
 * and shown straight away; one the server refuses goes back to what it was, with the reason under its field.
 */
export function useRunConfig(open: boolean, onSaved?: () => void) {
  const [view, setView] = useState<ConfigView | null>(null)
  const [problems, setProblems] = useState<FieldProblem[]>([])
  const queue = useRef<Promise<boolean>>(Promise.resolve(true)) // saves go one after another

  const load = useCallback(async () => {
    try {
      setView(await getConfig())
    } catch (error) {
      toast.error(errorText(error))
    }
  }, [])

  useEffect(() => {
    if (!open) return
    setProblems([])
    load()
  }, [open, load])

  function save(file: FormFile, path: string, value: unknown, toFile: unknown = value): Promise<boolean> {
    setView((v) => (v ? (withValue(v, [PART[file], ...path.split('.')], value) as ConfigView) : v))
    setProblems((all) => all.filter((p) => p.loc !== path && !p.loc.startsWith(`${path}.`)))
    queue.current = queue.current.then(async () => {
      try {
        await saveConfigValues(file, { [path]: toFile })
        toast.success('Saved', { id: 'run-config', duration: 1500 })
        onSaved?.()
        if (path === 'search.where.country' || path === 'search.where') {
          // Whether Indeed has a site there is the server's answer: only that is read again, so changes still queued stay shown.
          const fresh = await getConfig().catch(() => null)
          if (fresh) setView((v) => (v ? { ...v, indeed_available: fresh.indeed_available } : v))
        }
        return true
      } catch (error) {
        if (error instanceof ApiError && error.problems.length > 0) setProblems(error.problems)
        toast.error('Not saved', { id: 'run-config', description: errorText(error) })
        await load()
        return false
      }
    })
    return queue.current
  }

  return {
    view,
    reload: load,
    save,
    /** Resolves once every change so far is saved; false when the last one was refused. */
    saved: () => queue.current,
    problemsAt: (path: string) => problems.filter((p) => p.loc === path || p.loc.startsWith(`${path}.`)).map((p) => ({ message: p.message })),
  }
}

export type RunConfig = ReturnType<typeof useRunConfig>
