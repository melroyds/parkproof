// @vitest-environment node
// The live smoke test's cloud-sync steps (scripts/smoke-test-auth-steps.mjs,
// steps 4 to 8 of scripts/smoke-test-auth.mjs), run here against the
// Lambda's own handler (index.js), so what each step expects is what the
// server code answers. The script itself is never run in a test: it signs up
// a user on production.
//
// R2-2: after the deploy that brought tombstones, the steps that matter are
// the second upload of a record (the conditional write to an existing row,
// 4b) and the deleted record refused or hidden on every route (7b to 7e). And
// each step must fail when the server answers otherwise, or a live run proves
// nothing.
//
// DynamoDB, S3 and Cognito are in-memory fakes, as in cloud-sync.test.js and
// me-delete.test.js, with each condition expression judged as DynamoDB would.
import { describe, it, expect, beforeEach, vi } from 'vitest'

const fake = vi.hoisted(() => {
  // Module-level env is read when cloud-sync.js loads, so set it before import.
  process.env.S3_BUCKET_EVIDENCE = 'test-evidence'
  process.env.COGNITO_USER_POOL_ID = 'ap-southeast-2_testpool'
  const rows = new Map() // the records table: `${pk}|${sk}` -> item
  const jobs = new Map() // the jobs table (deletion markers): job_id -> item
  const objects = new Map() // the evidence bucket: key -> { body: Buffer, contentType }
  const users = [] // the user pool: { username, sub }
  const rowKey = (k) => `${k.pk}|${k.sk}`
  const error = (name, extra = {}) => Object.assign(new Error(name), { name, ...extra })

  function conditionHolds(input, current) {
    const expr = input.ConditionExpression
    if (!expr) return true
    const values = input.ExpressionAttributeValues ?? {}
    const live = current !== undefined && current.deleted_at === undefined
    if (expr === 'attribute_not_exists(#pk)') return current === undefined
    if (expr === '#rev = :rev AND attribute_not_exists(#deleted_at)') return live && current.rev === values[':rev']
    if (expr === 'attribute_exists(#pk) AND attribute_not_exists(#rev) AND attribute_not_exists(#deleted_at)') {
      return live && current.rev === undefined
    }
    throw new Error(`unexpected condition ${expr}`)
  }

  async function ddbSend(cmd) {
    const input = cmd.input
    if (input.TableName === 'parkproof-jobs') {
      if (cmd.op === 'get') return { Item: jobs.has(input.Key.job_id) ? structuredClone(jobs.get(input.Key.job_id)) : undefined }
      if (cmd.op === 'put') jobs.set(input.Item.job_id, structuredClone(input.Item))
      else if (cmd.op === 'delete') jobs.delete(input.Key.job_id)
      else throw new Error(`unexpected jobs table op ${cmd.op}`)
      return {}
    }
    if (cmd.op === 'get') {
      const item = rows.get(rowKey(input.Key))
      if (item === undefined) return { Item: undefined }
      if (!input.ProjectionExpression) return { Item: structuredClone(item) }
      // Only the projected attributes (here #deleted_at), as DynamoDB returns them.
      const names = input.ProjectionExpression.split(',').map((n) => input.ExpressionAttributeNames?.[n.trim()] ?? n.trim())
      return { Item: Object.fromEntries(names.filter((n) => n in item).map((n) => [n, item[n]])) }
    }
    if (cmd.op === 'put') {
      const current = rows.get(rowKey(input.Item))
      if (!conditionHolds(input, current)) throw error('ConditionalCheckFailedException')
      rows.set(rowKey(input.Item), structuredClone(input.Item))
      return {}
    }
    if (cmd.op === 'query') {
      const pkValue = input.ExpressionAttributeValues[':pk']
      const all = [...rows.values()].filter((r) => r.pk === pkValue).sort((a, b) => a.sk.localeCompare(b.sk))
      if (input.ScanIndexForward === false) all.reverse()
      return { Items: all.map((r) => (input.ProjectionExpression ? { pk: r.pk, sk: r.sk } : structuredClone(r))) }
    }
    if (cmd.op === 'delete') {
      rows.delete(rowKey(input.Key))
      return {}
    }
    if (cmd.op === 'batchWrite') {
      for (const reqs of Object.values(input.RequestItems)) for (const r of reqs) rows.delete(rowKey(r.DeleteRequest.Key))
      return {}
    }
    throw new Error(`unexpected ddb op ${cmd.op}`)
  }

  async function s3Send(cmd) {
    const input = cmd.input
    if (cmd.op === 'list') {
      const keys = [...objects.keys()].filter((k) => k.startsWith(input.Prefix)).sort()
      return { Contents: keys.map((Key) => ({ Key })), KeyCount: keys.length, IsTruncated: false }
    }
    if (cmd.op === 'head') {
      if (!objects.has(input.Key)) throw error('NotFound', { $metadata: { httpStatusCode: 404 } })
      return {}
    }
    if (cmd.op === 'get') {
      const o = objects.get(input.Key)
      if (!o) throw error('NoSuchKey', { $metadata: { httpStatusCode: 404 } })
      return {
        ContentType: o.contentType,
        Body: (async function* () {
          yield o.body
        })(),
      }
    }
    if (cmd.op === 'listVersions') {
      const keys = [...objects.keys()].filter((k) => k.startsWith(input.Prefix)).sort()
      return { Versions: keys.map((Key) => ({ Key, VersionId: 'v1' })), IsTruncated: false }
    }
    if (cmd.op === 'deleteObjects') {
      for (const { Key } of input.Delete.Objects) objects.delete(Key)
      return {}
    }
    throw new Error(`unexpected s3 op ${cmd.op}`)
  }

  return { rows, jobs, objects, users, ddbSend, s3Send, cognitoSend: null }
})

vi.mock('@aws-sdk/client-dynamodb', () => ({
  DynamoDBClient: class {},
}))
vi.mock('@aws-sdk/lib-dynamodb', () => {
  // Real classes, not arrow-function factories: the code does `new X(...)`.
  const command = (op) =>
    class {
      constructor(input) {
        this.op = op
        this.input = input
      }
    }
  return {
    DynamoDBDocumentClient: { from: () => ({ send: (cmd) => fake.ddbSend(cmd) }) },
    GetCommand: command('get'),
    PutCommand: command('put'),
    QueryCommand: command('query'),
    DeleteCommand: command('delete'),
    BatchWriteCommand: command('batchWrite'),
  }
})
vi.mock('@aws-sdk/client-s3', () => {
  const command = (op) =>
    class {
      constructor(input) {
        this.op = op
        this.input = input
      }
    }
  return {
    S3Client: class {
      send(cmd) {
        return fake.s3Send(cmd)
      }
    },
    DeleteObjectsCommand: command('deleteObjects'),
    GetObjectCommand: command('get'),
    HeadObjectCommand: command('head'),
    ListObjectVersionsCommand: command('listVersions'),
    ListObjectsV2Command: command('list'),
    PutObjectCommand: command('put'),
  }
})
vi.mock('@aws-sdk/s3-request-presigner', () => ({
  getSignedUrl: async (_client, cmd) => `https://signed.test/${cmd.op}/${cmd.input.Key}`,
}))
vi.mock('@aws-sdk/client-cognito-identity-provider', async (importOriginal) => {
  // The SDK's own commands and exceptions: only the client is fake.
  const sdk = await importOriginal()
  return {
    ...sdk,
    CognitoIdentityProviderClient: class {
      send(cmd) {
        return fake.cognitoSend(cmd)
      }
    },
  }
})

import { AdminDeleteUserCommand, AdminGetUserCommand, UserNotFoundException } from '@aws-sdk/client-cognito-identity-provider'
import { handler } from './index.js'
import {
  RECORD_DELETED,
  deleteTestAccount,
  makeCallApi,
  runRecordSteps,
} from '../scripts/smoke-test-auth-steps.mjs'
import { ERR_RECORD_DELETED } from './cloud-sync.js'

const SUB = '5b1c8e4a-7f2d-4c3b-9a6e-0d1f2e3c4b5a'
// The script's own form of id (smoke-test-auth.mjs).
const SESSION = 'smoketest-session-1766880000000'
const API = 'https://api.test'

fake.cognitoSend = async (cmd) => {
  const user = fake.users.find((u) => u.username === cmd.input.Username)
  if (!user) throw new UserNotFoundException({ message: 'User does not exist.', $metadata: { httpStatusCode: 400 } })
  if (cmd instanceof AdminGetUserCommand) {
    return { Username: user.username, UserAttributes: [{ Name: 'sub', Value: user.sub }] }
  }
  if (cmd instanceof AdminDeleteUserCommand) {
    fake.users.splice(fake.users.indexOf(user), 1)
    return {}
  }
  throw new Error(`unexpected cognito command ${cmd?.constructor?.name}`)
}

/**
 * fetch, answered by the Lambda's handler as API Gateway would call it: the
 * JWT authorizer has already checked the token and passes on its claims, a
 * local user's (the pool signs in with email, so the username is the sub).
 * `override` can answer a request itself, as a server that misbehaves would.
 */
function lambdaFetch(override = () => null) {
  const requests = []
  const fetchImpl = async (url, init = {}) => {
    const path = new URL(url).pathname
    requests.push(`${init.method} ${path}`)
    const own = override(init.method, path, init.body ? JSON.parse(init.body) : null)
    if (own) return own
    const res = await handler({
      requestContext: {
        http: { method: init.method, path, sourceIp: '203.0.113.9' },
        authorizer: { jwt: { claims: { sub: SUB, 'cognito:username': SUB, email: 'smoke@example.test', token_use: 'id' } } },
      },
      body: init.body ?? null,
    })
    return new Response(res.body, { status: res.statusCode, headers: { 'Content-Type': 'application/json' } })
  }
  return { fetchImpl, requests }
}

/** Runs steps 4 to 7e, then step 8, with this fetch; resolves with the steps reported and step 8's answer. */
async function runSteps(fetchImpl) {
  const callApi = makeCallApi(API, fetchImpl)
  const steps = []
  const step = (n, label) => steps.push({ n: String(n), label })
  const ok = () => {}
  await runRecordSteps({ callApi, token: 'id-token', sessionId: SESSION, step, ok })
  const account = await deleteTestAccount({ callApi, token: 'id-token', step, ok })
  return { steps: steps.map((s) => s.n), account }
}

const stored = () => fake.rows.get(`USER#${SUB}|SESSION#${SESSION}`)

beforeEach(() => {
  fake.rows.clear()
  fake.jobs.clear()
  fake.objects.clear()
  fake.users.length = 0
  fake.users.push({ username: SUB, sub: SUB })
  vi.spyOn(console, 'log').mockImplementation(() => {})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})

describe('the smoke test steps against the server code', () => {
  it('all pass: the second upload is rev 2, and the deleted record is refused or hidden on every route', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { fetchImpl, requests } = lambdaFetch()

    const { steps, account } = await runSteps(fetchImpl)

    expect(steps).toEqual(['4', '4b', '5', '6', '7', '7b', '7c', '7d', '7e', '8'])
    expect(requests).toEqual([
      'POST /sessions/upload',
      'POST /sessions/upload',
      'GET /sessions/list',
      'POST /photos/presign',
      'POST /sessions/delete',
      'POST /sessions/upload',
      'GET /sessions/list',
      'POST /photos/presign',
      'POST /photos/materialize',
      'POST /me/delete',
    ])
    // Step 8 took the record's tombstone, and the user, with the account.
    expect(account).toMatchObject({ ok: true, deleted_rows: 1 })
    expect(stored()).toBeUndefined()
    expect(fake.users).toEqual([])
    // The refusals are expected answers, never logged as handler errors.
    expect(errors).not.toHaveBeenCalled()
  })

  it("expects the server's own refusal code", () => {
    expect(RECORD_DELETED).toBe(ERR_RECORD_DELETED)
  })
})

describe('each step fails when the server answers otherwise', () => {
  /** The step a run stopped at, from its error, for a server that answers `override` itself. */
  async function failureWith(override) {
    const { fetchImpl } = lambdaFetch(override)
    return runSteps(fetchImpl).then(
      () => 'passed',
      (err) => err.message,
    )
  }
  const json = (body, status = 200) => new Response(JSON.stringify(body), { status })
  let uploads = 0
  let lists = 0
  let presigns = 0
  beforeEach(() => {
    uploads = 0
    lists = 0
    presigns = 0
  })

  it('4b: a second upload that the server never wrote (no rev 2)', async () => {
    const message = await failureWith((method, path) => {
      if (path === '/sessions/upload' && ++uploads === 2) return json({ ok: true, rev: 1 })
      return null
    })
    expect(message).toMatch(/second upload response missing ok=true and rev 2/)
  })

  it('4b: a second upload that DynamoDB refused (a 500)', async () => {
    const message = await failureWith((method, path) => {
      if (path === '/sessions/upload' && ++uploads === 2) return json({ error: 'ValidationException' }, 500)
      return null
    })
    expect(message).toMatch(/POST \/sessions\/upload → 500 \(expected a 2xx\)/)
  })

  it('7b: an upload after the delete that overwrites the tombstone', async () => {
    const message = await failureWith((method, path) => {
      if (path === '/sessions/upload' && ++uploads === 3) return json({ ok: true, rev: 3 })
      return null
    })
    expect(message).toMatch(/POST \/sessions\/upload → 200 \(expected 409\)/)
  })

  it('7b: an upload after the delete refused for another reason', async () => {
    const message = await failureWith((method, path) => {
      if (path === '/sessions/upload' && ++uploads === 3) return json({ error: 'ERR_CONFLICT: try again' }, 409)
      return null
    })
    expect(message).toMatch(/upload after the delete not refused with ERR_RECORD_DELETED/)
  })

  it('7c: a listing that still lists the deleted record as a record, or leaves it out of deleted', async () => {
    const asRecord = await failureWith((method, path) => {
      if (path === '/sessions/list' && ++lists === 2) return json({ sessions: [{ id: SESSION }], deleted: [] })
      return null
    })
    expect(asRecord).toMatch(/list still returns the deleted session as a record/)
    lists = 0
    uploads = 0
    fake.rows.clear()
    fake.users.push({ username: SUB, sub: SUB })
    const unnamed = await failureWith((method, path) => {
      if (path === '/sessions/list' && ++lists === 2) return json({ sessions: [] })
      return null
    })
    expect(unnamed).toMatch(/list does not name the deleted session in deleted/)
  })

  it('7d: a presign after the delete that hands out a URL', async () => {
    const message = await failureWith((method, path) => {
      if (path === '/photos/presign' && ++presigns === 2) return json({ url: 'https://signed.test/put/x', key: 'x' })
      return null
    })
    expect(message).toMatch(/POST \/photos\/presign → 200 \(expected 409\)/)
  })

  it('7e: a materialize after the delete that serves a photo', async () => {
    const message = await failureWith((method, path) => {
      if (path === '/photos/materialize') return json({ data_url: 'data:image/jpeg;base64,AAAA' })
      return null
    })
    expect(message).toMatch(/materialize after the delete returned a photo/)
  })
})

describe('makeCallApi', () => {
  it('takes any 2xx without expect, exactly the expected status with it, and names both when they differ', async () => {
    const callApi = makeCallApi(API, async () => new Response('{"error":"ERR_RECORD_DELETED"}', { status: 409 }))
    await expect(callApi('POST', '/sessions/upload', {})).rejects.toThrow(
      'POST /sessions/upload → 409 (expected a 2xx): {"error":"ERR_RECORD_DELETED"}',
    )
    await expect(callApi('POST', '/sessions/upload', { expect: 409 })).resolves.toEqual({ error: 'ERR_RECORD_DELETED' })
    await expect(callApi('POST', '/sessions/upload', { expect: 410 })).rejects.toThrow('→ 409 (expected 410)')
    const ok = makeCallApi(API, async () => new Response('not json', { status: 200 }))
    await expect(ok('GET', '/x', {})).resolves.toBeNull()
  })

  it('sends the token as a bearer and a body as JSON', async () => {
    const seen = []
    const callApi = makeCallApi(API, async (url, init) => {
      seen.push({ url, init })
      return new Response('{}', { status: 200 })
    })
    await callApi('POST', '/sessions/delete', { token: 't0k', body: { session_id: SESSION } })
    expect(seen).toEqual([
      {
        url: `${API}/sessions/delete`,
        init: {
          method: 'POST',
          headers: { Authorization: 'Bearer t0k', 'Content-Type': 'application/json' },
          body: JSON.stringify({ session_id: SESSION }),
        },
      },
    ])
  })
})
