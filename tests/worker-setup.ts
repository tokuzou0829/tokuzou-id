import { spawn } from 'node:child_process'

export default async () => {
  try {
    if ((await fetch('http://127.0.0.1:4443/__test/ready')).ok) return
  } catch {
    /* Start a fresh local fixture below. */
  }
  const fixtureProcess = spawn(process.execPath, ['--import', 'tsx', 'tests/fixture-server.ts'], {
    stdio: 'pipe',
  })
  fixtureProcess.stderr.on('data', (data) => console.error(String(data)))
  for (const attempt of Array.from({ length: 100 }, (_, i) => i)) {
    try {
      if ((await fetch('http://127.0.0.1:4443/__test/ready')).ok)
        return async () => {
          const exited = new Promise<void>((resolve) =>
            fixtureProcess.once('exit', () => resolve()),
          )
          fixtureProcess.kill('SIGTERM')
          await exited
        }
    } catch {
      /* Wait for the ephemeral PostgreSQL instance. */
    }
    if (attempt === 99) {
      fixtureProcess.kill()
      throw new Error('Local PostgreSQL fixture did not start')
    }
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
}
