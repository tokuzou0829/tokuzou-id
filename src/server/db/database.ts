import { Pool } from '@neondatabase/serverless'
import { drizzle } from 'drizzle-orm/neon-serverless'
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core'
import * as schema from './schema'

export type Database = PgDatabase<PgQueryResultHKT, typeof schema>
export const createDatabase = (url: string) => {
  const pool = new Pool({ connectionString: url })
  let closing = false
  pool.on('error', () => {
    if (!closing) console.error(JSON.stringify({ event: 'database.connection_lost' }))
  })
  return {
    db: drizzle(pool, { schema }),
    close: async () => {
      closing = true
      await pool.end()
    },
  }
}
