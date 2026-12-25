// Which config files a page lists. Kept apart from the editor so importing them does not load CodeMirror.

export type FileGroup = { title: string; match: (name: string) => boolean }

/** Every file behind the pages, for those who would rather edit them. */
export const FILES: FileGroup[] = [
  { title: 'Config', match: (n) => ['settings.yaml', 'profile.yaml', 'employers.yaml', 'sites.yaml'].includes(n) },
  { title: 'Applying', match: (n) => n === 'cover_template.md' || n === 'answers.yaml' },
  { title: 'Master CVs', match: (n) => n.startsWith('masters/') },
  { title: 'What you want', match: (n) => n === 'preferences.md' },
]
