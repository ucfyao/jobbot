import { useEffect, useRef, useState } from 'react'
import type { ConfigView, FormFile, MissingItem } from '@/api/types'
import type { Config } from '@/hooks/useConfig'
import { BLOCK_OF } from '@/lib/config-files'
import { routing } from '@/lib/models'
import { joinPhone } from '@/lib/phone'
import { show, showIn } from '@/lib/show'
import { useUnsaved } from '@/lib/unsaved'
import { FileSection } from './as-text'
import { YourCv } from './cv-list'
import { AddAnswer, ANSWER_TO, FixedAnswers } from './fixed-answers'
import { DETAILS, firstEmpty, FROM_CV, type Contact, YourDetails } from './your-details'

// Where each fact a run needs (facts/readiness.py) is filled in on this page.
const FIELD_OF: Record<string, string> = {
  name: 'p-first_name',
  email: 'p-email',
  phone: 'p-phone',
  masters: 'your-cv',
}
export const fieldOf = (key: string): string | undefined => FIELD_OF[key]

interface Props {
  config: Config
  view: ConfigView
  missing: MissingItem[] // what a run needs and does not have yet
  at: { id: string } | null // the field or block to go to; a new object goes there again
  guide: React.ReactNode // the next step of the setup
}

/** Everything jobbot knows about the person: a block per file. */
export function AboutYou({ config, view, missing, at, guide }: Props) {
  const { profile, answers, settings, employers } = view
  const cvs = view.files.filter((f) => f.name.startsWith('masters/') && f.exists).map((f) => f.name)
  const [read, setRead] = useState<Contact | null>(null) // a CV just read, until the form below has taken its details
  useUnsaved(FROM_CV, read !== null)
  const [answer, setAnswer] = useState<number | 'new' | null>(null) // the one in its dialog
  const empty = useRef<string | undefined>(undefined) // where to start in the details
  empty.current = profile ? firstEmpty(profile) : undefined

  useEffect(() => {
    if (at?.id === BLOCK_OF['profile.yaml']) showIn(at.id, empty.current)
    else if (at) show(at.id)
  }, [at])

  const block = (file: FormFile) => ({ id: BLOCK_OF[file], file, broken: view[VALUES[file]] === null, onSaved: config.reload })
  const who = profile ? [profile.email, joinPhone(profile), profile.city, profile.region, profile.country, profile.linkedin_url, profile.github_url, profile.website_url].join('|') : ''
  const needs = new Set(missing.map((item) => item.key))

  return (
    <div className="space-y-5">
      {guide}

      {/* Run has the forms of these two; a file that does not load is put right here. */}
      {settings === null && <FileSection title="Search and run settings" {...block('settings.yaml')} />}
      {employers === null && <FileSection title="Companies you follow" {...block('employers.yaml')} />}

      <YourCv files={cvs} queries={settings?.search.queries ?? []} noPdf={settings !== null && routing(settings, 'read_your_cv').program === 'codex'} who={who} onSaved={config.reload} onContact={setRead} />

      <FileSection title="Your details" inside={(name) => name === DETAILS || name === FROM_CV} {...block('profile.yaml')}>
        {profile && <YourDetails config={config} profile={profile} needs={needs} read={read} onRead={() => setRead(null)} />}
      </FileSection>

      <FileSection title="Answers for forms" help="What jobbot answers when a form asks. The first answer that fits the question is used, top to bottom; a question with no answer here is asked of you." inside={(name) => name === 'an answer' || name.startsWith(ANSWER_TO)} action={<AddAnswer onClick={() => setAnswer('new')} />} {...block('answers.yaml')}>
        {answers && <FixedAnswers config={config} answers={answers} open={answer} onOpen={setAnswer} />}
      </FileSection>
    </div>
  )
}

// Where the config view holds the values of each file.
const VALUES = { 'profile.yaml': 'profile', 'answers.yaml': 'answers', 'settings.yaml': 'settings', 'employers.yaml': 'employers' } as const
