import { Bell, ChevronRight } from "lucide-react"
import { cn } from "@/lib/utils"

const LIST = "min-h-0 flex-1 overflow-y-auto [scrollbar-color:#cbd5e1_transparent] [scrollbar-width:thin]"

export default function AdminScrollBox({ title, count, left, headerClass, empty, children }) {
  return (
    <Box>
      <div className={cn("flex min-h-12 shrink-0 items-center justify-between gap-3 px-5 py-2", headerClass)}>
        <h2 className="font-semibold">{title}</h2>
        {count > 0 && <AlertCount value={count} left={left} />}
      </div>
      {empty ? (
        <p className="px-5 py-4 text-sm text-slate-500">{empty}</p>
      ) : (
        <ul data-scroll-box="all" tabIndex={0} aria-label={title} className={`${LIST} space-y-2 p-3`}>
          {children}
        </ul>
      )}
    </Box>
  )
}

export function AdminCardBox({ icon: Icon, title, hint, aside, className, empty, exportAll = true, children }) {
  return (
    <Box className={className} exportAll={exportAll}>
      <div className="flex shrink-0 items-center gap-3 border-b border-slate-200 px-5 py-3">
        <div className="min-w-0 flex-1">
          <h2 className="flex items-center gap-2 font-semibold">
            <Icon className="h-4 w-4 shrink-0 text-slate-500" aria-hidden="true" />
            {title}
          </h2>
          {hint && <p className="text-sm text-slate-600">{hint}</p>}
        </div>
        {aside}
      </div>
      {empty ? (
        <p className="flex flex-1 items-center justify-center px-5 text-center text-sm text-slate-500">{empty}</p>
      ) : (
        <ul data-scroll-box={exportAll ? "all" : undefined} tabIndex={0} aria-label={title} className={`${LIST} space-y-2 p-3`}>
          {children}
        </ul>
      )}
    </Box>
  )
}

function Box({ className, exportAll = true, children }) {
  return (
    <section data-scroll-box={exportAll ? "all" : "part"} className={cn("flex h-[440px] flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white text-slate-900 shadow-sm", className)}>
      {children}
    </section>
  )
}

export function FoldedCards({ label, count, children }) {
  if (!count) return null
  return (
    <li>
      <details className="group">
        <summary className="flex cursor-pointer list-none items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-medium text-slate-600 hover:bg-slate-100 [&::-webkit-details-marker]:hidden">
          <ChevronRight className="h-4 w-4 transition-transform group-open:rotate-90" aria-hidden="true" />
          {label} ({count})
        </summary>
        <ul className="mt-2 space-y-2">{children}</ul>
      </details>
    </li>
  )
}

export function AlertCount({ value, left }) {
  return (
    <span className="flex shrink-0 flex-col items-end gap-x-3 gap-y-1 sm:flex-row sm:items-center">
      <span className="text-sm font-semibold">{left}</span>
      <span className="inline-flex items-center gap-2 rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold text-slate-700">
        <Bell className="h-3.5 w-3.5" aria-hidden="true" />
        {value} {value === 1 ? "alert" : "alerts"}
      </span>
    </span>
  )
}

export function AllChecked({ children }) {
  return <li className="px-5 py-4 text-sm text-slate-500">{children}</li>
}
