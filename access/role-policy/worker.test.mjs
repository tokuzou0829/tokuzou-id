import assert from 'node:assert/strict'
import { after, mock, test } from 'node:test'
import { exportJWK, generateKeyPair, importJWK, jwtVerify, SignJWT } from 'jose'
import worker, { evaluateIdentity } from './worker.mjs'

const incoming = await generateKeyPair('RS256', { extractable: true })
const outgoing = await generateKeyPair('RS256', { extractable: true })
const publicJwk = { ...(await exportJWK(outgoing.publicKey)), kid: 'response-key' }
const accessJwk = { ...(await exportJWK(incoming.publicKey)), kid: 'access-key' }
const env = {
  ACCESS_TEAM_DOMAIN: 'test.cloudflareaccess.com',
  ACCESS_ACCOUNT_ID: 'test-account',
  ACCESS_IDP_ID: 'test-idp',
  PUBLIC_JWK: JSON.stringify(publicJwk),
  SIGNING_PRIVATE_JWK: JSON.stringify({
    ...(await exportJWK(outgoing.privateKey)),
    kid: publicJwk.kid,
  }),
}
const identity = (fields) => ({
  account_id: env.ACCESS_ACCOUNT_ID,
  idp: { id: env.ACCESS_IDP_ID, type: 'oidc' },
  oidc_fields: fields,
})

mock.method(globalThis, 'fetch', async (url) => {
  assert.equal(url, 'https://test.cloudflareaccess.com/cdn-cgi/access/certs')
  return Response.json({ keys: [accessJwk] })
})
after(() => mock.restoreAll())

const signRequest = async (claims, key = incoming.privateKey) =>
  new SignJWT(claims).setProtectedHeader({ alg: 'RS256', kid: accessJwk.kid }).sign(key)

const send = (token) =>
  worker.fetch(
    new Request('https://evaluator.test/evaluate', {
      method: 'POST',
      body: JSON.stringify({ token }),
    }),
    env,
  )

for (const [name, fields, allowed] of [
  ['admin only', { 'role.admin': true, 'role.friend': false }, true],
  ['friend only', { 'role.admin': false, 'role.friend': true }, true],
  ['both roles', { 'role.admin': true, 'role.friend': true }, true],
  ['neither role', { 'role.admin': false, 'role.friend': false }, false],
  ['missing claims', {}, false],
  ['string true', { 'role.admin': 'true', 'role.friend': 'true' }, false],
  ['truthy numbers', { 'role.admin': 1, 'role.friend': 1 }, false],
  ['nested role object', { role: { admin: true, friend: true } }, false],
]) {
  test(name, async () => {
    const nonce = `nonce-${name}`
    const exp = Math.floor(Date.now() / 1000) + 120
    const response = await send(await signRequest({ identity: identity(fields), nonce, exp }))
    assert.equal(response.status, 200)
    const { payload } = await jwtVerify((await response.json()).token, outgoing.publicKey, {
      algorithms: ['RS256'],
    })
    assert.equal(payload.success, allowed)
    assert.equal(payload.nonce, nonce)
    assert.ok(payload.exp <= payload.iat + 60)
    assert.equal(response.headers.get('cache-control'), 'no-store')
  })
}

test('denies another account or identity provider', () => {
  const valid = identity({ 'role.admin': true })
  assert.equal(evaluateIdentity({ ...valid, account_id: 'another-account' }, env), false)
  assert.equal(evaluateIdentity({ ...valid, idp: { id: 'another-idp', type: 'oidc' } }, env), false)
  assert.equal(
    evaluateIdentity({ ...valid, idp: { id: env.ACCESS_IDP_ID, type: 'saml' } }, env),
    false,
  )
  assert.equal(evaluateIdentity(null, env), false)
})

test('rejects expired, malformed, nonce-less, expiration-less and wrong-issuer requests', async () => {
  const valid = { identity: identity({ 'role.admin': true }), nonce: 'request-nonce' }
  for (const claims of [
    { ...valid, exp: 1 },
    { identity: valid.identity, exp: Math.floor(Date.now() / 1000) + 120 },
    valid,
    { ...valid, nonce: '', exp: Math.floor(Date.now() / 1000) + 120 },
    {
      ...valid,
      iss: 'https://another-team.cloudflareaccess.com',
      exp: Math.floor(Date.now() / 1000) + 120,
    },
  ])
    assert.equal((await send(await signRequest(claims))).status, 403)
  assert.equal((await send('not.a.jwt')).status, 403)
})

test('rejects an attacker-signed request', async () => {
  const attacker = await generateKeyPair('RS256')
  const token = await signRequest(
    {
      identity: identity({ 'role.admin': true }),
      nonce: 'attacker',
      exp: Math.floor(Date.now() / 1000) + 60,
    },
    attacker.privateKey,
  )
  assert.equal((await send(token)).status, 403)
})

test('serves only the public response key and rejects unrelated methods or routes', async () => {
  const keysResponse = await worker.fetch(new Request('https://evaluator.test/keys'), env)
  const { keys } = await keysResponse.json()
  assert.equal(keys.length, 1)
  assert.equal(keys[0].d, undefined)
  assert.equal(keys[0].kid, publicJwk.kid)
  const token = await new SignJWT({ success: false })
    .setProtectedHeader({ alg: 'RS256' })
    .sign(outgoing.privateKey)
  await jwtVerify(token, await importJWK(keys[0], 'RS256'))
  assert.equal(
    (await worker.fetch(new Request('https://evaluator.test/evaluate'), env)).status,
    405,
  )
  assert.equal(
    (await worker.fetch(new Request('https://evaluator.test/anything'), env)).status,
    404,
  )
})
