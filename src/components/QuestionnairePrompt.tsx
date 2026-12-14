import { useEffect, useState } from "react"
import { useTranslation } from "react-i18next"
import { ClipboardList, ExternalLink } from "lucide-react"
import { supabase } from "@/lib/supabase"
import { Button } from "@/components/ui/button"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import {
  demoStartDate,
  dueStage,
  formLink,
  isSnoozed,
  loadDoneStages,
  saveDone,
  snoozeUntilTomorrow,
  type QuestionnaireStage,
} from "@/lib/questionnaire"

/**
 * Shows the T1 (3 months) / T2 (6 months) questionnaire on the dashboard:
 * a popup once a day until it is done, and a card that stays until it is done.
 */
export default function QuestionnairePrompt() {
  const { t } = useTranslation()
  const [userId, setUserId] = useState<string | null>(null)
  const [assignedUserId, setAssignedUserId] = useState<string | null>(null)
  const [stage, setStage] = useState<QuestionnaireStage | null>(null)
  const [open, setOpen] = useState(false)
  // After the form is opened, ask whether it was submitted.
  const [askedSubmitted, setAskedSubmitted] = useState(false)

  useEffect(() => {
    let active = true
    ;(async () => {
      const { data: session } = await supabase.auth.getSession()
      const user = session.session?.user
      if (!user) return
      const { data } = await supabase
        .from("profiles")
        .select("*")
        .eq("user_id", user.id)
        .maybeSingle()
      // profile_completed_at = the day Personal Information was first submitted
      // (server/migrations/20261214_profile_completed_at.sql). created_at is only a fallback.
      const startedAt = data?.profile_completed_at ?? data?.created_at
      if (!active || !data?.profile_completed || !startedAt) return
      const start = demoStartDate() ?? new Date(startedAt)
      const due = dueStage(start, await loadDoneStages(user.id))
      if (!active) return
      setUserId(user.id)
      setAssignedUserId(data.assigned_user_id ?? null)
      setStage(due)
      if (due && !isSnoozed(user.id, due.id)) setOpen(true)
    })()
    return () => { active = false }
  }, [])

  if (!stage || !userId) return null

  const title = t(stage.id === "T1" ? "questionnaire.titleT1" : "questionnaire.titleT2")

  const openForm = () => {
    window.open(formLink(stage, assignedUserId), "_blank", "noopener,noreferrer")
    setAskedSubmitted(true)
    setOpen(true)
  }
  const later = () => {
    snoozeUntilTomorrow(userId, stage.id)
    setAskedSubmitted(false)
    setOpen(false)
  }
  const submitted = () => {
    void saveDone(userId, stage.id)
    setOpen(false)
    setStage(null)
  }

  return (
    <>
      <Alert className="mb-8 border-violet-300 bg-violet-50 dark:border-violet-800 dark:bg-violet-950/30">
        <ClipboardList className="h-4 w-4 text-violet-700 dark:text-violet-300" />
        <AlertDescription className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <span className="text-sm md:text-base">
            <strong>{title}</strong> {t("questionnaire.cardText")}
          </span>
          <Button size="sm" onClick={openForm} className="shrink-0 bg-violet-600 text-white hover:bg-violet-700">
            <ExternalLink className="mr-1.5 h-4 w-4" />
            {t("questionnaire.fillNow")}
          </Button>
        </AlertDescription>
      </Alert>

      <Dialog open={open} onOpenChange={(next) => (next ? setOpen(true) : later())}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <div className="mx-auto mb-2 flex h-12 w-12 items-center justify-center rounded-full bg-violet-100 dark:bg-violet-900/40">
              <ClipboardList className="h-6 w-6 text-violet-700 dark:text-violet-300" />
            </div>
            <DialogTitle className="text-center">
              {askedSubmitted ? t("questionnaire.submittedQuestion") : title}
            </DialogTitle>
            <DialogDescription className="text-center">
              {askedSubmitted
                ? t("questionnaire.submittedHint")
                : t(stage.id === "T1" ? "questionnaire.textT1" : "questionnaire.textT2")}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="flex-col gap-2 sm:flex-col sm:space-x-0">
            {askedSubmitted ? (
              <>
                <Button onClick={submitted} className="w-full bg-violet-600 text-white hover:bg-violet-700">
                  {t("questionnaire.yesSubmitted")}
                </Button>
                <Button variant="outline" onClick={later} className="w-full">
                  {t("questionnaire.notYet")}
                </Button>
              </>
            ) : (
              <>
                <Button onClick={openForm} className="w-full bg-violet-600 text-white hover:bg-violet-700">
                  <ExternalLink className="mr-1.5 h-4 w-4" />
                  {t("questionnaire.fillNow")}
                </Button>
                <Button variant="outline" onClick={later} className="w-full">
                  {t("questionnaire.later")}
                </Button>
              </>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
