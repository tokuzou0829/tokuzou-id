import 'dotenv/config'
import { neon } from '@neondatabase/serverless'
import { z } from 'zod'
import { PermissionSchema } from '../src/lib/permissions'

const prepare = async () => {
  const sql = neon(z.string().startsWith('postgresql://').parse(process.env.DATABASE_URL))
  await sql`create table if not exists identity_role (id text primary key, name text not null, permissions text[] not null default '{}')`
  await sql`insert into identity_role (id, name, permissions) values ('admin', '管理者', ${PermissionSchema.options}::text[]), ('user', '一般', '{}') on conflict (id) do nothing`
  await sql`update identity_role set permissions = ${PermissionSchema.options}::text[] where id = 'admin'`
  console.log('Database role defaults are ready.')
}

await prepare().catch((error: unknown) => {
  const result = z.object({ code: z.string().optional() }).safeParse(error)
  console.error(JSON.stringify({ event: 'database.prepare_failed', code: result.data?.code }))
  process.exitCode = 1
})
