import { englishDate, englishDateTime } from "./adminDate.js"
export function formatNumber(value, fallback = "-") {
  if (value === null || value === undefined || value === "") return fallback
  const n = Number(value)
  return Number.isNaN(n) ? fallback : n
}

export function formatDate(value) {
  if (!value) return "-"
  const d = new Date(value)
  if (Number.isNaN(d.getTime())) return String(value)
  return englishDateTime(d)
}

export function formatShortDate(value) {
  if (!value) return "-"
  const d = new Date(value)
  if (Number.isNaN(d.getTime())) return String(value)
  return englishDate(d)
}

export function getStatusBadgeClass(status) {
  if (status === "critical") {
    return "bg-red-100 text-red-700 border border-red-200"
  }

  if (status === "warning") {
    return "bg-amber-100 text-amber-700 border border-amber-200"
  }

  return "bg-emerald-100 text-emerald-700 border border-emerald-200"
}

export function getAlertCardClass(level) {
  if (level === "critical") {
    return "border-red-200 bg-red-50"
  }

  if (level === "warning") {
    return "border-amber-200 bg-amber-50"
  }

  if (level === "info") {
    return "border-blue-200 bg-blue-50"
  }

  return "border-emerald-200 bg-emerald-50"
}

/* =========================
   Daily steps check (FR-A2)
========================= */

// The low-step check starts at 4 pm Malaysia time, the same time as the patient's
// step reminder on the server. Before that the day is not over, so a low total is expected.
export const STEP_CHECK_START_HOUR_MY = 16
export const LOW_STEP_LIMIT = 3000

/** Hour of the day in Malaysia (UTC+8), whatever time zone the admin's computer uses. */
function malaysiaHour(now = new Date()) {
  return new Date(now.getTime() + 8 * 3600000).getUTCHours()
}

/**
 * Status of today's step check:
 * - "not-yet": before 4 pm, no check yet
 * - "waiting": after 4 pm, but today's step total has not reached MyHFGuard yet
 * - "low": today's total is below the limit
 * - "ok": today's total is at or above the limit
 */
export function dailyStepCheck(stepsToday, now = new Date()) {
  if (malaysiaHour(now) < STEP_CHECK_START_HOUR_MY) return "not-yet"
  if (stepsToday === null || stepsToday === undefined) return "waiting"
  return stepsToday < LOW_STEP_LIMIT ? "low" : "ok"
}

export function pickWorstStatus(alerts) {
  if (alerts.some((a) => a.level === "critical")) return "critical"
  if (alerts.some((a) => a.level === "warning")) return "warning"

  return "stable"
}

/* =========================
   Symptom helper functions
========================= */

const SYMPTOM_FIELDS = [
  ["sob_activity", "breathlessness", "shortness_of_breath"],
  ["leg_swelling", "swelling", "feet_swelling"],
  ["orthopnea", "sleeping", "sleep_flat"],
  ["cough"],
  ["abd_discomfort", "abdomen", "abdominal_discomfort"],
]

function firstNumber(row, keys) {
  for (const key of keys) {
    const value = row?.[key]
    if (value !== undefined && value !== null && value !== "") {
      const numberValue = Number(value)
      return Number.isNaN(numberValue) ? 0 : numberValue
    }
  }

  return 0
}

function symptomDateKey(row) {
  const value = row?.date || row?.logged_at || row?.time_ts || row?.created_at
  if (!value) return ""

  const text = String(value)
  if (/^\d{4}-\d{2}-\d{2}/.test(text)) {
    return text.slice(0, 10)
  }

  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ""
  return date.toISOString().slice(0, 10)
}

function todayDateKey() {
  const now = new Date()
  const local = new Date(now.getTime() - now.getTimezoneOffset() * 60000)
  return local.toISOString().slice(0, 10)
}

function daysBetween(dateA, dateB) {
  const a = new Date(`${dateA}T00:00:00`).getTime()
  const b = new Date(`${dateB}T00:00:00`).getTime()
  if (Number.isNaN(a) || Number.isNaN(b)) return 999
  return Math.round((b - a) / 86400000)
}

function countSymptomsInRange(symptom, min, max) {
  if (!symptom) return 0

  const values = SYMPTOM_FIELDS.map((keys) => firstNumber(symptom, keys))

  return values.filter((v) => v >= min && v <= max).length
}

function getDailySymptomRows(symptoms) {
  if (!Array.isArray(symptoms)) return []

  const byDate = new Map()

  for (const row of symptoms) {
    const key = symptomDateKey(row)
    if (!key) continue

    const current = byDate.get(key)
    const rowTime = new Date(row.logged_at || row.time_ts || row.created_at || key).getTime()
    const currentTime = current
      ? new Date(current.logged_at || current.time_ts || current.created_at || key).getTime()
      : -Infinity

    if (!current || (Number.isFinite(rowTime) && rowTime >= currentTime)) {
      byDate.set(key, row)
    }
  }

  return [...byDate.entries()]
    .map(([date, row]) => ({ date, row }))
    .sort((a, b) => a.date.localeCompare(b.date))
}

function hasConsecutiveSymptomDays(
  symptoms,
  min,
  max,
  minCount,
  daysRequired = 3
) {
  const dailyRows = getDailySymptomRows(symptoms)
  let streak = 0
  let previousDate = ""

  for (const item of dailyRows) {
    const count = countSymptomsInRange(item.row, min, max)
    const isNextDay = previousDate ? daysBetween(previousDate, item.date) === 1 : true

    if (count >= minCount) {
      streak = isNextDay ? streak + 1 : 1

      if (streak >= daysRequired) {
        return true
      }
    } else {
      streak = 0
    }

    previousDate = item.date
  }

  return false
}

export function buildAlerts({
  patientId,
  summaryData,
  vitalsData,
  weeklyStatus,
  symptomLogs = [],
  demoMode = false,
}) {
  const alerts = []

  const hr = formatNumber(summaryData?.summary?.heartRate, null)

  const bpSystolic = formatNumber(
    summaryData?.summary?.bpSystolic,
    null
  )

  const bpDiastolic = formatNumber(
    summaryData?.summary?.bpDiastolic,
    null
  )

  const bpPulse = formatNumber(
    summaryData?.summary?.bpPulse,
    null
  )

  const stepsToday = formatNumber(
    summaryData?.summary?.stepsToday,
    null
  )

  const latestSpo2 =
    vitalsData?.vitals?.spo2 &&
    vitalsData.vitals.spo2.length > 0
      ? formatNumber(
          vitalsData.vitals.spo2[
            vitalsData.vitals.spo2.length - 1
          ]?.avg,
          null
        )
      : null

  const weightSeries =
    vitalsData?.vitals?.weight?.map((w) => ({
      time: w.time,
      value: Number(w.value),
    })) || []

  const sortedWeights = [...weightSeries].sort(
    (a, b) => new Date(a.time).getTime() - new Date(b.time).getTime()
  )

  const latestWeight =
    weightSeries.length > 0
      ? sortedWeights[sortedWeights.length - 1].value
      : null

  /* =========================
     Demo mode
  ========================= */

  if (demoMode) {
    if (patientId === "demo-critical") {
      alerts.push({
        id: "demo-critical",
        level: "critical",
        title: "Critical BP / Pulse",
        message: "BP 182/121 mmHg, Pulse 124 bpm",
      })
    }

    if (patientId === "demo-warning") {
      alerts.push({
        id: "demo-warning",
        level: "warning",
        title: "Weight Above Baseline",
        message: "Weight increased 3.5 kg above baseline",
      })
    }
  }

  /* =========================
     BP + Pulse
  ========================= */

  if (
    bpSystolic !== null &&
    bpDiastolic !== null
  ) {
    if (
      bpSystolic >= 180 ||
      bpSystolic < 80 ||
      bpDiastolic >= 120 ||
      bpDiastolic < 50 ||
      (bpPulse !== null && (bpPulse < 50 || bpPulse > 150))
    ) {
      alerts.push({
        id: "bp-critical",
        short: `BP ${bpSystolic}/${bpDiastolic}${bpPulse !== null && (bpPulse < 50 || bpPulse > 150) ? `, pulse ${bpPulse}` : ""}`,
        level: "critical",
        title: "Critical BP / Pulse",
        message: `BP ${bpSystolic}/${bpDiastolic} mmHg${bpPulse !== null ? `, Pulse ${bpPulse} bpm` : ""}`,
      })
    } else if (
      (bpSystolic >= 140 && bpSystolic <= 179) ||
      (bpDiastolic >= 90 && bpDiastolic <= 119)
    ) {
      alerts.push({
        id: "bp-warning-high",
        short: `BP ${bpSystolic}/${bpDiastolic}`,
        level: "warning",
        title: "High Blood Pressure",
        message: `BP ${bpSystolic}/${bpDiastolic} mmHg`,
      })
    }
  }

  /* =========================
     Heart Rate
  ========================= */

  if (hr !== null) {
    if (hr < 50 || hr > 150) {
      alerts.push({
        id: "hr-critical",
        short: `Heart rate ${hr}`,
        level: "critical",
        title: "Critical Heart Rate",
        message: `Heart rate ${hr} bpm`,
      })
    } else if (hr < 60 || hr > 100) {
      alerts.push({
        id: "hr-warning",
        short: `Heart rate ${hr}`,
        level: "warning",
        title: "Heart Rate Out of Range",
        message: `Heart rate ${hr} bpm`,
      })
    }
  }

  /* =========================
     SpO2
  ========================= */

  if (latestSpo2 !== null) {
    if (latestSpo2 < 90) {
      alerts.push({
        id: "spo2-critical",
        short: `SpO₂ ${latestSpo2}%`,
        level: "critical",
        title: "Low SpO₂",
        message: `SpO₂ ${latestSpo2}%`,
      })
    } else if (latestSpo2 < 95) {
      alerts.push({
        id: "spo2-warning",
        short: `SpO₂ ${latestSpo2}%`,
        level: "warning",
        title: "Borderline SpO₂",
        message: `SpO₂ ${latestSpo2}%`,
      })
    }
  }

  /* =========================
     Weight trend
  ========================= */

  const kgDifference = (a, b) => Math.round((a - b) * 100) / 100

  if (sortedWeights.length >= 2) {
    const latest = sortedWeights[sortedWeights.length - 1].value
    const sincePrevious = kgDifference(latest, sortedWeights[sortedWeights.length - 2].value)
    const overWeek = kgDifference(latest, sortedWeights[0].value)

    if (sortedWeights.length >= 3) {
      const overThree = kgDifference(latest, sortedWeights[sortedWeights.length - 3].value)
      if (overThree >= 3) {
        alerts.push({
          id: "weight-critical-2",
          short: `Weight +${overThree.toFixed(1)} kg`,
          level: "critical",
          title: "Significant Weight Gain",
          message: `Weight increased ${overThree.toFixed(1)} kg over recent readings`,
        })
      }
    }

    if (sincePrevious >= 1.5) {
      alerts.push({
        id: "weight-warning-1",
        short: `Weight +${sincePrevious.toFixed(1)} kg`,
        level: "warning",
        title: "Rapid Weight Gain",
        message: `Weight increased ${sincePrevious.toFixed(1)} kg since previous reading`,
      })
    }

    if (overWeek >= 2) {
      alerts.push({
        id: "weight-warning-week",
        short: `Weight +${overWeek.toFixed(1)} kg in 7 days`,
        level: "warning",
        title: "Weekly Weight Gain",
        message: `Weight increased ${overWeek.toFixed(1)} kg in the latest 7 days`,
      })
    }
  }


  /* =========================
     Baseline comparison
  ========================= */

  const baselineWeight = formatNumber(
    summaryData?.summary?.baselineWeight,
    null
  )

  const baselineSystolic = formatNumber(
    summaryData?.summary?.baselineSystolic,
    null
  )

  if (
    baselineWeight !== null &&
    latestWeight !== null
  ) {
    const weightDiff =
      kgDifference(latestWeight, baselineWeight)

    if (weightDiff >= 5) {
      alerts.push({
        id: "baseline-weight-critical",
        short: `Weight ${weightDiff.toFixed(1)} kg above baseline`,
        level: "critical",
        title: "Weight Far Above Baseline",
        message: `Weight is ${weightDiff.toFixed(
          1
        )} kg above baseline`,
      })
    } else if (weightDiff >= 3) {
      alerts.push({
        id: "baseline-weight-warning",
        short: `Weight ${weightDiff.toFixed(1)} kg above baseline`,
        level: "warning",
        title: "Weight Above Baseline",
        message: `Weight is ${weightDiff.toFixed(
          1
        )} kg above baseline`,
      })
    }
  }

  if (
    baselineSystolic !== null &&
    bpSystolic !== null
  ) {
    const sysDiff =
      bpSystolic - baselineSystolic

    if (sysDiff >= 40) {
      alerts.push({
        id: "baseline-bp-warning",
        short: `Systolic BP ${sysDiff} above baseline`,
        level: "warning",
        title: "Systolic BP Above Baseline",
        message: `Systolic BP is ${sysDiff} mmHg above baseline`,
      })
    }
  }

  /* =========================
     Symptom alerts
  ========================= */

  const todayKey = todayDateKey()
  const todaySymptom = getDailySymptomRows(symptomLogs).find(
    (item) => item.date === todayKey
  )?.row

  const todayRedSymptoms = countSymptomsInRange(todaySymptom, 4, 5)

  const todayOrangeSymptoms = countSymptomsInRange(todaySymptom, 2, 3)

  const hasRedSymptomStreak =
    hasConsecutiveSymptomDays(
      symptomLogs,
      4,
      5,
      2,
      3
    )

  const hasOrangeSymptomStreak =
    hasConsecutiveSymptomDays(
      symptomLogs,
      2,
      3,
      2,
      3
    )

  if (
    todayRedSymptoms >= 3 ||
    hasRedSymptomStreak
  ) {
    alerts.push({
      id: "symptom-red-alert",
      short: todayRedSymptoms >= 3 ? `${todayRedSymptoms} severe symptoms` : "Severe symptoms for 3 days",
      level: "critical",
      title: "Critical Symptom Alert",
      message: todayRedSymptoms >= 3
        ? `${todayRedSymptoms} red-zone symptoms rated 4–5 today.`
        : "2 or more red-zone symptoms rated 4–5 were detected for 3 consecutive days.",
    })
  } else if (
    todayOrangeSymptoms >= 3 ||
    hasOrangeSymptomStreak
  ) {
    alerts.push({
      id: "symptom-warning-alert",
      short: todayOrangeSymptoms >= 3 ? `${todayOrangeSymptoms} moderate symptoms` : "Moderate symptoms for 3 days",
      level: "warning",
      title: "Symptom Warning",
      message: todayOrangeSymptoms >= 3
        ? `${todayOrangeSymptoms} orange-zone symptoms rated 2–3 today.`
        : "2 or more orange-zone symptoms rated 2–3 were detected for 3 consecutive days.",
    })
  }

  /* =========================
     Activity
  ========================= */

  // FR-A2: only warn once today's step data has arrived. A missing total is not the
  // same as a low total, because band data can arrive late.
  const stepCheck = dailyStepCheck(stepsToday)

  if (stepCheck === "low") {
    alerts.push({
      id: "steps-warning",
      short: `${stepsToday} steps today`,
      level: "warning",
      title: "Low Daily Steps",
      message: `Only ${stepsToday} steps recorded today`,
    })
  } else if (stepCheck === "waiting") {
    alerts.push({
      id: "steps-waiting",
      level: "info",
      title: "Waiting for Step Data",
      message: "Today's step total has not synced yet. The low-step check will run when it arrives.",
    })
  }

  /* =========================
     Missing logs
  ========================= */

  if (weeklyStatus) {
    const days = Object.values(weeklyStatus)

    const missingWeightDays =
      days.filter((d) => !d.has_weight).length

    const missingSymptomDays =
      days.filter((d) => !d.has_symptoms).length

    const missingVitalDays =
      days.filter((d) => d.has_bp === false).length

    if (missingVitalDays >= 2) {
      alerts.push({
        id: "missing-vitals",
        short: `Vitals ${missingVitalDays} days`,
        level: "warning",
        title: "Incomplete Vital Logs",
        message: `${missingVitalDays} days without vital log in the latest 7 days`,
      })
    }

    if (missingWeightDays >= 2) {
      alerts.push({
        id: "missing-weight",
        short: `Weight ${missingWeightDays} days`,
        level: "warning",
        title: "Incomplete Weight Logs",
        message: `${missingWeightDays} days without weight log in the latest 7 days`,
      })
    }

    const missingWaterDietDays =
      days.filter((d) => d.has_water_diet === false).length

    if (missingWaterDietDays >= 2) {
      alerts.push({
        id: "missing-water-diet",
        short: `Water & diet ${missingWaterDietDays} days`,
        level: "warning",
        title: "Incomplete Water & Diet Logs",
        message: `${missingWaterDietDays} days without water & diet log in the latest 7 days`,
      })
    }

    if (missingSymptomDays >= 2) {
      alerts.push({
        id: "missing-symptoms",
        short: `Symptoms ${missingSymptomDays} days`,
        level: "warning",
        title: "Incomplete Symptom Logs",
        message: `${missingSymptomDays} days without symptom log in the latest 7 days`,
      })
    }
  }

  /* =========================
     Stable
  ========================= */

  if (!alerts.some((alert) => alert.level === "critical" || alert.level === "warning")) {
    alerts.push({
      id: "stable",
      level: "stable",
      title: "Stable",
      message: "No major warning signs found",
    })
  }

  return alerts
}