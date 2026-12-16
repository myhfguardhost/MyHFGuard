import { useState } from "react";
import { format, isValid, parseISO } from "date-fns";
import { CalendarDays } from "lucide-react";
import { Calendar } from "@/components/ui/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";

function toDate(value?: string) {
  const date = value ? parseISO(value) : undefined;
  return date && isValid(date) ? date : undefined;
}

export default function AdminDatePicker({
  id,
  value,
  onChange,
  min,
  max,
  openAt,
  clearable = false,
  invalid = false,
  className,
}: {
  id?: string;
  value: string;
  onChange: (value: string) => void;
  min?: string;
  max?: string;
  openAt?: Date;
  clearable?: boolean;
  invalid?: boolean;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const selected = toDate(value);
  const first = toDate(min);
  const last = toDate(max);
  const thisYear = new Date().getFullYear();

  const choose = (next: string) => {
    onChange(next);
    setOpen(false);
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          id={id}
          aria-invalid={invalid}
          className={cn(
            "flex h-10 w-full items-center justify-between gap-3 rounded-md border bg-white px-3 text-sm font-normal text-slate-900",
            invalid ? "border-red-500" : "border-input",
            className
          )}
        >
          <span className={selected ? "" : "text-slate-500"}>{selected ? format(selected, "d MMM yyyy") : "Choose a date"}</span>
          <CalendarDays className="h-4 w-4 text-slate-500" aria-hidden="true" />
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-auto bg-white p-0 text-slate-900" align="start">
        <Calendar
          mode="single"
          selected={selected}
          onSelect={(date) => date && choose(format(date, "yyyy-MM-dd"))}
          defaultMonth={selected ?? openAt ?? last}
          captionLayout="dropdown"
          startMonth={first ?? new Date(thisYear - 120, 0, 1)}
          endMonth={last ?? new Date()}
          disabled={[...(first ? [{ before: first }] : []), ...(last ? [{ after: last }] : [])]}
          classNames={{
            dropdowns: "flex items-center gap-2",
            dropdown: "rounded-md border border-slate-300 bg-white px-2 py-1 text-sm font-medium",
            caption_label: "hidden",
          }}
        />
        {clearable && selected && (
          <div className="border-t border-slate-200 p-2 text-right">
            <button type="button" onClick={() => choose("")} className="rounded-md px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-100">
              Clear
            </button>
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}
