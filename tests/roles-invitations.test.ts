import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { eq } from 'drizzle-orm'
import { createTestDatabase, testConfig, setTestRoles } from './database'
import { handleApi } from '../src/server/api'
import {
  identityFlow,
  identitySettings,
  invitation,
  invitationRedemption,
  role,
  session,
  passkey,
  user,
  auditEvent,
  userRole,
  invitationRole,
} from '../src/server/db/schema'
import { PermissionSchema } from '../src/lib/permissions'
import { hashToken } from '../src/server/identity'
import * as invitationCode from '../src/server/invitation-code'

type Database = Awaited<ReturnType<typeof createTestDatabase>>
let database: Database
let cookies = new Map<string, string>()
let messages: { to: string; text: string }[] = []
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
    async (message) => {
      messages.push(message)
    },
  )
  for (const cookie of response.headers.getSetCookie()) {
    const pair = cookie.split(';')[0]!
    cookies.set(pair.split('=')[0]!, pair)
  }
  return response
}
const begin = async (email: string, code?: string) => {
  expect(
    (
      await call('/api/identity/start', {
        email,
        purpose: 'register',
        ...(code ? { inviteCode: code } : {}),
      })
    ).status,
  ).toBe(200)
  const otp = messages
    .filter((message) => message.to === email)
    .at(-1)!
    .text.match(/\d{6}/)![0]
  const verified = await call('/api/identity/verify', { otp })
  expect(verified.status, await verified.clone().text()).toBe(200)
  return (await database.db.select().from(user).where(eq(user.email, email)))[0]!
}
const prepareKey = async (email: string, code: string) => {
  const account = await begin(email, code)
  const id = crypto.randomUUID()
  await database.db.insert(passkey).values({
    id,
    userId: account.id,
    name: 'key',
    credentialID: id,
    publicKey: 'fixture-key',
    counter: 0,
    backedUp: false,
    deviceType: 'singleDevice',
    createdAt: new Date(),
  })
  await database.db
    .update(identityFlow)
    .set({ credentialId: id })
    .where(eq(identityFlow.email, email))
  return account
}
const administrator = async () => {
  const account = await begin('admin@example.test')
  await database.db
    .update(user)
    .set({ onboardingComplete: true, role: 'admin' })
    .where(eq(user.id, account.id))
  await setTestRoles(database.db, ['admin'], account.id)
  await database.db
    .update(session)
    .set({ assurance: 'passkey', flowId: null })
    .where(eq(session.userId, account.id))
  await database.db.update(identitySettings).set({ bootstrapAdminId: account.id })
  return account
}
const createCode = async (
  input: { maxUses?: number | null; roleIds?: string[]; email?: string } = {},
) => {
  const response = await call('/api/admin/invite/code', { label: 'Team', ...input })
  expect(response.status, await response.clone().text()).toBe(201)
  return (await response.json()) as { id: string; code: string; url: string }
}

beforeAll(async () => {
  database = await createTestDatabase()
})
beforeEach(async () => {
  await database.reset()
  cookies = new Map()
  messages = []
})
afterAll(async () => {
  await database.pg.close()
})

describe('invitation codes', () => {
  it('creates eight-character codes, retries collisions and accepts lowercase with spaces', async () => {
    const admin = await administrator()
    await database.db.insert(invitation).values({
      id: 'collision',
      codeHash: await hashToken('22222222'),
      invitedBy: admin.id,
      expiresAt: new Date(Date.now() + 86400_000),
    })
    const generate = vi
      .spyOn(invitationCode, 'newInvitationCode')
      .mockReturnValueOnce('22222222')
      .mockReturnValueOnce('ABCDEFGH')
    try {
      const grant = await createCode()
      expect(grant.code).toBe('ABCD-EFGH')
      expect(generate).toHaveBeenCalledTimes(2)
      expect(grant.url).toContain('invite=ABCD-EFGH')
      const next = await createCode()
      expect(next.code).toMatch(/^[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}$/)
      expect(
        (
          await call('/api/identity/start', {
            email: 'short@example.test',
            purpose: 'register',
            inviteCode: ' abcd efgh ',
          })
        ).status,
      ).toBe(200)
      expect(messages.at(-1)!.to).toBe('short@example.test')
    } finally {
      generate.mockRestore()
    }
  })
  it('asks for a code before OTP and allows immediate entry without consuming the send limit or quota', async () => {
    await administrator()
    const grant = await createCode({ maxUses: 1 })
    const sent = messages.length
    const start = await call('/api/identity/start', {
      email: 'manual@example.test',
      purpose: 'register',
    })
    expect(await start.json()).toMatchObject({ next: 'invite' })
    expect(messages).toHaveLength(sent)
    expect(
      await database.db
        .select()
        .from(identityFlow)
        .where(eq(identityFlow.email, 'manual@example.test')),
    ).toHaveLength(0)
    const invalid = await call('/api/identity/start', {
      email: 'manual@example.test',
      purpose: 'register',
      inviteCode: 'INVALID-CODE',
    })
    expect(invalid.status).toBe(400)
    const accepted = await call('/api/identity/start', {
      email: 'manual@example.test',
      purpose: 'register',
      inviteCode: grant.code,
    })
    expect(accepted.status).toBe(200)
    expect(await accepted.json()).toMatchObject({ next: 'otp' })
    expect(messages).toHaveLength(sent + 1)
    expect((await database.db.select().from(invitation))[0]!.usedCount).toBe(0)
  })
  it('grants the configured role and consumes quota only on successful completion', async () => {
    await administrator()
    expect(
      (
        await call('/api/admin/role', {
          id: 'support',
          name: 'サポート',
          permissions: ['users:read'],
        })
      ).status,
    ).toBe(200)
    const grant = await createCode({ maxUses: 2, roleIds: ['support'] })
    const [stored] = await database.db.select().from(invitation)
    expect(stored!.codeHash).not.toContain(grant.code.replaceAll('-', ''))
    for (const email of ['one@example.test', 'two@example.test']) {
      const account = await prepareKey(email, grant.code)
      expect((await call('/api/identity/finish', { name: email, role: 'admin' })).status).toBe(400)
      expect((await call('/api/identity/finish', { name: email })).status).toBe(200)
      expect((await database.db.select().from(user).where(eq(user.id, account.id)))[0]!.role).toBe(
        'support',
      )
    }
    expect((await database.db.select().from(invitation))[0]!.usedCount).toBe(2)
    expect(await database.db.select().from(invitationRedemption)).toHaveLength(2)
    const sent = messages.length
    await call('/api/identity/start', {
      email: 'three@example.test',
      purpose: 'register',
      inviteCode: grant.code,
    })
    expect(messages).toHaveLength(sent)
  })
  it('allows only one of two concurrent completions to consume the last slot', async () => {
    await administrator()
    const grant = await createCode({ maxUses: 1 })
    await prepareKey('first@example.test', grant.code)
    const firstCookies = new Map(cookies)
    await prepareKey('second@example.test', grant.code)
    const secondCookies = new Map(cookies)
    cookies = firstCookies
    const first = call('/api/identity/finish', { name: 'First' })
    cookies = secondCookies
    const second = call('/api/identity/finish', { name: 'Second' })
    expect((await Promise.all([first, second])).map((response) => response.status).sort()).toEqual([
      200, 403,
    ])
    expect((await database.db.select().from(invitation))[0]!.usedCount).toBe(1)
    expect(await database.db.select().from(invitationRedemption)).toHaveLength(1)
  })
  it('rejects revoked codes at finalization even when public registration is enabled', async () => {
    await administrator()
    const grant = await createCode()
    await prepareKey('revoked@example.test', grant.code)
    await database.db.update(identitySettings).set({ registrationMode: 'public' })
    await database.db
      .update(invitation)
      .set({ revokedAt: new Date() })
      .where(eq(invitation.id, grant.id))
    expect((await call('/api/identity/finish', { name: 'Revoked' })).status).toBe(403)
    expect((await database.db.select().from(invitation))[0]!.usedCount).toBe(0)
  })
  it('enforces email restrictions and expiration before sending OTP', async () => {
    await administrator()
    const grant = await createCode({ email: 'allowed@example.test', maxUses: 10 })
    expect((await database.db.select().from(invitation))[0]!.maxUses).toBe(1)
    const sent = messages.length
    await call('/api/identity/start', {
      email: 'other@example.test',
      purpose: 'register',
      inviteCode: grant.code,
    })
    expect(messages).toHaveLength(sent)
    await database.db.update(invitation).set({ expiresAt: new Date(Date.now() - 1) })
    await call('/api/identity/start', {
      email: 'allowed@example.test',
      purpose: 'register',
      inviteCode: grant.code,
    })
    expect(messages).toHaveLength(sent)
  })
  it('supports unlimited codes without storing the cleartext code in overview', async () => {
    await administrator()
    const grant = await createCode({ maxUses: null })
    expect((await database.db.select().from(invitation))[0]!.maxUses).toBeNull()
    const overview = await (await call('/api/admin/overview')).text()
    expect(overview).not.toContain(grant.code)
    expect(overview).not.toContain('codeHash')
  })
})

describe('invitation deletion', () => {
  it('deletes active invitations and setup sessions so registration cannot continue in public mode', async () => {
    await administrator()
    const adminCookies = new Map(cookies)
    const grant = await createCode()
    const pending = await prepareKey('pending@example.test', grant.code)
    const setupCookies = new Map(cookies)
    cookies = adminCookies
    await database.db.update(identitySettings).set({ registrationMode: 'public' })
    expect((await call('/api/admin/invite/delete', { id: grant.id })).status).toBe(200)
    expect(await database.db.select().from(invitation)).toHaveLength(0)
    expect(
      await database.db.select().from(identityFlow).where(eq(identityFlow.invitationId, grant.id)),
    ).toHaveLength(0)
    expect(
      await database.db.select().from(session).where(eq(session.userId, pending.id)),
    ).toHaveLength(0)
    cookies = setupCookies
    expect((await call('/api/identity/finish', { name: 'Deleted invitation' })).status).toBe(401)
    expect(
      (await database.db.select().from(user).where(eq(user.id, pending.id)))[0]!.onboardingComplete,
    ).toBe(false)
    expect(
      (
        await call('/api/identity/start', {
          email: 'another@example.test',
          purpose: 'register',
          inviteCode: grant.code,
        })
      ).status,
    ).toBe(400)
    cookies = adminCookies
    expect((await call('/api/admin/invite/delete', { id: grant.id })).status).toBe(404)
    expect(
      await database.db
        .select()
        .from(auditEvent)
        .where(eq(auditEvent.action, 'invitation.deleted')),
    ).toHaveLength(1)
  })
  it('deletes used invitations and redemption history without changing registered accounts', async () => {
    await administrator()
    const adminCookies = new Map(cookies)
    const grant = await createCode()
    const member = await prepareKey('registered@example.test', grant.code)
    expect((await call('/api/identity/finish', { name: 'Registered' })).status).toBe(200)
    cookies = adminCookies
    expect((await call('/api/admin/invite/delete', { id: grant.id })).status).toBe(200)
    expect(await database.db.select().from(invitation)).toHaveLength(0)
    expect(await database.db.select().from(invitationRedemption)).toHaveLength(0)
    expect((await database.db.select().from(user).where(eq(user.id, member.id)))[0]).toMatchObject({
      onboardingComplete: true,
      role: 'user',
    })
    expect(
      await database.db.select().from(passkey).where(eq(passkey.userId, member.id)),
    ).toHaveLength(1)
  })
  it.each(['revoked', 'expired', 'email'] as const)('deletes %s invitations', async (state) => {
    await administrator()
    await call('/api/admin/invite', { email: 'email@example.test' })
    const [grant] = await database.db.select().from(invitation)
    if (state === 'revoked') await call('/api/admin/invite/revoke', { id: grant!.id })
    if (state === 'expired')
      await database.db.update(invitation).set({ expiresAt: new Date(Date.now() - 1) })
    expect((await call('/api/admin/invite/delete', { id: grant!.id })).status).toBe(200)
    expect(await database.db.select().from(invitation)).toHaveLength(0)
  })
})

describe('roles and privileged operations', () => {
  it('supports multiple roles on email invitations and restricts delegated inviters', async () => {
    const admin = await administrator()
    const adminCookies = new Map(cookies)
    await call('/api/admin/role', { id: 'reader', name: 'Read', permissions: ['users:read'] })
    const sent = await call('/api/admin/invite', {
      email: 'email-multi@example.test',
      roleIds: ['reader', 'user'],
    })
    expect(sent.status).toBe(200)
    const member = await prepareKey('email-multi@example.test', '')
    expect((await call('/api/identity/finish', { name: 'Email' })).status).toBe(200)
    expect(
      (await database.db.select().from(userRole).where(eq(userRole.userId, member.id)))
        .map((entry) => entry.roleId)
        .sort(),
    ).toEqual(['reader', 'user'])
    await database.db
      .insert(role)
      .values({ id: 'recruiter', name: 'Recruiter', permissions: ['invitations:manage'] })
    await setTestRoles(database.db, ['recruiter'], admin.id)
    cookies = adminCookies
    const count = messages.length
    expect(
      (
        await call('/api/admin/invite', {
          email: 'denied@example.test',
          roleIds: ['reader', 'user'],
        })
      ).status,
    ).toBe(403)
    expect(messages).toHaveLength(count)
  })
  it('unions permissions from multiple roles without trusting the Better Auth role projection', async () => {
    const admin = await administrator()
    await call('/api/admin/role', { id: 'reader', name: 'Read', permissions: ['users:read'] })
    await call('/api/admin/role', {
      id: 'recruiter',
      name: 'Invite',
      permissions: ['users:read', 'invitations:manage'],
    })
    await setTestRoles(database.db, ['reader', 'recruiter'], admin.id)
    const me = await call('/api/me')
    expect(await me.json()).toMatchObject({
      user: { roleIds: ['reader', 'recruiter'] },
      permissions: ['users:read', 'invitations:manage'],
    })
    await database.db.update(user).set({ role: 'admin' }).where(eq(user.id, admin.id))
    expect(
      (await call('/api/admin/role', { id: 'escalated', name: 'Escalated', permissions: [] }))
        .status,
    ).toBe(403)
    expect(
      (await call('/api/admin/invite/code', { label: 'Escalated', roleIds: ['admin', 'user'] }))
        .status,
    ).toBe(403)
    expect(
      (await call('/api/admin/invite/code', { label: 'Member', roleIds: ['user'] })).status,
    ).toBe(201)
  })
  it('grants every invitation role at completion and validates the full requested set', async () => {
    await administrator()
    const adminCookies = new Map(cookies)
    await call('/api/admin/role', { id: 'reader', name: 'Read', permissions: ['users:read'] })
    await call('/api/admin/role', {
      id: 'publisher',
      name: 'Publish',
      permissions: ['applications:create'],
    })
    expect((await call('/api/admin/invite/code', { label: 'Empty', roleIds: [] })).status).toBe(400)
    expect(
      (await call('/api/admin/invite/code', { label: 'Unknown', roleIds: ['reader', 'missing'] }))
        .status,
    ).toBe(400)
    const grant = await createCode({ roleIds: ['reader', 'publisher', 'reader'] })
    const member = await prepareKey('multi@example.test', grant.code)
    expect((await call('/api/identity/finish', { name: 'Multi', roleIds: ['admin'] })).status).toBe(
      400,
    )
    expect((await call('/api/identity/finish', { name: 'Multi' })).status).toBe(200)
    expect(
      (await database.db.select().from(userRole).where(eq(userRole.userId, member.id)))
        .map((entry) => entry.roleId)
        .sort(),
    ).toEqual(['publisher', 'reader'])
    expect((await database.db.select().from(user).where(eq(user.id, member.id)))[0]!.role).toBe(
      'publisher,reader',
    )
    cookies = adminCookies
    const overview = await (await call('/api/admin/overview')).json()
    expect(overview).toMatchObject({ invitations: [{ roleIds: ['publisher', 'reader'] }] })
    await database.db.update(session).set({ userId: member.id })
    const viewer = await (await call('/api/me')).json()
    expect(viewer).toMatchObject({ user: { roleIds: ['publisher', 'reader'] } })
    expect(
      (
        await call('/api/admin/client', {
          name: 'Combined',
          type: 'public',
          redirectUris: ['https://app.example/cb'],
        })
      ).status,
    ).toBe(201)
    expect(
      (await call('/api/admin/user', { id: member.id, banned: false, roleIds: ['admin'] })).status,
    ).toBe(403)
  })
  it('assigns multiple existing roles atomically and invalidates sessions on membership changes', async () => {
    const admin = await administrator()
    await call('/api/admin/role', { id: 'reader', name: 'Read', permissions: ['users:read'] })
    await database.db.insert(user).values({
      id: 'member',
      name: 'Member',
      email: 'member@example.test',
      onboardingComplete: true,
    })
    await setTestRoles(database.db, ['user'], 'member')
    const [existing] = await database.db.select().from(session).where(eq(session.userId, admin.id))
    await database.db.insert(session).values({
      ...existing!,
      id: 'member-session',
      token: 'member-session-token',
      userId: 'member',
    })
    expect(
      (
        await call('/api/admin/user', {
          id: 'member',
          banned: false,
          roleIds: ['reader', 'missing'],
        })
      ).status,
    ).toBe(400)
    expect(
      (await database.db.select().from(userRole).where(eq(userRole.userId, 'member'))).map(
        (entry) => entry.roleId,
      ),
    ).toEqual(['user'])
    expect(
      (
        await call('/api/admin/user', {
          id: 'member',
          banned: false,
          roleIds: ['user', 'reader', 'reader'],
        })
      ).status,
    ).toBe(200)
    expect(
      (await database.db.select().from(userRole).where(eq(userRole.userId, 'member')))
        .map((entry) => entry.roleId)
        .sort(),
    ).toEqual(['reader', 'user'])
    expect(
      await database.db.select().from(session).where(eq(session.userId, 'member')),
    ).toHaveLength(0)
  })
  it('protects the last administrator when admin is one of several roles', async () => {
    const admin = await administrator()
    await setTestRoles(database.db, ['admin', 'user'], admin.id)
    expect(
      (await call('/api/admin/user', { id: admin.id, banned: false, roleIds: ['user'] })).status,
    ).toBe(409)
    expect(
      (await call('/api/admin/user', { id: admin.id, banned: true, roleIds: ['admin', 'user'] }))
        .status,
    ).toBe(409)
    expect((await call('/api/admin/user/delete', { id: admin.id })).status).toBe(409)
    expect((await call('/api/account/delete', {})).status).toBe(409)
  })
  it('prevents deleting any role referenced by an invitation and cascades its assignments on invitation deletion', async () => {
    await administrator()
    await call('/api/admin/role', { id: 'reader', name: 'Read', permissions: ['users:read'] })
    const grant = await createCode({ roleIds: ['reader', 'user'] })
    expect((await call('/api/admin/role/delete', { id: 'reader' })).status).toBe(409)
    expect((await call('/api/admin/invite/delete', { id: grant.id })).status).toBe(200)
    expect(await database.db.select().from(invitationRole)).toHaveLength(0)
    expect((await call('/api/admin/role/delete', { id: 'reader' })).status).toBe(200)
  })
  it('keeps unrelated management permissions from granting application or role access', async () => {
    const admin = await administrator()
    await call('/api/admin/role', {
      id: 'operator',
      name: '運用',
      permissions: PermissionSchema.options.filter(
        (permission) => !permission.startsWith('applications:'),
      ),
    })
    await setTestRoles(database.db, ['operator'], admin.id)
    expect((await call('/api/me')).status).toBe(200)
    expect((await call('/api/admin/overview')).status).toBe(200)
    const client = await call('/api/admin/client', {
      name: 'Forbidden',
      type: 'public',
      redirectUris: ['https://app.example/cb'],
    })
    expect(client.status).toBe(403)
    expect((await call('/api/admin/client/update', {})).status).toBe(403)
    expect((await call('/api/admin/client/rotate', {})).status).toBe(403)
    expect((await call('/api/admin/client/delete', {})).status).toBe(403)
    expect(
      (
        await call('/api/auth/oauth2/create-client', {
          client_name: 'Forbidden',
          redirect_uris: ['https://app.example/cb'],
        })
      ).status,
    ).toBe(404)
    expect(
      (await call('/api/admin/role', { id: 'escalate', name: 'Escalation', permissions: [] }))
        .status,
    ).toBe(403)
    expect(
      (await call('/api/admin/user', { id: admin.id, banned: false, roleIds: ['admin'] })).status,
    ).toBe(403)
    expect(
      (await call('/api/admin/invite/code', { label: 'Bad', roleIds: ['admin'] })).status,
    ).toBe(403)
  })
  it('exposes only the data permitted by a delegated role', async () => {
    const admin = await administrator()
    await call('/api/admin/role', {
      id: 'recruiter',
      name: '招待担当',
      permissions: ['invitations:manage'],
    })
    await setTestRoles(database.db, ['recruiter'], admin.id)
    const response = await call('/api/admin/overview')
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({
      users: [],
      clients: [],
      audit: [],
      counts: { users: 0, clients: 0, sessions: 0 },
    })
    expect((await call('/api/admin/settings', { registrationMode: 'public' })).status).toBe(403)
    expect((await call('/api/admin/user/delete', { id: admin.id })).status).toBe(403)
    expect(
      (await call('/api/admin/invite/code', { label: 'Members', roleIds: ['user'] })).status,
    ).toBe(201)
    const [grant] = await database.db.select().from(invitation)
    expect((await call('/api/admin/invite/delete', { id: grant!.id })).status).toBe(200)
  })
  it('preserves standard roles and revokes sessions on role permission changes', async () => {
    const admin = await administrator()
    expect(
      (await call('/api/admin/role', { id: 'admin', name: 'Other', permissions: [] })).status,
    ).toBe(400)
    expect((await call('/api/admin/role/delete', { id: 'user' })).status).toBe(400)
    await call('/api/admin/role', { id: 'reader', name: '閲覧', permissions: ['users:read'] })
    await database.db.insert(user).values({
      id: 'reader-account',
      name: 'Reader',
      email: 'reader@example.test',
      onboardingComplete: true,
      role: 'reader',
    })
    await setTestRoles(database.db, ['reader', 'user'], 'reader-account')
    const [existing] = await database.db.select().from(session).where(eq(session.userId, admin.id))
    await database.db.insert(session).values({
      ...existing!,
      id: 'reader-session',
      token: 'reader-token',
      userId: 'reader-account',
    })
    expect(
      (
        await call('/api/admin/role', {
          id: 'reader',
          name: '閲覧',
          permissions: ['activity:read'],
        })
      ).status,
    ).toBe(200)
    expect(
      await database.db.select().from(session).where(eq(session.userId, 'reader-account')),
    ).toHaveLength(0)
    expect((await call('/api/admin/role/delete', { id: 'reader' })).status).toBe(409)
    expect(
      (await call('/api/admin/user', { id: 'reader-account', roleIds: ['user'], banned: false }))
        .status,
    ).toBe(200)
    expect((await call('/api/admin/role/delete', { id: 'reader' })).status).toBe(200)
    expect(await database.db.select().from(role).where(eq(role.id, 'reader'))).toHaveLength(0)
  })
})
