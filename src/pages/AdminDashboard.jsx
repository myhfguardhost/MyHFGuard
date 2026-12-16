import React, { useEffect, useMemo, useRef, useState } from "react";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/lib/supabase";
import { useNavigate } from "react-router-dom";

import { loadAdminOverview, savedAdminOverview } from "@/lib/adminOverview";
import { pickWorstStatus } from "@/lib/adminAlertUtils";
import { getAlertRecordTime, getLastDataUpdate, patientAlerts } from "@/lib/adminPatientAlerts";

import AdminSidebar from "@/components/admin/AdminSidebar";
import AdminTopBar from "@/components/admin/AdminTopBar";
import AdminWarningAlerts from "@/components/admin/AdminWarningAlerts";
import AdminRecentAlerts from "@/components/admin/AdminRecentAlerts";
import AdminSummaryPanels from "@/components/admin/AdminSummaryPanels";
import AdminActivityFeed from "@/components/admin/AdminActivityFeed";
import AdminKeyMetricsPanel from "@/components/admin/AdminKeyMetricsPanel";
import PasswordHelpRequests from "@/components/admin/PasswordHelpRequests";

export default function AdminDashboard() {
  const navigate = useNavigate();
  const exportRef = useRef(null);

  const [users, setUsers] = useState([]);
  const [summary, setSummary] = useState([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [updatedAt, setUpdatedAt] = useState(null);
  const [refreshCount, setRefreshCount] = useState(0);
  const [showExportBox, setShowExportBox] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);

  const getDateTime = (value) => {
    const time = new Date(value || 0).getTime();
    return Number.isNaN(time) ? 0 : time;
  };

  const localDateKey = (date = new Date()) => {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, "0");
    const day = String(date.getDate()).padStart(2, "0");
    return `${year}-${month}-${day}`;
  };

  const latestByTime = (rows = [], getter = (row) => row?.time) => {
    return (
      [...rows]
        .filter(Boolean)
        .sort((a, b) => getDateTime(getter(b)) - getDateTime(getter(a)))[0] ||
      null
    );
  };

  const buildLatestSevenDaySummary = (rawSummary, vitalsData, todayKey) => {
    const vitals = vitalsData?.vitals || {};
    const latestHr = latestByTime(vitals.hr || []);
    const latestSpo2 = latestByTime(vitals.spo2 || []);
    const latestBp = latestByTime(vitals.bp || []);
    const latestWeight = latestByTime(vitals.weight || []);
    const latestSteps = latestByTime(vitals.steps || []);
    const todaySteps = (vitals.steps || []).find(
      (row) => String(row?.time || "").slice(0, 10) === todayKey
    );

    const observationTimes = [
      latestHr?.time,
      latestSpo2?.time,
      latestBp?.time,
      latestWeight?.time,
      latestSteps?.time,
    ].filter(Boolean);

    const lastObservation =
      observationTimes.sort(
        (a, b) => getDateTime(b) - getDateTime(a)
      )[0] || null;

    return {
      summary: {
        ...(rawSummary?.summary || {}),
        heartRate: latestHr ? Number(latestHr.avg) : null,
        spo2: latestSpo2 ? Number(latestSpo2.avg) : null,
        bpSystolic: latestBp ? Number(latestBp.systolic) : null,
        bpDiastolic: latestBp ? Number(latestBp.diastolic) : null,
        bpPulse: latestBp ? Number(latestBp.pulse) : null,
        weightKg: latestWeight ? Number(latestWeight.value) : null,
        stepsToday: todaySteps ? Number(todaySteps.count) : null,
        latestSteps: latestSteps ? Number(latestSteps.count) : null,
        lastSyncTs:
          rawSummary?.summary?.lastSyncTs ||
          lastObservation,
      },
    };
  };

  const sevenDayVitals = (item) => {
    const v = item?.vitals || {};
    const round = (value) => Math.round(Number(value) || 0);
    let weight = (v.weight || [])
      .map((row) => ({ time: row.date, value: Number(row.kg_avg) }))
      .filter((row) => row.value > 0);

    if (!(v.weight || []).length) {
      const byDay = new Map();
      (v.weightSamples || []).forEach((row) => {
        const day = new Date(Date.parse(row.time_ts) + 8 * 3600000).toISOString().slice(0, 10);
        byDay.set(day, [...(byDay.get(day) || []), Number(row.kg)]);
      });
      weight = [...byDay.entries()]
        .map(([time, values]) => ({
          time,
          value: Number((values.reduce((sum, kg) => sum + kg, 0) / values.length).toFixed(1)),
        }))
        .sort((a, b) => a.time.localeCompare(b.time));
    }

    return {
      vitals: {
        hr: (v.hr || []).map((r) => ({ time: r.date, min: round(r.hr_min), avg: round(r.hr_avg), max: round(r.hr_max) })),
        spo2: (v.spo2 || []).map((r) => ({ time: r.date, min: round(r.spo2_min), avg: round(r.spo2_avg), max: round(r.spo2_max) })),
        steps: (v.steps || []).map((r) => ({ time: r.date, count: round(r.steps_total) })),
        bp: (v.bp || []).map((r) => ({
          time: `${r.reading_date}T${r.reading_time}`,
          systolic: r.systolic,
          diastolic: r.diastolic,
          pulse: r.pulse,
        })),
        weight,
      },
    };
  };

  const showOverview = (overview) => {
    const todayKey = localDateKey(new Date());
    const checkedAt = new Date().toISOString();
    const patientRows = [...overview.patients].sort(
      (a, b) => getDateTime(b.created_at) - getDateTime(a.created_at)
    );

    const detailed = patientRows.map((patient) => {
      const patientId = patient.patient_id;
      const item = overview.data[patientId] || {};
      const vitalsData = sevenDayVitals(item);
      const summaryData = buildLatestSevenDaySummary({ summary: item.summary }, vitalsData, todayKey);
      const alerts = patientAlerts(patientId, item).map((alert) => ({
        ...alert,
        record: getAlertRecordTime(item, alert.id, checkedAt),
      }));

      return {
        patientId,
        patientInfo: {
          patient: {
            ...(item.patient || {}),
            full_name: patient.full_name || null,
            assigned_user_id: patient.assigned_user_id || null,
          },
        },
        summaryData,
        vitalsData,
        weeklyStatus: item.weeklyStatus,
        waterSaltLog: item.logs?.waterSalt?.[0] || null,
        lastDataUpdate: getLastDataUpdate(item),
        alerts,
        status: pickWorstStatus(alerts),
        createdAt: summaryData.summary.lastSyncTs || patient.created_at || "",
      };
    });

    detailed.sort((a, b) => getDateTime(b.createdAt) - getDateTime(a.createdAt));
    setUsers(patientRows);
    setSummary(detailed);
    setLoading(false);
  };

  async function fetchAll() {
    try {
      setRefreshing(true);
      setError("");
      showOverview(await loadAdminOverview());
      setUpdatedAt(new Date());
    } catch (e) {
      console.error("[AdminDashboard] fetchAll error", e);

      const message = e instanceof Error ? e.message : String(e);
      setError(message);

      if (message.toLowerCase().includes("session has expired")) {
        await supabase.auth.signOut();
        navigate("/admin/login", { replace: true });
      }
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }

  useEffect(() => {
    const saved = savedAdminOverview();
    if (saved) showOverview(saved);
    fetchAll();
    const timer = setInterval(fetchAll, 600000);
    return () => clearInterval(timer);
  }, []);

  const refreshAll = () => {
    setRefreshCount((count) => count + 1);
    fetchAll();
  };

  const dashboardData = useMemo(() => {
    const totalPatients = users.length;
    const activePatients = summary.length;

    let avgSpo2 = 0;
    let avgHr = 0;
    let avgSteps = 0;

    let spo2Count = 0;
    let hrCount = 0;
    let stepsCount = 0;



    summary.forEach((item) => {
      const vitals = item.vitalsData?.vitals || {};
      const spo2Values = (vitals.spo2 || [])
        .map((row) => Number(row?.avg))
        .filter((value) => Number.isFinite(value) && value > 0);
      const hrValues = (vitals.hr || [])
        .map((row) => Number(row?.avg))
        .filter((value) => Number.isFinite(value) && value > 0);
      const stepValues = (vitals.steps || [])
        .map((row) => Number(row?.count))
        .filter((value) => Number.isFinite(value) && value >= 0);

      spo2Values.forEach((value) => {
        avgSpo2 += value;
        spo2Count++;
      });

      hrValues.forEach((value) => {
        avgHr += value;
        hrCount++;
      });

      stepValues.forEach((value) => {
        avgSteps += value;
        stepsCount++;
      });
    });

    return {
      totalPatients,
      activePatients,
      newThisMonth: users.length,
      avgSpo2: spo2Count ? Math.round(avgSpo2 / spo2Count) : "-",
      avgHr: hrCount ? Math.round(avgHr / hrCount) : "-",
      avgSteps: stepsCount ? Math.round(avgSteps / stepsCount) : "-",
    };
  }, [users, summary]);

  const exportExcel = async () => {
    const XLSX = await import("xlsx");
    const rows = summary.map((item) => {
      const patient = item.patientInfo?.patient || {};
      const s = item.summaryData?.summary || {};

      const latestSpo2 =
        item.vitalsData?.vitals?.spo2 &&
        item.vitalsData.vitals.spo2.length > 0
          ? item.vitalsData.vitals.spo2[
              item.vitalsData.vitals.spo2.length - 1
            ]?.avg
          : "";

      const latestWeight =
        item.vitalsData?.vitals?.weight &&
        item.vitalsData.vitals.weight.length > 0
          ? item.vitalsData.vitals.weight[
              item.vitalsData.vitals.weight.length - 1
            ]?.value
          : "";

      return {
        "Patient ID": item.patientId,
        "First Name": patient.first_name || "",
        "Last Name": patient.last_name || "",
        "Date of Birth": patient.dob || "",
        "Heart Rate": s.heartRate ?? "",
        "BP Systolic": s.bpSystolic ?? "",
        "BP Diastolic": s.bpDiastolic ?? "",
        Pulse: s.bpPulse ?? "",
        "Steps Today": s.stepsToday ?? "",
        "Distance Today": s.distanceToday ?? "",
        "Latest SpO2": latestSpo2 ?? "",
        "Latest Weight": latestWeight ?? "",
        Status: item.status,
        "Primary Alert": item.alerts?.[0]?.title || "",
        "Alert Detail": item.alerts?.[0]?.message || "",
      };
    });

    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.json_to_sheet(rows);
    XLSX.utils.book_append_sheet(wb, ws, "Admin Dashboard");
    XLSX.writeFile(wb, "admin_dashboard_report.xlsx");
    toast.success("Excel file downloaded");
  };

  const exportPDF = async () => {
    try {
      if (!exportRef.current) return;
      const [{ default: html2canvas }, { jsPDF }] = await Promise.all([import("html2canvas"), import("jspdf")]);

      const canvas = await html2canvas(exportRef.current, {
        scale: 2,
        useCORS: true,
        backgroundColor: "#eef2f7",
        onclone: (page) => {
          page.querySelectorAll("details").forEach((row) => {
            row.open = true;
          });
          page.querySelectorAll("[data-scroll-box]").forEach((box) => {
            if (box.dataset.scrollBox === "part") {
              box.style.height = "440px";
              box.style.flex = "none";
              return;
            }
            box.style.height = "auto";
            box.style.maxHeight = "none";
            box.style.overflow = "visible";
          });
        },
      });

      const imgData = canvas.toDataURL("image/png");
      const pdf = new jsPDF("p", "pt", "a4");

      const pageWidth = pdf.internal.pageSize.getWidth();
      const pageHeight = pdf.internal.pageSize.getHeight();
      const imgWidth = pageWidth - 40;
      const imgHeight = (canvas.height * imgWidth) / canvas.width;

      let heightLeft = imgHeight;
      let position = 40;

      pdf.setFontSize(16);
      pdf.text("MyHFGuard Admin Dashboard Report", 20, 25);
      pdf.addImage(imgData, "PNG", 20, position, imgWidth, imgHeight);

      heightLeft -= pageHeight - 40;

      while (heightLeft > 0) {
        position = heightLeft - imgHeight + 40;
        pdf.addPage();
        pdf.addImage(imgData, "PNG", 20, position, imgWidth, imgHeight);
        heightLeft -= pageHeight;
      }

      pdf.save("admin_dashboard_report.pdf");
      toast.success("PDF downloaded");
    } catch (e) {
      console.error(e);
      toast.error("Failed to export PDF");
    }
  };

  const goToPatient = (patientId) => {
    navigate(`/admin/patient/${patientId}`, {
      state: { from: "/admin/dashboard" },
    });
  };


  return (
    <div className="min-h-screen bg-[#eef2f7]">
      <div className="flex min-h-screen w-full">
        <div ref={exportRef} className="min-w-0 flex-1">
          <main className="min-w-0 p-4 sm:p-5 lg:p-6">
            <div className="mx-auto w-full max-w-7xl">
              <AdminTopBar
                title="Dashboard"
                subtitle="Monitor patient status and health data from the latest 7 days."
                showExportBox={showExportBox}
                setShowExportBox={setShowExportBox}
                exportPDF={exportPDF}
                exportExcel={exportExcel}
                onRefresh={refreshAll}
                refreshing={refreshing}
                updatedAt={updatedAt}
                onMenuClick={() => setSidebarOpen((prev) => !prev)}
              />

              {error ? (
                <div className="mb-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-600">
                  {error}
                </div>
              ) : null}

              {loading ? (
                <div className="flex items-center gap-3 rounded-xl border border-slate-200 bg-white p-8 text-slate-700 shadow-sm">
                  <Loader2 className="animate-spin" size={18} />
                  Loading dashboard...
                </div>
              ) : (
                <>
                  <AdminSummaryPanels summary={summary} />

                  <AdminWarningAlerts summary={summary} goToPatient={goToPatient} />

                  <div className="mb-5 grid grid-cols-1 gap-5 xl:grid-cols-2">
                    <AdminRecentAlerts summary={summary} goToPatient={goToPatient} />
                    <div className="flex flex-col gap-5 xl:h-[560px]" data-scroll-box>
                      <PasswordHelpRequests refreshCount={refreshCount} />
                      <AdminActivityFeed summary={summary} />
                    </div>
                  </div>

                  <AdminKeyMetricsPanel
                    dashboardData={dashboardData}
                    summary={summary}
                  />
                </>
              )}
            </div>
          </main>
        </div>

        <AdminSidebar
          open={sidebarOpen}
          onClose={() => setSidebarOpen(false)}
        />
      </div>
    </div>
  );
}
