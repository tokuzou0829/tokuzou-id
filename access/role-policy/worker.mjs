import { createLocalJWKSet, importJWK, jwtVerify, SignJWT } from 'jose'

const json = (body, status = 200, cacheControl = 'no-store') =>
  Response.json(body, { status, headers: { 'cache-control': cacheControl } })

const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)

export function evaluateIdentity(identity, env) {
  if (
    !isRecord(identity) ||
    identity.account_id !== env.ACCESS_ACCOUNT_ID ||
    !isRecord(identity.idp) ||
    identity.idp.id !== env.ACCESS_IDP_ID ||
    identity.idp.type !== 'oidc' ||
    !isRecord(identity.oidc_fields)
  )
    return false

  return identity.oidc_fields['role.admin'] === true || identity.oidc_fields['role.friend'] === true
}

async function readEvaluationRequest(request) {
  if (!request.body) throw new Error('invalid_request')
  const reader = request.body.getReader()
  const chunks = []
  let length = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    length += value.byteLength
    if (length > 131072) {
      await reader.cancel()
      throw new Error('invalid_request')
    }
    chunks.push(value)
  }
  const bytes = new Uint8Array(length)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  const body = JSON.parse(new TextDecoder().decode(bytes))
  if (!isRecord(body) || typeof body.token !== 'string' || body.token.length > 120000)
    throw new Error('invalid_request')
  return body.token
}

export default {
  async fetch(request, env) {
    const path = new URL(request.url).pathname
    if ((path === '/keys' || path === '/keys/') && request.method === 'GET') {
      const key = JSON.parse(env.PUBLIC_JWK)
      const { kty, n, e, kid } = key
      return json(
        { keys: [{ kty, n, e, kid, alg: 'RS256', use: 'sig' }] },
        200,
        'public, max-age=300',
      )
    }
    if (path !== '/evaluate') return json({ error: 'not_found' }, 404)
    if (request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405)

    try {
      const token = await readEvaluationRequest(request)
      const certs = await fetch(`https://${env.ACCESS_TEAM_DOMAIN}/cdn-cgi/access/certs`, {
        signal: AbortSignal.timeout(5000),
        cf: { cacheTtl: 300, cacheEverything: true },
      })
      if (!certs.ok) throw new Error('signing_keys_unavailable')
      const { payload } = await jwtVerify(token, createLocalJWKSet(await certs.json()), {
        algorithms: ['RS256'],
        requiredClaims: ['exp', 'nonce'],
        clockTolerance: 5,
      })
      if (
        typeof payload.nonce !== 'string' ||
        payload.nonce.length === 0 ||
        payload.nonce.length > 1024 ||
        (payload.iss !== undefined && payload.iss !== `https://${env.ACCESS_TEAM_DOMAIN}`)
      )
        throw new Error('invalid_claims')

      const allowed = evaluateIdentity(payload.identity, env)
      const now = Math.floor(Date.now() / 1000)
      const privateJwk = JSON.parse(env.SIGNING_PRIVATE_JWK)
      const responseToken = await new SignJWT({ success: allowed, nonce: payload.nonce })
        .setProtectedHeader({ alg: 'RS256', kid: privateJwk.kid, typ: 'JWT' })
        .setIssuedAt(now)
        .setExpirationTime(Math.min(now + 60, payload.exp))
        .sign(await importJWK(privateJwk, 'RS256'))

      console.log(
        JSON.stringify({
          event: 'access_role_evaluated',
          allowed,
          admin: payload.identity?.oidc_fields?.['role.admin'] === true,
          friend: payload.identity?.oidc_fields?.['role.friend'] === true,
          idpMatches: payload.identity?.idp?.id === env.ACCESS_IDP_ID,
          accountMatches: payload.identity?.account_id === env.ACCESS_ACCOUNT_ID,
        }),
      )
      return json({ token: responseToken })
    } catch (error) {
      console.warn(
        JSON.stringify({
          event: 'access_evaluation_rejected',
          reason: error?.code ?? 'invalid_request_or_configuration',
        }),
      )
      return json({ error: 'invalid_evaluation_request' }, 403)
    }
  },
}
