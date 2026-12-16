const KEEP_DAYS = 8
const RANK = { Opened: 1, Done: 2, Sent: 3 }
const ALERT_KEY = /^[a-z0-9]{4,32}$/
const UUID = /^[0-9a-f-]{36}$/i

function listHandledAlerts(supabase) {
  return async (req, res) => {
    const since = new Date(Date.now() - KEEP_DAYS * 24 * 60 * 60 * 1000).toISOString()
    const { data, error } = await supabase
      .from('admin_handled_alerts')
      .select('alert_key,status,handled_at')
      .gte('handled_at', since)
      .order('handled_at', { ascending: false })
      .limit(1000)
    if (error) return res.status(500).json({ error: error.message })
    return res.json({ alerts: data || [] })
  }
}

function saveHandledAlert(supabase) {
  return async (req, res) => {
    const { alertKey, patientId, status } = req.body || {}
    if (!ALERT_KEY.test(String(alertKey || '')) || !UUID.test(String(patientId || '')) || !Object.hasOwn(RANK, String(status))) {
      return res.status(400).json({ error: 'alertKey, patientId and status are required' })
    }

    const row = {
      alert_key: alertKey,
      patient_id: patientId,
      status,
      handled_by: req.adminUser.id,
      handled_at: new Date().toISOString(),
    }
    const added = await supabase
      .from('admin_handled_alerts')
      .upsert(row, { onConflict: 'alert_key', ignoreDuplicates: true })
      .select('alert_key')
    if (added.error) return res.status(500).json({ error: added.error.message })
    if (added.data?.length) return res.status(201).json({ ok: true })

    const lower = Object.keys(RANK).filter((name) => RANK[name] < RANK[status])
    if (lower.length) {
      const updated = await supabase.from('admin_handled_alerts').update(row).eq('alert_key', alertKey).in('status', lower)
      if (updated.error) return res.status(500).json({ error: updated.error.message })
    }
    return res.json({ ok: true })
  }
}

module.exports = { listHandledAlerts, saveHandledAlert }
