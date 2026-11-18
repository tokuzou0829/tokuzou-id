import { afterAll, beforeEach, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import { z } from 'zod'
import { createLocalJWKSet, jwtVerify, type JSONWebKeySet } from 'jose'
import { createTestDatabase, setTestRoles, testConfig } from './database'
import { handleApi } from '../src/server/api'
import { ManagementSchema } from '../src/lib/contracts'
import {
  applicationAllowedRole,
  applicationExposedRole,
  oauthAccessToken,
  oauthClient,
  oauthConsent,
  oauthRefreshToken,
  role,
  session,
  user,
  verification,
} from '../src/server/db/schema'

const database = await createTestDatabase()
const cookies = new Map<string, string>()
const mail: { text: string }[] = []
const callback = 'https://app.example.test/callback'
const verifier = 'application-role-pkce-verifier-with-at-least-forty-three-characters'
const challenge = Buffer.from(
  await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)),
).toString('base64url')
const ClientSchema = z.object({ clientId: z.string(), clientSecret: z.string() })
type Client = z.infer<typeof ClientSchema>
const TokensSchema = z.object({
  id_token: z.string(),
  access_token: z.string(),
  refresh_token: z.string().optional(),
})
const RedirectSchema = z.object({ url: z.string() })

const call = async (path: string, body?: unknown, customHeaders?: Record<string, string>) => {
  const form = body instanceof URLSearchParams
  const response = await handleApi(
    new Request(testConfig.AUTH_BASE_URL + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        origin: testConfig.AUTH_BASE_URL,
        cookie: [...cookies.values()].join('; '),
        'content-type': form ? 'application/x-www-form-urlencoded' : 'application/json',
        ...customHeaders,
      },
      ...(body === undefined ? {} : { body: form ? body.toString() : JSON.stringify(body) }),
    }),
    database.db,
    testConfig,
    async (message) => {
      mail.push(message)
    },
  )
  for (const cookie of response.headers.getSetCookie()) {
    const pair = cookie.split(';')[0]!
    cookies.set(pair.split('=')[0]!, pair)
  }
  return response
}
const create = async (
  settings: { allowedRoleIds?: string[] | null; exposedRoleIds?: string[] } = {},
) => {
  const response = await call('/api/admin/client', {
    name: 'Role RP',
    type: 'confidential',
    redirectUris: [callback],
    ...settings,
  })
  expect(response.status, await response.clone().text()).toBe(201)
  return ClientSchema.parse(await response.json())
}
const update = (client: Client, settings: Record<string, unknown>) =>
  call('/api/admin/client/update', {
    id: client.clientId,
    name: 'Role RP',
    redirectUris: [callback],
    disabled: false,
    ...settings,
  })
const authorization = (client: Client, scope = 'openid', claims?: unknown, prompt?: 'none') =>
  call(
    `/api/auth/oauth2/authorize?${new URLSearchParams({
      response_type: 'code',
      client_id: client.clientId,
      redirect_uri: callback,
      scope,
      code_challenge: challenge,
      code_challenge_method: 'S256',
      state: 'role-state',
      nonce: 'role-nonce',
      ...(prompt ? { prompt } : {}),
      ...(claims === undefined ? {} : { claims: JSON.stringify(claims) }),
    })}`,
  )
const codeFor = async (client: Client, scope = 'openid', claims?: unknown) => {
  const response = await authorization(client, scope, claims)
  expect(response.status, await response.clone().text()).toBe(302)
  const destination = new URL(response.headers.get('location')!, testConfig.AUTH_BASE_URL)
  const result =
    destination.pathname === '/consent'
      ? await call('/api/auth/oauth2/consent', {
          accept: true,
          oauth_query: destination.search.slice(1),
        })
      : null
  if (result) expect(result.status, await result.clone().text()).toBe(200)
  const target = result ? new URL(RedirectSchema.parse(await result.json()).url) : destination
  expect(target.searchParams.get('error')).toBeNull()
  expect(target.searchParams.get('state')).toBe('role-state')
  return z.string().parse(target.searchParams.get('code'))
}
const tokenRequest = (client: Client, body: URLSearchParams) =>
  call('/api/auth/oauth2/token', body, {
    authorization: `Basic ${Buffer.from(`${client.clientId}:${client.clientSecret}`).toString('base64')}`,
  })
const exchange = (client: Client, code: string) =>
  tokenRequest(
    client,
    new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      redirect_uri: callback,
      code_verifier: verifier,
    }),
  )
const grant = async (client: Client, scope = 'openid roles offline_access', claims?: unknown) => {
  const response = await exchange(client, await codeFor(client, scope, claims))
  expect(response.status, await response.clone().text()).toBe(200)
  return TokensSchema.parse(await response.json())
}
const payload = async (token: string, client: Client) => {
  const keys = (await (await call('/api/auth/jwks')).json()) as JSONWebKeySet
  return (
    await jwtVerify(token, createLocalJWKSet(keys), {
      issuer: testConfig.AUTH_BASE_URL,
      audience: client.clientId,
    })
  ).payload
}
const info = async (token: string) => {
  const response = await call('/api/auth/oauth2/userinfo', undefined, {
    authorization: `Bearer ${token}`,
  })
  expect(response.status, await response.clone().text()).toBe(200)
  return z.record(z.string(), z.unknown()).parse(await response.json())
}
const account = async () => (await database.db.select().from(user))[0]!

beforeEach(async () => {
  await database.reset()
  cookies.clear()
  mail.length = 0
  await call('/api/identity/start', { email: 'admin@example.test', purpose: 'register' })
  await call('/api/identity/verify', { otp: mail[0]!.text.match(/\d{6}/)![0] })
  const administrator = await account()
  await database.db
    .update(user)
    .set({ onboardingComplete: true })
    .where(eq(user.id, administrator.id))
  await setTestRoles(database.db, ['admin'], administrator.id)
  await database.db.update(session).set({ assurance: 'passkey', flowId: null })
  await database.db.insert(role).values([
    { id: 'member', name: 'メンバー', permissions: [] },
    { id: 'editor', name: '編集者', permissions: [] },
    { id: 'unused', name: '未使用', permissions: [] },
  ])
})
afterAll(async () => {
  await database.pg.close()
})

it('defaults to unrestricted access and no disclosure, and round-trips independent role settings', async () => {
  const client = await create()
  const overview = ManagementSchema.parse(await (await call('/api/admin/overview')).json())
  expect(overview.clients[0]).toMatchObject({ allowedRoleIds: null, exposedRoleIds: [] })
  expect(
    (
      await update(client, {
        allowedRoleIds: ['editor', 'member', 'member'],
        exposedRoleIds: ['admin', 'editor'],
      })
    ).status,
  ).toBe(200)
  const saved = ManagementSchema.parse(await (await call('/api/admin/overview')).json()).clients[0]!
  expect(saved.allowedRoleIds).toEqual(['editor', 'member'])
  expect(saved.exposedRoleIds).toEqual(['admin', 'editor'])
  const [registered] = await database.db.select().from(oauthClient)
  expect(registered!.scopes).toContain('roles')
  // An older client updating only the name must not silently remove restrictions.
  expect((await update(client, {})).status).toBe(200)
  expect(
    ManagementSchema.parse(await (await call('/api/admin/overview')).json()).clients[0],
  ).toMatchObject({
    allowedRoleIds: ['editor', 'member'],
    exposedRoleIds: ['admin', 'editor'],
  })
  expect((await update(client, { allowedRoleIds: null, exposedRoleIds: [] })).status).toBe(200)
  expect((await database.db.select().from(oauthClient))[0]!.scopes).not.toContain('roles')
})

it.each([
  { allowedRoleIds: [] },
  { allowedRoleIds: ['missing'] },
  { exposedRoleIds: ['missing'] },
  { exposedRoleIds: ['invalid.role'] },
  { exposedRoleIds: Array.from({ length: 51 }, (_, i) => `role${i}`) },
])('rejects invalid role settings without creating an application: %j', async (settings) => {
  const response = await call('/api/admin/client', {
    name: 'Invalid',
    type: 'confidential',
    redirectUris: [callback],
    ...settings,
  })
  expect(response.status).toBe(400)
  expect(await database.db.select().from(oauthClient)).toEqual([])
})

it('protects both kinds of referenced roles from deletion and cascades application deletion', async () => {
  const client = await create({ allowedRoleIds: ['editor'], exposedRoleIds: ['member'] })
  for (const id of ['editor', 'member']) {
    expect((await call('/api/admin/role/delete', { id })).status).toBe(409)
    await expect(database.db.delete(role).where(eq(role.id, id))).rejects.toThrow()
  }
  expect((await call('/api/admin/client/delete', { id: client.clientId })).status).toBe(200)
  expect(await database.db.select().from(applicationAllowedRole)).toEqual([])
  expect(await database.db.select().from(applicationExposedRole)).toEqual([])
  expect((await call('/api/admin/role/delete', { id: 'editor' })).status).toBe(200)
})

it('applies OR membership without an administrator bypass or a roles scope requirement', async () => {
  const client = await create({ allowedRoleIds: ['member', 'editor'] })
  const denied = await authorization(client)
  const page = new URL(denied.headers.get('location')!, testConfig.AUTH_BASE_URL)
  expect(page.origin).toBe(testConfig.AUTH_BASE_URL)
  expect(page.pathname).toBe('/access-denied')
  expect(page.searchParams.get('sig')).toBeTruthy()
  expect(page.searchParams.get('code')).toBeNull()
  const returned = await call('/api/auth/oauth2/consent', {
    accept: false,
    oauth_query: page.search.slice(1),
  })
  expect(returned.status).toBe(200)
  const target = new URL(RedirectSchema.parse(await returned.json()).url)
  expect(target.origin).toBe('https://app.example.test')
  expect(target.searchParams.get('error')).toBe('access_denied')
  expect(target.searchParams.get('state')).toBe('role-state')
  expect(target.searchParams.get('iss')).toBe(testConfig.AUTH_BASE_URL)
  expect(target.searchParams.get('code')).toBeNull()
  expect(await database.db.select().from(oauthConsent)).toEqual([])
  expect(await database.db.select().from(oauthAccessToken)).toEqual([])
  expect(await database.db.select().from(oauthRefreshToken)).toEqual([])
  await setTestRoles(database.db, ['editor'], (await account()).id)
  const tokens = await grant(client, 'openid')
  expect((await payload(tokens.id_token, client)).sub).toBe((await account()).id)
})

it('returns access_denied directly for silent authorization without showing a page', async () => {
  const client = await create({ allowedRoleIds: ['editor'] })
  const response = await authorization(client, 'openid', undefined, 'none')
  const target = new URL(response.headers.get('location')!, testConfig.AUTH_BASE_URL)
  expect(response.status).toBe(302)
  expect(target.origin).toBe('https://app.example.test')
  expect(target.searchParams.get('error')).toBe('access_denied')
  expect(target.searchParams.get('state')).toBe('role-state')
  expect(target.searchParams.get('code')).toBeNull()
  expect(await database.db.select().from(oauthConsent)).toEqual([])
})

it('validates the signed denial request and current callback registration before returning', async () => {
  const client = await create({ allowedRoleIds: ['editor'] })
  const response = await authorization(client)
  const page = new URL(response.headers.get('location')!, testConfig.AUTH_BASE_URL)
  for (const [field, value] of [
    ['redirect_uri', 'https://attacker.example/callback'],
    ['state', 'forged'],
  ]) {
    const forged = new URLSearchParams(page.search)
    forged.set(field!, value!)
    const rejected = await call('/api/auth/oauth2/consent', {
      accept: false,
      oauth_query: forged.toString(),
    })
    expect(rejected.status).toBe(400)
    expect(await rejected.json()).toMatchObject({ error: 'invalid_signature' })
  }
  const unsigned = new URLSearchParams(page.search)
  unsigned.delete('sig')
  expect(
    (await call('/api/auth/oauth2/consent', { accept: false, oauth_query: unsigned.toString() }))
      .status,
  ).toBe(400)
  expect(
    (await update(client, { redirectUris: ['https://new.example.test/callback'] })).status,
  ).toBe(200)
  const returned = await call('/api/auth/oauth2/consent', {
    accept: false,
    oauth_query: page.search.slice(1),
  })
  const destination = new URL(RedirectSchema.parse(await returned.json()).url)
  expect(destination.origin).toBe(testConfig.AUTH_BASE_URL)
  expect(destination.pathname).toBe('/api/auth/error')
  expect(await database.db.select().from(oauthConsent)).toEqual([])
})

it('does not redirect to an unregistered callback or show an authorization denial for an invalid request', async () => {
  const client = await create({ allowedRoleIds: ['editor'] })
  const response = await call(
    `/api/auth/oauth2/authorize?${new URLSearchParams({
      response_type: 'code',
      client_id: client.clientId,
      redirect_uri: 'https://attacker.example/callback',
      scope: 'openid',
      code_challenge: challenge,
      code_challenge_method: 'S256',
      state: 'role-state',
    })}`,
  )
  const destination = new URL(response.headers.get('location')!, testConfig.AUTH_BASE_URL)
  expect(destination.origin).toBe(testConfig.AUTH_BASE_URL)
  expect(destination.pathname).toBe('/api/auth/error')
  expect(await database.db.select().from(oauthAccessToken)).toEqual([])
})

it('returns true and false only for exposed roles, independently for each client', async () => {
  const first = await create({ exposedRoleIds: ['member', 'editor'] })
  const second = await create({ exposedRoleIds: ['admin'] })
  await setTestRoles(database.db, ['member'], (await account()).id)
  const tokens = await grant(first)
  for (const claims of [await payload(tokens.id_token, first), await info(tokens.access_token)]) {
    expect(claims).toMatchObject({ 'role.member': true, 'role.editor': false })
    expect(claims).not.toHaveProperty('role.admin')
    expect(claims).not.toHaveProperty('role.unused')
    expect(claims).not.toHaveProperty('role')
    expect(claims['role.member']).toBe(true)
  }
  const other = await grant(second)
  expect(await payload(other.id_token, second)).toMatchObject({ 'role.admin': false })
  expect(await info(other.access_token)).not.toHaveProperty('role.member')
})

it('does not disclose roles without the scope, even through individual claim requests', async () => {
  const client = await create({ exposedRoleIds: ['admin', 'editor'] })
  const tokens = await grant(client, 'openid', {
    id_token: { 'role.admin': null },
    userinfo: { 'role.editor': { essential: true } },
  })
  for (const claims of [await payload(tokens.id_token, client), await info(tokens.access_token)])
    expect(Object.keys(claims).filter((name) => name.startsWith('role.'))).toEqual([])
  const scoped = await grant(client)
  expect(await payload(scoped.id_token, client)).toMatchObject({
    'role.admin': true,
    'role.editor': false,
  })
})

it('re-derives membership at UserInfo and refresh, and removes claims when refresh narrows the scope', async () => {
  const client = await create({ exposedRoleIds: ['admin', 'editor'] })
  const tokens = await grant(client)
  await setTestRoles(database.db, ['editor'], (await account()).id)
  expect(await info(tokens.access_token)).toMatchObject({
    'role.admin': false,
    'role.editor': true,
  })
  const refreshed = await tokenRequest(
    client,
    new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: tokens.refresh_token!,
    }),
  )
  expect(refreshed.status, await refreshed.clone().text()).toBe(200)
  const next = TokensSchema.parse(await refreshed.json())
  expect(await payload(next.id_token, client)).toMatchObject({
    'role.admin': false,
    'role.editor': true,
  })
  const narrowed = await tokenRequest(
    client,
    new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: next.refresh_token!,
      scope: 'openid',
    }),
  )
  expect(narrowed.status, await narrowed.clone().text()).toBe(200)
  const final = TokensSchema.parse(await narrowed.json())
  for (const claims of [await payload(final.id_token, client), await info(final.access_token)])
    expect(Object.keys(claims).filter((name) => name.startsWith('role.'))).toEqual([])
})

it('rejects stale consent and signed continuation when the user loses an allowed role', async () => {
  const client = await create({ allowedRoleIds: ['admin'] })
  const response = await authorization(client)
  const pending = new URL(response.headers.get('location')!, testConfig.AUTH_BASE_URL)
  expect(pending.pathname).toBe('/consent')
  await setTestRoles(database.db, ['user'], (await account()).id)
  const consent = await call('/api/auth/oauth2/consent', {
    accept: true,
    oauth_query: pending.search.slice(1),
  })
  const denied = new URL(RedirectSchema.parse(await consent.json()).url, testConfig.AUTH_BASE_URL)
  expect(denied.pathname).toBe('/access-denied')
  expect(await database.db.select().from(oauthConsent)).toEqual([])
  const continuation = await call('/api/auth/oauth2/continue', {
    postLogin: true,
    oauth_query: pending.search.slice(1),
  })
  expect(
    new URL(RedirectSchema.parse(await continuation.json()).url, testConfig.AUTH_BASE_URL).pathname,
  ).toBe('/access-denied')
  const returned = await call('/api/auth/oauth2/consent', {
    accept: false,
    oauth_query: denied.search.slice(1),
  })
  const callback = new URL(RedirectSchema.parse(await returned.json()).url)
  expect(callback.searchParams.get('error')).toBe('access_denied')
  expect(callback.searchParams.get('state')).toBe('role-state')
})

it('rechecks role restrictions at code exchange and refresh even when roles/openid are omitted', async () => {
  const client = await create({ allowedRoleIds: ['admin'], exposedRoleIds: ['admin'] })
  const tokens = await grant(client)
  const code = await codeFor(client, 'openid')
  await setTestRoles(database.db, ['user'], (await account()).id)
  const rejected = await exchange(client, code)
  expect(rejected.status).toBe(400)
  expect(await rejected.json()).toMatchObject({ error: 'invalid_grant' })
  const refresh = await tokenRequest(
    client,
    new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: tokens.refresh_token!,
      scope: 'offline_access',
    }),
  )
  expect(refresh.status).toBe(400)
  expect(await refresh.json()).toMatchObject({ error: 'invalid_grant' })
  expect(
    (
      await call('/api/auth/oauth2/userinfo', undefined, {
        authorization: `Bearer ${tokens.access_token}`,
      })
    ).status,
  ).toBe(401)
})

it('revokes only the changed client grants and unused codes while preserving unrelated verification rows', async () => {
  const first = await create({ exposedRoleIds: ['admin'] })
  const second = await create({ exposedRoleIds: ['editor'] })
  const firstTokens = await grant(first)
  const secondTokens = await grant(second)
  const staleCode = await codeFor(first)
  const otherCode = await codeFor(second)
  await database.db.insert(verification).values({
    id: 'unrelated-otp',
    identifier: 'unrelated',
    value: 'not-json',
    expiresAt: new Date(Date.now() + 60_000),
    createdAt: new Date(),
    updatedAt: new Date(),
  })
  expect((await update(first, { exposedRoleIds: ['member'] })).status).toBe(200)
  for (const table of [oauthAccessToken, oauthRefreshToken, oauthConsent])
    expect(
      await database.db.select().from(table).where(eq(table.clientId, first.clientId)),
    ).toEqual([])
  expect(
    await database.db.select().from(verification).where(eq(verification.id, 'unrelated-otp')),
  ).toHaveLength(1)
  expect((await exchange(first, staleCode)).status).toBe(400)
  expect((await exchange(second, otherCode)).status).toBe(200)
  expect(
    (
      await tokenRequest(
        first,
        new URLSearchParams({
          grant_type: 'refresh_token',
          refresh_token: firstTokens.refresh_token!,
        }),
      )
    ).status,
  ).toBe(400)
  expect(
    (
      await call('/api/auth/oauth2/userinfo', undefined, {
        authorization: `Bearer ${firstTokens.access_token}`,
      })
    ).status,
  ).toBe(401)
  expect(await info(secondTokens.access_token)).toMatchObject({ 'role.editor': false })
  const fresh = await authorization(first, 'openid roles')
  expect(new URL(fresh.headers.get('location')!, testConfig.AUTH_BASE_URL).pathname).toBe(
    '/consent',
  )
})
