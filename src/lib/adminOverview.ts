import { supabase } from "@/lib/supabase"
import {
  adminAuthHeaders,
  getAdminPatientFullData,
  getPatients,
  serverUrl,
  type AdminPatientFullData,
  type PatientProfile,
} from "@/lib/api"


export type AdminLogs = {
  bp: any[]
  weight: any[]
  weightSamples: any[]
  symptoms: any[]
  waterSalt: any[]
}

export type AdminOverviewItem = AdminPatientFullData & {
  weeklyStatus: any
  longLogs: AdminLogs | null
}

export type AdminOverview = {
  patients: PatientProfile[]
  data: Record<string, AdminOverviewItem>
}

type LogPeriod = { startDate: string; endDate: string }

const saved = new Map<string, unknown>()
const running = new Map<string, Promise<unknown>>()
let generation = 0

export function clearAdminCache() {
  generation += 1
  saved.clear()
  running.clear()
}

supabase.auth.onAuthStateChange((event: string) => {
  if (event === "SIGNED_OUT") clearAdminCache()
})

function load<T>(key: string, request: () => Promise<T>): Promise<T> {
  const current = running.get(key) as Promise<T> | undefined
  if (current) return current
  const startedIn = generation
  const promise = request()
    .then((result) => {
      if (startedIn === generation) saved.set(key, result)
      return result
    })
    .finally(() => {
      if (running.get(key) === promise) running.delete(key)
    })
  running.set(key, promise)
  return promise
}

function todayKey() {
  const now = new Date()
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`
}

function overviewKey(period?: LogPeriod) {
  return `overview|${todayKey()}|${period ? `${period.startDate}|${period.endDate}` : ""}`
}

export function savedAdminOverview(period?: LogPeriod) {
  return saved.get(overviewKey(period)) as AdminOverview | undefined
}

export function loadAdminOverview(period?: LogPeriod): Promise<AdminOverview> {
  return load(overviewKey(period), async () => {
    const endDate = todayKey()
    const params = new URLSearchParams({ endDate })
    if (period) {
      params.set("logsStart", period.startDate)
      params.set("logsEnd", period.endDate)
    }
    const res = await fetch(`${serverUrl()}/api/admin/overview?${params}`, { headers: await adminAuthHeaders() })
    const overview = res.status === 404 ? await loadOneByOne(endDate, period) : await readOverview(res)
    saved.set("patients", overview.patients)
    return overview
  })
}

async function readOverview(res: Response): Promise<AdminOverview> {
  const body = await res.json().catch(() => ({}))
  if (res.status === 401) throw new Error("Your admin login session has expired. Sign in again.")
  if (!res.ok) throw new Error(body?.details || body?.error || "Failed to load patient data")
  return body
}

export function savedPatients() {
  return saved.get("patients") as PatientProfile[] | undefined
}

export function loadPatients(): Promise<PatientProfile[]> {
  return load("patients", async () => (await getPatients()).patients || [])
}

const ID_PREFIX = { mobile: "P", web: "MYHFG" } as const
export type LoginPlatform = keyof typeof ID_PREFIX

export function nextUserId(patients: PatientProfile[], platform: LoginPlatform) {
  const pattern = new RegExp(`^${ID_PREFIX[platform]}(\\d{3,9})$`, "i")
  const highest = patients.reduce((max, patient) => {
    const match = String(patient.assigned_user_id || "").trim().match(pattern)
    return match ? Math.max(max, Number(match[1])) : max
  }, 0)
  return `${ID_PREFIX[platform]}${String(highest + 1).padStart(3, "0")}`
}

async function loadOneByOne(endDate: string, period?: LogPeriod): Promise<AdminOverview> {
  const { patients } = await getPatients()
  const start = new Date(`${endDate}T00:00:00`)
  start.setDate(start.getDate() - 6)
  const startDate = `${start.getFullYear()}-${String(start.getMonth() + 1).padStart(2, "0")}-${String(start.getDate()).padStart(2, "0")}`
  const empty = (message: string): AdminPatientFullData => ({ patientId: "", errors: { fullData: message } })

  const rows = await Promise.all(
    patients.map(async (patient) => {
      const id = patient.patient_id
      const [full, long, weeklyStatus] = await Promise.all([
        getAdminPatientFullData(id, startDate, endDate).catch((e) => empty(e.message)),
        period ? getAdminPatientFullData(id, period.startDate, period.endDate).catch((e) => empty(e.message)) : null,
        fetch(`${serverUrl()}/patient/weekly-status?patientId=${encodeURIComponent(id)}&endDate=${endDate}`)
          .then((r) => (r.ok ? r.json() : null))
          .catch(() => null),
      ])
      const longLogs = long && {
        bp: long.vitals?.bp || [],
        weight: long.vitals?.weight || [],
        weightSamples: long.vitals?.weightSamples || [],
        symptoms: long.logs?.symptoms || [],
        waterSalt: long.logs?.waterSalt || [],
      }
      return [id, { ...full, patientId: id, patient: full.patient || patient, weeklyStatus, longLogs }] as const
    })
  )
  return { patients, data: Object.fromEntries(rows) }
}
