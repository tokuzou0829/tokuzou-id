import { z } from 'zod'

export const ConfigSchema = z
  .object({
    AUTH_BASE_URL: z.url().transform((v) => new URL(v).origin),
    PASSKEY_RP_ID: z.string().min(1),
    R2_PUBLIC_URL: z
      .url()
      .refine((value) => {
        const url = new URL(value)
        return (
          url.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash
        )
      }, 'Use an HTTPS public storage URL without credentials, query or fragment.')
      .transform((value) => value.replace(/\/+$/, ''))
      .optional(),
    EMAIL_FROM: z.string().min(3),
    BOOTSTRAP_ADMIN_EMAIL: z.email().transform((v) => v.trim().toLowerCase()),
    DATABASE_URL: z.string().startsWith('postgresql://'),
    BETTER_AUTH_SECRET: z.string().min(32),
  })
  .superRefine((config, ctx) => {
    const url = new URL(config.AUTH_BASE_URL)
    if (url.protocol !== 'https:' && !(url.protocol === 'http:' && url.hostname === 'localhost'))
      ctx.addIssue({ code: 'custom', path: ['AUTH_BASE_URL'], message: 'Use HTTPS in production.' })
    if (config.PASSKEY_RP_ID !== url.hostname)
      ctx.addIssue({
        code: 'custom',
        path: ['PASSKEY_RP_ID'],
        message: 'The passkey RP ID must match the authentication hostname.',
      })
  })
export type Config = z.infer<typeof ConfigSchema>
