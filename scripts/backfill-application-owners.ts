import 'dotenv/config'
import { neon } from '@neondatabase/serverless'
import { z } from 'zod'

const backfill = async () => {
  const sql = neon(z.string().startsWith('postgresql://').parse(process.env.DATABASE_URL))
  await sql`
    insert into identity_application_owner (client_id, created_by)
    select distinct on (client.client_id) client.client_id, actor.id
    from oauth_client client
    join audit_event event on event.target = client.client_id and event.action = 'client.created'
    join "user" actor on actor.id = event.actor_id
    order by client.client_id, event.created_at
    on conflict (client_id) do nothing
  `
  console.log('Application creators were restored from creation audit events.')
}

await backfill().catch((error: unknown) => {
  const result = z.object({ code: z.string().optional() }).safeParse(error)
  console.error(
    JSON.stringify({ event: 'application_owners.backfill_failed', code: result.data?.code }),
  )
  process.exitCode = 1
})
