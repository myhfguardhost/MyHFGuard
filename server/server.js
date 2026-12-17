const express = require('express')
const { createClient } = require('@supabase/supabase-js')
require('dotenv').config()
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const multer = require('multer');
const { GoogleGenerativeAI } = require('@google/generative-ai');
const GEMINI_API_KEY = process.env.GEMINI_API_KEY || process.env.GOOGLE_GENAI_KEY || null
const GEMINI_MODEL = process.env.GEMINI_MODEL || 'gemini-2.5-flash'
const cors = require('cors');
const app = express()
const processWeightImage = require("./routes/processWeightImage")

// Request logging middleware (moved to top)
app.use(cors({
  origin: '*',
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Origin', 'X-Requested-With', 'Content-Type', 'Accept', 'Authorization', 'apikey', 'x-client-info'],
  optionsSuccessStatus: 200
}));
app.use((req, res, next) => {
  console.log(`[${new Date().toISOString()}] ${req.method} ${req.url}`)
  next()
})

app.use(express.json({ limit: '100mb' }))

// Manual CORS headers removed; using cors middleware

let supabase
let supabaseAnon = null
let supabaseMock = false
const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_ANON_KEY

if (process.env.SUPABASE_URL && supabaseKey) {
  supabase = createClient(process.env.SUPABASE_URL, supabaseKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false
    }
  })

  if (process.env.SUPABASE_ANON_KEY) {
    supabaseAnon = createClient(
      process.env.SUPABASE_URL,
      process.env.SUPABASE_ANON_KEY,
      {
        auth: {
          persistSession: false,
          autoRefreshToken: false
        }
      }
    )
  }

  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) {
    console.warn('[server] SUPABASE_SERVICE_ROLE_KEY missing — using SUPABASE_ANON_KEY (admin routes may fail)')
  }
  if (!process.env.SUPABASE_ANON_KEY) {
    console.warn('[server] SUPABASE_ANON_KEY missing — P001 patient login route will be unavailable')
  }

  console.log('[server] supabase configured', {
    url_present: !!process.env.SUPABASE_URL,
    role_key: !!process.env.SUPABASE_SERVICE_ROLE_KEY,
    anon_key: !!process.env.SUPABASE_ANON_KEY
  })
} else {
  supabaseMock = true
  console.warn('[server] SUPABASE_URL / SUPABASE_KEY missing — using mock supabase (no writes)')
  const api = {
    async upsert() { return { data: [], error: null } },
    async select() { return { data: [], error: null } },
    async insert() { return { data: [], error: null } },
    async update() { return { data: [], error: null } },
    async delete() { return { data: [], error: null } },
    async maybeSingle() { return { data: null, error: null } },
    eq() { return this },
    gte() { return this },
    lte() { return this },
    limit() { return this },
    order() { return this },
    or() { return this },
    from() { return this }
  }
  supabase = {
    from() { return api },
    auth: {
      getUser: async () => ({ data: { user: null }, error: new Error('mock') }),
      admin: {
        getUserById: async () => ({ data: { user: null }, error: new Error('mock') })
      }
    }
  }
}

async function validatePatientId(patientId) {
  if (!patientId) return { ok: false, error: 'missing patientId' }
  if (supabaseMock) return { ok: true }
  // If we don't have the service role key, we can't use the admin API to validate the user.
  // In this case (likely dev/test), we skip validation to allow the app to function.
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) {
    return { ok: true }
  }
  try {
    const r = await supabase.auth.admin.getUserById(patientId)
    if (r.error) return { ok: false, error: r.error.message }
    const u = r.data && r.data.user
    if (!u) return { ok: false, error: 'user not found' }
    const role = (u.app_metadata && u.app_metadata.role) || null
    if (role !== 'patient') return { ok: false, error: 'user is not patient' }
    return { ok: true }
  } catch (e) {
    return { ok: false, error: e && e.message ? e.message : String(e) }
  }
}
function toHourWithOffset(ts, offsetMin) {
  const off = (offsetMin === undefined || offsetMin === null) ? 480 : offsetMin
  const d = new Date(Date.parse(ts) + off * 60000)
  d.setUTCMinutes(0, 0, 0)
  return d.toISOString()
}
function toDateWithOffset(ts, offsetMin) {
  const off = (offsetMin === undefined || offsetMin === null) ? 480 : offsetMin
  const d = new Date(Date.parse(ts) + off * 60000)
  const y = d.getUTCFullYear()
  const m = String(d.getUTCMonth() + 1).padStart(2, '0')
  const day = String(d.getUTCDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}
async function ensurePatient(patientId, info) {
  if (!patientId) return { ok: false, error: 'missing patientId' }

  // Get existing patient data if it exists
  let existing = null
  try {
    const existingRes = await supabase.from('patients').select('dob, first_name, last_name').eq('patient_id', patientId).maybeSingle()
    if (existingRes && existingRes.data) {
      existing = existingRes.data
    }
  } catch (e) {
    // If query fails, continue without existing data
  }

  // Use provided values, fall back to existing values if patient exists
  const first = (info && info.firstName) || (existing && existing.first_name) || null
  const last = (info && info.lastName) || (existing && existing.last_name) || null
  const dob = (info && info.dateOfBirth) || (existing && existing.dob) || null

  // Build row - dob is required (NOT NULL constraint)
  const row = {
    patient_id: patientId,
  }

  if (first) row.first_name = first
  if (last) row.last_name = last

  // dob is required - if not provided and patient doesn't exist, return error
  if (!dob && !existing) {
    return { ok: false, error: 'dateOfBirth is required for new patients' }
  }

  // Only set dob if we have a value (for new patients) or if updating existing
  if (dob) {
    row.dob = dob
  } else if (existing && existing.dob) {
    // Keep existing dob if not provided in update
    row.dob = existing.dob
  }

  // Use upsert with onConflict to update existing or insert new
  const res = await supabase
    .from('patients')
    .upsert([row], {
      onConflict: 'patient_id',
      ignoreDuplicates: false
    })

  if (res.error) {
    console.error('ensurePatient error', res.error)
    return { ok: false, error: res.error.message }
  }
  console.log('[ensurePatient] success', row.patient_id)
  return { ok: true }
}
async function ensureOrigins(origins) {
  if (!origins.length) return { ok: true }
  const rows = origins.map((o) => ({ origin_id: o }))
  const res = await supabase.from('data_origin').upsert(rows, { onConflict: 'origin_id' })
  if (res.error) {
    console.error('ensureOrigins error', res.error)
    return { ok: false, error: res.error.message }
  }
  return { ok: true }
}
async function ensureDevices(devices, patientId) {
  if (!devices.length) return { ok: true }
  const rows = devices.map((d) => ({ device_id: d, patient_id: patientId }))
  const res = await supabase.from('devices').upsert(rows, { onConflict: 'device_id' })
  if (res.error) {
    console.error('ensureDevices error', res.error)
    return { ok: false, error: res.error.message }
  }
  return { ok: true }
}
app.get('/health', (req, res) => {
  console.log('[health] ping ok')
  return res.status(200).send('ok')
})

// Connectivity/debug endpoint
app.get('/debug/connectivity', async (req, res) => {
  const start = Date.now()
  console.log('[debug] connectivity check start')
  const out = { ok: true, supabase: null, timeMs: null }
  try {
    const ping = await supabase.from('patients').select('patient_id').limit(1)
    out.supabase = ping.error ? { ok: false, error: ping.error.message } : { ok: true, count: (ping.data || []).length }
  } catch (e) {
    out.supabase = { ok: false, error: e && e.message ? e.message : String(e) }
  }
  out.timeMs = Date.now() - start
  console.log('[debug] connectivity result', out)
  return res.status(200).json(out)
})
app.post('/admin/ensure-patient', async (req, res) => {
  const pid = req.body && req.body.patientId
  if (!pid) return res.status(400).json({ error: 'missing patientId' })
  const info = {
    firstName: req.body && req.body.firstName,
    lastName: req.body && req.body.lastName,
    dateOfBirth: req.body && req.body.dateOfBirth,
  }
  const r = await ensurePatient(pid, info)
  if (!r.ok) return res.status(400).json({ ok: false, error: r.error })
  try {
    const u = await supabase.auth.admin.getUserById(pid)
    const role = (u && u.data && u.data.user && u.data.user.app_metadata && u.data.user.app_metadata.role) || null
    if (role !== 'patient') {
      await supabase.auth.admin.updateUserById(pid, { app_metadata: { role: 'patient' } })
    }
  } catch (_) { }
  return res.status(200).json({ ok: true })
})

if (process.env.ENABLE_DEV_ROUTES === 'true') {
  try {
    require('./dev/devRoutes')(app, supabase, ensurePatient, supabaseMock)
  } catch (e) {
    console.warn('dev routes not loaded', e && e.message ? e.message : e)
  }
}

app.get('/admin/users', async (req, res) => {
  console.log('[admin/users] list patients')
  const out = { users: [] }
  const rows = await supabase.from('patients').select('patient_id').limit(1000)
  if (rows.error) return res.status(400).json({ error: rows.error.message })
  out.users = (rows.data || []).map((r) => r.patient_id)
  return res.status(200).json(out)
})
app.get('/admin/summary', async (req, res) => {
  console.log('[admin/summary] start')
  const users = await supabase.from('patients').select('patient_id').limit(1000)
  if (users.error) return res.status(400).json({ error: users.error.message })
  const ids = (users.data || []).map((r) => r.patient_id)
  const out = []
  for (const pid of ids) {
    const s = await supabase.from('steps_day').select('date,steps_total').eq('patient_id', pid).order('date', { ascending: false }).limit(1)
    const h = await supabase.from('hr_day').select('date,hr_min,hr_max,hr_avg,hr_count').eq('patient_id', pid).order('date', { ascending: false }).limit(1)
    const o = await supabase.from('spo2_day').select('date,spo2_min,spo2_max,spo2_avg,spo2_count').eq('patient_id', pid).order('date', { ascending: false }).limit(1)
    out.push({
      patientId: pid,
      steps: (s.data && s.data[0]) || null,
      hr: (h.data && h.data[0]) || null,
      spo2: (o.data && o.data[0]) || null,
    })
  }
  console.log('[admin/summary] count', out.length)
  return res.status(200).json({ summary: out })
})

// Get patient info for admin
app.get('/admin/patient-info', async (req, res) => {
  const pid = req.query && req.query.patientId
  console.log(`[admin/patient-info] fetching for pid: ${pid}`)
  if (!pid) return res.status(400).json({ error: 'missing patientId' })

  try {
    const patientRes = await supabase
      .from('patients')
      .select('patient_id, first_name, last_name, dob')
      .eq('patient_id', pid)
      .single()

    if (patientRes.error) {
      console.error('[admin/patient-info] error fetching patient:', patientRes.error)
      return res.status(404).json({ error: 'Patient not found', details: patientRes.error })
    }

    console.log('[admin/patient-info] found patient:', patientRes.data.first_name)

    const devicesRes = await supabase
      .from('devices')
      .select('device_id')
      .eq('patient_id', pid)

    const devicesCount = devicesRes.data ? devicesRes.data.length : 0

    return res.status(200).json({
      patient: {
        patient_id: patientRes.data.patient_id,
        first_name: patientRes.data.first_name,
        last_name: patientRes.data.last_name,
        dob: patientRes.data.dob
      },
      devicesCount,
      warnings: []
    })
  } catch (error) {
    console.error('Error fetching patient info:', error)
    return res.status(500).json({ error: 'Internal server error' })
  }
})

const { createGetPatientsRoute, loadPatientRows, patientListFrom } = require('./routes/admin/getPatients');
const getPatientsRoute = createGetPatientsRoute(supabase);
app.get('/api/admin/patients', requireAdmin, getPatientsRoute);

const PATIENT_LOGIN_DOMAIN = process.env.PATIENT_LOGIN_DOMAIN || 'patients.myhfguard.local'

function normalizeAssignedUserId(value) {
  return String(value || '').trim().toLowerCase()
}

function assignedUserIdToEmail(value) {
  return `${normalizeAssignedUserId(value).toLowerCase()}@${PATIENT_LOGIN_DOMAIN}`
}

function isValidAssignedUserId(value) {
  return /^[a-z0-9][a-z0-9._-]{2,29}$/.test(normalizeAssignedUserId(value))
}

const USER_ID_PREFIX = { mobile: 'p', web: 'myhfg' }

function assignedUserIdNumber(value, platform = 'mobile') {
  const prefix = USER_ID_PREFIX[platform]
  const match = normalizeAssignedUserId(value).match(/^([a-z]+)(\d{3,9})$/)
  if (!match || match[1] !== prefix) return null
  const number = Number(match[2])
  return Number.isSafeInteger(number) ? number : null
}

function formatAssignedUserId(number, platform = 'mobile') {
  const safeNumber = Math.max(1, Math.trunc(Number(number) || 1))
  return `${USER_ID_PREFIX[platform]}${String(safeNumber).padStart(3, '0')}`
}

async function getNextAssignedUserId(platform = 'mobile') {
  const result = await supabase
    .from('patients')
    .select('assigned_user_id')
    .limit(10000)

  if (result.error) throw result.error

  const used = new Set()
  let maximum = 0

  for (const row of result.data || []) {
    const id = normalizeAssignedUserId(row.assigned_user_id)
    if (!isValidAssignedUserId(id)) continue
    used.add(id)
    const number = assignedUserIdNumber(id, platform)
    if (number !== null) maximum = Math.max(maximum, number)
  }

  let candidateNumber = maximum + 1
  let candidate = formatAssignedUserId(candidateNumber, platform)
  while (used.has(candidate)) {
    candidateNumber += 1
    candidate = formatAssignedUserId(candidateNumber, platform)
  }
  return candidate
}

async function listAllAuthUsers() {
  const users = []
  const perPage = 200
  for (let page = 1; page <= 100; page += 1) {
    const result = await supabase.auth.admin.listUsers({ page, perPage })
    if (result.error) throw result.error
    const batch = (result.data && result.data.users) || []
    users.push(...batch)
    if (batch.length < perPage) break
  }
  return users
}

async function requireAdmin(req, res, next) {
  try {
    const authHeader = String(req.headers.authorization || '')
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : ''
    if (!token) return res.status(401).json({ error: 'Admin login required' })

    const { data, error } = await supabase.auth.getUser(token)
    const user = data && data.user
    if (error || !user) return res.status(401).json({ error: 'Invalid admin session' })
    if ((user.app_metadata && user.app_metadata.role) !== 'admin') {
      return res.status(403).json({ error: 'Admin access required' })
    }
    req.adminUser = user
    next()
  } catch (error) {
    return res.status(401).json({ error: error && error.message ? error.message : 'Admin validation failed' })
  }
}

async function requirePatientSelf(req, res, next) {
  try {
    const token = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '')
    if (!token) return res.status(401).json({ error: 'Patient login required' })
    const { data, error } = await supabase.auth.getUser(token)
    const user = data && data.user
    if (error || !user) return res.status(401).json({ error: 'Invalid patient session' })
    const patientId = String(req.query.patientId || req.body.patientId || '')
    if (user.id !== patientId && user.app_metadata?.role !== 'admin') return res.status(403).json({ error: 'Access denied' })
    req.authUser = user
    next()
  } catch (error) {
    return res.status(401).json({ error: error?.message || 'Patient validation failed' })
  }
}

async function patientLoginHandler(req, res) {
  try {
    if (!process.env.SUPABASE_SERVICE_ROLE_KEY) {
      return res.status(503).json({
        error: 'Server setup is incomplete: add SUPABASE_SERVICE_ROLE_KEY in Render Environment and redeploy.'
      })
    }
    if (!supabaseAnon || !process.env.SUPABASE_ANON_KEY) {
      return res.status(503).json({
        error: 'Server setup is incomplete: add SUPABASE_ANON_KEY in Render Environment and redeploy.'
      })
    }

    const assignedUserId = normalizeAssignedUserId(
      (req.body && (req.body.userId || req.body.assignedUserId || req.body.assigned_user_id)) || ''
    )
    const password = String((req.body && req.body.password) || '')

    if (!isValidAssignedUserId(assignedUserId) || !password) {
      return res.status(400).json({ error: 'A valid User ID and password are required.' })
    }

    const patientResult = await supabase
      .from('patients')
      .select('patient_id,user_id,assigned_user_id')
      .ilike('assigned_user_id', assignedUserId)
      .maybeSingle()

    if (patientResult.error) {
      console.error('[patient/login] patient lookup failed:', patientResult.error)
      return res.status(500).json({ error: 'Unable to check the patient account.' })
    }

    const patient = patientResult.data
    const authUserId = patient && (patient.user_id || patient.patient_id)
    if (!patient || !authUserId) {
      return res.status(401).json({ error: 'Invalid User ID or password.' })
    }

    const authUserResult = await supabase.auth.admin.getUserById(authUserId)
    const authUser = authUserResult.data && authUserResult.data.user

    if (authUserResult.error || !authUser || !authUser.email) {
      console.error('[patient/login] auth account lookup failed:', authUserResult.error)
      return res.status(401).json({ error: 'Patient account is not connected correctly.' })
    }

    const loginResult = await supabaseAnon.auth.signInWithPassword({
      email: authUser.email,
      password
    })

    if (loginResult.error || !loginResult.data || !loginResult.data.session) {
      return res.status(401).json({ error: 'Invalid User ID or password.' })
    }

    return res.status(200).json({
      success: true,
      assignedUserId: patient.assigned_user_id,
      patientId: authUserId,
      user: loginResult.data.user,
      session: loginResult.data.session
    })
  } catch (error) {
    console.error('[patient/login] unexpected error:', error)
    return res.status(500).json({
      error: error && error.message ? error.message : 'Unable to log in.'
    })
  }
}

// Both paths are supported so the web and mobile app can use the same handler.
app.post('/api/patient/login', patientLoginHandler)
app.post('/patient/login', patientLoginHandler)

// Password given to new accounts when the admin chooses "Use default
// password", and by Reset Password. It stays on the server only.
const DEFAULT_PATIENT_PASSWORD = "dontmiss@beat"

// The User ID the next new patient will get, shown in the Add Patient form.
app.get('/api/admin/patients/next-user-id', requireAdmin, async (req, res) => {
  try {
    const platform = req.query.platform === 'web' ? 'web' : 'mobile'
    return res.json({ userId: (await getNextAssignedUserId(platform)).toUpperCase() })
  } catch (error) {
    return res.status(400).json({ error: `Unable to generate the next User ID: ${error.message}` })
  }
})

app.post('/api/admin/patients', requireAdmin, async (req, res) => {
  const body = req.body || {}
  let assignedUserId = normalizeAssignedUserId(body.userId)
  const useDefaultPassword = body.useDefaultPassword === true
  const password = useDefaultPassword ? DEFAULT_PATIENT_PASSWORD : String(body.password || '')
  const platform = body.platform === 'web' ? 'web' : 'mobile'

  let filledProfile = null
  if (body.profile && typeof body.profile === 'object') {
    const { update, problems } = parseAdminProfileFields(body.profile)
    if (problems.length) return res.status(400).json({ error: problems.join(' ') })
    const filled = Object.fromEntries(Object.entries(update).filter(([, value]) => value !== null))
    if (Object.keys(filled).length) {
      const bmi = bmiFrom(filled.dry_weight, filled.height)
      const complete = ADMIN_PROFILE_COLUMNS.every((column) => filled[column] !== undefined)
      filledProfile = {
        ...filled,
        ...(bmi !== null ? { bmi } : {}),
        ...(complete ? { profile_completed: true, baseline_locked: true } : {}),
      }
    }
  }

  try {
    if (!assignedUserId) assignedUserId = await getNextAssignedUserId(platform)
  } catch (error) {
    return res.status(400).json({ error: `Unable to generate the next User ID: ${error.message}` })
  }

  if (!isValidAssignedUserId(assignedUserId)) {
    return res.status(400).json({ error: 'User ID must be 3-30 characters using letters, numbers, dots, dashes or underscores.' })
  }
  if (password.length < 8 || password.length > 64) {
    return res.status(400).json({ error: 'Password must be 8 to 64 characters.' })
  }
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) {
    return res.status(503).json({ error: 'Server setup is incomplete: add SUPABASE_SERVICE_ROLE_KEY in Render Environment and redeploy.' })
  }

  const duplicateResult = await supabase
    .from('patients')
    .select('patient_id')
    .ilike('assigned_user_id', assignedUserId)
    .maybeSingle()

  if (duplicateResult.error) return res.status(400).json({ error: duplicateResult.error.message })
  if (duplicateResult.data) return res.status(409).json({ error: `${assignedUserId} is already assigned to another patient.` })

  const email = assignedUserIdToEmail(assignedUserId)
  const created = await supabase.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    app_metadata: { role: 'patient', assigned_user_id: assignedUserId, login_platform: platform },
    user_metadata: { assigned_user_id: assignedUserId }
  })
  if (created.error) return res.status(400).json({ error: created.error.message })

  const user = created.data && created.data.user
  if (!user || !user.id) return res.status(500).json({ error: 'Patient authentication account was not returned.' })

  const patientResult = await supabase.from('patients').insert({
    patient_id: user.id,
    user_id: user.id,
    assigned_user_id: assignedUserId
  })

  if (patientResult.error) {
    await supabase.auth.admin.deleteUser(user.id)
    return res.status(400).json({ error: `Patient row failed: ${patientResult.error.message}` })
  }

  // Some Supabase projects automatically create a profile when an Auth user
  // is created. Check first so we do not overwrite or trigger-lock that row.
  const existingProfile = await supabase
    .from('profiles')
    .select('user_id')
    .eq('user_id', user.id)
    .maybeSingle()

  if (existingProfile.error) {
    await supabase.from('patients').delete().eq('patient_id', user.id)
    await supabase.auth.admin.deleteUser(user.id)
    return res.status(400).json({ error: `Profile check failed: ${existingProfile.error.message}` })
  }

  if (!existingProfile.data) {
    const profileResult = await supabase.from('profiles').insert({
      user_id: user.id,
      profile_completed: false,
      baseline_locked: false,
      target_steps: 3000
    })

    if (profileResult.error) {
      await supabase.from('patients').delete().eq('patient_id', user.id)
      await supabase.auth.admin.deleteUser(user.id)
      return res.status(400).json({ error: `Profile placeholder failed: ${profileResult.error.message}` })
    }
  }

  if (filledProfile) {
    const filledResult = await supabase
      .from('profiles')
      .update(filledProfile)
      .eq('user_id', user.id)
      .select('user_id')
      .maybeSingle()

    if (filledResult.error || !filledResult.data) {
      const message = filledResult.error ? filledResult.error.message : 'profile row was not found'
      await supabase.from('profiles').delete().eq('user_id', user.id)
      await supabase.from('patients').delete().eq('patient_id', user.id)
      await supabase.auth.admin.deleteUser(user.id)
      const hint = message.includes('date_of_birth')
        ? ' Run database_fixes/ADMIN_CAN_EDIT_LOCKED_PROFILE.sql in Supabase SQL Editor.'
        : ''
      return res.status(400).json({ error: `Saving the patient profile failed: ${message}.${hint}` })
    }
  }

  return res.status(201).json({
    patient: {
      patient_id: user.id,
      user_id: user.id,
      assigned_user_id: assignedUserId,
      profile_completed: Boolean(filledProfile && filledProfile.profile_completed),
      full_name: (filledProfile && filledProfile.full_name) || null,
      target_steps: 3000
    },
    usedDefaultPassword: useDefaultPassword
  })
})

app.post('/api/admin/patients/:patientId/reset-password', requireAdmin, async (req, res) => {
  const patientId = String(req.params.patientId || '')
  const defaultPassword = DEFAULT_PATIENT_PASSWORD

  if (!patientId) return res.status(400).json({ error: 'Missing patient ID.' })
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) {
    return res.status(503).json({ error: 'Server setup is incomplete: add SUPABASE_SERVICE_ROLE_KEY in Render Environment and redeploy.' })
  }

  const patientResult = await supabase
    .from('patients')
    .select('patient_id,user_id,assigned_user_id')
    .eq('patient_id', patientId)
    .maybeSingle()

  if (patientResult.error) return res.status(400).json({ error: patientResult.error.message })
  if (!patientResult.data) return res.status(404).json({ error: 'Patient not found.' })

  const authUserId = patientResult.data.user_id || patientResult.data.patient_id
  const resetResult = await supabase.auth.admin.updateUserById(authUserId, {
    password: defaultPassword,
  })

  if (resetResult.error) return res.status(400).json({ error: resetResult.error.message })

  const helpResult = await supabase
    .from('password_help_requests')
    .update({ status: 'resolved' })
    .eq('patient_id', patientId)
    .eq('status', 'pending')

  if (helpResult.error) {
    console.error('[admin/reset-password] password-help update failed:', helpResult.error.message)
  }

  return res.json({
    ok: true,
    patientId,
    assignedUserId: patientResult.data.assigned_user_id,
    passwordHelpResolved: !helpResult.error,
  })
})

app.post('/api/patient/password-help', async (req, res) => {
  const assignedUserId = normalizeAssignedUserId(req.body && req.body.userId)
  if (!isValidAssignedUserId(assignedUserId)) {
    return res.status(400).json({ error: 'A valid User ID is required.' })
  }

  const patientResult = await supabase
    .from('patients')
    .select('patient_id,assigned_user_id')
    .ilike('assigned_user_id', assignedUserId)
    .maybeSingle()

  if (patientResult.error) return res.status(400).json({ error: patientResult.error.message })
  if (!patientResult.data) return res.status(404).json({ error: 'Patient User ID was not found.' })

  const existingResult = await supabase
    .from('password_help_requests')
    .select('id,patient_id,assigned_user_id,status,created_at')
    .eq('patient_id', patientResult.data.patient_id)
    .eq('status', 'pending')
    .maybeSingle()

  if (existingResult.error) return res.status(400).json({ error: existingResult.error.message })
  if (existingResult.data) return res.json({ ok: true, request: existingResult.data })

  const insertResult = await supabase
    .from('password_help_requests')
    .insert({
      patient_id: patientResult.data.patient_id,
      assigned_user_id: patientResult.data.assigned_user_id,
      status: 'pending',
    })
    .select('id,patient_id,assigned_user_id,status,created_at')
    .single()

  if (insertResult.error) return res.status(400).json({ error: insertResult.error.message })
  return res.status(201).json({ ok: true, request: insertResult.data })
})

app.get('/api/admin/password-help', requireAdmin, async (req, res) => {
  const result = await supabase
    .from('password_help_requests')
    .select('id,patient_id,assigned_user_id,status,created_at')
    .eq('status', 'pending')
    .order('created_at', { ascending: false })

  if (result.error) return res.status(400).json({ error: result.error.message })
  return res.json({ requests: result.data || [] })
})


app.post('/api/admin/patients/backfill-user-ids', requireAdmin, async (req, res) => {
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) {
    return res.status(503).json({
      error: 'Server setup is incomplete: add SUPABASE_SERVICE_ROLE_KEY in Render Environment and redeploy.'
    })
  }

  try {
    const [patientResult, profileResult, authUsers] = await Promise.all([
      supabase.from('patients').select('patient_id,user_id,assigned_user_id,first_name,last_name'),
      supabase.from('profiles').select('user_id'),
      listAllAuthUsers()
    ])

    if (patientResult.error) return res.status(400).json({ error: patientResult.error.message })
    if (profileResult.error) return res.status(400).json({ error: profileResult.error.message })

    const patients = [...(patientResult.data || [])].sort((a, b) =>
      String(a.patient_id || '').localeCompare(String(b.patient_id || ''))
    )
    const profileUserIds = new Set((profileResult.data || []).map((profile) => String(profile.user_id)))
    const authMap = new Map(authUsers.map((user) => [String(user.id), user]))
    const usedIds = new Set()
    const idOwners = new Map()
    let nextNumber = 1

    for (const patient of patients) {
      const patientId = String(patient.patient_id || '')
      const existing = normalizeAssignedUserId(patient.assigned_user_id)
      if (!isValidAssignedUserId(existing)) continue

      if (!idOwners.has(existing)) {
        idOwners.set(existing, patientId)
        usedIds.add(existing)
      }

      const number = assignedUserIdNumber(existing)
      if (number !== null) nextNumber = Math.max(nextNumber, number + 1)
    }

    const takeNextId = () => {
      let candidate = formatAssignedUserId(nextNumber)
      while (usedIds.has(candidate)) {
        nextNumber += 1
        candidate = formatAssignedUserId(nextNumber)
      }
      usedIds.add(candidate)
      nextNumber += 1
      return candidate
    }

    const updated = []
    const errors = []

    for (const patient of patients) {
      const patientId = String(patient.patient_id || '')
      const currentUserId = patient.user_id ? String(patient.user_id) : ''
      const authUser = authMap.get(currentUserId) || authMap.get(patientId)

      if (!authUser) {
        errors.push({ patientId, error: 'Supabase Auth account not found.' })
        continue
      }

      const authUserId = String(authUser.id)
      const previousAssignedId = normalizeAssignedUserId(
        patient.assigned_user_id ||
        (authUser.app_metadata && authUser.app_metadata.assigned_user_id) ||
        (authUser.user_metadata && authUser.user_metadata.assigned_user_id)
      )
      const existingIdBelongsToPatient =
        isValidAssignedUserId(previousAssignedId) &&
        (!idOwners.has(previousAssignedId) || idOwners.get(previousAssignedId) === patientId)

      const assignedUserId = existingIdBelongsToPatient
        ? previousAssignedId
        : takeNextId()

      idOwners.set(assignedUserId, patientId)

      const appMetadata = {
        ...(authUser.app_metadata || {}),
        role: 'patient',
        assigned_user_id: assignedUserId
      }
      const userMetadata = {
        ...(authUser.user_metadata || {}),
        assigned_user_id: assignedUserId
      }

      // Keep the existing Auth email and password. The login route translates
      // P001 to the real Auth account before calling signInWithPassword.
      const authUpdate = await supabase.auth.admin.updateUserById(authUserId, {
        app_metadata: appMetadata,
        user_metadata: userMetadata
      })

      if (authUpdate.error) {
        errors.push({ patientId, error: `Auth metadata update failed: ${authUpdate.error.message}` })
        continue
      }

      const patientUpdate = await supabase
        .from('patients')
        .update({
          user_id: authUserId,
          assigned_user_id: assignedUserId
        })
        .eq('patient_id', patientId)

      if (patientUpdate.error) {
        errors.push({ patientId, error: `Patient update failed: ${patientUpdate.error.message}` })
        continue
      }

      // Never update an existing profile here: enforce_patient_profile_lock()
      // may correctly block profile edits after completion. Only create a
      // missing placeholder profile.
      if (!profileUserIds.has(authUserId)) {
        const profileInsert = await supabase.from('profiles').insert({
          user_id: authUserId,
          profile_completed: false,
          baseline_locked: false,
          target_steps: 3000
        })

        if (profileInsert.error) {
          errors.push({ patientId, error: `Missing profile creation failed: ${profileInsert.error.message}` })
          continue
        }
        profileUserIds.add(authUserId)
      }

      updated.push({
        patientId,
        user_id: authUserId,
        assigned_user_id: assignedUserId,
        newly_assigned: !isValidAssignedUserId(previousAssignedId)
      })
    }

    return res.status(200).json({
      ok: errors.length === 0,
      processed: patients.length,
      updated: updated.length,
      newlyAssigned: updated.filter((item) => item.newly_assigned).length,
      // Existing Auth emails and passwords are deliberately preserved.
      loginEmailsChanged: 0,
      patients: updated.map((item) => ({ ...item, auth_email_changed: false })),
      errors
    })
  } catch (error) {
    console.error('[admin/backfill-user-ids] error:', error)
    return res.status(500).json({
      error: error && error.message ? error.message : 'Failed to assign existing patient User IDs.'
    })
  }
})

async function updateAdminPatientTargetSteps(req, res) {
  const patientReference = String(req.params.patientId || '').trim()
  const normalizedReference = normalizeAssignedUserId(patientReference)
  const targetSteps = Math.round(Number(req.body && req.body.targetSteps))

  if (!patientReference) return res.status(400).json({ error: 'Missing patient ID.' })
  if (!Number.isFinite(targetSteps) || targetSteps < 500 || targetSteps > 50000) {
    return res.status(400).json({ error: 'Target steps must be between 500 and 50,000.' })
  }
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) {
    return res.status(503).json({ error: 'Server setup is incomplete: add SUPABASE_SERVICE_ROLE_KEY in Render Environment and redeploy.' })
  }

  let patientLookup
  if (isValidAssignedUserId(normalizedReference)) {
    patientLookup = await supabase
      .from('patients')
      .select('patient_id,user_id,assigned_user_id')
      .ilike('assigned_user_id', normalizedReference)
      .maybeSingle()
  } else {
    patientLookup = await supabase
      .from('patients')
      .select('patient_id,user_id,assigned_user_id')
      .eq('patient_id', patientReference)
      .maybeSingle()
  }

  if (patientLookup.error) return res.status(400).json({ error: patientLookup.error.message })
  if (!patientLookup.data) return res.status(404).json({ error: 'Patient account was not found.' })

  const authUserId = patientLookup.data.user_id || patientLookup.data.patient_id
  if (!authUserId) {
    return res.status(409).json({ error: 'Patient account is not linked to a Supabase Auth user.' })
  }

  // Update ONLY target_steps. Do not update assigned_user_id, profile fields,
  // or updated_at here because the profile-lock trigger may reject them.
  let result = await supabase
    .from('profiles')
    .update({ target_steps: targetSteps })
    .eq('user_id', authUserId)
    .select('user_id,target_steps')
    .maybeSingle()

  if (result.error) {
    const message = String(result.error.message || '')
    if (message.includes('Profile is locked')) {
      return res.status(409).json({
        error: 'The profile-lock trigger is still blocking target steps. Run server/migrations/20260722_p001_login_and_target_steps_fix.sql in Supabase SQL Editor.'
      })
    }
    return res.status(400).json({ error: message })
  }

  if (!result.data) {
    result = await supabase
      .from('profiles')
      .insert({
        user_id: authUserId,
        target_steps: targetSteps,
        profile_completed: false,
        baseline_locked: false
      })
      .select('user_id,target_steps')
      .maybeSingle()
  }

  if (result.error) return res.status(400).json({ error: result.error.message })
  if (!result.data) return res.status(500).json({ error: 'Target steps were not saved.' })

  return res.status(200).json({
    patientId: patientLookup.data.patient_id,
    assignedUserId: patientLookup.data.assigned_user_id,
    userId: authUserId,
    targetSteps: result.data.target_steps
  })
}

// Keep PATCH for REST clients and POST for hosting/proxy configurations that
// block PATCH during CORS preflight.
app.patch('/api/admin/patients/:patientId/target-steps', requireAdmin, updateAdminPatientTargetSteps)
app.post('/api/admin/patients/:patientId/target-steps', requireAdmin, updateAdminPatientTargetSteps)

const { updateWaterLimit } = require('./routes/admin/waterLimit')
app.post('/api/admin/patients/:patientId/water-limit', requireAdmin, updateWaterLimit(supabase))

// Admin correction of the locked patient profile. Patients cannot change these
// fields after submission; the lock trigger allows only service_role (this
// server) and the Supabase Dashboard. Run
// database_fixes/ADMIN_CAN_EDIT_LOCKED_PROFILE.sql (mobile repo) first.
// Only the fields present in the body are changed. Age and BMI are worked out
// here so they always match the date of birth, weight and height.
function malaysiaTodayIso() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kuala_Lumpur' }).format(new Date())
}

function ageOnDate(birthIso, todayIso) {
  const [by, bm, bd] = birthIso.split('-').map(Number)
  const [ty, tm, td] = todayIso.split('-').map(Number)
  let age = ty - by
  if (tm < bm || (tm === bm && td < bd)) age -= 1
  return age
}

const ADMIN_PROFILE_COLUMNS = ['full_name', 'date_of_birth', 'ic', 'systolic_bp', 'diastolic_bp', 'heart_rate', 'dry_weight', 'height']
const NICKNAME_MAX = 30

function parseAdminProfileFields(body) {
  body = body || {}
  const has = (key) => Object.prototype.hasOwnProperty.call(body, key) && body[key] !== undefined
  const textOf = (key) => (body[key] === null ? '' : String(body[key]).trim())
  const update = {}
  const problems = []

  if (has('fullName')) {
    const name = textOf('fullName')
    if (!name) update.full_name = null
    else if (name.length < 2 || name.length > NICKNAME_MAX) problems.push(`Nickname must be 2 to ${NICKNAME_MAX} characters.`)
    else update.full_name = name
  }

  if (has('dateOfBirth')) {
    const dob = textOf('dateOfBirth')
    const today = malaysiaTodayIso()
    const parsed = /^\d{4}-\d{2}-\d{2}$/.test(dob) ? new Date(`${dob}T00:00:00Z`) : null
    const valid = parsed && !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === dob
    if (!dob) {
      update.date_of_birth = null
      update.age = null
    } else if (!valid) problems.push('Date of birth must be a real date (YYYY-MM-DD).')
    else if (dob > today) problems.push('Date of birth cannot be in the future.')
    else {
      const age = ageOnDate(dob, today)
      if (age < 1 || age > 120) problems.push('Age from the date of birth must be between 1 and 120.')
      else {
        update.date_of_birth = dob
        update.age = age
      }
    }
  }

  if (has('ic')) {
    const ic = textOf('ic')
    if (!ic) update.ic = null
    else if (!/^\d{4}$/.test(ic)) problems.push('IC must be the last 4 digits.')
    else update.ic = ic
  }

  const numberField = (key, column, label, min, max, integer) => {
    if (!has(key)) return
    const value = Number(body[key])
    if (textOf(key) === '') update[column] = null
    else if (!Number.isFinite(value) || value < min || value > max || (integer && !Number.isInteger(value))) {
      problems.push(`${label} must be ${integer ? 'a whole number ' : ''}between ${min} and ${max}.`)
    } else {
      update[column] = value
    }
  }
  numberField('systolicBp', 'systolic_bp', 'Systolic BP', 60, 250, true)
  numberField('diastolicBp', 'diastolic_bp', 'Diastolic BP', 30, 150, true)
  numberField('heartRate', 'heart_rate', 'Heart rate', 30, 220, true)
  numberField('dryWeight', 'dry_weight', 'Dry weight', 20, 300, false)
  numberField('height', 'height', 'Height', 100, 250, false)

  return { update, problems: [...new Set(problems)] }
}

function bmiFrom(weightKg, heightCm) {
  const weight = Number(weightKg)
  const height = Number(heightCm)
  if (!Number.isFinite(weight) || !Number.isFinite(height) || weight <= 0 || height <= 0) return null
  return Math.round((weight / ((height / 100) * (height / 100))) * 10) / 10
}

async function updateAdminPatientProfile(req, res) {
  const patientReference = String(req.params.patientId || '').trim()
  const normalizedReference = normalizeAssignedUserId(patientReference)
  const body = req.body || {}

  if (!patientReference) return res.status(400).json({ error: 'Missing patient ID.' })
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) {
    return res.status(503).json({ error: 'Server setup is incomplete: add SUPABASE_SERVICE_ROLE_KEY in Render Environment and redeploy.' })
  }

  const { update, problems } = parseAdminProfileFields(body)

  if (problems.length) return res.status(400).json({ error: problems.join(' ') })
  if (!Object.keys(update).length) return res.status(400).json({ error: 'Nothing to update.' })

  let patientLookup
  if (isValidAssignedUserId(normalizedReference)) {
    patientLookup = await supabase
      .from('patients')
      .select('patient_id,user_id,assigned_user_id')
      .ilike('assigned_user_id', normalizedReference)
      .maybeSingle()
  } else {
    patientLookup = await supabase
      .from('patients')
      .select('patient_id,user_id,assigned_user_id')
      .eq('patient_id', patientReference)
      .maybeSingle()
  }

  if (patientLookup.error) return res.status(400).json({ error: patientLookup.error.message })
  if (!patientLookup.data) return res.status(404).json({ error: 'Patient account was not found.' })

  const authUserId = patientLookup.data.user_id || patientLookup.data.patient_id
  if (!authUserId) {
    return res.status(409).json({ error: 'Patient account is not linked to a Supabase Auth user.' })
  }

  const current = await supabase
    .from('profiles')
    .select('user_id,dry_weight,height')
    .eq('user_id', authUserId)
    .maybeSingle()
  if (current.error) return res.status(400).json({ error: current.error.message })
  if (!current.data) return res.status(404).json({ error: 'This patient has not submitted a profile yet.' })

  if ('dry_weight' in update || 'height' in update) {
    const weight = 'dry_weight' in update ? update.dry_weight : current.data.dry_weight
    const heightCm = 'height' in update ? update.height : current.data.height
    update.bmi = bmiFrom(weight, heightCm)
  }

  const result = await supabase
    .from('profiles')
    .update(update)
    .eq('user_id', authUserId)
    .select('user_id,full_name,date_of_birth,age,ic,systolic_bp,diastolic_bp,heart_rate,dry_weight,height,bmi')
    .maybeSingle()

  if (result.error) {
    const message = String(result.error.message || '')
    if (message.includes('date_of_birth')) {
      return res.status(409).json({
        error: 'The date_of_birth column is missing. Run database_fixes/ADMIN_CAN_EDIT_LOCKED_PROFILE.sql in Supabase SQL Editor.'
      })
    }
    if (message.includes('locked')) {
      return res.status(409).json({
        error: 'The profile lock is still blocking admin changes. Run database_fixes/ADMIN_CAN_EDIT_LOCKED_PROFILE.sql in Supabase SQL Editor.'
      })
    }
    return res.status(400).json({ error: message })
  }
  if (!result.data) return res.status(500).json({ error: 'Profile was not saved.' })

  return res.status(200).json({
    patientId: patientLookup.data.patient_id,
    assignedUserId: patientLookup.data.assigned_user_id,
    profile: result.data
  })
}

// PATCH for REST clients, POST for proxies that block PATCH preflight.
app.patch('/api/admin/patients/:patientId/profile', requireAdmin, updateAdminPatientProfile)
app.post('/api/admin/patients/:patientId/profile', requireAdmin, updateAdminPatientProfile)

function adminDateOnly(value, fallback) {
  if (!value) return fallback
  const d = new Date(value)
  if (Number.isNaN(d.getTime())) return String(value).slice(0, 10) || fallback
  return d.toISOString().slice(0, 10)
}

function adminNumber(value) {
  const n = Number(value)
  return Number.isFinite(n) ? n : null
}

function adminLatestBy(rows, getter) {
  return [...(rows || [])]
    .filter(Boolean)
    .sort((a, b) => {
      const ta = new Date(getter(a) || 0).getTime()
      const tb = new Date(getter(b) || 0).getTime()
      return (Number.isNaN(tb) ? 0 : tb) - (Number.isNaN(ta) ? 0 : ta)
    })[0] || null
}

function adminMaxDate(candidates) {
  const valid = (candidates || [])
    .filter(Boolean)
    .map((value) => new Date(value).getTime())
    .filter((value) => Number.isFinite(value))
  if (!valid.length) return null
  return new Date(Math.max(...valid)).toISOString()
}

async function adminSafeQuery(label, query, errors) {
  try {
    const result = await query
    if (result && result.error) {
      console.warn(`[admin/full-data] ${label}: ${result.error.message}`)
      errors[label] = result.error.message
      return []
    }
    return (result && result.data) || []
  } catch (error) {
    console.warn(`[admin/full-data] ${label}: ${error.message}`)
    errors[label] = error.message
    return []
  }
}

async function adminSafeSingle(label, query, errors) {
  try {
    const result = await query
    if (result && result.error) {
      const message = result.error.message || ''
      if (!message.toLowerCase().includes('no rows')) {
        console.warn(`[admin/full-data] ${label}: ${message}`)
        errors[label] = message
      }
      return null
    }
    return (result && result.data) || null
  } catch (error) {
    console.warn(`[admin/full-data] ${label}: ${error.message}`)
    errors[label] = error.message
    return null
  }
}

async function adminSafeFallback(label, queryFns, errors) {
  let lastError = null
  // True once any query ran without an error, even if it found nothing.
  // "No records in this period" is not a failure; only report a problem when
  // every query failed. (The later fallbacks may use a column that this
  // table does not have, so their error must not hide an empty result.)
  let anySucceeded = false

  for (const queryFn of queryFns) {
    try {
      const result = await queryFn()

      if (!result || result.error) {
        lastError = result && result.error ? result.error.message : 'No result returned'
        continue
      }

      anySucceeded = true
      const data = result.data

      if (Array.isArray(data)) {
        if (data.length > 0) return data
        continue
      }

      if (data) return data
    } catch (error) {
      lastError = error.message
    }
  }

  if (lastError && !anySucceeded) {
    console.warn(`[admin/full-data] ${label}: ${lastError}`)
    errors[label] = lastError
  }

  return []
}

function adminUniqueValues(values) {
  return [...new Set((values || []).filter((value) => value !== null && value !== undefined && String(value).trim() !== '').map((value) => String(value).trim()))]
}

function adminMedicationRowsFromProfile(profile) {
  const raw = profile && profile.current_medication ? String(profile.current_medication).trim() : ''
  if (!raw) return []

  const rows = []
  const usedRanges = []
  const pattern = /([^,;\n()]+?)\s*\(([^)]*)\)/g
  let match

  while ((match = pattern.exec(raw)) !== null) {
    const name = String(match[1] || '').trim()
    const schedule = String(match[2] || '').trim()

    if (name) {
      rows.push({
        id: `profile-med-${rows.length}`,
        name,
        schedule: schedule || 'Saved in patient profile',
        active: true,
        source: 'profiles.current_medication',
      })
      usedRanges.push([match.index, match.index + match[0].length])
    }
  }

  let leftover = raw
  for (const [start, end] of usedRanges.slice().reverse()) {
    leftover = `${leftover.slice(0, start)} ${leftover.slice(end)}`
  }

  leftover
    .split(/\n|;|,/)
    .map((item) => item.trim())
    .filter(Boolean)
    .forEach((name) => {
      rows.push({
        id: `profile-med-${rows.length}`,
        name,
        schedule: 'Saved in patient profile',
        active: true,
        source: 'profiles.current_medication',
      })
    })

  if (rows.length === 0) {
    rows.push({
      id: 'profile-med-0',
      name: raw,
      schedule: 'Saved in patient profile',
      active: true,
      source: 'profiles.current_medication',
    })
  }

  return rows
}

function adminBuildFullSummary({ hr, spo2, steps, distance, bp, weightDay, weightSamples, waterSalt, symptoms, medications, reminders, deviceSync }) {
  const todayMY = toDateWithOffset(new Date().toISOString(), 480)
  const latestHr = adminLatestBy(hr, (row) => row.date)
  const latestSpo2 = adminLatestBy(spo2, (row) => row.date)
  const latestSteps = adminLatestBy(steps, (row) => row.date)
  const todaySteps = (steps || []).find((row) => row.date === todayMY) || null
  const latestDistance = adminLatestBy(distance, (row) => row.date)
  const latestBp = adminLatestBy(bp, (row) => `${row.reading_date || ''}T${row.reading_time || '00:00:00'}`)
  const latestWeightDay = adminLatestBy(weightDay, (row) => row.date)
  const latestWeightSample = adminLatestBy(weightSamples, (row) => row.time_ts)
  const latestWaterSalt = adminLatestBy(waterSalt, (row) => row.entry_date || row.date || row.created_at)
  const latestSymptom = adminLatestBy(symptoms, (row) => row.date || row.time_ts || row.created_at)
  // Same rule as the patient list (FR-A1): the most recent of last_sync_ts and updated_at.
  const lastSyncMs = (deviceSync || []).reduce((latest, row) => {
    const times = [row.last_sync_ts, row.updated_at]
      .map((value) => (value ? new Date(value).getTime() : NaN))
      .filter((value) => Number.isFinite(value))
    return times.length ? Math.max(latest, ...times) : latest
  }, -Infinity)
  const latestSyncTs = Number.isFinite(lastSyncMs) ? new Date(lastSyncMs).toISOString() : null

  const weightFromDay = adminNumber(latestWeightDay && (latestWeightDay.kg_avg ?? latestWeightDay.kg_max ?? latestWeightDay.kg_min))
  const weightFromSample = adminNumber(latestWeightSample && latestWeightSample.kg)

  return {
    heartRate: latestHr ? Math.round(adminNumber(latestHr.hr_avg) || 0) : null,
    spo2: latestSpo2 ? Math.round(adminNumber(latestSpo2.spo2_avg) || 0) : null,
    bpSystolic: latestBp ? adminNumber(latestBp.systolic ?? latestBp.bp_systolic ?? latestBp.sys) : null,
    bpDiastolic: latestBp ? adminNumber(latestBp.diastolic ?? latestBp.bp_diastolic ?? latestBp.dia) : null,
    bpPulse: latestBp ? adminNumber(latestBp.pulse ?? latestBp.bp_pulse) : null,
    weightKg: weightFromDay ?? weightFromSample,
    stepsToday: todaySteps ? Math.round(adminNumber(todaySteps.steps_total ?? todaySteps.total_steps ?? todaySteps.steps) || 0) : null,
    latestSteps: latestSteps ? Math.round(adminNumber(latestSteps.steps_total ?? latestSteps.total_steps ?? latestSteps.steps) || 0) : null,
    distanceToday: latestDistance ? Math.round(adminNumber(latestDistance.meters_total ?? latestDistance.distance_meters) || 0) : null,
    waterIntakeMl: latestWaterSalt ? adminNumber(latestWaterSalt.water_intake_ml ?? latestWaterSalt.water_intake) : null,
    waterStatus: latestWaterSalt ? (latestWaterSalt.water_status || null) : null,
    saltScore: latestWaterSalt ? adminNumber(latestWaterSalt.salt_score ?? latestWaterSalt.salt_intake) : null,
    saltStatus: latestWaterSalt ? (latestWaterSalt.salt_status || null) : null,
    latestSymptomDate: latestSymptom ? (latestSymptom.date || latestSymptom.time_ts || latestSymptom.created_at) : null,
    activeMedicationCount: (medications || []).filter((m) => m.active !== false).length,
    reminderCount: (reminders || []).length,
    lastSyncTs: latestSyncTs || adminMaxDate([
      latestHr && latestHr.date,
      latestSpo2 && latestSpo2.date,
      latestSteps && latestSteps.date,
      latestBp && `${latestBp.reading_date || ''}T${latestBp.reading_time || '00:00:00'}`,
      latestWeightSample && latestWeightSample.time_ts,
    ]),
  }
}

app.get('/api/admin/patient-full-data', requireAdmin, async (req, res) => {
  const patientId = req.query && req.query.patientId
  if (!patientId) return res.status(400).json({ error: 'missing patientId' })

  const malaysiaToday = new Date(Date.now() + 480 * 60000).toISOString().slice(0, 10)
  const defaultStart = new Date(`${malaysiaToday}T00:00:00.000Z`)
  defaultStart.setUTCDate(defaultStart.getUTCDate() - 6)

  const startDate = adminDateOnly(req.query.startDate, defaultStart.toISOString().slice(0, 10))
  const endDate = adminDateOnly(req.query.endDate, malaysiaToday)
  const startTs = `${startDate}T00:00:00+08:00`
  const endTs = `${endDate}T23:59:59.999+08:00`
  const errors = {}

  try {
    if (supabaseMock) {
      return res.status(200).json({
        patientId,
        range: { startDate, endDate },
        patient: null,
        profile: null,
        devices: [],
        deviceSync: [],
        summary: {},
        vitals: { hr: [], spo2: [], steps: [], distance: [], bp: [], weight: [], weightSamples: [] },
        logs: { symptoms: [], waterSalt: [], medications: [], reminders: [] },
        exerciseGoals: [],
        errors: {},
      })
    }

    const loadPatient = adminSafeSingle('patients', supabase.from('patients').select('*').eq('patient_id', patientId).maybeSingle(), errors)

    const loadProfile = async () => {
      const direct = await supabase.from('profiles').select('*').eq('user_id', patientId).maybeSingle()
      if (!direct.error && direct.data) return direct.data
      const patient = await loadPatient
      const profileLookupIds = adminUniqueValues([
        patientId,
        patient && patient.user_id,
        patient && patient.auth_user_id,
        patient && patient.patient_id,
        patient && patient.id,
      ])

      const profileQueries = []
      for (const lookupId of profileLookupIds) {
        profileQueries.push(() => supabase.from('profiles').select('*').eq('user_id', lookupId).maybeSingle())
        profileQueries.push(() => supabase.from('profiles').select('*').eq('id', lookupId).maybeSingle())
        profileQueries.push(() => supabase.from('profiles').select('*').eq('patient_id', lookupId).maybeSingle())
      }
      const rows = await adminSafeFallback('profiles', profileQueries, errors)
      return Array.isArray(rows) ? (rows[0] || null) : rows
    }

    const [patient, profileByUser, devices, deviceSync, hr, spo2, steps, distance, bp, weightDay, weightSamples, symptoms, waterSalt, medicationsFromTable, medicineHistory, reminders, exerciseGoals, latestWaterLimit] = await Promise.all([
      loadPatient,
      loadProfile(),
      adminSafeQuery('devices', supabase.from('devices').select('*').eq('patient_id', patientId).limit(30), errors),
      adminSafeQuery('device_sync_status', supabase.from('device_sync_status').select('*').eq('patient_id', patientId).limit(30), errors),
      adminSafeQuery('hr_day', supabase.from('hr_day').select('*').eq('patient_id', patientId).gte('date', startDate).lte('date', endDate).order('date', { ascending: true }), errors),
      adminSafeQuery('spo2_day', supabase.from('spo2_day').select('*').eq('patient_id', patientId).gte('date', startDate).lte('date', endDate).order('date', { ascending: true }), errors),
      adminSafeQuery('steps_day', supabase.from('steps_day').select('*').eq('patient_id', patientId).gte('date', startDate).lte('date', endDate).order('date', { ascending: true }), errors),
      adminSafeQuery('distance_day', supabase.from('distance_day').select('*').eq('patient_id', patientId).gte('date', startDate).lte('date', endDate).order('date', { ascending: true }), errors),
      adminSafeQuery('bp_readings', supabase.from('bp_readings').select('*').eq('patient_id', patientId).gte('reading_date', startDate).lte('reading_date', endDate).order('reading_date', { ascending: true }).order('reading_time', { ascending: true }), errors),
      adminSafeQuery('weight_day', supabase.from('weight_day').select('*').eq('patient_id', patientId).gte('date', startDate).lte('date', endDate).order('date', { ascending: true }), errors),
      adminSafeQuery('weight_sample', supabase.from('weight_sample').select('*').eq('patient_id', patientId).gte('time_ts', startTs).lte('time_ts', endTs).order('time_ts', { ascending: false }).limit(200), errors),
      adminSafeQuery('symptom_log', supabase.from('symptom_log').select('*').eq('patient_id', patientId).gte('date', startDate).lte('date', endDate).order('date', { ascending: false }).limit(200), errors),
      adminSafeFallback('water_salt_logs', [
        () => supabase.from('water_salt_logs').select('*').eq('patient_id', patientId).gte('entry_date', startDate).lte('entry_date', endDate).order('entry_date', { ascending: false }).limit(200),
        () => supabase.from('water_salt_logs').select('*').eq('patient_id', patientId).gte('date', startDate).lte('date', endDate).order('date', { ascending: false }).limit(200),
      ], errors),
      adminSafeQuery('medication', supabase.from('medication').select('*').eq('patient_id', patientId).limit(200), errors),
      adminSafeQuery('medicine_history', supabase.from('medicine_history').select('id,medicine_name,dose,timing,effective_from,effective_to').eq('patient_id', patientId).order('effective_from', { ascending: true }).limit(1000), errors),
      adminSafeQuery('reminders', supabase.from('reminders').select('*').eq('patient_id', patientId).limit(200), errors),
      adminSafeQuery(
        'exercise_goals',
        supabase
          .from('exercise_goals')
          .select('id,patient_id,week_key,goal,achievement_rating,created_at,updated_at')
          .eq('patient_id', patientId)
          .order('week_key', { ascending: false })
          .limit(12),
        errors
      ),
      adminSafeQuery('water_limit', supabase.from('water_salt_logs').select('water_limit_ml,entry_date').eq('patient_id', patientId).gt('water_limit_ml', 0).order('entry_date', { ascending: false }).limit(1), errors),
    ])

    const medicationsFromProfile = adminMedicationRowsFromProfile(profileByUser)
    const medications = (medicationsFromTable && medicationsFromTable.length > 0) ? medicationsFromTable : medicationsFromProfile

    const summary = adminBuildFullSummary({
      hr,
      spo2,
      steps,
      distance,
      bp,
      weightDay,
      weightSamples,
      waterSalt,
      symptoms,
      medications,
      reminders,
      deviceSync,
    })

    return res.status(200).json({
      patientId,
      range: { startDate, endDate },
      patient,
      profile: profileByUser,
      devices,
      deviceSync,
      summary,
      vitals: { hr, spo2, steps, distance, bp, weight: weightDay, weightSamples },
      logs: { symptoms, waterSalt, medications, medicineHistory, reminders },
      exerciseGoals,
      latestWaterLimit: latestWaterLimit[0] || null,
      errors,
    })
  } catch (error) {
    console.error('[api/admin/patient-full-data] error:', error)
    return res.status(500).json({ error: 'Failed to fetch full patient data', details: error.message })
  }
})

async function adminFetchAll(label, buildQuery, errors) {
  const rows = []
  try {
    for (let from = 0; ; from += 1000) {
      const { data, error } = await buildQuery().range(from, from + 999)
      if (error) throw error
      rows.push(...(data || []))
      if (!data || data.length < 1000) return rows
    }
  } catch (error) {
    console.warn(`[admin/overview] ${label}: ${error.message}`)
    errors[label] = error.message
    return []
  }
}

function adminGroupByPatient(rows) {
  const map = new Map()
  for (const row of rows) {
    if (!map.has(row.patient_id)) map.set(row.patient_id, [])
    map.get(row.patient_id).push(row)
  }
  return (patientId) => map.get(patientId) || []
}

async function adminLoadLogs(startDate, endDate, errors) {
  const byDay = (table, column) => adminFetchAll(table, () => supabase.from(table).select('*')
    .gte(column, startDate).lte(column, endDate)
    .order(column, { ascending: true }).order('id', { ascending: true }), errors)

  const [bp, weight, weightSamples, symptoms, waterSalt] = await Promise.all([
    adminFetchAll('bp_readings', () => supabase.from('bp_readings').select('*')
      .gte('reading_date', startDate).lte('reading_date', endDate)
      .order('reading_date', { ascending: true }).order('reading_time', { ascending: true }).order('id', { ascending: true }), errors),
    adminFetchAll('weight_day', () => supabase.from('weight_day').select('*')
      .gte('date', startDate).lte('date', endDate)
      .order('date', { ascending: true }).order('patient_id', { ascending: true }), errors),
    adminFetchAll('weight_sample', () => supabase.from('weight_sample').select('*')
      .gte('time_ts', `${startDate}T00:00:00+08:00`).lte('time_ts', `${endDate}T23:59:59.999+08:00`)
      .order('time_ts', { ascending: false }).order('id', { ascending: true }), errors),
    byDay('symptom_log', 'date'),
    byDay('water_salt_logs', 'entry_date'),
  ])
  symptoms.reverse()
  waterSalt.reverse()

  return {
    bp: adminGroupByPatient(bp),
    weight: adminGroupByPatient(weight),
    weightSamples: adminGroupByPatient(weightSamples),
    symptoms: adminGroupByPatient(symptoms),
    waterSalt: adminGroupByPatient(waterSalt),
  }
}

function adminWeeklyStatus(endDate, { bp, weight, weightSamples, symptoms, waterSalt }) {
  const map = {}
  const day = new Date(`${endDate}T00:00:00.000Z`)
  day.setUTCDate(day.getUTCDate() - 6)
  for (let i = 0; i < 7; i += 1) {
    map[day.toISOString().slice(0, 10)] = { has_weight: false, has_symptoms: false, has_bp: false, has_water_diet: false }
    day.setUTCDate(day.getUTCDate() + 1)
  }
  const mark = (rows, key, dateOf) => rows.forEach((row) => {
    const entry = map[dateOf(row)]
    if (entry) entry[key] = true
  })
  mark(weight, 'has_weight', (row) => row.date)
  mark(weightSamples, 'has_weight', (row) => toDateWithOffset(row.time_ts, 480))
  mark(bp, 'has_bp', (row) => row.reading_date)
  mark(symptoms, 'has_symptoms', (row) => row.date)
  mark(waterSalt, 'has_water_diet', (row) => row.entry_date)
  return map
}

app.get('/api/admin/overview', requireAdmin, async (req, res) => {
  const isDate = (value) => /^\d{4}-\d{2}-\d{2}$/.test(String(value || ''))
  const endDate = isDate(req.query.endDate) ? req.query.endDate : malaysiaTodayIso()
  const start = new Date(`${endDate}T00:00:00.000Z`)
  start.setUTCDate(start.getUTCDate() - 6)
  const startDate = start.toISOString().slice(0, 10)
  const logsStart = isDate(req.query.logsStart) ? req.query.logsStart : null
  const logsEnd = isDate(req.query.logsEnd) ? req.query.logsEnd : endDate
  const errors = {}

  try {
    if (supabaseMock) return res.status(200).json({ range: { startDate, endDate }, patients: [], data: {}, errors })

    const daily = (table) => adminFetchAll(table, () => supabase.from(table).select('*')
      .gte('date', startDate).lte('date', endDate)
      .order('date', { ascending: true }).order('patient_id', { ascending: true }), errors).then(adminGroupByPatient)
    const all = (table, key) => adminFetchAll(table, () => supabase.from(table).select('*')
      .order('patient_id', { ascending: true }).order(key, { ascending: true }), errors).then(adminGroupByPatient)

    const [base, hr, spo2, steps, distance, logs, longLogs, devices, medicationRows, reminders, goals] = await Promise.all([
      loadPatientRows(supabase),
      daily('hr_day'),
      daily('spo2_day'),
      daily('steps_day'),
      daily('distance_day'),
      adminLoadLogs(startDate, endDate, errors),
      logsStart ? adminLoadLogs(logsStart, logsEnd, errors) : null,
      all('devices', 'device_id'),
      all('medication', 'id'),
      all('reminders', 'id'),
      all('exercise_goals', 'id'),
    ])

    const syncOf = adminGroupByPatient(base.deviceSync)
    const data = {}

    for (const patient of base.patients) {
      const id = patient.patient_id
      const profile = { ...(base.profiles.get(id) || {}) }
      if (profile.ic) profile.ic = String(profile.ic).slice(-4)
      const own = (source) => ({
        bp: source.bp(id),
        weight: source.weight(id),
        weightSamples: source.weightSamples(id),
        symptoms: source.symptoms(id),
        waterSalt: source.waterSalt(id),
      })
      const week = own(logs)
      const medications = medicationRows(id).length ? medicationRows(id) : adminMedicationRowsFromProfile(profile)
      const deviceSync = syncOf(id)

      data[id] = {
        patientId: id,
        range: { startDate, endDate },
        patient,
        profile: profile.user_id ? profile : null,
        devices: devices(id),
        deviceSync,
        summary: adminBuildFullSummary({
          hr: hr(id),
          spo2: spo2(id),
          steps: steps(id),
          distance: distance(id),
          bp: week.bp,
          weightDay: week.weight,
          weightSamples: week.weightSamples,
          waterSalt: week.waterSalt,
          symptoms: week.symptoms,
          medications,
          reminders: reminders(id),
          deviceSync,
        }),
        vitals: {
          hr: hr(id),
          spo2: spo2(id),
          steps: steps(id),
          distance: distance(id),
          bp: week.bp,
          weight: week.weight,
          weightSamples: week.weightSamples,
        },
        logs: { symptoms: week.symptoms, waterSalt: week.waterSalt, medications, reminders: reminders(id) },
        exerciseGoals: goals(id).sort((a, b) => String(b.week_key).localeCompare(String(a.week_key))).slice(0, 12),
        weeklyStatus: adminWeeklyStatus(endDate, week),
        longLogs: longLogs ? own(longLogs) : null,
        errors,
      }
    }

    return res.status(200).json({ range: { startDate, endDate }, patients: patientListFrom(base), data, errors })
  } catch (error) {
    console.error('[api/admin/overview] error:', error)
    return res.status(500).json({ error: 'Failed to load the patient overview', details: error.message })
  }
})

// Admin login endpoint
const adminLoginRoute = require('./routes/admin/login')(supabase);
app.post('/api/admin/login', adminLoginRoute);


// --- MEDICATION ROUTES ---
app.get('/patient/medications', async (req, res) => {
  const pid = req.query.patientId
  if (!pid) return res.status(400).json({ error: 'missing patientId' })

  try {
    const { data, error } = await supabase
      .from('medication')
      .select('*')
      .eq('patient_id', pid)

    if (error) throw error

    const prefs = {
      beta_blockers: false,
      raas_inhibitors: false,
      mras: false,
      sglt2_inhibitors: false,
      statin: false,
      notify_hour: 9
    }

    if (data) {
      data.forEach(m => {
        if (m.class && prefs.hasOwnProperty(m.class)) {
          prefs[m.class] = m.active
        }
      })
    }

    return res.status(200).json({ preferences: prefs })
  } catch (e) {
    console.error('[medications] get error:', e)
    return res.status(500).json({ error: e.message })
  }
})

app.post('/patient/medications', async (req, res) => {
  const { patientId, ...prefs } = req.body
  if (!patientId) return res.status(400).json({ error: 'missing patientId' })

  try {
    // 1. Get existing medications to find IDs
    const { data: existing, error: fetchError } = await supabase
      .from('medication')
      .select('*')
      .eq('patient_id', patientId)

    if (fetchError) throw fetchError

    const updates = []
    const inserts = []

    const categories = {
      beta_blockers: 'Beta Blockers',
      raas_inhibitors: 'RAAS Inhibitors',
      mras: 'MRAs',
      sglt2_inhibitors: 'SGLT2 Inhibitors',
      statin: 'Statin'
    }

    Object.keys(categories).forEach(key => {
      if (prefs.hasOwnProperty(key)) {
        const isActive = prefs[key]
        const match = existing ? existing.find(m => m.class === key) : null

        if (match) {
          // Update if active status changed
          if (match.active !== isActive) {
            updates.push({
              id: match.id,
              active: isActive,
              updated_at: new Date().toISOString()
            })
          }
        } else {
          inserts.push({
            patient_id: patientId,
            name: categories[key],
            class: key,
            active: isActive
          })
        }
      }
    })

    console.log('[medications] computed', { patientId, updatesCount: updates.length, insertsCount: inserts.length })

    if (updates.length > 0) {
      for (const u of updates) {
        const { error } = await supabase.from('medication').update({ active: u.active, updated_at: u.updated_at }).eq('id', u.id)
        if (error) throw error
      }
    }

    if (inserts.length > 0) {
      const payload = inserts.map((x) => ({ ...x, patient_id: patientId }))
      console.log('[medications] insert payload', payload)
      const { error } = await supabase.from('medication').insert(payload)
      if (error) throw error
    }

    return res.status(200).json({ ok: true })
  } catch (e) {
    console.error('[medications] save error:', e)
    return res.status(500).json({ error: e.message })
  }
})

// --- SYNC METRICS ROUTE ---
app.post('/patient/sync-metrics', async (req, res) => {
  const { patient_id, steps_samples, hr_samples, distance_samples, spo2_samples, date } = req.body

  if (!patient_id) {
    return res.status(400).json({ error: 'Missing patient_id' })
  }

  // Use authenticated client if token provided, to bypass RLS
  let sb = supabase
  const authHeader = req.headers.authorization
  if (authHeader) {
    sb = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_ANON_KEY, {
      global: { headers: { Authorization: authHeader } }
    })
  }

  console.log(`[sync-metrics] Syncing for ${patient_id} on ${date || 'unknown date'} (Auth: ${!!authHeader})`)

  // Helper to process metrics consistently with /ingest/ routes
  // Includes: Raw Upsert, Hour Aggregation, Day Aggregation
  const processMetric = async (label, items, rawTable, hourTable, dayTable, mapRaw, aggFn, finalizeFn) => {
    if (!items || items.length === 0) return

    // 1. Upsert Raw
    const rawRows = items.map(i => {
      const ts = i.time || i.startTime || i.timeTs
      // Generate deterministic UID to avoid duplicates if re-synced
      // We use patient_id + label + timestamp
      const uid = `${patient_id}-${label}-${ts}`
      return { ...mapRaw(i), patient_id, record_uid: uid }
    })

    const { error: errRaw } = await sb.from(rawTable).upsert(rawRows, { onConflict: 'record_uid', ignoreDuplicates: true })
    if (errRaw) console.error(`[sync-metrics] ${label} raw error:`, errRaw.message)

    // 2. Aggregate Hour & Day
    const hourMap = new Map()
    const dayMap = new Map()

    for (const i of items) {
      const ts = i.time || i.endTime || i.startTime
      // Bucket by Malaysia Time (UTC+8) for hour aggregates
      const h = toHourWithOffset(ts, 480)
      const d = toDateWithOffset(ts, 480)
      aggFn(hourMap, h, i)
      aggFn(dayMap, d, i)
    }

    // 3. Upsert Aggregates
    const hourRows = []
    for (const [h, val] of hourMap) {
      const final = finalizeFn ? finalizeFn(val) : val
      hourRows.push({ patient_id, hour_ts: h, ...final })
    }
    if (hourRows.length) {
      const { error } = await sb.from(hourTable).upsert(hourRows, { onConflict: 'patient_id, hour_ts' })
      if (error) console.error(`[sync-metrics] ${label} hour error:`, error.message)
    }

    const dayRows = []
    for (const [d, val] of dayMap) {
      const final = finalizeFn ? finalizeFn(val) : val
      dayRows.push({ patient_id, date: d, ...final })
    }
    if (dayRows.length) {
      const { error } = await sb.from(dayTable).upsert(dayRows, { onConflict: 'patient_id, date' })
      if (error) console.error(`[sync-metrics] ${label} day error:`, error.message)
    }
  }

  try {
    // STEPS
    await processMetric(
      'steps',
      steps_samples,
      'steps_event',
      'steps_hour',
      'steps_day',
      (i) => ({ start_ts: i.startTime, end_ts: i.endTime, count: i.count }),
      (map, key, i) => map.set(key, (map.get(key) || 0) + i.count),
      (val) => ({ steps_total: val })
    )

    // DISTANCE
    await processMetric(
      'distance',
      distance_samples,
      'distance_event',
      'distance_hour',
      'distance_day',
      (i) => ({ start_ts: i.startTime, end_ts: i.endTime, meters: Math.round(i.distanceMeters) }),
      (map, key, i) => map.set(key, (map.get(key) || 0) + i.distanceMeters),
      (val) => ({ meters_total: Math.round(val) })
    )

    // HR
    await processMetric(
      'hr',
      hr_samples,
      'hr_sample',
      'hr_hour',
      'hr_day',
      (i) => ({ time_ts: i.time, bpm: i.bpm }),
      (map, key, i) => {
        const curr = map.get(key) || { min: 999, max: 0, sum: 0, count: 0 }
        curr.min = Math.min(curr.min, i.bpm)
        curr.max = Math.max(curr.max, i.bpm)
        curr.sum += i.bpm
        curr.count++
        map.set(key, curr)
      },
      (val) => ({ hr_min: Math.round(val.min), hr_max: Math.round(val.max), hr_avg: Math.round(val.sum / val.count), hr_count: val.count })
    )

    // SPO2
    await processMetric(
      'spo2',
      spo2_samples,
      'spo2_sample',
      'spo2_hour',
      'spo2_day',
      (i) => ({ time_ts: i.time, spo2_pct: i.percentage }),
      (map, key, i) => {
        const curr = map.get(key) || { min: 999, max: 0, sum: 0, count: 0 }
        curr.min = Math.min(curr.min, i.percentage)
        curr.max = Math.max(curr.max, i.percentage)
        curr.sum += i.percentage
        curr.count++
        map.set(key, curr)
      },
      (val) => ({ spo2_min: Math.round(val.min), spo2_max: Math.round(val.max), spo2_avg: Math.round(val.sum / val.count), spo2_count: val.count })
    )

    try {
      const offsetMin = 480
      const candidates = []
        ; (steps_samples || []).forEach(s => {
          if (s.endTime) {
            const utcMs = new Date(s.endTime).getTime()
            const localMs = utcMs + offsetMin * 60000
            candidates.push({ utcMs, localMs, ts: s.endTime })
          }
        })
        ; (distance_samples || []).forEach(s => {
          if (s.endTime) {
            const utcMs = new Date(s.endTime).getTime()
            const localMs = utcMs + offsetMin * 60000
            candidates.push({ utcMs, localMs, ts: s.endTime })
          }
        })
        ; (hr_samples || []).forEach(s => {
          if (s.time) {
            const utcMs = new Date(s.time).getTime()
            const localMs = utcMs + offsetMin * 60000
            candidates.push({ utcMs, localMs, ts: s.time })
          }
        })
        ; (spo2_samples || []).forEach(s => {
          if (s.time) {
            const utcMs = new Date(s.time).getTime()
            const localMs = utcMs + offsetMin * 60000
            candidates.push({ utcMs, localMs, ts: s.time })
          }
        })
      if (candidates.length) {
        const best = candidates.reduce((m, c) => (c.localMs > m.localMs ? c : m))
        const maxTs = new Date(best.ts).toISOString()
        await sb.from('device_sync_status').upsert({ patient_id, last_sync_ts: maxTs, updated_at: new Date().toISOString() }, { onConflict: 'patient_id' })
      }
    } catch (_) { }
    return res.status(200).json({ ok: true })

  } catch (e) {
    console.error('[sync-metrics] exception:', e)
    return res.status(500).json({ error: e.message })
  }
})



// --- Blood Pressure Module Routes ---

// multer setup
const uploadDir = 'uploads';
if (!fs.existsSync(uploadDir)) { fs.mkdirSync(uploadDir); }
const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, uploadDir),
  filename: (req, file, cb) => cb(null, Date.now() + path.extname(file.originalname)),
});
const upload = multer({ storage: storage });
const uploadMiddleware = upload.single('image');

// Import BP module routes
let processImageRoute, addManualEventRoute, getHealthEventsRoute;
try {
  processImageRoute = require('./routes/bp/processImage')(supabase, uploadMiddleware);
  addManualEventRoute = require('./routes/bp/addManualEvent')(supabase);
  getHealthEventsRoute = require('./routes/bp/getHealthEvents')(supabase);
  console.log('[server] BP routes loaded successfully');
} catch (err) {
  console.error('[server] Error loading BP routes:', err);
  process.exit(1);
}

// Register BP routes
app.post('/api/process-image', processImageRoute);
app.post('/api/add-manual-event', addManualEventRoute);
app.get('/api/health-events', getHealthEventsRoute);

// Debug route to list available Gemini models
app.get('/api/debug/models', async (req, res) => {
  try {
    const key = process.env.GEMINI_API_KEY
    if (!key) return res.status(500).json({ error: 'No GEMINI_API_KEY set' })

    // Use global fetch (Node 18+)
    const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?key=${key}`)
    if (!response.ok) {
      const errText = await response.text()
      return res.status(response.status).json({ error: 'Failed to list models', details: errText })
    }
    const data = await response.json()
    return res.json(data)
  } catch (error) {
    return res.status(500).json({ error: error.message })
  }
})


// --- DIAGNOSTIC ROUTE ---
app.get('/api/debug/list-models', async (req, res) => {
  try {
    const apiKey = process.env.GEMINI_API_KEY;
    // We use a raw fetch to bypass the SDK and ask Google directly
    const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?key=${apiKey}`);
    const data = await response.json();

    // Log to server console so user can see it in Render logs
    console.log('[Diagnostic] Available Models:', JSON.stringify(data, null, 2));

    // This will return a list of "name": "models/..."
    res.json(data);
  } catch (error) {
    console.error('[Diagnostic] Error listing models:', error);
    res.status(500).json({ error: error.message });
  }
});

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function isRetryableGeminiError(error) {
  const msg = String(error?.message || error || '')
  return (
    msg.includes('503') ||
    msg.includes('Service Unavailable') ||
    msg.includes('high demand') ||
    msg.includes('overloaded') ||
    msg.includes('unavailable')
  )
}

async function generateWithRetry(prompt, systemInstruction) {
  const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY)

  const modelNames = [
    process.env.GEMINI_MODEL || 'gemini-2.0-flash',
    'gemini-2.5-flash'
  ]

  let lastError = null

  for (const modelName of modelNames) {
    const model = genAI.getGenerativeModel({
      model: modelName,
      systemInstruction
    })

    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        console.log(`[Gemini] Trying model=${modelName}, attempt=${attempt}`)
        const result = await model.generateContent(prompt)
        const response = result.response
        const text = response.text()
        return text
      } catch (error) {
        lastError = error
        console.error(`[Gemini] Failed model=${modelName}, attempt=${attempt}:`, error?.message || error)

        if (!isRetryableGeminiError(error)) {
          throw error
        }

        if (attempt < 3) {
          const delay = 1000 * attempt
          console.log(`[Gemini] Retry in ${delay}ms`)
          await sleep(delay)
        }
      }
    }
  }

  throw lastError || new Error('Gemini request failed')
}

// AI MyChat Route - smarter patient question answering
app.post('/api/chat/symptoms', async (req, res) => {
  console.log('[MyChat] Request received', { body: req.body })

  try {
    const { message, patientId } = req.body

    if (!message || !String(message).trim()) {
      return res.status(400).json({ error: 'Message is required' })
    }

    if (!patientId) {
      return res.status(400).json({ error: 'Patient ID is required' })
    }

    const userMessage = String(message).trim()
    const lowerMsg = userMessage.toLowerCase()

    const unrelatedPatterns = [
      'math', 'calculate', 'coding', 'programming', 'javascript', 'python',
      'celebrity', 'movie', 'drama', 'game', 'homework', 'assignment',
      'weather', 'stock', 'bitcoin', 'recipe', 'joke', 'song', 'lyrics'
    ]

    const healthPatterns = [
      'heart', 'heart failure', 'hf', 'cardiac', 'jantung',
      'symptom', 'symptoms', 'gejala', 'simptom',
      'breath', 'breathing', 'shortness of breath', 'breathless', 'hard to breathe',
      'cannot breathe', 'cant breathe', 'sesak nafas', 'nafas',
      'chest pain', 'chest tightness', 'sakit dada',
      'swelling', 'swollen', 'bengkak', 'ankle', 'leg', 'feet', 'kaki',
      'cough', 'batuk', 'tired', 'fatigue', 'weak', 'penat', 'letih', 'lemah',
      'dizzy', 'pening', 'faint', 'pitam', 'palpitation', 'jantung laju',
      'sleep', 'pillow', 'lie flat', 'orthopnea', 'tidur',
      'abdomen', 'stomach', 'perut',
      'blood pressure', 'bp', 'systolic', 'diastolic', 'tekanan darah',
      'darah tinggi', 'darah rendah', 'heart rate', 'pulse', 'bpm', 'nadi',
      'spo2', 'oxygen', 'o2', 'oksigen', 'temperature', 'fever', 'demam',
      'weight', 'body weight', 'kg', 'berat', 'berat badan',
      'water', 'fluid', 'air', 'cecair', 'salt', 'sodium', 'garam',
      'diet', 'food', 'makanan', 'exercise', 'walk', 'walking', 'steps',
      'activity', 'senaman', 'berjalan', 'langkah',
      'medication', 'medicine', 'drug', 'pill', 'tablet', 'capsule', 'ubat',
      'dose', 'dosage', 'side effect', 'makan ubat',
      'tonight', 'night', 'malam', 'noon', 'tengah hari', '10pm', '10 pm',
      '12pm', '12 pm', 'same time',
      'reminder', 'appointment', 'doctor', 'clinic', 'hospital',
      'peringatan', 'janji temu', 'doktor', 'klinik',
      'reading', 'readings', 'vitals', 'result', 'results', 'summary', 'trend',
      'record', 'history', 'log', 'my health', 'my data', 'my record',
      'bacaan', 'rekod', 'kesihatan saya', 'data saya',
      'normal', 'abnormal', 'danger', 'dangerous', 'risk', 'safe',
      'what should i do', 'should i', 'can i', 'is this normal',
      'apa perlu saya buat', 'boleh ke', 'normal ke', 'bahaya', 'risiko',
      'help', 'tolong', 'why', 'kenapa', 'mean', 'means', 'maksud'
    ]

    const hasHealthSignal = healthPatterns.some((keyword) => lowerMsg.includes(keyword))
    const hasUnrelatedSignal = unrelatedPatterns.some((keyword) => lowerMsg.includes(keyword))

    if ((hasUnrelatedSignal && !hasHealthSignal) || !hasHealthSignal) {
      return res.json({
        reply: 'I can only help with heart failure, symptoms, medication, reminders, vitals, and related health questions in MyHFGuard.',
        timestamp: new Date().toISOString()
      })
    }

    const healthData = await fetchPatientHealthData(patientId)

    const systemInstruction = `You are MyHFGuard AI, a STRICT heart-failure support assistant for patients.

VERY IMPORTANT RULES:
1. ONLY answer questions related to heart failure, symptoms, blood pressure, heart rate, SpO2, weight, medication, reminders, exercise, water/fluid, salt/diet, patient health logs, and when to contact a doctor or emergency services.
2. If outside those topics, say exactly: "I can only help with heart failure, symptoms, medication, reminders, vitals, and related health questions in MyHFGuard."
3. Do not answer maths, celebrity, entertainment, school homework, coding, general knowledge, jokes, or unrelated chat.
4. Use simple language. Avoid medical jargon.
5. Keep answers short and clear.
6. Do not diagnose.
7. Do not change medication dose. Tell the patient to follow doctor instructions or contact the clinic.
8. If patient data is missing, say there is no recent data in the app and suggest logging it.
9. If the patient asks about their readings, use the provided recent vitals and symptoms.
10. If symptoms sound dangerous, tell the patient to seek emergency help immediately.
11. For medication reminders, treat 12pm, noon, and tengah hari as 12:00 PM.
12. Treat 10pm, night, malam, and tonight as the 10:00 PM reminder group. When asked about tonight's medicine, list only medicines scheduled for 10:00 PM.

DANGER SIGNS - advise emergency help immediately if the patient mentions:
- chest pain or chest tightness
- severe shortness of breath or cannot breathe
- fainting, collapse, confusion, or blue lips
- SpO2 below 90%
- blood pressure 180/120 or higher
- very fast or very slow heart rate with symptoms

WARNING SIGNS - advise contacting doctor/clinic soon if:
- increasing breathlessness
- leg/ankle/feet swelling
- needing more pillows or sitting up to sleep
- sudden weight gain
- SpO2 below 95%
- blood pressure is high or low
- heart rate is unusually high or low
- symptoms are getting worse

PATIENT CONTEXT:
${healthData.summary}

RECENT VITALS:
- Heart Rate: ${healthData.hr}
- Blood Pressure: ${healthData.bp}
- SpO2: ${healthData.spo2}
- Weight: ${healthData.weight}
- Steps: ${healthData.steps}
- Recent Symptoms: ${healthData.symptoms}
- Current Medications: ${healthData.medications}

ANSWER STYLE:
- Start with the direct answer.
- Then give 1 to 3 short actions.
- Mention emergency help only when needed.
- If the user uses Malay/BM, answer in simple Malay/BM. Otherwise answer in simple English.`

    const prompt = `Patient question:\n"${userMessage}"\n\nAnswer using the rules and patient data above.`

    const text = await generateWithRetry(prompt, systemInstruction)

    return res.status(200).json({
      reply: text,
      timestamp: new Date().toISOString()
    })
  } catch (error) {
    console.error('MyChat error:', error)
    return res.status(200).json({
      reply:
        'AI service is currently busy. Please try again later.\n\nIf you have chest pain, severe shortness of breath, fainting, or stroke symptoms, please seek emergency help immediately.',
      timestamp: new Date().toISOString()
    })
  }
})

// Helper function to fetch patient health data
async function fetchPatientHealthData(patientId) {
  try {
    const today = new Date()
    const sevenDaysAgo = new Date(today)
    sevenDaysAgo.setDate(today.getDate() - 7)
    const dateStr = sevenDaysAgo.toISOString().split('T')[0]

    // Fetch recent vitals
    const [hrData, bpData, spo2Data, weightData, weightSampleData, stepsData, symptomsData, medicationsData, profileMedicationData] = await Promise.all([
      // Heart Rate - last 7 days
      supabase
        .from('hr_day')
        .select('date, hr_min, hr_max, hr_avg')
        .eq('patient_id', patientId)
        .gte('date', dateStr)
        .order('date', { ascending: false })
        .limit(7),

      // Blood Pressure - last 7 readings
      supabase
        .from('bp_readings')
        .select('reading_date, reading_time, systolic, diastolic, pulse')
        .eq('patient_id', patientId)
        .order('reading_date', { ascending: false })
        .order('reading_time', { ascending: false })
        .limit(7),

      // SpO2 - last 7 days
      supabase
        .from('spo2_day')
        .select('date, spo2_min, spo2_max, spo2_avg')
        .eq('patient_id', patientId)
        .gte('date', dateStr)
        .order('date', { ascending: false })
        .limit(7),

      // Weight - last 7 days
      supabase
        .from('weight_day')
        .select('date, kg_min, kg_max, kg_avg')
        .eq('patient_id', patientId)
        .gte('date', dateStr)
        .order('date', { ascending: false })
        .limit(7),

      // Raw mobile weight readings, used when newer than weight_day.
      supabase
        .from('weight_sample')
        .select('time_ts, kg')
        .eq('patient_id', patientId)
        .gte('time_ts', new Date(`${dateStr}T00:00:00+08:00`).toISOString())
        .order('time_ts', { ascending: false })
        .limit(20),

      // Steps - last 7 days
      supabase
        .from('steps_day')
        .select('date, steps_total')
        .eq('patient_id', patientId)
        .gte('date', dateStr)
        .order('date', { ascending: false })
        .limit(7),

      // Symptoms - last 7 days
      supabase
        .from('symptom_log')
        .select('date, cough, sob_activity, leg_swelling, sudden_weight_gain, abd_discomfort, orthopnea, notes')
        .eq('patient_id', patientId)
        .gte('date', dateStr)
        .order('date', { ascending: false })
        .limit(7),

      // Current medications
      supabase
        .from('medication')
        .select('name, class')
        .eq('patient_id', patientId)
        .eq('active', true),

      // This is the same medication list displayed on the patient My Chat page.
      supabase
        .from('profiles')
        .select('current_medication')
        .eq('user_id', patientId)
        .maybeSingle()
    ])

    // Format the data
    const formatHR = (data) => {
      if (!data || data.length === 0) return 'No recent data'
      const latest = data[0]
      return `Latest: ${latest.hr_avg} bpm (range: ${latest.hr_min}-${latest.hr_max}), Trend: ${data.length} days recorded`
    }

    const formatBP = (data) => {
      if (!data || data.length === 0) return 'No recent data'
      const latest = data[0]
      return `Latest: ${latest.systolic}/${latest.diastolic} mmHg, Pulse: ${latest.pulse} bpm, ${data.length} readings in past week`
    }

    const formatSpO2 = (data) => {
      if (!data || data.length === 0) return 'No recent data'
      const latest = data[0]
      return `Latest: ${latest.spo2_avg}% (range: ${latest.spo2_min}-${latest.spo2_max}%), ${data.length} days recorded`
    }

    const formatWeight = (dayData, sampleData) => {
      const valuesByDate = new Map()

      for (const row of dayData || []) {
        const value = Number(row.kg_avg ?? row.kg_max ?? row.kg_min)
        if (row.date && Number.isFinite(value)) valuesByDate.set(row.date, value)
      }

      const sampleDates = new Set()
      for (const row of sampleData || []) {
        const value = Number(row.kg)
        const date = row.time_ts ? toDateWithOffset(row.time_ts, 480) : null
        if (!date || !Number.isFinite(value) || sampleDates.has(date)) continue

        // Samples are newest first. Prefer the newest raw mobile reading for a day.
        valuesByDate.set(date, value)
        sampleDates.add(date)
      }

      const entries = [...valuesByDate.entries()].sort(([dateA], [dateB]) =>
        dateB.localeCompare(dateA)
      )
      if (entries.length === 0) return 'No recent data'

      const latestWeight = entries[0][1]
      const oldestWeight = entries[entries.length - 1][1]
      const change = latestWeight - oldestWeight

      return `Latest: ${latestWeight} kg, Change over week: ${change > 0 ? '+' : ''}${change.toFixed(1)} kg`
    }

    const formatSteps = (data) => {
      if (!data || data.length === 0) return 'No recent data'
      const avg = data.reduce((sum, d) => sum + d.steps_total, 0) / data.length
      return `Average: ${Math.round(avg)} steps/day over ${data.length} days`
    }

    const formatSymptoms = (data) => {
      if (!data || data.length === 0) return 'No symptoms logged recently'
      const latest = data[0]
      const symptoms = []
      if (latest.cough > 0) symptoms.push(`Cough (${latest.cough}/5)`)
      if (latest.sob_activity > 0) symptoms.push(`Shortness of breath (${latest.sob_activity}/5)`)
      if (latest.leg_swelling > 0) symptoms.push(`Leg swelling (${latest.leg_swelling}/5)`)
      if (latest.sudden_weight_gain > 0) symptoms.push(`Weight gain (${latest.sudden_weight_gain}/5)`)
      if (latest.abd_discomfort > 0) symptoms.push(`Abdominal discomfort (${latest.abd_discomfort}/5)`)
      if (latest.orthopnea > 0) symptoms.push(`Difficulty sleeping flat (${latest.orthopnea}/5)`)
      if (latest.notes) symptoms.push(`Notes: ${latest.notes}`)
      return symptoms.length > 0 ? symptoms.join(', ') : 'No significant symptoms'
    }

    const normalizeProfileMedications = (raw) => {
      return String(raw || '')
        .split(/\n|;|,/)
        .map((item) => item.trim())
        .filter(Boolean)
        .map((item) => {
          const schedule = String(item.match(/\((.*?)\)/)?.[1] || '').toLowerCase()
          const name = item.replace(/\(.*?\)/g, '').trim()

          const isNoon =
            schedule.includes('noon') ||
            schedule.includes('12pm') ||
            schedule.includes('12 pm') ||
            schedule.includes('tengah hari')
          const isNight =
            schedule.includes('night') ||
            schedule.includes('malam') ||
            schedule.includes('10pm') ||
            schedule.includes('10 pm')

          if (isNoon) return `${name} (12:00 PM)`
          if (isNight) return `${name} (10:00 PM)`
          return item
        })
        .join('; ')
    }

    const formatMedications = (data, profile) => {
      const profileMedication = String(profile?.current_medication || '').trim()

      if (profileMedication) return normalizeProfileMedications(profileMedication)
      if (!data || data.length === 0) return 'No active medications'

      return data
        .map((m) => (m.class ? `${m.name} (${m.class})` : m.name))
        .join('; ')
    }

    return {
      summary: 'Heart failure patient being monitored through MyHFGuard App',
      hr: formatHR(hrData.data),
      bp: formatBP(bpData.data),
      spo2: formatSpO2(spo2Data.data),
      weight: formatWeight(weightData.data, weightSampleData.data),
      steps: formatSteps(stepsData.data),
      symptoms: formatSymptoms(symptomsData.data),
      medications: formatMedications(
        medicationsData.data,
        profileMedicationData.data
      )
    }

  } catch (error) {
    console.error('[Helper fetchPatientHealthData] Error fetching patient health data:', error)
    return {
      summary: 'Unable to fetch patient data',
      hr: 'N/A',
      bp: 'N/A',
      spo2: 'N/A',
      weight: 'N/A',
      steps: 'N/A',
      symptoms: 'N/A',
      medications: 'N/A'
    }
  }
}


// Health Check
const healthHandler = (req, res) => {
  const usingServiceKey = !!process.env.SUPABASE_SERVICE_ROLE_KEY
  res.json({
    status: 'ok',
    service: 'vitalink-server',
    supabase: {
      connected: !!supabase,
      usingServiceKey: usingServiceKey, // This tells us if we have admin privileges
      mode: usingServiceKey ? 'admin' : 'anon'
    }
  })
}

app.get('/api/health', healthHandler)
app.get('/health', healthHandler)


// Sync metrics endpoint
// const syncMetricsRoute = require('./routes/patient/syncMetrics')(supabase);
// app.post('/patient/sync-metrics', syncMetricsRoute);


// Check daily log status (weight, bp, symptoms)
app.get('/patient/daily-status', async (req, res) => {
  const { patientId, date } = req.query
  if (!patientId || !date) return res.status(400).json({ error: 'Missing params' })
  try {
    if (supabaseMock) {
      return res.json({ has_weight: false, has_bp: false, has_symptoms: false })
    }
    const sampleStart = new Date(`${date}T00:00:00+08:00`)
    const sampleEnd = new Date(sampleStart)
    sampleEnd.setUTCDate(sampleEnd.getUTCDate() + 1)

    const [w, weightSamples, bp, s] = await Promise.all([
      supabase.from('weight_day').select('date').eq('patient_id', patientId).eq('date', date).maybeSingle(),
      supabase.from('weight_sample').select('time_ts').eq('patient_id', patientId).gte('time_ts', sampleStart.toISOString()).lt('time_ts', sampleEnd.toISOString()).limit(1),
      supabase.from('bp_readings').select('reading_date').eq('patient_id', patientId).eq('reading_date', date).maybeSingle(),
      supabase.from('symptom_log').select('date').eq('patient_id', patientId).eq('date', date).maybeSingle(),
    ])
    return res.json({
      has_weight: !!(w && w.data) || (weightSamples.data || []).length > 0,
      has_bp: !!(bp && bp.data),
      has_symptoms: !!(s && s.data)
    })
  } catch (e) {
    return res.status(500).json({ error: e.message })
  }
})

// Check weekly log status (weight, vitals, symptoms, water and diet) for last 7 days ending on endDate (or today)
app.get('/patient/weekly-status', async (req, res) => {
  const { patientId, endDate } = req.query
  if (!patientId) return res.status(400).json({ error: 'Missing patientId' })

  try {
    const endStr = endDate || new Date(Date.now() + 480 * 60000).toISOString().slice(0, 10)
    const end = new Date(`${endStr}T00:00:00.000Z`)

    const start = new Date(end)
    start.setUTCDate(start.getUTCDate() - 6)
    const startStr = start.toISOString().slice(0, 10)

    const map = {}
    const curr = new Date(start)
    while (curr <= end) {
      const iso = curr.toISOString().slice(0, 10)
      map[iso] = {
        has_weight: false,
        has_symptoms: false,
        has_bp: false,
        has_water_diet: false,
      }
      curr.setUTCDate(curr.getUTCDate() + 1)
    }

    if (supabaseMock) {
      return res.json(map)
    }

    const sampleStart = new Date(`${startStr}T00:00:00+08:00`)
    const sampleEnd = new Date(`${endStr}T00:00:00+08:00`)
    sampleEnd.setUTCDate(sampleEnd.getUTCDate() + 1)

    const [w, weightSamples, bp, symptoms, waterDiet] = await Promise.all([
      supabase.from('weight_day').select('date').eq('patient_id', patientId).gte('date', startStr).lte('date', endStr),
      supabase.from('weight_sample').select('time_ts').eq('patient_id', patientId).gte('time_ts', sampleStart.toISOString()).lt('time_ts', sampleEnd.toISOString()),
      supabase.from('bp_readings').select('reading_date').eq('patient_id', patientId).gte('reading_date', startStr).lte('reading_date', endStr),
      supabase.from('symptom_log').select('date').eq('patient_id', patientId).gte('date', startStr).lte('date', endStr),
      supabase.from('water_salt_logs').select('entry_date').eq('patient_id', patientId).gte('entry_date', startStr).lte('entry_date', endStr),
    ])

    ;(w.data || []).forEach((x) => {
      if (map[x.date]) map[x.date].has_weight = true
    })

    ;(weightSamples.data || []).forEach((x) => {
      const key = toDateWithOffset(x.time_ts, 480)
      if (map[key]) map[key].has_weight = true
    })

    ;(bp.data || []).forEach((x) => {
      if (map[x.reading_date]) map[x.reading_date].has_bp = true
    })

    ;(symptoms.data || []).forEach((x) => {
      if (map[x.date]) map[x.date].has_symptoms = true
    })

    ;(waterDiet.data || []).forEach((x) => {
      const key = x.entry_date
      if (map[key]) map[key].has_water_diet = true
    })

    return res.json(map)
  } catch (e) {
    return res.status(500).json({ error: e.message })
  }
})

// Patient endpoints for dashboard
app.get('/patient/summary', async (req, res) => {
  const pid = (req.query && req.query.patientId)
  if (!pid) return res.status(400).json({ error: 'missing patientId' })
  if (supabaseMock) {
    const summary = {
    heartRate: null,
    bpSystolic: null,
    bpDiastolic: null,
    bpPulse: null,
    weightKg: null,
    nextAppointmentDate: null,
    stepsToday: null,
    distanceToday: null,
    targetSteps: 3000,
    target_steps: 3000,
    lastSyncTs: null,
  }
    return res.status(200).json({ summary })
  }
  const [hr, st, dist, bp, wt, profileResult, sync] = await Promise.all([
    supabase.from('hr_day').select('date,hr_avg').eq('patient_id', pid).order('date', { ascending: false }).limit(1),
    supabase.from('steps_day').select('date,steps_total').eq('patient_id', pid).order('date', { ascending: false }).limit(1),
    supabase.from('distance_day').select('date,meters_total').eq('patient_id', pid).order('date', { ascending: false }).limit(1),
    supabase.from('bp_readings').select('systolic,diastolic,pulse').eq('patient_id', pid).order('reading_date', { ascending: false }).order('reading_time', { ascending: false }).limit(1),
    supabase.from('weight_day').select('date,kg_avg').eq('patient_id', pid).order('date', { ascending: false }).limit(1),
    supabase.from('profiles').select('target_steps').eq('user_id', pid).maybeSingle(),
    supabase.from('device_sync_status').select('last_sync_ts,updated_at').eq('patient_id', pid).order('last_sync_ts', { ascending: false }).limit(1),
  ])
  if (hr.error) return res.status(400).json({ error: hr.error.message })
  if (st.error) return res.status(400).json({ error: st.error.message })
  if (profileResult.error) {
    console.error('[patient/summary] Failed to load target steps:', profileResult.error.message)
  }
  const row = (hr.data && hr.data[0]) || null
  const srow = (st.data && st.data[0]) || null
  const drow = (dist.data && dist.data[0]) || null
  const bpRow = (bp.data && bp.data[0]) || null
  const wRow = (wt.data && wt.data[0]) || null
  const targetSteps = Number(profileResult.data?.target_steps ?? 3000)

  const syncRow = (sync.data && sync.data[0]) || null
  let lastSyncTs = (syncRow && (syncRow.last_sync_ts || syncRow.updated_at)) || null
  if (!lastSyncTs) {
    try {
      const [hrLast, stepsLast, distLast] = await Promise.all([
        supabase.from('hr_sample').select('time_ts').eq('patient_id', pid).order('time_ts', { ascending: false }).limit(1),
        supabase.from('steps_event').select('end_ts').eq('patient_id', pid).order('end_ts', { ascending: false }).limit(1),
        supabase.from('distance_event').select('end_ts').eq('patient_id', pid).order('end_ts', { ascending: false }).limit(1),
      ])
      const candidates = []
      const hrTs = hrLast && hrLast.data && hrLast.data[0] && hrLast.data[0].time_ts
      const stTs = stepsLast && stepsLast.data && stepsLast.data[0] && stepsLast.data[0].end_ts
      const diTs = distLast && distLast.data && distLast.data[0] && distLast.data[0].end_ts
      if (hrTs) candidates.push(hrTs)
      if (stTs) candidates.push(stTs)
      if (diTs) candidates.push(diTs)
      if (candidates.length) {
        const maxTs = Math.max(...candidates.map((d) => new Date(d).getTime()))
        if (Number.isFinite(maxTs)) lastSyncTs = new Date(maxTs).toISOString()
      }
    } catch (_) { }
  }
  const summary = {
    heartRate: row ? Math.round(row.hr_avg || 0) : null,
    bpSystolic: bpRow ? bpRow.systolic : null,
    bpDiastolic: bpRow ? bpRow.diastolic : null,
    bpPulse: bpRow ? bpRow.pulse : null,
    weightKg: wRow ? wRow.kg_avg : null,
    nextAppointmentDate: null,
    stepsToday: srow ? Math.round(srow.steps_total || 0) : null,
    distanceToday: drow ? Math.round(drow.meters_total || 0) : null,

    targetSteps,
    target_steps: targetSteps,

    lastSyncTs,
  }
  console.log('[patient/summary] summary computed')
  return res.status(200).json({ summary })
})

app.get('/patient/vitals', async (req, res) => {
  try {
    const pid = (req.query && req.query.patientId)
    const period = (req.query && req.query.period) || 'hourly'
    const dateStr = (req.query && req.query.date) || null
    // Use 480 offset for Malaysia Time (UTC+8) default, or from query
    const tzOffsetMin = (req.query && req.query.tzOffsetMin) ? Number(req.query.tzOffsetMin) : 480

    if (!pid) return res.status(400).json({ error: 'missing patientId' })

    let out = { hr: [], spo2: [], steps: [], bp: [], weight: [] }
    if (supabaseMock) {
      return res.status(200).json(out)
    }

    if (period === 'weekly') {
      // Always return a rolling 7-day window ending on the selected date.
      // This prevents the admin dashboard from showing only the current
      // Monday-Sunday calendar week or falling back to older monthly data.
      const endS = dateStr || new Date(Date.now() + tzOffsetMin * 60000).toISOString().slice(0, 10)
      const end = new Date(`${endS}T00:00:00.000Z`)
      const start = new Date(end)
      start.setUTCDate(start.getUTCDate() - 6)
      const startS = start.toISOString().slice(0, 10)

      const [hr, spo2, steps, bp, weightDay] = await Promise.all([
        supabase
          .from('hr_day')
          .select('date,hr_min,hr_max,hr_avg')
          .eq('patient_id', pid)
          .gte('date', startS)
          .lte('date', endS)
          .order('date', { ascending: true }),
        supabase
          .from('spo2_day')
          .select('date,spo2_min,spo2_max,spo2_avg')
          .eq('patient_id', pid)
          .gte('date', startS)
          .lte('date', endS)
          .order('date', { ascending: true }),
        supabase
          .from('steps_day')
          .select('date,steps_total')
          .eq('patient_id', pid)
          .gte('date', startS)
          .lte('date', endS)
          .order('date', { ascending: true }),
        supabase
          .from('bp_readings')
          .select('reading_date,reading_time,systolic,diastolic,pulse')
          .eq('patient_id', pid)
          .gte('reading_date', startS)
          .lte('reading_date', endS)
          .order('reading_date', { ascending: true })
          .order('reading_time', { ascending: true }),
        supabase
          .from('weight_day')
          .select('date,kg_avg')
          .eq('patient_id', pid)
          .gte('date', startS)
          .lte('date', endS)
          .order('date', { ascending: true }),
      ])
      if (hr.error) return res.status(400).json({ error: hr.error.message })

      if (spo2.error) return res.status(400).json({ error: spo2.error.message })

      if (steps.error) return res.status(400).json({ error: steps.error.message })

      if (bp.error) return res.status(400).json({ error: bp.error.message })

      // Fetch weight from weight_day first, then fallback to weight_sample

      let weightData = []
      let weightError = weightDay.error || null

      if (!weightDay.error && (weightDay.data || []).length > 0) {
        weightData = (weightDay.data || [])
          .map((r) => ({
            date: r.date,
            kg_avg: Number(r.kg_avg),
          }))
          .filter((r) => !Number.isNaN(r.kg_avg) && r.kg_avg > 0)
      } else {
        const startBuf = new Date(startS)
        startBuf.setDate(startBuf.getDate() - 1)

        const endBuf = new Date(endS)
        endBuf.setDate(endBuf.getDate() + 1)

        const weightRaw = await supabase
          .from('weight_sample')
          .select('time_ts,kg')
          .eq('patient_id', pid)
          .gte('time_ts', startBuf.toISOString())
          .lte('time_ts', endBuf.toISOString())
          .order('time_ts', { ascending: true })

        weightError = weightRaw.error || null

        if (!weightRaw.error) {
          const wMap = new Map()

          for (const row of weightRaw.data || []) {
            const d = new Date(Date.parse(row.time_ts) + tzOffsetMin * 60000)
            const y = d.getUTCFullYear()
            const m = String(d.getUTCMonth() + 1).padStart(2, '0')
            const day = String(d.getUTCDate()).padStart(2, '0')
            const k = `${y}-${m}-${day}`

            if (k >= startS && k <= endS) {
              if (!wMap.has(k)) {
                wMap.set(k, { sum: 0, count: 0 })
              }

              const e = wMap.get(k)
              e.sum += Number(row.kg)
              e.count++
            }
          }

          for (const [k, v] of wMap) {
            weightData.push({
              date: k,
              kg_avg: Number((v.sum / v.count).toFixed(1)),
            })
          }

          weightData.sort((a, b) => a.date.localeCompare(b.date))
        }
      }

      const weight = { data: weightData, error: weightError }

      const hrDays = (hr.data || [])
      // Calculate resting HR from hourly data for the week range
      let restingMap = new Map()
      if (startS && endS) {
        // We need strict UTC timestamps for the hourly query
        // Assuming 'date' in hr_day aligns with local days, we approximate range or use date boundaries
        // Better to use the start/end dates at 00:00/23:59 UTC if possible, or just cover the range
        const startTs = `${startS}T00:00:00.000Z`
        const endTs = `${endS}T23:59:59.999Z`
        const hrs = await supabase
          .from('hr_hour')
          .select('hour_ts,hr_avg,hr_count')
          .eq('patient_id', pid)
          .gte('hour_ts', startTs)
          .lte('hour_ts', endTs)
          .order('hour_ts', { ascending: true })

        if (!hrs.error) {
          const byDay = new Map()
          for (const row of (hrs.data || [])) {
            // Group by local day key based on the row timestamp
            // Since we don't know the exact user timezone offset here (unless we use tzOffsetMin),
            // we'll rely on the date string logic.
            // Ideally we should use tzOffsetMin to group correctly.
            const d = new Date(Date.parse(row.hour_ts) + (tzOffsetMin * 60000)) // shift to local
            const y = d.getUTCFullYear()
            const m = String(d.getUTCMonth() + 1).padStart(2, '0')
            const day = String(d.getUTCDate()).padStart(2, '0')
            const key = `${y}-${m}-${day}`
            const h = d.getUTCHours()
            const arr = byDay.get(key) || []
            arr.push({ h, avg: row.hr_avg, count: row.hr_count })
            byDay.set(key, arr)
          }
          for (const [dk, arr] of byDay) {
            const night = arr.filter(x => x.h >= 0 && x.h <= 6 && (x.count || 0) >= 10).sort((a, b) => a.h - b.h)
            let val
            if (night.length >= 1) {
              let best = { score: Infinity, vals: [] }
              for (let i = 0; i < night.length; i++) {
                const w = [night[i], night[i + 1], night[i + 2]].filter(Boolean)
                if (w.length) {
                  const score = w.reduce((s, x) => s + (x.avg || 0), 0) / w.length
                  const vals = w.map(x => x.avg || 0).sort((a, b) => a - b)
                  const mid = Math.floor(vals.length / 2)
                  const median = vals.length % 2 ? vals[mid] : (vals[mid - 1] + vals[mid]) / 2
                  if (score < best.score) best = { score, vals: [median] }
                }
              }
              val = best.vals[0]
            } else {
              const dayAgg = hrDays.find(r => r.date === dk)
              val = dayAgg ? dayAgg.hr_min || null : null
            }
            if (val != null) restingMap.set(dk, Math.round(val))
          }
        }
      }

      out = {
        hr: hrDays.map((r) => ({ time: r.date, min: Math.round(r.hr_min || 0), avg: Math.round(r.hr_avg || 0), max: Math.round(r.hr_max || 0), resting: restingMap.get(r.date) })),
        spo2: (spo2.data || []).map((r) => ({ time: r.date, min: Math.round(r.spo2_min || 0), avg: Math.round(r.spo2_avg || 0), max: Math.round(r.spo2_max || 0) })),
        steps: (steps.data || []).map((r) => ({ time: r.date, count: Math.round(r.steps_total || 0) })),
        bp: (bp.data || []).map((r) => ({
          time: `${r.reading_date}T${r.reading_time}`,
          systolic: r.systolic,
          diastolic: r.diastolic,
          pulse: r.pulse
        })),
        weight: (weight.data || []).map((r) => ({ time: r.date, value: r.kg_avg })),
      }
    } else if (period === 'monthly') {
      let start, end
      if (dateStr) {
        const ref = new Date(dateStr)
        start = new Date(ref.getFullYear(), ref.getMonth(), 1)
        end = new Date(ref.getFullYear(), ref.getMonth() + 1, 0)
      } else {
        const now = new Date()
        start = new Date(now.getFullYear(), now.getMonth(), 1)
        end = new Date(now.getFullYear(), now.getMonth() + 1, 0)
      }
      const startStr = start.toISOString().slice(0, 10)
      const endStr = end.toISOString().slice(0, 10)
      const hr = await supabase
        .from('hr_day')
        .select('date,hr_min,hr_max,hr_avg')
        .eq('patient_id', pid)
        .gte('date', startStr)
        .lte('date', endStr)
        .order('date', { ascending: true })
      if (hr.error) return res.status(400).json({ error: hr.error.message })
      const spo2 = await supabase
        .from('spo2_day')
        .select('date,spo2_min,spo2_max,spo2_avg')
        .eq('patient_id', pid)
        .gte('date', startStr)
        .lte('date', endStr)
        .order('date', { ascending: true })
      if (spo2.error) return res.status(400).json({ error: spo2.error.message })
      const steps = await supabase
        .from('steps_day')
        .select('date,steps_total')
        .eq('patient_id', pid)
        .gte('date', startStr)
        .lte('date', endStr)
        .order('date', { ascending: true })
      if (steps.error) return res.status(400).json({ error: steps.error.message })

      // Fetch BP readings for the month
      const bp = await supabase
        .from('bp_readings')
        .select('reading_date,reading_time,systolic,diastolic,pulse')
        .eq('patient_id', pid)
        .gte('reading_date', startStr)
        .lte('reading_date', endStr)
        .order('reading_date', { ascending: true })
        .order('reading_time', { ascending: true })
      if (bp.error) return res.status(400).json({ error: bp.error.message })

      // Fetch weight from weight_day first, then fallback to weight_sample
      const weightDay = await supabase
        .from('weight_day')
        .select('date,kg_avg')
        .eq('patient_id', pid)
        .gte('date', startStr)
        .lte('date', endStr)
        .order('date', { ascending: true })

      let weightData = []
      let weightError = weightDay.error || null

      if (!weightDay.error && (weightDay.data || []).length > 0) {
        weightData = (weightDay.data || [])
          .map((r) => ({
            date: r.date,
            kg_avg: Number(r.kg_avg),
          }))
          .filter((r) => !Number.isNaN(r.kg_avg) && r.kg_avg > 0)
      } else {
        const startBuf = new Date(startStr)
        startBuf.setDate(startBuf.getDate() - 1)

        const endBuf = new Date(endStr)
        endBuf.setDate(endBuf.getDate() + 1)

        const weightRaw = await supabase
          .from('weight_sample')
          .select('time_ts,kg')
          .eq('patient_id', pid)
          .gte('time_ts', startBuf.toISOString())
          .lte('time_ts', endBuf.toISOString())
          .order('time_ts', { ascending: true })

        weightError = weightRaw.error || null

        if (!weightRaw.error) {
          const wMap = new Map()

          for (const row of weightRaw.data || []) {
            const d = new Date(Date.parse(row.time_ts) + tzOffsetMin * 60000)
            const y = d.getUTCFullYear()
            const m = String(d.getUTCMonth() + 1).padStart(2, '0')
            const day = String(d.getUTCDate()).padStart(2, '0')
            const k = `${y}-${m}-${day}`

            if (k >= startStr && k <= endStr) {
              if (!wMap.has(k)) {
                wMap.set(k, { sum: 0, count: 0 })
              }

              const e = wMap.get(k)
              e.sum += Number(row.kg)
              e.count++
            }
          }

          for (const [k, v] of wMap) {
            weightData.push({
              date: k,
              kg_avg: Number((v.sum / v.count).toFixed(1)),
            })
          }

          weightData.sort((a, b) => a.date.localeCompare(b.date))
        }
      }

      const weight = { data: weightData, error: weightError }

      const hrDays = (hr.data || [])
      let restingMap = new Map()
      if (startStr && endStr) {
        const startTs = `${startStr}T00:00:00.000Z`
        const endTs = `${endStr}T23:59:59.999Z`
        const hrs = await supabase
          .from('hr_hour')
          .select('hour_ts,hr_avg,hr_count')
          .eq('patient_id', pid)
          .gte('hour_ts', startTs)
          .lte('hour_ts', endTs)
          .order('hour_ts', { ascending: true })
        if (!hrs.error) {
          const byDay = new Map()
          for (const row of (hrs.data || [])) {
            const d = new Date(Date.parse(row.hour_ts) + (tzOffsetMin * 60000))
            const y = d.getUTCFullYear()
            const m = String(d.getUTCMonth() + 1).padStart(2, '0')
            const day = String(d.getUTCDate()).padStart(2, '0')
            const key = `${y}-${m}-${day}`
            const h = d.getUTCHours()
            const arr = byDay.get(key) || []
            arr.push({ h, avg: row.hr_avg, count: row.hr_count })
            byDay.set(key, arr)
          }
          for (const [dk, arr] of byDay) {
            const night = arr.filter(x => x.h >= 0 && x.h <= 6 && (x.count || 0) >= 10).sort((a, b) => a.h - b.h)
            let val
            if (night.length >= 1) {
              let best = { score: Infinity, vals: [] }
              for (let i = 0; i < night.length; i++) {
                const w = [night[i], night[i + 1], night[i + 2]].filter(Boolean)
                if (w.length) {
                  const score = w.reduce((s, x) => s + (x.avg || 0), 0) / w.length
                  const vals = w.map(x => x.avg || 0).sort((a, b) => a - b)
                  const mid = Math.floor(vals.length / 2)
                  const median = vals.length % 2 ? vals[mid] : (vals[mid - 1] + vals[mid]) / 2
                  if (score < best.score) best = { score, vals: [median] }
                }
              }
              val = best.vals[0]
            } else {
              const dayAgg = hrDays.find(r => r.date === dk)
              val = dayAgg ? dayAgg.hr_min || null : null
            }
            if (val != null) restingMap.set(dk, Math.round(val))
          }
        }
      }
      out = {
        hr: hrDays.map((r) => ({ time: r.date, min: Math.round(r.hr_min || 0), avg: Math.round(r.hr_avg || 0), max: Math.round(r.hr_max || 0), resting: restingMap.get(r.date) })),
        spo2: (spo2.data || []).map((r) => ({ time: r.date, min: Math.round(r.spo2_min || 0), avg: Math.round(r.spo2_avg || 0), max: Math.round(r.spo2_max || 0) })),
        steps: (steps.data || []).map((r) => ({ time: r.date, count: Math.round(r.steps_total || 0) })),
        bp: (bp.data || []).map((r) => ({
          time: `${r.reading_date}T${r.reading_time}`,
          systolic: r.systolic,
          diastolic: r.diastolic,
          pulse: r.pulse
        })),
        weight: (weight.data || []).map((r) => ({ time: r.date, value: r.kg_avg })),
      }
    } else {
      const date = (req.query && req.query.date) || null
      // const tzOffRaw = (req.query && req.query.tzOffsetMin)
      // const tzOffsetMin = tzOffRaw != null ? Number(tzOffRaw) : 0

      // In supabase-js v2, filters like eq/gte/lte are available on the builder returned by select/update/delete
      let hrQ = supabase
        .from('hr_hour')
        .select('hour_ts,hr_min,hr_max,hr_avg,hr_count')
        .eq('patient_id', pid)
      let spo2Q = supabase
        .from('spo2_hour')
        .select('hour_ts,spo2_min,spo2_max,spo2_avg')
        .eq('patient_id', pid)
      let stepsQ = supabase
        .from('steps_hour')
        .select('hour_ts,steps_total')
        .eq('patient_id', pid)
      let bpQ = supabase
        .from('bp_readings')
        .select('reading_date,reading_time,systolic,diastolic,pulse')
        .eq('patient_id', pid)
      let weightQ = supabase
        .from('weight_day')
        .select('date,kg_avg')
        .eq('patient_id', pid)

      if (date) {
        // DB stores local time as UTC, so we query the date directly
        const start = new Date(`${date}T00:00:00.000Z`)
        const end = new Date(`${date}T23:59:59.999Z`)
        hrQ = hrQ.gte('hour_ts', start.toISOString()).lte('hour_ts', end.toISOString()).order('hour_ts', { ascending: true })
        spo2Q = spo2Q.gte('hour_ts', start.toISOString()).lte('hour_ts', end.toISOString()).order('hour_ts', { ascending: true })
        stepsQ = stepsQ.gte('hour_ts', start.toISOString()).lte('hour_ts', end.toISOString()).order('hour_ts', { ascending: true })
        const dateStr = date // YYYY-MM-DD
        bpQ = bpQ.eq('reading_date', dateStr).order('reading_time', { ascending: true })
        weightQ = weightQ.eq('date', dateStr)
      } else {
        hrQ = hrQ.order('hour_ts', { ascending: false }).limit(24)
        spo2Q = spo2Q.order('hour_ts', { ascending: false }).limit(24)
        stepsQ = stepsQ.order('hour_ts', { ascending: false }).limit(24)
        bpQ = bpQ.order('reading_date', { ascending: false }).order('reading_time', { ascending: false }).limit(24)
        weightQ = weightQ.order('date', { ascending: false }).limit(7)
      }

      const hr = await hrQ
      if (hr.error) return res.status(400).json({ error: hr.error.message })
      const spo2 = await spo2Q
      if (spo2.error) return res.status(400).json({ error: spo2.error.message })
      const steps = await stepsQ
      if (steps.error) return res.status(400).json({ error: steps.error.message })
      const bp = await bpQ
      if (bp.error) return res.status(400).json({ error: bp.error.message })
      const weight = await weightQ

      let hrArr = date ? (hr.data || []) : (hr.data || []).reverse()
      let spo2Arr = date ? (spo2.data || []) : (spo2.data || []).reverse()
      let stepsArr = date ? (steps.data || []) : (steps.data || []).reverse()

      if (date && hrArr.length === 0 && spo2Arr.length === 0 && stepsArr.length === 0) {
        const hr2 = await supabase
          .from('hr_hour')
          .select('hour_ts,hr_min,hr_max,hr_avg,hr_count')
          .eq('patient_id', pid)
          .order('hour_ts', { ascending: false })
          .limit(72)
        const spo22 = await supabase
          .from('spo2_hour')
          .select('hour_ts,spo2_min,spo2_max,spo2_avg')
          .eq('patient_id', pid)
          .order('hour_ts', { ascending: false })
          .limit(72)
        const steps2 = await supabase
          .from('steps_hour')
          .select('hour_ts,steps_total')
          .eq('patient_id', pid)
          .order('hour_ts', { ascending: false })
          .limit(72)
        const toLocalDay = (ts) => {
          const d = new Date(ts)
          const y = d.getUTCFullYear()
          const m = String(d.getUTCMonth() + 1).padStart(2, '0')
          const day = String(d.getUTCDate()).padStart(2, '0')
          return `${y}-${m}-${day}`
        }
        hrArr = (hr2.data || []).filter((r) => toLocalDay(r.hour_ts) === date).reverse()
        spo2Arr = (spo22.data || []).filter((r) => toLocalDay(r.hour_ts) === date).reverse()
        stepsArr = (steps2.data || []).filter((r) => toLocalDay(r.hour_ts) === date).reverse()
      }
      const toMalaysiaTime = (ts) => {
        return ts ? ts.replace('Z', '') : ts
      }

      out = {
        hr: hrArr.map((r) => ({ time: toMalaysiaTime(r.hour_ts), min: Math.round((r.hr_min ?? r.hr_avg) || 0), avg: Math.round(r.hr_avg || 0), max: Math.round((r.hr_max ?? r.hr_avg) || 0), count: r.hr_count })),
        spo2: spo2Arr.map((r) => ({ time: toMalaysiaTime(r.hour_ts), min: Math.round((r.spo2_min ?? r.spo2_avg) || 0), avg: Math.round(r.spo2_avg || 0), max: Math.round((r.spo2_max ?? r.spo2_avg) || 0) })),
        steps: stepsArr.map((r) => ({ time: toMalaysiaTime(r.hour_ts), count: Math.round(r.steps_total || 0) })),
        bp: (bp.data || [])
          .map((r) => ({
            time: `${r.reading_date}T${r.reading_time}`,
            systolic: r.systolic,
            diastolic: r.diastolic,
            pulse: r.pulse
          }))
          .sort((a, b) => new Date(a.time).getTime() - new Date(b.time).getTime()),
        weight: (weight.data || []).map((r) => ({ time: r.date, value: r.kg_avg })),
      }
    }
    console.log('[patient/vitals] response size', {
      hr: out.hr.length, spo2: out.spo2.length, steps: out.steps.length, bp: out.bp.length, weight: out.weight.length
    })
    return res.status(200).json({ vitals: out })
  } catch (err) {
    console.error('[patient/vitals] CRITICAL ERROR:', err)
    return res.status(500).json({ error: 'Internal Server Error', details: err.message })
  }
})

// Patient Reminders
app.get('/patient/reminders', async (req, res) => {
  const pid = req.query && req.query.patientId
  if (!pid) return res.status(400).json({ error: 'missing patientId' })
  const r = await supabase.from('reminders').select('*').eq('patient_id', pid).order('due_ts', { ascending: true })
  if (r.error) return res.status(400).json({ error: r.error.message })
  const reminders = (r.data || []).map((x) => ({
    id: x.id,
    date: x.due_ts,
    title: x.title,
    notes: x.notes
  }))
  return res.status(200).json({ reminders })
})

// Appointments endpoint (aliases reminders for now)
app.get('/appointments', async (req, res) => {
  const pid = req.query && req.query.patientId
  if (!pid) return res.status(400).json({ error: 'missing patientId' })
  const r = await supabase.from('reminders').select('*').eq('patient_id', pid).order('due_ts', { ascending: true })
  if (r.error) return res.status(400).json({ error: r.error.message })
  const appointments = (r.data || []).map((x) => ({
    id: x.id,
    title: x.title,
    date: x.due_ts,
    location: x.notes || 'Online'
  }))
  return res.status(200).json(appointments)
})

app.delete('/appointments/:id', async (req, res) => {
  const id = req.params.id
  const r = await supabase.from('reminders').delete().eq('id', id)
  if (r.error) return res.status(400).json({ error: r.error.message })
  return res.status(200).json({ ok: true })
})

// Medication preferences endpoint
app.get('/patient/medications', async (req, res) => {
  const pid = req.query && req.query.patientId
  if (!pid) return res.status(400).json({ error: 'missing patientId' })

  const r = await supabase.from('medication')
    .select('class')
    .eq('patient_id', pid)
    .eq('active', true)

  if (r.error) return res.status(400).json({ error: r.error.message })

  const classes = new Set((r.data || []).map(m => m.class ? m.class.toLowerCase() : ''))

  const preferences = {
    notify_hour: 9,
    beta_blockers: classes.has('beta blocker') || classes.has('beta-blocker'),
    raas_inhibitors: classes.has('raas inhibitor') || classes.has('ace inhibitor') || classes.has('arb'),
    mras: classes.has('mra') || classes.has('mineralocorticoid receptor antagonist'),
    sglt2_inhibitors: classes.has('sglt2 inhibitor') || classes.has('sglt2'),
    statin: classes.has('statin')
  }

  return res.status(200).json({ preferences })
})

app.post('/patient/reminders', async (req, res) => {
  const { patientId, title, date, notes } = req.body
  if (!patientId || !title || !date) return res.status(400).json({ error: 'missing fields' })
  const raw = {
    patient_id: patientId,
    title,
    type: 'general',
    due_ts: date,
    notes,
    status: 'upcoming'
  }
  const r = await supabase.from('reminders').insert(raw).select()
  if (r.error) return res.status(400).json({ error: r.error.message })
  const row = r.data && r.data[0]
  return res.status(200).json({ reminder: { id: row.id, date: row.due_ts, title: row.title, notes: row.notes } })
})

app.delete('/patient/reminders/:id', async (req, res) => {
  const id = req.params.id
  const pid = req.query.patientId
  if (!id || !pid) return res.status(400).json({ error: 'missing id or patientId' })
  const r = await supabase.from('reminders').delete().eq('id', id).eq('patient_id', pid)
  if (r.error) return res.status(400).json({ error: r.error.message })
  return res.status(200).json({ ok: true, id })
})

app.post('/patient/reminders-edit', async (req, res) => {
  const { patientId, id, title, date, notes } = req.body
  if (!patientId || !id) return res.status(400).json({ error: 'missing id' })
  const updates = {}
  if (title) updates.title = title
  if (date) updates.due_ts = date
  if (notes !== undefined) updates.notes = notes
  updates.updated_at = new Date().toISOString()

  const r = await supabase.from('reminders').update(updates).eq('id', id).eq('patient_id', patientId).select()
  if (r.error) return res.status(400).json({ error: r.error.message })
  const row = r.data && r.data[0]
  return res.status(200).json({ reminder: { id: row.id, date: row.due_ts, title: row.title, notes: row.notes } })
})

app.get('/admin/auth-generate-link', async (req, res) => {
  const email = req.query && req.query.email
  if (!email) return res.status(400).json({ error: 'missing email' })
  const type = (req.query && req.query.type) || 'magiclink'
  const redirect = (req.query && req.query.redirect) || undefined
  const r = await supabase.auth.admin.generateLink({ type, email, redirectTo: redirect })
  if (r.error) return res.status(400).json({ error: r.error.message })
  const data = r.data || {}
  if (!data.action_link && type === 'magiclink') {
    const r2 = await supabase.auth.admin.generateLink({ type: 'recovery', email, redirectTo: redirect })
    const d2 = r2.data || {}
    const frag2 = (d2.action_link || '').split('#')[1]
    const base2 = redirect || 'http://localhost:5173/auth/callback'
    const callback_link2 = frag2 ? `${base2}#${frag2}` : null
    return res.status(200).json({ data: d2, callback_link: callback_link2 })
  }
  const actionLink = (data.action_link || (data.properties && data.properties.action_link) || '')
  const fragment = actionLink.split('#')[1]
  const base = redirect || 'http://localhost:5173/auth/callback'
  const callback_link = fragment ? `${base}#${fragment}` : null
  let verify_link = null
  if (!callback_link && actionLink.includes('redirect_to=')) {
    const u = new URL(actionLink)
    u.searchParams.set('redirect_to', base)
    verify_link = u.toString()
  }
  return res.status(200).json({ data, callback_link, verify_link })
})
app.post('/admin/create-user', requireAdmin, async (req, res) => {
  const email = req.body && req.body.email
  const password = req.body && req.body.password
  const role = (req.body && req.body.role) || 'patient'
  if (!email || !password) return res.status(400).json({ error: 'missing email or password' })
  const r = await supabase.auth.admin.createUser({ email, password, email_confirm: true, app_metadata: { role } })
  if (r.error) return res.status(400).json({ error: r.error.message })
  const user = r.data && r.data.user
  if (role === 'patient' && user && user.id) {
    await ensurePatient(user.id)
  }
  return res.status(200).json({ user: { id: user.id, email: user.email }, role })
})
app.post('/admin/promote', async (req, res) => {
  const email = req.body && req.body.email
  const role = (req.body && req.body.role) || 'admin'
  if (!email) return res.status(400).json({ error: 'missing email' })
  const list = await supabase.auth.admin.listUsers({ page: 1, perPage: 200 })
  if (list.error) return res.status(400).json({ error: list.error.message })
  const users = (list.data && list.data.users) || []
  const u = users.find((x) => x.email === email)
  if (!u) return res.status(404).json({ error: 'user not found' })
  const upd = await supabase.auth.admin.updateUserById(u.id, { app_metadata: { role } })
  if (upd.error) return res.status(400).json({ error: upd.error.message })
  return res.status(200).json({ ok: true, id: u.id, email: u.email, role })
})

async function deletePatientCascade(pid) {
  const out = {}
  const tables = [
    'patient_notifications', 'exercise_goals', 'reminders', 'medication',
    'water_salt_logs', 'symptom_log', 'bp_readings', 'weight_sample', 'weight_day',
    'distance_event', 'distance_hour', 'distance_day', 'device_sync_status',
    'steps_event', 'steps_hour', 'steps_day',
    'hr_sample', 'hr_hour', 'hr_day',
    'spo2_sample', 'spo2_hour', 'spo2_day',
    'devices'
  ]
  for (const t of tables) {
    const del = await supabase.from(t).delete().eq('patient_id', pid)
    out[t] = { count: (del.data || []).length, error: del.error ? del.error.message : null }
  }
  const profileDelete = await supabase.from('profiles').delete().eq('user_id', pid)
  out.profiles = { count: (profileDelete.data || []).length, error: profileDelete.error ? profileDelete.error.message : null }
  const delp = await supabase.from('patients').delete().eq('patient_id', pid)
  out.patients_delete = { count: (delp.data || []).length, error: delp.error ? delp.error.message : null }
  return out
}

app.post('/admin/delete-user', async (req, res) => {
  const id = req.body && req.body.id
  const email = req.body && req.body.email
  const cascade = !!(req.body && req.body.cascade)
  if (!id && !email) return res.status(400).json({ error: 'missing id or email' })
  let uid = id
  if (!uid && email) {
    const list = await supabase.auth.admin.listUsers({ page: 1, perPage: 200 })
    if (list.error) return res.status(400).json({ error: list.error.message })
    const users = (list.data && list.data.users) || []
    const u = users.find((x) => x.email === email)
    if (!u) return res.status(404).json({ error: 'user not found' })
    uid = u.id
  }
  const del = await supabase.auth.admin.deleteUser(uid)
  if (del.error) return res.status(400).json({ error: del.error.message })
  let cascade_result = null
  if (cascade) {
    cascade_result = await deletePatientCascade(uid)
  }
  return res.status(200).json({ ok: true, id: uid, cascade: cascade_result })
})

app.post('/admin/ban-user', async (req, res) => {
  const id = req.body && req.body.id
  const email = req.body && req.body.email
  const duration = (req.body && req.body.duration) || 'forever'
  if (!id && !email) return res.status(400).json({ error: 'missing id or email' })
  let uid = id
  if (!uid && email) {
    const list = await supabase.auth.admin.listUsers({ page: 1, perPage: 200 })
    if (list.error) return res.status(400).json({ error: list.error.message })
    const users = (list.data && list.data.users) || []
    const u = users.find((x) => x.email === email)
    if (!u) return res.status(404).json({ error: 'user not found' })
    uid = u.id
  }
  const upd = await supabase.auth.admin.updateUserById(uid, { ban_duration: duration, app_metadata: { deleted: true } })
  if (upd.error) return res.status(400).json({ error: upd.error.message })
  return res.status(200).json({ ok: true, id: uid, ban_duration: duration })
})

app.post('/admin/anonymize-user', async (req, res) => {
  const id = req.body && req.body.id
  const email = req.body && req.body.email
  if (!id && !email) return res.status(400).json({ error: 'missing id or email' })
  let uid = id
  let currentEmail = email
  if (!uid || !currentEmail) {
    const list = await supabase.auth.admin.listUsers({ page: 1, perPage: 200 })
    if (list.error) return res.status(400).json({ error: list.error.message })
    const users = (list.data && list.data.users) || []
    const u = uid ? users.find((x) => x.id === uid) : users.find((x) => x.email === email)
    if (!u) return res.status(404).json({ error: 'user not found' })
    uid = u.id
    currentEmail = u.email
  }
  const ts = Date.now()
  const anonym = `deleted+${uid}+${ts}@example.invalid`
  const upd = await supabase.auth.admin.updateUserById(uid, { email: anonym, app_metadata: { deleted: true, role: null } })
  if (upd.error) return res.status(400).json({ error: upd.error.message })
  return res.status(200).json({ ok: true, id: uid, old_email: currentEmail, new_email: anonym })
})

app.post('/admin/delete-patient', async (req, res) => {
  const pid = req.body && req.body.patientId
  if (!pid) return res.status(400).json({ error: 'missing patientId' })
  const result = await deletePatientCascade(pid)
  return res.status(200).json({ ok: true, patientId: pid, result })
})

app.delete('/api/admin/patients/:patientId', requireAdmin, async (req, res) => {
  const patientId = req.params.patientId
  if (req.body?.confirmation !== 'DELETE') return res.status(400).json({ error: 'Type DELETE to confirm permanent deletion.' })
  const result = await deletePatientCascade(patientId)
  const failed = Object.entries(result).find(([, value]) => value && value.error)
  if (failed) return res.status(400).json({ error: `Could not delete ${failed[0]}: ${failed[1].error}` })
  const authResult = await supabase.auth.admin.deleteUser(patientId)
  if (authResult.error && !/not found/i.test(authResult.error.message || '')) return res.status(400).json({ error: authResult.error.message })
  return res.json({ ok: true, patientId })
})

app.post('/admin/update-email', async (req, res) => {
  const id = req.body && req.body.id
  const email = req.body && req.body.email
  if (!id || !email) return res.status(400).json({ error: 'missing id or email' })
  const upd = await supabase.auth.admin.updateUserById(id, { email, email_confirm: true })
  if (upd.error) return res.status(400).json({ error: upd.error.message })
  return res.status(200).json({ ok: true, id, email })
})
app.post('/ingest/steps-events', async (req, res) => {
  const items = Array.isArray(req.body) ? req.body : [req.body]
  // console.log('POST /ingest/steps-events', { count: items.length })
  if (!items.length) return res.status(200).json({ inserted: 0, upserted_hour: 0, upserted_day: 0 })
  const patientId = items[0].patientId
  const vp = await validatePatientId(patientId)
  if (!vp.ok) return res.status(400).json({ error: `invalid patient: ${vp.error}` })
  const origins = [...new Set(items.map((i) => i.originId).filter(Boolean))]
  const devices = [...new Set(items.map((i) => i.deviceId).filter(Boolean))]
  const info = { firstName: items[0] && items[0].firstName, lastName: items[0] && items[0].lastName, dateOfBirth: items[0] && items[0].dateOfBirth }
  const ep = await ensurePatient(patientId, info)
  if (!ep.ok) return res.status(400).json({ error: `patient upsert failed: ${ep.error}` })
  const eo = await ensureOrigins(origins)
  if (!eo.ok) return res.status(400).json({ error: `origin upsert failed: ${eo.error}` })
  const ed = await ensureDevices(devices, patientId)
  if (!ed.ok) return res.status(400).json({ error: `device upsert failed: ${ed.error}` })
  const raw = items.map((i) => ({
    patient_id: i.patientId,
    origin_id: i.originId,
    device_id: i.deviceId,
    start_ts: i.startTs,
    end_ts: i.endTs,
    count: i.count,
    record_uid: i.recordUid,
  }))
  const ins = await supabase.from('steps_event').upsert(raw, { onConflict: 'record_uid', ignoreDuplicates: true })
  if (ins.error) {
    console.error('steps_event upsert error', ins.error)
    return res.status(400).json({ error: ins.error.message })
  }
  const byHour = new Map()
  const byDay = new Map()
  for (const i of items) {
    const offset = i.tzOffsetMin || 480
    const h = toHourWithOffset(i.endTs, offset)
    const d = toDateWithOffset(i.endTs, offset)
    const hk = `${i.patientId}|${h}`
    const dk = `${i.patientId}|${d}`
    byHour.set(hk, (byHour.get(hk) || 0) + (i.count || 0))
    byDay.set(dk, (byDay.get(dk) || 0) + (i.count || 0))
  }
  const hourRows = []
  for (const [k, v] of byHour) {
    const [pid, h] = k.split('|')
    hourRows.push({ patient_id: pid, hour_ts: h, steps_total: v })
  }
  const dayRows = []
  for (const [k, v] of byDay) {
    const [pid, d] = k.split('|')
    dayRows.push({ patient_id: pid, date: d, steps_total: v })
  }
  const uph = await supabase.from('steps_hour').upsert(hourRows, { onConflict: 'patient_id,hour_ts' })
  if (uph.error) {
    console.error('steps_hour upsert error', uph.error)
    return res.status(400).json({ error: uph.error.message })
  }
  const upd = await supabase.from('steps_day').upsert(dayRows, { onConflict: 'patient_id,date' })
  if (upd.error) {
    console.error('steps_day upsert error', upd.error)
    return res.status(400).json({ error: upd.error.message })
  }
  try {
    const maxEnd = items.reduce((m, i) => (!m || (new Date(i.endTs).getTime() > new Date(m).getTime())) ? i.endTs : m, null)
    const dev = devices && devices.length ? devices[0] : 'unknown'
    if (maxEnd) {
      await supabase.from('device_sync_status').upsert({ patient_id: patientId, device_id: dev, last_sync_ts: maxEnd }, { onConflict: 'patient_id,device_id' })
    }
  } catch (_) { }
  return res.status(200).json({ inserted: (ins.data || []).length, upserted_hour: hourRows.length, upserted_day: dayRows.length })
})
app.post('/ingest/distance-events', async (req, res) => {
  const items = Array.isArray(req.body) ? req.body : [req.body]
  if (!items.length) return res.status(200).json({ inserted: 0, upserted_hour: 0, upserted_day: 0 })
  const patientId = items[0].patientId
  const vp = await validatePatientId(patientId)
  if (!vp.ok) return res.status(400).json({ error: `invalid patient: ${vp.error}` })
  const origins = [...new Set(items.map((i) => i.originId).filter(Boolean))]
  const devices = [...new Set(items.map((i) => i.deviceId).filter(Boolean))]
  const info = { firstName: items[0] && items[0].firstName, lastName: items[0] && items[0].lastName, dateOfBirth: items[0] && items[0].dateOfBirth }
  const ep = await ensurePatient(patientId, info)
  if (!ep.ok) return res.status(400).json({ error: `patient upsert failed: ${ep.error}` })
  const eo = await ensureOrigins(origins)
  if (!eo.ok) return res.status(400).json({ error: `origin upsert failed: ${eo.error}` })
  const ed = await ensureDevices(devices, patientId)
  if (!ed.ok) return res.status(400).json({ error: `device upsert failed: ${ed.error}` })
  const raw = items.map((i) => ({
    patient_id: i.patientId,
    origin_id: i.originId,
    device_id: i.deviceId,
    start_ts: i.startTs,
    end_ts: i.endTs,
    meters: i.meters,
    record_uid: i.recordUid,
  }))
  const ins = await supabase.from('distance_event').upsert(raw, { onConflict: 'record_uid', ignoreDuplicates: true })
  if (ins.error) return res.status(400).json({ error: ins.error.message })
  const byHour = new Map()
  const byDay = new Map()
  for (const i of items) {
    const offset = i.tzOffsetMin || 480
    const h = toHourWithOffset(i.endTs, offset)
    const d = toDateWithOffset(i.endTs, offset)
    const hk = `${i.patientId}|${h}`
    const dk = `${i.patientId}|${d}`
    byHour.set(hk, (byHour.get(hk) || 0) + (i.meters || 0))
    byDay.set(dk, (byDay.get(dk) || 0) + (i.meters || 0))
  }
  const hourRows = []
  for (const [k, v] of byHour) {
    const [pid, h] = k.split('|')
    hourRows.push({ patient_id: pid, hour_ts: h, meters_total: v })
  }
  const dayRows = []
  for (const [k, v] of byDay) {
    const [pid, d] = k.split('|')
    dayRows.push({ patient_id: pid, date: d, meters_total: v })
  }
  const uph = await supabase.from('distance_hour').upsert(hourRows, { onConflict: 'patient_id,hour_ts' })
  if (uph.error) return res.status(400).json({ error: uph.error.message })
  const upd = await supabase.from('distance_day').upsert(dayRows, { onConflict: 'patient_id,date' })
  if (upd.error) return res.status(400).json({ error: upd.error.message })
  try {
    const maxEnd = items.reduce((m, i) => (!m || (new Date(i.endTs).getTime() > new Date(m).getTime())) ? i.endTs : m, null)
    const dev = devices && devices.length ? devices[0] : 'unknown'
    if (maxEnd) {
      await supabase.from('device_sync_status').upsert({ patient_id: patientId, device_id: dev, last_sync_ts: maxEnd }, { onConflict: 'patient_id,device_id' })
    }
  } catch (_) { }
  return res.status(200).json({ inserted: (ins.data || []).length, upserted_hour: hourRows.length, upserted_day: dayRows.length })
})
app.post('/ingest/hr-samples', async (req, res) => {
  const items = Array.isArray(req.body) ? req.body : [req.body]
  // console.log('POST /ingest/hr-samples', { count: items.length })
  if (!items.length) return res.status(200).json({ inserted: 0, upserted_hour: 0, upserted_day: 0 })
  const patientId = items[0].patientId
  const vp = await validatePatientId(patientId)
  if (!vp.ok) return res.status(400).json({ error: `invalid patient: ${vp.error}` })
  const origins = [...new Set(items.map((i) => i.originId).filter(Boolean))]
  const devices = [...new Set(items.map((i) => i.deviceId).filter(Boolean))]
  const info = { firstName: items[0] && items[0].firstName, lastName: items[0] && items[0].lastName, dateOfBirth: items[0] && items[0].dateOfBirth }
  const ep = await ensurePatient(patientId, info)
  if (!ep.ok) return res.status(400).json({ error: `patient upsert failed: ${ep.error}` })
  const eo = await ensureOrigins(origins)
  if (!eo.ok) return res.status(400).json({ error: `origin upsert failed: ${eo.error}` })
  const ed = await ensureDevices(devices, patientId)
  if (!ed.ok) return res.status(400).json({ error: `device upsert failed: ${ed.error}` })
  const raw = items.map((i) => ({
    patient_id: i.patientId,
    origin_id: i.originId,
    device_id: i.deviceId,
    time_ts: i.timeTs,
    bpm: i.bpm,
    record_uid: i.recordUid,
  }))
  const ins = await supabase.from('hr_sample').upsert(raw, { onConflict: 'record_uid', ignoreDuplicates: true })
  if (ins.error) {
    console.error('hr_sample upsert error', ins.error)
    return res.status(400).json({ error: ins.error.message })
  }
  const hourAgg = new Map()
  const dayAgg = new Map()
  for (const i of items) {
    const offset = i.tzOffsetMin || 480
    const h = toHourWithOffset(i.timeTs, offset)
    const d = toDateWithOffset(i.timeTs, offset)
    const hk = `${i.patientId}|${h}`
    const dk = `${i.patientId}|${d}`
    const ha = hourAgg.get(hk) || { min: Number.POSITIVE_INFINITY, max: Number.NEGATIVE_INFINITY, sum: 0, count: 0 }
    ha.min = Math.min(ha.min, i.bpm)
    ha.max = Math.max(ha.max, i.bpm)
    ha.sum += i.bpm
    ha.count += 1
    hourAgg.set(hk, ha)
    const da = dayAgg.get(dk) || { min: Number.POSITIVE_INFINITY, max: Number.NEGATIVE_INFINITY, sum: 0, count: 0 }
    da.min = Math.min(da.min, i.bpm)
    da.max = Math.max(da.max, i.bpm)
    da.sum += i.bpm
    da.count += 1
    dayAgg.set(dk, da)
  }
  const hourRows = []
  for (const [k, a] of hourAgg) {
    const [pid, h] = k.split('|')
    const avg = a.count ? a.sum / a.count : 0
    hourRows.push({ patient_id: pid, hour_ts: h, hr_min: Math.round(a.min), hr_max: Math.round(a.max), hr_avg: avg, hr_count: a.count })
  }
  const dayRows = []
  for (const [k, a] of dayAgg) {
    const [pid, d] = k.split('|')
    const avg = a.count ? a.sum / a.count : 0
    dayRows.push({ patient_id: pid, date: d, hr_min: Math.round(a.min), hr_max: Math.round(a.max), hr_avg: avg, hr_count: a.count })
  }
  const uph = await supabase.from('hr_hour').upsert(hourRows, { onConflict: 'patient_id,hour_ts' })
  if (uph.error) {
    console.error('hr_hour upsert error', uph.error)
    return res.status(400).json({ error: uph.error.message })
  }
  const upd = await supabase.from('hr_day').upsert(dayRows, { onConflict: 'patient_id,date' })
  if (upd.error) {
    console.error('hr_day upsert error', upd.error)
    return res.status(400).json({ error: upd.error.message })
  }
  return res.status(200).json({ inserted: (ins.data || []).length, upserted_hour: hourRows.length, upserted_day: dayRows.length })
})
app.post('/ingest/spo2-samples', async (req, res) => {
  const items = Array.isArray(req.body) ? req.body : [req.body]
  // console.log('POST /ingest/spo2-samples', { count: items.length })
  if (!items.length) return res.status(200).json({ inserted: 0, upserted_hour: 0, upserted_day: 0 })
  const patientId = items[0].patientId
  const vp = await validatePatientId(patientId)
  if (!vp.ok) return res.status(400).json({ error: `invalid patient: ${vp.error}` })
  const origins = [...new Set(items.map((i) => i.originId).filter(Boolean))]
  const devices = [...new Set(items.map((i) => i.deviceId).filter(Boolean))]
  const info = { firstName: items[0] && items[0].firstName, lastName: items[0] && items[0].lastName, dateOfBirth: items[0] && items[0].dateOfBirth }
  const ep = await ensurePatient(patientId, info)
  if (!ep.ok) return res.status(400).json({ error: `patient upsert failed: ${ep.error}` })
  const eo = await ensureOrigins(origins)
  if (!eo.ok) return res.status(400).json({ error: `origin upsert failed: ${eo.error}` })
  const ed = await ensureDevices(devices, patientId)
  if (!ed.ok) return res.status(400).json({ error: `device upsert failed: ${ed.error}` })
  const raw = items.map((i) => ({
    patient_id: i.patientId,
    origin_id: i.originId,
    device_id: i.deviceId,
    time_ts: i.timeTs,
    spo2_pct: i.spo2Pct,
    record_uid: i.recordUid,
  }))
  const ins = await supabase.from('spo2_sample').upsert(raw, { onConflict: 'record_uid', ignoreDuplicates: true })
  if (ins.error) {
    console.error('spo2_sample upsert error', ins.error)
    return res.status(400).json({ error: ins.error.message })
  }
  const hourAgg = new Map()
  const dayAgg = new Map()
  for (const i of items) {
    const offset = i.tzOffsetMin || 480
    const h = toHourWithOffset(i.timeTs, offset)
    const d = toDateWithOffset(i.timeTs, offset)
    const hk = `${i.patientId}|${h}`
    const dk = `${i.patientId}|${d}`
    const ha = hourAgg.get(hk) || { min: Number.POSITIVE_INFINITY, max: Number.NEGATIVE_INFINITY, sum: 0, count: 0 }
    ha.min = Math.min(ha.min, i.spo2Pct)
    ha.max = Math.max(ha.max, i.spo2Pct)
    ha.sum += i.spo2Pct
    ha.count += 1
    hourAgg.set(hk, ha)
    const da = dayAgg.get(dk) || { min: Number.POSITIVE_INFINITY, max: Number.NEGATIVE_INFINITY, sum: 0, count: 0 }
    da.min = Math.min(da.min, i.spo2Pct)
    da.max = Math.max(da.max, i.spo2Pct)
    da.sum += i.spo2Pct
    da.count += 1
    dayAgg.set(dk, da)
  }
  const hourRows = []
  for (const [k, a] of hourAgg) {
    const [pid, h] = k.split('|')
    const avg = a.count ? a.sum / a.count : 0
    hourRows.push({ patient_id: pid, hour_ts: h, spo2_min: a.min, spo2_max: a.max, spo2_avg: avg, spo2_count: a.count })
  }
  const dayRows = []
  for (const [k, a] of dayAgg) {
    const [pid, d] = k.split('|')
    const avg = a.count ? a.sum / a.count : 0
    dayRows.push({ patient_id: pid, date: d, spo2_min: a.min, spo2_max: a.max, spo2_avg: avg, spo2_count: a.count })
  }
  const uph = await supabase.from('spo2_hour').upsert(hourRows, { onConflict: 'patient_id,hour_ts' })
  if (uph.error) {
    console.error('spo2_hour upsert error', uph.error)
    return res.status(400).json({ error: uph.error.message })
  }
  const upd = await supabase.from('spo2_day').upsert(dayRows, { onConflict: 'patient_id,date' })
  if (upd.error) {
    console.error('spo2_day upsert error', upd.error)
    return res.status(400).json({ error: upd.error.message })
  }
  return res.status(200).json({ inserted: (ins.data || []).length, upserted_hour: hourRows.length, upserted_day: dayRows.length })
})

// Ingest weight samples (manual/self-check)
app.post('/ingest/weight-samples', async (req, res) => {
  const items = Array.isArray(req.body) ? req.body : [req.body]
  if (!items.length) return res.status(200).json({ inserted: 0, upserted_day: 0 })
  const patientId = items[0].patientId
  const vp = await validatePatientId(patientId)
  if (!vp.ok) return res.status(400).json({ error: `invalid patient: ${vp.error}` })

  const origins = [...new Set(items.map((i) => i.originId).filter(Boolean))]
  const devices = [...new Set(items.map((i) => i.deviceId).filter(Boolean))]
  const info = { firstName: items[0] && items[0].firstName, lastName: items[0] && items[0].lastName, dateOfBirth: items[0] && items[0].dateOfBirth }
  const ep = await ensurePatient(patientId, info)
  if (!ep.ok) return res.status(400).json({ error: `patient upsert failed: ${ep.error}` })
  const eo = await ensureOrigins(origins)
  if (!eo.ok) return res.status(400).json({ error: `origin upsert failed: ${eo.error}` })
  const ed = await ensureDevices(devices, patientId)
  if (!ed.ok) return res.status(400).json({ error: `device upsert failed: ${ed.error}` })

  const raw = items.map((i) => ({
    patient_id: i.patientId,
    origin_id: i.originId || 'manual',
    device_id: i.deviceId || 'selfcheck',
    time_ts: i.timeTs,
    kg: i.kg,
    record_uid: i.recordUid,
  }))
  const ins = await supabase.from('weight_sample').upsert(raw, { onConflict: 'record_uid', ignoreDuplicates: true })
  if (ins.error) {
    console.error('weight_sample upsert error', ins.error)
    return res.status(400).json({ error: ins.error.message })
  }

  const dayAgg = new Map()
  for (const i of items) {
    const offset = i.tzOffsetMin || 480
    const d = toDateWithOffset(i.timeTs, offset)
    const dk = `${i.patientId}|${d}`
    const da = dayAgg.get(dk) || { min: Number.POSITIVE_INFINITY, max: Number.NEGATIVE_INFINITY, sum: 0, count: 0 }
    da.min = Math.min(da.min, i.kg)
    da.max = Math.max(da.max, i.kg)
    da.sum += i.kg
    da.count += 1
    dayAgg.set(dk, da)
  }
  const dayRows = []
  for (const [k, a] of dayAgg) {
    const [pid, d] = k.split('|')
    const avg = a.count ? Math.round((a.sum / a.count) * 10) / 10 : 0
    dayRows.push({ patient_id: pid, date: d, kg_min: a.min, kg_max: a.max, kg_avg: avg })
  }

  // Use try/catch for weight_day to avoid blocking sample ingest
  try {
    const upd = await supabase.from('weight_day').upsert(dayRows, { onConflict: 'patient_id,date' })
    if (upd.error) console.error('weight_day upsert error (non-fatal)', upd.error)
  } catch (e) {
    console.error('weight_day upsert exception', e)
  }

  return res.status(200).json({ inserted: (ins.data || []).length, upserted_day: dayRows.length })
})

// Ingest symptom log (manual/self-check)
app.post('/ingest/symptom-log', async (req, res) => {
  const i = req.body || {}
  if (!i || !i.patientId) return res.status(400).json({ error: 'missing patientId' })
  const vp = await validatePatientId(i.patientId)
  if (!vp.ok) return res.status(400).json({ error: `invalid patient: ${vp.error}` })

  const info = { firstName: i.firstName, lastName: i.lastName, dateOfBirth: i.dateOfBirth }
  const ep = await ensurePatient(i.patientId, info)
  if (!ep.ok) return res.status(400).json({ error: `patient upsert failed: ${ep.error}` })

  const offset = i.tzOffsetMin || 480
  const dateStr = toDateWithOffset(i.timeTs || new Date().toISOString(), offset)
  const raw = {
    patient_id: i.patientId,
    logged_at: i.timeTs || new Date().toISOString(),
    date: dateStr,
    cough: i.cough ?? 0,
    sob_activity: i.breathlessness ?? 0,
    leg_swelling: i.swelling ?? 0,
    sudden_weight_gain: i.weightGain ?? 0,
    abd_discomfort: i.abdomen ?? 0,
    orthopnea: i.sleeping ?? 0,
    notes: i.notes || '',
    origin_id: i.originId || 'manual',
    record_uid: i.recordUid,
  }
  const ins = await supabase.from('symptom_log').insert(raw)
  if (ins.error) {
    console.error('symptom_log insert error', ins.error)
    return res.status(400).json({ error: ins.error.message })
  }
  return res.status(200).json({ inserted: 1 })
})

app.get('/debug-db', async (req, res) => {
  const pid = req.query.patientId
  if (!pid) return res.json({ error: 'missing patientId' })
  const hr = await supabase.from('hr_hour').select('*').eq('patient_id', pid).order('hour_ts', { ascending: false }).limit(20)
  const steps = await supabase.from('steps_hour').select('*').eq('patient_id', pid).order('hour_ts', { ascending: false }).limit(20)
  return res.json({ hr: hr.data, steps: steps.data })
})

function malaysiaNotificationClock(now = new Date()) {
  const local = new Date(now.getTime() + 480 * 60000)
  return { date: local.toISOString().slice(0, 10), minutes: local.getUTCHours() * 60 + local.getUTCMinutes() }
}

const { createPushSender } = require('./routes/pushNotifications')
const { notificationText } = require('./routes/notificationTexts')
const wakePatientPhones = supabaseMock ? async () => {} : createPushSender(supabase)

async function patientLanguage(patientId) {
  const result = await supabase.from('profiles').select('language').eq('user_id', patientId).maybeSingle()
  if (result.error) console.error('[notifications] language', result.error.message)
  return result.data?.language
}

async function insertPatientNotification(row, language) {
  const text = notificationText(row.title, row.message, language)
  const result = await supabase.from('patient_notifications').upsert({ ...row, ...text }, { onConflict: 'dedupe_key', ignoreDuplicates: true }).select()
  if (result.data?.length && row.notification_type !== 'low_steps') wakePatientPhones(row.patient_id)
  return { data: result.data?.[0] || null, error: result.error }
}

async function processDuePatientNotifications(onlyPatientId) {
  if (supabaseMock) return
  const clock = malaysiaNotificationClock()
  let patientQuery = supabase.from('patients').select('patient_id')
  if (onlyPatientId) patientQuery = patientQuery.eq('patient_id', onlyPatientId)
  const patients = await patientQuery
  if (patients.error) throw patients.error

  for (const patient of patients.data || []) {
    const patientId = patient.patient_id
    if (clock.minutes >= 16 * 60) {
      const [stepResult, profileResult] = await Promise.all([
        supabase.from('steps_day').select('steps_total').eq('patient_id', patientId).eq('date', clock.date).maybeSingle(),
        supabase.from('profiles').select('target_steps, language').eq('user_id', patientId).maybeSingle(),
      ])
      // FR-A2: wait until today's step total has arrived. No row yet means the band data
      // has not synced, which is not the same as a low total; this check runs again
      // on the next pass and sends the reminder once the data is in.
      const hasTodaySteps = !stepResult.error && stepResult.data && stepResult.data.steps_total !== null && stepResult.data.steps_total !== undefined
      const steps = Number(stepResult.data?.steps_total || 0)
      const target = Number(profileResult.data?.target_steps || 3000)
      if (hasTodaySteps && steps < target) {
        await insertPatientNotification({ patient_id: patientId, notification_type: 'low_steps', dedupe_key: `${patientId}:low_steps:${clock.date}`, title: 'Daily step reminder', message: `You have recorded ${steps.toLocaleString()} of your ${target.toLocaleString()}-step daily target.`, notification_date: clock.date, scheduled_for: `${clock.date}T16:00:00+08:00`, metadata: { steps, target, delivery: 'in_app' } }, profileResult.data?.language)
      }
    }

    if (clock.minutes >= 21 * 60) {
      const [weight, bp, symptoms] = await Promise.all([
        supabase.from('weight_sample').select('time_ts').eq('patient_id', patientId).gte('time_ts', `${clock.date}T00:00:00+08:00`).lte('time_ts', `${clock.date}T23:59:59.999+08:00`).limit(1),
        supabase.from('bp_readings').select('reading_date').eq('patient_id', patientId).eq('reading_date', clock.date).limit(1),
        supabase.from('symptom_log').select('date').eq('patient_id', patientId).eq('date', clock.date).limit(1),
      ])
      const missing = []
      if (!weight.data?.length) missing.push('weight')
      if (!bp.data?.length) missing.push('blood pressure')
      if (!symptoms.data?.length) missing.push('symptom check')
      if (missing.length) {
        await insertPatientNotification({ patient_id: patientId, notification_type: 'incomplete_vitals', dedupe_key: `${patientId}:incomplete_vitals:${clock.date}`, title: 'Complete today\'s vital log', message: `Your daily vital log is incomplete. Please record: ${missing.join(', ')}.`, notification_date: clock.date, scheduled_for: `${clock.date}T21:00:00+08:00`, metadata: { missing, delivery: 'in_app' } }, await patientLanguage(patientId))
      }
    }
  }
}

app.get('/patient/notifications', requirePatientSelf, async (req, res) => {
  try {
    await processDuePatientNotifications(req.query.patientId)
    const result = await supabase.from('patient_notifications').select('*').eq('patient_id', req.query.patientId).order('sent_at', { ascending: false }).limit(20)
    if (result.error) return res.status(400).json({ error: result.error.message })
    return res.json({ notifications: result.data || [] })
  } catch (error) { return res.status(500).json({ error: error.message }) }
})

app.patch('/patient/notifications/:id/read', requirePatientSelf, async (req, res) => {
  const result = await supabase.from('patient_notifications').update({ read_at: new Date().toISOString() }).eq('id', req.params.id).eq('patient_id', req.body.patientId)
  if (result.error) return res.status(400).json({ error: result.error.message })
  return res.json({ ok: true })
})

const { listHandledAlerts, saveHandledAlert } = require('./routes/admin/handledAlerts')
app.get('/api/admin/handled-alerts', requireAdmin, listHandledAlerts(supabase))
app.post('/api/admin/handled-alerts', requireAdmin, saveHandledAlert(supabase))

app.post('/api/admin/patient-notifications', requireAdmin, async (req, res) => {
  const { patientId, title, message, alertType, sourceAlertId } = req.body || {}
  if (!patientId || !title || !message) return res.status(400).json({ error: 'patientId, title and message are required' })
  const clock = malaysiaNotificationClock()
  const type = String(alertType || 'admin_alert').replace(/[^a-z0-9_-]/gi, '_').toLowerCase()
  // Every press of "Send via MyHFGuard" is a new message. The old key
  // (patient + type + alert) never changed, so a second send of the same alert
  // was silently skipped while the page still said it was sent.
  const sentAt = new Date()
  const text = notificationText(String(title), String(message), await patientLanguage(patientId))
  const row = {
    patient_id: patientId,
    notification_type: type,
    dedupe_key: `${patientId}:${type}:${sourceAlertId || 'manual'}:${sentAt.getTime()}:${require('crypto').randomUUID()}`,
    title: text.title.slice(0, 120),
    message: text.message.slice(0, 500),
    notification_date: clock.date,
    scheduled_for: sentAt.toISOString(),
    metadata: { source: 'admin', delivery: 'in_app', source_alert_id: sourceAlertId || null }
  }
  const result = await supabase.from('patient_notifications').insert(row).select().maybeSingle()
  if (result.error) return res.status(400).json({ error: result.error.message })
  if (!result.data) return res.status(500).json({ error: 'The notification was not saved. Please try again.' })
  wakePatientPhones(patientId)
  return res.status(201).json({ notification: result.data, delivery: 'in_app' })
})

// updated
app.post("/api/ocr/weight", processWeightImage(supabase, upload.single("image")))

const port = process.env.PORT || 3001
const server = app.listen(port, '0.0.0.0', () => process.stdout.write(`server:${port}\n`))

setInterval(() => processDuePatientNotifications().catch((error) => console.error('[notifications]', error.message)), 60000)

// Keep alive
setInterval(() => {
  console.log('[server] heartbeat - ' + new Date().toISOString())
}, 10000)

process.on('uncaughtException', (err) => {
  console.error('[server] Uncaught:', err)
})

app.post("/water-salt", async (req, res) => {
  const { patient_id, water_intake, salt_intake, date } = req.body

  try {
    const payload = {
      patient_id,
      water_intake,
      salt_intake,
      date: date || new Date().toISOString(),
    }

    const { error } = await supabase.from("water_salt_logs").insert([payload])
    if (error) throw error

    res.json({ success: true, log: payload })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

app.get("/water-salt", async (req, res) => {
  const patientId = req.query.patientId
  const limit = Number(req.query.limit || 14)

  if (!patientId) return res.status(400).json({ error: 'missing patientId' })

  try {
    const { data, error } = await supabase
      .from("water_salt_logs")
      .select("id, patient_id, water_intake, salt_intake, date")
      .eq("patient_id", patientId)
      .order("date", { ascending: false })
      .limit(limit)

    if (error) throw error

    res.json({ logs: data || [] })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})
