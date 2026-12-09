import { and, eq, gt, isNull, ne, or, sql } from 'drizzle-orm'
import type { Database } from './db/database'
import {
  auditEvent,
  identityFlow,
  identityRateLimit,
  identitySettings,
  invitation,
  invitationRedemption,
  invitationRole,
  oauthAccessToken,
  oauthRefreshToken,
  passkey,
  session,
  user,
} from './db/schema'
import { HttpError } from './errors'
import { ensureRoles, replaceUserRoles } from './permissions'

export const hashToken = async (value: string) =>
  Array.from(
    new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))),
    (v) => v.toString(16).padStart(2, '0'),
  ).join('')
export const newToken = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(32)), (v) =>
    v.toString(16).padStart(2, '0'),
  ).join('')
export const getSettings = async (db: Database) => {
  await ensureRoles(db)
  await db.insert(identitySettings).values({ id: 'default' }).onConflictDoNothing()
  return (await db.select().from(identitySettings).where(eq(identitySettings.id, 'default')))[0]!
}
export const recordAudit = (
  db: Pick<Database, 'insert'>,
  actorId: string | null,
  action: string,
  target?: string,
) => db.insert(auditEvent).values({ id: crypto.randomUUID(), actorId, action, target })
export const availableInvitation = (email: string) =>
  and(
    or(isNull(invitation.email), eq(invitation.email, email)),
    isNull(invitation.acceptedAt),
    isNull(invitation.revokedAt),
    gt(invitation.expiresAt, new Date()),
    or(isNull(invitation.maxUses), sql`${invitation.usedCount} < ${invitation.maxUses}`),
  )
export const findInvitation = async (db: Database, email: string, code?: string) =>
  (
    await db
      .select()
      .from(invitation)
      .where(
        and(
          code ? eq(invitation.codeHash, await hashToken(code)) : eq(invitation.email, email),
          availableInvitation(email),
        ),
      )
      .limit(1)
  )[0] ?? null
export const canRegister = async (
  db: Database,
  email: string,
  bootstrapEmail: string,
  invitationId?: string | null,
) => {
  const settings = await getSettings(db)
  if (invitationId)
    return (
      (
        await db
          .select({ id: invitation.id })
          .from(invitation)
          .where(and(eq(invitation.id, invitationId), availableInvitation(email)))
          .limit(1)
      ).length > 0
    )
  if (email === bootstrapEmail && !settings.bootstrapAdminId) return true
  if (settings.registrationMode === 'public') return true
  return (
    (
      await db
        .select({ id: invitation.id })
        .from(invitation)
        .where(and(eq(invitation.email, email), availableInvitation(email)))
        .limit(1)
    ).length > 0
  )
}
export const takeRateLimit = async (db: Database, key: string, max: number, seconds: number) => {
  const now = new Date()
  const [row] = await db
    .insert(identityRateLimit)
    .values({
      key: await hashToken(key),
      count: 1,
      resetsAt: new Date(now.getTime() + seconds * 1000),
    })
    .onConflictDoUpdate({
      target: identityRateLimit.key,
      set: {
        count: sql`case when ${identityRateLimit.resetsAt} <= ${now} then 1 else ${identityRateLimit.count} + 1 end`,
        resetsAt: sql`case when ${identityRateLimit.resetsAt} <= ${now} then ${new Date(now.getTime() + seconds * 1000)} else ${identityRateLimit.resetsAt} end`,
      },
    })
    .returning()
  if (row!.count > max)
    throw new HttpError(429, '試行回数が上限に達しました。少し待ってからお試しください。')
}
export const loadFlow = async (db: Database, request: Request) => {
  const token = request.headers
    .get('cookie')
    ?.split(';')
    .map((v) => v.trim())
    .find((v) => v.startsWith('identity_flow='))
    ?.slice('identity_flow='.length)
  if (!token || !/^[a-f0-9]{64}$/.test(token)) return null
  return (
    (
      await db
        .select()
        .from(identityFlow)
        .where(
          and(
            eq(identityFlow.tokenHash, await hashToken(token)),
            isNull(identityFlow.consumedAt),
            gt(identityFlow.expiresAt, new Date()),
          ),
        )
        .limit(1)
    )[0] ?? null
  )
}
export const revokeUserAccess = async (db: Pick<Database, 'delete'>, userId: string) => {
  await db.delete(oauthAccessToken).where(eq(oauthAccessToken.userId, userId))
  await db.delete(oauthRefreshToken).where(eq(oauthRefreshToken.userId, userId))
  await db.delete(session).where(eq(session.userId, userId))
}
export const finishIdentityFlow = async (
  db: Database,
  current: {
    user: { id: string; email: string }
    session: { assurance: string; flowId?: string | null }
  },
  flow: typeof identityFlow.$inferSelect | null,
  name: string,
  bootstrapEmail: string,
  writeImage?: (previous: string | null) => Promise<string | null | undefined>,
) => {
  if (
    !flow ||
    flow.purpose === 'login' ||
    current.session.assurance !== 'setup' ||
    current.session.flowId !== flow.id ||
    current.user.email !== flow.email
  )
    throw new HttpError(403, 'メール確認からやり直してください。')
  await getSettings(db)
  await db.transaction(async (tx) => {
    const [settings] = await tx
      .select()
      .from(identitySettings)
      .where(eq(identitySettings.id, 'default'))
      .for('update')
    const [pending] = await tx
      .select()
      .from(identityFlow)
      .where(
        and(
          eq(identityFlow.id, flow.id),
          isNull(identityFlow.consumedAt),
          gt(identityFlow.expiresAt, new Date()),
        ),
      )
      .for('update')
    if (!pending?.credentialId) throw new HttpError(409, '先にパスキーを登録してください。')
    const [credential] = await tx
      .select()
      .from(passkey)
      .where(
        and(eq(passkey.credentialID, pending.credentialId), eq(passkey.userId, current.user.id)),
      )
    if (!credential) throw new HttpError(409, 'パスキー登録をやり直してください。')
    const [account] = await tx.select().from(user).where(eq(user.id, current.user.id)).for('update')
    if (!account || account.banned) throw new HttpError(403, 'このアカウントは利用できません。')
    const isBootstrap = pending.email === bootstrapEmail && !settings!.bootstrapAdminId
    if (pending.purpose === 'register') {
      if (account.onboardingComplete) throw new HttpError(409, 'このアカウントは登録済みです。')
      const invites = await tx
        .select()
        .from(invitation)
        .where(
          and(
            pending.invitationId
              ? eq(invitation.id, pending.invitationId)
              : eq(invitation.email, pending.email),
            availableInvitation(pending.email),
          ),
        )
        .for('update')
      if (
        (pending.invitationId && !invites.length) ||
        (!isBootstrap && settings!.registrationMode !== 'public' && !invites.length)
      )
        throw new HttpError(403, '現在の登録には管理者からの招待が必要です。')
      const invite = invites[0]
      if (invite) {
        await tx
          .update(invitation)
          .set({
            usedCount: invite.usedCount + 1,
            acceptedAt:
              invite.maxUses !== null && invite.usedCount + 1 >= invite.maxUses ? new Date() : null,
          })
          .where(eq(invitation.id, invite.id))
        await tx
          .insert(invitationRedemption)
          .values({ id: crypto.randomUUID(), invitationId: invite.id, userId: account.id })
      }
      await tx
        .update(user)
        .set({
          onboardingComplete: true,
          name,
          image: await writeImage?.(account.image),
        })
        .where(eq(user.id, account.id))
      const granted = invite
        ? await tx
            .select({ id: invitationRole.roleId })
            .from(invitationRole)
            .where(eq(invitationRole.invitationId, invite.id))
            .orderBy(invitationRole.roleId)
        : []
      await replaceUserRoles(
        tx,
        account.id,
        isBootstrap ? ['admin'] : invite ? granted.map((entry) => entry.id) : ['user'],
      )
      if (isBootstrap)
        await tx
          .update(identitySettings)
          .set({ bootstrapAdminId: account.id })
          .where(eq(identitySettings.id, 'default'))
    } else {
      if (!account.onboardingComplete)
        throw new HttpError(403, 'アカウント登録が完了していません。')
      await tx
        .delete(passkey)
        .where(and(eq(passkey.userId, account.id), ne(passkey.id, credential.id)))
    }
    await revokeUserAccess(tx, account.id)
    await tx
      .update(identityFlow)
      .set({ consumedAt: new Date() })
      .where(and(eq(identityFlow.email, pending.email), isNull(identityFlow.consumedAt)))
    await recordAudit(
      tx,
      account.id,
      pending.purpose === 'recover' ? 'account.recovered' : 'account.registered',
      account.id,
    )
  })
}
export const removePasskey = async (db: Database, userId: string, id: string) =>
  db.transaction(async (tx) => {
    await tx.select({ id: user.id }).from(user).where(eq(user.id, userId)).for('update')
    const keys = await tx.select({ id: passkey.id }).from(passkey).where(eq(passkey.userId, userId))
    if (!keys.some((key) => key.id === id)) throw new HttpError(404, 'パスキーが見つかりません。')
    if (keys.length <= 1)
      throw new HttpError(
        409,
        '最後のパスキーは削除できません。先に別のパスキーを追加してください。',
      )
    await tx.delete(passkey).where(and(eq(passkey.id, id), eq(passkey.userId, userId)))
    await recordAudit(tx, userId, 'passkey.deleted', id)
  })
