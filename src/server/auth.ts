import { betterAuth } from 'better-auth'
import { makeSignature } from 'better-auth/crypto'
import { APIError, createAuthMiddleware } from 'better-auth/api'
import { drizzleAdapter } from '@better-auth/drizzle-adapter'
import { admin, emailOTP, jwt } from 'better-auth/plugins'
import { passkey } from '@better-auth/passkey'
import { oauthProvider } from '@better-auth/oauth-provider'
import { and, eq, gt, isNull } from 'drizzle-orm'
import type { Config } from './config'
import type { Database } from './db/database'
import * as schema from './db/schema'
import { canRegister, recordAudit } from './identity'
import { passkeyName } from './passkey-name'
import { isLocalHttpRedirect } from './redirect-uri'
import { getUserAuthorization } from './permissions'
import { canUseApplication, getApplicationAccess, getApplicationRoleClaims } from './applications'
import { getApplicationCapabilities } from '../lib/permissions'

type Mailer = (message: {
  to: string
  from: string
  subject: string
  text: string
  html: string
}) => Promise<unknown>
export const createAuth = (
  db: Database,
  config: Config,
  sendMail: Mailer,
  flow: typeof schema.identityFlow.$inferSelect | null = null,
  prepareApplicationDeletion?: (clientId: string) => Promise<void>,
) =>
  betterAuth({
    appName: 'Tokuzou ID',
    baseURL: config.AUTH_BASE_URL,
    basePath: '/api/auth',
    secret: config.BETTER_AUTH_SECRET,
    trustedOrigins: [config.AUTH_BASE_URL],
    database: drizzleAdapter(db, { provider: 'pg', schema, transaction: true }),
    emailAndPassword: { enabled: false },
    disabledPaths: [
      '/token',
      '/sign-in/email-otp',
      '/email-otp/send-verification-otp',
      '/email-otp/check-verification-otp',
      '/email-otp/verify-email',
      '/email-otp/request-password-reset',
      '/email-otp/reset-password',
      '/passkey/delete-passkey',
      '/admin/create-user',
      '/admin/set-role',
      '/admin/ban-user',
      '/admin/unban-user',
      '/admin/impersonate-user',
      '/admin/remove-user',
      '/admin/set-user-password',
      '/delete-user',
      '/change-email',
      '/oauth2/create-client',
    ],
    user: {
      additionalFields: {
        onboardingComplete: { type: 'boolean', defaultValue: false, input: false },
      },
    },
    session: {
      expiresIn: 60 * 60 * 24 * 7,
      disableSessionRefresh: true,
      cookieCache: { enabled: false },
      additionalFields: {
        assurance: { type: 'string', defaultValue: 'setup', input: false },
        flowId: { type: 'string', required: false, input: false },
      },
    },
    rateLimit: { enabled: true, storage: 'database', window: 60, max: 100 },
    advanced: { ipAddress: { ipAddressHeaders: ['cf-connecting-ip'] } },
    databaseHooks: {
      user: {
        create: {
          before: async (account) => {
            if (
              !flow ||
              flow.purpose !== 'register' ||
              flow.email !== account.email ||
              !(await canRegister(
                db,
                account.email,
                config.BOOTSTRAP_ADMIN_EMAIL,
                flow.invitationId,
              ))
            )
              throw new APIError('FORBIDDEN', { message: '登録には有効な招待が必要です。' })
            return { data: { ...account, role: 'user', onboardingComplete: false } }
          },
        },
      },
      session: {
        create: {
          before: async (newSession, context) => {
            const [account] = await db
              .select()
              .from(schema.user)
              .where(eq(schema.user.id, newSession.userId))
            if (!account || account.banned)
              throw new APIError('FORBIDDEN', { message: 'このアカウントは利用できません。' })
            if (context?.path === '/passkey/verify-authentication' && account.onboardingComplete) {
              await recordAudit(db, account.id, 'session.created', account.id)
              return { data: { ...newSession, assurance: 'passkey', flowId: null } }
            }
            if (context?.path !== '/sign-in/email-otp' || !flow || flow.email !== account.email)
              throw new APIError('FORBIDDEN', { message: 'パスキーでログインしてください。' })
            if (flow.purpose === 'login') {
              if (!account.onboardingComplete)
                throw new APIError('FORBIDDEN', { message: 'アカウント登録が完了していません。' })
              const [consumed] = await db
                .update(schema.identityFlow)
                .set({ consumedAt: new Date() })
                .where(
                  and(
                    eq(schema.identityFlow.id, flow.id),
                    isNull(schema.identityFlow.consumedAt),
                    gt(schema.identityFlow.expiresAt, new Date()),
                  ),
                )
                .returning({ id: schema.identityFlow.id })
              if (!consumed)
                throw new APIError('BAD_REQUEST', { message: '確認コードを再送してください。' })
              await recordAudit(db, account.id, 'session.created', account.id)
              return { data: { ...newSession, assurance: 'email-otp', flowId: null } }
            }
            return {
              data: {
                ...newSession,
                assurance: 'setup',
                flowId: flow.id,
                expiresAt: new Date(Date.now() + 10 * 60_000),
              },
            }
          },
        },
      },
    },
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        // Image URLs are assigned only after the upload has been normalized and stored in R2.
        if (
          (ctx.path === '/update-user' && ctx.body?.image !== undefined) ||
          (ctx.path === '/oauth2/update-client' && ctx.body?.update?.logo_uri !== undefined)
        )
          throw new APIError('FORBIDDEN', {
            message: '画像はアップロード画面から変更してください。',
          })
        // Every authenticated plugin endpoint must enforce assurance, including direct API calls.
        if (
          [
            '/get-session',
            '/sign-out',
            '/email-otp/send-verification-otp',
            '/sign-in/email-otp',
            '/passkey/generate-authenticate-options',
            '/passkey/verify-authentication',
            '/jwks',
          ].includes(ctx.path) ||
          ctx.path.startsWith('/.well-known/')
        )
          return
        const token = await ctx.getSignedCookie(
          ctx.context.authCookies.sessionToken.name,
          ctx.context.secret,
        )
        const current = token ? await ctx.context.internalAdapter.findSession(token) : null
        if (
          current?.session.assurance === 'email-otp' &&
          ![
            '/oauth2/authorize',
            '/oauth2/consent',
            '/oauth2/continue',
            '/oauth2/public-client',
            '/oauth2/end-session',
            '/oauth2/end-session/confirm',
          ].includes(ctx.path)
        )
          throw new APIError('FORBIDDEN', {
            message: 'この操作にはパスキーで再ログインしてください。',
          })
        if (current?.session.assurance === 'setup') {
          const allowed = [
            '/passkey/generate-register-options',
            '/passkey/verify-registration',
            '/oauth2/authorize',
            '/oauth2/continue',
          ]
          if (!allowed.includes(ctx.path))
            throw new APIError('FORBIDDEN', { message: 'パスキーの登録を完了してください。' })
          if (!flow || flow.id !== current.session.flowId || flow.email !== current.user.email)
            throw new APIError('FORBIDDEN', { message: 'メール確認からやり直してください。' })
        }
      }),
    },
    plugins: [
      jwt({
        disableSettingJwtHeader: true,
        jwt: { issuer: config.AUTH_BASE_URL },
        jwks: { keyPairConfig: { alg: 'RS256' }, rotationInterval: 60 * 60 * 24 * 30 },
      }),
      admin({ defaultRole: 'user', adminRoles: ['admin'] }),
      emailOTP({
        otpLength: 6,
        expiresIn: 300,
        allowedAttempts: 3,
        disableSignUp: flow?.purpose !== 'register',
        // Better Auth keys sign-in codes by email. Bind login codes to their issuing flow as well.
        storeOTP:
          flow?.purpose === 'login'
            ? { hash: (otp) => makeSignature(`login:${flow.id}:${otp}`, config.BETTER_AUTH_SECRET) }
            : 'hashed',
        sendVerificationOTP: async ({ email, otp, type }) => {
          if (type !== 'sign-in')
            throw new APIError('FORBIDDEN', { message: 'このメール確認は利用できません。' })
          await sendMail({
            to: email,
            from: config.EMAIL_FROM,
            subject: 'Tokuzou ID の確認コード',
            text: `確認コード: ${otp}\n5分以内に入力してください。心当たりがなければ、このメールを破棄してください。`,
            html: `<div style="font-family:sans-serif;max-width:480px;margin:auto;padding:32px"><h2>Tokuzou ID</h2><p>確認コードを入力してください。</p><p style="font-size:36px;letter-spacing:8px">${otp}</p><p>有効期限は5分です。心当たりがなければ、このメールを破棄してください。</p></div>`,
          })
        },
      }),
      passkey({
        rpID: config.PASSKEY_RP_ID,
        rpName: 'Tokuzou ID',
        origin: config.AUTH_BASE_URL,
        authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
        registration: {
          afterVerification: async ({ verification, user: account }) => {
            if (flow && flow.purpose !== 'login' && verification.registrationInfo)
              await db
                .update(schema.identityFlow)
                .set({ credentialId: verification.registrationInfo.credential.id })
                .where(
                  and(
                    eq(schema.identityFlow.id, flow.id),
                    eq(schema.identityFlow.email, account.name),
                    isNull(schema.identityFlow.consumedAt),
                    gt(schema.identityFlow.expiresAt, new Date()),
                  ),
                )
            return { name: passkeyName(verification.registrationInfo?.aaguid) }
          },
        },
      }),
      oauthProvider({
        loginPage: '/sign-in',
        consentPage: '/consent',
        accessDeniedPage: '/access-denied',
        scopes: ['openid', 'profile', 'email', 'offline_access', 'roles'],
        authorizeUser: ({ user: account, client }) =>
          account.onboardingComplete === true && !account.banned
            ? canUseApplication(db, account.id, client.clientId)
            : false,
        extensions: [
          {
            claims: {
              idToken: ({ user: account, client, scopes }) =>
                account ? getApplicationRoleClaims(db, account.id, client.clientId, scopes) : {},
              userInfo: async ({ user: account, client, scopes }) => {
                if (!client || !(await canUseApplication(db, account.id, client.clientId)))
                  throw new APIError('UNAUTHORIZED', { error: 'invalid_token' })
                return getApplicationRoleClaims(db, account.id, client.clientId, scopes)
              },
            },
          },
        ],
        // Cloudflare Access reads email from the ID token rather than UserInfo.
        customIdTokenClaims: ({ user: account, scopes }) =>
          scopes.includes('email')
            ? { email: account.email, email_verified: account.emailVerified }
            : {},
        grantTypes: ['authorization_code', 'refresh_token'],
        allowDynamicClientRegistration: false,
        allowInsecureRedirectUri: isLocalHttpRedirect,
        clientReference: () => 'default',
        clientPrivileges: async ({ user: account, session: current, action, clientId }) => {
          if (
            account?.onboardingComplete !== true ||
            account.banned ||
            current?.assurance !== 'passkey'
          )
            return false
          const { permissions } = await getUserAuthorization(db, account.id)
          const capabilities = getApplicationCapabilities(permissions)
          if (action === 'create') return capabilities.create
          if (action === 'list') return capabilities.readAll
          if (action === 'configure-client-credentials-scopes' || !clientId) return false
          const access = await getApplicationAccess(db, permissions, account.id, clientId)
          if (action === 'delete' && access.manage) await prepareApplicationDeletion?.(clientId)
          return action === 'read' ? access.read : access.manage
        },
        postLogin: {
          page: '/enroll',
          consentReferenceId: () => undefined,
          shouldRedirect: async ({ session: current, user: account }) =>
            !['passkey', 'email-otp'].includes(String(current.assurance)) ||
            !account.onboardingComplete,
        },
      }),
    ],
  })
export type Auth = ReturnType<typeof createAuth>
