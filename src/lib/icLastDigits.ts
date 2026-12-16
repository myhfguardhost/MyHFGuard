export const IC_LAST_DIGITS = /^\d{4}$/

export function icLastDigits(ic: string | null | undefined): string {
  const last = String(ic || "").replace(/[\s-]/g, "").slice(-4)
  return IC_LAST_DIGITS.test(last) ? last : ""
}
