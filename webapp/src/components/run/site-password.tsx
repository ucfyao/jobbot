import { useState } from 'react'
import { Row } from '@/components/run/run-fields'
import { Field } from '@/components/settings/form-kit'
import { Button } from '@/components/ui/button'
import type { Config } from '@/hooks/useConfig'
import { useUnsaved } from '@/lib/unsaved'

const TITLE = 'Password for job sites'

/** What jobbot signs in with where a site needs an account. Unlike the settings around it, it has a Save button. */
export function SitePassword({ config }: { config: Config }) {
  const [typed, setTyped] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const saved = config.view?.answers?.account_password
  const changed = typed !== null && typed.trim() !== saved
  useUnsaved(TITLE, changed && !saving)
  if (saved === undefined) return null // answers.yaml does not load: Settings says so

  async function save() {
    if (saving || typed === null || !changed) return
    setSaving(true)
    if (await config.save('answers.yaml', 'account_password', typed.trim())) setTyped(null)
    setSaving(false)
  }
  return (
    <Row title={TITLE} wide help={config.help('answers.account_password')} errors={config.problemsAt('account_password')}>
      <div className="flex items-center gap-2">
        <Field id="run-password" quiet={false} label={TITLE} type="password" autoComplete="new-password" placeholder="Not set" value={typed ?? saved} onChange={setTyped} onEnter={() => void save()} onEscape={typed !== null ? () => setTyped(null) : undefined} />
        {changed && (
          <>
            <Button variant="ghost" disabled={saving} onClick={() => setTyped(null)}>
              Cancel
            </Button>
            <Button disabled={saving} onClick={() => void save()}>
              Save
            </Button>
          </>
        )}
      </div>
    </Row>
  )
}
