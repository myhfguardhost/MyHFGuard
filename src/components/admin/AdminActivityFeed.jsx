import { Activity } from "lucide-react"
import { AdminCardBox } from "@/components/admin/AdminScrollBox"
import { patientDisplayName } from "@/lib/patientName"

export default function AdminActivityFeed({ summary = [] }) {
  const feedItems = buildFeedItems(summary)

  return (
    <AdminCardBox
      icon={Activity}
      title="Activity Feed"
      exportAll={false}
      className="xl:h-auto xl:min-h-0 xl:flex-1"
      empty={feedItems.length === 0 && "No recent user activity."}
    >
      {feedItems.map((item, index) => (
        <li key={index} className="flex items-center gap-3 rounded-xl bg-slate-50 px-4 py-3">
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium text-slate-800">{item.message}</p>
            <p className="mt-0.5 text-xs text-slate-500">{item.detail}</p>
          </div>
          <span className="whitespace-nowrap text-xs text-slate-500">{item.time}</span>
        </li>
      ))}
    </AdminCardBox>
  )
}

function buildFeedItems(summary) {
  const items = []

  summary.forEach((item) => {
    const patient = item.patientInfo?.patient || {}

    const name = patientDisplayName([patient], item.patientId)

    const s = item.summaryData?.summary || {}
    const vitals = item.vitalsData?.vitals || {}
    const waterSalt = item.waterSaltLog

    const latestWeight =
      vitals.weight?.length > 0
        ? vitals.weight[vitals.weight.length - 1]
        : null

    const latestSpo2 =
      vitals.spo2?.length > 0
        ? vitals.spo2[vitals.spo2.length - 1]
        : null

    const bpSys = s.bpSystolic
    const bpDia = s.bpDiastolic
    const hr = s.heartRate
    const steps = s.stepsToday

    if (waterSalt) {
      items.push({
        message: `${name} submitted water intake record`,
        detail: `Water intake: ${waterSalt.water_intake_ml} ml, Status: ${formatStatus(
          waterSalt.water_status
        )}`,
        time: getActivityTime(waterSalt),
        rawTime: getRawTime(waterSalt),
      })

      items.push({
        message: `${name} submitted low salt diet record`,
        detail: `Salt score: ${waterSalt.salt_score}/9, Status: ${formatStatus(
          waterSalt.salt_status
        )}`,
        time: getActivityTime(waterSalt),
        rawTime: getRawTime(waterSalt),
      })
    }

    if (latestWeight?.value) {
      items.push({
        message: `${name} submitted weight log`,
        detail: `Latest weight: ${latestWeight.value} kg`,
        time: getActivityTime(latestWeight),
        rawTime: getRawTime(latestWeight),
      })
    }

    if (bpSys && bpDia) {
      items.push({
        message: `${name} updated blood pressure reading`,
        detail: `BP ${bpSys}/${bpDia} mmHg${hr ? `, Heart Rate ${hr} bpm` : ""}`,
        time: getActivityTime(s),
        rawTime: getRawTime(s),
      })
    }

    if (latestSpo2?.avg) {
      items.push({
        message: `${name} synced SpO₂ data`,
        detail: `Latest SpO₂: ${latestSpo2.avg}%`,
        time: getActivityTime(latestSpo2),
        rawTime: getRawTime(latestSpo2),
      })
    }

    if (steps !== undefined && steps !== null) {
      items.push({
        message: `${name} synced smartband step count`,
        detail: `Today steps: ${steps}`,
        time: getActivityTime(s),
        rawTime: getRawTime(s),
      })
    }

    if (item.status === "critical") {
      items.push({
        message: `${name} triggered a critical alert`,
        detail: item.alerts?.[0]?.message || "Critical condition detected",
        time: getActivityTime(s),
        rawTime: getRawTime(s),
      })
    }
  })

  return items.sort((a, b) => {
    const timeA = a.rawTime ? new Date(a.rawTime).getTime() : 0
    const timeB = b.rawTime ? new Date(b.rawTime).getTime() : 0
    return timeB - timeA
  })

  function getRawTime(data) {
    return (
      data?.updated_at ||
      data?.created_at ||
      data?.timestamp ||
      data?.recorded_at ||
      data?.entry_date ||
      null
    )
  }

  function getActivityTime(data) {
    const time = getRawTime(data)

    if (!time) return "recently"

    const diffMs = Date.now() - new Date(time).getTime()
    const diffMin = Math.floor(diffMs / 60000)

    if (diffMin < 1) return "just now"
    if (diffMin < 60) return `${diffMin} mins ago`

    const diffHr = Math.floor(diffMin / 60)
    if (diffHr < 24) return `${diffHr} hours ago`

    const diffDay = Math.floor(diffHr / 24)
    return `${diffDay} days ago`
  }

  function formatStatus(status) {
    if (!status) return "-"
    if (status === "green") return "Within range"
    if (status === "orange") return "Slightly above range"
    if (status === "red") return "Exceeded range"
    return status
  }
}