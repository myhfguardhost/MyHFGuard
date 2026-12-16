import { englishDate, englishDateTime } from "@/lib/adminDate";
import { useEffect, useMemo, useState } from "react";
import { patientDisplayName } from "@/lib/patientName";
import { useNavigate } from "react-router-dom";
import {
  AlertTriangle,
  CircleAlert,
  Clock,
  Loader2,
  Send,
  Search,
  TriangleAlert,
} from "lucide-react";
import { toast } from "sonner";


import {
  sendPatientNotification,
} from "@/lib/api";
import { loadAdminOverview, savedAdminOverview, type AdminOverview } from "@/lib/adminOverview";
import { getAlertRecordTime, patientAlerts } from "@/lib/adminPatientAlerts";


import AdminSidebar from "@/components/admin/AdminSidebar";
import AdminTopBar from "@/components/admin/AdminTopBar";

export default function AdminAlerts() {
  const navigate = useNavigate();


  const [alerts, setAlerts] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [searchText, setSearchText] = useState("");


  useEffect(() => {
    const saved = savedAdminOverview();
    if (saved) showOverview(saved);
    fetchAlerts();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);


  const getDateTime = (value: any) => {
    const time = new Date(value || 0).getTime();
    return Number.isNaN(time) ? 0 : time;
  };


  const showOverview = (overview: AdminOverview) => {
    const evaluatedAt = new Date().toISOString();
    const patientRows = [...overview.patients].sort((a: any, b: any) => getDateTime(b.created_at) - getDateTime(a.created_at));

    const allAlerts = patientRows.map((patient) => {
      const patientId = patient.patient_id;
      const fullData = overview.data[patientId];
      const patientName = patientDisplayName([fullData?.profile, patient, fullData?.patient]);
      return patientAlerts(patientId, fullData).map((alert: any) => {
        const recordTime = getAlertRecordTime(fullData, String(alert.id || ""), evaluatedAt);
        return {
          ...alert,
          alertKey: `${patientId}-${alert.id}`,
          patientId,
          patientName,
          createdAt: recordTime.value,
          dateOnly: recordTime.dateOnly,
          timeLabel: recordTime.label,
        };
      });
    });

    const levelRank: Record<string, number> = {
      critical: 2,
      warning: 1,
      stable: 0,
    };

    const flattened = allAlerts.flat().sort((a: any, b: any) => {
      const levelDifference =
        (levelRank[b.level] || 0) - (levelRank[a.level] || 0);

      if (levelDifference !== 0) return levelDifference;

      const timeDifference =
        getDateTime(b.createdAt) - getDateTime(a.createdAt);

      if (timeDifference !== 0) return timeDifference;

      return String(a.patientName || "").localeCompare(
        String(b.patientName || "")
      );
    });

    setAlerts(flattened);
    setLoading(false);
  };


  const fetchAlerts = async () => {
    try {
      setRefreshing(true);
      setError("");
      showOverview(await loadAdminOverview());
    } catch (e: any) {
      console.error(e);
      setError(e.message || "Failed to load alerts");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };


  const filteredAlerts = useMemo(() => {
    const keyword = searchText.trim().toLowerCase();


    if (!keyword) return alerts;


    return alerts.filter((alert) => {
      return (
        alert.patientName?.toLowerCase().includes(keyword) ||
        alert.title?.toLowerCase().includes(keyword) ||
        alert.message?.toLowerCase().includes(keyword) ||
        alert.level?.toLowerCase().includes(keyword)
      );
    });
  }, [alerts, searchText]);


  const getAlertBoxClass = (level: string) => {
    if (level === "critical") {
      return "border-red-200 bg-red-50";
    }


    if (level === "warning") {
      return "border-amber-200 bg-amber-50";
    }


    return "border-blue-200 bg-blue-50";
  };


  const getAlertBadgeClass = (level: string) => {
    if (level === "critical") {
      return "bg-red-100 text-red-700 border-red-200";
    }


    if (level === "warning") {
      return "bg-amber-100 text-amber-700 border-amber-200";
    }


    return "bg-blue-100 text-blue-700 border-blue-200";
  };


  const formatDateTime = (value: any, dateOnly = false) => {
    if (!value) return "N/A";

    const text = String(value);
    const date = new Date(
      dateOnly && /^\d{4}-\d{2}-\d{2}$/.test(text)
        ? `${text}T12:00:00`
        : text
    );

    if (Number.isNaN(date.getTime())) return "N/A";

    return dateOnly ? englishDate(date) : englishDateTime(date);
  };


  const goToPatient = (patientId: string) => {
    navigate(`/admin/patient/${patientId}`, {
      state: { from: "/admin/alerts" },
    });
  };


  const sendAlertNotification = async (alert: any) => {
    try {
      await sendPatientNotification({ patientId: alert.patientId, title: alert.title, message: alert.message, alertType: alert.type || alert.level, sourceAlertId: alert.alertKey });
      toast.success("MyHFGuard notification sent to the patient");
    } catch (error: any) {
      toast.error(error?.message || "Failed to send notification");
    }
  };


  return (
    <div className="min-h-screen bg-[#eef2f7]">
      <div className="flex min-h-screen w-full">
        <main className="min-w-0 flex-1 p-4 sm:p-5 lg:p-6">
          <div className="mx-auto w-full max-w-7xl">
            <AdminTopBar
              title="Alert Center"
              subtitle="Review alerts calculated from each patient’s latest records within the last 7 days."
              onRefresh={fetchAlerts}
              refreshing={refreshing}
              onMenuClick={() => setSidebarOpen((prev) => !prev)}
              showExport={false}
            />


            {error && (
              <div className="mb-4 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-600">
                {error}
              </div>
            )}


            <div className="mb-5 rounded-2xl border border-slate-200 bg-white p-4 text-slate-900 shadow-sm">
              <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
                <div>
                  <h2 className="text-xl font-bold text-slate-900">
                    Active Alerts
                  </h2>
                  <p className="mt-1 text-sm text-slate-500">
                    Alerts are sorted by severity then by latest record time.
                  </p>
                </div>


                <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
                  <div className="flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-3 py-2">
                    <Search className="h-4 w-4 text-slate-400" />
                    <input
                      value={searchText}
                      onChange={(e) => setSearchText(e.target.value)}
                      placeholder="Search alert..."
                      className="w-full bg-white text-sm text-slate-900 outline-none placeholder:text-slate-400 sm:w-64"
                    />
                  </div>


                  <div className="w-fit rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold text-slate-600">
                    {filteredAlerts.length} alert(s)
                  </div>
                </div>
              </div>
            </div>


            {loading ? (
              <div className="flex min-h-[320px] items-center justify-center rounded-2xl border border-slate-200 bg-white shadow-sm">
                <div className="flex items-center gap-3 text-slate-700">
                  <Loader2 className="h-6 w-6 animate-spin" />
                  <span className="font-medium">Loading alerts...</span>
                </div>
              </div>
            ) : filteredAlerts.length === 0 ? (
              <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-slate-500 shadow-sm">
                <AlertTriangle className="mx-auto mb-3 h-10 w-10 text-slate-400" />
                <p className="font-medium text-slate-700">
                  No active alerts found.
                </p>
                <p className="mt-1 text-sm text-slate-500">
                  Patient alerts will appear here.
                </p>
              </div>
            ) : (
              <div className="space-y-4">
                {filteredAlerts.map((alert) => (
                  <div
                    key={alert.alertKey}
                    className={`rounded-2xl border p-4 text-slate-900 shadow-sm ${getAlertBoxClass(
                      alert.level
                    )}`}
                  >
                    <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
                      <div className="flex min-w-0 gap-3">
                        <div className="shrink-0 pt-1">
                          {alert.level === "critical" ? (
                            <TriangleAlert className="h-5 w-5 text-red-600" />
                          ) : alert.level === "info" ? (
                            <Clock className="h-5 w-5 text-blue-600" />
                          ) : (
                            <CircleAlert className="h-5 w-5 text-amber-600" />
                          )}
                        </div>


                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span
                              className={`rounded-full border px-3 py-1 text-xs font-bold uppercase ${getAlertBadgeClass(
                                alert.level
                              )}`}
                            >
                              {alert.level}
                            </span>


                            <p className="text-sm text-slate-500">
                              {alert.timeLabel || "Latest record"}: {formatDateTime(
                                alert.createdAt,
                                alert.dateOnly
                              )}
                            </p>
                          </div>


                          <h3 className="mt-2 break-words text-lg font-bold text-slate-900">
                            {alert.title} — {alert.patientName}
                          </h3>


                          <p className="mt-1 break-words text-sm leading-relaxed text-slate-700">
                            {alert.message}
                          </p>
                        </div>
                      </div>


                      <div className="flex shrink-0 flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() => goToPatient(alert.patientId)}
                          className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700"
                        >
                          View Patient
                        </button>


                        <button
                          type="button"
                          onClick={() => sendAlertNotification(alert)}
                          className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700"
                        >
                          <Send className="h-4 w-4" />
                          Send via MyHFGuard
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </main>


        <AdminSidebar
          open={sidebarOpen}
          onClose={() => setSidebarOpen(false)}
        />
      </div>
    </div>
  );
}
