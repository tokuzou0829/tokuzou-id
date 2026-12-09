import { expect, test, type Page, type CDPSession } from '@playwright/test'
import { testAppOrigin } from '../config'
import { createLocalJWKSet, jwtVerify, type JSONWebKeySet } from 'jose'

let authenticator: { client: CDPSession; id: string }

const mailbox = async (page: Page, email: string) => {
  const response = await page.request.get(
    `http://127.0.0.1:4443/__test/mail?email=${encodeURIComponent(email)}`,
  )
  const mail = (await response.json()) as { text: string }[]
  return mail.at(-1)!.text.match(/\d{6}/)![0]!
}
const completeRegistration = async (
  page: Page,
  email: string,
  name: string,
  inviteCode?: string,
  codeEntry: 'url' | 'manual' = 'url',
  picture?: string,
) => {
  await expect(page.getByLabel('招待コード', { exact: true })).toHaveCount(0)
  await page.getByLabel('メールアドレス', { exact: true }).fill(email)
  await page.getByRole('button', { name: '続ける', exact: true }).click()
  if (inviteCode && codeEntry === 'manual') {
    await expect(page.getByRole('heading', { name: '招待コード', exact: true })).toBeVisible()
    const unsent = await page.request.get(
      `http://127.0.0.1:4443/__test/mail?email=${encodeURIComponent(email)}`,
    )
    expect(await unsent.json()).toEqual([])
    await page.getByLabel('招待コード', { exact: true }).fill(inviteCode)
    await page.getByRole('button', { name: '確認コードを送信' }).click()
  }
  await expect(page.getByLabel('確認コード', { exact: true })).toBeVisible()
  await page.getByLabel('確認コード', { exact: true }).fill(await mailbox(page, email))
  await page.getByRole('button', { name: 'メールアドレスを確認' }).click()
  await expect(page.getByRole('heading', { name: 'パスキーを登録' })).toBeVisible()
  await expect(page.getByLabel('パスキーの名前', { exact: true })).toHaveCount(0)
  await expect(page.getByLabel('表示名', { exact: true })).toHaveCount(0)
  await page.getByRole('button', { name: 'パスキーを登録', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'プロフィールを登録' })).toBeVisible()
  await page.reload()
  await expect(page.getByRole('heading', { name: 'プロフィールを登録' })).toBeVisible()
  if (picture) await page.getByLabel('プロフィール画像', { exact: true }).setInputFiles(picture)
  await page.getByLabel('表示名', { exact: true }).fill(name)
  await page.getByRole('button', { name: '登録を完了', exact: true }).click()
  await expect(page).toHaveURL(/\/sign-in(?:\?|$)/)
}
const enroll = async (
  page: Page,
  email: string,
  name: string,
  inviteCode?: string,
  codeEntry: 'url' | 'manual' = 'url',
) => {
  await page.goto(
    inviteCode && codeEntry === 'url'
      ? `/register?invite=${encodeURIComponent(inviteCode)}`
      : '/register',
  )
  await completeRegistration(page, email, name, inviteCode, codeEntry)
  await page.getByRole('button', { name: 'パスキーでログイン' }).click()
  await expect(page).toHaveURL(/\/dashboard$/)
  await expect(page.getByRole('heading', { name: '概要' })).toBeVisible()
  await page.screenshot({ path: 'test-results/dashboard-desktop.png', fullPage: true })
}

test.beforeEach(async ({ page, request }) => {
  await request.post('http://127.0.0.1:4443/__test/reset')
  const client = await page.context().newCDPSession(page)
  await client.send('WebAuthn.enable')
  const { authenticatorId } = await client.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      transport: 'internal',
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  })
  authenticator = { client, id: authenticatorId }
})

const signInWithEmail = async (page: Page, email: string) => {
  const address = page.getByLabel('メールアドレス', { exact: true })
  await expect(address).toHaveAttribute('autocomplete', 'email')
  await expect(address).toHaveAttribute('name', 'email')
  await expect(address).toHaveAttribute('type', 'email')
  // Some autofill providers populate the DOM without dispatching an input event.
  await address.evaluate((field: HTMLInputElement, value) => {
    field.value = value
  }, email)
  await page.getByRole('button', { name: '確認コードを送信' }).click()
  const field = page.getByLabel('確認コード', { exact: true })
  await expect(field).toHaveAttribute('autocomplete', 'one-time-code')
  await expect(field).toHaveAttribute('inputmode', 'numeric')
  await expect(page.getByText(email, { exact: true })).toBeVisible()
  await field.fill(await mailbox(page, email))
  await page.getByRole('button', { name: 'ログイン', exact: true }).click()
}

test('offers email in sign-in help for passkey users and as the primary action on unsupported browsers', async ({
  page,
}) => {
  const email = 'admin@example.test'
  await enroll(page, email, '管理者')
  await page.context().clearCookies()
  await page.request.post('http://127.0.0.1:4443/__test/clear-throttle')
  await page.goto('/sign-in')
  const help = page.getByText('ログインに困っていますか？', { exact: true })
  const temporaryLogin = page.getByRole('button', { name: '一時的にメールでログイン' })
  const recovery = page.getByRole('link', { name: 'アカウントの復旧' })
  await expect(page.getByRole('button', { name: 'パスキーでログイン', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'メールでログイン', exact: true })).toBeHidden()
  await expect(temporaryLogin).toBeHidden()
  await expect(recovery).toBeHidden()
  await page.evaluate(() => {
    navigator.credentials.get = async () => {
      throw new DOMException('Cancelled', 'NotAllowedError')
    }
  })
  await page.getByRole('button', { name: 'パスキーでログイン' }).click()
  await expect(page.getByRole('alert')).toContainText('パスキーで認証できませんでした')
  await help.press('Enter')
  await expect(recovery).toBeVisible()
  await temporaryLogin.click()
  await signInWithEmail(page, email)
  await expect(page).toHaveURL(/\/dashboard$/)
  await expect(page.getByRole('link', { name: 'ロール', exact: true })).toHaveCount(0)
  await page.getByRole('link', { name: 'アカウント設定' }).click()
  await expect(page.getByRole('button', { name: 'アカウントを削除' })).toHaveCount(0)
  await page.getByRole('tab', { name: 'パスキー' }).click()
  await expect(page.getByRole('link', { name: /パスキーで再ログイン/ })).toBeVisible()
  await page.context().clearCookies()
  await page.request.post('http://127.0.0.1:4443/__test/clear-throttle')
  await page.addInitScript(() => {
    Object.defineProperty(window, 'PublicKeyCredential', { value: undefined })
  })
  await page.goto('/sign-in')
  await expect(page.getByRole('button', { name: 'メールでログイン', exact: true })).toBeVisible()
  await expect(page.getByLabel('メールアドレス', { exact: true })).toBeHidden()
  await expect(page.getByRole('button', { name: /パスキー/ })).toHaveCount(0)
  await help.click()
  await expect(recovery).toBeVisible()
  await expect(temporaryLogin).toHaveCount(0)
  await page.getByRole('button', { name: 'メールでログイン', exact: true }).click()
  await signInWithEmail(page, email)
  await expect(page).toHaveURL(/\/dashboard$/)
})

test('registers with a real WebAuthn ceremony and manages the workspace', async ({ page }) => {
  await enroll(page, 'admin@example.test', '管理者')
  await page.getByRole('link', { name: '設定', exact: true }).click()
  await page.getByRole('switch', { name: '公開登録を許可する' }).click()
  await expect(page.getByRole('switch', { name: '公開登録を許可する' })).toBeChecked()
  await expect(page.getByRole('status')).toContainText('公開登録を有効')
  await page.getByRole('link', { name: 'アプリケーション', exact: true }).click()
  await page.getByRole('link', { name: 'アプリを追加', exact: true }).first().click()
  await page.getByLabel('アプリ名', { exact: true }).fill('テストアプリ')
  await page
    .getByLabel('リダイレクト URI', { exact: true })
    .fill('https://app.example.test/callback')
  await page.getByRole('button', { name: '保存する', exact: true }).click()
  await expect(page.getByRole('heading', { name: '接続情報を保存してください。' })).toBeVisible()
  await page.getByRole('link', { name: '保存しました', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'テストアプリ' })).toBeVisible()
  await page.getByRole('link', { name: 'アカウント', exact: true }).click()
  await page.getByRole('tab', { name: 'パスキー', exact: true }).click()
  const keyNames = page.getByRole('textbox', { name: 'パスキーの名前', exact: true })
  await expect(keyNames).toHaveCount(1)
  await expect(keyNames.first()).toHaveValue('パスキー')
  await expect(page.getByLabel('新しいパスキーの名前')).toHaveCount(0)
  await authenticator.client.send('WebAuthn.removeVirtualAuthenticator', {
    authenticatorId: authenticator.id,
  })
  await authenticator.client.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      transport: 'internal',
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  })
  await page.getByRole('button', { name: '追加', exact: true }).click()
  await expect(page.getByRole('status')).toContainText('パスキーを追加')
  await expect(keyNames).toHaveCount(2)
  await expect(keyNames.nth(1)).toHaveValue('パスキー')
  await keyNames.nth(1).fill('予備のパスキー')
  await page.getByRole('button', { name: '名前を保存', exact: true }).nth(1).click()
  await expect(page.getByRole('status')).toContainText('パスキーの名前を変更')
  const keys = (await (await page.request.get('/api/account')).json()) as {
    passkeys: { name: string }[]
  }
  expect(keys.passkeys.map((key) => key.name).sort()).toEqual(['パスキー', '予備のパスキー'])
  await page.screenshot({ path: 'test-results/account-desktop.png', fullPage: true })
  await page.setViewportSize({ width: 390, height: 844 })
  const accountTabBar = page.getByRole('tablist')
  expect(
    await accountTabBar.evaluate((list) => {
      const bounds = list.getBoundingClientRect()
      return [...list.querySelectorAll('[role="tab"]')].every((tab) => {
        const rect = tab.getBoundingClientRect()
        return (
          rect.height >= 36 &&
          rect.top >= bounds.top &&
          rect.bottom <= bounds.bottom &&
          rect.left >= bounds.left &&
          rect.right <= bounds.right
        )
      })
    }),
  ).toBe(true)
  await page.screenshot({
    path: 'test-results/account-tabs-mobile.png',
    fullPage: true,
    animations: 'disabled',
  })
  await page.getByRole('button', { name: 'メニューを開く' }).click()
  await expect(page.getByRole('navigation', { name: 'メインナビゲーション' })).toBeVisible()
  await page.getByRole('link', { name: '概要', exact: true }).click()
  await expect(page.getByRole('heading', { name: '概要' })).toBeVisible()
  await expect
    .poll(() => page.locator('aside').evaluate((el) => el.getBoundingClientRect().right))
    .toBeLessThanOrEqual(0)
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
    .toBe(true)
  await page.screenshot({ path: 'test-results/dashboard-mobile.png', fullPage: true })
})

test('saves application role policies and discloses scoped role claims through the browser flow', async ({
  page,
}) => {
  await enroll(page, 'admin@example.test', '管理者')
  await page.getByRole('link', { name: 'アプリケーション', exact: true }).click()
  await page.getByRole('link', { name: 'アプリを追加', exact: true }).first().click()
  await page.getByLabel('アプリ名', { exact: true }).fill('ロール連携アプリ')
  await page.getByLabel('アプリの種類', { exact: true }).click()
  await page.getByRole('option', { name: 'SPA（Public）', exact: true }).click()
  await page.getByLabel('リダイレクト URI', { exact: true }).fill(`${testAppOrigin}/callback`)
  await page.getByLabel('利用できるユーザー', { exact: true }).click()
  await page.getByRole('option', { name: '指定したロールを持つユーザー', exact: true }).click()
  const allowed = page.getByRole('group', { name: '利用を許可するロール', exact: true })
  const exposed = page.getByRole('group', { name: 'クレームとして公開するロール', exact: true })
  await expect(page.getByRole('button', { name: '保存する', exact: true })).toBeDisabled()
  await allowed.getByRole('checkbox', { name: '一般', exact: true }).check()
  await exposed.getByRole('checkbox', { name: '管理者', exact: true }).check()
  await exposed.getByRole('checkbox', { name: '一般', exact: true }).check()
  await page.getByRole('button', { name: '保存する', exact: true }).click()
  await expect(page.getByRole('heading', { name: '接続情報を保存してください。' })).toBeVisible()
  await page.getByRole('link', { name: '保存しました', exact: true }).click()
  const overview = await (await page.request.get('/api/admin/overview')).json()
  const client = overview.clients[0] as {
    clientId: string
    allowedRoleIds: string[]
    exposedRoleIds: string[]
  }
  expect(client.allowedRoleIds).toEqual(['user'])
  expect(client.exposedRoleIds).toEqual(['admin', 'user'])
  const verifier = 'browser-role-policy-verifier-long-enough-for-pkce-123456789'
  const challenge = await page.evaluate(async (value) => {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))
    return btoa(String.fromCharCode(...new Uint8Array(digest)))
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=/g, '')
  }, verifier)
  const authorization = `/api/auth/oauth2/authorize?${new URLSearchParams({
    response_type: 'code',
    client_id: client.clientId,
    redirect_uri: `${testAppOrigin}/callback`,
    scope: 'openid roles',
    state: 'browser-role-state',
    nonce: 'browser-role-nonce',
    code_challenge: challenge,
    code_challenge_method: 'S256',
  })}`
  const denied = await page.request.get(authorization, { maxRedirects: 0 })
  expect(new URL(denied.headers().location!, testAppOrigin).pathname).toBe('/access-denied')
  await page.request.post('/api/auth/sign-out', { headers: { origin: testAppOrigin }, data: {} })
  await page.goto(authorization)
  await expect(page.getByRole('heading', { name: 'ログイン', exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'パスキーでログイン', exact: true }).click()
  await expect(
    page.getByRole('heading', { name: /^このアプリに\s*アクセスできません$/ }),
  ).toBeVisible()
  await expect(
    page.getByText('ロール連携アプリを利用する権限がありません。', { exact: false }),
  ).toBeVisible()
  await expect(page.getByRole('button', { name: '連携を許可', exact: true })).toHaveCount(0)
  await expect(page.getByRole('button', { name: '元のアプリに戻る', exact: true })).toBeEnabled()
  await page.screenshot({
    path: 'test-results/authorization-denied-desktop.png',
    fullPage: true,
    animations: 'disabled',
  })
  await page.setViewportSize({ width: 390, height: 844 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await page.screenshot({
    path: 'test-results/authorization-denied-mobile.png',
    fullPage: true,
    animations: 'disabled',
  })
  await page.getByRole('button', { name: '元のアプリに戻る', exact: true }).click()
  await expect(page).toHaveURL(/\/callback\?.*error=access_denied/)
  const callbackError = new URL(page.url()).searchParams
  expect(callbackError.get('state')).toBe('browser-role-state')
  expect(callbackError.get('code')).toBeNull()
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.goto('/applications')
  await page.getByRole('link', { name: 'ロール連携アプリを編集', exact: true }).click()
  await expect(page).toHaveURL(new RegExp(`/applications/${client.clientId}/edit`))
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await page.reload()
  await expect(allowed.getByRole('checkbox', { name: '一般', exact: true })).toBeChecked()
  await expect(allowed.getByRole('checkbox', { name: '管理者', exact: true })).not.toBeChecked()
  await expect(exposed.getByRole('checkbox', { name: '一般', exact: true })).toBeChecked()
  await allowed.getByRole('checkbox', { name: '管理者', exact: true }).check()
  await exposed.getByRole('checkbox', { name: '一般', exact: true }).uncheck()
  await page.evaluate(() => window.scrollTo(0, 0))
  await page.screenshot({ path: 'test-results/application-edit-page-desktop.png', fullPage: true })
  await page.setViewportSize({ width: 390, height: 844 })
  await page.evaluate(() => window.scrollTo(0, 0))
  await page.screenshot({ path: 'test-results/application-edit-page-mobile.png', fullPage: true })
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  )
  await page.getByRole('button', { name: '保存する', exact: true }).click()
  await expect(page.getByRole('status')).toContainText('アプリケーションを保存しました。')
  await expect(page).toHaveURL(new RegExp(`/applications/${client.clientId}/edit`))
  await expect(page.getByLabel('アプリ名', { exact: true })).toHaveValue('ロール連携アプリ')
  await page.reload()
  await expect(allowed.getByRole('checkbox', { name: '管理者', exact: true })).toBeChecked()
  await expect(exposed.getByRole('checkbox', { name: '一般', exact: true })).not.toBeChecked()
  await page.getByLabel('アプリ名', { exact: true }).fill('未保存の変更')
  await page.getByRole('link', { name: 'キャンセル', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'ロール連携アプリ', exact: true })).toBeVisible()
  await page.goto(authorization)
  await expect(page.getByText('ロールの所属状況の参照', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: '連携を許可', exact: true }).click()
  await expect(page).toHaveURL(/\/callback\?.*code=/)
  const response = await page.request.post('/api/auth/oauth2/token', {
    form: {
      grant_type: 'authorization_code',
      client_id: client.clientId,
      code: new URL(page.url()).searchParams.get('code')!,
      redirect_uri: `${testAppOrigin}/callback`,
      code_verifier: verifier,
    },
  })
  expect(response.status(), await response.text()).toBe(200)
  const tokens = (await response.json()) as { id_token: string; access_token: string }
  const keys = (await (await page.request.get('/api/auth/jwks')).json()) as JSONWebKeySet
  const verified = await jwtVerify(tokens.id_token, createLocalJWKSet(keys), {
    issuer: testAppOrigin,
    audience: client.clientId,
  })
  expect(verified.payload['role.admin']).toBe(true)
  expect(verified.payload['role.user']).toBeUndefined()
  const info = await page.request.get('/api/auth/oauth2/userinfo', {
    headers: { authorization: `Bearer ${tokens.access_token}` },
  })
  expect(await info.json()).toMatchObject({ 'role.admin': true })
  await page.goto('/applications/missing/edit')
  await expect(page.getByRole('alert')).toContainText(
    'アプリケーションが見つからないか、編集権限がありません。',
  )
  await expect(page.getByLabel('アプリ名', { exact: true })).toHaveCount(0)
})

test('preserves OIDC authorization through email-invited registration and profile completion', async ({
  page,
}) => {
  await enroll(page, 'admin@example.test', '管理者')
  const response = await page.request.post('/api/admin/client', {
    headers: { origin: testAppOrigin },
    data: {
      name: 'ブラウザー RP',
      type: 'public',
      redirectUris: [`${testAppOrigin}/callback`],
    },
  })
  expect(response.status(), await response.text()).toBe(201)
  const { clientId } = (await response.json()) as { clientId: string }
  const invitation = await page.request.post('/api/admin/invite', {
    headers: { origin: testAppOrigin },
    data: { email: 'oidc-member@example.test' },
  })
  expect(invitation.status()).toBe(200)
  await page.request.post('/api/auth/sign-out', {
    headers: { origin: testAppOrigin },
    data: {},
  })
  const verifier = 'e2e-verifier-that-is-at-least-forty-three-characters-123456'
  const challenge = await page.evaluate(async (value) => {
    const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))
    return btoa(String.fromCharCode(...new Uint8Array(hash)))
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=/g, '')
  }, verifier)
  const authorizeUrl = `/api/auth/oauth2/authorize?${new URLSearchParams({ response_type: 'code', client_id: clientId, redirect_uri: `${testAppOrigin}/callback`, scope: 'openid profile offline_access', claims: JSON.stringify({ id_token: { email: null, email_verified: { essential: true } } }), state: 'browser-state', nonce: 'browser-nonce', code_challenge: challenge, code_challenge_method: 'S256' })}`
  await page.goto(authorizeUrl)
  await expect(page.getByRole('heading', { name: 'ログイン' })).toBeVisible()
  const authorization = new URL(page.url()).search
  await authenticator.client.send('WebAuthn.removeVirtualAuthenticator', {
    authenticatorId: authenticator.id,
  })
  await authenticator.client.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      transport: 'internal',
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  })
  await page.getByRole('link', { name: 'アカウント登録', exact: true }).click()
  expect(new URL(page.url()).search).toBe(authorization)
  await completeRegistration(
    page,
    'oidc-member@example.test',
    '連携メンバー',
    undefined,
    'url',
    'tests/fixtures/icon-stripes.png',
  )
  expect(new URL(page.url()).search).toBe(authorization)
  await page.getByRole('button', { name: 'パスキーでログイン' }).click()
  await expect(page.getByRole('heading', { name: 'ブラウザー RPと連携' })).toBeVisible()
  await expect(
    page.getByRole('list', { name: '要求されている情報と権限' }).getByText('メールアドレスの参照'),
  ).toBeVisible()
  await page.getByRole('button', { name: '連携を許可' }).click()
  await expect(page).toHaveURL(/\/callback\?.*code=/)
  const code = new URL(page.url()).searchParams.get('code')!
  const tokens = await page.request.post('/api/auth/oauth2/token', {
    form: {
      grant_type: 'authorization_code',
      client_id: clientId,
      code,
      redirect_uri: `${testAppOrigin}/callback`,
      code_verifier: verifier,
    },
  })
  expect(tokens.status(), await tokens.text()).toBe(200)
  const { access_token, id_token } = (await tokens.json()) as {
    access_token: string
    id_token: string
  }
  const jwks = await page.request.get('/api/auth/jwks')
  const keys = (await jwks.json()) as JSONWebKeySet
  const verified = await jwtVerify(id_token, createLocalJWKSet(keys), {
    issuer: testAppOrigin,
    audience: clientId,
  })
  expect(verified.payload).toMatchObject({
    email: 'oidc-member@example.test',
    email_verified: true,
    nonce: 'browser-nonce',
  })
  const info = await page.request.get('/api/auth/oauth2/userinfo', {
    headers: { authorization: `Bearer ${access_token}` },
  })
  expect(info.status()).toBe(200)
  const userInfo = await info.json()
  expect(userInfo).not.toHaveProperty('email')
  expect(userInfo).not.toHaveProperty('email_verified')
  expect(userInfo).toMatchObject({
    name: '連携メンバー',
    picture: expect.stringMatching(/\/api\/icons\/avatars\/.+\.jpg$/),
  })
  await page.context().clearCookies()
  await page.request.post('http://127.0.0.1:4443/__test/clear-throttle')
  await page.goto(`${authorizeUrl}&prompt=consent`)
  await page.getByText('ログインに困っていますか？', { exact: true }).click()
  await page.getByRole('button', { name: '一時的にメールでログイン' }).click()
  await signInWithEmail(page, 'oidc-member@example.test')
  await expect(page.getByRole('heading', { name: 'ブラウザー RPと連携' })).toBeVisible()
  await page.getByRole('button', { name: '連携を許可' }).click()
  await expect(page).toHaveURL(/\/callback\?.*code=/)
  const callback = new URL(page.url())
  expect(callback.searchParams.get('state')).toBe('browser-state')
  const emailTokens = await page.request.post('/api/auth/oauth2/token', {
    form: {
      grant_type: 'authorization_code',
      client_id: clientId,
      code: callback.searchParams.get('code')!,
      redirect_uri: `${testAppOrigin}/callback`,
      code_verifier: verifier,
    },
  })
  expect(emailTokens.status(), await emailTokens.text()).toBe(200)
})

test('recovers an account with OTP and replaces its previous passkey and sessions', async ({
  page,
}) => {
  await enroll(page, 'admin@example.test', '管理者')
  const oldCookies = (await page.context().cookies())
    .map((cookie) => `${cookie.name}=${cookie.value}`)
    .join('; ')
  await page.request.post('http://127.0.0.1:4443/__test/clear-throttle')
  await page.goto('/sign-in')
  await page.getByText('ログインに困っていますか？', { exact: true }).click()
  await page.getByRole('link', { name: 'アカウントの復旧' }).click()
  await page.getByLabel('メールアドレス', { exact: true }).fill('admin@example.test')
  await page.getByRole('button', { name: '確認コードを送信' }).click()
  await expect(page.getByLabel('確認コード', { exact: true })).toBeVisible()
  await page
    .getByLabel('確認コード', { exact: true })
    .fill(await mailbox(page, 'admin@example.test'))
  await page.getByRole('button', { name: 'メールアドレスを確認' }).click()
  await expect(page.getByRole('heading', { name: 'パスキーを登録' })).toBeVisible()
  await authenticator.client.send('WebAuthn.removeVirtualAuthenticator', {
    authenticatorId: authenticator.id,
  })
  await authenticator.client.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      transport: 'internal',
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  })
  await expect(page.getByLabel('パスキーの名前', { exact: true })).toHaveCount(0)
  await page.getByRole('button', { name: 'パスキーを登録', exact: true }).click()
  await expect(page).toHaveURL(/\/sign-in(?:\?|$)/)
  const oldSession = await page.request.get('/api/me', { headers: { cookie: oldCookies } })
  expect(oldSession.status()).toBe(401)
  await page.getByRole('button', { name: 'パスキーでログイン' }).click()
  await expect(page).toHaveURL(/\/dashboard$/)
  const account = (await (await page.request.get('/api/account')).json()) as {
    passkeys: { name: string }[]
    sessions: unknown[]
  }
  expect(account.passkeys.map((key) => key.name)).toEqual(['パスキー'])
  expect(account.sessions).toHaveLength(1)
})

test('creates limited invitation codes, grants roles, and restricts applications without permission', async ({
  page,
  browser,
}) => {
  await enroll(page, 'admin@example.test', '管理者')
  await page.getByRole('link', { name: 'ロール', exact: true }).click()
  await page.getByRole('button', { name: 'ロールを追加', exact: true }).click()
  await page.getByLabel('ID', { exact: true }).fill('support')
  await page.getByLabel('名前', { exact: true }).fill('サポート')
  await page.getByRole('checkbox', { name: 'ユーザーの閲覧', exact: true }).check()
  await page.getByRole('button', { name: '保存', exact: true }).click()
  await expect(page.getByRole('cell', { name: 'サポート', exact: true })).toBeVisible()
  await page.getByRole('link', { name: '招待', exact: true }).click()
  await page.getByRole('button', { name: 'メールで招待', exact: true }).click()
  await page.getByLabel('メールアドレス', { exact: true }).fill('mail-multi@example.test')
  await page.getByRole('checkbox', { name: 'サポート', exact: true }).check()
  await page.getByRole('button', { name: '送信', exact: true }).click()
  await expect(page.getByRole('status')).toContainText('招待メールを送信しました')
  const mailInvites = await (await page.request.get('/api/admin/overview')).json()
  expect(
    mailInvites.invitations.find(
      (entry: { email: string | null }) => entry.email === 'mail-multi@example.test',
    ).roleIds,
  ).toEqual(['support', 'user'])
  await page.getByRole('button', { name: '招待コードを作成', exact: true }).click()
  await page.getByLabel('名前', { exact: true }).fill('サポートメンバー')
  await page.getByRole('checkbox', { name: 'サポート', exact: true }).check()
  await page.screenshot({ path: 'test-results/invitation-multiple-roles.png', fullPage: true })
  await page.getByLabel('利用上限', { exact: true }).fill('2')
  await page.getByRole('button', { name: '作成', exact: true }).click()
  const codeDialog = page.getByRole('dialog', { name: '招待コード', exact: true })
  await expect(codeDialog).toBeVisible()
  const code = await codeDialog.locator('code').first().innerText()
  expect(code).toMatch(/^[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}$/)
  await codeDialog.getByRole('button', { name: '閉じる', exact: true }).click()
  for (const email of ['support-one@example.test', 'support-two@example.test']) {
    const context = await browser.newContext()
    const member = await context.newPage()
    const cdp = await context.newCDPSession(member)
    await cdp.send('WebAuthn.enable')
    await cdp.send('WebAuthn.addVirtualAuthenticator', {
      options: {
        protocol: 'ctap2',
        transport: 'internal',
        hasResidentKey: true,
        hasUserVerification: true,
        isUserVerified: true,
        automaticPresenceSimulation: true,
      },
    })
    await enroll(member, email, 'サポート', code, email.includes('one') ? 'manual' : 'url')
    const assigned = await (await member.request.get('/api/me')).json()
    expect(assigned.user.roleIds).toEqual(['support', 'user'])
    await expect(member.getByRole('link', { name: 'アプリケーション', exact: true })).toHaveCount(0)
    await expect(member.getByRole('link', { name: 'ユーザー', exact: true })).toBeVisible()
    const denied = await member.request.post('/api/admin/client', {
      headers: { origin: testAppOrigin },
      data: { name: 'Forbidden', type: 'public', redirectUris: ['https://app.example/cb'] },
    })
    expect(denied.status()).toBe(403)
    await member.goto('/applications')
    await expect(member.getByRole('alert')).toContainText('表示権限がありません')
    if (email.includes('two')) {
      await member.getByRole('link', { name: 'アカウント', exact: true }).click()
      await member.getByRole('button', { name: 'アカウントを削除', exact: true }).click()
      await member.getByRole('button', { name: 'キャンセル', exact: true }).click()
      expect((await member.request.get('/api/me')).status()).toBe(200)
      await member.getByRole('button', { name: 'アカウントを削除', exact: true }).click()
      await member.getByRole('button', { name: '確認して実行', exact: true }).click()
      await expect(member).toHaveURL(/\/sign-in$/)
      expect((await member.request.get('/api/me')).status()).toBe(401)
    }
    await context.close()
  }
  await page.reload()
  const row = page.getByRole('row').filter({ hasText: 'サポートメンバー' })
  await expect(row).toContainText('2 / 2')
  await expect(row).toContainText('上限到達')
  await row.getByRole('button', { name: '削除', exact: true }).click()
  await page.getByRole('button', { name: '確認して実行', exact: true }).click()
  await expect(row).toHaveCount(0)
  await expect(page.getByRole('status')).toContainText('招待を削除しました')
  await page.getByRole('link', { name: 'ユーザー', exact: true }).click()
  const memberRow = page.getByRole('row').filter({ hasText: 'support-one@example.test' })
  await memberRow.getByRole('button', { name: 'ロールを変更', exact: true }).click()
  await page.getByRole('checkbox', { name: '管理者', exact: true }).check()
  await page.getByRole('button', { name: '保存', exact: true }).click()
  await expect(memberRow).toContainText('管理者')
  await page.screenshot({ path: 'test-results/users-monochrome.png', fullPage: true })
  await page.getByLabel('ユーザーを検索', { exact: true }).fill('support-one')
  await page.getByRole('button', { name: '検索', exact: true }).click()
  await expect(page.getByRole('row')).toHaveCount(2)
  const actions = memberRow.getByRole('button', {
    name: 'support-one@example.testの操作',
    exact: true,
  })
  await actions.click()
  await page.getByRole('menuitem', { name: '停止', exact: true }).click()
  await expect(page.getByRole('alertdialog')).toContainText('このユーザーを停止しますか？')
  await page.getByRole('button', { name: 'キャンセル', exact: true }).click()
  await expect(actions).toBeFocused()
  await actions.press('Enter')
  await page.getByRole('menuitem', { name: '削除', exact: true }).click()
  await page.getByRole('button', { name: 'キャンセル', exact: true }).click()
  await expect(actions).toBeFocused()
  await actions.click()
  await page.getByRole('menuitem', { name: '削除', exact: true }).click()
  await expect(page.getByRole('alertdialog')).toContainText('support-one@example.test')
  await page.getByRole('button', { name: '確認して実行', exact: true }).click()
  await expect(memberRow).toHaveCount(0)
  await expect(page.getByRole('status')).toContainText('アカウントを削除しました')
  await page.goto('/account')
  await page.getByRole('button', { name: 'アカウントを削除', exact: true }).click()
  await page.getByRole('button', { name: '確認して実行', exact: true }).click()
  await expect(page.getByRole('alert')).toContainText('最後の管理者は削除できません')
})

test('delegates application creation and separates all applications from applications created by the viewer', async ({
  page,
  browser,
}) => {
  await enroll(page, 'admin@example.test', '管理者')
  const role = await page.request.post('/api/admin/role', {
    headers: { origin: testAppOrigin },
    data: {
      id: 'publisher',
      name: '開発者',
      permissions: ['applications:create', 'applications:read_all'],
    },
  })
  expect(role.status()).toBe(200)
  const invite = await page.request.post('/api/admin/invite/code', {
    headers: { origin: testAppOrigin },
    data: { label: '開発者', roleIds: ['publisher'], maxUses: 1 },
  })
  expect(invite.status()).toBe(201)
  const { code } = (await invite.json()) as { code: string }
  const app = await page.request.post('/api/admin/client', {
    headers: { origin: testAppOrigin },
    data: {
      name: '管理者のアプリ',
      type: 'public',
      redirectUris: ['https://admin.example.test/callback'],
    },
  })
  expect(app.status()).toBe(201)
  const foreignClient = (await app.json()) as { clientId: string }
  const context = await browser.newContext()
  try {
    const member = await context.newPage()
    const cdp = await context.newCDPSession(member)
    await cdp.send('WebAuthn.enable')
    await cdp.send('WebAuthn.addVirtualAuthenticator', {
      options: {
        protocol: 'ctap2',
        transport: 'internal',
        hasResidentKey: true,
        hasUserVerification: true,
        isUserVerified: true,
        automaticPresenceSimulation: true,
      },
    })
    await enroll(member, 'publisher@example.test', '開発者', code)
    await member.getByRole('link', { name: 'アプリケーション', exact: true }).click()
    await expect(member.getByRole('tab', { name: 'すべてのアプリ', exact: true })).toHaveAttribute(
      'aria-selected',
      'true',
    )
    const foreign = member.locator('article').filter({ hasText: '管理者のアプリ' })
    await expect(foreign).toBeVisible()
    await expect(foreign.getByRole('button')).toHaveCount(0)
    await member.getByRole('tab', { name: '自分が作成', exact: true }).click()
    await expect(
      member.getByText('自分が作成したアプリはありません。', { exact: true }),
    ).toBeVisible()
    await member.getByRole('link', { name: 'アプリを追加', exact: true }).first().click()
    await member.getByLabel('アプリ名', { exact: true }).fill('開発者のアプリ')
    await member
      .getByLabel('リダイレクト URI', { exact: true })
      .fill('https://developer.example.test/callback')
    await member.getByRole('button', { name: '保存する', exact: true }).click()
    await expect(
      member.getByRole('heading', { name: '接続情報を保存してください。' }),
    ).toBeVisible()
    await member.getByRole('link', { name: '保存しました', exact: true }).click()
    await expect(member.getByRole('heading', { name: '開発者のアプリ', exact: true })).toBeVisible()
    await member.getByRole('link', { name: '開発者のアプリを編集', exact: true }).click()
    await expect(member.getByLabel('アプリ名', { exact: true })).toHaveValue('開発者のアプリ')
    await member.getByRole('link', { name: 'キャンセル', exact: true }).click()
    await expect(member.getByRole('tab', { name: '自分が作成', exact: true })).toHaveAttribute(
      'aria-selected',
      'true',
    )
    await expect(member.getByRole('heading', { name: '管理者のアプリ', exact: true })).toHaveCount(
      0,
    )
    await member.getByRole('tab', { name: 'すべてのアプリ', exact: true }).click()
    await expect(member.getByRole('tab', { name: 'すべてのアプリ', exact: true })).toHaveAttribute(
      'aria-selected',
      'true',
    )
    await expect(member.getByRole('heading', { name: '管理者のアプリ', exact: true })).toBeVisible()
    await expect(
      member.getByRole('link', { name: '開発者のアプリを編集', exact: true }),
    ).toBeVisible()
    await expect(
      member.getByRole('link', { name: '管理者のアプリを編集', exact: true }),
    ).toHaveCount(0)
    await member.screenshot({
      path: 'test-results/application-tabs-developer.png',
      fullPage: true,
      animations: 'disabled',
    })
    for (const width of [320, 390]) {
      await member.setViewportSize({ width, height: 844 })
      await expect
        .poll(() => member.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
        .toBe(true)
      for (const label of ['すべてのアプリ', '自分が作成']) {
        await expect(member.getByRole('tab', { name: label, exact: true })).toBeInViewport()
      }
      const title = await member
        .getByRole('heading', { name: '開発者のアプリ', exact: true })
        .boundingBox()
      expect(title!.width).toBeGreaterThan(80)
      expect(title!.height).toBeLessThanOrEqual(40)
      await member.screenshot({
        path: `test-results/application-tabs-mobile-${width}.png`,
        fullPage: true,
        animations: 'disabled',
      })
    }
    await member.getByRole('tab', { name: 'すべてのアプリ', exact: true }).focus()
    await member.keyboard.press('ArrowRight')
    await expect(member.getByRole('tab', { name: '自分が作成', exact: true })).toHaveAttribute(
      'aria-selected',
      'true',
    )
    await expect(member.getByRole('heading', { name: '管理者のアプリ', exact: true })).toHaveCount(
      0,
    )
    await member.goto(`/applications/${foreignClient.clientId}/edit`)
    await expect(member.getByRole('alert')).toContainText(
      'このアプリケーションを編集する権限がありません。',
    )
    await expect(member.getByLabel('アプリ名', { exact: true })).toHaveCount(0)
    await page.goto('/applications')
    await expect(page.getByRole('heading', { name: '開発者のアプリ', exact: true })).toBeVisible()
    await expect(
      page.getByRole('link', { name: '開発者のアプリを編集', exact: true }),
    ).toBeVisible()
    await page.getByRole('tab', { name: '自分が作成', exact: true }).click()
    await expect(page.getByRole('heading', { name: '管理者のアプリ', exact: true })).toBeVisible()
    await expect(page.getByRole('heading', { name: '開発者のアプリ', exact: true })).toHaveCount(0)
  } finally {
    await context.close()
  }
})

test('renders public pages in light, dark and mobile layouts without client errors', async ({
  page,
}) => {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.goto('/')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(
    'とくぞうのサービスに、かんたんにログイン。',
  )
  await page.screenshot({ path: 'test-results/home-desktop.png', fullPage: true })
  await page.getByRole('button', { name: '配色を切り替える' }).click()
  await expect(page.locator('html')).toHaveClass(/dark/)
  await page.screenshot({ path: 'test-results/home-dark.png', fullPage: true })
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/sign-in')
  await expect(page.getByRole('button', { name: 'パスキーでログイン' })).toBeVisible()
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
    .toBe(true)
  await page.screenshot({ path: 'test-results/sign-in-mobile.png', fullPage: true })
  expect(errors).toEqual([])
})

test('shows a published Discover app as an example on the signed-out home page', async ({
  page,
}) => {
  await enroll(page, 'admin@example.test', '管理者')
  const response = await page.request.post('/api/admin/client', {
    headers: { origin: testAppOrigin },
    data: {
      name: '共有カレンダー',
      description: '家族で予定を共有できます。',
      publicUrl: 'https://calendar.example.test/start',
      type: 'public',
      discoverable: true,
      redirectUris: [`${testAppOrigin}/callback`],
    },
  })
  expect(response.status()).toBe(201)
  await page.context().clearCookies()
  await page.goto('/')
  const examples = page.getByRole('region', { name: 'たとえば、こんなことができます' })
  await expect(examples.getByRole('heading', { name: '共有カレンダー' })).toBeVisible()
  await expect(examples).toContainText('家族で予定を共有できます。')
  await expect(examples.getByRole('link')).toHaveAttribute(
    'href',
    'https://calendar.example.test/start',
  )
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(examples.getByRole('heading', { name: '共有カレンダー' })).toBeInViewport()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})

test('centers featured cards by count and respects reduced motion', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  const apps = ['カレンダー', '共有ノート', '資料ライブラリ'].map((name) => ({
    clientId: name,
    name,
    description: null,
    publicUrl: null,
    icon: null,
    banner: 'http://127.0.0.1:4443/__test/icon',
  }))
  let count = 0
  await page.route('**/api/discover/featured', (route) =>
    route.fulfill({ json: apps.slice(0, count) }),
  )
  const examples = page.getByRole('region', { name: 'たとえば、こんなことができます' })
  const cards = examples.getByRole('article')
  for (count = 0; count <= apps.length; count++) {
    await page.goto('/')
    await expect(page.getByRole('button', { name: '配色を切り替える' })).toBeEnabled()
    await expect(cards).toHaveCount(count)
    if (!count) {
      await expect(examples).toHaveCount(0)
      continue
    }
    await expect(cards.first().locator('img')).toHaveCSS('opacity', '1')
    const [first, last] = await cards.evaluateAll((items) =>
      [items[0]!, items[items.length - 1]!].map((item) => {
        const { left, right, top } = item.getBoundingClientRect()
        return { left, right, top }
      }),
    )
    expect(last!.top).toBeCloseTo(first!.top, 0)
    expect(first!.left).toBeCloseTo(1280 - last!.right, 0)
  }
  await expect(examples).not.toHaveCSS('animation-name', 'none')
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await expect(examples).toHaveCSS('animation-name', 'none')
  await expect(cards.first().locator('img')).toHaveCSS('opacity', '1')
  await page.setViewportSize({ width: 390, height: 844 })
  await expect
    .poll(() =>
      cards.evaluateAll(([first, second]) => {
        const a = first!.getBoundingClientRect()
        const b = second!.getBoundingClientRect()
        return b.left === a.left && b.top > a.bottom
      }),
    )
    .toBe(true)
})

test('manages profile images and publishes application banners to Discover and consent', async ({
  page,
}) => {
  await enroll(page, 'admin@example.test', '管理者')
  await page.getByRole('link', { name: 'アカウント', exact: true }).click()
  await page
    .getByLabel('プロフィール画像', { exact: true })
    .setInputFiles('tests/fixtures/icon-stripes.png')
  await page.getByRole('button', { name: '変更を保存', exact: true }).click()
  await expect(page.getByRole('status')).toContainText('プロフィールを保存しました。')
  const me = (await (await page.request.get('/api/me')).json()) as { user: { image: string } }
  const image = await page.evaluate(async (url) => {
    const response = await fetch(url)
    const bitmap = await createImageBitmap(await response.blob())
    const canvas = document.createElement('canvas')
    canvas.width = bitmap.width
    canvas.height = bitmap.height
    const context = canvas.getContext('2d')!
    context.drawImage(bitmap, 0, 0)
    const pixels = [2, 256, 509].map((x) => [...context.getImageData(x, 256, 1, 1).data])
    bitmap.close()
    return {
      width: canvas.width,
      height: canvas.height,
      type: response.headers.get('content-type'),
      pixels,
    }
  }, me.user.image)
  expect(image).toMatchObject({ width: 512, height: 512, type: 'image/jpeg' })
  // The 1024×512 source has red/blue side bands: a centered square keeps only green.
  for (const pixel of image.pixels) {
    expect(pixel[0]).toBeLessThan(15)
    expect(pixel[1]).toBeGreaterThan(240)
    expect(pixel[2]).toBeLessThan(15)
  }
  await expect(page.locator(`img[src="${me.user.image}"]`).first()).toBeVisible()
  await page.screenshot({ path: 'test-results/profile-icon.png', fullPage: true })
  await page.setViewportSize({ width: 390, height: 844 })
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    .toBe(true)
  await page.getByRole('button', { name: '画像を変更', exact: true }).focus()
  await expect(page.getByRole('button', { name: '画像を変更', exact: true })).toBeFocused()
  await page.screenshot({ path: 'test-results/profile-icon-mobile.png', fullPage: true })
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.getByRole('link', { name: 'アプリケーション', exact: true }).click()
  await page.getByRole('link', { name: 'アプリを追加', exact: true }).first().click()
  for (const name of ['バナー画像を追加', 'アイコンを追加']) {
    await page.getByRole('button', { name, exact: true }).click()
    await expect(page.getByRole('menuitem', { name: '削除', exact: true })).toHaveCount(0)
    const [chooser] = await Promise.all([
      page.waitForEvent('filechooser'),
      page.getByRole('menuitem', { name: '画像をアップロード', exact: true }).click(),
    ])
    await chooser.setFiles('tests/fixtures/icon-stripes.png')
  }
  await page.getByLabel('アプリ名', { exact: true }).fill('アイコン付きアプリ')
  await page.getByLabel('説明（任意）', { exact: true }).fill('予定を共有するアプリです。')
  await page
    .getByLabel('公開URL（任意）', { exact: true })
    .fill('https://calendar.example.test/start')
  const publish = page.getByRole('switch', { name: 'みつけるで公開' })
  await expect(publish).not.toBeChecked()
  await publish.check()
  await page.getByLabel('リダイレクト URI', { exact: true }).fill(`${testAppOrigin}/callback`)
  await page.getByRole('button', { name: '保存する', exact: true }).click()
  await page.getByRole('link', { name: '保存しました', exact: true }).click()
  const article = page
    .getByRole('article')
    .filter({ has: page.getByRole('heading', { name: 'アイコン付きアプリ', exact: true }) })
  const appIcon = article.locator('img')
  await expect(appIcon).toBeVisible()
  const src = await appIcon.getAttribute('src')
  await page.screenshot({ path: 'test-results/application-icon.png', fullPage: true })
  await page.getByRole('link', { name: 'みつける', exact: true }).click()
  await expect(article).toContainText('予定を共有するアプリです。')
  await expect(article.getByRole('link')).toHaveAttribute(
    'href',
    'https://calendar.example.test/start',
  )
  const banner = article.locator('img[src*="/banners/"]')
  await expect(banner).toBeVisible()
  const bannerSrc = await banner.getAttribute('src')
  await expect
    .poll(() => banner.evaluate((img: HTMLImageElement) => [img.naturalWidth, img.naturalHeight]))
    .toEqual([1200, 600])
  await page.screenshot({ path: 'test-results/discover-desktop.png', fullPage: true })
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(article.getByRole('link')).toBeInViewport()
  await page.screenshot({ path: 'test-results/discover-mobile.png', fullPage: true })
  await page.setViewportSize({ width: 1280, height: 720 })
  const overview = (await (await page.request.get('/api/admin/overview')).json()) as {
    clients: { clientId: string }[]
  }
  const challenge = 'h7ZfKXvZnf3xRxHSLSVTHlK83Bd-e7vyZzv5h0wfW-I'
  await page.goto(
    `/api/auth/oauth2/authorize?${new URLSearchParams({ response_type: 'code', client_id: overview.clients[0]!.clientId, redirect_uri: `${testAppOrigin}/callback`, scope: 'openid profile email', code_challenge: challenge, code_challenge_method: 'S256' })}`,
  )
  await expect(page.getByRole('heading', { name: 'アイコン付きアプリと連携' })).toBeVisible()
  await expect(page.getByRole('img', { name: 'アイコン付きアプリのアイコン' })).toHaveAttribute(
    'src',
    src!,
  )
  await page.screenshot({ path: 'test-results/consent-icon.png', fullPage: true })
  await expect(page.getByRole('img', { name: 'アイコン付きアプリのバナー' })).toHaveAttribute(
    'src',
    bannerSrc!,
  )
  const assertOverlap = async (bannerName: string, iconName: string) => {
    const banner = await page.getByRole('img', { name: bannerName, exact: true }).boundingBox()
    const icon = await page.getByRole('img', { name: iconName, exact: true }).boundingBox()
    expect(banner).not.toBeNull()
    expect(icon).not.toBeNull()
    expect(icon!.y).toBeLessThan(banner!.y + banner!.height)
    expect(icon!.y + icon!.height).toBeGreaterThan(banner!.y + banner!.height)
    expect(icon!.x).toBeLessThan(banner!.x + banner!.width / 2)
  }
  await assertOverlap('アイコン付きアプリのバナー', 'アイコン付きアプリのアイコン')
  await expect(page.getByText('予定を共有するアプリです。')).toBeVisible()
  await expect(page.getByRole('link', { name: /calendar\.example\.test/ })).toHaveAttribute(
    'href',
    'https://calendar.example.test/start',
  )
  await page.goto('/applications')
  await page.setViewportSize({ width: 390, height: 844 })
  const operations = article.getByRole('button', { name: 'アイコン付きアプリの操作' })
  await operations.click()
  await page.getByRole('menuitem', { name: '接続情報' }).click()
  await expect(page.getByRole('dialog')).toContainText(overview.clients[0]!.clientId)
  await page.keyboard.press('Escape')
  await expect(operations).toBeFocused()
  await operations.click()
  await page.getByRole('menuitem', { name: '停止', exact: true }).click()
  await expect(page.getByRole('alertdialog')).toContainText('このアプリを停止しますか？')
  await page.getByRole('button', { name: 'キャンセル', exact: true }).click()
  await expect(operations).toBeFocused()
  await page.getByRole('link', { name: 'アイコン付きアプリを編集', exact: true }).click()
  await expect(publish).toBeChecked()
  await assertOverlap('バナー画像のプレビュー', 'アプリのアイコンのプレビュー')
  await publish.uncheck()
  for (const name of ['バナー画像', 'アイコン']) {
    await page.getByRole('button', { name: `${name}を変更`, exact: true }).click()
    await expect(
      page.getByRole('menuitem', { name: '画像をアップロード', exact: true }),
    ).toBeVisible()
    await page.getByRole('menuitem', { name: '削除', exact: true }).click()
    await expect(page.getByRole('button', { name: `${name}を追加`, exact: true })).toBeVisible()
  }
  await page.getByRole('button', { name: '保存する', exact: true }).click()
  await expect(page.getByRole('status')).toContainText('アプリケーションを保存しました。')
  await expect(page).toHaveURL(new RegExp(`/applications/${overview.clients[0]!.clientId}/edit`))
  await expect(
    page.getByRole('img', { name: 'アプリのアイコンのプレビュー', exact: true }),
  ).toHaveCount(0)
  await page.getByRole('link', { name: 'アプリケーション一覧に戻る', exact: true }).click()
  await expect(article.locator('img')).toHaveCount(0)
  expect((await page.request.get(src!)).status()).toBe(404)
  expect((await page.request.get(bannerSrc!)).status()).toBe(404)
  await page.getByRole('button', { name: 'メニューを開く' }).click()
  await page.getByRole('link', { name: 'みつける', exact: true }).click()
  await expect(page.getByText('現在、利用できる公開アプリはありません。')).toBeVisible()
  await page.goto('/account')
  await page.getByRole('button', { name: '画像を削除', exact: true }).click()
  await page.getByRole('button', { name: '変更を保存', exact: true }).click()
  await expect(page.getByRole('status')).toContainText('プロフィールを保存しました。')
  expect((await page.request.get(me.user.image)).status()).toBe(404)
})
