// Codes Intl knows that are not countries: groupings, pseudo-locales and the unknown region.
const NOT_COUNTRIES = new Set(['EU', 'EZ', 'UN', 'QO', 'XA', 'XB', 'ZZ'])
// The browser's "Hong Kong SAR China": Indeed (jobspy) knows it as "Hong Kong".
const plain = (name: string) => name.replace(/ SAR China$/, '')

let cached: string[] | null = null

/** English country names, from the browser's own list (no data shipped with jobbot), sorted. */
export function countryNames(): string[] {
  if (cached) return cached
  const names = new Intl.DisplayNames(['en'], { type: 'region' })
  const found = new Set<string>()
  for (let a = 65; a <= 90; a++) {
    for (let b = 65; b <= 90; b++) {
      const code = String.fromCharCode(a, b)
      if (NOT_COUNTRIES.has(code)) continue
      let name: string | undefined
      try {
        name = names.of(code)
      } catch {
        continue
      }
      if (name && name !== code && !/unknown/i.test(name)) found.add(plain(name))
    }
  }
  cached = [...found].sort((x, y) => x.localeCompare(y))
  return cached
}

/** The id of the <datalist> of country names, for an <Input list={COUNTRY_LIST}>. Render it once per page. */
export const COUNTRY_LIST = 'jobbot-countries'

export function CountryList() {
  return (
    <datalist id={COUNTRY_LIST}>
      {countryNames().map((name) => (
        <option key={name} value={name} />
      ))}
    </datalist>
  )
}
