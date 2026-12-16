const DATE = { day: "numeric", month: "short", year: "numeric" }
const TIME = { hour: "numeric", minute: "2-digit", hour12: true }

function show(value, options, fallback) {
  if (!value) return fallback
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? fallback : date.toLocaleString("en-GB", options).replace(/\b([ap])m\b/i, (text) => text.toUpperCase())
}

export function englishDate(value, fallback = "-") {
  return show(value, DATE, fallback)
}

export function englishDateTime(value, fallback = "-") {
  return show(value, { ...DATE, ...TIME }, fallback)
}
