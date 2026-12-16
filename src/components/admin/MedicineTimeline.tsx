import { useEffect, useRef, useState } from "react";
import { ArrowDown, ArrowUp } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { MedicineHistoryRow } from "@/lib/api";
import { englishDate } from "@/lib/adminDate";

type Step = {
  id: string;
  date: string;
  dose: string | null;
  timing: string | null;
  note: string;
  direction?: "up" | "down";
  stopped?: boolean;
};

type Medicine = { name: string; active: boolean; steps: Step[] };

const UNIT_IN_MCG: Record<string, number> = { mcg: 1, ug: 1, "µg": 1, mg: 1000, g: 1000000 };

function doseSize(dose: string | null) {
  const match = String(dose || "").match(/^(\d+(?:\.\d+)?)(?:\/\d+(?:\.\d+)?)?\s*([a-zµ]*)$/i);
  if (!match) return null;
  const unit = match[2].toLowerCase();
  return { amount: Number(match[1]) * (UNIT_IN_MCG[unit] || 1), kind: UNIT_IN_MCG[unit] ? "weight" : unit };
}

function changeNote(before: MedicineHistoryRow, after: MedicineHistoryRow): Pick<Step, "note" | "direction"> {
  if (before.dose === after.dose) return { note: "Time changed" };
  const from = doseSize(before.dose);
  const to = doseSize(after.dose);
  const also = before.timing === after.timing ? "" : ", time changed";
  if (!from || !to || from.kind !== to.kind || from.amount === to.amount) return { note: `Dose changed${also}` };
  return to.amount > from.amount
    ? { note: `Dose increased${also}`, direction: "up" }
    : { note: `Dose decreased${also}`, direction: "down" };
}

function buildMedicines(history: MedicineHistoryRow[]): Medicine[] {
  const groups = new Map<string, MedicineHistoryRow[]>();
  [...history]
    .sort((a, b) => Date.parse(a.effective_from) - Date.parse(b.effective_from))
    .forEach((row) => {
      const key = row.medicine_name.toLowerCase();
      groups.set(key, [...(groups.get(key) || []), row]);
    });

  return [...groups.values()]
    .map((rows) => {
      const steps: Step[] = [];
      rows.forEach((row, index) => {
        const before = rows[index - 1];
        const continued = before && before.effective_to === row.effective_from;
        steps.push({
          id: row.id,
          date: row.effective_from,
          dose: row.dose,
          timing: row.timing,
          ...(!before ? { note: "First recorded" } : continued ? changeNote(before, row) : { note: "Started again" }),
        });
        if (row.effective_to && rows[index + 1]?.effective_from !== row.effective_to) {
          steps.push({ id: `${row.id}-stopped`, date: row.effective_to, dose: null, timing: null, note: "Removed from the list", stopped: true });
        }
      });
      const last = rows[rows.length - 1];
      return { name: last.medicine_name, active: !last.effective_to, steps };
    })
    .sort((a, b) => Number(b.active) - Number(a.active) || a.name.localeCompare(b.name));
}

function StatusPill({ active }: { active: boolean }) {
  return (
    <span data-pdf-pill className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${active ? "bg-emerald-100 text-emerald-800" : "bg-slate-200 text-slate-700"}`}>
      {active ? "Active" : "Stopped"}
    </span>
  );
}

function monthOf(date: string) {
  return englishDate(date).replace(/^\d+\s/, "");
}

function buildMonths(medicines: Medicine[]) {
  const months = new Map<string, { label: string; at: number; slots: number }>();
  medicines.forEach((medicine) => {
    const count = new Map<string, number>();
    medicine.steps.forEach((step) => {
      const label = monthOf(step.date);
      count.set(label, (count.get(label) || 0) + 1);
      const at = Date.parse(step.date);
      const month = months.get(label) || { label, at, slots: 1 };
      months.set(label, { label, at: Math.min(month.at, at), slots: Math.max(month.slots, count.get(label)!) });
    });
  });
  return [...months.values()].sort((a, b) => a.at - b.at);
}

function StepCell({ step, latest, first, inside, monthStart }: { step?: Step; latest: boolean; first: boolean; inside: boolean; monthStart: boolean }) {
  const cell = `relative h-[112px] snap-start border-t border-slate-200 px-3 py-3 align-top ${monthStart ? "border-l" : ""}`;
  if (!step) {
    return <td className={cell}>{inside && <span className="absolute left-0 right-0 top-[51px] h-0.5 bg-blue-200" aria-hidden="true" />}</td>;
  }

  const pill = step.stopped
    ? "border-slate-300 bg-white text-slate-600"
    : latest
      ? "border-blue-700 bg-blue-700 text-white"
      : "border-blue-200 bg-blue-50 text-blue-900";
  const Arrow = step.direction === "up" ? ArrowUp : step.direction === "down" ? ArrowDown : null;

  return (
    <td className={cell}>
      {!first && <span className="absolute left-0 top-[51px] h-0.5 w-3 bg-blue-200" aria-hidden="true" />}
      {!latest && <span className="absolute left-6 right-0 top-[51px] h-0.5 bg-blue-200" aria-hidden="true" />}
      <p className="h-4 whitespace-nowrap text-xs font-medium leading-4 text-slate-600">{englishDate(step.date)}</p>
      <span data-pdf-pill className={`relative mt-2 inline-flex h-8 items-center whitespace-nowrap rounded-full border px-3 text-sm font-semibold ${pill}`}>
        {step.stopped ? "Stopped" : step.dose || "No dose"}
      </span>
      <p className="mt-1 text-sm leading-5 text-slate-900">{step.timing}</p>
      <p className="flex items-center gap-1 text-xs leading-4 text-slate-600">
        {step.note}
        {Arrow && <Arrow className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />}
      </p>
    </td>
  );
}

function MedicineRow({ medicine, months }: { medicine: Medicine; months: ReturnType<typeof buildMonths> }) {
  let shown = 0;
  const last = medicine.steps[medicine.steps.length - 1];
  const now = medicine.active ? [last.dose, last.timing].filter(Boolean).join(", ") : "";
  return (
    <tr>
      <th scope="row" className="sticky left-0 z-10 border-t border-slate-200 bg-white px-3 py-3 text-left align-top shadow-[-2px_0_0_#fff] sm:px-4">
        <p className="break-words text-sm font-semibold sm:text-base">{medicine.name}</p>
        {now && <p className="mt-0.5 text-xs font-normal leading-4 text-slate-700">{now}</p>}
        <span className="mt-1.5 inline-block"><StatusPill active={medicine.active} /></span>
      </th>
      {months.flatMap((month) => {
        const steps = medicine.steps.filter((step) => monthOf(step.date) === month.label);
        return Array.from({ length: month.slots }, (_, slot) => {
          const step = steps[slot];
          if (step) shown += 1;
          return (
            <StepCell
              key={`${month.label}-${slot}`}
              step={step}
              first={shown === 1}
              latest={shown === medicine.steps.length}
              inside={shown > 0 && shown < medicine.steps.length}
              monthStart={slot === 0}
            />
          );
        });
      })}
    </tr>
  );
}

function MedicineTable({ medicines }: { medicines: Medicine[] }) {
  const boxRef = useRef<HTMLDivElement>(null);
  const nameRef = useRef<HTMLTableCellElement>(null);
  const [slides, setSlides] = useState(false);
  const [slotWidth, setSlotWidth] = useState(150);
  const months = buildMonths(medicines);
  const slots = months.reduce((total, month) => total + month.slots, 0);

  useEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    const fit = () => {
      const space = box.clientWidth - (nameRef.current?.offsetWidth || 0);
      setSlotWidth(space / Math.max(1, Math.floor(space / 150)));
      box.scrollLeft = box.scrollWidth;
      setSlides(box.scrollWidth > box.clientWidth + 2);
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(box);
    return () => observer.disconnect();
  }, [slots, medicines.length, slotWidth]);

  return (
    <>
      {slides && <p data-pdf-hide className="mb-2 text-sm text-slate-600">Showing the latest changes. Slide the table sideways to see earlier months.</p>}
      <div className="relative">
        <span data-pdf-hide className="absolute inset-y-3 left-0 z-20 w-0.5 bg-slate-200" aria-hidden="true" />
        <div ref={boxRef} data-pdf-fit tabIndex={0} aria-label="Medicine changes by month" className="snap-x snap-mandatory scroll-pl-[var(--name-width)] overflow-x-auto rounded-xl border border-slate-200 [scrollbar-color:#94a3b8_transparent] [scrollbar-width:thin]">
          <table className="w-full table-fixed border-separate border-spacing-0" style={{ minWidth: `calc(var(--name-width) + ${slots * slotWidth}px)` }}>
            <colgroup>
              <col style={{ width: "var(--name-width)" }} />
              {Array.from({ length: slots }, (_, index) => <col key={index} />)}
            </colgroup>
            <thead>
              <tr className="bg-slate-100 text-sm font-semibold text-slate-900">
                <th ref={nameRef} scope="col" className="sticky left-0 z-10 bg-slate-100 px-3 py-2.5 text-left shadow-[-2px_0_0_#f1f5f9] sm:px-4">Medicine</th>
                {months.map((month) => (
                  <th key={month.label} scope="colgroup" colSpan={month.slots} className="border-l border-slate-200 px-3 py-2.5 text-left">{month.label}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {medicines.map((medicine) => <MedicineRow key={medicine.name} medicine={medicine} months={months} />)}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}

export default function MedicineTimeline({ history, current }: { history: MedicineHistoryRow[]; current: any[] }) {
  const medicines = buildMedicines(history);

  return (
    <Card className="overflow-hidden border-slate-200 bg-white text-slate-900 shadow-sm">
      <CardHeader className="pb-3">
        <CardTitle className="text-slate-900">Medication Records</CardTitle>
        <p className="text-sm text-slate-500">
          {medicines.length > 0
            ? "Every dose and time change, by medicine and month. Only months with a change are shown."
            : "Changes will appear here after the patient updates their medicine list."}
        </p>
      </CardHeader>
      <CardContent>
        {medicines.length > 0 ? (
          <div className="[--name-width:132px] sm:[--name-width:180px]">
            <MedicineTable medicines={medicines} />
          </div>
        ) : current.length > 0 ? (
          <ul className="divide-y divide-slate-200 rounded-xl border border-slate-200">
            {current.map((row, index) => (
              <li key={row.id || index} className="flex items-center justify-between gap-3 px-4 py-3 text-sm">
                <span className="font-semibold">{row.name || row.medication_name || row.class || "-"}</span>
                <span className="text-slate-600">{row.schedule || row.frequency || row.notify_hour || "-"}</span>
              </li>
            ))}
          </ul>
        ) : (
          <div className="rounded-lg border border-slate-200 bg-slate-50 py-8 text-center text-sm text-slate-500">No medicine recorded.</div>
        )}
      </CardContent>
    </Card>
  );
}
