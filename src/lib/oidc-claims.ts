import { z } from 'zod'

const ClaimRequestSchema = z.record(z.string(), z.unknown()).nullable()
const ClaimsRequestSchema = z.object({
  userinfo: z.record(z.string(), ClaimRequestSchema).optional(),
  id_token: z.record(z.string(), ClaimRequestSchema).optional(),
})

export const getConsentPermissions = (params: URLSearchParams) => {
  const scopes = (params.get('scope') ?? 'openid').split(' ')
  const claims = params.get('claims')
  if (claims === null) return scopes
  const request = ClaimsRequestSchema.parse(JSON.parse(claims) as unknown)
  const requestsEmail = ['email', 'email_verified'].some(
    (claim) =>
      Object.hasOwn(request.userinfo ?? {}, claim) || Object.hasOwn(request.id_token ?? {}, claim),
  )
  return [...new Set([...scopes, ...(requestsEmail ? ['email'] : [])])]
}
