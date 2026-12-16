function updateWaterLimit(supabase) {
  return async (req, res) => {
    const patientId = String(req.params.patientId || '').trim()
    const value = req.body ? req.body.waterLimitMl : undefined
    if (value !== null && (!Number.isInteger(value) || value < 1 || value > 999999)) {
      return res.status(400).json({ error: 'Enter the water limit as a number.' })
    }

    const patient = await supabase.from('patients').select('patient_id').eq('patient_id', patientId).maybeSingle()
    if (patient.error) return res.status(400).json({ error: patient.error.message })
    if (!patient.data) return res.status(404).json({ error: 'Patient account was not found.' })

    let result = await supabase
      .from('profiles')
      .update({ water_limit_ml: value })
      .eq('user_id', patientId)
      .select('water_limit_ml')
      .maybeSingle()
    if (!result.error && !result.data) {
      result = await supabase
        .from('profiles')
        .insert({ user_id: patientId, water_limit_ml: value, profile_completed: false, baseline_locked: false })
        .select('water_limit_ml')
        .maybeSingle()
    }
    if (result.error) {
      const missing = ['42703', 'PGRST204'].includes(result.error.code)
      return res.status(missing ? 503 : 400).json({
        error: missing ? 'Run database_fixes/DAILY_WATER_LIMIT.sql in Supabase first.' : result.error.message
      })
    }
    return res.json({ patientId, waterLimitMl: result.data ? result.data.water_limit_ml : null })
  }
}

module.exports = { updateWaterLimit }
