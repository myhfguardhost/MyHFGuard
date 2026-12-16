import { Globe, Smartphone } from "lucide-react"
import { isUnstable } from "@/lib/adminPatientAlerts"

export default function AdminSummaryPanels({ summary = [] }) {
  const count = { red: 0, yellow: 0, reminder: 0, stable: 0 }
  summary.forEach(({ alerts }) => {
    const unstable = alerts.filter(isUnstable)
    if (unstable.some((alert) => alert.level === "critical")) count.red += 1
    else if (unstable.length) count.yellow += 1
    else if (alerts.some((alert) => alert.level === "warning")) count.reminder += 1
    else count.stable += 1
  })

  const web = summary.filter(({ patientInfo }) => /^MYHFG/i.test(patientInfo?.patient?.assigned_user_id || "")).length

  const groups = [
    { label: "Red alert", value: count.red, color: "text-red-600" },
    { label: "Yellow alert", value: count.yellow, color: "text-amber-600" },
    { label: "Reminder only", value: count.reminder, color: "text-cyan-700" },
    { label: "Stable", value: count.stable, color: "text-emerald-600" },
  ]

  return (
    <section className="mb-5 grid grid-cols-2 gap-px overflow-hidden rounded-2xl border border-slate-200 bg-slate-200 shadow-sm lg:grid-cols-[1.4fr_1fr_1fr_1fr_1fr]">
      <Cell label="All patients" value={summary.length} color="text-slate-900" className="col-span-2 lg:col-span-1">
        <dl className="space-y-1.5 border-l border-slate-200 pl-5 text-sm">
          <Source icon={Smartphone} label="Mobile" value={summary.length - web} />
          <Source icon={Globe} label="Web" value={web} />
        </dl>
      </Cell>
      {groups.map((group) => (
        <Cell key={group.label} {...group} />
      ))}
    </section>
  )
}

function Cell({ label, value, color, className = "", children }) {
  return (
    <div className={`flex items-center justify-between gap-4 bg-white px-5 py-3 ${className}`}>
      <div>
        <p className="whitespace-nowrap text-sm font-semibold text-slate-800">{label}</p>
        <p className={`text-3xl font-bold tabular-nums ${color}`}>{value}</p>
      </div>
      {children}
    </div>
  )
}

function Source({ icon: Icon, label, value }) {
  return (
    <div className="flex items-center gap-2">
      <Icon className="h-4 w-4 text-slate-500" aria-hidden="true" />
      <dt className="w-12 text-slate-700">{label}</dt>
      <dd className="min-w-6 text-right font-semibold tabular-nums text-slate-900">{value}</dd>
    </div>
  )
}
