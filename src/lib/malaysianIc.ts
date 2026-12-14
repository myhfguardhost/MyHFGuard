// Checks a Malaysian MyKad number (YYMMDD-PB-###G) without any network call.
// Same rules as the mobile app (util/MalaysianIc.kt). It catches typing mistakes:
// wrong length, a birth date that does not exist, a place-of-birth code that is
// never issued, or a birth date that does not match the date of birth on the form.

export type IcProblem = "EMPTY" | "LENGTH" | "BIRTH_DATE" | "PLACE_CODE" | "DOES_NOT_MATCH_BIRTH_DATE"

export type IcResult =
  | { ok: true; formatted: string; birthDates: string[] }
  | { ok: false; problem: IcProblem }

/** Place-of-birth codes that JPN issues: states (01-16, 21-59), abroad (60-68, 71-72, 74-79, 82-93, 98-99). */
function validPlaceCode(code: number): boolean {
  return (
    (code >= 1 && code <= 16) || (code >= 21 && code <= 59) || (code >= 60 && code <= 68) ||
    code === 71 || code === 72 || (code >= 74 && code <= 79) || (code >= 82 && code <= 93) ||
    code === 98 || code === 99
  )
}

function isoDate(year: number, month: number, day: number): string | null {
  const d = new Date(Date.UTC(year, month - 1, day))
  if (d.getUTCFullYear() !== year || d.getUTCMonth() !== month - 1 || d.getUTCDate() !== day) return null
  return d.toISOString().slice(0, 10)
}

/** [todayIso] and [birthDateIso] are YYYY-MM-DD. */
export function checkIc(input: string, birthDateIso: string | null, todayIso: string): IcResult {
  const compact = input.trim().replace(/[\s-]/g, "").toUpperCase()
  if (!compact) return { ok: false, problem: "EMPTY" }
  if (!/^\d{12}$/.test(compact)) return { ok: false, problem: "LENGTH" }

  const yy = Number(compact.slice(0, 2))
  const mm = Number(compact.slice(2, 4))
  const dd = Number(compact.slice(4, 6))
  // The year has only two digits, so it can be 19xx or 20xx. Keep the ones that are not in the future.
  const dates = [1900 + yy, 2000 + yy]
    .map((year) => isoDate(year, mm, dd))
    .filter((d): d is string => d !== null && d <= todayIso)
  if (dates.length === 0) return { ok: false, problem: "BIRTH_DATE" }
  if (!validPlaceCode(Number(compact.slice(6, 8)))) return { ok: false, problem: "PLACE_CODE" }
  if (birthDateIso && !dates.includes(birthDateIso)) return { ok: false, problem: "DOES_NOT_MATCH_BIRTH_DATE" }

  return { ok: true, formatted: `${compact.slice(0, 6)}-${compact.slice(6, 8)}-${compact.slice(8)}`, birthDates: dates }
}

/** The birth date to fill in from a MyKad, or null when the year could be either 19xx or 20xx. */
export function birthDateIfCertain(result: IcResult): string | null {
  return result.ok && result.birthDates.length === 1 ? result.birthDates[0] : null
}
