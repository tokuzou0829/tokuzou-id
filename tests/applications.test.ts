import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import { createTestDatabase, testConfig, setTestRoles } from './database'
import { handleApi } from '../src/server/api'
import {
  applicationOwner,
  identitySettings,
  oauthClient,
  role,
  session,
  user,
} from '../src/server/db/schema'

let database: Awaited<ReturnType<typeof createTestDatabase>>
let cookies = new Map<string, string>()
let messages: { text: string }[] = []
const call = async (path: string, body?: unknown) => {
  const response = await handleApi(
    new Request(testConfig.AUTH_BASE_URL + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        origin: testConfig.AUTH_BASE_URL,
        cookie: [...cookies.values()].join('; '),
        'content-type': 'application/json',
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }),
    database.db,
    testConfig,
    async (mail) => {
      messages.push(mail)
    },
  )
  for (const cookie of response.headers.getSetCookie()) {
    const pair = cookie.split(';')[0]!
    cookies.set(pair.split('=')[0]!, pair)
  }
  return response
}
const actAs = async (id: string, roleId: string) => {
  await database.db
    .insert(user)
    .values({
      id,
      name: id,
      email: `${id}@example.test`,
      role: roleId,
      emailVerified: true,
      onboardingComplete: true,
    })
    .onConflictDoNothing()
  await setTestRoles(database.db, [roleId], id)
  await database.db.update(session).set({ userId: id })
}
const create = async (name = 'Application') => {
  const response = await call('/api/admin/client', {
    name,
    type: 'confidential',
    redirectUris: ['https://app.example.test/callback'],
  })
  expect(response.status, await response.clone().text()).toBe(201)
  return (await response.json()) as { clientId: string; clientSecret: string }
}
const update = (id: string) =>
  call('/api/admin/client/update', {
    id,
    name: 'Renamed',
    redirectUris: ['https://app.example.test/new'],
    postLogoutRedirectUris: [],
    disabled: false,
  })

beforeAll(async () => {
  database = await createTestDatabase()
})
beforeEach(async () => {
  await database.reset()
  cookies = new Map()
  messages = []
  await call('/api/identity/start', { email: 'admin@example.test', purpose: 'register' })
  await call('/api/identity/verify', { otp: messages[0]!.text.match(/\d{6}/)![0] })
  const [account] = await database.db.select().from(user)
  await database.db
    .update(user)
    .set({ onboardingComplete: true, role: 'admin' })
    .where(eq(user.id, account!.id))
  await setTestRoles(database.db, ['admin'], account!.id)
  await database.db.update(session).set({ assurance: 'passkey', flowId: null })
  await database.db.update(identitySettings).set({ bootstrapAdminId: account!.id })
  await database.db.insert(role).values([
    { id: 'creator', name: 'Creator', permissions: ['applications:create'] },
    { id: 'reader', name: 'Reader', permissions: ['applications:read_all'] },
    { id: 'manager', name: 'Manager', permissions: ['applications:manage_all'] },
  ])
})
afterAll(async () => {
  await database.pg.close()
})

it('records creators and restricts creators to their own applications in both API surfaces', async () => {
  const foreign = await create('Foreign')
  await actAs('alice', 'creator')
  const own = await create('Owned')
  expect(
    await database.db
      .select()
      .from(applicationOwner)
      .where(eq(applicationOwner.clientId, own.clientId)),
  ).toMatchObject([{ createdBy: 'alice' }])
  const overview = await call('/api/admin/overview')
  expect(await overview.json()).toMatchObject({
    clients: [{ clientId: own.clientId, createdBy: 'alice' }],
    counts: { clients: 1 },
  })
  expect((await call(`/api/auth/oauth2/get-client?client_id=${own.clientId}`)).status).toBe(200)
  expect((await call(`/api/auth/oauth2/get-client?client_id=${foreign.clientId}`)).status).toBe(401)
  expect((await call('/api/auth/oauth2/get-clients')).status).toBe(401)
  expect((await update(foreign.clientId)).status).toBe(403)
  expect((await call('/api/admin/client/rotate', { id: foreign.clientId })).status).toBe(403)
  expect((await call('/api/admin/client/delete', { id: foreign.clientId })).status).toBe(403)
  for (const path of [
    '/api/auth/oauth2/update-client',
    '/api/auth/oauth2/client/rotate-secret',
    '/api/auth/oauth2/delete-client',
  ]) {
    expect(
      (await call(path, { client_id: foreign.clientId, update: { client_name: 'Escape' } })).status,
    ).toBe(401)
  }
  expect(
    (
      await call('/api/admin/client', {
        name: 'Forged',
        type: 'public',
        redirectUris: ['https://app.example.test/callback'],
        createdBy: 'other',
      })
    ).status,
  ).toBe(400)
  expect(
    (
      await call('/api/auth/oauth2/create-client', {
        client_name: 'Bypass',
        redirect_uris: ['https://app.example.test/callback'],
      })
    ).status,
  ).toBe(404)
  expect((await update(own.clientId)).status).toBe(200)
  expect((await call('/api/admin/client/rotate', { id: own.clientId })).status).toBe(200)
  expect((await call('/api/admin/client/delete', { id: own.clientId })).status).toBe(200)
  expect(
    await database.db
      .select()
      .from(applicationOwner)
      .where(eq(applicationOwner.clientId, own.clientId)),
  ).toHaveLength(0)
  expect(
    await database.db.select().from(oauthClient).where(eq(oauthClient.clientId, foreign.clientId)),
  ).toHaveLength(1)
})

it('permits global read-only access without creation, mutation, or secret disclosure', async () => {
  const foreign = await create('Foreign')
  await actAs('reader', 'reader')
  const overview = await call('/api/admin/overview')
  const text = await overview.text()
  expect(text).toContain(foreign.clientId)
  expect(text).not.toContain(foreign.clientSecret)
  const listed = await call('/api/auth/oauth2/get-clients')
  expect(listed.status).toBe(200)
  expect(await listed.text()).not.toContain(foreign.clientSecret)
  expect(
    (
      await call('/api/admin/client', {
        name: 'Denied',
        type: 'public',
        redirectUris: ['https://app.example.test/cb'],
      })
    ).status,
  ).toBe(403)
  expect((await update(foreign.clientId)).status).toBe(403)
  expect((await call('/api/admin/client/rotate', { id: foreign.clientId })).status).toBe(403)
  expect((await call('/api/admin/client/delete', { id: foreign.clientId })).status).toBe(403)
  expect(
    (
      await call('/api/auth/oauth2/update-client', {
        client_id: foreign.clientId,
        update: { client_name: 'Denied' },
      })
    ).status,
  ).toBe(401)
})

it('allows global managers to manage other creators while keeping creation a separate permission', async () => {
  const foreign = await create('Foreign')
  const [owner] = await database.db
    .select()
    .from(applicationOwner)
    .where(eq(applicationOwner.clientId, foreign.clientId))
  await actAs('manager', 'manager')
  expect(
    (
      await call('/api/admin/client', {
        name: 'Denied',
        type: 'public',
        redirectUris: ['https://app.example.test/cb'],
      })
    ).status,
  ).toBe(403)
  expect((await update(foreign.clientId)).status).toBe(200)
  expect(
    (
      await call('/api/auth/oauth2/update-client', {
        client_id: foreign.clientId,
        update: { client_name: 'Managed' },
      })
    ).status,
  ).toBe(200)
  expect((await call('/api/admin/client/rotate', { id: foreign.clientId })).status).toBe(200)
  expect(
    (
      await database.db
        .select()
        .from(applicationOwner)
        .where(eq(applicationOwner.clientId, foreign.clientId))
    )[0]!.createdBy,
  ).toBe(owner!.createdBy)
  expect((await call('/api/admin/client/delete', { id: foreign.clientId })).status).toBe(200)
})
