import { defineConfig, devices } from '@playwright/test'
import { testAppOrigin, testAppPort } from './tests/config'

export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: false,
  workers: 1,
  timeout: 45_000,
  use: { baseURL: testAppOrigin, trace: 'retain-on-failure' },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: [
    {
      command: 'pnpm exec tsx tests/fixture-server.ts',
      url: 'http://127.0.0.1:4443/__test/ready',
      reuseExistingServer: false,
      timeout: 60_000,
    },
    {
      command: `pnpm exec vite --mode test --port ${testAppPort} --strictPort`,
      url: testAppOrigin,
      reuseExistingServer: false,
      timeout: 60_000,
    },
  ],
})
