import { beforeEach, expect, it } from 'vitest'
import { env } from 'cloudflare:workers'
import { iconMutationBody } from '../src/lib/icons'
import { neonConfig } from '@neondatabase/serverless'
import { createDatabase } from '../src/server/db/database'
import { handleApi } from '../src/server/api'
import { replaceUserRoles } from '../src/server/permissions'
import { ConfigSchema } from '../src/server/config'
import { session, user } from '../src/server/db/schema'

// Only the test isolate uses the local Neon protocol proxy. Production has no proxy override.
neonConfig.wsProxy = () => '127.0.0.1:4445'
neonConfig.useSecureWebSocket = false
neonConfig.pipelineConnect = false
const config = ConfigSchema.parse({
  AUTH_BASE_URL: 'https://id.example.test',
  PASSKEY_RP_ID: 'id.example.test',
  EMAIL_FROM: 'identity@example.test',
  BOOTSTRAP_ADMIN_EMAIL: 'admin@example.test',
  DATABASE_URL: 'postgresql://postgres:postgres@localhost:4444/postgres',
  BETTER_AUTH_SECRET: 'local-worker-test-only-secret-32-characters',
})

beforeEach(async () => {
  await fetch('http://127.0.0.1:4443/__test/reset', { method: 'POST' })
})

it('runs OTP boundaries and application transactions through Workers and Neon WebSocket transport', async () => {
  const messages: { text: string }[] = []
  const cookies = new Map<string, string>()
  // Wait for the local WS/TCP close handshake after the request-scoped pool ends.
  const waitForDisconnect = () =>
    expect
      .poll(async () => {
        const stats = (await (await fetch('http://127.0.0.1:4443/__test/db-stats')).json()) as {
          activeConnections: number
        }
        return stats.activeConnections
      })
      .toBe(0)
  const call = async (path: string, body?: unknown, customHeaders?: Record<string, string>) => {
    const database = createDatabase(config.DATABASE_URL)
    try {
      const multipart = body instanceof FormData
      const form = body instanceof URLSearchParams
      const req = new Request(config.AUTH_BASE_URL + path, {
        method: body === undefined ? 'GET' : 'POST',
        headers: {
          origin: config.AUTH_BASE_URL,
          cookie: [...cookies.values()].join('; '),
          ...(multipart
            ? {}
            : { 'content-type': form ? 'application/x-www-form-urlencoded' : 'application/json' }),
          ...customHeaders,
        },
        ...(body === undefined ? {} : { body: multipart || form ? body : JSON.stringify(body) }),
      })
      const response = await handleApi(
        req,
        database.db,
        config,
        async (mail) => {
          messages.push(mail)
        },
        env,
      )
      for (const cookie of response.headers.getSetCookie()) {
        const pair = cookie.split(';')[0]!
        cookies.set(pair.split('=')[0]!, pair)
      }
      return response
    } finally {
      await database.close()
      await waitForDisconnect()
    }
  }
  expect((await call('/api/status')).status).toBe(200)
  expect(
    (await call('/api/identity/start', { email: 'admin@example.test', purpose: 'register' }))
      .status,
  ).toBe(200)
  const otp = messages[0]!.text.match(/\d{6}/)![0]
  const verified = await call('/api/identity/verify', { otp })
  expect(verified.status, await verified.clone().text()).toBe(200)
  expect(await (await call('/api/me')).json()).toMatchObject({
    session: { assurance: 'setup' },
    enrollment: { purpose: 'register', passkeyRegistered: false },
  })
  expect((await call('/api/admin/overview')).status).toBe(403)
  expect((await call('/api/auth/oauth2/consent', { accept: true })).status).toBe(403)
  const discovery = await call('/.well-known/openid-configuration')
  expect(discovery.status).toBe(200)
  expect(await discovery.json()).toMatchObject({ issuer: config.AUTH_BASE_URL })
  const jwks = await call('/api/auth/jwks')
  expect(jwks.status, await jwks.clone().text()).toBe(200)
  expect(await jwks.json()).toMatchObject({ keys: [{ alg: 'RS256', kty: 'RSA' }] })
  expect((await call('/api/auth/token')).status).toBe(404)
  // Browser ceremonies are exercised by Playwright; promote this fixture session
  // to verify nested client/ownership transactions using the Workers DB driver.
  const database = createDatabase(config.DATABASE_URL)
  try {
    await database.db.update(user).set({ onboardingComplete: true })
    const [account] = await database.db.select().from(user)
    await database.db.transaction((tx) => replaceUserRoles(tx, account!.id, ['admin']))
    await database.db.update(session).set({ assurance: 'passkey', flowId: null })
  } finally {
    await database.close()
    await waitForDisconnect()
  }
  const source = await fetch('http://127.0.0.1:4443/__test/icon')
  const photo = new File([await source.arrayBuffer()], 'photo.png', { type: 'image/png' })
  const uploaded = await call(
    '/api/account/profile',
    iconMutationBody({ name: 'Worker avatar' }, photo),
  )
  expect(uploaded.status, await uploaded.clone().text()).toBe(200)
  const profile = (await (await call('/api/me')).json()) as { user: { image: string } }
  const picture = await call(new URL(profile.user.image).pathname)
  expect(picture.status).toBe(200)
  expect(picture.headers.get('content-type')).toBe('image/jpeg')
  expect(await env.IMAGES.info(picture.body!)).toMatchObject({
    format: 'image/jpeg',
    width: 512,
    height: 512,
  })
  const localhostCallback = 'http://localhost:3000/auth/callback'
  const lanCallback = 'http://192.168.1.10:3000/auth/callback'
  const created = await call(
    '/api/admin/client',
    iconMutationBody(
      {
        name: 'Worker application',
        type: 'confidential',
        redirectUris: [localhostCallback],
        postLogoutRedirectUris: ['http://[::1]:3000/'],
        allowedRoleIds: ['admin'],
        exposedRoleIds: ['admin', 'user'],
      },
      photo,
    ),
  )
  expect(created.status, await created.clone().text()).toBe(201)
  const { clientId, clientSecret } = (await created.json()) as {
    clientId: string
    clientSecret: string
  }
  const me = (await (await call('/api/me')).json()) as { user: { id: string } }
  expect(await (await call('/api/admin/overview')).json()).toMatchObject({
    clients: [
      {
        clientId,
        createdBy: me.user.id,
        redirectUris: [localhostCallback],
        postLogoutRedirectUris: ['http://[::1]:3000/'],
        allowedRoleIds: ['admin'],
        exposedRoleIds: ['admin', 'user'],
      },
    ],
  })
  const verifier = 'worker-role-pkce-verifier-with-at-least-forty-three-characters'
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))
  const challenge = btoa(String.fromCharCode(...new Uint8Array(hash)))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=/g, '')
  const authorize = await call(
    `/api/auth/oauth2/authorize?${new URLSearchParams({
      client_id: clientId,
      response_type: 'code',
      scope: 'openid roles offline_access',
      redirect_uri: localhostCallback,
      nonce: 'worker-role-nonce',
      code_challenge: challenge,
      code_challenge_method: 'S256',
    })}`,
  )
  expect(authorize.status).toBe(302)
  const consentUrl = new URL(authorize.headers.get('location')!, config.AUTH_BASE_URL)
  const consent = await call('/api/auth/oauth2/consent', {
    accept: true,
    oauth_query: consentUrl.search.slice(1),
  })
  const target = new URL(((await consent.json()) as { url: string }).url)
  expect(target.origin + target.pathname).toBe(localhostCallback)
  const tokens = await call(
    '/api/auth/oauth2/token',
    new URLSearchParams({
      grant_type: 'authorization_code',
      code: target.searchParams.get('code')!,
      code_verifier: verifier,
      redirect_uri: localhostCallback,
    }),
    { authorization: `Basic ${btoa(`${clientId}:${clientSecret}`)}` },
  )
  expect(tokens.status, await tokens.clone().text()).toBe(200)
  const { access_token } = (await tokens.json()) as { access_token: string }
  const bearer = { authorization: `Bearer ${access_token}` }
  const claims = await call('/api/auth/oauth2/userinfo', undefined, bearer)
  expect(claims.status, await claims.clone().text()).toBe(200)
  expect(await claims.json()).toMatchObject({ 'role.admin': true, 'role.user': false })
  const update = {
    id: clientId,
    name: 'Worker application',
    redirectUris: [lanCallback],
    disabled: false,
    allowedRoleIds: ['user'],
    exposedRoleIds: ['user'],
  }
  for (const invalid of [
    { redirectUris: [lanCallback, 'http://example.test/cb'] },
    { postLogoutRedirectUris: ['http://localhost.example.test/'] },
    { redirectUris: ['http://user@localhost/cb'] },
    { redirectUris: [localhostCallback + '#fragment'] },
  ]) {
    expect((await call('/api/admin/client/update', { ...update, ...invalid })).status).toBe(400)
  }
  const updated = await call('/api/admin/client/update', update)
  expect(updated.status, await updated.clone().text()).toBe(200)
  expect((await call('/api/auth/oauth2/userinfo', undefined, bearer)).status).toBe(401)
  const denied = await call(
    `/api/auth/oauth2/authorize?${new URLSearchParams({
      client_id: clientId,
      response_type: 'code',
      scope: 'openid',
      redirect_uri: lanCallback,
      state: 'worker-denied-state',
      code_challenge: challenge,
      code_challenge_method: 'S256',
    })}`,
  )
  expect(denied.status).toBe(302)
  const deniedPage = new URL(denied.headers.get('location')!, config.AUTH_BASE_URL)
  expect(deniedPage.pathname).toBe('/access-denied')
  const returned = await call('/api/auth/oauth2/consent', {
    accept: false,
    oauth_query: deniedPage.search.slice(1),
  })
  const deniedCallback = new URL(((await returned.json()) as { url: string }).url)
  expect(deniedCallback.origin + deniedCallback.pathname).toBe(lanCallback)
  expect(deniedCallback.searchParams.get('error')).toBe('access_denied')
  expect(deniedCallback.searchParams.get('state')).toBe('worker-denied-state')
  expect(deniedCallback.searchParams.get('code')).toBeNull()
  expect((await call('/api/admin/client/rotate', { id: clientId })).status).toBe(200)
  expect((await call('/api/admin/client/delete', { id: clientId })).status).toBe(200)
  expect((await env.ICONS.list()).objects).toHaveLength(1)
  expect(
    (await call('/api/account/profile', iconMutationBody({ name: 'No avatar' }, null))).status,
  ).toBe(200)
  expect((await env.ICONS.list()).objects).toHaveLength(0)
  await waitForDisconnect()
})
