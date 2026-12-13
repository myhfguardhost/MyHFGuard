import * as React from "react"
import { ChevronDown } from "lucide-react"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { cn } from "@/lib/utils"

interface NumberScrollPickerProps {
  id?: string
  value: string
  onChange: (value: string) => void
  min: number
  max: number
  /** Shown in the middle when nothing is chosen yet, e.g. 120 for SYS and 80 for DIA. */
  startValue: number
}

/**
 * A button that opens a scrolling list of numbers.
 * The list opens with the chosen value (or startValue) in the middle, so the patient can
 * scroll up or down from a normal reading. Nothing is filled in until a number is clicked.
 */
export function NumberScrollPicker({ id, value, onChange, min, max, startValue }: NumberScrollPickerProps) {
  const [open, setOpen] = React.useState(false)
  const numbers = React.useMemo(() => Array.from({ length: max - min + 1 }, (_, i) => min + i), [min, max])
  const chosen = Number(value)
  const highlight = value !== "" && chosen >= min && chosen <= max ? chosen : startValue

  // Scroll the highlighted number to the middle of the list when it opens.
  const centre = React.useCallback(
    (row: HTMLButtonElement | null) => {
      if (!row) return
      const list = row.parentElement
      if (list) list.scrollTop = row.offsetTop - list.clientHeight / 2 + row.clientHeight / 2
    },
    [],
  )

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          id={id}
          type="button"
          className="flex h-10 w-full items-center justify-between rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span className={cn(value === "" && "text-muted-foreground")}>{value === "" ? "--" : value}</span>
          <ChevronDown className="h-4 w-4 opacity-50" />
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-[var(--radix-popover-trigger-width)] p-1" align="start">
        <div role="listbox" className="relative max-h-60 overflow-y-auto">
          {numbers.map((n) => (
            <button
              key={n}
              type="button"
              role="option"
              aria-selected={n === highlight}
              ref={n === highlight ? centre : undefined}
              onClick={() => {
                onChange(String(n))
                setOpen(false)
              }}
              className={cn(
                "block w-full rounded-sm px-3 py-2 text-left text-sm hover:bg-accent",
                n === highlight && "bg-primary/15 font-bold",
              )}
            >
              {n}
            </button>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  )
}
