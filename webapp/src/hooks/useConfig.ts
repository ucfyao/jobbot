import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { ApiError, getConfig, saveConfigValues, undoConfigSave } from '@/api/client'
import type { ConfigView, FieldProblem, FormFile } from '@/api/types'
import { savedOnceConfirmed } from '@/lib/confirm'
import { errorText } from '@/lib/format'

const PART = { 'settings.yaml': 'settings', 'employers.yaml': 'employers', 'profile.yaml': 'profile', 'answers.yaml': 'answers' } as const

/** `data` with the value at a dotted path replaced; what is not on the path is kept as it is. */
function withValue(data: unknown, path: string[], value: unknown): unknown {
  if (path.length === 0) return value
  const [key, ...rest] = path
  const object = (data ?? {}) as Record<string, unknown>
  return { ...object, [key]: withValue(object[key], rest, value) }
}

const inside = (loc: string, path: string) => loc === path || loc.startsWith(`${path}.`)

/** "Saved", with a way back. One toast at a time: only the latest save of a file can be taken back. */
export function savedToast(file: string, after: () => void) {
  async function undo() {
    try {
      if (await savedOnceConfirmed((confirmed) => undoConfigSave(file, confirmed))) toast.success('Undone', { id: 'config', duration: 2000, action: null })
    } catch (error) {
      toast.error('Not undone', { id: 'config', description: errorText(error), action: null })
    }
    after()
  }
  toast.success('Saved', { id: 'config', description: undefined, duration: 6000, action: { label: 'Undo', onClick: () => void undo() } })
}

/**
 * The config files as the forms show them, read again each time `active` turns true. What a form
 * saves is written in one go and shown straight away, with an Undo; one the server refuses goes back to what it was, with
 * the reason under its field.
 */
export function useConfig(active: boolean, onSaved?: () => void) {
  const [view, setView] = useState<ConfigView | null>(null)
  const [problems, setProblems] = useState<FieldProblem[]>([])
  const queue = useRef<Promise<boolean>>(Promise.resolve(true)) // saves go one after another
  const told = useRef(onSaved)
  told.current = onSaved

  const load = useCallback(async () => {
    try {
      setView(await getConfig())
    } catch (error) {
      toast.error(errorText(error))
    }
  }, [])

  const changed = useCallback(() => {
    void load()
    told.current?.()
  }, [load])

  useEffect(() => {
    if (!active) return
    setProblems([])
    void load()
  }, [active, load])

  /** Saves values by path ("gate.match_threshold") in one write. False when they were refused. */
  function saveAll(file: FormFile, values: Record<string, unknown>, toFile = values): Promise<boolean> {
    const paths = Object.keys(values)
    setView((v) => paths.reduce((next, path) => next && (withValue(next, [PART[file], ...path.split('.')], values[path]) as ConfigView), v))
    setProblems((all) => all.filter((p) => !paths.some((path) => inside(p.loc, path))))
    queue.current = queue.current.then(async () => {
      try {
        const result = await savedOnceConfirmed((confirmed) => saveConfigValues(file, toFile, confirmed))
        if (result === null) {
          await load() // the person said no: back to what it was, with nothing left to save
          return true
        }
        savedToast(file, changed)
        for (const warning of result.warnings) toast.warning(warning)
        told.current?.()
        if (paths.some((path) => path.endsWith('country'))) {
          // Whether Indeed has a site there is the server's answer: only that is read again, so changes still queued stay shown.
          const fresh = await getConfig().catch(() => null)
          if (fresh) setView((v) => (v ? { ...v, indeed_available: fresh.indeed_available } : v))
        }
        return true
      } catch (error) {
        await load()
        if (error instanceof ApiError && error.problems.length > 0) setProblems(error.problems)
        toast.error('Not saved', { id: 'config', description: errorText(error), action: null })
        return false
      }
    })
    return queue.current
  }

  return {
    view,
    reload: changed,
    saveAll,
    save: (file: FormFile, path: string, value: unknown, toFile: unknown = value) => saveAll(file, { [path]: value }, { [path]: toFile }),
    /** Resolves once every change so far is saved; false when the last one was refused. */
    saved: () => queue.current,
    problemsAt: (path: string) => problems.filter((p) => inside(p.loc, path)).map((p) => ({ message: p.message })),
    /** What a setting is for, by file and path: "settings.gate.match_threshold". */
    help: (path: string) => view?.help[path],
  }
}

export type Config = ReturnType<typeof useConfig>
