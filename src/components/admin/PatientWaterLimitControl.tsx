import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { updateAdminPatientWaterLimit } from "@/lib/api";
import { englishDate } from "@/lib/adminDate";
import { toast } from "sonner";

export default function PatientWaterLimitControl({
  patientId,
  initialLimit,
  patientEntry,
  onUpdated,
}: {
  patientId: string;
  initialLimit?: number | null;
  patientEntry?: { water_limit_ml: number; entry_date: string } | null;
  onUpdated?: (limit: number | null) => void;
}) {
  const [limit, setLimit] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setLimit(initialLimit ? String(initialLimit) : "");
  }, [initialLimit, patientId]);

  const save = async () => {
    const waterLimitMl = Number(limit) || null;

    try {
      setSaving(true);
      const result = await updateAdminPatientWaterLimit(patientId, waterLimitMl);
      onUpdated?.(result.waterLimitMl);
      toast.success(result.waterLimitMl ? "Daily water limit updated." : "Daily water limit removed.");
    } catch (error: any) {
      toast.error(error?.message || "Failed to update water limit.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card className="border-slate-200 bg-white text-slate-900 shadow-sm">
      <CardHeader className="pb-3">
        <CardTitle className="text-lg text-slate-900">Daily Water Limit</CardTitle>
        <p className="text-sm text-slate-500">
          If you set a limit, the patient cannot change it. If empty, the patient enters it.
        </p>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
          <div className="flex-1 space-y-1.5">
            <Label htmlFor="water-limit">Water limit (ml)</Label>
            <Input
              id="water-limit"
              inputMode="numeric"
              maxLength={6}
              value={limit}
              onChange={(event) => setLimit(event.target.value.replace(/\D/g, ""))}
              className="bg-white"
            />
          </div>
          <Button onClick={save} disabled={saving} className="bg-emerald-600 text-white hover:bg-emerald-700">
            {saving ? "Saving..." : "Update Limit"}
          </Button>
        </div>
        <div className="rounded-lg bg-sky-50 px-3 py-2 text-sm text-slate-700">
          {initialLimit ? (
            <>
              Set by care team: <span className="font-semibold text-slate-900">{initialLimit} ml</span> (locked for the patient)
            </>
          ) : patientEntry ? (
            <>
              Entered by patient: <span className="font-semibold text-slate-900">{patientEntry.water_limit_ml} ml</span> on{" "}
              {englishDate(`${patientEntry.entry_date}T12:00:00`)}
            </>
          ) : (
            "The patient has not entered a water limit yet."
          )}
        </div>
      </CardContent>
    </Card>
  );
}
