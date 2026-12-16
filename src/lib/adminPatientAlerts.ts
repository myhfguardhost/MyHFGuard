import { buildAlerts } from "@/lib/adminAlertUtils"
import type { AdminOverviewItem } from "@/lib/adminOverview"


export type PatientAlert = {
  id: string
  level: "critical" | "warning" | "info" | "stable"
  title: string
  message: string
  short?: string
}

const numberOrNull = (value: any) => {
  const n = Number(value)
  return value !== null && value !== undefined && Number.isFinite(n) && n > 0 ? n : null
}

export function patientAlerts(patientId: string, item: Partial<AdminOverviewItem> | undefined): PatientAlert[] {
  const vitals = item?.vitals || {}
  const summary = item?.summary || {}
  const samples = vitals.weightSamples || []
  const weight = samples.length
    ? samples.map((row) => ({ time: row.time_ts, value: numberOrNull(row.kg) }))
    : (vitals.weight || []).map((row) => ({ time: row.date, value: numberOrNull(row.kg_avg) }))

  return buildAlerts({
    patientId,
    summaryData: {
      summary: {
        ...summary,
        heartRate: numberOrNull(summary.heartRate),
        bpSystolic: numberOrNull(summary.bpSystolic),
        bpDiastolic: numberOrNull(summary.bpDiastolic),
        bpPulse: numberOrNull(summary.bpPulse),
        baselineWeight: numberOrNull(item?.profile?.dry_weight),
        baselineSystolic: numberOrNull(item?.profile?.systolic_bp),
      },
    },
    vitalsData: {
      vitals: {
        spo2: (vitals.spo2 || [])
          .map((row) => ({ time: row.date, avg: Math.round(Number(row.spo2_avg) || 0) }))
          .filter((row) => row.avg > 0),
        weight: weight.filter((row) => row.value !== null),
      },
    },
    weeklyStatus: item?.weeklyStatus,
    symptomLogs: item?.logs?.symptoms || [],
    demoMode: false,
  }) as PatientAlert[]
}

export function isReminder(alert: { id: string }) {
  return alert.id.startsWith("missing-") || alert.id.startsWith("steps-")
}

type AlertRecordTime = {
  value: string
  dateOnly: boolean
  label: "Latest record" | "Status checked"
}

type DateCandidate = {
  value: string
  dateOnly: boolean
  timestamp: number
}

function toDateCandidate(value: any): DateCandidate | null {
  if (!value) return null

  const text = String(value).trim()
  if (!text) return null

  const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(text)
  const parsed = new Date(dateOnly ? `${text}T12:00:00` : text)
  const timestamp = parsed.getTime()

  if (Number.isNaN(timestamp)) return null

  return { value: text, dateOnly, timestamp }
}

function newestCandidate(candidates: Array<DateCandidate | null>) {
  return candidates
    .filter((candidate): candidate is DateCandidate => Boolean(candidate))
    .sort((a, b) => b.timestamp - a.timestamp)[0] || null
}

function latestRowTime(rows: any[], getValue: (row: any) => any) {
  if (!Array.isArray(rows)) return null
  return newestCandidate(rows.map((row) => toDateCandidate(getValue(row))))
}

export function getAlertRecordTime(
  fullData: any,
  alertId: string,
  evaluatedAt: string
): AlertRecordTime {
  const vitals = fullData?.vitals || {}
  const logs = fullData?.logs || {}

  const latestHr = latestRowTime(vitals.hr || [], (row) => row.date)
  const latestSpo2 = latestRowTime(vitals.spo2 || [], (row) => row.date)
  const latestSteps = latestRowTime(vitals.steps || [], (row) => row.date)
  const latestBp = latestRowTime(vitals.bp || [], (row) => {
    const date = row.reading_date || row.date
    if (!date) return row.created_at || row.time_ts
    return row.reading_time ? `${date}T${row.reading_time}` : date
  })
  const latestWeight = newestCandidate([
    latestRowTime(vitals.weight || [], (row) => row.date || row.created_at),
    latestRowTime(
      vitals.weightSamples || [],
      (row) => row.time_ts || row.created_at || row.date
    ),
  ])
  const latestSymptom = latestRowTime(
    logs.symptoms || [],
    (row) => row.logged_at || row.time_ts || row.created_at || row.date
  )

  const latestOverall = newestCandidate([
    latestHr,
    latestSpo2,
    latestSteps,
    latestBp,
    latestWeight,
    latestSymptom,
  ])

  let selected: DateCandidate | null = null

  if (alertId.startsWith("bp-") || alertId.startsWith("baseline-bp")) {
    selected = latestBp
  } else if (alertId.startsWith("hr-")) {
    selected = latestHr
  } else if (alertId.startsWith("spo2-")) {
    selected = latestSpo2
  } else if (
    alertId.startsWith("weight-") ||
    alertId.startsWith("baseline-weight")
  ) {
    selected = latestWeight
  } else if (alertId.startsWith("symptom-")) {
    selected = latestSymptom
  } else if (alertId === "steps-warning") {
    selected = latestSteps
  }

  if (alertId.startsWith("missing-")) {
    return {
      value: evaluatedAt,
      dateOnly: false,
      label: "Status checked",
    }
  }

  const resolved = selected || latestOverall || toDateCandidate(evaluatedAt)!

  return {
    value: resolved.value,
    dateOnly: resolved.dateOnly,
    label: "Latest record",
  }
}

export function getLastDataUpdate(item: any): { value: string; dateOnly: boolean } | null {
  const vitals = item?.vitals || {}
  const logs = item?.logs || {}
  const savedAt = (row: any) => row.updated_at || row.created_at
  const newest = newestCandidate([
    toDateCandidate(item?.summary?.lastSyncTs),
    ...[vitals.hr, vitals.spo2, vitals.steps, vitals.weight].map((rows) => latestRowTime(rows || [], (row) => savedAt(row) || row.date)),
    latestRowTime(vitals.weightSamples || [], (row) => savedAt(row) || row.time_ts),
    latestRowTime(vitals.bp || [], (row) => savedAt(row) || (row.reading_time ? `${row.reading_date}T${row.reading_time}` : row.reading_date)),
    latestRowTime(logs.symptoms || [], (row) => savedAt(row) || row.logged_at || row.date),
    latestRowTime(logs.waterSalt || [], (row) => savedAt(row) || row.entry_date),
  ])
  return newest && { value: newest.value, dateOnly: newest.dateOnly }
}

export function isUnstable(alert: PatientAlert) {
  return (alert.level === "critical" || alert.level === "warning") && !isReminder(alert)
}
