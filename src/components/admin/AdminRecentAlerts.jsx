import { useState } from "react"
import { BellRing, Send } from "lucide-react"
import { toast } from "sonner"
import { sendPatientNotification } from "@/lib/api"
import { AdminCardBox, AlertCount, AllChecked, FoldedCards } from "@/components/admin/AdminScrollBox"
import { englishDate, englishDateTime } from "@/lib/adminDate"
import { isReminder } from "@/lib/adminPatientAlerts"
import { useHandledAlerts } from "@/lib/handledAlerts"
import { patientDisplayName } from "@/lib/patientName"

const LOG_NAMES = {
  "missing-vitals": "blood pressure",
  "missing-weight": "weight",
  "missing-water-diet": "water & diet",
  "missing-symptoms": "symptoms",
}

export default function AdminRecentAlerts({ summary = [], goToPatient }) {
  const { handledAs, markHandled } = useHandledAlerts()
  const [sending, setSending] = useState("")

  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kuala_Lumpur" })
  const rows = summary
    .map((item) => {
      const reminders = item.alerts.filter((alert) => alert.level === "warning" && isReminder(alert))
      const key = ["reminder", today, item.patientId, ...reminders.map((alert) => alert.id)].join("|")
      return { item, reminders, key, handled: handledAs(key) }
    })
    .filter(({ reminders }) => reminders.length > 0)
    .sort((a, b) => Number(Boolean(a.handled)) - Number(Boolean(b.handled)))

  const isFinished = (row) => Boolean(row.handled) && row.handled.what !== "Opened"
  const waiting = rows.filter((row) => !isFinished(row))
  const finished = rows.filter(isFinished)

  const send = async ({ item, reminders, key }) => {
    setSending(key)
    try {
      await sendPatientNotification({
        patientId: item.patientId,
        ...patientMessage(item, reminders),
        alertType: "warning",
        sourceAlertId: reminders.map((alert) => alert.id).join("-"),
      })
      markHandled(key, item.patientId, "Sent")
      toast.success("Reminder sent to the patient")
    } catch (error) {
      toast.error(error?.message || "Failed to send the reminder")
    } finally {
      setSending("")
    }
  }

  const card = (row) => {
    const { item, reminders, key, handled } = row
    const missing = reminders.filter((alert) => alert.id.startsWith("missing-"))
    const others = reminders.filter((alert) => !alert.id.startsWith("missing-"))
    const name = patientDisplayName([item.patientInfo?.patient || {}])
    return (
      <li key={item.patientId} className={`rounded-xl border px-4 py-3 ${handled ? "border-slate-200 bg-slate-100" : "border-sky-200 bg-sky-50"}`}>
        <div className="flex flex-wrap items-baseline justify-between gap-x-3">
          <p className={`min-w-0 truncate text-sm font-semibold ${handled ? "text-slate-500" : "text-slate-900"}`}>
            {name}
            {handled && (
              <span className="ml-2 text-xs font-normal text-slate-600">
                {handled.what} {new Date(handled.at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}
              </span>
            )}
          </p>
          <p className="text-xs text-slate-500">Last data update: {updateText(item.lastDataUpdate)}</p>
        </div>
        <p className={`mt-0.5 text-sm leading-relaxed ${handled ? "text-slate-500" : "text-slate-700"}`}>
          {[
            ...others.map((alert) => alert.short),
            ...(missing.length ? [`Not logged: ${missing.map((alert) => alert.short.replace(/^./, (c) => c.toLowerCase())).join(", ")}`] : []),
          ].join(" · ")}
        </p>

        <div className="mt-2 flex flex-wrap gap-2">
          {!isFinished(row) && (
            <button
              type="button"
              onClick={() => markHandled(key, item.patientId, "Done")}
              className="h-8 rounded-lg bg-slate-800 px-3 text-xs font-semibold text-white hover:bg-slate-700"
            >
              Mark as done
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              markHandled(key, item.patientId, "Opened")
              goToPatient(item.patientId)
            }}
            className="h-8 rounded-lg bg-cyan-600 px-3 text-xs font-semibold text-white hover:bg-cyan-500"
          >
            View Profile
          </button>
          {!isFinished(row) && (
            <button
              type="button"
              onClick={() => send(row)}
              disabled={Boolean(sending)}
              className="inline-flex h-8 items-center gap-1 rounded-lg bg-emerald-600 px-3 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-60"
            >
              <Send size={12} aria-hidden="true" />
              {sending === key ? "Sending..." : "Send via MyHFGuard"}
            </button>
          )}
        </div>
      </li>
    )
  }

  return (
    <AdminCardBox
      icon={BellRing}
      title="Recent Alerts"
      hint="Missing logs and low steps in the latest 7 days"
      className="h-[560px]"
      empty={rows.length === 0 && "No reminders. All patients are up to date."}
      aside={rows.length > 0 && <AlertCount value={rows.length} left={`${waiting.length} not done`} />}
    >
      {waiting.length === 0 && <AllChecked>All reminders are done for today.</AllChecked>}
      {waiting.map(card)}
      <FoldedCards label="Done" count={finished.length}>{finished.map(card)}</FoldedCards>
    </AdminCardBox>
  )
}

function updateText(update) {
  if (!update) return "none in 7 days"
  return update.dateOnly ? englishDate(`${update.value}T12:00:00`) : englishDateTime(update.value)
}

function patientMessage(item, reminders) {
  const logs = reminders.map((alert) => LOG_NAMES[alert.id]).filter(Boolean)
  const steps = item.summaryData?.summary?.stepsToday
  const lowSteps = reminders.some((alert) => alert.id === "steps-warning")
  const list = logs.length > 1 ? `${logs.slice(0, -1).join(", ")} and ${logs[logs.length - 1]}` : logs[0]
  return {
    title: logs.length ? "Reminder to log your health data" : "Daily step reminder",
    message: [
      logs.length ? `Some days this week have no record. Please log your ${list} in MyHFGuard every day.` : "",
      lowSteps ? `You have recorded ${steps} steps today.` : "",
    ].filter(Boolean).join(" "),
  }
}
