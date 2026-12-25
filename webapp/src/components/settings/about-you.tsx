import { useEffect, useRef, useState } from 'react'
import type { ConfigView, FormFile, MissingItem } from '@/api/types'
import type { Config } from '@/hooks/useConfig'
import { BLOCK_OF } from '@/lib/config-files'
import { show } from '@/lib/show'
import { useUnsaved } from '@/lib/unsaved'
import { FileSection } from './as-text'
import { YourCv } from './cv-list'
import { FixedAnswers, PASSWORD } from './fixed-answers'
import { TextBlock } from './text-block'
import { DETAILS, type Found, FROM_CV, whatIsNew, YourDetails } from './your-details'

// Where each fact a run needs (facts/readiness.py) is filled in on this page.
const FIELD_OF: Record<string, string> = {
  name: 'p-first_name',
  email: 'p-email',
  phone: 'p-phone',
  location: 'p-location',
  work_rights: 'p-work_rights',
  sponsorship: 'p-sponsorship',
  masters: 'your-cv',
  preferences: 'p-wants',
}
export const fieldOf = (key: string): string | undefined => FIELD_OF[key]

interface Props {
  config: Config
  view: ConfigView
  missing: MissingItem[] // what a run needs and does not have yet
  at: { id: string } | null // the field or block to go to; a new object goes there again
  onRun: () => void // where the settings of a run have their forms
}

/** Everything jobbot knows about the person: a block per file. */
export function AboutYou({ config, view, missing, at, onRun }: Props) {
  const { profile, answers, settings, employers } = view
  const cvs = view.files.filter((f) => f.name.startsWith('masters/') && f.exists).map((f) => f.name)
  const [read, setRead] = useState<Found[]>([]) // from a CV just read, not saved yet
  const latest = useRef(profile) // reading a CV takes a while: compare with the details as they are when it is done
  latest.current = profile
  useUnsaved(FROM_CV, read.length > 0)

  useEffect(() => {
    if (at) show(at.id)
  }, [at])

  const block = (file: FormFile) => ({ id: BLOCK_OF[file], file, broken: view[VALUES[file]] === null, onSaved: config.reload })
  const needs = new Set(missing.map((item) => item.key))

  return (
    <div className="space-y-5">
      {missing.length > 0 && (
        <p className="text-sm">
          <span className="text-muted-foreground">Still needed: </span>
          {missing.map((item, i) => (
            <span key={item.key}>
              {i > 0 && ', '}
              <button type="button" className="cursor-pointer rounded-sm underline underline-offset-4 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none pointer-coarse:py-2.5" onClick={() => (FIELD_OF[item.key] ? show(FIELD_OF[item.key]) : onRun())}>
                {item.label}
              </button>
            </span>
          ))}
        </p>
      )}

      {/* Run… has the forms of these two; a file that does not load is put right here. */}
      {settings === null && <FileSection title="Search and run settings" {...block('settings.yaml')} />}
      {employers === null && <FileSection title="Companies you follow" {...block('employers.yaml')} />}

      <YourCv files={cvs} queries={settings?.search.queries ?? []} onSaved={config.reload} onContact={(contact, replaced) => latest.current && setRead(whatIsNew(latest.current, contact, replaced))} />

      <FileSection title="Your details" description="The header of every CV and cover letter, and the answers on forms." inside={(name) => name === DETAILS || name === FROM_CV} {...block('profile.yaml')}>
        {profile && <YourDetails config={config} profile={profile} needs={needs} read={read} onRead={() => setRead([])} />}
      </FileSection>

      <TextBlock
        id="p-wants"
        title="The work you want"
        file="preferences.md"
        description="Every posting is scored against this."
        placeholder="In plain words: the roles and seniority you want, your field and tools, where and how you work, and what a job must not have."
        notes
        onSaved={config.reload}
      />

      <FileSection title="Answers for forms" description="A question with no answer here is asked of you." inside={(name) => name === 'an answer' || name === PASSWORD} {...block('answers.yaml')}>
        {answers && <FixedAnswers config={config} answers={answers} />}
      </FileSection>

      <TextBlock
        id="p-letter"
        title="Cover letter style"
        file="cover_template.md"
        description="Every cover letter follows this. Empty: jobbot decides."
        placeholder="How your letters should read: their structure, length and tone, and how you sign off."
        example={letterExample([profile?.first_name, profile?.last_name].filter(Boolean).join(' '))}
        onSaved={config.reload}
      />
    </div>
  )
}

const letterExample = (name: string) => `Dear Hiring Manager,

Paragraph 1: the role, and the one piece of your work closest to it.

Paragraph 2: two concrete results from your CV that match the job's main requirements.

Paragraph 3: why this company, in one or two specific sentences.

Kind regards,
${name || '[your name]'}
`

// Where the config view holds the values of each file.
const VALUES = { 'profile.yaml': 'profile', 'answers.yaml': 'answers', 'settings.yaml': 'settings', 'employers.yaml': 'employers' } as const
