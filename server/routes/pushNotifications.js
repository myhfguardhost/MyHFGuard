const { GoogleAuth } = require('google-auth-library')

const FCM_HOST = 'https://fcm.googleapis.com'
const FCM_SCOPE = 'https://www.googleapis.com/auth/firebase.messaging'

function readServiceAccount() {
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT
  if (!raw) return null
  try {
    const account = JSON.parse(raw)
    return account.project_id && account.client_email && account.private_key ? account : null
  } catch {
    return null
  }
}

function createPushSender(supabase, options = {}) {
  const account = options.account || readServiceAccount()
  const host = options.host || FCM_HOST

  if (!account) {
    console.warn('[push] FIREBASE_SERVICE_ACCOUNT missing or invalid, phones will only get messages when they check')
    return async () => {}
  }

  const auth = new GoogleAuth({ credentials: account, scopes: [FCM_SCOPE] })
  const getAccessToken = options.getAccessToken || (() => auth.getAccessToken())

  async function sendToToken(token, accessToken) {
    const response = await fetch(`${host}/v1/projects/${account.project_id}/messages:send`, {
      method: 'POST',
      headers: { authorization: `Bearer ${accessToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        message: {
          token,
          data: { type: 'new_message' },
          android: { priority: 'HIGH', ttl: '86400s' },
        },
      }),
      signal: AbortSignal.timeout(10000),
    })
    if (response.ok) return

    const body = await response.json().catch(() => ({}))
    const unregistered = (body.error?.details || []).some((detail) => detail.errorCode === 'UNREGISTERED')
    if (unregistered) {
      await supabase.from('push_tokens').delete().eq('token', token)
      return
    }
    console.error(`[push] send failed: ${response.status} ${body.error?.status || ''}`)
  }

  return async function wakePatientPhones(patientId) {
    try {
      const { data, error } = await supabase.from('push_tokens').select('token').eq('patient_id', patientId)
      if (error) throw error
      if (!data?.length) return
      const accessToken = await getAccessToken()
      await Promise.allSettled(data.map((row) => sendToToken(row.token, accessToken).catch((sendError) => {
        console.error('[push] send failed:', sendError.message)
      })))
    } catch (error) {
      console.error('[push]', error.message)
    }
  }
}

module.exports = { createPushSender }
