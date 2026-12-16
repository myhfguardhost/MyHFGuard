import { useState } from "react"
import { Check, ChevronDown } from "lucide-react"
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from "@/components/ui/command"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"

export default function AdminPatientPicker({ patients, value, onChange }) {
  const [open, setOpen] = useState(false)
  const chosen = patients.find((patient) => patient.id === value)

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={`Patient: ${chosen?.label}`}
          className="flex h-10 w-full items-center justify-between gap-3 rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 hover:bg-slate-50 sm:w-72"
        >
          <span className="truncate">{chosen?.label}</span>
          <ChevronDown className="h-4 w-4 shrink-0 text-slate-500" aria-hidden="true" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-72 rounded-lg border-slate-200 bg-white p-0 text-slate-900">
        <Command className="bg-white text-slate-900" defaultValue={value} filter={(_, search, words) => (words.join(" ").toLowerCase().includes(search.trim().toLowerCase()) ? 1 : 0)}>
          <CommandInput placeholder="Search name or User ID" />
          <CommandList className="max-h-60 p-1">
            <CommandEmpty>No patient found.</CommandEmpty>
            {patients.map((patient) => (
              <CommandItem
                key={patient.id}
                value={patient.id}
                keywords={[patient.name, patient.userId]}
                onSelect={() => {
                  onChange(patient.id)
                  setOpen(false)
                }}
                className="gap-3 px-3 py-2 data-[selected='true']:bg-slate-100 data-[selected=true]:text-slate-900"
              >
                <span className="w-24 shrink-0 font-semibold">{patient.userId || "-"}</span>
                {patient.name === patient.userId ? (
                  <span className="min-w-0 flex-1 text-slate-500">No name yet</span>
                ) : (
                  <span className="min-w-0 flex-1 truncate">{patient.name}</span>
                )}
                <Check className={`h-4 w-4 shrink-0 text-cyan-700 ${patient.id === value ? "" : "invisible"}`} aria-hidden="true" />
              </CommandItem>
            ))}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}
