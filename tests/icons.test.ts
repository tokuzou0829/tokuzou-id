import { readFile } from 'node:fs/promises'
import { beforeAll, beforeEach, afterAll, expect, it } from 'vitest'
import { getPlatformProxy, type PlatformProxy } from 'wrangler'
import { eq } from 'drizzle-orm'
import { createTestDatabase, testConfig, setTestRoles } from './database'
import { handleApi } from '../src/server/api'
import { withImageMutations, type IconBindings } from '../src/server/icons'
import { iconMutationBody, MAX_ICON_BYTES } from '../src/lib/icons'
import { identityFlow, oauthClient, passkey, session, user } from '../src/server/db/schema'

let database: Awaited<ReturnType<typeof createTestDatabase>>
let platform: PlatformProxy<IconBindings>
let cookies: Map<string, string>
let messages: { text: string }[]
let fixture: Buffer
const file = () => new File([new Uint8Array(fixture)], 'photo.png', { type: 'image/png' })
const call = async (
  path: string,
  body?: unknown,
  origin = testConfig.AUTH_BASE_URL,
  publicURL?: string,
) => {
  const multipart = body instanceof FormData
  const response = await handleApi(
    new Request(testConfig.AUTH_BASE_URL + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        origin,
        cookie: [...cookies.values()].join('; '),
        ...(multipart ? {} : { 'content-type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: multipart ? body : JSON.stringify(body) }),
    }),
    database.db,
    { ...testConfig, R2_PUBLIC_URL: publicURL },
    async (mail) => {
      messages.push(mail)
    },
    platform.env,
  )
  for (const cookie of response.headers.getSetCookie()) {
    const pair = cookie.split(';')[0]!
    cookies.set(pair.split('=')[0]!, pair)
  }
  return response
}
const avatar = async () => (await database.db.select().from(user))[0]!.image
const key = (url: string) => new URL(url).pathname.slice('/api/icons/'.length)
const promote = async () => {
  await database.db.update(user).set({ onboardingComplete: true })
  await setTestRoles(database.db, ['admin'])
  await database.db.update(session).set({ assurance: 'passkey', flowId: null })
}
beforeAll(async () => {
  platform = await getPlatformProxy<IconBindings>({
    configPath: 'tests/wrangler.icons.jsonc',
    persist: false,
    remoteBindings: false,
    envFiles: [],
  })
  database = await createTestDatabase()
  fixture = await readFile(new URL('./fixtures/icon-stripes.png', import.meta.url))
})
beforeEach(async () => {
  await database.reset()
  const objects = await platform.env.ICONS.list()
  if (objects.objects.length)
    await platform.env.ICONS.delete(objects.objects.map((object) => object.key))
  cookies = new Map()
  messages = []
  await call('/api/identity/start', { email: 'admin@example.test', purpose: 'register' })
  await call('/api/identity/verify', { otp: messages[0]!.text.match(/\d{6}/)![0] })
})
afterAll(async () => {
  await database?.pg.close()
  await platform?.dispose()
})

it('stores only 512×512 JPEGs and replaces/removes profile images with public conditional delivery', async () => {
  await promote()
  const uploaded = await call('/api/account/profile', iconMutationBody({ name: 'Avatar' }, file()))
  expect(uploaded.status, await uploaded.clone().text()).toBe(200)
  const first = (await avatar())!
  const object = await platform.env.ICONS.get(key(first))
  expect(object!.httpMetadata!.contentType).toBe('image/jpeg')
  expect(await platform.env.IMAGES.info(object!.body)).toMatchObject({
    format: 'image/jpeg',
    width: 512,
    height: 512,
  })
  const response = await call(new URL(first).pathname)
  expect(response.headers.get('content-type')).toBe('image/jpeg')
  expect(response.headers.get('x-content-type-options')).toBe('nosniff')
  const conditional = await handleApi(
    new Request(first, { headers: { 'if-none-match': response.headers.get('etag')! } }),
    database.db,
    testConfig,
    async () => {},
    platform.env,
  )
  expect(conditional.status).toBe(304)
  const head = await handleApi(
    new Request(first, { method: 'HEAD' }),
    database.db,
    testConfig,
    async () => {},
    platform.env,
  )
  expect(head.status).toBe(200)
  expect(await head.text()).toBe('')
  expect(await (await call('/api/me')).json()).toMatchObject({ user: { image: first } })
  expect((await call('/api/account/profile', { name: 'Keep' })).status).toBe(200)
  expect(await avatar()).toBe(first)
  expect(
    (await call('/api/account/profile', iconMutationBody({ name: 'Replace' }, file()))).status,
  ).toBe(200)
  expect(await platform.env.ICONS.head(key(first))).toBeNull()
  expect((await platform.env.ICONS.list()).objects).toHaveLength(1)
  const second = (await avatar())!
  expect(
    (await call('/api/account/profile', iconMutationBody({ name: 'Remove' }, null))).status,
  ).toBe(200)
  expect(await avatar()).toBeNull()
  expect(await platform.env.ICONS.head(key(second))).toBeNull()
})

it('enforces setup, Origin, image decoding, upload size and native metadata boundaries', async () => {
  const upload = () => iconMutationBody({ name: 'Restricted' }, file())
  expect((await call('/api/account/profile', upload())).status).toBe(403)
  expect((await call('/api/identity/finish', upload())).status).toBe(403)
  await promote()
  expect((await call('/api/account/profile', upload(), 'https://foreign.example')).status).toBe(403)
  const bad = new File(
    ['<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>'],
    'bad.png',
    { type: 'image/png' },
  )
  expect(
    (await call('/api/account/profile', iconMutationBody({ name: 'Invalid' }, bad))).status,
  ).toBe(400)
  const corrupt = new File(['not an image'], 'bad.png', { type: 'image/png' })
  expect(
    (await call('/api/account/profile', iconMutationBody({ name: 'Invalid' }, corrupt))).status,
  ).toBe(400)
  const huge = new File([new Uint8Array(MAX_ICON_BYTES + 1)], 'huge.png', { type: 'image/png' })
  expect(
    (await call('/api/account/profile', iconMutationBody({ name: 'Huge' }, huge))).status,
  ).toBe(413)
  expect(
    (await call('/api/auth/update-user', { image: 'https://foreign.example/icon.svg' })).status,
  ).toBe(403)
  expect((await platform.env.ICONS.list()).objects).toHaveLength(0)
})

it('removes the avatar after account deletion and preserves it when deletion is rejected', async () => {
  await promote()
  expect(
    (await call('/api/account/profile', iconMutationBody({ name: 'Avatar' }, file()))).status,
  ).toBe(200)
  const image = (await avatar())!
  expect((await call('/api/account/delete', {})).status).toBe(409)
  expect(await platform.env.ICONS.head(key(image))).not.toBeNull()
  await setTestRoles(database.db, ['user'])
  const deleted = await call('/api/account/delete', {})
  expect(deleted.status, await deleted.clone().text()).toBe(200)
  expect(await platform.env.ICONS.head(key(image))).toBeNull()
})

it('saves a registration avatar only after the passkey and final registration checks succeed', async () => {
  const account = (await database.db.select().from(user))[0]!
  await database.db.insert(passkey).values({
    id: 'key',
    name: 'Key',
    publicKey: 'fixture',
    userId: account.id,
    credentialID: 'credential',
    counter: 0,
    deviceType: 'singleDevice',
    backedUp: false,
  })
  await database.db.update(identityFlow).set({ credentialId: 'credential' })
  const result = await call(
    '/api/identity/finish',
    iconMutationBody({ name: 'Registered' }, file()),
  )
  expect(result.status, await result.clone().text()).toBe(200)
  expect(await avatar()).toMatch(/\/api\/icons\/avatars\/.+\.jpg$/)
  expect(await database.db.select().from(session)).toHaveLength(0)
})

it.each(['/api/admin/client/delete', '/api/auth/oauth2/delete-client'])(
  'protects application images and removes their objects on replacement and deletion via %s',
  async (deletePath) => {
    await promote()
    const created = await call(
      '/api/admin/client',
      iconMutationBody(
        { name: 'App', type: 'public', redirectUris: ['https://app.example.test/callback'] },
        file(),
        file(),
      ),
    )
    expect(created.status, await created.clone().text()).toBe(201)
    const { clientId } = (await created.json()) as { clientId: string }
    const app = (await database.db.select().from(oauthClient))[0]!
    const update = {
      id: clientId,
      name: 'Changed',
      disabled: false,
      redirectUris: app.redirectUris,
      postLogoutRedirectUris: [],
    }
    const publicClient = await call(`/api/auth/oauth2/public-client?client_id=${clientId}`)
    expect(await publicClient.json()).toMatchObject({ logo_uri: app.icon })
    const profile = async () =>
      (await (await call(`/api/application/profile?client_id=${clientId}`)).json()) as {
        banner: string
      }
    const originalBanner = (await profile()).banner
    expect(originalBanner).toContain('/banners/')
    await database.db.insert(user).values({
      id: 'other',
      name: 'Other',
      email: 'other@example.test',
      role: 'user',
      emailVerified: true,
      onboardingComplete: true,
    })
    await setTestRoles(database.db, ['user'], 'other')
    await database.db.update(session).set({ userId: 'other' })
    expect(
      (await call('/api/admin/client/update', iconMutationBody(update, undefined, file()))).status,
    ).toBe(403)
    expect((await platform.env.ICONS.list()).objects).toHaveLength(2)
    const admin = (await database.db.select().from(user).where(eq(user.role, 'admin')))[0]!
    await database.db.update(session).set({ userId: admin.id })
    expect(
      (
        await call('/api/auth/oauth2/update-client', {
          client_id: clientId,
          update: { logo_uri: 'https://foreign.example/icon' },
        })
      ).status,
    ).toBe(403)
    expect((await call('/api/admin/client/update', iconMutationBody(update, file()))).status).toBe(
      200,
    )
    expect(await platform.env.ICONS.head(key(app.icon!))).toBeNull()
    expect((await profile()).banner).toBe(originalBanner)
    expect(
      (await call('/api/admin/client/update', iconMutationBody(update, undefined, file()))).status,
    ).toBe(200)
    expect(await platform.env.ICONS.head(key(originalBanner))).toBeNull()
    expect((await platform.env.ICONS.list()).objects).toHaveLength(2)
    expect(
      (
        await call(
          deletePath,
          deletePath === '/api/admin/client/delete' ? { id: clientId } : { client_id: clientId },
        )
      ).ok,
    ).toBe(true)
    expect((await platform.env.ICONS.list()).objects).toHaveLength(0)
  },
)

it('compensates failed database writes without removing the previous icon or another resource icon', async () => {
  await promote()
  await call('/api/account/profile', iconMutationBody({ name: 'Before' }, file()))
  const previous = (await avatar())!
  const account = (await database.db.select().from(user))[0]!
  await expect(
    withImageMutations(
      platform.env,
      testConfig,
      { icon: { file: file(), remove: false } },
      async (write) => {
        await write({ kind: 'avatars', id: account.id }, previous)
        throw new Error('transaction failed')
      },
    ),
  ).rejects.toThrow('transaction failed')
  expect(await platform.env.ICONS.head(key(previous))).not.toBeNull()
  expect((await platform.env.ICONS.list()).objects).toHaveLength(1)
  await withImageMutations(platform.env, testConfig, { icon: { remove: true } }, (write) =>
    write({ kind: 'avatars', id: 'another-user' }, previous),
  )
  expect(await platform.env.ICONS.head(key(previous))).not.toBeNull()
})

it('persists public R2 URLs and removes old versions without touching other resource keys', async () => {
  await promote()
  const publicURL = 'https://pub-identity-test.r2.dev'
  const upload = () =>
    call(
      '/api/account/profile',
      iconMutationBody({ name: 'Public avatar' }, file()),
      testConfig.AUTH_BASE_URL,
      publicURL,
    )
  expect((await upload()).status).toBe(200)
  const first = (await avatar())!
  expect(first).toMatch(
    /^https:\/\/pub-identity-test\.r2\.dev\/avatars\/[a-f0-9]{32}\/[a-f0-9-]{36}\.jpg$/,
  )
  const firstKey = new URL(first).pathname.slice(1)
  expect(await platform.env.ICONS.head(firstKey)).not.toBeNull()
  expect((await upload()).status).toBe(200)
  expect(await platform.env.ICONS.head(firstKey)).toBeNull()
  expect((await platform.env.ICONS.list()).objects).toHaveLength(1)
  expect(
    (
      await call(
        '/api/account/profile',
        iconMutationBody({ name: 'Remove' }, null),
        testConfig.AUTH_BASE_URL,
        publicURL,
      )
    ).status,
  ).toBe(200)
  expect((await platform.env.ICONS.list()).objects).toHaveLength(0)
})
