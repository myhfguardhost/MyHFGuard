import { ChevronRight } from "lucide-react"
import AdminScrollBox, { AllChecked, FoldedCards } from "@/components/admin/AdminScrollBox"
import { isUnstable } from "@/lib/adminPatientAlerts"
import { useHandledAlerts } from "@/lib/handledAlerts"
import { patientDisplayName } from "@/lib/patientName"

export default function AdminWarningAlerts({ summary = [], goToPatient }) {
  const { handledAs, markHandled } = useHandledAlerts()

  const patients = summary
    .map((item) => {
      const reasons = shortReasons(item.alerts.filter(isUnstable))
      const key = [item.patientId, ...reasons.map((reason) => reason.id + reason.record.value + reason.message)].join("|")
      return { item, reasons, key, red: reasons[0]?.level === "critical", opened: Boolean(handledAs(key)) }
    })
    .filter(({ reasons }) => reasons.length > 0)

  const open = (patient) => {
    markHandled(patient.key, patient.item.patientId, "Opened")
    goToPatient(patient.item.patientId)
  }

  return (
    <div className="mb-5 grid grid-cols-1 gap-5 xl:grid-cols-2">
      <AlertList title="Red alerts" headerClass="bg-red-700 text-white" rowClass="border-red-100 bg-red-50/50 hover:border-red-300 hover:bg-red-50" patients={patients.filter((p) => p.red)} open={open} />
      <AlertList title="Yellow alerts" headerClass="bg-amber-300 text-slate-900" rowClass="border-amber-200 bg-amber-50/50 hover:border-amber-400 hover:bg-amber-50" patients={patients.filter((p) => !p.red)} open={open} />
    </div>
  )
}

function shortReasons(alerts) {
  const sorted = [...alerts].sort((a, b) => Number(b.level === "critical") - Number(a.level === "critical"))
  const firstWeight = sorted.find((alert) => alert.id.includes("weight"))
  return sorted.filter((alert) => !alert.id.includes("weight") || alert === firstWeight)
}

function AlertList({ title, headerClass, rowClass, patients, open }) {
  const waiting = patients.filter((patient) => !patient.opened)
  const opened = patients.filter((patient) => patient.opened)
  const row = (patient) => <PatientRow key={patient.item.patientId} patient={patient} open={open} rowClass={rowClass} />

  return (
    <AdminScrollBox
      title={title}
      count={patients.length}
      left={`${waiting.length} not opened`}
      headerClass={headerClass}
      empty={patients.length === 0 && "No patients."}
    >
      {waiting.length === 0 && <AllChecked>All patients here were opened.</AllChecked>}
      {waiting.map(row)}
      <FoldedCards label="Opened" count={opened.length}>{opened.map(row)}</FoldedCards>
    </AdminScrollBox>
  )
}

function PatientRow({ patient, open, rowClass }) {
  const { item, reasons, opened } = patient
  const info = item.patientInfo?.patient || {}
  const userId = String(info.assigned_user_id || "").toUpperCase()
  const name = patientDisplayName([info], userId || "Patient")
  const latest = reasons.map((reason) => recordDate(reason.record)).sort((a, b) => b - a)[0]

  return (
    <li>
      <button
        type="button"
        onClick={() => open(patient)}
        title={reasons.map((reason) => reason.message).join("\n")}
        className={`flex w-full items-center gap-3 rounded-xl border px-4 py-3 text-left transition-colors ${opened ? "border-slate-200 bg-slate-100 hover:bg-slate-200/70" : rowClass}`}
      >
        <span className="min-w-0 flex-1">
          <span className={`flex items-baseline gap-2 text-sm ${opened ? "text-slate-500" : "text-slate-900"}`}>
            <span className="truncate font-semibold">{name}</span>
            {userId && userId !== name && <span className="text-xs text-slate-500">{userId}</span>}
          </span>
          <span className="mt-0.5 block text-sm leading-relaxed text-slate-500">
            {reasons.map((reason, index) => (
              <span key={reason.id}>
                {index > 0 && " · "}
                <span className={opened ? "" : reason.level === "critical" ? "font-medium text-red-700" : "text-slate-700"}>{reason.short}</span>
              </span>
            ))}
          </span>
        </span>
        <span className="shrink-0 text-right text-xs text-slate-500">
          {latest.toLocaleDateString("en-GB", { day: "numeric", month: "short" })}
        </span>
        <ChevronRight className="h-4 w-4 shrink-0 text-slate-400" aria-hidden="true" />
      </button>
    </li>
  )
}

function recordDate(record) {
  return new Date(record.dateOnly ? `${record.value}T12:00:00` : record.value)
}
