import { supabase } from "@/lib/supabase"

// Study questionnaires: T1 after 3 months and T2 after 6 months of use.
// The count starts on the day the patient first submits Personal Information
// (profiles.profile_completed_at, set by the database).

// TODO: replace with the real Google Form link(s). T1 and T2 can use the same form or different ones.
const PLACEHOLDER_FORM = "https://docs.google.com/forms/d/1OyW7gvsiXLM9__mwBw417eecP7-ENNp0rbhPf8ZmZGA/viewform"

// Optional: the Google Form question ID that should be filled in with the patient's User ID,
// e.g. "entry.123456789" (from the form's "Get pre-filled link"). Leave empty to skip.
const USER_ID_ENTRY = ""

export type QuestionnaireStage = { id: "T1" | "T2"; months: number; url: string }

export const QUESTIONNAIRE_STAGES: QuestionnaireStage[] = [
  { id: "T1", months: 3, url: PLACEHOLDER_FORM },
  { id: "T2", months: 6, url: PLACEHOLDER_FORM },
]

export function addMonths(start: Date, months: number): Date {
  const d = new Date(start)
  const day = d.getDate()
  d.setMonth(d.getMonth() + months)
  // 31 Jan + 1 month would roll into March; keep it at the end of the month instead.
  if (d.getDate() !== day) d.setDate(0)
  return d
}

const key = (userId: string, stage: string, what: string) => `myhfguard.questionnaire.${userId}.${stage}.${what}`

export function isDone(userId: string, stage: string): boolean {
  try { return localStorage.getItem(key(userId, stage, "done")) === "1" } catch { return false }
}

export function markDone(userId: string, stage: string) {
  try { localStorage.setItem(key(userId, stage, "done"), "1") } catch { /* private mode */ }
}

/**
 * Stages this patient has submitted, from the database (table questionnaire_responses),
 * so the app, the website and every device agree. Falls back to this browser's
 * record if the table cannot be read.
 */
export async function loadDoneStages(userId: string): Promise<Set<string>> {
  const done = new Set(QUESTIONNAIRE_STAGES.filter((s) => isDone(userId, s.id)).map((s) => s.id))
  const { data, error } = await supabase.from("questionnaire_responses").select("stage").eq("user_id", userId)
  if (error) {
    console.warn("Questionnaire status not loaded:", error.message)
    return done
  }
  for (const row of data ?? []) {
    done.add(row.stage)
    markDone(userId, row.stage)
  }
  // A stage marked done in this browser before the table existed: save it now.
  const saved = new Set((data ?? []).map((row) => row.stage))
  for (const stage of done) if (!saved.has(stage)) void saveDone(userId, stage)
  return done
}

/** Records the submission in the database (and in this browser). */
export async function saveDone(userId: string, stage: string): Promise<boolean> {
  markDone(userId, stage)
  const { error } = await supabase
    .from("questionnaire_responses")
    .upsert({ user_id: userId, stage }, { onConflict: "user_id,stage", ignoreDuplicates: true })
  if (error) console.warn("Questionnaire status not saved:", error.message)
  return !error
}

/** "Remind me later": hide the popup until tomorrow. The card on the dashboard stays. */
export function snoozeUntilTomorrow(userId: string, stage: string, now = new Date()) {
  const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1)
  try { localStorage.setItem(key(userId, stage, "snooze"), String(tomorrow.getTime())) } catch { /* private mode */ }
}

export function isSnoozed(userId: string, stage: string, now = new Date()): boolean {
  try { return Number(localStorage.getItem(key(userId, stage, "snooze")) || 0) > now.getTime() } catch { return false }
}

/**
 * The questionnaire to show now, or null. Once T2 is due, a missed T1 is skipped,
 * so the patient only ever sees one questionnaire at a time.
 */
export function dueStage(start: Date, done: Set<string>, now = new Date()): QuestionnaireStage | null {
  const due = QUESTIONNAIRE_STAGES.filter((s) => addMonths(start, s.months) <= now)
  const latest = due[due.length - 1]
  return latest && !done.has(latest.id) ? latest : null
}

export function formLink(stage: QuestionnaireStage, assignedUserId: string | null): string {
  if (!USER_ID_ENTRY || !assignedUserId) return stage.url
  const sep = stage.url.includes("?") ? "&" : "?"
  return `${stage.url}${sep}usp=pp_url&${USER_ID_ENTRY}=${encodeURIComponent(assignedUserId)}`
}

/** For demos on the local dev server only: pretend the profile was submitted on this date. */
export function demoStartDate(): Date | null {
  if (!import.meta.env.DEV) return null
  try {
    const v = localStorage.getItem("myhfguard.questionnaire.demoStart")
    return v ? new Date(v) : null
  } catch { return null }
}
