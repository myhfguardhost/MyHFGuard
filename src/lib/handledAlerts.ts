import { useCallback } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { adminAuthHeaders, serverUrl } from "@/lib/api"

export type Handled = "Opened" | "Done" | "Sent"
type Entry = { what: Handled; at: string }
type Entries = Record<string, Entry>

const QUERY_KEY = ["admin-handled-alerts"]
const REFRESH_MS = 15000
const RANK: Record<Handled, number> = { Opened: 1, Done: 2, Sent: 3 }

function hash(text: string) {
  let a = 5381
  let b = 52711
  for (let i = 0; i < text.length; i += 1) {
    a = (a * 33) ^ text.charCodeAt(i)
    b = (b * 31) ^ text.charCodeAt(i)
  }
  return (a >>> 0).toString(36) + (b >>> 0).toString(36)
}

async function loadEntries(): Promise<Entries> {
  const res = await fetch(`${serverUrl()}/api/admin/handled-alerts`, { headers: await adminAuthHeaders() })
  if (!res.ok) throw new Error("Failed to load handled alerts")
  const body = (await res.json()) as { alerts: { alert_key: string; status: Handled; handled_at: string }[] }
  return Object.fromEntries(body.alerts.map((row) => [row.alert_key, { what: row.status, at: row.handled_at }]))
}

async function saveEntry(alertKey: string, patientId: string, status: Handled) {
  const res = await fetch(`${serverUrl()}/api/admin/handled-alerts`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(await adminAuthHeaders()) },
    body: JSON.stringify({ alertKey, patientId, status }),
  })
  if (!res.ok) throw new Error("Failed to save handled alert")
}

export function useHandledAlerts() {
  const queryClient = useQueryClient()
  const { data: entries } = useQuery({
    queryKey: QUERY_KEY,
    queryFn: loadEntries,
    refetchInterval: REFRESH_MS,
    retry: 1,
  })

  const handledAs = useCallback((key: string) => entries?.[hash(key)], [entries])

  const markHandled = useCallback(async (key: string, patientId: string, what: Handled) => {
    const id = hash(key)
    const current = queryClient.getQueryData<Entries>(QUERY_KEY)?.[id]
    if (current && RANK[current.what] >= RANK[what]) return

    await queryClient.cancelQueries({ queryKey: QUERY_KEY })
    queryClient.setQueryData<Entries>(QUERY_KEY, (old) => ({ ...old, [id]: { what, at: new Date().toISOString() } }))
    try {
      await saveEntry(id, patientId, what)
      queryClient.invalidateQueries({ queryKey: QUERY_KEY })
    } catch {
      toast.error("Not saved. Other admins cannot see this change yet.")
    }
  }, [queryClient])

  return { handledAs, markHandled }
}
