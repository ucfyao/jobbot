// Country calling codes are 1, 2 or 3 digits long: these are the 2-digit ones, +1 and +7 the 1-digit ones.
const TWO = /^(2[07]|3[0-469]|4[013-9]|5[1-8]|6[0-6]|8[1246]|9[0-58])/

export interface Phone {
  phone_country_code: string // "+61"
  phone: string // the number without it, and without the 0 that is dialled only inside the country
}

/** A phone number as a person writes it ("+61 412 345 678"), in the two parts the profile keeps. */
export function splitPhone(text: string): Phone {
  const typed = text.trim().replace(/^00/, '+').replace(/^\+\s+/, '+')
  if (!typed.startsWith('+')) return { phone_country_code: '', phone: typed }
  const digits = typed.replace(/\D/g, '')
  const code = digits.slice(0, /^[17]/.test(digits) ? 1 : TWO.test(digits) ? 2 : 3)
  let at = 1 // past the code, which may itself be written with spaces
  for (let seen = 0; seen < code.length; at++) if (/\d/.test(typed[at])) seen++
  const rest = typed.slice(at).replace(/^[\s.-]+/, '')
  // Italy keeps its leading 0 when called from abroad.
  return { phone_country_code: `+${code}`, phone: code === '39' ? rest : rest.replace(/^(\(0\)|0)[\s.-]*/, '') }
}

export const joinPhone = ({ phone_country_code, phone }: Phone) => [phone_country_code, phone].filter(Boolean).join(' ')
