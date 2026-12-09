import { z } from 'zod'
import { and, count, desc, eq, gt, ilike, inArray, isNull, ne, or } from 'drizzle-orm'
import {
  oauthProviderAuthServerMetadata,
  oauthProviderOpenIdConfigMetadata,
} from '@better-auth/oauth-provider'
import { isAPIError } from 'better-auth/api'
import type { Database } from './db/database'
import type { Config } from './config'
import { createAuth } from './auth'
import { assertOrigin, HttpError, readJson } from './errors'
import {
  canRegister,
  findInvitation,
  availableInvitation,
  finishIdentityFlow,
  getSettings,
  hashToken,
  loadFlow,
  newToken,
  recordAudit,
  removePasskey,
  revokeUserAccess,
  takeRateLimit,
} from './identity'
import {
  auditEvent,
  applicationOwner,
  applicationProfile,
  applicationAllowedRole,
  applicationExposedRole,
  identityFlow,
  identitySettings,
  invitation,
  invitationRedemption,
  invitationRole,
  oauthAccessToken,
  oauthClient,
  oauthConsent,
  oauthRefreshToken,
  passkey,
  session,
  user,
  userRole,
  role,
  verification,
} from './db/schema'
import { newInvitationCode } from './invitation-code'
import { isLocalHttpRedirect } from './redirect-uri'
import {
  ApplicationProfileSchema,
  DiscoverSchema,
  ClientInputSchema,
  EmailInvitationInputSchema,
  InvitationInputSchema,
  FinishFlowSchema,
  StartFlowSchema,
  VerifyFlowSchema,
} from '../lib/contracts'

import {
  getUserAuthorization,
  hasAnotherAdministrator,
  replaceUserRoles,
  requirePermission,
  validateRoleIds,
} from './permissions'
import {
  RoleInputSchema,
  RoleIdsSchema,
  OptionalRoleIdsSchema,
  getApplicationCapabilities,
} from '../lib/permissions'
import {
  getApplicationAccess,
  getApplicationProfiles,
  getApplicationRolePolicy,
  replaceApplicationRoles,
  revokeApplicationGrants,
} from './applications'
import { readImageMutation, serveIcon, withImageMutations, type IconBindings } from './icons'

type Mailer = Parameters<typeof createAuth>[2]
const IdSchema = z.strictObject({ id: z.string().min(1).max(200) })
const OAuthRedirectSchema = z.object({ redirect: z.literal(true), url: z.string().min(1) })
const invalidCodeMessage = '確認コードを確認するか、再送してください。'
const secureCookie = (config: Config, value: string, age: number) =>
  `identity_flow=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${age}${config.AUTH_BASE_URL.startsWith('https:') ? '; Secure' : ''}`
const iso = (value: Date | null) => value?.toISOString() ?? null
const safeClient = (
  client: typeof oauthClient.$inferSelect,
  createdBy: string | null,
  profile: typeof applicationProfile.$inferSelect | null,
  policy: Awaited<ReturnType<typeof getApplicationRolePolicy>>,
) => ({
  id: client.id,
  clientId: client.clientId,
  name: client.name,
  icon: client.icon,
  publicUrl: ApplicationProfileSchema.shape.publicUrl.parse(client.uri),
  description: profile?.description ?? null,
  banner: profile?.banner ?? null,
  discoverable: profile?.discoverable ?? false,
  disabled: client.disabled,
  redirectUris: client.redirectUris,
  postLogoutRedirectUris: client.postLogoutRedirectUris,
  tokenEndpointAuthMethod: client.tokenEndpointAuthMethod,
  createdAt: iso(client.createdAt),
  createdBy,
  ...policy,
})
const checkRedirects = (uris: string[]) => {
  for (const uri of uris) {
    const url = new URL(uri)
    if (uri.includes('#') || url.username || url.password)
      throw new HttpError(400, 'リダイレクト URI に認証情報やフラグメントは指定できません。')
    if (url.protocol !== 'https:' && !isLocalHttpRedirect(url))
      throw new HttpError(
        400,
        'リダイレクト URI には HTTPS を使用してください。localhost とローカル IP に限り HTTP も使用できます。',
      )
  }
}

export const handleApi = async (
  request: Request,
  db: Database,
  config: Config,
  sendMail: Mailer,
  icons?: IconBindings,
) => {
  const url = new URL(request.url)
  const path = url.pathname
  const json = (body: unknown, status = 200, headers?: HeadersInit) => {
    const resultHeaders = new Headers(headers)
    resultHeaders.set('Cache-Control', 'no-store')
    return Response.json(body, { status, headers: resultHeaders })
  }
  try {
    if (path.startsWith('/api/icons/') && ['GET', 'HEAD'].includes(request.method))
      return await serveIcon(request, icons)
    if (request.method === 'OPTIONS' && path.startsWith('/.well-known/'))
      return new Response(null, {
        status: 204,
        headers: {
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Allow-Methods': 'GET, OPTIONS',
        },
      })
    if (path === '/api/status' && request.method === 'GET')
      return json({
        registrationMode: (await getSettings(db)).registrationMode,
        issuer: config.AUTH_BASE_URL,
      })
    if (path === '/api/discover/featured' && request.method === 'GET')
      return json(DiscoverSchema.parse(await getApplicationProfiles(db, null).limit(3)))
    const flow = await loadFlow(db, request)
    const auth = createAuth(db, config, sendMail, flow)
    // Both deletion endpoints use the provider's authorized client ID and the same transaction.
    const deleteApplication = (
      remove: (auth: ReturnType<typeof createAuth>, tx: Database) => Promise<Response>,
    ) =>
      withImageMutations(
        icons,
        config,
        { icon: { remove: true }, banner: { remove: true } },
        (write) =>
          db.transaction(async (tx) => {
            let removeImages: (() => Promise<void>) | undefined
            const provider = createAuth(tx, config, sendMail, flow, async (id) => {
              const [client] = await tx
                .select({ icon: oauthClient.icon })
                .from(oauthClient)
                .where(eq(oauthClient.clientId, id))
                .for('update')
              if (!client) return
              const [profile] = await tx
                .select({ banner: applicationProfile.banner })
                .from(applicationProfile)
                .where(eq(applicationProfile.clientId, id))
              removeImages = async () => {
                await write({ kind: 'applications', id }, client.icon)
                await write({ kind: 'banners', id }, profile?.banner ?? null)
              }
            })
            const response = await remove(provider, tx)
            if (response.ok) await removeImages?.()
            return response
          }),
      )
    if (request.method === 'GET' && path === '/.well-known/openid-configuration')
      return oauthProviderOpenIdConfigMetadata(auth, {
        headers: { 'Access-Control-Allow-Origin': '*' },
      })(request)
    if (request.method === 'GET' && path === '/.well-known/oauth-authorization-server')
      return oauthProviderAuthServerMetadata(auth, {
        headers: { 'Access-Control-Allow-Origin': '*' },
      })(request)
    if (path.startsWith('/api/auth/')) {
      if (path.startsWith('/api/auth/admin/')) throw new HttpError(404, '見つかりません。')
      if (path === '/api/auth/oauth2/delete-client' && request.method === 'POST')
        return await deleteApplication((provider) => provider.handler(request))
      const protocolEndpoint = [
        '/api/auth/oauth2/token',
        '/api/auth/oauth2/userinfo',
        '/api/auth/oauth2/introspect',
        '/api/auth/oauth2/revoke',
        '/api/auth/jwks',
      ].includes(path)
      if (protocolEndpoint) {
        const cors = new Headers({
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
          'Access-Control-Allow-Headers': 'Authorization, Content-Type, DPoP',
          'Access-Control-Expose-Headers': 'WWW-Authenticate, DPoP-Nonce',
        })
        if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors })
        // Protocol endpoints authenticate using codes, client credentials or bearer tokens.
        // Browser cookies must never grant authority here, including same-site SPA requests.
        const headers = new Headers(request.headers)
        headers.delete('cookie')
        const response = await auth.handler(new Request(request, { headers }))
        const responseHeaders = new Headers(response.headers)
        cors.forEach((value, key) => responseHeaders.set(key, value))
        responseHeaders.delete('set-cookie')
        return new Response(response.body, { status: response.status, headers: responseHeaders })
      }
      const response = await auth.handler(request)
      return response
    }
    if (request.method !== 'GET') assertOrigin(request, config.AUTH_BASE_URL)
    const ip = request.headers.get('cf-connecting-ip') ?? 'local'

    if (path === '/api/identity/start' && request.method === 'POST') {
      const input = StartFlowSchema.parse(await readJson(request))
      await takeRateLimit(db, `identity:start:${ip}`, 60, 3600)
      const [account] = await db.select().from(user).where(eq(user.email, input.email))
      const invite =
        input.purpose === 'register'
          ? await findInvitation(db, input.email, input.inviteCode)
          : null
      if (input.purpose === 'register' && input.inviteCode && !invite)
        throw new HttpError(400, '招待コードが無効、期限切れ、または利用上限に達しています。')
      if (
        input.purpose === 'register' &&
        !(await canRegister(db, input.email, config.BOOTSTRAP_ADMIN_EMAIL, invite?.id))
      )
        return json({ ok: true, next: 'invite' }, 200, {
          'Set-Cookie': secureCookie(config, '', 0),
        })
      // Invitation lookup must not consume the email send limit: a valid code can be
      // entered immediately after the email step without waiting for the OTP cooldown.
      await takeRateLimit(db, `otp:ip:${ip}`, 20, 3600)
      await takeRateLimit(db, `otp:email:${input.email}`, 1, 60)
      const eligible =
        input.purpose === 'register'
          ? !account?.onboardingComplete && !account?.banned
          : account?.onboardingComplete && !account.banned
      const token = newToken()
      if (!eligible)
        return json({ ok: true, next: 'otp' }, 200, {
          'Set-Cookie':
            input.purpose === 'login'
              ? secureCookie(config, token, 900)
              : secureCookie(config, '', 0),
        })
      const [pending] = await db
        .insert(identityFlow)
        .values({
          id: crypto.randomUUID(),
          tokenHash: await hashToken(token),
          email: input.email,
          purpose: input.purpose,
          invitationId: invite?.id,
          expiresAt: new Date(Date.now() + 15 * 60_000),
        })
        .returning()
      const identityAuth = createAuth(db, config, sendMail, pending!)
      await identityAuth.api.sendVerificationOTP({
        headers: request.headers,
        body: { email: input.email, type: 'sign-in' },
      })
      return json({ ok: true, next: 'otp' }, 200, {
        'Set-Cookie': secureCookie(config, token, 900),
      })
    }
    if (path === '/api/identity/verify' && request.method === 'POST') {
      const input = VerifyFlowSchema.parse(await readJson(request))
      await takeRateLimit(db, `otp:verify:${ip}`, 30, 900)
      if (!flow || (input.purpose && input.purpose !== flow.purpose))
        throw new HttpError(400, invalidCodeMessage)
      if (
        flow.purpose === 'register' &&
        !(await canRegister(db, flow.email, config.BOOTSTRAP_ADMIN_EMAIL, flow.invitationId))
      )
        throw new HttpError(403, '登録には管理者からの招待が必要です。')
      // The disabled public OTP endpoint is called only through this purpose-bound flow.
      const result = await auth.api
        .signInEmailOTP({
          headers: request.headers,
          body: {
            email: flow.email,
            otp: input.otp,
            ...(flow.purpose === 'login' && input.oauth_query
              ? { oauth_query: input.oauth_query }
              : {}),
          },
          returnHeaders: true,
        })
        .catch((error: unknown) => {
          if (flow.purpose === 'login' && isAPIError(error)) {
            if (error.body?.error === 'invalid_signature')
              throw new HttpError(
                400,
                '認可リクエストの有効期限が切れているか無効です。連携アプリからやり直してください。',
              )
            if (error.statusCode === 400 || error.body?.code === 'TOO_MANY_ATTEMPTS')
              throw new HttpError(400, invalidCodeMessage)
          }
          throw error
        })
      const headers = new Headers(result.headers)
      if (flow.purpose !== 'login') return json({ ok: true }, 200, headers)
      headers.append('Set-Cookie', secureCookie(config, '', 0))
      const redirectTo = input.oauth_query
        ? OAuthRedirectSchema.parse(result.response).url
        : undefined
      return json({ ok: true, redirectTo }, 200, headers)
    }

    const current = await auth.api.getSession({ headers: request.headers })
    if (!current) throw new HttpError(401, 'ログインしてください。')
    const authorization = await getUserAuthorization(db, current.user.id)
    if (path === '/api/me' && request.method === 'GET') {
      const enrollment =
        current.session.assurance === 'setup' &&
        flow &&
        flow.purpose !== 'login' &&
        flow.id === current.session.flowId &&
        flow.email === current.user.email
          ? {
              purpose: flow.purpose,
              passkeyRegistered:
                !!flow.credentialId &&
                (
                  await db
                    .select({ id: passkey.id })
                    .from(passkey)
                    .where(
                      and(
                        eq(passkey.credentialID, flow.credentialId),
                        eq(passkey.userId, current.user.id),
                      ),
                    )
                    .limit(1)
                ).length > 0,
            }
          : null
      return json({
        user: {
          id: current.user.id,
          email: current.user.email,
          name: current.user.name,
          image: current.user.image,
          roleIds: authorization.roleIds,
          onboardingComplete: current.user.onboardingComplete,
        },
        session: { id: current.session.id, assurance: current.session.assurance },
        enrollment,
        permissions: current.session.assurance === 'passkey' ? authorization.permissions : [],
      })
    }
    if (path === '/api/identity/finish' && request.method === 'POST') {
      const { data: input, icon } = await readImageMutation(request, FinishFlowSchema)
      if (icon.file || icon.remove) {
        if (
          flow?.purpose !== 'register' ||
          !flow.credentialId ||
          current.session.assurance !== 'setup' ||
          current.session.flowId !== flow.id ||
          current.user.email !== flow.email
        )
          throw new HttpError(403, 'パスキー登録を完了してください。')
        await takeRateLimit(db, `icon:${current.user.id}`, 30, 3600)
      }
      await withImageMutations(icons, config, { icon }, (write) =>
        finishIdentityFlow(
          db,
          current,
          flow,
          input.name,
          config.BOOTSTRAP_ADMIN_EMAIL,
          (previous) => write({ kind: 'avatars', id: current.user.id }, previous),
        ),
      )
      return json({ ok: true }, 200, { 'Set-Cookie': secureCookie(config, '', 0) })
    }
    if (
      !['passkey', 'email-otp'].includes(current.session.assurance) ||
      !current.user.onboardingComplete ||
      current.user.banned
    )
      throw new HttpError(403, 'パスキーでのログインを完了してください。')

    if (
      current.session.assurance === 'email-otp' &&
      ![
        '/api/discover',
        '/api/application/profile',
        '/api/account',
        '/api/account/profile',
        '/api/account/session/revoke',
        '/api/account/consent/revoke',
      ].includes(path)
    )
      throw new HttpError(403, 'この操作にはパスキーで再ログインしてください。')

    if (path === '/api/discover' && request.method === 'GET')
      return json(
        DiscoverSchema.parse(await getApplicationProfiles(db, { userId: current.user.id })),
      )
    if (path === '/api/application/profile' && request.method === 'GET') {
      const id = IdSchema.shape.id.parse(url.searchParams.get('client_id'))
      const [profile] = await getApplicationProfiles(db, { userId: current.user.id, clientId: id })
      if (!profile) throw new HttpError(404, '接続アプリを確認できません。')
      return json(ApplicationProfileSchema.parse(profile))
    }

    if (
      ['/api/account/delete', '/api/admin/user/delete'].includes(path) &&
      request.method === 'POST'
    ) {
      const self = path === '/api/account/delete'
      if (self) z.strictObject({}).parse(await readJson(request))
      const id = self ? current.user.id : IdSchema.parse(await readJson(request)).id
      if (!self) requirePermission(authorization.permissions, 'users:write')
      await withImageMutations(icons, config, { icon: { remove: true } }, (write) =>
        db.transaction(async (tx) => {
          await tx
            .select()
            .from(identitySettings)
            .where(eq(identitySettings.id, 'default'))
            .for('update')
          const [target] = await tx.select().from(user).where(eq(user.id, id)).for('update')
          if (!target) throw new HttpError(404, 'ユーザーが見つかりません。')
          const actor = await getUserAuthorization(tx, current.user.id)
          if (!self) requirePermission(actor.permissions, 'users:write')
          const targetRoles = await getUserAuthorization(tx, target.id)
          if (targetRoles.administrator && !actor.administrator)
            throw new HttpError(403, '管理者の削除は管理者のみ行えます。')
          if (
            targetRoles.administrator &&
            !target.banned &&
            target.onboardingComplete &&
            !(await hasAnotherAdministrator(tx, target.id))
          )
            throw new HttpError(409, '最後の管理者は削除できません。')
          await write({ kind: 'avatars', id }, target.image)
          await tx.delete(identityFlow).where(eq(identityFlow.email, target.email))
          await tx
            .delete(verification)
            .where(eq(verification.identifier, `sign-in-otp-${target.email}`))
          // Applications belong to the workspace and remain available to other users.
          await tx.update(oauthClient).set({ userId: null }).where(eq(oauthClient.userId, id))
          await tx.delete(user).where(eq(user.id, id))
          await recordAudit(tx, current.user.id, 'user.deleted', id)
        }),
      )
      if (id === current.user.id) {
        const response = await auth.api.signOut({ headers: request.headers, asResponse: true })
        const headers = new Headers(response.headers)
        headers.append('Set-Cookie', secureCookie(config, '', 0))
        return json({ ok: true }, 200, headers)
      }
      return json({ ok: true })
    }

    if (path === '/api/account' && request.method === 'GET') {
      const [keys, sessions, consents] = await Promise.all([
        db
          .select({
            id: passkey.id,
            name: passkey.name,
            backedUp: passkey.backedUp,
            deviceType: passkey.deviceType,
            createdAt: passkey.createdAt,
          })
          .from(passkey)
          .where(eq(passkey.userId, current.user.id)),
        db
          .select({ id: session.id, userAgent: session.userAgent, createdAt: session.createdAt })
          .from(session)
          .where(and(eq(session.userId, current.user.id), gt(session.expiresAt, new Date()))),
        db
          .select({
            id: oauthConsent.id,
            clientId: oauthConsent.clientId,
            scopes: oauthConsent.scopes,
            createdAt: oauthConsent.createdAt,
            name: oauthClient.name,
            icon: oauthClient.icon,
          })
          .from(oauthConsent)
          .leftJoin(oauthClient, eq(oauthConsent.clientId, oauthClient.clientId))
          .where(eq(oauthConsent.userId, current.user.id)),
      ])
      return json({
        passkeys: keys.map((v) => ({ ...v, createdAt: iso(v.createdAt) })),
        sessions: sessions.map((v) => ({
          ...v,
          createdAt: iso(v.createdAt),
          current: v.id === current.session.id,
        })),
        consents: consents.map((v) => ({ ...v, createdAt: iso(v.createdAt) })),
      })
    }
    if (path === '/api/account/profile' && request.method === 'POST') {
      const { data: input, icon } = await readImageMutation(request, FinishFlowSchema)
      if (icon.file || icon.remove) await takeRateLimit(db, `icon:${current.user.id}`, 30, 3600)
      await withImageMutations(icons, config, { icon }, (write) =>
        db.transaction(async (tx) => {
          const [account] = await tx
            .select()
            .from(user)
            .where(eq(user.id, current.user.id))
            .for('update')
          if (!account || account.banned)
            throw new HttpError(403, 'このアカウントは利用できません。')
          const image = await write({ kind: 'avatars', id: account.id }, account.image)
          await tx.update(user).set({ name: input.name, image }).where(eq(user.id, account.id))
          await recordAudit(tx, account.id, 'profile.updated', account.id)
        }),
      )
      return json({ ok: true })
    }
    if (path === '/api/account/passkey/delete' && request.method === 'POST') {
      await removePasskey(db, current.user.id, IdSchema.parse(await readJson(request)).id)
      return json({ ok: true })
    }
    if (path === '/api/account/session/revoke' && request.method === 'POST') {
      const { id } = IdSchema.parse(await readJson(request))
      if (id === current.session.id)
        throw new HttpError(400, '現在のセッションはログアウトから終了してください。')
      await db.transaction(async (tx) => {
        const [target] = await tx
          .select()
          .from(session)
          .where(and(eq(session.id, id), eq(session.userId, current.user.id)))
          .for('update')
        if (!target) throw new HttpError(404, 'セッションが見つかりません。')
        await tx.delete(oauthAccessToken).where(eq(oauthAccessToken.sessionId, id))
        await tx.delete(oauthRefreshToken).where(eq(oauthRefreshToken.sessionId, id))
        await tx.delete(session).where(eq(session.id, id))
        await recordAudit(tx, current.user.id, 'session.revoked', id)
      })
      return json({ ok: true })
    }
    if (path === '/api/account/consent/revoke' && request.method === 'POST') {
      const { id } = IdSchema.parse(await readJson(request))
      await db.transaction(async (tx) => {
        const [consent] = await tx
          .select()
          .from(oauthConsent)
          .where(and(eq(oauthConsent.id, id), eq(oauthConsent.userId, current.user.id)))
          .for('update')
        if (!consent) throw new HttpError(404, '連携が見つかりません。')
        await tx
          .delete(oauthAccessToken)
          .where(
            and(
              eq(oauthAccessToken.clientId, consent.clientId),
              eq(oauthAccessToken.userId, current.user.id),
            ),
          )
        await tx
          .delete(oauthRefreshToken)
          .where(
            and(
              eq(oauthRefreshToken.clientId, consent.clientId),
              eq(oauthRefreshToken.userId, current.user.id),
            ),
          )
        await tx.delete(oauthConsent).where(eq(oauthConsent.id, id))
        await recordAudit(tx, current.user.id, 'consent.revoked', consent.clientId)
      })
      return json({ ok: true })
    }

    if (!path.startsWith('/api/admin/')) throw new HttpError(404, '見つかりません。')
    const { permissions, administrator } = authorization
    const applications = getApplicationCapabilities(permissions)
    if (path.startsWith('/api/admin/role') && !administrator)
      throw new HttpError(403, '管理者権限が必要です。')
    if (path.startsWith('/api/admin/client') && !applications.access)
      throw new HttpError(403, 'アプリケーションの管理権限がありません。')
    if (path === '/api/admin/overview' && request.method === 'GET') {
      if (!administrator && !permissions.length) throw new HttpError(403, '管理権限が必要です。')
      const readUsers =
        administrator || permissions.includes('users:read') || permissions.includes('users:write')
      const readInvites = permissions.includes('invitations:manage')
      const readActivity = permissions.includes('activity:read')
      const clientFilter = and(
        eq(oauthClient.referenceId, 'default'),
        applications.readAll ? undefined : eq(applicationOwner.createdBy, current.user.id),
      )
      await getSettings(db)
      const roles = await db.select().from(role).orderBy(role.name)
      const query = z
        .string()
        .max(100)
        .parse(url.searchParams.get('q') ?? '')
      const [
        settings,
        users,
        clients,
        invites,
        audit,
        userCount,
        clientCount,
        sessionCount,
        inviteCount,
      ] = await Promise.all([
        getSettings(db),
        db
          .select({
            id: user.id,
            name: user.name,
            image: user.image,
            email: user.email,
            banned: user.banned,
            onboardingComplete: user.onboardingComplete,
            createdAt: user.createdAt,
          })
          .from(user)
          .where(
            query ? or(ilike(user.email, `%${query}%`), ilike(user.name, `%${query}%`)) : undefined,
          )
          .orderBy(desc(user.createdAt))
          .limit(100),
        applications.access
          ? db
              .select({
                client: oauthClient,
                createdBy: applicationOwner.createdBy,
                profile: applicationProfile,
              })
              .from(oauthClient)
              .leftJoin(applicationOwner, eq(applicationOwner.clientId, oauthClient.clientId))
              .leftJoin(applicationProfile, eq(applicationProfile.clientId, oauthClient.clientId))
              .where(clientFilter)
              .orderBy(desc(oauthClient.createdAt))
          : Promise.resolve([]),
        db.select().from(invitation).orderBy(desc(invitation.createdAt)).limit(100),
        db.select().from(auditEvent).orderBy(desc(auditEvent.createdAt)).limit(100),
        db.select({ count: count() }).from(user).where(eq(user.onboardingComplete, true)),
        applications.access
          ? db
              .select({ count: count() })
              .from(oauthClient)
              .leftJoin(applicationOwner, eq(applicationOwner.clientId, oauthClient.clientId))
              .where(clientFilter)
          : Promise.resolve([{ count: 0 }]),
        db
          .select({ count: count() })
          .from(session)
          .where(
            and(
              inArray(session.assurance, ['passkey', 'email-otp']),
              gt(session.expiresAt, new Date()),
            ),
          ),
        db
          .select({ count: count() })
          .from(invitation)
          .where(
            and(
              isNull(invitation.acceptedAt),
              isNull(invitation.revokedAt),
              gt(invitation.expiresAt, new Date()),
            ),
          ),
      ])
      const [memberships, invitationRoles, allowedRoles, exposedRoles] = await Promise.all([
        readUsers && users.length
          ? db
              .select()
              .from(userRole)
              .where(
                inArray(
                  userRole.userId,
                  users.map((entry) => entry.id),
                ),
              )
              .orderBy(userRole.roleId)
          : [],
        readInvites && invites.length
          ? db
              .select()
              .from(invitationRole)
              .where(
                inArray(
                  invitationRole.invitationId,
                  invites.map((entry) => entry.id),
                ),
              )
              .orderBy(invitationRole.roleId)
          : [],
        clients.length
          ? db
              .select()
              .from(applicationAllowedRole)
              .where(
                inArray(
                  applicationAllowedRole.clientId,
                  clients.map(({ client }) => client.clientId),
                ),
              )
              .orderBy(applicationAllowedRole.roleId)
          : [],
        clients.length
          ? db
              .select()
              .from(applicationExposedRole)
              .where(
                inArray(
                  applicationExposedRole.clientId,
                  clients.map(({ client }) => client.clientId),
                ),
              )
              .orderBy(applicationExposedRole.roleId)
          : [],
      ])
      return json({
        counts: {
          users: readUsers ? userCount[0]!.count : 0,
          clients: clientCount[0]!.count,
          sessions: administrator ? sessionCount[0]!.count : 0,
          invitations: readInvites ? inviteCount[0]!.count : 0,
        },
        settings: { registrationMode: settings.registrationMode, issuer: config.AUTH_BASE_URL },
        users: (readUsers ? users : []).map((v) => ({
          ...v,
          roleIds: memberships
            .filter((entry) => entry.userId === v.id)
            .map((entry) => entry.roleId),
          createdAt: iso(v.createdAt),
        })),
        clients: clients.map(({ client, createdBy, profile }) => {
          const allowed = allowedRoles.filter((entry) => entry.clientId === client.clientId)
          return safeClient(client, createdBy, profile, {
            allowedRoleIds: allowed.length ? allowed.map((entry) => entry.roleId) : null,
            exposedRoleIds: exposedRoles
              .filter((entry) => entry.clientId === client.clientId)
              .map((entry) => entry.roleId),
          })
        }),
        invitations: (readInvites ? invites : []).map((v) => ({
          id: v.id,
          email: v.email,
          label: v.label,
          roleIds: invitationRoles
            .filter((entry) => entry.invitationId === v.id)
            .map((entry) => entry.roleId),
          maxUses: v.maxUses,
          usedCount: v.usedCount,
          createdAt: iso(v.createdAt),
          expiresAt: iso(v.expiresAt),
          acceptedAt: iso(v.acceptedAt),
          revokedAt: iso(v.revokedAt),
        })),
        audit: (readActivity ? audit : []).map((v) => ({ ...v, createdAt: iso(v.createdAt) })),
        roles: roles.map((entry) => ({ ...entry, builtIn: ['admin', 'user'].includes(entry.id) })),
      })
    }
    if (path === '/api/admin/settings' && request.method === 'POST') {
      requirePermission(permissions, 'settings:manage')
      const { registrationMode } = z
        .strictObject({ registrationMode: z.enum(['invite', 'public']) })
        .parse(await readJson(request))
      await db.transaction(async (tx) => {
        await tx
          .update(identitySettings)
          .set({ registrationMode })
          .where(eq(identitySettings.id, 'default'))
        await recordAudit(tx, current.user.id, 'settings.registration', registrationMode)
      })
      return json({ ok: true })
    }
    if (path === '/api/admin/invite' && request.method === 'POST') {
      requirePermission(permissions, 'invitations:manage')
      const { email, roleIds } = EmailInvitationInputSchema.parse(await readJson(request))
      await takeRateLimit(db, `invite:${current.user.id}`, 30, 3600)
      const id = crypto.randomUUID()
      await db.transaction(async (tx) => {
        await tx
          .select()
          .from(identitySettings)
          .where(eq(identitySettings.id, 'default'))
          .for('update')
        const actor = await getUserAuthorization(tx, current.user.id)
        requirePermission(actor.permissions, 'invitations:manage')
        if (!actor.administrator && (roleIds.length !== 1 || roleIds[0] !== 'user'))
          throw new HttpError(403, '付与するロールの指定は管理者のみ行えます。')
        await validateRoleIds(tx, roleIds)
        await tx.insert(invitation).values({
          id,
          email,
          label: email,
          roleId: roleIds[0]!,
          maxUses: 1,
          invitedBy: current.user.id,
          expiresAt: new Date(Date.now() + 7 * 86400_000),
        })
        await tx
          .insert(invitationRole)
          .values(roleIds.map((roleId) => ({ invitationId: id, roleId })))
      })
      try {
        await sendMail({
          to: email,
          from: config.EMAIL_FROM,
          subject: 'Tokuzou ID への招待',
          text: `Tokuzou ID に招待されました。7日以内に ${config.AUTH_BASE_URL}/register でこのメールアドレスを登録してください。`,
          html: `<p>Tokuzou ID に招待されました。</p><p><a href="${config.AUTH_BASE_URL}/register">アカウントを作成する</a></p>`,
        })
      } catch {
        await db.update(invitation).set({ revokedAt: new Date() }).where(eq(invitation.id, id))
        throw new HttpError(503, '招待メールを送れませんでした。')
      }
      await recordAudit(db, current.user.id, 'invitation.created', id)
      return json({ ok: true })
    }
    if (path === '/api/admin/invite/code' && request.method === 'POST') {
      requirePermission(permissions, 'invitations:manage')
      const input = InvitationInputSchema.parse(await readJson(request))
      if (!administrator && (input.roleIds.length !== 1 || input.roleIds[0] !== 'user'))
        throw new HttpError(403, '付与するロールの指定は管理者のみ行えます。')
      await takeRateLimit(db, `invite:${current.user.id}`, 30, 3600)
      const id = crypto.randomUUID()
      const code = await db.transaction(async (tx) => {
        await tx
          .select()
          .from(identitySettings)
          .where(eq(identitySettings.id, 'default'))
          .for('update')
        const actor = await getUserAuthorization(tx, current.user.id)
        requirePermission(actor.permissions, 'invitations:manage')
        if (!actor.administrator && (input.roleIds.length !== 1 || input.roleIds[0] !== 'user'))
          throw new HttpError(403, '付与するロールの指定は管理者のみ行えます。')
        await validateRoleIds(tx, input.roleIds)
        for (let attempt = 0; attempt < 5; attempt++) {
          const plain = newInvitationCode()
          const [created] = await tx
            .insert(invitation)
            .values({
              id,
              label: input.label,
              email: input.email ?? null,
              codeHash: await hashToken(plain),
              roleId: input.roleIds[0]!,
              maxUses: input.email ? 1 : input.maxUses,
              invitedBy: current.user.id,
              expiresAt: new Date(Date.now() + input.expiresInDays * 86400_000),
            })
            .onConflictDoNothing({ target: invitation.codeHash })
            .returning({ id: invitation.id })
          if (created) {
            await tx
              .insert(invitationRole)
              .values(input.roleIds.map((roleId) => ({ invitationId: id, roleId })))
            await recordAudit(tx, current.user.id, 'invitation.code_created', id)
            return `${plain.slice(0, 4)}-${plain.slice(4)}`
          }
        }
        throw new HttpError(503, '招待コードを作成できませんでした。')
      })
      return json({ id, code, url: `${config.AUTH_BASE_URL}/register?invite=${code}` }, 201)
    }
    if (path === '/api/admin/invite/revoke' && request.method === 'POST') {
      requirePermission(permissions, 'invitations:manage')
      const { id } = IdSchema.parse(await readJson(request))
      await db
        .update(invitation)
        .set({ revokedAt: new Date() })
        .where(and(eq(invitation.id, id), isNull(invitation.acceptedAt)))
      await recordAudit(db, current.user.id, 'invitation.revoked', id)
      return json({ ok: true })
    }
    if (path === '/api/admin/invite/delete' && request.method === 'POST') {
      requirePermission(permissions, 'invitations:manage')
      const { id } = IdSchema.parse(await readJson(request))
      await db.transaction(async (tx) => {
        await tx
          .select()
          .from(identitySettings)
          .where(eq(identitySettings.id, 'default'))
          .for('update')
        const [target] = await tx
          .select({ id: invitation.id })
          .from(invitation)
          .where(eq(invitation.id, id))
          .for('update')
        if (!target) throw new HttpError(404, '招待が見つかりません。')
        const flows = tx
          .select({ id: identityFlow.id })
          .from(identityFlow)
          .where(eq(identityFlow.invitationId, id))
        await tx.delete(session).where(inArray(session.flowId, flows))
        await tx.delete(identityFlow).where(eq(identityFlow.invitationId, id))
        await tx.delete(invitationRedemption).where(eq(invitationRedemption.invitationId, id))
        await tx.delete(invitation).where(eq(invitation.id, id))
        await recordAudit(tx, current.user.id, 'invitation.deleted', id)
      })
      return json({ ok: true })
    }
    if (path === '/api/admin/user' && request.method === 'POST') {
      requirePermission(permissions, 'users:write')
      const input = z
        .strictObject({ id: z.string(), banned: z.boolean(), roleIds: RoleIdsSchema })
        .parse(await readJson(request))
      await db.transaction(async (tx) => {
        await tx
          .select()
          .from(identitySettings)
          .where(eq(identitySettings.id, 'default'))
          .for('update')
        const [target] = await tx.select().from(user).where(eq(user.id, input.id)).for('update')
        if (!target?.onboardingComplete)
          throw new HttpError(404, '登録済みユーザーが見つかりません。')
        const actor = await getUserAuthorization(tx, current.user.id)
        requirePermission(actor.permissions, 'users:write')
        const previous = await getUserAuthorization(tx, target.id)
        const changed = previous.roleIds.join(',') !== input.roleIds.join(',')
        if (!actor.administrator && (previous.administrator || changed))
          throw new HttpError(403, 'ロールの変更と管理者の操作は管理者のみ行えます。')
        if (
          previous.administrator &&
          !target.banned &&
          target.onboardingComplete &&
          (input.banned || !input.roleIds.includes('admin')) &&
          !(await hasAnotherAdministrator(tx, target.id))
        )
          throw new HttpError(409, '最後の管理者は停止・降格できません。')
        if (changed) await replaceUserRoles(tx, target.id, input.roleIds)
        await tx.update(user).set({ banned: input.banned }).where(eq(user.id, target.id))
        if (input.banned || changed) await revokeUserAccess(tx, target.id)
        await recordAudit(tx, current.user.id, 'user.updated', target.id)
      })
      return json({ ok: true })
    }
    if (path === '/api/admin/role' && request.method === 'POST') {
      const input = RoleInputSchema.parse(await readJson(request))
      if (['admin', 'user'].includes(input.id))
        throw new HttpError(400, '標準ロールは変更できません。')
      await db.transaction(async (tx) => {
        await tx
          .select()
          .from(identitySettings)
          .where(eq(identitySettings.id, 'default'))
          .for('update')
        if (!(await getUserAuthorization(tx, current.user.id)).administrator)
          throw new HttpError(403, '管理者権限が必要です。')
        await tx
          .insert(role)
          .values(input)
          .onConflictDoUpdate({
            target: role.id,
            set: { name: input.name, permissions: input.permissions },
          })
        const members = await tx
          .select({ id: userRole.userId })
          .from(userRole)
          .where(eq(userRole.roleId, input.id))
        for (const member of members) await revokeUserAccess(tx, member.id)
        await recordAudit(tx, current.user.id, 'role.saved', input.id)
      })
      return json({ ok: true })
    }
    if (path === '/api/admin/role/delete' && request.method === 'POST') {
      const { id } = IdSchema.parse(await readJson(request))
      if (['admin', 'user'].includes(id)) throw new HttpError(400, '標準ロールは削除できません。')
      await db.transaction(async (tx) => {
        await tx
          .select()
          .from(identitySettings)
          .where(eq(identitySettings.id, 'default'))
          .for('update')
        if (!(await getUserAuthorization(tx, current.user.id)).administrator)
          throw new HttpError(403, '管理者権限が必要です。')
        const [assigned] = await tx.select().from(role).where(eq(role.id, id)).for('update')
        if (!assigned) throw new HttpError(404, 'ロールが見つかりません。')
        const members = await tx
          .select({ id: userRole.userId })
          .from(userRole)
          .where(eq(userRole.roleId, id))
          .limit(1)
        const invites = await tx
          .select({ id: invitationRole.invitationId })
          .from(invitationRole)
          .where(eq(invitationRole.roleId, id))
          .limit(1)
        const allowed = await tx
          .select()
          .from(applicationAllowedRole)
          .where(eq(applicationAllowedRole.roleId, id))
          .limit(1)
        const exposed = await tx
          .select()
          .from(applicationExposedRole)
          .where(eq(applicationExposedRole.roleId, id))
          .limit(1)
        if (members.length || invites.length || allowed.length || exposed.length)
          throw new HttpError(
            409,
            'ユーザー・招待・アプリケーションで使用されているロールは削除できません。',
          )
        await tx.delete(role).where(eq(role.id, id))
        await recordAudit(tx, current.user.id, 'role.deleted', id)
      })
      return json({ ok: true })
    }
    if (path === '/api/admin/client' && request.method === 'POST') {
      requirePermission(permissions, 'applications:create')
      const {
        data: input,
        icon,
        banner,
      } = await readImageMutation(request, ClientInputSchema, 'application')
      if (icon.file || icon.remove || banner.file || banner.remove)
        await takeRateLimit(db, `icon:${current.user.id}`, 30, 3600)
      checkRedirects([...input.redirectUris, ...input.postLogoutRedirectUris])
      const result = await withImageMutations(icons, config, { icon, banner }, (write) =>
        db.transaction(async (tx) => {
          const result = await createAuth(tx, config, sendMail, flow).api.adminCreateOAuthClient({
            headers: request.headers,
            body: {
              client_name: input.name,
              client_uri: input.publicUrl ?? undefined,
              redirect_uris: input.redirectUris,
              ...(input.postLogoutRedirectUris.length
                ? { post_logout_redirect_uris: input.postLogoutRedirectUris }
                : {}),
              token_endpoint_auth_method: input.type === 'public' ? 'none' : 'client_secret_basic',
              application_type: 'web',
              grant_types: ['authorization_code', 'refresh_token'],
              response_types: ['code'],
              scope: `openid profile email offline_access${input.exposedRoleIds.length ? ' roles' : ''}`,
              require_pkce: true,
              enable_end_session: true,
            },
          })
          await tx
            .insert(applicationOwner)
            .values({ clientId: result.client_id, createdBy: current.user.id })
          await replaceApplicationRoles(
            tx,
            result.client_id,
            input.allowedRoleIds,
            input.exposedRoleIds,
          )
          const image = await write({ kind: 'applications', id: result.client_id }, null)
          await tx.insert(applicationProfile).values({
            clientId: result.client_id,
            description: input.description,
            discoverable: input.discoverable,
            banner: await write({ kind: 'banners', id: result.client_id }, null),
          })
          if (image !== undefined)
            await tx
              .update(oauthClient)
              .set({ icon: image })
              .where(eq(oauthClient.clientId, result.client_id))
          await recordAudit(tx, current.user.id, 'client.created', result.client_id)
          return result
        }),
      )
      return json(
        {
          clientId: result.client_id,
          clientSecret: result.client_secret ?? null,
          allowedRoleIds: input.allowedRoleIds,
          exposedRoleIds: input.exposedRoleIds,
        },
        201,
      )
    }
    if (path === '/api/admin/client/update' && request.method === 'POST') {
      const {
        data: {
          id,
          name,
          publicUrl,
          description,
          discoverable,
          redirectUris,
          postLogoutRedirectUris,
          disabled,
          allowedRoleIds,
          exposedRoleIds,
        },
        icon,
        banner,
      } = await readImageMutation(
        request,
        ClientInputSchema.omit({ type: true }).extend({
          id: z.string(),
          disabled: z.boolean(),
          allowedRoleIds: RoleIdsSchema.nullable().optional(),
          exposedRoleIds: OptionalRoleIdsSchema.optional(),
        }),
        'application',
      )
      if (!(await getApplicationAccess(db, permissions, current.user.id, id)).manage)
        throw new HttpError(403, 'このアプリケーションを管理する権限がありません。')
      if (icon.file || icon.remove || banner.file || banner.remove)
        await takeRateLimit(db, `icon:${current.user.id}`, 30, 3600)
      checkRedirects([...redirectUris, ...postLogoutRedirectUris])
      await withImageMutations(icons, config, { icon, banner }, (write) =>
        db.transaction(async (tx) => {
          const [client] = await tx
            .select()
            .from(oauthClient)
            .where(eq(oauthClient.clientId, id))
            .for('update')
          if (!client || !(await getApplicationAccess(tx, permissions, current.user.id, id)).manage)
            throw new HttpError(403, 'このアプリケーションを管理する権限がありません。')
          const previous = await getApplicationRolePolicy(tx, id)
          const allowed = allowedRoleIds === undefined ? previous.allowedRoleIds : allowedRoleIds
          const exposed = exposedRoleIds ?? previous.exposedRoleIds
          const changed =
            JSON.stringify([allowed, exposed]) !==
            JSON.stringify([previous.allowedRoleIds, previous.exposedRoleIds])
          if (changed) await replaceApplicationRoles(tx, id, allowed, exposed)
          const result = await createAuth(tx, config, sendMail, flow).api.adminUpdateOAuthClient({
            headers: request.headers,
            body: {
              client_id: id,
              update: {
                client_name: name,
                scope: `openid profile email offline_access${exposed.length ? ' roles' : ''}`,
                redirect_uris: redirectUris,
                ...(postLogoutRedirectUris.length
                  ? { post_logout_redirect_uris: postLogoutRedirectUris }
                  : {}),
                disabled,
              },
            },
          })
          const image = await write({ kind: 'applications', id }, client.icon)
          // The provider accepts non-empty arrays only; explicitly clear an optional logout list.
          await tx
            .update(oauthClient)
            .set({ icon: image, uri: publicUrl, postLogoutRedirectUris })
            .where(eq(oauthClient.clientId, id))
          if (
            description !== undefined ||
            discoverable !== undefined ||
            banner.file ||
            banner.remove
          ) {
            const [profile] = await tx
              .select({ banner: applicationProfile.banner })
              .from(applicationProfile)
              .where(eq(applicationProfile.clientId, id))
            const fields = {
              description,
              discoverable,
              banner: await write({ kind: 'banners', id }, profile?.banner ?? null),
            }
            await tx
              .insert(applicationProfile)
              .values({ clientId: id, ...fields })
              .onConflictDoUpdate({ target: applicationProfile.clientId, set: fields })
          }
          if (disabled || changed) await revokeApplicationGrants(tx, id)
          await recordAudit(tx, current.user.id, 'client.updated', result.client_id)
        }),
      )
      return json({ ok: true })
    }
    if (path === '/api/admin/client/rotate' && request.method === 'POST') {
      const { id } = IdSchema.parse(await readJson(request))
      if (!(await getApplicationAccess(db, permissions, current.user.id, id)).manage)
        throw new HttpError(403, 'このアプリケーションを管理する権限がありません。')
      const result = await auth.api.rotateClientSecret({
        headers: request.headers,
        body: { client_id: id },
      })
      await recordAudit(db, current.user.id, 'client.secret_rotated', id)
      return json({ clientId: id, clientSecret: result.client_secret })
    }
    if (path === '/api/admin/client/delete' && request.method === 'POST') {
      const { id } = IdSchema.parse(await readJson(request))
      if (!(await getApplicationAccess(db, permissions, current.user.id, id)).manage)
        throw new HttpError(403, 'このアプリケーションを管理する権限がありません。')
      return await deleteApplication(async (provider, tx) => {
        await provider.api.deleteOAuthClient({ headers: request.headers, body: { client_id: id } })
        await recordAudit(tx, current.user.id, 'client.deleted', id)
        return json({ ok: true })
      })
    }
    throw new HttpError(404, '見つかりません。')
  } catch (error) {
    if (error instanceof HttpError) return json({ message: error.message }, error.status)
    if (error instanceof z.ZodError) return json({ message: '入力内容を確認してください。' }, 400)
    if (isAPIError(error)) return json({ message: error.message }, error.statusCode)
    console.error(JSON.stringify({ event: 'request.failed', path, error: 'internal_error' }))
    return json({ message: '処理に失敗しました。時間をおいて再度お試しください。' }, 500)
  }
}
