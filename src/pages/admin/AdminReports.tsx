import { useEffect, useMemo, useRef, useState } from "react";
import html2canvas from "html2canvas";
import { jsPDF } from "jspdf";
import {
  Activity,
  CalendarDays,
  Clock3,
  Eye,
  FileSpreadsheet,
  FileText,
  Loader2,
  Star,
  Target,
  X,
} from "lucide-react";
import * as XLSX from "xlsx";
import { toast } from "sonner";

import { getAdminPatientFullData, getPatients, serverUrl } from "@/lib/api";
import { patientDisplayName } from "@/lib/patientName";
import { buildAlerts, pickWorstStatus } from "@/lib/adminAlertUtils";

import AdminSidebar from "@/components/admin/AdminSidebar";
import AdminTopBar from "@/components/admin/AdminTopBar";

function dateKey(date: Date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function valueOf(row: any, keys: string[]) {
  for (const key of keys) {
    if (row?.[key] !== undefined && row?.[key] !== null) return row[key];
  }
  return null;
}

function latestBy(rows: any[], getter: (row: any) => any) {
  return [...(rows || [])]
    .filter(Boolean)
    .sort((a, b) => {
      const ta = new Date(getter(a) || 0).getTime();
      const tb = new Date(getter(b) || 0).getTime();
      return (Number.isNaN(tb) ? 0 : tb) - (Number.isNaN(ta) ? 0 : ta);
    })[0] || null;
}

function getName(patient: any, fallbackId: string) {
  return patientDisplayName([patient], fallbackId);
}

function normalizeVitals(fullData: any) {
  const vitals = fullData?.vitals || {};
  const hr = vitals.hr || [];
  const spo2 = vitals.spo2 || [];
  const steps = vitals.steps || [];
  const bp = vitals.bp || [];
  const weight = vitals.weight || [];
  const weightSamples = vitals.weightSamples || [];

  return {
    vitals: {
      hr: hr.map((row: any) => ({
        time: row.date,
        min: Math.round(Number(row.hr_min || 0)),
        avg: Math.round(Number(row.hr_avg || 0)),
        max: Math.round(Number(row.hr_max || 0)),
      })),
      spo2: spo2.map((row: any) => ({
        time: row.date,
        min: Math.round(Number(row.spo2_min || 0)),
        avg: Math.round(Number(row.spo2_avg || 0)),
        max: Math.round(Number(row.spo2_max || 0)),
      })),
      steps: steps.map((row: any) => ({
        time: row.date,
        count: Math.round(Number(row.steps_total ?? row.total_steps ?? row.steps ?? 0)),
      })),
      bp: bp.map((row: any) => ({
        time: `${row.reading_date || ""}T${row.reading_time || "00:00:00"}`,
        systolic: Number(row.systolic ?? row.bp_systolic ?? row.sys ?? 0),
        diastolic: Number(row.diastolic ?? row.bp_diastolic ?? row.dia ?? 0),
        pulse: Number(row.pulse ?? row.bp_pulse ?? 0),
      })),
      weight: (weight.length > 0 ? weight : weightSamples).map((row: any) => ({
        time: row.date || row.time_ts,
        value: Number(row.kg_avg ?? row.kg ?? row.value ?? 0),
      })),
    },
  };
}

function latestSymptomScore(rows: any[]) {
  const latest = latestBy(rows, (row) => row.date || row.time_ts || row.created_at);
  if (!latest) return "-";
  return (
    Number(latest.sob_activity || latest.breathlessness || 0) +
    Number(latest.leg_swelling || latest.swelling || 0) +
    Number(latest.orthopnea || latest.sleeping || 0) +
    Number(latest.cough || 0) +
    Number(latest.abd_discomfort || latest.abdomen || 0)
  );
}

const EXERCISE_GOAL_LABELS: Record<string, string> = {
  goalBetterSleep: "Better sleep",
  goalBoostedEnergy: "Boosted energy",
  goalWalkWithEase: "Walk with ease",
  goalLessPain: "Less pain",
  goalFeelBetter: "Feel better",
  goalReducedBreathlessness: "Less breathlessness",
  goalLessFatigue: "Less fatigue",
  goalMoreHouseEnergy: "Energy at home",
  goalMoreSocialEnergy: "Social energy",
  goalImprovedAppetite: "Better appetite",
};

function exerciseGoalLabel(goal: any) {
  const key = String(goal || "");
  return EXERCISE_GOAL_LABELS[key] || key || "-";
}

function exerciseRows(item: any) {
  return [...(item?.fullData?.exerciseGoals || [])].sort((a: any, b: any) =>
    String(b?.week_key || "").localeCompare(String(a?.week_key || ""))
  );
}

function currentExerciseWeekKey() {
  const now = new Date();
  const local = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  local.setDate(local.getDate() - local.getDay());
  return dateKey(local);
}

type EngagementActivity = {
  date: string;
  timestamp: string;
  type: "Blood Pressure" | "Weight" | "Symptoms" | "Water & Diet";
  hasExactTime: boolean;
  timeInferred?: boolean;
};

type EngagementRangeKey = "7D" | "1M" | "3M" | "CUSTOM";
type CustomEngagementRange = { startDate: string; endDate: string };

const ENGAGEMENT_TYPES: EngagementActivity["type"][] = [
  "Blood Pressure",
  "Weight",
  "Symptoms",
  "Water & Diet",
];

// The app's core Self Check is daily BP + weight + symptoms.
// Water & Diet is still counted as engagement, but it is not required every day
// because the current patient page allows daily tracking or at least 3 times/week.
const CORE_ADHERENCE_TYPES: EngagementActivity["type"][] = [
  "Blood Pressure",
  "Weight",
  "Symptoms",
];

function subtractMonthsClamped(date: Date, months: number) {
  const result = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const originalDay = result.getDate();
  result.setDate(1);
  result.setMonth(result.getMonth() - months);
  const maxDay = new Date(result.getFullYear(), result.getMonth() + 1, 0).getDate();
  result.setDate(Math.min(originalDay, maxDay));
  return result;
}

function dateOrdinal(value: string) {
  const [year, month, day] = String(value).split("-").map(Number);
  if (!year || !month || !day) return 0;
  return Math.floor(Date.UTC(year, month - 1, day) / 86400000);
}

function engagementRangeInfo(
  range: EngagementRangeKey,
  customRange?: CustomEngagementRange | null
) {
  if (range === "CUSTOM" && customRange?.startDate && customRange?.endDate) {
    const totalDays = Math.max(
      1,
      dateOrdinal(customRange.endDate) - dateOrdinal(customRange.startDate) + 1
    );
    return {
      range,
      startDate: customRange.startDate,
      endDate: customRange.endDate,
      totalDays,
      label: "Custom date range",
    };
  }

  const end = new Date();
  const endLocal = new Date(end.getFullYear(), end.getMonth(), end.getDate());
  let startLocal: Date;

  if (range === "7D") {
    startLocal = new Date(endLocal);
    startLocal.setDate(startLocal.getDate() - 6);
  } else if (range === "1M") {
    startLocal = new Date(endLocal);
    startLocal.setDate(startLocal.getDate() - 30);
  } else {
    startLocal = subtractMonthsClamped(endLocal, 3);
  }

  const startDate = dateKey(startLocal);
  const endDate = dateKey(endLocal);
  const totalDays = Math.max(1, dateOrdinal(endDate) - dateOrdinal(startDate) + 1);
  const label = range === "7D" ? "Latest 7 days" : range === "1M" || range === "CUSTOM" ? "Latest 1 month" : "Latest 3 months";

  return { range, startDate, endDate, totalDays, label };
}

function isDateInRange(value: string, startDate: string, endDate: string) {
  const ordinal = dateOrdinal(value);
  return ordinal >= dateOrdinal(startDate) && ordinal <= dateOrdinal(endDate);
}

function normaliseDateValue(value: any) {
  if (!value) return "";
  const text = String(value);

  // Date-only database fields (reading_date, entry_date, weight_day.date) are
  // already local calendar dates and should not be timezone-shifted.
  const dateOnly = text.match(/^(\d{4}-\d{2}-\d{2})$/);
  if (dateOnly) return dateOnly[1];

  // Timestamp fields such as weight_sample.time_ts are stored as timestamptz.
  // Convert them to the Malaysian calendar day before calculating engagement.
  const parsed = new Date(text);
  if (!Number.isNaN(parsed.getTime())) {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Kuala_Lumpur",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(parsed);
    const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
    if (values.year && values.month && values.day) {
      return `${values.year}-${values.month}-${values.day}`;
    }
  }

  const prefix = text.match(/^(\d{4}-\d{2}-\d{2})/);
  return prefix ? prefix[1] : "";
}

function activityDateTime(row: any, type: EngagementActivity["type"]) {
  if (type === "Blood Pressure") {
    if (row?.created_at) return { timestamp: String(row.created_at), hasExactTime: true };
    if (row?.reading_date && row?.reading_time) {
      return { timestamp: `${row.reading_date}T${row.reading_time}`, hasExactTime: true };
    }
    return { timestamp: String(row?.reading_date || ""), hasExactTime: false };
  }

  if (type === "Weight") {
    // For a backdated weight, time_ts represents the selected health-record
    // date (and may use noon), while recorded_at is the real submission time.
    // Keep explicitly backfilled rows labelled with their inferred time.
    if (row?.time_inferred === true && row?.time_ts) {
      return {
        timestamp: String(row.time_ts),
        hasExactTime: true,
        timeInferred: true,
      };
    }
    if (row?.recorded_at) {
      return { timestamp: String(row.recorded_at), hasExactTime: true };
    }
    if (row?.time_ts) {
      return {
        timestamp: String(row.time_ts),
        hasExactTime: true,
        timeInferred: false,
      };
    }
    if (row?.created_at) return { timestamp: String(row.created_at), hasExactTime: true };
    return { timestamp: String(row?.date || ""), hasExactTime: false };
  }

  if (type === "Symptoms") {
    if (row?.time_ts) return { timestamp: String(row.time_ts), hasExactTime: true };
    if (row?.created_at) return { timestamp: String(row.created_at), hasExactTime: true };
    return { timestamp: String(row?.date || ""), hasExactTime: false };
  }

  if (row?.created_at) return { timestamp: String(row.created_at), hasExactTime: true };
  if (row?.updated_at) return { timestamp: String(row.updated_at), hasExactTime: true };
  return { timestamp: String(row?.entry_date || row?.date || ""), hasExactTime: false };
}

function engagementActivities(
  item: any,
  startDate: string,
  endDate: string
): EngagementActivity[] {
  const fullData = item?.engagementData || item?.fullData || {};
  const vitals = fullData?.vitals || {};
  const logs = fullData?.logs || {};
  const rows: EngagementActivity[] = [];

  const addRows = (sourceRows: any[], type: EngagementActivity["type"]) => {
    (sourceRows || []).forEach((row) => {
      const dateTime = activityDateTime(row, type);
      const date = normaliseDateValue(
        type === "Blood Pressure"
          ? row?.reading_date || dateTime.timestamp
          : type === "Water & Diet"
          ? row?.entry_date || row?.date || dateTime.timestamp
          : row?.date || row?.time_ts || row?.created_at || dateTime.timestamp
      );

      if (!date || !isDateInRange(date, startDate, endDate)) return;
      rows.push({
        date,
        timestamp: dateTime.timestamp || date,
        type,
        hasExactTime: dateTime.hasExactTime,
        timeInferred: dateTime.timeInferred,
      });
    });
  };

  addRows(vitals.bp || [], "Blood Pressure");

  // Use the timestamped weight_sample row whenever it exists. Keep a
  // weight_day fallback only for older dates that do not have a sample row.
  const weightSamples = vitals.weightSamples || [];
  const sampleDates = new Set<string>();
  weightSamples.forEach((row: any) => {
    const date = normaliseDateValue(row?.time_ts || row?.date || row?.created_at);
    if (date) sampleDates.add(date);
  });
  addRows(weightSamples, "Weight");
  addRows(
    (vitals.weight || []).filter((row: any) => {
      const date = normaliseDateValue(row?.date || row?.created_at);
      return date && !sampleDates.has(date);
    }),
    "Weight"
  );

  addRows(logs.symptoms || [], "Symptoms");
  addRows(logs.waterSalt || [], "Water & Diet");

  return rows.sort((a, b) => {
    // Always sort by the date shown in the table first (newest -> oldest).
    // This prevents created_at / recorded_at timestamps from moving an entry
    // above a newer displayed health-record date.
    const dateCompare = String(b.date).localeCompare(String(a.date));
    if (dateCompare !== 0) return dateCompare;

    // For records on the same day, show the latest exact time first.
    // Entries without an exact time stay below timestamped entries for that day.
    if (a.hasExactTime !== b.hasExactTime) return b.hasExactTime ? 1 : -1;

    const ta = a.hasExactTime ? new Date(a.timestamp).getTime() : 0;
    const tb = b.hasExactTime ? new Date(b.timestamp).getTime() : 0;
    return (Number.isNaN(tb) ? 0 : tb) - (Number.isNaN(ta) ? 0 : ta);
  });
}

function engagementSummary(
  item: any,
  startDate: string,
  endDate: string,
  possibleDays: number
) {
  const activities = engagementActivities(item, startDate, endDate);
  const activeDates = [...new Set(activities.map((row) => row.date))];
  const activeDays = activeDates.length;
  const percentage = Math.round((activeDays / Math.max(1, possibleDays)) * 100);

  const typesByDate = new Map<string, Set<EngagementActivity["type"]>>();
  const typeDates = new Map<EngagementActivity["type"], Set<string>>();
  ENGAGEMENT_TYPES.forEach((type) => typeDates.set(type, new Set()));

  activities.forEach((activity) => {
    if (!typesByDate.has(activity.date)) typesByDate.set(activity.date, new Set());
    typesByDate.get(activity.date)!.add(activity.type);
    typeDates.get(activity.type)?.add(activity.date);
  });

  const adherentDates = [...typesByDate.entries()]
    .filter(([, types]) => CORE_ADHERENCE_TYPES.every((type) => types.has(type)))
    .map(([date]) => date);
  const adherentDays = adherentDates.length;
  const adherencePercentage = Math.round((adherentDays / Math.max(1, possibleDays)) * 100);

  const typeDayCounts = Object.fromEntries(
    ENGAGEMENT_TYPES.map((type) => [type, typeDates.get(type)?.size || 0])
  ) as Record<EngagementActivity["type"], number>;

  return {
    activities,
    activeDates,
    activeDays,
    percentage,
    adherentDates,
    adherentDays,
    adherencePercentage,
    typeDayCounts,
    lastActivity: activities[0] || null,
  };
}

function formatActivityDate(value: string) {
  if (!value) return "-";
  const parsed = new Date(`${value}T00:00:00`);
  if (Number.isNaN(parsed.getTime())) return value;
  return parsed.toLocaleDateString("en-MY", { day: "2-digit", month: "short", year: "numeric" });
}

function formatActivityTime(activity: EngagementActivity) {
  if (!activity?.hasExactTime) return "Time not available";
  const parsed = new Date(activity.timestamp);
  if (Number.isNaN(parsed.getTime())) {
    const timeMatch = String(activity.timestamp).match(/T(\d{2}:\d{2})/);
    return timeMatch ? timeMatch[1] : "Time not available";
  }
  const formattedTime = parsed.toLocaleTimeString("en-MY", {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Asia/Kuala_Lumpur",
  });
  return activity.timeInferred ? `${formattedTime} (estimated)` : formattedTime;
}

/** The most serious alert: critical first, then warning; "info" (e.g. waiting for step data) last. */
function primaryAlertOf(alerts: any[] = []) {
  return (
    alerts.find((alert) => alert.level === "critical") ||
    alerts.find((alert) => alert.level === "warning") ||
    alerts.find((alert) => alert.level === "stable") ||
    alerts[0]
  );
}

export default function AdminReports() {
  const API = serverUrl();
  const reportRef = useRef<HTMLDivElement>(null);

  const [summary, setSummary] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [engagementDetails, setEngagementDetails] = useState<any | null>(null);
  const [engagementRange, setEngagementRange] = useState<EngagementRangeKey>("1M");
  const defaultCustomRange = engagementRangeInfo("1M");
  const [customStartDate, setCustomStartDate] = useState(defaultCustomRange.startDate);
  const [customEndDate, setCustomEndDate] = useState(defaultCustomRange.endDate);
  const [appliedCustomRange, setAppliedCustomRange] = useState<CustomEngagementRange | null>(null);

  useEffect(() => {
    fetchReports();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const getDateTime = (value: any) => {
    const time = new Date(value || 0).getTime();
    return Number.isNaN(time) ? 0 : time;
  };

  async function fetchReports(requestedRange?: CustomEngagementRange) {
    try {
      setLoading(true);
      setError("");

      const patientsData = await getPatients();
      const patientRows = [...(patientsData.patients || [])].sort((a: any, b: any) => {
        return getDateTime(b.created_at) - getDateTime(a.created_at);
      });

      const end = new Date();
      const start = new Date();
      start.setDate(end.getDate() - 6);
      const startDate = dateKey(start);
      const endDate = dateKey(end);
      const maxEngagementRange = requestedRange || engagementRangeInfo("3M");
      const engagementQueryStart = new Date(`${maxEngagementRange.startDate}T00:00:00`);
      engagementQueryStart.setDate(engagementQueryStart.getDate() - 1);
      const engagementQueryStartDate = dateKey(engagementQueryStart);

      const detailed = await Promise.all(
        patientRows.map(async (patient: any) => {
          const patientId = patient.patient_id;

          const emptyFullData = (message: string) => ({
            patientId,
            patient,
            summary: {},
            vitals: { hr: [], spo2: [], steps: [], distance: [], bp: [], weight: [], weightSamples: [] },
            logs: { symptoms: [], waterSalt: [], medications: [], reminders: [] },
            exerciseGoals: [],
            devices: [],
            profile: null,
            deviceSync: [],
            errors: { fullData: message },
          });

          const [fullData, engagementData, weeklyStatusRes] = await Promise.all([
            getAdminPatientFullData(patientId, startDate, endDate).catch((e) => emptyFullData(e.message)),
            getAdminPatientFullData(
              patientId,
              engagementQueryStartDate,
              maxEngagementRange.endDate
            ).catch((e) => emptyFullData(e.message)),
            fetch(`${API}/patient/weekly-status?patientId=${patientId}`).then((r) =>
              r.ok ? r.json() : null
            ),
          ]);

          // Keep the nickname and User ID from the profile/list with the patient record.
          const patientInfo = {
            patient: {
              ...(fullData.patient || patient),
              full_name: fullData.profile?.full_name || patient.full_name || null,
              assigned_user_id: patient.assigned_user_id || fullData.patient?.assigned_user_id || null,
            },
          };
          const summaryData = { summary: fullData.summary || {} };
          const vitalsData = normalizeVitals(fullData);

          const alerts = buildAlerts({
            patientId,
            summaryData,
            vitalsData,
            weeklyStatus: weeklyStatusRes,
            symptomLogs: fullData?.logs?.symptoms || [],
            demoMode: false,
          });

          return {
            patientId,
            patientInfo,
            summaryData,
            vitalsData,
            fullData,
            engagementData,
            weeklyStatus: weeklyStatusRes,
            alerts,
            status: pickWorstStatus(alerts),
            createdAt:
              patient.created_at ||
              fullData.patient?.created_at ||
              fullData.profile?.created_at ||
              "",
          };
        })
      );

      detailed.sort((a: any, b: any) => getDateTime(b.createdAt) - getDateTime(a.createdAt));
      setSummary(detailed);
    } catch (e: any) {
      console.error(e);
      setError(e.message || "Failed to load reports");
    } finally {
      setLoading(false);
    }
  }

  async function exportPDF() {
    try {
      if (!reportRef.current) return;

      const canvas = await html2canvas(reportRef.current, {
        scale: 2,
        useCORS: true,
        backgroundColor: "#eef2f7",
      });

      const imgData = canvas.toDataURL("image/png");
      const pdf = new jsPDF("p", "pt", "a4");
      const pageWidth = pdf.internal.pageSize.getWidth();
      const pageHeight = pdf.internal.pageSize.getHeight();
      const imgWidth = pageWidth - 40;
      const imgHeight = (canvas.height * imgWidth) / canvas.width;

      let heightLeft = imgHeight;
      let position = 45;

      pdf.setFontSize(16);
      pdf.text("MyHFGuard Admin Report", 20, 25);
      pdf.addImage(imgData, "PNG", 20, position, imgWidth, imgHeight);
      heightLeft -= pageHeight - 45;

      while (heightLeft > 0) {
        position = heightLeft - imgHeight + 45;
        pdf.addPage();
        pdf.addImage(imgData, "PNG", 20, position, imgWidth, imgHeight);
        heightLeft -= pageHeight;
      }

      pdf.save("admin_reports.pdf");
      toast.success("PDF report downloaded");
    } catch (error) {
      console.error(error);
      toast.error("Failed to export PDF");
    }
  }

  const currentEngagementRange = useMemo(
    () => engagementRangeInfo(engagementRange, appliedCustomRange),
    [engagementRange, appliedCustomRange]
  );

  async function selectQuickRange(range: Exclude<EngagementRangeKey, "CUSTOM">) {
    const needsDefaultData = engagementRange === "CUSTOM" && appliedCustomRange !== null;
    setEngagementRange(range);
    setEngagementDetails(null);
    if (needsDefaultData) await fetchReports();
  }

  async function applyCustomRange() {
    if (!customStartDate || !customEndDate) {
      toast.error("Select both a start date and an end date.");
      return;
    }
    if (dateOrdinal(customStartDate) > dateOrdinal(customEndDate)) {
      toast.error("Start date cannot be after end date.");
      return;
    }
    const today = dateKey(new Date());
    if (dateOrdinal(customEndDate) > dateOrdinal(today)) {
      toast.error("End date cannot be in the future.");
      return;
    }

    const range = { startDate: customStartDate, endDate: customEndDate };
    setAppliedCustomRange(range);
    setEngagementRange("CUSTOM");
    setEngagementDetails(null);
    await fetchReports(range);
  }

  function exportExcel() {
    const rows = summary.map((item) => {
      const patient = item.patientInfo?.patient || {};
      const s = item.summaryData?.summary || {};
      const logs = item.fullData?.logs || {};
      const latestWaterSalt = latestBy(logs.waterSalt || [], (row) => row.entry_date || row.date || row.created_at);
      const goals = exerciseRows(item);
      const latestGoal = goals[0] || null;
      const latestRatedGoal = goals.find((row: any) => Number(row?.achievement_rating) >= 1 && Number(row?.achievement_rating) <= 5) || null;
      const engagement = engagementSummary(
        item,
        currentEngagementRange.startDate,
        currentEngagementRange.endDate,
        currentEngagementRange.totalDays
      );

      return {
        "Patient ID": item.patientId,
        Name: getName(patient, item.patientId),
        "Activity Period": currentEngagementRange.label,
        "App Activity Rate": `${engagement.percentage}%`,
        "Active Days": `${engagement.activeDays}/${currentEngagementRange.totalDays}`,
        "Complete Self-Check Rate": `${engagement.adherencePercentage}%`,
        "Complete Self-Check Days": `${engagement.adherentDays}/${currentEngagementRange.totalDays}`,
        "BP Tracking Days": engagement.typeDayCounts["Blood Pressure"],
        "Weight Tracking Days": engagement.typeDayCounts["Weight"],
        "Symptom Tracking Days": engagement.typeDayCounts["Symptoms"],
        "Water & Diet Tracking Days": engagement.typeDayCounts["Water & Diet"],
        "Latest Record": engagement.lastActivity?.timestamp || "",
        "SpO2": s.spo2 ?? "",
        "BP Systolic": s.bpSystolic ?? "",
        "BP Diastolic": s.bpDiastolic ?? "",
        "Steps Today": s.stepsToday ?? "",
        "Latest Steps": s.latestSteps ?? "",
        "Latest Weight": s.weightKg ?? "",
        "Water Intake (ml)": valueOf(latestWaterSalt, ["water_intake_ml", "water_intake"]) ?? "",
        "Salt Score": valueOf(latestWaterSalt, ["salt_score", "salt_intake"]) ?? "",
        "Symptom Score": latestSymptomScore(logs.symptoms || []),
        "Latest Exercise Goal": latestGoal ? exerciseGoalLabel(latestGoal.goal) : "",
        "Latest Goal Week": latestGoal?.week_key || "",
        "Latest Rated Goal": latestRatedGoal ? exerciseGoalLabel(latestRatedGoal.goal) : "",
        "Rated Goal Week": latestRatedGoal?.week_key || "",
        "Achievement Rating (1-5)": latestRatedGoal?.achievement_rating ?? "",
        "Last Sync": s.lastSyncTs ?? "",
        Status: item.status,
        "Primary Alert": primaryAlertOf(item.alerts)?.title || "",
        "Alert Detail": primaryAlertOf(item.alerts)?.message || "",
      };
    });

    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.json_to_sheet(rows);
    XLSX.utils.book_append_sheet(wb, ws, "Admin Reports");
    XLSX.writeFile(wb, "admin_reports_full_patient_data.xlsx");
    toast.success("Excel report downloaded");
  }

  const reportData = useMemo(() => {
    let spo2Total = 0;
    let spo2Count = 0;
    let hrTotal = 0;
    let hrCount = 0;
    let weightTotal = 0;
    let weightCount = 0;

    let stable = 0;
    let warning = 0;
    let critical = 0;

    summary.forEach((item) => {
      const s = item.summaryData?.summary || {};
      const latestSpo2 = Number(s.spo2);
      const latestWeight = Number(s.weightKg);
      const hr = Number(s.heartRate);

      if (!Number.isNaN(latestSpo2) && latestSpo2 > 0) {
        spo2Total += latestSpo2;
        spo2Count++;
      }

      if (!Number.isNaN(hr) && hr > 0) {
        hrTotal += hr;
        hrCount++;
      }

      if (!Number.isNaN(latestWeight) && latestWeight > 0) {
        weightTotal += latestWeight;
        weightCount++;
      }

      if (item.status === "critical") critical++;
      else if (item.status === "warning") warning++;
      else stable++;
    });

    return {
      totalPatients: summary.length,
      avgSpo2: spo2Count ? Math.round(spo2Total / spo2Count) : "-",
      avgHeartRate: hrCount ? Math.round(hrTotal / hrCount) : "-",
      avgWeight: weightCount ? (weightTotal / weightCount).toFixed(1) : "-",
      stable,
      warning,
      critical,
    };
  }, [summary]);

  const alertData = useMemo(() => {
    const hasAlert = (item: any, keywords: string[]) => {
      return (item.alerts || []).some((alert: any) => {
        const text = `${alert.title || ""} ${alert.message || ""}`.toLowerCase();
        return keywords.some((keyword) => text.includes(keyword));
      });
    };

    return {
      bp: summary.filter((item) =>
        hasAlert(item, ["blood pressure", "bp", "systolic", "diastolic", "pulse"])
      ).length,

      weight: summary.filter((item) =>
        hasAlert(item, ["weight", "kg"])
      ).length,

      spo2: summary.filter((item) =>
        hasAlert(item, ["spo2", "spo₂", "oxygen"])
      ).length,

      symptoms: summary.filter((item) =>
        hasAlert(item, ["symptom", "breathless", "swelling", "cough", "abdomen"])
      ).length,

      steps: summary.filter((item) =>
        hasAlert(item, ["steps", "activity"])
      ).length,

      missingLogs: summary.filter((item) =>
        hasAlert(item, ["missing", "log"])
      ).length,
    };
  }, [summary]);

  const engagementAnalytics = useMemo(() => {
    const range = currentEngagementRange;
    const rows = summary.map((item) => {
      const patient = item.patientInfo?.patient || {};
      const engagement = engagementSummary(
        item,
        range.startDate,
        range.endDate,
        range.totalDays
      );
      return {
        ...engagement,
        item,
        patientId: item.patientId,
        patientName: getName(patient, item.patientId),
      };
    });

    const totalActiveDays = rows.reduce((sum, row) => sum + row.activeDays, 0);
    const totalAdherentDays = rows.reduce((sum, row) => sum + row.adherentDays, 0);
    const possibleDays = rows.length * range.totalDays;
    const overallPercentage = possibleDays ? Math.round((totalActiveDays / possibleDays) * 100) : 0;
    const overallAdherence = possibleDays ? Math.round((totalAdherentDays / possibleDays) * 100) : 0;

    return {
      ...range,
      rows,
      totalActiveDays,
      totalAdherentDays,
      possibleDays,
      overallPercentage,
      overallAdherence,
      fullyActive: rows.filter((row) => row.activeDays === range.totalDays).length,
      noActivity: rows.filter((row) => row.activeDays === 0).length,
    };
  }, [summary, currentEngagementRange]);

  const exerciseAnalytics = useMemo(() => {
    const currentWeek = currentExerciseWeekKey();
    const allRows = summary.flatMap((item) => {
      const patient = item.patientInfo?.patient || {};
      return exerciseRows(item).map((row: any) => ({
        ...row,
        patientId: item.patientId,
        patientName: getName(patient, item.patientId),
      }));
    });

    const ratedRows = allRows.filter((row: any) => {
      const rating = Number(row?.achievement_rating);
      return rating >= 1 && rating <= 5;
    });
    const completedRows = allRows.filter((row: any) => String(row?.week_key || "") < currentWeek);
    const pendingRows = completedRows.filter((row: any) => {
      const rating = Number(row?.achievement_rating);
      return !(rating >= 1 && rating <= 5);
    });

    const distribution = [1, 2, 3, 4, 5].map((rating) => ({
      rating,
      count: ratedRows.filter((row: any) => Number(row.achievement_rating) === rating).length,
    }));

    const goalCounts = new Map<string, number>();
    allRows.forEach((row: any) => {
      const key = String(row?.goal || "");
      if (!key) return;
      goalCounts.set(key, (goalCounts.get(key) || 0) + 1);
    });
    const popularGoals = [...goalCounts.entries()]
      .map(([goal, count]) => ({ goal, label: exerciseGoalLabel(goal), count }))
      .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label))
      .slice(0, 5);

    const totalRating = ratedRows.reduce((sum: number, row: any) => sum + Number(row.achievement_rating), 0);
    const patientsWithGoals = summary.filter((item) => exerciseRows(item).length > 0).length;

    return {
      allRows,
      ratedRows,
      pendingRows,
      distribution,
      popularGoals,
      averageRating: ratedRows.length ? (totalRating / ratedRows.length).toFixed(1) : "-",
      patientsWithGoals,
      mostSelectedGoal: popularGoals[0]?.label || "-",
    };
  }, [summary]);

  return (
    <div className="min-h-screen bg-[#eef2f7]">
      <div className="flex min-h-screen w-full">
        <main className="min-w-0 flex-1 p-4 sm:p-5 lg:p-6">
          <div className="mx-auto w-full max-w-7xl">
            <AdminTopBar
              title="Reports"
              subtitle="Patient reports with app activity and complete self-check monitoring."
              onRefresh={() =>
                fetchReports(
                  engagementRange === "CUSTOM" && appliedCustomRange
                    ? appliedCustomRange
                    : undefined
                )
              }
              onMenuClick={() => setSidebarOpen((prev) => !prev)}
              showExport={false}
            />

            <div className="mb-5 rounded-2xl border border-slate-200 bg-white p-4 text-slate-900 shadow-sm">
              <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
                <div>
                  <h2 className="text-xl font-bold text-slate-900">Report Export</h2>
                  <p className="mt-1 text-sm text-slate-500">
                    Export PDF and Excel reports using complete patient records.
                  </p>
                </div>

                <div className="flex flex-wrap gap-2">
                  <button
                    onClick={exportPDF}
                    className="flex items-center gap-2 rounded-lg bg-red-600 px-4 py-2 text-sm font-semibold text-white hover:bg-red-700"
                  >
                    <FileText size={17} />
                    Export PDF
                  </button>

                  <button
                    onClick={exportExcel}
                    className="flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700"
                  >
                    <FileSpreadsheet size={17} />
                    Export Excel
                  </button>
                </div>
              </div>
            </div>

            {error && (
              <div className="mb-5 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-600">
                {error}
              </div>
            )}

            <div ref={reportRef}>
              {loading ? (
                <div className="flex min-h-[320px] items-center justify-center rounded-2xl border border-slate-200 bg-white shadow-sm">
                  <div className="flex items-center gap-3 text-slate-700">
                    <Loader2 className="h-6 w-6 animate-spin" />
                    <span className="font-medium">Loading complete report data...</span>
                  </div>
                </div>
              ) : (
                <>
                  <div className="mb-6 rounded-2xl border border-slate-200 bg-white p-5 text-slate-900 shadow-sm">
                    <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <Activity className="h-5 w-5 text-blue-600" />
                          <h2 className="text-lg font-bold text-slate-900">Patient Activity &amp; Self-Check Report</h2>
                        </div>

                        <div className="mt-3 flex w-fit items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 p-1.5">
                          <span className="px-2 text-xs font-semibold text-slate-500">Quick Range:</span>
                          {(["7D", "1M", "3M"] as const).map((range) => (
                            <button
                              key={range}
                              type="button"
                              onClick={() => selectQuickRange(range)}
                              className={`rounded-lg border px-3 py-1.5 text-xs font-bold transition ${
                                engagementRange === range
                                  ? "border-blue-300 bg-blue-50 text-blue-700"
                                  : "border-slate-200 bg-white text-slate-600 hover:bg-slate-100"
                              }`}
                            >
                              {range}
                            </button>
                          ))}
                          <button
                            type="button"
                            onClick={() => {
                              setEngagementRange("CUSTOM");
                              setAppliedCustomRange(null);
                              setEngagementDetails(null);
                            }}
                            className={`rounded-lg border px-3 py-1.5 text-xs font-bold transition ${
                              engagementRange === "CUSTOM"
                                ? "border-blue-300 bg-blue-50 text-blue-700"
                                : "border-slate-200 bg-white text-slate-600 hover:bg-slate-100"
                            }`}
                          >
                            Custom
                          </button>
                        </div>

                        {engagementRange === "CUSTOM" && (
                          <div className="mt-3 flex flex-wrap items-end gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3">
                            <label className="flex flex-col gap-1 text-xs font-semibold text-slate-600">
                              Start Date
                              <input
                                type="date"
                                value={customStartDate}
                                max={customEndDate || dateKey(new Date())}
                                onChange={(event) => setCustomStartDate(event.target.value)}
                                className="h-9 rounded-md border border-slate-300 bg-white px-3 text-sm font-normal text-slate-800"
                              />
                            </label>
                            <label className="flex flex-col gap-1 text-xs font-semibold text-slate-600">
                              End Date
                              <input
                                type="date"
                                value={customEndDate}
                                min={customStartDate || undefined}
                                max={dateKey(new Date())}
                                onChange={(event) => setCustomEndDate(event.target.value)}
                                className="h-9 rounded-md border border-slate-300 bg-white px-3 text-sm font-normal text-slate-800"
                              />
                            </label>
                            <button
                              type="button"
                              onClick={applyCustomRange}
                              disabled={loading}
                              className="h-9 rounded-md bg-blue-600 px-4 text-sm font-semibold text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-60"
                            >
                              Apply
                            </button>
                          </div>
                        )}

                        <p className="mt-2 text-xs text-slate-400">
                          {formatActivityDate(engagementAnalytics.startDate)} - {formatActivityDate(engagementAnalytics.endDate)}
                        </p>
                        <div className="mt-3 grid w-full gap-3 md:grid-cols-2">
                          <div className="min-h-[96px] rounded-xl border border-blue-200 bg-blue-50 p-4 text-sm leading-6 text-blue-900">
                            <p className="font-bold">App Activity — Did the patient record anything?</p>
                            <p className="mt-1">Counts a day when there is at least one manual Blood Pressure, Weight, Symptoms or Water &amp; Diet record.</p>
                          </div>
                          <div className="min-h-[96px] rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm leading-6 text-emerald-900">
                            <p className="font-bold">Complete Self-Check — Did the patient finish all required checks?</p>
                            <p className="mt-1">Counts a day only when Blood Pressure + Weight + Symptoms were all recorded on the same day.</p>
                          </div>
                        </div>
                        <p className="mt-2 text-xs text-slate-500">Entries = total manual records. Passive steps, heart rate and SpO₂ are not included.</p>
                      </div>
                    </div>

                    <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
                      <EngagementMetricCard
                        label="Average App Activity"
                        value={`${engagementAnalytics.overallPercentage}%`}
                        detail={`${engagementAnalytics.totalActiveDays}/${engagementAnalytics.possibleDays} active patient-days`}
                        tone="blue"
                      />
                      <EngagementMetricCard
                        label="Complete Self-Check Rate"
                        value={`${engagementAnalytics.overallAdherence}%`}
                        detail={`${engagementAnalytics.totalAdherentDays}/${engagementAnalytics.possibleDays} complete patient-days`}
                        tone="green"
                      />
                      <EngagementMetricCard
                        label="Active Every Day"
                        value={engagementAnalytics.fullyActive}
                        detail={`Active on all ${engagementAnalytics.totalDays} days`}
                      />
                      <EngagementMetricCard
                        label="No Activity Patients"
                        value={engagementAnalytics.noActivity}
                        detail="0 active days in selected period"
                        tone="amber"
                      />
                    </div>

                    <div className="mt-5 overflow-x-auto rounded-xl border border-slate-200">
                      <table className="min-w-[980px] w-full text-sm text-slate-900">
                        <thead className="bg-slate-100 text-slate-700">
                          <tr>
                            <th className="px-4 py-3 text-left font-semibold">Patient</th>
                            <th className="px-4 py-3 text-left font-semibold">App Activity</th>
                            <th className="px-4 py-3 text-left font-semibold">Entries</th>
                            <th className="px-4 py-3 text-left font-semibold">Complete Self-Check</th>
                            <th className="px-4 py-3 text-left font-semibold">Latest record</th>
                            <th className="px-4 py-3 text-left font-semibold">History</th>
                          </tr>
                        </thead>
                        <tbody className="bg-white text-slate-800">
                          {engagementAnalytics.rows.length === 0 ? (
                            <tr>
                              <td colSpan={6} className="px-4 py-8 text-center text-slate-500">No patient activity data found.</td>
                            </tr>
                          ) : (
                            engagementAnalytics.rows.map((row) => (
                              <tr key={`engagement-${row.patientId}`} className="border-b border-slate-200 hover:bg-slate-50">
                                <td className="px-4 py-3">
                                  <div className="font-medium text-slate-900">{row.patientName}</div>
                                  <div className="mt-0.5 text-xs text-slate-500">{row.patientId}</div>
                                </td>
                                <td className="px-4 py-3"><div className="font-bold text-blue-700">{row.activeDays}/{engagementAnalytics.totalDays} days</div><div className="mt-0.5 text-xs text-slate-500">{row.percentage}% had any manual record</div></td>
                                <td className="px-4 py-3 font-semibold text-slate-800">{row.activities.length}</td>
                                <td className="px-4 py-3">
                                  <div className="font-bold text-emerald-700">{row.adherentDays}/{engagementAnalytics.totalDays} days</div>
                                  <div className="mt-0.5 text-xs text-slate-500">{row.adherencePercentage}% completed all 3 checks</div>
                                </td>
                                <td className="px-4 py-3 text-slate-600">
                                  {row.lastActivity ? (
                                    <div>
                                      <div>{formatActivityDate(row.lastActivity.date)}</div>
                                      <div className="mt-0.5 text-xs text-slate-500">{formatActivityTime(row.lastActivity)}</div>
                                    </div>
                                  ) : "-"}
                                </td>
                                <td className="px-4 py-3">
                                  <button
                                    type="button"
                                    onClick={() => setEngagementDetails(row)}
                                    className="inline-flex items-center gap-2 rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-xs font-bold text-blue-700 hover:bg-blue-100"
                                  >
                                    <Eye className="h-4 w-4" />
                                    Details
                                  </button>
                                </td>
                              </tr>
                            ))
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  <div className="mt-6 rounded-2xl border border-slate-200 bg-white p-5 text-slate-900 shadow-sm">
                    <div className="mb-5 flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                      <div>
                        <div className="flex items-center gap-2">
                          <Target className="h-5 w-5 text-blue-600" />
                          <h2 className="font-bold text-slate-900">Exercise Target Goal Achievement</h2>
                        </div>
                        <p className="mt-1 text-sm text-slate-500">
                          Weekly goals selected by patients and their 1–5 achievement ratings saved in Supabase.
                        </p>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
                      <ExerciseMetricCard
                        label="Patients With Goals"
                        value={exerciseAnalytics.patientsWithGoals}
                        detail={`${reportData.totalPatients} total patients`}
                      />
                      <ExerciseMetricCard
                        label="Average Achievement"
                        value={exerciseAnalytics.averageRating === "-" ? "-" : `${exerciseAnalytics.averageRating}/5`}
                        detail={`${exerciseAnalytics.ratedRows.length} ratings submitted`}
                      />
                      <ExerciseMetricCard
                        label="Pending Past-Week Ratings"
                        value={exerciseAnalytics.pendingRows.length}
                        detail="Completed weeks without a rating"
                      />
                      <ExerciseMetricCard
                        label="Most Selected Goal"
                        value={exerciseAnalytics.mostSelectedGoal}
                        detail="Across the latest 12 goal records per patient"
                        compact
                      />
                    </div>

                    <div className="mt-5 overflow-x-auto rounded-xl border border-slate-200">
                      <table className="min-w-[1050px] w-full text-sm text-slate-900">
                        <thead className="bg-slate-100 text-slate-700">
                          <tr>
                            <th className="px-4 py-3 text-left font-semibold">Patient</th>
                            <th className="px-4 py-3 text-left font-semibold">Latest Target Goal</th>
                            <th className="px-4 py-3 text-left font-semibold">Goal Week</th>
                            <th className="px-4 py-3 text-left font-semibold">Latest Rated Goal</th>
                            <th className="px-4 py-3 text-left font-semibold">Rated Week</th>
                            <th className="px-4 py-3 text-left font-semibold">Achievement</th>
                          </tr>
                        </thead>
                        <tbody className="bg-white text-slate-800">
                          {summary.length === 0 ? (
                            <tr>
                              <td colSpan={6} className="px-4 py-8 text-center text-slate-500">
                                No patient goal records found.
                              </td>
                            </tr>
                          ) : (
                            summary.map((item, index) => {
                              const patient = item.patientInfo?.patient || {};
                              const goals = exerciseRows(item);
                              const latestGoal = goals[0] || null;
                              const latestRatedGoal = goals.find((row: any) => {
                                const rating = Number(row?.achievement_rating);
                                return rating >= 1 && rating <= 5;
                              }) || null;

                              return (
                                <tr key={`exercise-${item.patientId || index}`} className="border-b border-slate-200 hover:bg-slate-50">
                                  <td className="px-4 py-3">
                                    <div className="font-medium text-slate-900">{getName(patient, item.patientId)}</div>
                                    <div className="mt-0.5 text-xs text-slate-500">{item.patientId}</div>
                                  </td>
                                  <td className="px-4 py-3 font-medium text-slate-800">
                                    {latestGoal ? exerciseGoalLabel(latestGoal.goal) : "-"}
                                  </td>
                                  <td className="px-4 py-3 text-slate-600">{latestGoal?.week_key || "-"}</td>
                                  <td className="px-4 py-3 text-slate-700">
                                    {latestRatedGoal ? exerciseGoalLabel(latestRatedGoal.goal) : "-"}
                                  </td>
                                  <td className="px-4 py-3 text-slate-600">{latestRatedGoal?.week_key || "-"}</td>
                                  <td className="px-4 py-3">
                                    <ExerciseRating rating={latestRatedGoal?.achievement_rating} />
                                  </td>
                                </tr>
                              );
                            })
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  <div className="mt-6 rounded-2xl border border-slate-200 bg-white p-5 text-slate-900 shadow-sm">
                    <h2 className="mb-4 font-bold text-slate-900">Complete Patient Report Table</h2>
                    <div className="overflow-x-auto rounded-xl border border-slate-200">
                      <table className="min-w-[950px] w-full text-sm text-slate-900">
                        <thead className="bg-slate-100 text-slate-700">
                          <tr>
                            <th className="px-4 py-3 text-left font-semibold">Patient ID</th>
                            <th className="px-4 py-3 text-left font-semibold">Name</th>
                            <th className="px-4 py-3 text-left font-semibold">SpO₂</th>
                            <th className="px-4 py-3 text-left font-semibold">BP</th>
                            <th className="px-4 py-3 text-left font-semibold">Steps</th>
                            <th className="px-4 py-3 text-left font-semibold">Weight</th>
                            <th className="px-4 py-3 text-left font-semibold">Water/Salt</th>
                            <th className="px-4 py-3 text-left font-semibold">Symptoms</th>
                            <th className="px-4 py-3 text-left font-semibold">Status</th>
                          </tr>
                        </thead>

                        <tbody className="bg-white text-slate-800">
                          {summary.length === 0 ? (
                            <tr>
                              <td colSpan={9} className="px-4 py-8 text-center text-slate-500">
                                No report data found.
                              </td>
                            </tr>
                          ) : (
                            summary.map((item, index) => {
                              const patient = item.patientInfo?.patient || {};
                              const s = item.summaryData?.summary || {};
                              const logs = item.fullData?.logs || {};
                              const latestWaterSalt = latestBy(logs.waterSalt || [], (row) => row.entry_date || row.date || row.created_at);
                              const water = valueOf(latestWaterSalt, ["water_intake_ml", "water_intake"]);
                              const salt = valueOf(latestWaterSalt, ["salt_score", "salt_intake"]);

                              return (
                                <tr key={item.patientId || index} className="border-b border-slate-200 text-slate-800 hover:bg-slate-50">
                                  <td className="break-all px-4 py-3 text-slate-700">{item.patientId}</td>
                                  <td className="px-4 py-3 font-medium text-slate-900">{getName(patient, item.patientId)}</td>
                                  <td className="px-4 py-3 text-slate-700">{s.spo2 ? `${s.spo2}%` : "-"}</td>
                                  <td className="px-4 py-3 text-slate-700">{s.bpSystolic && s.bpDiastolic ? `${s.bpSystolic}/${s.bpDiastolic}` : "-"}</td>
                                  <td className="px-4 py-3 text-slate-700">{s.stepsToday ?? s.latestSteps ?? "-"}</td>
                                  <td className="px-4 py-3 text-slate-700">{s.weightKg ? `${s.weightKg} kg` : "-"}</td>
                                  <td className="px-4 py-3 text-slate-700">{water ? `${water} ml` : "-"}{salt ? ` / Salt ${salt}` : ""}</td>
                                  <td className="px-4 py-3 text-slate-700">{latestSymptomScore(logs.symptoms || [])}</td>
                                  <td className="px-4 py-3"><StatusBadge status={item.status} /></td>
                                </tr>
                              );
                            })
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </>
              )}
            </div>
          </div>
        </main>

        <AdminSidebar open={sidebarOpen} onClose={() => setSidebarOpen(false)} />

        {engagementDetails && (
          <div className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-900/45 p-4" onClick={() => setEngagementDetails(null)}>
            <div
              className="max-h-[88vh] w-full max-w-4xl overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl"
              onClick={(event) => event.stopPropagation()}
            >
              <div className="flex items-start justify-between gap-4 border-b border-slate-200 px-5 py-4">
                <div>
                  <h2 className="text-lg font-bold text-slate-900">Patient Activity History</h2>
                  <p className="mt-1 text-sm text-slate-500">
                    {engagementDetails.patientName} · {engagementDetails.patientId}
                  </p>
                  <p className="mt-1 text-xs text-slate-400">
                    {engagementRange} · {formatActivityDate(engagementAnalytics.startDate)} - {formatActivityDate(engagementAnalytics.endDate)}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setEngagementDetails(null)}
                  className="rounded-lg border border-slate-200 p-2 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
                  aria-label="Close patient activity history"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              <div className="border-b border-slate-200 bg-slate-50 px-5 py-4">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
                  <EngagementMetricCard label="Active Days" value={`${engagementDetails.activeDays}/${engagementAnalytics.totalDays}`} detail={`${engagementDetails.percentage}% of days had any manual record`} tone="blue" />
                  <EngagementMetricCard label="Total Entries" value={engagementDetails.activities.length} detail="Manual records in this period" />
                  <EngagementMetricCard label="Complete Self-Check" value={`${engagementDetails.adherentDays}/${engagementAnalytics.totalDays}`} detail={`${engagementDetails.adherencePercentage}% completed BP + weight + symptoms`} tone="green" />
                  <EngagementMetricCard label="No Activity Days" value={engagementAnalytics.totalDays - engagementDetails.activeDays} detail="Days without a manual record" tone="amber" />
                </div>

                <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
                  {ENGAGEMENT_TYPES.map((type) => (
                    <div key={type} className="rounded-lg border border-slate-200 bg-white px-3 py-2">
                      <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">{type}</p>
                      <p className="mt-1 text-base font-bold text-slate-900">
                        {engagementDetails.typeDayCounts[type]}/{engagementAnalytics.totalDays} days
                      </p>
                    </div>
                  ))}
                </div>
              </div>

              <div className="max-h-[50vh] overflow-y-auto p-5">
                {engagementDetails.activities.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 px-4 py-10 text-center text-sm text-slate-500">
                    No BP, weight, symptom, or Water & Diet entries were recorded during this period.
                  </div>
                ) : (
                  <div className="overflow-x-auto rounded-xl border border-slate-200">
                    <table className="min-w-[620px] w-full text-sm">
                      <thead className="sticky top-0 bg-slate-100 text-slate-700">
                        <tr>
                          <th className="px-4 py-3 text-left font-semibold">Date</th>
                          <th className="px-4 py-3 text-left font-semibold">Submitted Time</th>
                          <th className="px-4 py-3 text-left font-semibold">Record Type</th>
                          <th className="px-4 py-3 text-left font-semibold">Status</th>
                        </tr>
                      </thead>
                      <tbody className="bg-white text-slate-800">
                        {engagementDetails.activities.map((activity: EngagementActivity, index: number) => (
                          <tr key={`${activity.type}-${activity.timestamp}-${index}`} className="border-b border-slate-200">
                            <td className="px-4 py-3">
                              <span className="inline-flex items-center gap-2">
                                <CalendarDays className="h-4 w-4 text-slate-400" />
                                {formatActivityDate(activity.date)}
                              </span>
                            </td>
                            <td className="px-4 py-3 text-slate-600">
                              <span className="inline-flex items-center gap-2">
                                <Clock3 className="h-4 w-4 text-slate-400" />
                                {formatActivityTime(activity)}
                              </span>
                            </td>
                            <td className="px-4 py-3 font-medium text-slate-900">{activity.type}</td>
                            <td className="px-4 py-3">
                              <span className="rounded-full border border-green-200 bg-green-50 px-3 py-1 text-xs font-semibold text-green-700">Recorded</span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

      </div>
    </div>
  );
}

function EngagementMetricCard({ label, value, detail, tone = "slate" }: any) {
  const styles = tone === "blue"
    ? "border-blue-200 bg-blue-50"
    : tone === "green"
    ? "border-emerald-200 bg-emerald-50"
    : tone === "amber"
    ? "border-amber-200 bg-amber-50"
    : "border-slate-200 bg-white";
  const valueStyle = tone === "blue" ? "text-blue-800" : tone === "green" ? "text-emerald-800" : tone === "amber" ? "text-amber-800" : "text-slate-900";
  return (
    <div className={`rounded-xl border p-4 ${styles}`}>
      <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">{label}</p>
      <p className={`mt-2 text-2xl font-bold ${valueStyle}`}>{value}</p>
      <p className="mt-1 text-xs text-slate-500">{detail}</p>
    </div>
  );
}

function ExerciseMetricCard({ label, value, detail, compact = false }: any) {
  return (
    <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
      <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">{label}</p>
      <p className={`mt-2 font-bold text-slate-900 ${compact ? "text-lg" : "text-2xl"}`}>{value}</p>
      <p className="mt-1 text-xs text-slate-500">{detail}</p>
    </div>
  );
}

function ExerciseRating({ rating }: { rating?: number | null }) {
  const value = Number(rating);
  if (!(value >= 1 && value <= 5)) {
    return <span className="rounded-full border border-slate-200 bg-slate-100 px-3 py-1 text-xs font-semibold text-slate-500">Pending</span>;
  }

  return (
    <span className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-3 py-1 text-xs font-semibold text-amber-700">
      <Star className="h-3.5 w-3.5 fill-amber-400 text-amber-400" />
      {value}/5
    </span>
  );
}

function Bar({ label, value, total }: any) {
  const percent = total > 0 ? Math.round((value / total) * 100) : 0;

  return (
    <div>
      <div className="mb-1 flex justify-between gap-3 text-sm">
        <span className="text-slate-600">{label}</span>
        <span className="font-semibold text-slate-900">{value}</span>
      </div>
      <div className="h-3 rounded-full bg-slate-100">
        <div className="h-3 rounded-full bg-blue-500" style={{ width: `${percent}%` }} />
      </div>
    </div>
  );
}

function StatusBadge({ status }: any) {
  const style =
    status === "critical"
      ? "bg-red-100 text-red-700 border-red-200"
      : status === "warning"
      ? "bg-yellow-100 text-yellow-700 border-yellow-200"
      : "bg-green-100 text-green-700 border-green-200";

  return (
    <span className={`rounded-full border px-3 py-1 text-xs font-semibold capitalize ${style}`}>
      {status || "stable"}
    </span>
  );
}
