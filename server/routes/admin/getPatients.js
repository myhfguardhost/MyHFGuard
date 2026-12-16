function normalizeUserId(value) {
    return String(value || '')
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9._-]/g, '')
        .slice(0, 30);
}

function defaultUserId(patientId) {
    const compact = String(patientId || '').replace(/[^a-zA-Z0-9]/g, '').toLowerCase();
    return `patient${compact.slice(0, 8) || Date.now().toString().slice(-8)}`;
}

function userIdFromEmail(email) {
    const value = String(email || '').trim().toLowerCase();
    if (!value.endsWith('@myhfguard.local')) return null;
    return normalizeUserId(value.split('@')[0]);
}

// FR-A1: the last time each patient's band or phone data reached MyHFGuard.
// device_sync_status has one row per patient and data source; take the most recent
// of last_sync_ts and updated_at across all of a patient's rows.
function latestSyncTime(row) {
    const times = [row.last_sync_ts, row.updated_at]
        .map((value) => (value ? new Date(value).getTime() : NaN))
        .filter((value) => Number.isFinite(value));
    return times.length ? Math.max(...times) : null;
}

async function fetchAllRows(buildQuery) {
    const rows = [];
    for (let from = 0; ; from += 1000) {
        const { data, error } = await buildQuery().range(from, from + 999);
        if (error) throw error;
        rows.push(...(data || []));
        if (!data || data.length < 1000) return rows;
    }
}

async function loadPatientRows(supabase, patientId) {
    const only = (query, column) => (patientId ? query.eq(column, patientId) : query);
    const optional = (label, promise) => promise.catch((error) => {
        console.warn(`Unable to load ${label}:`, error.message);
        return null;
    });

    const [patients, profiles, deviceSync] = await Promise.all([
        fetchAllRows(() => only(supabase.from('patients').select('*'), 'patient_id').order('patient_id')),
        optional('patient profiles', fetchAllRows(() => only(supabase.from('profiles').select('*'), 'user_id').order('user_id'))),
        optional('device sync times', fetchAllRows(() => only(supabase.from('device_sync_status').select('*'), 'patient_id').order('patient_id').order('origin_id'))),
    ]);

    return {
        patients,
        profiles: new Map((profiles || []).map((profile) => [profile.user_id, profile])),
        profilesLoaded: profiles !== null,
        deviceSync: deviceSync || [],
    };
}

function patientListFrom({ patients, profiles, deviceSync }) {
    const lastSync = new Map();
    for (const row of deviceSync) {
        const time = latestSyncTime(row);
        if (time !== null && time > (lastSync.get(row.patient_id) ?? -Infinity)) lastSync.set(row.patient_id, time);
    }

    return patients.map((patient) => {
        const profile = profiles.get(patient.patient_id) || {};
        return {
            patient_id: patient.patient_id,
            assigned_user_id: normalizeUserId(patient.assigned_user_id || profile.assigned_user_id) || defaultUserId(patient.patient_id),
            first_name: patient.first_name,
            last_name: patient.last_name,
            full_name: profile.full_name || null,
            date_of_birth: patient.date_of_birth || patient.dob,
            created_at: patient.created_at || profile.created_at || null,
            profile_completed: !!profile.profile_completed,
            target_steps: profile.target_steps || 3000,
            last_sync_at: lastSync.has(patient.patient_id) ? new Date(lastSync.get(patient.patient_id)).toISOString() : null,
        };
    });
}

async function loadAuthUserMap(supabase) {
    const map = new Map();
    const perPage = 200;
    for (let page = 1; page <= 100; page += 1) {
        const result = await supabase.auth.admin.listUsers({ page, perPage });
        if (result.error) throw result.error;
        const batch = (result.data && result.data.users) || [];
        for (const user of batch) map.set(user.id, user);
        if (batch.length < perPage) break;
    }
    return map;
}

async function repairOldAccounts(supabase, { patients, profiles, profilesLoaded }) {
    const authUsers = await loadAuthUserMap(supabase);

    for (const patient of patients) {
        const id = patient.patient_id;
        const profile = profiles.get(id) || {};
        const authUser = authUsers.get(id);
        const assignedUserId = normalizeUserId(
            patient.assigned_user_id || profile.assigned_user_id || userIdFromEmail(authUser && authUser.email)
        ) || defaultUserId(id);

        if (!patient.assigned_user_id) {
            const result = await supabase.from('patients').update({ assigned_user_id: assignedUserId }).eq('patient_id', id);
            if (result.error) console.warn(`Unable to backfill patients.assigned_user_id for ${id}:`, result.error.message);
        }
        if (profilesLoaded && !profile.assigned_user_id) {
            const result = await supabase.from('profiles').upsert({
                user_id: id,
                assigned_user_id: assignedUserId,
                profile_completed: !!profile.profile_completed,
            }, { onConflict: 'user_id' });
            if (result.error) console.warn(`Unable to backfill profiles.assigned_user_id for ${id}:`, result.error.message);
        }
        if (authUser && !userIdFromEmail(authUser.email)) {
            const result = await supabase.auth.admin.updateUserById(id, {
                email: `${assignedUserId}@myhfguard.local`,
                email_confirm: true,
                app_metadata: { ...(authUser.app_metadata || {}), role: 'patient', assigned_user_id: assignedUserId },
            });
            if (result.error) console.warn(`Unable to assign login ID for ${id}:`, result.error.message);
        }
    }
}

const REPAIR_EVERY_MS = 60 * 60 * 1000;
let lastRepairAt = 0;

function createGetPatientsRoute(supabase) {
    return async (req, res) => {
        try {
            const base = await loadPatientRows(supabase, req.query.patientId);

            const needsUserId = base.patients.some((patient) => !patient.assigned_user_id);
            if (needsUserId) {
                await repairOldAccounts(supabase, base);
                const fresh = await loadPatientRows(supabase, req.query.patientId);
                return res.status(200).json({ patients: patientListFrom(fresh) });
            }

            res.status(200).json({ patients: patientListFrom(base) });

            if (!req.query.patientId && Date.now() - lastRepairAt > REPAIR_EVERY_MS) {
                lastRepairAt = Date.now();
                repairOldAccounts(supabase, base).catch((error) => console.warn('Account check failed:', error.message));
            }
        } catch (err) {
            console.error('Unexpected error in getPatients:', err);
            if (!res.headersSent) res.status(500).json({ error: 'Internal server error' });
        }
    };
}

module.exports = { createGetPatientsRoute, loadPatientRows, patientListFrom };
