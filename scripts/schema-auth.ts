import { betterAuth } from 'better-auth'
import { drizzleAdapter } from '@better-auth/drizzle-adapter'
import { drizzle } from 'drizzle-orm/node-postgres'
import { jwt, admin, emailOTP } from 'better-auth/plugins'
import { passkey } from '@better-auth/passkey'
import { oauthProvider } from '@better-auth/oauth-provider'

export const auth = betterAuth({
  baseURL: 'http://localhost:3000',
  secret: 'schema-generation-only-not-a-runtime-secret',
  database: drizzleAdapter(drizzle('postgresql://localhost/schema'), {
    provider: 'pg',
    transaction: true,
  }),
  user: {
    additionalFields: {
      onboardingComplete: { type: 'boolean', defaultValue: false, input: false },
    },
  },
  session: {
    additionalFields: {
      assurance: { type: 'string', defaultValue: 'setup', input: false },
      flowId: { type: 'string', required: false, input: false },
    },
  },
  rateLimit: { enabled: true, storage: 'database' },
  plugins: [
    jwt(),
    admin(),
    emailOTP({ sendVerificationOTP: async () => {} }),
    passkey(),
    oauthProvider({ loginPage: '/sign-in', consentPage: '/consent' }),
  ],
})
