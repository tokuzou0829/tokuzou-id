import { defineConfig } from 'vitest/config'
import { cloudflareTest } from '@cloudflare/vitest-plugin'

export default defineConfig({
  plugins: [
    cloudflareTest({
      config: false,
      wrangler: { configPath: './tests/wrangler.icons.jsonc' },
      remoteBindings: false,
      miniflare: { compatibilityDate: '2026-11-16', compatibilityFlags: ['nodejs_compat'] },
    }),
  ],
  test: {
    include: ['tests/worker.test.ts'],
    testTimeout: 30_000,
    hookTimeout: 60_000,
    globalSetup: ['./tests/worker-setup.ts'],
  },
})
