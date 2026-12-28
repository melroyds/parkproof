/**
 * The cloud-sync steps of scripts/smoke-test-auth.mjs (steps 4 to 8), apart
 * from its Cognito sign-up and its config discovery, so that
 * lambda/smoke-test-steps.test.js can run these very steps against the
 * Lambda's own handler with in-memory AWS fakes. Importing this file calls
 * nothing: only smoke-test-auth.mjs, run by hand, reaches the live API.
 *
 * After the deploy that brought tombstones ("Deleted records" in
 * lambda/cloud-sync.js), the steps after the delete are the ones that
 * matter (R2-2). The unit tests judge DynamoDB's condition expressions by
 * their exact strings, so only a live run shows that DynamoDB accepts the
 * conditional write to an existing row (4b) and that a deleted record is
 * refused or hidden on every route (7b to 7e).
 */

/** The error a deleted record's upload and presign get (ERR_RECORD_DELETED in lambda/cloud-sync.js). */
export const RECORD_DELETED = 'ERR_RECORD_DELETED'

/**
 * A caller for the API at `apiUrl`. Each call takes `{ token, body, expect }`:
 * `expect` is the HTTP status the call must get, and without it any 2xx.
 * Any other status throws, with the status and the body. Returns the parsed
 * JSON body, or null when it isn't JSON.
 */
export function makeCallApi(apiUrl, fetchImpl = globalThis.fetch) {
  return async function callApi(method, path, options = {}) {
    const headers = { ...(options.headers || {}) }
    if (options.token) headers['Authorization'] = `Bearer ${options.token}`
    if (options.body && !headers['Content-Type']) headers['Content-Type'] = 'application/json'
    const res = await fetchImpl(apiUrl + path, {
      method,
      headers,
      body: options.body ? JSON.stringify(options.body) : undefined,
    })
    const text = await res.text()
    let parsed = null
    try {
      parsed = JSON.parse(text)
    } catch {
      /* not JSON */
    }
    const expected = options.expect === undefined ? res.ok : res.status === options.expect
    if (!expected) {
      const wanted = options.expect === undefined ? 'a 2xx' : String(options.expect)
      throw new Error(`${method} ${path} → ${res.status} (expected ${wanted}): ${text}`)
    }
    return parsed
  }
}

/** The smoke test's one record. */
export function smokeTestRecord(sessionId, rules) {
  return {
    id: sessionId,
    arrived_at: new Date().toISOString(),
    expires_at: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
    location: {
      lat: -37.798,
      lng: 144.9675,
      address: 'Smoke Test St, Carlton VIC 3053',
      source: 'gps',
      accuracy_meters: 8,
    },
    sign_photo: null, // skipped: it would go to S3 through a presigned URL
    car_photo: null,
    rules,
    observations: [{ scope: 'Whole sign', items: ['2P', '8am-6pm Mon-Fri'] }],
    confidence: 'high',
  }
}

/**
 * Steps 4 to 7e: one record written, written again, listed, presigned and
 * deleted, then refused or hidden on every route. `step(n, label)` and
 * `ok(detail)` report progress. Throws at the first step that doesn't get
 * what the server code answers.
 */
export async function runRecordSteps({ callApi, token, sessionId, step, ok }) {
  const firstRules = '2P Mon-Fri 8am-6pm (smoke test)'
  const changedRules = '2P Mon-Fri 8am-6pm (smoke test, changed)'

  step(4, 'POST /sessions/upload')
  const upload = await callApi('POST', '/sessions/upload', {
    token,
    body: { session: smokeTestRecord(sessionId, firstRules) },
  })
  if (upload?.ok !== true || upload.rev !== 1) {
    throw new Error(`upload response missing ok=true and rev 1: ${JSON.stringify(upload)}`)
  }
  ok('session written to DynamoDB (rev 1)')

  step('4b', 'POST /sessions/upload again, with a changed rules string (the conditional write to an existing row)')
  const again = await callApi('POST', '/sessions/upload', {
    token,
    body: { session: smokeTestRecord(sessionId, changedRules) },
  })
  if (again?.ok !== true || again.rev !== 2) {
    throw new Error(`second upload response missing ok=true and rev 2: ${JSON.stringify(again)}`)
  }
  ok('the stored row took the change (rev 2)')

  step(5, 'GET /sessions/list')
  const listed = await callApi('GET', '/sessions/list', { token })
  const found = (listed?.sessions || []).find((s) => s.id === sessionId)
  if (!found) throw new Error(`list did not return our session. Got: ${JSON.stringify(listed)}`)
  if (found.rules !== changedRules) throw new Error(`list returned the rules before the change: ${JSON.stringify(found.rules)}`)
  ok(`list returned ${listed.sessions.length} session(s) including ours, with the changed rules`)

  step(6, 'POST /photos/presign')
  const presign = await callApi('POST', '/photos/presign', {
    token,
    body: { session_id: sessionId, role: 'sign', content_type: 'image/jpeg' },
  })
  if (!presign?.url || !presign.url.startsWith('https://')) {
    throw new Error(`presign returned unexpected shape: ${JSON.stringify(presign)}`)
  }
  ok(`presigned URL issued for s3://${presign.bucket}/${presign.key}`)

  step(7, 'POST /sessions/delete')
  const del = await callApi('POST', '/sessions/delete', {
    token,
    body: { session_id: sessionId },
  })
  if (del?.ok !== true) throw new Error(`delete response missing ok=true: ${JSON.stringify(del)}`)
  ok('session removed (a tombstone in its place)')

  step('7b', 'POST /sessions/upload after the delete: refused, the record stays deleted')
  const refusedUpload = await callApi('POST', '/sessions/upload', {
    token,
    body: { session: smokeTestRecord(sessionId, changedRules) },
    expect: 409,
  })
  if (refusedUpload?.error !== RECORD_DELETED) {
    throw new Error(`upload after the delete not refused with ${RECORD_DELETED}: ${JSON.stringify(refusedUpload)}`)
  }
  ok(`409 ${RECORD_DELETED}`)

  step('7c', 'GET /sessions/list: the record is in deleted, not in sessions')
  const afterDelete = await callApi('GET', '/sessions/list', { token })
  if ((afterDelete?.sessions || []).some((s) => s.id === sessionId)) {
    throw new Error(`list still returns the deleted session as a record: ${JSON.stringify(afterDelete)}`)
  }
  if (!(afterDelete?.deleted || []).some((d) => d?.id === sessionId && typeof d.deleted_at === 'string')) {
    throw new Error(`list does not name the deleted session in deleted: ${JSON.stringify(afterDelete)}`)
  }
  ok('listed in deleted only')

  step('7d', 'POST /photos/presign after the delete: refused, no URL')
  const refusedPresign = await callApi('POST', '/photos/presign', {
    token,
    body: { session_id: sessionId, role: 'sign', content_type: 'image/jpeg' },
    expect: 409,
  })
  if (refusedPresign?.error !== RECORD_DELETED || refusedPresign.url !== undefined) {
    throw new Error(`presign after the delete not refused with ${RECORD_DELETED}: ${JSON.stringify(refusedPresign)}`)
  }
  ok(`409 ${RECORD_DELETED}`)

  step('7e', 'POST /photos/materialize after the delete: no photo')
  const materialized = await callApi('POST', '/photos/materialize', {
    token,
    body: { session_id: sessionId, role: 'sign' },
  })
  if (!materialized || materialized.data_url !== null) {
    throw new Error(`materialize after the delete returned a photo or an unexpected shape: ${JSON.stringify(materialized)}`)
  }
  ok('data_url null')
}

/**
 * Step 8: Delete forever for the test account, which takes the record's
 * tombstone with it. Returns the answer.
 */
export async function deleteTestAccount({ callApi, token, step, ok }) {
  step(8, 'POST /me/delete (cleanup the test account)')
  const accountDel = await callApi('POST', '/me/delete', { token })
  if (accountDel?.ok !== true) {
    throw new Error(`account delete response missing ok=true: ${JSON.stringify(accountDel)}`)
  }
  ok(
    `deleted: ${accountDel.deleted_rows} DDB rows (1 expected: the record's tombstone) + ` +
      `${accountDel.deleted_objects} S3 objects + Cognito user`,
  )
  return accountDel
}
