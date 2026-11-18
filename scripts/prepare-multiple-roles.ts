import 'dotenv/config'
import { neon } from '@neondatabase/serverless'
import { z } from 'zod'
import { multipleRoleStatements } from './multiple-role-statements'

const prepare = async () => {
  const sql = neon(z.string().startsWith('postgresql://').parse(process.env.DATABASE_URL))
  await sql.transaction(multipleRoleStatements.map((statement) => sql.query(statement)))
  console.log('Multiple-role tables are ready. Existing user and invitation roles were preserved.')
}

await prepare().catch((error: unknown) => {
  const result = z.object({ code: z.string().optional() }).safeParse(error)
  console.error(JSON.stringify({ event: 'multiple_roles.prepare_failed', code: result.data?.code }))
  process.exitCode = 1
})
