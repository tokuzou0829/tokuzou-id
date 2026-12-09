import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { and, eq } from 'drizzle-orm'
import { createTestDatabase, testConfig, setTestRoles } from './database'
import { handleApi } from '../src/server/api'
import {
  identityFlow,
  identitySettings,
  invitation,
  oauthAccessToken,
  oauthClient,
  oauthRefreshToken,
  passkey,
  session,
  user,
  verification,
  account,
  applicationOwner,
  auditEvent,
  invitationRedemption,
  oauthConsent,
  role,
  userRole,
} from '../src/server/db/schema'
import { createLocalJWKSet, jwtVerify, type JSONWebKeySet } from 'jose'

type TestDatabase = Awaited<ReturnType<typeof createTestDatabase>>
let database: TestDatabase
let cookies = new Map<string, string>()
let mailbox: { to: string; text: string }[] = []

const request = async (
  path: string,
  body?: unknown,
  method?: string,
  customHeaders?: HeadersInit,
) => {
  const headers = new Headers({
    origin: testConfig.AUTH_BASE_URL,
    cookie: [...cookies.values()].join('; '),
    ...customHeaders,
  })
  if (body !== undefined && !(body instanceof URLSearchParams))
    headers.set('content-type', 'application/json')
  if (body instanceof URLSearchParams)
    headers.set('content-type', 'application/x-www-form-urlencoded')
  const response = await handleApi(
    new Request(`${testConfig.AUTH_BASE_URL}${path}`, {
      method: method ?? (body === undefined ? 'GET' : 'POST'),
      headers,
      ...(body === undefined
        ? {}
        : { body: body instanceof URLSearchParams ? body.toString() : JSON.stringify(body) }),
    }),
    database.db,
    testConfig,
    async (mail) => {
      mailbox.push(mail)
    },
  )
  for (const cookie of response.headers.getSetCookie()) {
    const pair = cookie.split(';')[0]!
    cookies.set(pair.split('=')[0]!, pair)
  }
  return response
}
const begin = async (
  email = 'admin@example.test',
  purpose: 'register' | 'recover' = 'register',
) => {
  const sent = await request('/api/identity/start', { email, purpose })
  expect(sent.status).toBe(200)
  expect(await sent.json()).toMatchObject({ next: 'otp' })
  const otp = mailbox.at(-1)?.text.match(/\d{6}/)?.[0]
  expect(otp).toBeTruthy()
  const verified = await request('/api/identity/verify', { otp })
  expect(verified.status, await verified.clone().text()).toBe(200)
  return { otp }
}
const trustedAdmin = async () => {
  await begin()
  const [account] = await database.db.select().from(user)
  await database.db
    .update(user)
    .set({ onboardingComplete: true, role: 'admin' })
    .where(eq(user.id, account!.id))
  await setTestRoles(database.db, ['admin'], account!.id)
  await database.db
    .update(session)
    .set({ assurance: 'passkey', flowId: null })
    .where(eq(session.userId, account!.id))
  await database.db
    .update(identitySettings)
    .set({ bootstrapAdminId: account!.id })
    .where(eq(identitySettings.id, 'default'))
  return account!
}
const putKey = async (userId: string, id: string) =>
  database.db.insert(passkey).values({
    id,
    userId,
    name: id,
    credentialID: id,
    publicKey: 'fixture-public-key',
    counter: 0,
    deviceType: 'singleDevice',
    backedUp: false,
    createdAt: new Date(),
  })

beforeAll(async () => {
  database = await createTestDatabase()
})
beforeEach(async () => {
  await database.reset()
  cookies = new Map()
  mailbox = []
})
afterAll(async () => {
  await database.pg.close()
})

describe('email code login', () => {
  const email = 'admin@example.test'
  const start = (purpose: 'login' | 'recover' = 'login') =>
    request('/api/identity/start', { email, purpose })
  const verify = (otp: string) => request('/api/identity/verify', { otp, purpose: 'login' })
  const latestCode = () => mailbox.at(-1)!.text.match(/\d{6}/)![0]!
  const allowResend = () => database.pg.exec('TRUNCATE identity_rate_limit')
  const createAccount = async () => {
    const account = await trustedAdmin()
    cookies.clear()
    await allowResend()
    return account
  }

  it('issues a seven-day personal session to an admin and requires passkey sign-in for management', async () => {
    const account = await createAccount()
    await putKey(account.id, 'personal-key')
    const [other] = await database.db.select().from(session)
    await database.db
      .insert(oauthClient)
      .values({ id: 'rp', clientId: 'rp', redirectUris: ['https://example.test/callback'] })
    await database.db.insert(oauthConsent).values({
      id: 'old-consent',
      clientId: 'rp',
      userId: account.id,
      scopes: ['openid'],
      createdAt: new Date(),
      updatedAt: new Date(),
    })
    expect((await start()).status).toBe(200)
    const flowCookie = cookies.get('identity_flow')!
    const code = latestCode()
    const invalidAuthorization = await request('/api/identity/verify', {
      otp: code,
      purpose: 'login',
      oauth_query: 'sig=invalid',
    })
    expect(invalidAuthorization.status).toBe(400)
    expect(await invalidAuthorization.json()).toMatchObject({
      message: expect.stringContaining('連携アプリから'),
    })
    expect(await (await verify(code)).json()).toEqual({ ok: true })
    expect(await (await request('/api/me')).json()).toMatchObject({
      user: { roleIds: ['admin'] },
      session: { assurance: 'email-otp' },
      permissions: [],
      enrollment: null,
    })
    const [signedIn] = await database.db
      .select()
      .from(session)
      .where(eq(session.assurance, 'email-otp'))
    expect(signedIn!.flowId).toBeNull()
    expect(
      (signedIn!.expiresAt.getTime() - signedIn!.createdAt.getTime()) / 86_400_000,
    ).toBeCloseTo(7)
    expect((await request('/api/account/profile', { name: 'Updated' })).status).toBe(200)
    expect((await request('/api/account/session/revoke', { id: other!.id })).status).toBe(200)
    expect((await request('/api/account/consent/revoke', { id: 'old-consent' })).status).toBe(200)
    for (const [path, body] of [
      ['/api/admin/overview', undefined],
      ['/api/admin/settings', { registrationMode: 'public' }],
      ['/api/auth/passkey/generate-register-options', undefined],
      ['/api/auth/passkey/update-passkey', { id: 'personal-key', name: 'Updated' }],
      ['/api/account/passkey/delete', { id: 'personal-key' }],
      ['/api/account/delete', {}],
    ] as const)
      expect((await request(path, body)).status, path).toBe(403)
    cookies.set('identity_flow', flowCookie)
    expect((await verify(code)).status).toBe(400)
    expect(
      (await database.db.select().from(identityFlow).where(eq(identityFlow.purpose, 'login')))[0]
        ?.consumedAt,
    ).toBeInstanceOf(Date)
  })

  it('shows the same send result for unknown, unfinished and suspended accounts', async () => {
    await database.db.insert(user).values([
      { id: 'unfinished', name: 'Pending', email: 'pending@example.test' },
      {
        id: 'banned',
        name: 'Banned',
        email: 'banned@example.test',
        onboardingComplete: true,
        banned: true,
      },
    ])
    for (const address of ['unknown@example.test', 'pending@example.test', 'banned@example.test']) {
      const response = await request('/api/identity/start', { email: address, purpose: 'login' })
      expect(await response.json()).toEqual({ ok: true, next: 'otp' })
      expect(response.headers.get('set-cookie')).toMatch(/identity_flow=[0-9a-f]{64};/)
      expect((await verify('000000')).status).toBe(400)
    }
    expect(mailbox).toHaveLength(0)
    expect(await database.db.select().from(session)).toHaveLength(0)
    expect(await database.db.select().from(user)).toHaveLength(2)
  })

  it('binds login codes to the issuing flow and rejects a login code in recovery', async () => {
    await createAccount()
    await start('recover')
    const recovery = cookies.get('identity_flow')!
    await allowResend()
    await start()
    const oldLogin = cookies.get('identity_flow')!
    expect((await start()).status).toBe(429)
    await allowResend()
    await start()
    const latestLogin = cookies.get('identity_flow')!
    const code = latestCode()
    cookies.set('identity_flow', recovery)
    expect((await request('/api/identity/verify', { otp: code, purpose: 'recover' })).status).toBe(
      400,
    )
    cookies.set('identity_flow', oldLogin)
    expect((await verify(code)).status).toBe(400)
    cookies.set('identity_flow', latestLogin)
    expect((await verify(code)).status).toBe(200)
  })

  it('expires login codes, limits guesses and rechecks eligibility before issuing the session', async () => {
    const account = await createAccount()
    await start()
    await database.db.update(verification).set({ expiresAt: new Date(Date.now() - 1) })
    expect((await verify(latestCode())).status).toBe(400)
    await allowResend()
    await start()
    const code = latestCode()
    const wrong = code === '000000' ? '000001' : '000000'
    for (let attempt = 0; attempt < 3; attempt++) expect((await verify(wrong)).status).toBe(400)
    expect((await verify(code)).status).toBe(400)
    await allowResend()
    await start()
    await database.db.update(user).set({ banned: true }).where(eq(user.id, account.id))
    expect((await verify(latestCode())).status).toBe(403)
    expect(
      await database.db.select().from(session).where(eq(session.assurance, 'email-otp')),
    ).toHaveLength(0)
  })
})

describe('registration and recovery boundaries', () => {
  it('defaults to invite-only and does not send OTP to an uninvited email', async () => {
    expect(await (await request('/api/status')).json()).toMatchObject({
      registrationMode: 'invite',
    })
    const response = await request('/api/identity/start', {
      email: 'unknown@example.test',
      purpose: 'register',
    })
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ next: 'invite' })
    expect(mailbox).toHaveLength(0)
    expect(await database.db.select().from(user)).toHaveLength(0)
  })
  it('issues only a restricted session after OTP; raw OTP login is disabled', async () => {
    await begin()
    expect(await (await request('/api/me')).json()).toMatchObject({
      session: { assurance: 'setup' },
      enrollment: { purpose: 'register', passkeyRegistered: false },
    })
    expect((await request('/api/identity/finish', { name: 'Too early' })).status).toBe(409)
    expect((await request('/api/admin/overview')).status).toBe(403)
    expect((await request('/api/account/profile', { name: 'escape' })).status).toBe(403)
    expect((await request('/api/auth/update-user', { name: 'escape' })).status).toBe(403)
    expect(
      (await request('/api/auth/sign-in/email-otp', { email: 'admin@example.test', otp: '000000' }))
        .status,
    ).toBe(404)
    expect((await request('/api/auth/admin/set-role', { userId: 'x', role: 'admin' })).status).toBe(
      404,
    )
    expect((await request('/api/auth/passkey/delete-passkey', { id: 'x' })).status).toBe(404)
  })
  it('rejects OTP reuse and limits repeated sends', async () => {
    const { otp } = await begin()
    expect((await request('/api/identity/verify', { otp })).status).toBe(400)
    expect(
      (await request('/api/identity/start', { email: 'admin@example.test', purpose: 'register' }))
        .status,
    ).toBe(429)
  })
  it('expires OTPs and locks them after three incorrect attempts', async () => {
    await request('/api/identity/start', { email: 'admin@example.test', purpose: 'register' })
    const otp = mailbox.at(-1)!.text.match(/\d{6}/)![0]!
    const wrong = otp === '000000' ? '000001' : '000000'
    for (const attempt of [1, 2, 3])
      expect(
        (await request('/api/identity/verify', { otp: wrong })).status,
        `attempt ${attempt}`,
      ).toBe(400)
    expect((await request('/api/identity/verify', { otp })).status).toBe(403)
    await database.reset()
    cookies.clear()
    mailbox = []
    await request('/api/identity/start', { email: 'admin@example.test', purpose: 'register' })
    const expired = mailbox.at(-1)!.text.match(/\d{6}/)![0]!
    await database.db.update(verification).set({ expiresAt: new Date(Date.now() - 1) })
    expect((await request('/api/identity/verify', { otp: expired })).status).toBe(400)
  })
  it('does not extend setup sessions when they are inspected', async () => {
    await begin()
    await request('/api/me')
    const [setup] = await database.db.select().from(session)
    expect(setup!.expiresAt.getTime() - setup!.createdAt.getTime()).toBeLessThanOrEqual(601_000)
  })
  it('rechecks invitation policy when registration is finalized', async () => {
    await request('/api/status')
    await database.db.update(identitySettings).set({ registrationMode: 'public' })
    await begin('member@example.test')
    const [account] = await database.db.select().from(user)
    const [flow] = await database.db.select().from(identityFlow)
    await putKey(account!.id, 'new-key')
    await database.db
      .update(identityFlow)
      .set({ credentialId: 'new-key' })
      .where(eq(identityFlow.id, flow!.id))
    await database.db.update(identitySettings).set({ registrationMode: 'invite' })
    expect((await request('/api/identity/finish', { name: 'Member' })).status).toBe(403)
    expect((await database.db.select().from(user))[0]!.onboardingComplete).toBe(false)
  })
  it('bootstraps the designated admin once and removes setup sessions', async () => {
    await begin()
    const [account] = await database.db.select().from(user)
    await putKey(account!.id, 'new-key')
    await database.db.update(identityFlow).set({ credentialId: 'new-key' })
    expect(await (await request('/api/me')).json()).toMatchObject({
      enrollment: { purpose: 'register', passkeyRegistered: true },
    })
    expect((await request('/api/identity/finish', { name: '管理者' })).status).toBe(200)
    expect((await database.db.select().from(user))[0]).toMatchObject({
      role: 'admin',
      onboardingComplete: true,
      name: '管理者',
    })
    expect((await database.db.select().from(identitySettings))[0]!.bootstrapAdminId).toBe(
      account!.id,
    )
    expect((await request('/api/me')).status).toBe(401)
    expect((await request('/api/identity/finish', { name: 'again' })).status).toBe(401)
  })
  it('finalizes simultaneous registrations only once', async () => {
    await begin()
    const [account] = await database.db.select().from(user)
    await putKey(account!.id, 'new-key')
    await database.db.update(identityFlow).set({ credentialId: 'new-key' })
    const responses = await Promise.all([
      request('/api/identity/finish', { name: 'Admin' }),
      request('/api/identity/finish', { name: 'Admin' }),
    ])
    expect(responses.filter((response) => response.status === 200)).toHaveLength(1)
    expect(
      (await database.db.select().from(user)).filter((account) => account.role === 'admin'),
    ).toHaveLength(1)
  })
  it('replaces old credentials and invalidates sessions and OAuth tokens after recovery', async () => {
    const account = await trustedAdmin()
    await putKey(account.id, 'old-key')
    await database.db
      .insert(oauthClient)
      .values({ id: 'app', clientId: 'app', redirectUris: ['https://example.com/callback'] })
    await database.db.insert(oauthRefreshToken).values({
      id: 'refresh',
      token: 'hash',
      clientId: 'app',
      userId: account.id,
      scopes: ['openid'],
      createdAt: new Date(),
      expiresAt: new Date(Date.now() + 3600_000),
    })
    await database.db.insert(oauthAccessToken).values({
      id: 'access',
      token: 'access-hash',
      clientId: 'app',
      userId: account.id,
      scopes: ['openid'],
      createdAt: new Date(),
      expiresAt: new Date(Date.now() + 3600_000),
    })
    // Reset only the send throttle to model a later recovery request.
    await database.pg.exec('TRUNCATE identity_rate_limit')
    await begin(account.email, 'recover')
    await putKey(account.id, 'replacement-key')
    await database.db
      .update(identityFlow)
      .set({ credentialId: 'replacement-key' })
      .where(eq(identityFlow.purpose, 'recover'))
    expect((await request('/api/identity/finish', { name: 'ignored' })).status).toBe(200)
    expect((await database.db.select().from(passkey)).map((key) => key.id)).toEqual([
      'replacement-key',
    ])
    expect(await database.db.select().from(session)).toHaveLength(0)
    expect(await database.db.select().from(oauthRefreshToken)).toHaveLength(0)
    expect(await database.db.select().from(oauthAccessToken)).toHaveLength(0)
  })
})

describe('administration', () => {
  it('sends invitations and consumes them only after registration is completed', async () => {
    await trustedAdmin()
    expect((await request('/api/admin/invite', { email: 'invited@example.test' })).status).toBe(200)
    expect(mailbox.at(-1)).toMatchObject({ to: 'invited@example.test' })
    await begin('invited@example.test')
    const [account] = await database.db
      .select()
      .from(user)
      .where(eq(user.email, 'invited@example.test'))
    await putKey(account!.id, 'invited-key')
    await database.db
      .update(identityFlow)
      .set({ credentialId: 'invited-key' })
      .where(eq(identityFlow.email, account!.email))
    expect((await request('/api/identity/finish', { name: 'Invited' })).status).toBe(200)
    expect((await database.db.select().from(invitation))[0]!.acceptedAt).toBeInstanceOf(Date)
    expect((await database.db.select().from(user).where(eq(user.id, account!.id)))[0]!.role).toBe(
      'user',
    )
  })
  it('does not send registration OTPs for revoked invitations', async () => {
    await trustedAdmin()
    await request('/api/admin/invite', { email: 'revoked@example.test' })
    const [invite] = await database.db.select().from(invitation)
    expect((await request('/api/admin/invite/revoke', { id: invite!.id })).status).toBe(200)
    const sent = mailbox.length
    expect(
      await (
        await request('/api/identity/start', { email: invite!.email, purpose: 'register' })
      ).json(),
    ).toMatchObject({ next: 'invite' })
    expect(mailbox).toHaveLength(sent)
  })
  it('shares client ownership between admins and supports edit, disable, secret rotation and deletion', async () => {
    await trustedAdmin()
    const created = await request('/api/admin/client', {
      name: 'Shared',
      type: 'confidential',
      redirectUris: ['https://app.example/cb'],
      postLogoutRedirectUris: ['https://app.example/'],
    })
    const client = (await created.json()) as { clientId: string; clientSecret: string }
    expect(created.status).toBe(201)
    await database.db.insert(user).values({
      id: 'other-admin',
      email: 'other@example.test',
      name: 'Other',
      role: 'admin',
      emailVerified: true,
      onboardingComplete: true,
    })
    await setTestRoles(database.db, ['admin'], 'other-admin')
    await database.db.update(session).set({ userId: 'other-admin' })
    const overview = await request('/api/admin/overview')
    expect(await overview.clone().text()).not.toContain(client.clientSecret)
    const edited = await request('/api/admin/client/update', {
      id: client.clientId,
      name: 'Renamed',
      redirectUris: ['https://app.example/new-cb'],
      postLogoutRedirectUris: [],
      disabled: true,
    })
    expect(edited.status, await edited.clone().text()).toBe(200)
    expect((await database.db.select().from(oauthClient))[0]).toMatchObject({
      disabled: true,
      name: 'Renamed',
      postLogoutRedirectUris: [],
    })
    const rotated = await request('/api/admin/client/rotate', { id: client.clientId })
    expect(rotated.status, await rotated.clone().text()).toBe(200)
    expect(((await rotated.json()) as { clientSecret: string }).clientSecret).not.toBe(
      client.clientSecret,
    )
    expect((await request('/api/admin/client/delete', { id: client.clientId })).status).toBe(200)
    expect(await database.db.select().from(oauthClient)).toHaveLength(0)
  })
  it('checks Origin and prevents removing the last administrator', async () => {
    const account = await trustedAdmin()
    expect(
      (
        await request('/api/admin/settings', { registrationMode: 'public' }, 'POST', {
          origin: 'https://evil.example',
        })
      ).status,
    ).toBe(403)
    expect(
      (await request('/api/admin/user', { id: account.id, roleIds: ['user'], banned: false }))
        .status,
    ).toBe(409)
    expect(
      (await request('/api/admin/user', { id: account.id, roleIds: ['admin'], banned: true }))
        .status,
    ).toBe(409)
    expect((await request('/api/admin/user/delete', { id: account.id })).status).toBe(409)
    expect((await request('/api/account/delete', {})).status).toBe(409)
    expect((await request('/api/admin/settings', { registrationMode: 'public' })).status).toBe(200)
    expect(await (await request('/api/status')).json()).toMatchObject({
      registrationMode: 'public',
    })
  })
  it('requires application creation permission even when registration is public', async () => {
    await trustedAdmin()
    await setTestRoles(database.db, ['user'])
    expect(
      (
        await request('/api/admin/client', {
          name: 'bad',
          type: 'public',
          redirectUris: ['https://app.example/cb'],
        })
      ).status,
    ).toBe(403)
    expect(
      (
        await request('/api/auth/oauth2/create-client', {
          client_name: 'bad',
          redirect_uris: ['https://app.example/cb'],
        })
      ).status,
    ).toBe(404)
  })
  it('does not permit deletion of the last passkey, including concurrent deletion', async () => {
    const account = await trustedAdmin()
    await putKey(account.id, 'first')
    expect((await request('/api/account/passkey/delete', { id: 'first' })).status).toBe(409)
    await putKey(account.id, 'second')
    const responses = await Promise.all([
      request('/api/account/passkey/delete', { id: 'first' }),
      request('/api/account/passkey/delete', { id: 'second' }),
    ])
    expect(responses.map((r) => r.status).sort()).toEqual([200, 409])
    expect(await database.db.select().from(passkey)).toHaveLength(1)
  })
})

describe('account deletion', () => {
  it.each(['self', 'administrator'] as const)(
    'deletes authentication data and pending flows via %s while preserving applications and invitation quota',
    async (actor) => {
      const admin = await trustedAdmin()
      const [adminSession] = await database.db.select().from(session)
      await database.db.insert(user).values({
        id: 'member',
        email: 'member@example.test',
        name: 'Member',
        role: 'user',
        onboardingComplete: true,
      })
      await setTestRoles(database.db, ['user'], 'member')
      await putKey('member', 'member-key')
      await database.db.insert(account).values({
        id: 'member-account',
        accountId: 'member',
        providerId: 'credential',
        userId: 'member',
      })
      await database.db.insert(session).values({
        ...adminSession!,
        id: 'member-session',
        token: 'member-session-token',
        userId: 'member',
      })
      const response = await request('/api/admin/client', {
        name: 'Surviving application',
        type: 'public',
        redirectUris: ['https://app.example/cb'],
      })
      expect(response.status).toBe(201)
      const { clientId } = (await response.json()) as { clientId: string }
      await database.db.update(applicationOwner).set({ createdBy: 'member' })
      await database.db.update(oauthClient).set({ userId: 'member' })
      await database.db.insert(oauthRefreshToken).values({
        id: 'member-refresh',
        token: 'member-refresh-hash',
        clientId,
        userId: 'member',
        sessionId: 'member-session',
        scopes: ['openid'],
        createdAt: new Date(),
        expiresAt: new Date(Date.now() + 86400_000),
      })
      await database.db.insert(oauthAccessToken).values({
        id: 'member-access',
        token: 'member-access-hash',
        clientId,
        userId: 'member',
        sessionId: 'member-session',
        refreshId: 'member-refresh',
        scopes: ['openid'],
        createdAt: new Date(),
        expiresAt: new Date(Date.now() + 3600_000),
      })
      await database.db.insert(oauthConsent).values({
        id: 'member-consent',
        clientId,
        userId: 'member',
        scopes: ['openid'],
        createdAt: new Date(),
        updatedAt: new Date(),
      })
      await database.db.insert(invitation).values({
        id: 'used-invitation',
        invitedBy: admin.id,
        usedCount: 1,
        acceptedAt: new Date(),
        expiresAt: new Date(Date.now() + 86400_000),
      })
      await database.db.insert(invitationRedemption).values({
        id: 'member-redemption',
        invitationId: 'used-invitation',
        userId: 'member',
      })
      await database.db.insert(identityFlow).values({
        id: 'member-recovery',
        tokenHash: 'pending-hash',
        email: 'member@example.test',
        purpose: 'recover',
        expiresAt: new Date(Date.now() + 900_000),
      })
      await database.db.insert(verification).values({
        id: 'member-otp',
        identifier: 'sign-in-otp-member@example.test',
        value: 'otp-hash',
        expiresAt: new Date(Date.now() + 300_000),
      })
      if (actor === 'self')
        await database.db
          .update(session)
          .set({ userId: 'member' })
          .where(eq(session.id, adminSession!.id))
      const deleted = await request(
        actor === 'self' ? '/api/account/delete' : '/api/admin/user/delete',
        actor === 'self' ? {} : { id: 'member' },
      )
      expect(deleted.status, await deleted.clone().text()).toBe(200)
      for (const table of [
        account,
        passkey,
        session,
        oauthConsent,
        oauthAccessToken,
        oauthRefreshToken,
        invitationRedemption,
        userRole,
      ])
        expect(
          await database.db.select().from(table).where(eq(table.userId, 'member')),
        ).toHaveLength(0)
      expect(await database.db.select().from(user).where(eq(user.id, 'member'))).toHaveLength(0)
      expect(
        await database.db
          .select()
          .from(identityFlow)
          .where(eq(identityFlow.email, 'member@example.test')),
      ).toHaveLength(0)
      expect(
        await database.db.select().from(verification).where(eq(verification.id, 'member-otp')),
      ).toHaveLength(0)
      expect((await database.db.select().from(invitation))[0]!.usedCount).toBe(1)
      expect((await database.db.select().from(oauthClient))[0]).toMatchObject({
        clientId,
        userId: null,
      })
      expect((await database.db.select().from(applicationOwner))[0]!.createdBy).toBeNull()
      expect((await database.db.select().from(identitySettings))[0]!.bootstrapAdminId).toBe(
        admin.id,
      )
      expect(
        await database.db.select().from(auditEvent).where(eq(auditEvent.action, 'user.deleted')),
      ).toHaveLength(1)
      if (actor === 'self') {
        expect(
          deleted.headers
            .getSetCookie()
            .some((cookie) => cookie.includes('session_token=;') && cookie.includes('Max-Age=0')),
        ).toBe(true)
        expect((await request('/api/me')).status).toBe(401)
      } else {
        expect((await request('/api/me')).status).toBe(200)
        expect((await request('/api/admin/user/delete', { id: 'member' })).status).toBe(404)
      }
    },
  )
  it('enforces setup, Origin, self-only bodies and delegated user permissions', async () => {
    await begin()
    expect((await request('/api/account/delete', {})).status).toBe(403)
    expect((await request('/api/admin/user/delete', { id: 'missing' })).status).toBe(403)
    await database.db.update(user).set({ onboardingComplete: true })
    await setTestRoles(database.db, ['user'])
    await database.db.update(session).set({ assurance: 'passkey', flowId: null })
    expect((await request('/api/account/delete', { id: 'other' })).status).toBe(400)
    expect(
      (await request('/api/account/delete', {}, 'POST', { origin: 'https://evil.example' })).status,
    ).toBe(403)
    expect((await request('/api/admin/user/delete', { id: 'missing' })).status).toBe(403)
    expect((await request('/api/admin/invite/delete', { id: 'missing' })).status).toBe(403)
    await database.db
      .insert(role)
      .values({ id: 'operator', name: 'Operator', permissions: ['users:write'] })
    await setTestRoles(database.db, ['operator'])
    await database.db.insert(user).values([
      {
        id: 'protected-admin',
        name: 'Admin',
        email: 'protected@example.test',
        role: 'admin',
        onboardingComplete: true,
      },
      { id: 'unfinished', name: 'Pending', email: 'pending@example.test', role: 'user' },
    ])
    await setTestRoles(database.db, ['admin'], 'protected-admin')
    expect((await request('/api/admin/user/delete', { id: 'protected-admin' })).status).toBe(403)
    expect((await request('/api/admin/user/delete', { id: 'unfinished' })).status).toBe(200)
  })
  it('serializes concurrent administrator deletions to retain an active administrator', async () => {
    await trustedAdmin()
    const firstCookies = [...cookies.values()].join('; ')
    await database.db.update(identitySettings).set({ registrationMode: 'public' })
    await begin('second@example.test')
    const [second] = await database.db
      .select()
      .from(user)
      .where(eq(user.email, 'second@example.test'))
    await database.db
      .update(user)
      .set({ role: 'admin', onboardingComplete: true })
      .where(eq(user.id, second!.id))
    await setTestRoles(database.db, ['admin'], second!.id)
    await database.db
      .update(session)
      .set({ assurance: 'passkey', flowId: null })
      .where(eq(session.userId, second!.id))
    const secondCookies = [...cookies.values()].join('; ')
    const responses = await Promise.all([
      request('/api/account/delete', {}, 'POST', { cookie: firstCookies }),
      request('/api/account/delete', {}, 'POST', { cookie: secondCookies }),
    ])
    expect(responses.map((response) => response.status).sort()).toEqual([200, 409])
    expect(await database.db.select().from(user).where(eq(user.role, 'admin'))).toHaveLength(1)
  })
})

describe('OIDC interoperability', () => {
  it('permits credential-free SPA CORS only on protocol endpoints', async () => {
    const preflight = await request('/api/auth/oauth2/token', undefined, 'OPTIONS', {
      origin: 'https://spa.example',
      'access-control-request-method': 'POST',
    })
    expect(preflight.status).toBe(204)
    expect(preflight.headers.get('access-control-allow-origin')).toBe('*')
    expect(preflight.headers.has('access-control-allow-credentials')).toBe(false)
    const metadata = await request('/.well-known/openid-configuration', undefined, 'GET', {
      origin: 'https://spa.example',
    })
    expect(metadata.headers.get('access-control-allow-origin')).toBe('*')
    const privateResponse = await request('/api/account', undefined, 'GET', {
      origin: 'https://spa.example',
    })
    expect(privateResponse.headers.has('access-control-allow-origin')).toBe(false)
  })
  it.each([
    {
      scope: 'openid profile email offline_access',
      claims: undefined,
      returnsEmail: true,
      returnsIdTokenEmail: true,
      returnsIdTokenEmailVerified: true,
    },
    {
      scope: 'openid profile offline_access',
      claims: undefined,
      returnsEmail: false,
      returnsIdTokenEmail: false,
      returnsIdTokenEmailVerified: false,
    },
    {
      scope: 'openid profile offline_access',
      claims: { id_token: { email: null, email_verified: { essential: true } } },
      returnsEmail: false,
      returnsIdTokenEmail: true,
      returnsIdTokenEmailVerified: true,
    },
    {
      scope: 'openid profile offline_access',
      claims: { id_token: { email: null } },
      returnsEmail: false,
      returnsIdTokenEmail: true,
      returnsIdTokenEmailVerified: false,
    },
    {
      scope: 'openid profile offline_access',
      claims: { id_token: { email_verified: { essential: true } } },
      returnsEmail: false,
      returnsIdTokenEmail: false,
      returnsIdTokenEmailVerified: true,
    },
    {
      scope: 'openid profile offline_access',
      claims: { userinfo: { email: null, email_verified: null } },
      returnsEmail: true,
      returnsIdTokenEmail: false,
      returnsIdTokenEmailVerified: false,
    },
    {
      scope: 'openid profile offline_access',
      claims: { id_token: { unknown: null, role: null } },
      returnsEmail: false,
      returnsIdTokenEmail: false,
      returnsIdTokenEmailVerified: false,
    },
    {
      scope: 'openid profile offline_access',
      claims: { id_token: { email: null, email_verified: null } },
      acceptedClaims: {},
      returnsEmail: false,
      returnsIdTokenEmail: false,
      returnsIdTokenEmailVerified: false,
    },
  ])(
    'issues requested ID token and UserInfo claims, rotates refresh tokens and revokes access ($scope, $claims)',
    async ({
      scope,
      claims,
      acceptedClaims,
      returnsEmail,
      returnsIdTokenEmail,
      returnsIdTokenEmailVerified,
    }) => {
      const account = await trustedAdmin()
      const created = await request('/api/admin/client', {
        name: 'Test RP',
        type: 'confidential',
        redirectUris: ['https://app.example/callback'],
        postLogoutRedirectUris: ['https://app.example/'],
      })
      expect(created.status, await created.clone().text()).toBe(201)
      const client = (await created.json()) as { clientId: string; clientSecret: string }
      const verifier = 'a-secure-pkce-verifier-long-enough-for-the-protocol-123456789'
      const challenge = Buffer.from(
        await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)),
      ).toString('base64url')
      const params = new URLSearchParams({
        response_type: 'code',
        client_id: client.clientId,
        redirect_uri: 'https://app.example/callback',
        scope,
        state: 'state-123',
        nonce: 'nonce-123',
        code_challenge: challenge,
        code_challenge_method: 'S256',
      })
      if (claims !== undefined) params.set('claims', JSON.stringify(claims))
      const authorize = await request(`/api/auth/oauth2/authorize?${params}`)
      expect(authorize.status, await authorize.clone().text()).toBe(302)
      const consentUrl = new URL(authorize.headers.get('location')!, testConfig.AUTH_BASE_URL)
      expect(consentUrl.pathname).toBe('/consent')
      if (claims === undefined && !returnsEmail) {
        const escalated = await request('/api/auth/oauth2/consent', {
          accept: true,
          claims: { id_token: { email: null } },
          oauth_query: consentUrl.search.slice(1),
        })
        expect(escalated.status).toBe(400)
      }
      const consent = await request('/api/auth/oauth2/consent', {
        accept: true,
        oauth_query: consentUrl.search.slice(1),
        ...(acceptedClaims === undefined ? {} : { claims: acceptedClaims }),
      })
      expect(consent.status, await consent.clone().text()).toBe(200)
      const callback = new URL(((await consent.json()) as { url: string }).url)
      expect(callback.searchParams.get('state')).toBe('state-123')
      const code = callback.searchParams.get('code')!
      const authHeader = {
        authorization: `Basic ${Buffer.from(`${client.clientId}:${client.clientSecret}`).toString('base64')}`,
      }
      const exchange = await request(
        '/api/auth/oauth2/token',
        new URLSearchParams({
          grant_type: 'authorization_code',
          code,
          redirect_uri: 'https://app.example/callback',
          code_verifier: verifier,
        }),
        'POST',
        authHeader,
      )
      expect(exchange.status, await exchange.clone().text()).toBe(200)
      const tokens = (await exchange.json()) as {
        id_token: string
        access_token: string
        refresh_token: string
        scope: string
      }
      expect(tokens.scope).toBe(scope)
      const keys = (await (await request('/api/auth/jwks')).json()) as JSONWebKeySet
      const verified = await jwtVerify(tokens.id_token, createLocalJWKSet(keys), {
        issuer: testConfig.AUTH_BASE_URL,
        audience: client.clientId,
      })
      expect(verified.payload).toMatchObject({ sub: account.id, nonce: 'nonce-123' })
      expect(verified.payload.email).toBe(returnsIdTokenEmail ? account.email : undefined)
      expect(verified.payload.email_verified).toBe(returnsIdTokenEmailVerified ? true : undefined)
      expect(verified.payload).not.toHaveProperty('role')
      expect(verified.payload).not.toHaveProperty('unknown')
      const info = await request('/api/auth/oauth2/userinfo', undefined, 'GET', {
        authorization: `Bearer ${tokens.access_token}`,
      })
      expect(info.status).toBe(200)
      const userInfo = await info.json()
      expect(userInfo).toMatchObject({ sub: account.id })
      if (returnsEmail)
        expect(userInfo).toMatchObject({ email: account.email, email_verified: true })
      else {
        expect(userInfo).not.toHaveProperty('email')
        expect(userInfo).not.toHaveProperty('email_verified')
      }
      const introspection = await request(
        '/api/auth/oauth2/introspect',
        new URLSearchParams({ token: tokens.access_token }),
        'POST',
        authHeader,
      )
      expect(await introspection.json()).toMatchObject({ active: true, client_id: client.clientId })
      const refreshed = await request(
        '/api/auth/oauth2/token',
        new URLSearchParams({ grant_type: 'refresh_token', refresh_token: tokens.refresh_token }),
        'POST',
        authHeader,
      )
      expect(refreshed.status, await refreshed.clone().text()).toBe(200)
      const refreshedTokens = (await refreshed.json()) as {
        id_token: string
        refresh_token: string
      }
      expect(refreshedTokens.refresh_token).not.toBe(tokens.refresh_token)
      const refreshedIdToken = await jwtVerify(refreshedTokens.id_token, createLocalJWKSet(keys), {
        issuer: testConfig.AUTH_BASE_URL,
        audience: client.clientId,
      })
      expect(refreshedIdToken.payload.sub).toBe(account.id)
      expect(refreshedIdToken.payload.email).toBe(returnsIdTokenEmail ? account.email : undefined)
      expect(refreshedIdToken.payload.email_verified).toBe(
        returnsIdTokenEmailVerified ? true : undefined,
      )
      if (claims === undefined && !returnsEmail) {
        const additionalClaims = new URLSearchParams(params)
        additionalClaims.set('claims', JSON.stringify({ id_token: { email: null } }))
        additionalClaims.set('prompt', 'none')
        const silent = await request(`/api/auth/oauth2/authorize?${additionalClaims}`)
        expect(new URL(silent.headers.get('location')!).searchParams.get('error')).toBe(
          'consent_required',
        )
        additionalClaims.delete('prompt')
        const additionalConsent = await request(`/api/auth/oauth2/authorize?${additionalClaims}`)
        expect(
          new URL(additionalConsent.headers.get('location')!, testConfig.AUTH_BASE_URL).pathname,
        ).toBe('/consent')
      }
      expect(
        (
          await request(
            '/api/auth/oauth2/revoke',
            new URLSearchParams({ token: tokens.access_token }),
            'POST',
            authHeader,
          )
        ).status,
      ).toBe(200)
      expect(
        (
          await request('/api/auth/oauth2/userinfo', undefined, 'GET', {
            authorization: `Bearer ${tokens.access_token}`,
          })
        ).status,
      ).toBe(401)
      expect(
        (
          await request(
            '/api/auth/oauth2/token',
            new URLSearchParams({
              grant_type: 'authorization_code',
              code,
              redirect_uri: 'https://app.example/callback',
              code_verifier: verifier,
            }),
            'POST',
            authHeader,
          )
        ).status,
      ).toBe(400)
      const discovery = (await (await request('/.well-known/openid-configuration')).json()) as {
        end_session_endpoint: string
      }
      const logout = await request(
        `${new URL(discovery.end_session_endpoint).pathname}?${new URLSearchParams({ id_token_hint: tokens.id_token, post_logout_redirect_uri: 'https://app.example/', state: 'logout-state' })}`,
      )
      expect(logout.status, await logout.clone().text()).toBe(302)
      expect(
        new URL(logout.headers.get('location')!, testConfig.AUTH_BASE_URL).searchParams.get(
          'state',
        ),
      ).toBe('logout-state')
      expect((await request('/api/me')).status).toBe(401)
    },
  )
  it('rejects unregistered redirect URIs and missing PKCE', async () => {
    await trustedAdmin()
    const result = (await (
      await request('/api/admin/client', {
        name: 'SPA',
        type: 'public',
        redirectUris: ['https://spa.example/cb'],
      })
    ).json()) as { clientId: string }
    const invalid = new URLSearchParams({
      client_id: result.clientId,
      response_type: 'code',
      redirect_uri: 'https://evil.example/cb',
      scope: 'openid',
    })
    const badRedirect = await request(`/api/auth/oauth2/authorize?${invalid}`)
    expect(
      badRedirect.status === 400 ||
        (badRedirect.headers.get('location')?.includes('error=') &&
          !badRedirect.headers.get('location')?.startsWith('https://evil.example')),
    ).toBeTruthy()
    invalid.set('redirect_uri', 'https://spa.example/cb')
    const missingPkce = await request(`/api/auth/oauth2/authorize?${invalid}`)
    const location = missingPkce.headers.get('location') ?? ''
    expect(missingPkce.status === 400 || location.includes('error=invalid_request')).toBe(true)
    const metadata = await (await request('/.well-known/openid-configuration')).json()
    expect(metadata).toMatchObject({
      issuer: testConfig.AUTH_BASE_URL,
      code_challenge_methods_supported: ['S256'],
      claims_parameter_supported: true,
      claims_supported: expect.arrayContaining(['email', 'email_verified']),
    })
  })
})
