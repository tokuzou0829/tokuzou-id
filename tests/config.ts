import { z } from 'zod'

export const testAppPort = z.coerce
  .number()
  .int()
  .min(1024)
  .max(65535)
  .parse(process.env.IDENTITY_TEST_PORT ?? 3000)
export const testAppOrigin = `http://localhost:${testAppPort}`
