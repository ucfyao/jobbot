import type { ApplyTry, GivenAnswer } from '@/api/types'

// Answers jobbot can trace to the person's own files; the rest the form agent worked out or guessed.
export const SOURCE: Record<string, string> = { rule: 'answers.yaml', config: 'profile', cover: 'cover letter', human: 'you' }

export const LONG_ANSWER = 160 // characters: from here an answer goes under its question, over the whole width

const EMPTY = /^\(?(optional[,:;]? *)?(left )?(empty|blank)\)?$/i
const FILE = /^[^/\n]+\.pdf$/i // the form tools upload only the CV and the letter
const FILE_QUESTION = /resume|résumé|\bcv\b|cover letter|attach|upload/i
// Right or wrong, these decide an application: shown even when they come from the person's files.
const KEY_QUESTION = /visa|sponsor|right to work|work (rights|permit|authori[sz]ation)|authori[sz]ed to work|citizen|clearance|salary|compensation|notice period/i

export interface SortedAnswers {
  check: GivenAnswer[] // written or guessed by the agent, the long ones first
  key: GivenAnswer[] // from the person's files, and worth a look
  rest: GivenAnswer[] // from the files, left empty, or an uploaded file
}

/** The answers of one go at a form, by how much they need the person. */
export function sortAnswers(item: Pick<ApplyTry, 'answers'>): SortedAnswers {
  const sorted: SortedAnswers = { check: [], key: [], rest: [] }
  for (const given of item.answers) {
    const answer = given.answer.trim()
    const key = KEY_QUESTION.test(given.question)
    if (given.source in SOURCE) sorted[key ? 'key' : 'rest'].push(given)
    else if (!key && (answer === '' || EMPTY.test(answer) || (FILE.test(answer) && FILE_QUESTION.test(given.question)))) sorted.rest.push(given)
    else sorted.check.push(given)
  }
  const long = (given: GivenAnswer) => Number(given.answer.length > LONG_ANSWER)
  sorted.check.sort((a, b) => long(b) - long(a))
  return sorted
}
