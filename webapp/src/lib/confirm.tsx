import { useEffect, useState } from 'react'
import { ApiError } from '@/api/client'
import type { Ask } from '@/api/types'
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog'

interface Asked extends Ask {
  answer: (yes: boolean) => void
}
let show: ((asked: Asked) => void) | null = null

/** Asks the person before something is sent, lost, or changed in an account. True when they say yes. */
export const confirmed = (ask: Ask) => new Promise<boolean>((answer) => (show ? show({ ...ask, answer }) : answer(false)))

/** Saves; when the server wants a sensitive change confirmed, asks and saves again. Null: the person said no. */
export async function savedOnceConfirmed<T>(save: (confirmed: boolean) => Promise<T>): Promise<T | null> {
  try {
    return await save(false)
  } catch (error) {
    if (!(error instanceof ApiError && error.ask)) throw error
    return (await confirmed(error.ask)) ? save(true) : null
  }
}

/** The one dialog of `confirmed`. Cancel has the focus. */
export function ConfirmDialog() {
  const [asked, setAsked] = useState<Asked | null>(null)
  const [open, setOpen] = useState(false)
  useEffect(() => {
    show = (next) => {
      setAsked(next)
      setOpen(true)
    }
    return () => {
      show = null
    }
  }, [])

  function answer(yes: boolean) {
    setOpen(false)
    asked?.answer(yes)
  }

  return (
    <AlertDialog open={open} onOpenChange={(next) => !next && answer(false)}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{asked?.title}</AlertDialogTitle>
          <AlertDialogDescription>{asked?.text}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel className="pointer-coarse:h-11">Cancel</AlertDialogCancel>
          <AlertDialogAction variant="destructive" className="pointer-coarse:h-11" onClick={() => answer(true)}>
            {asked?.action}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
