// Which config files a page lists. Kept apart from the editor so importing them does not load CodeMirror.

export type FileGroup = { title: string; match: (name: string) => boolean }

/** What you write about yourself: tailoring starts from these. */
export const YOUR_FILES: FileGroup[] = [
  { title: 'Master CVs', match: (n) => n.startsWith('masters/') },
  { title: 'What you want', match: (n) => n === 'preferences.md' },
]

/** Every other file: the YAML behind the forms, the cover letter template and fixed form answers. */
export const CONFIG_FILES: FileGroup[] = [
  { title: 'Config', match: (n) => ['settings.yaml', 'profile.yaml', 'employers.yaml', 'sites.yaml'].includes(n) },
  { title: 'Applying', match: (n) => n === 'cover_template.md' || n === 'answers.yaml' },
]
