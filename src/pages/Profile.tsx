import { useEffect, useMemo, useState, type ChangeEvent } from "react"
import { useNavigate } from "react-router-dom"
import {
  User,
  HeartPulse,
  Pill,
  Coins,
  Save,
  Lock,
  RefreshCw,
  CalendarDays,
  ChevronDown,
} from "lucide-react"
import { useTranslation } from "react-i18next"
import { ms as msLocale } from "date-fns/locale"
import { Calendar } from "@/components/ui/calendar"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { ageFrom, malaysiaTodayIso } from "@/components/admin/PatientProfileEditor"
import { birthDateIfCertain, checkIc, type IcProblem } from "@/lib/malaysianIc"


import { supabase } from "@/lib/supabase"
import { getUserCoins } from "@/lib/coinService"

// After the profile is locked, show only the last 4 digits of the IC, e.g. ******-**-5678.
function maskIc(ic: string): string {
  const text = (ic || "").trim()
  const digits = text.replace(/[\s-]/g, "")
  if (/^\d{12}$/.test(digits)) return "******-**-" + digits.slice(-4)
  return "*".repeat(Math.max(text.length - 4, 0)) + text.slice(-4)
}


type FieldKey = "fullName" | "dateOfBirth" | "ic" | "systolicBP" | "diastolicBP" | "heartRate" | "dryWeight" | "height"

const IC_MESSAGE: Record<IcProblem, string> = {
  EMPTY: "profile.err.icEmpty",
  LENGTH: "profile.err.icLength",
  BIRTH_DATE: "profile.err.icBirthDate",
  PLACE_CODE: "profile.err.icPlaceCode",
  DOES_NOT_MATCH_BIRTH_DATE: "profile.err.icMismatch",
}

/** Same checks as the mobile app. Returns the first field to fix and the text key of its message. */
function findProblem(form: ProfileForm): [FieldKey, string] | null {
  const age = ageFrom(form.dateOfBirth)
  const sys = /^\d+$/.test(form.systolicBP) ? Number(form.systolicBP) : NaN
  const dia = /^\d+$/.test(form.diastolicBP) ? Number(form.diastolicBP) : NaN
  const hr = /^\d+$/.test(form.heartRate) ? Number(form.heartRate) : NaN
  const weight = form.dryWeight.trim() ? Number(form.dryWeight) : NaN
  const height = form.height.trim() ? Number(form.height) : NaN
  if (form.fullName.trim().length < 2) return ["fullName", "profile.err.name"]
  if (!form.dateOfBirth) return ["dateOfBirth", "profile.err.dobEmpty"]
  if (age === null || age < 1 || age > 120) return ["dateOfBirth", "profile.err.dobRange"]
  const ic = checkIc(form.ic, form.dateOfBirth, malaysiaTodayIso())
  if ("problem" in ic) return ["ic", IC_MESSAGE[ic.problem]]
  if (!(sys >= 60 && sys <= 250)) return ["systolicBP", "profile.err.sys"]
  if (!(dia >= 30 && dia <= 150)) return ["diastolicBP", "profile.err.dia"]
  if (sys <= dia) return ["diastolicBP", "profile.err.sysAboveDia"]
  if (!(hr >= 30 && hr <= 220)) return ["heartRate", "profile.err.heartRate"]
  if (!(weight >= 20 && weight <= 300)) return ["dryWeight", "profile.err.dryWeight"]
  if (!(height >= 100 && height <= 250)) return ["height", "profile.err.height"]
  return null
}

/** YYYY-MM-DD <-> a local Date at midnight, so the calendar never shifts a day. */
function isoToDate(iso: string): Date | undefined {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return undefined
  const [y, m, d] = iso.split("-").map(Number)
  return new Date(y, m - 1, d)
}
function dateToIso(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`
}

type ProfileForm = {
  fullName: string
  dateOfBirth: string
  /** Older profiles only saved the age. */
  savedAge: string
  ic: string
  systolicBP: string
  diastolicBP: string
  heartRate: string
  dryWeight: string
  height: string
  currentMedication: string
  language: "BM" | "BI"
  coins: number
}


const Profile = () => {
  const navigate = useNavigate()
  const { t, i18n } = useTranslation()


  const getCurrentProfileLanguage = (): "BM" | "BI" => {
    return i18n.language === "ms" ? "BM" : "BI"
  }


  const [form, setForm] = useState<ProfileForm>({
    fullName: "",
    dateOfBirth: "",
    savedAge: "",
    ic: "",
    systolicBP: "",
    diastolicBP: "",
    heartRate: "",
    dryWeight: "",
    height: "",
    currentMedication: "",
    language: getCurrentProfileLanguage(),
    coins: 0,
  })




  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [refreshingCoins, setRefreshingCoins] = useState(false)
  const [isLocked, setIsLocked] = useState(false)
  const [fieldProblem, setFieldProblem] = useState<[FieldKey, string] | null>(null)
  const [calendarOpen, setCalendarOpen] = useState(false)
  const errorFor = (key: FieldKey) => (fieldProblem && fieldProblem[0] === key ? t(fieldProblem[1]) : null)




  const bmi = useMemo(() => {
    const weight = parseFloat(form.dryWeight)
    const heightCm = parseFloat(form.height)




    if (!weight || !heightCm) return ""




    const heightM = heightCm / 100
    const result = weight / (heightM * heightM)




    return result.toFixed(2) // 2 decimal places
  }, [form.dryWeight, form.height])




  useEffect(() => {
    loadProfile()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])




  useEffect(() => {
    setForm((prev) => ({
      ...prev,
      language: getCurrentProfileLanguage(),
    }))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [i18n.language])




  const loadProfile = async () => {
    try {
      setLoading(true)




      const { data: sessionData } = await supabase.auth.getSession()
      const user = sessionData.session?.user




      if (!user) {
        setLoading(false)
        return
      }




      const { data, error } = await supabase
        .from("profiles")
        .select("*")
        .eq("user_id", user.id)
        .maybeSingle()




      if (error) {
        console.error("Load profile error:", error)
        setLoading(false)
        return
      }




      if (data) {
        setForm({
          fullName: data.full_name || "",
          dateOfBirth: (data.date_of_birth || "").slice(0, 10),
          savedAge: data.age?.toString() || "",
          ic: data.ic || "",
          systolicBP: data.systolic_bp?.toString() || "",
          diastolicBP: data.diastolic_bp?.toString() || "",
          heartRate: data.heart_rate?.toString() || "",
          dryWeight: data.dry_weight?.toString() || "",
          height: data.height?.toString() || "",
          currentMedication: data.current_medication || "",
          language: getCurrentProfileLanguage(),
          coins: data.coins || 0,
        })




        setIsLocked(!!data.baseline_locked)




        if (data.profile_completed) {
          localStorage.setItem("profileCompleted", "true")
        }
      }
    } catch (err) {
      console.error("Unexpected profile load error:", err)
    } finally {
      setLoading(false)
    }
  }




  const refreshCoins = async () => {
    try {
      setRefreshingCoins(true)
      const latestCoins = await getUserCoins()




      setForm((prev) => ({
        ...prev,
        coins: latestCoins,
      }))
    } catch (error) {
      console.error("Refresh coins error:", error)
      alert(t("coin.failedToRefreshCoins"))
    } finally {
      setRefreshingCoins(false)
    }
  }




  const handleChange = (
    e: ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>
  ) => {
    const { name } = e.target
    let { value } = e.target
    // Same typing limits as the app: whole numbers for BP and pulse, decimals for weight and height.
    if (name === "systolicBP" || name === "diastolicBP" || name === "heartRate") value = value.replace(/\D/g, "").slice(0, 3)
    if (name === "dryWeight" || name === "height") value = value.replace(/[^\d.]/g, "").slice(0, 6)
    if (name === "ic") value = value.slice(0, 30)

    setForm((prev) => {
      const next = { ...prev, [name]: value }
      // Fill in the date of birth from a valid MyKad when it is still empty and the year is certain.
      if (name === "ic" && !prev.dateOfBirth) {
        const fromIc = birthDateIfCertain(checkIc(value, null, malaysiaTodayIso()))
        if (fromIc) next.dateOfBirth = fromIc
      }
      return next
    })
    setFieldProblem((prev) => (prev && (prev[0] === name || (name === "ic" && prev[0] === "dateOfBirth")) ? null : prev))
  }

  const chooseBirthDate = (date: Date | undefined) => {
    if (!date) return
    setForm((prev) => ({ ...prev, dateOfBirth: dateToIso(date) }))
    setFieldProblem((prev) => (prev && (prev[0] === "dateOfBirth" || prev[1] === "profile.err.icMismatch") ? null : prev))
    setCalendarOpen(false)
  }




  const handleSave = async () => {
    // A locked profile only updates the medication, so the old baseline is not checked again.
    const problem = isLocked ? null : findProblem(form)
    setFieldProblem(problem)
    if (problem) {
      document.getElementById(`profile-${problem[0]}`)?.scrollIntoView({ behavior: "smooth", block: "center" })
      document.getElementById(`profile-${problem[0]}`)?.focus({ preventScroll: true })
      return
    }

    try {
      setSaving(true)




      const { data: sessionData } = await supabase.auth.getSession()
      const user = sessionData.session?.user




      if (!user) {
        alert(t("profile.userSessionNotFound"))
        return
      }




      const latestCoins = await getUserCoins().catch(() => form.coins)
      const currentLanguage = getCurrentProfileLanguage()




      if (isLocked) {
        const { error } = await supabase
          .from("profiles")
          .update({ current_medication: form.currentMedication, language: currentLanguage, updated_at: new Date().toISOString() })
          .eq("user_id", user.id)
        if (error) {
          console.error("Save profile error:", error)
          alert(t("profile.failedToSaveProfile"))
          return
        }
        alert(t("profile.profileSavedSuccessfully"))
        return
      }

      const icCheck = checkIc(form.ic, form.dateOfBirth, malaysiaTodayIso())
      const profileData = {
        user_id: user.id,
        full_name: form.fullName.trim(),
        date_of_birth: form.dateOfBirth,
        // Stored for older pages that still read "age".
        age: ageFrom(form.dateOfBirth),
        ic: icCheck.ok ? icCheck.formatted : form.ic.trim(),
        systolic_bp: form.systolicBP ? Number(form.systolicBP) : null,
        diastolic_bp: form.diastolicBP ? Number(form.diastolicBP) : null,
        heart_rate: form.heartRate ? Number(form.heartRate) : null,
        dry_weight: form.dryWeight ? Number(form.dryWeight) : null,
        height: form.height ? Number(form.height) : null,
        bmi: bmi ? Number(bmi) : null,
        current_medication: form.currentMedication,
        language: currentLanguage,
        coins: latestCoins,
        profile_completed: true,
        baseline_locked: true,
        updated_at: new Date().toISOString(),
      }




      const { error } = await supabase
        .from("profiles")
        .upsert(profileData, { onConflict: "user_id" })




      if (error) {
        console.error("Save profile error:", error)
        if (error.code === "23505" && `${error.message} ${error.details}`.includes("profiles_ic_unique")) {
          setFieldProblem(["ic", "profile.err.icTaken"])
          document.getElementById("profile-ic")?.scrollIntoView({ behavior: "smooth", block: "center" })
          return
        }
        alert(t("profile.failedToSaveProfile"))
        return
      }




      setForm((prev) => ({
        ...prev,
        coins: latestCoins,
        language: currentLanguage,
      }))




      localStorage.setItem("profileCompleted", "true")
      setIsLocked(true)




      alert(t("profile.profileSavedSuccessfully"))
      navigate("/")
    } catch (err) {
      console.error("Unexpected profile save error:", err)
      alert(t("profile.somethingWentWrongSaving"))
    } finally {
      setSaving(false)
    }
  }




  const baselineInputClass =
    "w-full rounded-xl bg-background border border-border px-4 py-3 text-foreground outline-none focus:border-cyan-400 disabled:opacity-60 disabled:cursor-not-allowed"
  // Red border for the field that needs fixing, like the app.
  const inputClass = (key: FieldKey) =>
    errorFor(key) ? baselineInputClass.replace("border-border", "border-red-500").replace("focus:border-cyan-400", "focus:border-red-500") : baselineInputClass
  const errorText = (key: FieldKey) => {
    const message = errorFor(key)
    return message ? <p role="alert" className="mt-1.5 text-sm text-red-600 dark:text-red-400">{message}</p> : null
  }
  const age = ageFrom(form.dateOfBirth) ?? (isLocked && form.savedAge ? Number(form.savedAge) : null)
  const birthDate = isoToDate(form.dateOfBirth)
  const today = isoToDate(malaysiaTodayIso()) ?? new Date()
  const oldest = new Date(today.getFullYear() - 120, 0, 1)




  if (loading) {
    return (
      <div className="min-h-screen bg-background text-foreground px-6 py-8 flex items-center justify-center">
        <div className="text-lg font-medium">{t("profile.loadingProfile")}</div>
      </div>
    )
  }




  return (
    <div className="min-h-screen bg-background text-foreground px-3 py-4 sm:px-4 md:px-6 md:py-8">
      <div className="max-w-6xl mx-auto">
        <div className="mb-8 flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
          <div>
            <h1 className="text-4xl font-bold">{t("profile.myProfile")}</h1>
            <p className="text-muted-foreground mt-2">
              {t("profile.profileDesc")}
            </p>
          </div>




          {isLocked && (
            <div className="inline-flex items-center gap-2 rounded-xl bg-cyan-500/10 border border-cyan-400/20 px-4 py-2 text-cyan-600 dark:text-cyan-300">
              <Lock className="w-4 h-4" />
              {t("profile.baselineLocked")}
            </div>
          )}
        </div>




        {isLocked && (
          <div className="mb-6 rounded-2xl bg-yellow-500/10 border border-yellow-400/20 px-5 py-4 text-yellow-700 dark:text-yellow-200">
            {t("profile.baselineNotice")}
          </div>
        )}




        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Personal Information */}
          <div className="lg:col-span-2 bg-card/80 backdrop-blur-sm rounded-2xl p-6 border border-border">
            <div className="flex items-center gap-3 mb-5">
              <User className="w-6 h-6 text-cyan-500" />
              <h2 className="text-2xl font-semibold">
                {t("profile.personalInformation")}
              </h2>
            </div>




            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block mb-2 text-sm text-muted-foreground">
                  {t("profile.fullName")}
                </label>
                <input
                  type="text"
                  id="profile-fullName"
                  name="fullName"
                  value={form.fullName}
                  onChange={handleChange}
                  disabled={isLocked}
                  placeholder={t("profile.enterFullName")}
                  aria-invalid={Boolean(errorFor("fullName"))}
                  className={inputClass("fullName")}
                />
                {errorText("fullName")}
              </div>




              <div>
                <label htmlFor="profile-dateOfBirth" className="block mb-2 text-sm text-muted-foreground">
                  {t("profile.dateOfBirth")}
                </label>
                <Popover open={calendarOpen} onOpenChange={setCalendarOpen}>
                  <PopoverTrigger asChild>
                    <button
                      type="button"
                      id="profile-dateOfBirth"
                      disabled={isLocked}
                      aria-invalid={Boolean(errorFor("dateOfBirth"))}
                      className={`${inputClass("dateOfBirth")} flex items-center gap-3 text-left`}
                    >
                      <CalendarDays className="h-5 w-5 shrink-0 text-cyan-500" />
                      <span className={`flex-1 ${birthDate ? "" : "text-muted-foreground"}`}>
                        {birthDate
                          ? birthDate.toLocaleDateString(i18n.language === "ms" ? "ms-MY" : "en-GB", { day: "numeric", month: "long", year: "numeric" })
                          : t("profile.chooseDate")}
                      </span>
                      <ChevronDown className="h-4 w-4 shrink-0 opacity-60" />
                    </button>
                  </PopoverTrigger>
                  <PopoverContent className="w-auto p-0" align="start">
                    <Calendar
                      mode="single"
                      selected={birthDate}
                      onSelect={chooseBirthDate}
                      // Open near a typical patient's birth year instead of today.
                      defaultMonth={birthDate ?? new Date(today.getFullYear() - 60, today.getMonth(), 1)}
                      captionLayout="dropdown"
                      startMonth={oldest}
                      endMonth={today}
                      disabled={{ after: today }}
                      locale={i18n.language === "ms" ? msLocale : undefined}
                      classNames={{
                        dropdowns: "flex items-center gap-2",
                        dropdown: "rounded-md border border-border bg-background px-2 py-1 text-sm font-medium",
                        caption_label: "hidden",
                      }}
                    />
                  </PopoverContent>
                </Popover>
                {errorText("dateOfBirth") ?? (age !== null && (
                  <p className="mt-1.5 text-sm text-muted-foreground">
                    {t("profile.age")}: {age}
                  </p>
                ))}
              </div>




              <div className="md:col-span-2">
                <label className="block mb-2 text-sm text-muted-foreground">
                  {t("profile.icNumber")}
                </label>
                <input
                  type="text"
                  id="profile-ic"
                  name="ic"
                  value={isLocked ? maskIc(form.ic) : form.ic}
                  onChange={handleChange}
                  disabled={isLocked}
                  placeholder="850312-14-5678"
                  aria-invalid={Boolean(errorFor("ic"))}
                  className={inputClass("ic")}
                />
                {errorText("ic")}
              </div>
            </div>
          </div>




          {/* Preferences */}
          <div className="bg-card/80 backdrop-blur-sm rounded-2xl p-6 border border-border">
            <div className="flex items-center gap-3 mb-5">
              <Coins className="w-6 h-6 text-yellow-500" />
              <h2 className="text-2xl font-semibold">
                {t("profile.preferences")}
              </h2>
            </div>




            <div className="space-y-4">
              <div className="rounded-xl border border-border bg-muted/40 px-4 py-3 text-sm text-muted-foreground">
                {t("profile.language")}{" "}
                {i18n.language === "ms" ? "BM" : "EN"} —{" "}
                {t("profile.useTopLanguageButton")}
              </div>




              <div>
                <label className="block mb-2 text-sm text-muted-foreground">
                  {t("coin.coinCollection")}
                </label>




                <div className="rounded-xl bg-yellow-500/10 border border-yellow-400/20 px-4 py-4">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <div className="text-3xl font-bold text-yellow-600 dark:text-yellow-300">
                        {form.coins}
                      </div>




                      <div className="text-sm text-muted-foreground">
                        {t("coin.coinsEarnedFromEducationVideos")}
                      </div>
                    </div>




                    <Coins className="w-10 h-10 text-yellow-500" />
                  </div>




                  <button
                    type="button"
                    onClick={refreshCoins}
                    disabled={refreshingCoins}
                    className="mt-4 w-full inline-flex items-center justify-center gap-2 rounded-xl border border-yellow-400/30 bg-background px-4 py-2 text-sm font-medium hover:bg-muted disabled:opacity-60 disabled:cursor-not-allowed"
                  >
                    <RefreshCw className="w-4 h-4" />
                    {refreshingCoins
                      ? t("coin.refreshing")
                      : t("coin.refreshCoins")}
                  </button>
                </div>
              </div>
            </div>
          </div>




          {/* Baseline Health Data */}
          <div className="lg:col-span-2 bg-card/80 backdrop-blur-sm rounded-2xl p-6 border border-border">
            <div className="flex items-center gap-3 mb-5">
              <HeartPulse className="w-6 h-6 text-red-500" />
              <h2 className="text-2xl font-semibold">
                {t("profile.baselineHealthData")}
              </h2>
            </div>




            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block mb-2 text-sm text-muted-foreground">
                  {t("profile.bloodPressureSystolic")}
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  id="profile-systolicBP"
                  name="systolicBP"
                  value={form.systolicBP}
                  onChange={handleChange}
                  disabled={isLocked}
                  placeholder={t("profile.systolicPlaceholder")}
                  aria-invalid={Boolean(errorFor("systolicBP"))}
                  className={inputClass("systolicBP")}
                />
                {errorText("systolicBP")}
              </div>




              <div>
                <label className="block mb-2 text-sm text-muted-foreground">
                  {t("profile.bloodPressureDiastolic")}
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  id="profile-diastolicBP"
                  name="diastolicBP"
                  value={form.diastolicBP}
                  onChange={handleChange}
                  disabled={isLocked}
                  placeholder={t("profile.diastolicPlaceholder")}
                  aria-invalid={Boolean(errorFor("diastolicBP"))}
                  className={inputClass("diastolicBP")}
                />
                {errorText("diastolicBP")}
              </div>




              <div>
                <label className="block mb-2 text-sm text-muted-foreground">
                  {t("profile.heartRate")}
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  id="profile-heartRate"
                  name="heartRate"
                  value={form.heartRate}
                  onChange={handleChange}
                  disabled={isLocked}
                  placeholder={t("profile.heartRatePlaceholder")}
                  aria-invalid={Boolean(errorFor("heartRate"))}
                  className={inputClass("heartRate")}
                />
                {errorText("heartRate")}
              </div>




              <div>
                <label className="block mb-2 text-sm text-muted-foreground">
                  {t("profile.dryWeight")}
                </label>
                <input
                  type="text"
                  inputMode="decimal"
                  id="profile-dryWeight"
                  name="dryWeight"
                  value={form.dryWeight}
                  onChange={handleChange}
                  disabled={isLocked}
                  placeholder={t("profile.dryWeightPlaceholder")}
                  aria-invalid={Boolean(errorFor("dryWeight"))}
                  className={inputClass("dryWeight")}
                />
                {errorText("dryWeight")}
              </div>




              <div>
                <label className="block mb-2 text-sm text-muted-foreground">
                  {t("profile.height")}
                </label>
                <input
                  type="text"
                  inputMode="decimal"
                  id="profile-height"
                  name="height"
                  value={form.height}
                  onChange={handleChange}
                  disabled={isLocked}
                  placeholder={t("profile.heightPlaceholder")}
                  aria-invalid={Boolean(errorFor("height"))}
                  className={inputClass("height")}
                />
                {errorText("height")}
              </div>




              <div>
                <label className="block mb-2 text-sm text-muted-foreground">
                  {t("profile.bmi")}
                </label>
                <div className="rounded-xl bg-cyan-500/10 border border-cyan-400/20 px-4 py-3 text-cyan-600 dark:text-cyan-300 font-semibold">
                  {bmi || t("profile.autoCalculated")}
                </div>
              </div>
            </div>
          </div>




          {/* Medication */}
          <div className="bg-card/80 backdrop-blur-sm rounded-2xl p-6 border border-border">
            <div className="flex items-center gap-3 mb-5">
              <Pill className="w-6 h-6 text-green-500" />
              <h2 className="text-2xl font-semibold">
                {t("profile.currentMedication")}
              </h2>
            </div>




            <textarea
              name="currentMedication"
              value={form.currentMedication}
              onChange={handleChange}
              rows={10}
              placeholder={t("profile.enterCurrentMedication")}
              className="w-full rounded-xl bg-background border border-border px-4 py-3 text-foreground outline-none focus:border-cyan-400 resize-none"
            />
          </div>
        </div>




        <div className="mt-8 flex justify-end">
          <button
            onClick={handleSave}
            disabled={saving}
            className="inline-flex items-center gap-2 bg-cyan-500 hover:bg-cyan-400 disabled:opacity-60 disabled:cursor-not-allowed text-[#02142f] font-semibold px-6 py-3 rounded-xl transition"
          >
            <Save className="w-5 h-5" />
            {saving ? t("profile.saving") : t("profile.saveProfile")}
          </button>
        </div>
      </div>
    </div>
  )
}


export default Profile