import { englishDateTime } from "@/lib/adminDate";
import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { KeyRound, Loader2 } from "lucide-react";

import {
  getAdminPasswordHelpRequests,
  PasswordHelpRequest,
} from "@/lib/api";

export default function PasswordHelpRequests({ refreshCount = 0 }: { refreshCount?: number }) {
  const navigate = useNavigate();
  const [requests, setRequests] = useState<PasswordHelpRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const loadRequests = async () => {
    try {
      setLoading(true);
      setError("");
      const result = await getAdminPasswordHelpRequests();
      setRequests(result.requests || []);
    } catch (requestError: any) {
      setError(requestError?.message || "Failed to load password-help requests.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadRequests();
    const timer = window.setInterval(loadRequests, 60000);
    return () => window.clearInterval(timer);
  }, [refreshCount]);

  return (
    <section data-scroll-box className="shrink-0 overflow-hidden rounded-2xl border border-slate-200 bg-white text-slate-900 shadow-sm">
      <div className="-mb-px flex items-center justify-between gap-3 border-b border-slate-200 px-5 py-3">
        <div className="min-w-0">
          <h2 className="flex items-center gap-2 font-semibold">
            <KeyRound className="h-4 w-4 shrink-0 text-slate-500" aria-hidden="true" />
            Password Help Requests
          </h2>
          <p className="text-sm text-slate-600">
            {requests.length === 0 && !loading && !error ? "No pending requests." : "Patients awaiting login assistance"}
          </p>
        </div>

        <span className="w-fit shrink-0 whitespace-nowrap rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold text-slate-700">
          {requests.length} pending
        </span>
      </div>

      {loading && requests.length === 0 ? (
        <div className="flex items-center justify-center gap-2 px-4 py-8 text-sm text-slate-500">
          <Loader2 className="h-4 w-4 animate-spin" />
          Loading password-help requests...
        </div>
      ) : error ? (
        <div className="px-4 py-6 text-sm text-red-600">{error}</div>
      ) : requests.length === 0 ? null : (
        <div data-scroll-box className="max-h-[170px] space-y-2 overflow-y-auto p-3 [scrollbar-color:#cbd5e1_transparent] [scrollbar-width:thin]">
          {requests.map((request) => (
            <div
              key={request.id}
              className="flex items-center justify-between gap-3 rounded-xl border border-violet-200 bg-violet-50 px-4 py-3"
            >
              <div>
                <p className="text-sm font-semibold text-slate-900">
                  {String(request.assigned_user_id || "").toUpperCase()}
                </p>
                <p className="mt-0.5 text-xs text-slate-500">
                  Requested {englishDateTime(request.created_at)}
                </p>
              </div>

              <button
                type="button"
                onClick={() =>
                  navigate(`/admin/patient/${request.patient_id}`, {
                    state: { from: "/admin/dashboard" },
                  })
                }
                className="h-8 shrink-0 rounded-lg bg-cyan-600 px-3 text-xs font-semibold text-white hover:bg-cyan-500"
              >
                View Profile
              </button>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
