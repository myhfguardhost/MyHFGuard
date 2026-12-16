import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { updateAdminPatientWaterLimit } from "@/lib/api";
import { toast } from "sonner";

export default function PatientWaterLimitControl({
  patientId,
  initialLimit,
  onUpdated,
}: {
  patientId: string;
  initialLimit?: number | null;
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
          Shown in the patient&apos;s app and website water page. If empty, the patient enters it.
        </p>
      </CardHeader>
      <CardContent>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
          <div className="flex-1 space-y-1.5">
            <Label htmlFor="water-limit">Water limit (ml)</Label>
            <Input
              id="water-limit"
              inputMode="numeric"
              maxLength={6}
              placeholder="Example: 1500"
              value={limit}
              onChange={(event) => setLimit(event.target.value.replace(/\D/g, ""))}
              className="bg-white"
            />
          </div>
          <Button onClick={save} disabled={saving} className="bg-emerald-600 text-white hover:bg-emerald-700">
            {saving ? "Saving..." : "Update Limit"}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
